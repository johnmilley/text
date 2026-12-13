//! Terminals: the built-in panel's shells, and opening the user's own
//! terminal app in a folder.
//!
//! A panel shell is an ordinary PTY child of the app. Its output streams to
//! the frontend (xterm.js) over an IPC channel; an empty message means the
//! shell ended. Shells belong to the window that opened them and die with it.

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::{Channel, Response};
use tauri::State;

struct Shell {
    window: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Shells(Mutex<HashMap<u32, Shell>>);

impl Shells {
    /// End every shell a closed window leaves behind.
    pub fn close_window(&self, window: &str) {
        self.0.lock().unwrap().retain(|_, shell| {
            let keep = shell.window != window;
            if !keep {
                let _ = shell.killer.kill();
            }
            keep
        });
    }
}

static NEXT_ID: AtomicU32 = AtomicU32::new(1);

/// Set by main.rs for this process only; meaningless or harmful to programs
/// started from here (`text` run inside the panel would refuse to detach).
const PRIVATE_ENV: &[&str] = &["TEXT_DETACHED", "WEBKIT_DISABLE_DMABUF_RENDERER"];

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

/// `cwd`, or the home folder when it is missing or gone.
fn start_dir(cwd: Option<String>) -> Option<PathBuf> {
    cwd.map(PathBuf::from).filter(|p| p.is_dir()).or_else(dirs::home_dir)
}

fn spawn_shell(
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(Shell, Box<dyn Read + Send>), String> {
    let pty = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new_default_prog(); // the user's login shell
    if let Some(dir) = start_dir(cwd) {
        cmd.cwd(dir);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    for key in PRIVATE_ENV {
        cmd.env_remove(key);
    }
    let mut child = pty.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pty.slave); // or the reader never sees the shell hang up
    let reader = pty.master.try_clone_reader().map_err(|e| e.to_string())?;
    let shell = Shell {
        window: String::new(),
        writer: pty.master.take_writer().map_err(|e| e.to_string())?,
        killer: child.clone_killer(),
        master: pty.master,
    };
    std::thread::spawn(move || child.wait()); // reap it
    Ok((shell, reader))
}

#[tauri::command]
pub fn term_open(
    window: tauri::WebviewWindow,
    shells: State<'_, Shells>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<Response>,
) -> Result<u32, String> {
    let (mut shell, mut reader) = spawn_shell(cwd, cols, rows)?;
    shell.window = window.label().to_string();
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    shells.0.lock().unwrap().insert(id, shell);
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 || output.send(Response::new(buf[..n].to_vec())).is_err() {
                break;
            }
        }
        let _ = output.send(Response::new(Vec::new()));
    });
    Ok(id)
}

#[tauri::command]
pub fn term_write(shells: State<'_, Shells>, id: u32, data: String) -> Result<(), String> {
    match shells.0.lock().unwrap().get_mut(&id) {
        Some(shell) => shell.writer.write_all(data.as_bytes()).map_err(|e| e.to_string()),
        None => Ok(()), // typed into a shell that just ended
    }
}

#[tauri::command]
pub fn term_resize(shells: State<'_, Shells>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    match shells.0.lock().unwrap().get(&id) {
        Some(shell) => shell.master.resize(size(cols, rows)).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn term_close(shells: State<'_, Shells>, id: u32) {
    if let Some(mut shell) = shells.0.lock().unwrap().remove(&id) {
        let _ = shell.killer.kill();
    }
}

// ------------------------------------------------------ the user's terminal

/// The launch command for terminal app `name`, starting in `dir`.
#[cfg(target_os = "macos")]
fn launch(name: &str, dir: &Path) -> Command {
    let mut cmd = Command::new("open");
    if name.eq_ignore_ascii_case("kitty") {
        // kitty ignores a folder handed to it as a document
        cmd.args(["-na", "kitty", "--args", "--directory"]).arg(dir);
    } else {
        cmd.arg("-a").arg(name).arg(dir);
    }
    cmd
}

#[cfg(windows)]
fn launch(name: &str, dir: &Path) -> Command {
    let mut cmd = Command::new("cmd");
    cmd.args(["/c", "start", "", name]).current_dir(dir);
    if name == "wt" {
        cmd.arg("-d").arg(dir);
    }
    cmd
}

#[cfg(all(unix, not(target_os = "macos")))]
fn launch(name: &str, dir: &Path) -> Command {
    let mut cmd = Command::new(name);
    cmd.current_dir(dir);
    // most terminals start in their own working directory; these may hand off
    // to a process that is already running, so they need to be told
    match name.rsplit('/').next().unwrap_or(name) {
        "kitty" => cmd.arg("--directory").arg(dir),
        "konsole" => cmd.arg("--workdir").arg(dir),
        "gnome-terminal" | "ptyxis" | "xfce4-terminal" => {
            let mut flag = std::ffi::OsString::from("--working-directory=");
            flag.push(dir);
            if name.ends_with("ptyxis") {
                cmd.arg("--new-window");
            }
            cmd.arg(flag)
        }
        _ => &mut cmd,
    };
    cmd
}

/// Terminals to try when the setting is empty, best first.
fn candidates() -> Vec<String> {
    #[cfg(target_os = "macos")]
    return ["kitty", "Terminal"].map(String::from).to_vec();
    #[cfg(windows)]
    return ["wt", "powershell"].map(String::from).to_vec();
    #[cfg(all(unix, not(target_os = "macos")))]
    std::env::var("TERMINAL")
        .ok()
        .into_iter()
        .chain(
            [
                "kitty", "ghostty", "wezterm", "alacritty", "foot", "konsole", "ptyxis",
                "gnome-terminal", "xfce4-terminal", "x-terminal-emulator", "xterm",
            ]
            .map(String::from),
        )
        .filter(|t| !t.is_empty())
        .collect()
}

/// Open the user's terminal app in `dir`. `terminal` is the `terminal` config
/// value; empty means the first one found.
#[tauri::command]
pub fn open_terminal(dir: String, terminal: String) -> Result<(), String> {
    let dir = start_dir(Some(dir)).ok_or("no folder to open")?;
    let wanted = terminal.trim();
    let names = if wanted.is_empty() { candidates() } else { vec![wanted.to_string()] };
    for name in &names {
        let mut cmd = launch(name, &dir);
        for key in PRIVATE_ENV {
            cmd.env_remove(key);
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        // `open` and `start` always launch; only their exit status says whether
        // the app exists. On Linux a missing program fails to spawn at all.
        #[cfg(any(target_os = "macos", windows))]
        if cmd.status().is_ok_and(|s| s.success()) {
            return Ok(());
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        if let Ok(mut child) = cmd.spawn() {
            std::thread::spawn(move || child.wait());
            return Ok(());
        }
    }
    Err(if wanted.is_empty() {
        "no terminal found; name one in settings → files → terminal".into()
    } else {
        format!("could not start \"{wanted}\"")
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_shell_starts_in_the_folder_and_ends() {
        let dir = std::env::temp_dir().canonicalize().unwrap();
        let (mut shell, mut reader) =
            spawn_shell(Some(dir.to_string_lossy().into_owned()), 200, 24).unwrap();
        shell.writer.write_all(b"printf 'at=%s=%s\\n' \"$PWD\" \"$TERM\"; exit\n").unwrap();
        let mut out = Vec::new();
        let mut buf = [0u8; 4096];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            out.extend_from_slice(&buf[..n]);
        }
        let out = String::from_utf8_lossy(&out);
        assert!(out.contains(&format!("at={}=xterm-256color", dir.display())), "{out}");
    }
}
