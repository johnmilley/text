use crate::themes::config_dir;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Don't take a new snapshot of a file more often than this. Autosave fires
/// about a second after you stop typing; snapshotting each one would be
/// thousands of files a day for no extra safety.
const MIN_INTERVAL_SECS: u64 = 120;
/// Versions kept per file, newest first.
const KEEP_VERSIONS: usize = 40;
/// Older than this is dropped — but never below KEEP_FLOOR versions, so a
/// note you haven't touched in months still has its history.
const KEEP_DAYS: u64 = 30;
const KEEP_FLOOR: usize = 8;
/// Files above this are not worth versioning (and are not notes).
const MAX_SNAPSHOT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct Version {
    /// unix seconds
    pub ts: u64,
    pub bytes: usize,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// FNV-1a of the absolute path. Only needs to be stable and collision-shy
/// enough to key a directory — not cryptographic.
fn path_key(path: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in path.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x1000_0000_01b3);
    }
    // a readable prefix makes the directory browsable by hand
    let stem: String = Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .take(40)
        .collect();
    format!("{stem}-{hash:016x}")
}

/// `~/.config/text/history/`.
///
/// History lives beside the config rather than inside the notes folder on
/// purpose: it must not sync (Dropbox would carry every version of every
/// note), must not show up in the file tree, and must survive the folder
/// being moved.
fn history_root() -> Result<PathBuf, String> {
    if cfg!(test) {
        // tests save files too; keep them out of the real history
        return Ok(std::env::temp_dir().join(format!("text-test-history-{}", std::process::id())));
    }
    Ok(config_dir()?.join("history"))
}

/// Where the versions of `path` are kept.
fn dir_for(path: &str) -> Result<PathBuf, String> {
    Ok(history_root()?.join(path_key(path)))
}

/// Timestamps present for a file, newest first.
fn timestamps(dir: &Path) -> Vec<u64> {
    let Ok(read) = fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<u64> = read
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.strip_suffix(".snap")?.parse::<u64>().ok()
        })
        .collect();
    out.sort_unstable_by(|a, b| b.cmp(a));
    out
}

fn prune(dir: &Path) {
    let stamps = timestamps(dir);
    let cutoff = now().saturating_sub(KEEP_DAYS * 86_400);
    for (i, ts) in stamps.iter().enumerate() {
        let too_many = i >= KEEP_VERSIONS;
        let too_old = i >= KEEP_FLOOR && *ts < cutoff;
        if too_many || too_old {
            let _ = fs::remove_file(dir.join(format!("{ts}.snap")));
        }
    }
}

/// Record `text` as a version of `path`, unless one was taken recently or the
/// newest one is already identical. Returns true when a version was written.
/// `always` ignores how recent the last one is. `text` is only asked for when
/// a version is due.
fn record(path: &str, always: bool, text: impl FnOnce() -> Option<String>) -> Result<bool, String> {
    let dir = dir_for(path)?;
    let stamps = timestamps(&dir);
    if let Some(newest) = stamps.first() {
        if !always && now().saturating_sub(*newest) < MIN_INTERVAL_SECS {
            return Ok(false);
        }
    }
    let Some(content) = text().filter(|t| t.len() <= MAX_SNAPSHOT_BYTES) else {
        return Ok(false);
    };
    if let Some(newest) = stamps.first() {
        // an unchanged file is not a new version
        if fs::read_to_string(dir.join(format!("{newest}.snap")))
            .map(|prev| prev == content)
            .unwrap_or(false)
        {
            return Ok(false);
        }
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // the original path, so the history directory is legible on its own
    let _ = fs::write(dir.join("path"), path);
    // two in one second must not share a name
    let ts = now().max(stamps.first().map_or(0, |newest| newest + 1));
    fs::write(dir.join(format!("{ts}.snap")), &content).map_err(|e| e.to_string())?;
    prune(&dir);
    Ok(true)
}

/// `path` is about to be overwritten: keep what it holds now, which after this
/// is nowhere else. (Keeping the *new* text would miss how a note looked before
/// the first edit, and whatever was written last before a pause.) `always` is
/// for overwriting a version this app has not seen. Never fails the caller:
/// losing a snapshot must not fail a save.
pub fn before_overwrite(path: &str, always: bool) {
    let _ = record(path, always, || {
        let file = Path::new(path);
        // (its encoding can take twice the room)
        if fs::metadata(file).ok()?.len() > 2 * MAX_SNAPSHOT_BYTES as u64 {
            return None;
        }
        let bytes = fs::read(file).ok()?;
        let format = crate::encoding::format_for(file).label();
        crate::encoding::decode(&bytes, Some(&format))
            .or_else(|_| crate::encoding::decode(&bytes, None))
            .ok()
            .map(|(text, _)| text)
            .filter(|text| !text.is_empty())
    });
}

/// Keep text that is about to be replaced without being saved over: what the
/// editor held when another program's version is loaded.
#[tauri::command]
pub fn snapshot_file(path: String, content: String) -> Result<bool, String> {
    record(&path, false, || Some(content))
}

/// Versions held for `path`, newest first.
#[tauri::command]
pub fn list_history(path: String) -> Result<Vec<Version>, String> {
    let dir = dir_for(&path)?;
    Ok(timestamps(&dir)
        .into_iter()
        .map(|ts| Version {
            ts,
            bytes: fs::metadata(dir.join(format!("{ts}.snap")))
                .map(|m| m.len() as usize)
                .unwrap_or(0),
        })
        .collect())
}

/// The stored text of one version.
#[tauri::command]
pub fn read_history(path: String, ts: u64) -> Result<String, String> {
    fs::read_to_string(dir_for(&path)?.join(format!("{ts}.snap"))).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::write_file;

    fn versions(path: &str) -> Vec<String> {
        let list = list_history(path.into()).unwrap();
        list.iter().map(|v| read_history(path.into(), v.ts).unwrap()).collect()
    }

    /// Pretend the versions so far were taken `secs` earlier.
    fn age(path: &str, secs: u64) {
        let dir = dir_for(path).unwrap();
        for ts in timestamps(&dir) {
            let to = dir.join(format!("{}.snap", ts - secs));
            fs::rename(dir.join(format!("{ts}.snap")), to).unwrap();
        }
    }

    #[test]
    fn a_save_keeps_what_it_overwrites() {
        let file = std::env::temp_dir().join(format!("text-test-{}-history.md", std::process::id()));
        fs::write(&file, "before the app\n").unwrap();
        let path = file.to_string_lossy().into_owned();
        let mut mtime = Some(crate::files::mtime_of(&file).unwrap());
        let mut save = |text: &str, over: bool| {
            let expected = if over { None } else { mtime };
            mtime = Some(write_file(path.clone(), text.into(), expected).unwrap().mtime);
        };

        // the text from before the first edit; the autosave after it is too soon
        save("one\n", false);
        save("two\n", false);
        assert_eq!(versions(&path), ["before the app\n"]);

        // back after a break: what was written last is still to be had
        age(&path, 600);
        save("", false);
        assert_eq!(versions(&path), ["two\n", "before the app\n"]);

        // "keep mine" over another program's version keeps that, however soon
        fs::write(&file, "theirs\n").unwrap();
        save("mine\n", true);
        assert_eq!(versions(&path)[0], "theirs\n");
        // and nothing is kept twice
        fs::write(&file, "theirs\n").unwrap();
        save("mine\n", true);
        assert_eq!(versions(&path).len(), 3);

        fs::remove_file(&file).ok();
        fs::remove_dir_all(dir_for(&path).unwrap()).ok();
    }
}
