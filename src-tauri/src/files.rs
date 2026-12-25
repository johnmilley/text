use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::UNIX_EPOCH;

/// Extensions we treat as text without looking at the file — a fast path for
/// the common cases. Any *other* non-media extension still counts as text if
/// the file's bytes look like text (see `looks_like_text`), so arbitrary text
/// files (.yaml, .gradle, .properties, .dockerfile, …) open too; only binaries
/// and the media handled separately (images/av/pdf) stay out of the tree.
pub const TEXT_EXTENSIONS: &[&str] = &[
    "md", "markdown", "mdown", "txt", "text", "json", "yaml", "yml", "toml", "ini", "cfg",
    "conf", "csv", "tsv", "log", "tex", "bib", "org", "rst", "adoc", "html", "htm", "css",
    "js", "ts", "jsx", "tsx", "py", "rs", "sh", "bash", "zsh", "fish", "c", "h", "cpp",
    "hpp", "go", "rb", "lua", "sql", "xml", "svg", "env", "gitignore", "fountain",
];

pub fn is_text_file(path: &Path) -> bool {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => {
            if TEXT_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()) {
                return true;
            }
            // not a curated text type and not media we view separately:
            // fall back to sniffing the bytes so any text file opens.
            if is_image_file(path) || is_audio_file(path) || is_video_file(path) || is_pdf_file(path)
            {
                return false;
            }
            looks_like_text(path)
        }
        // extensionless files like LICENSE, TODO, Makefile-ish notes
        None => true,
    }
}

/// Sniff verdicts keyed by path → (mtime, size, is_text). The tree re-walks on
/// every watcher event (each autosave triggers one), and sniffing costs an open
/// + 8 KiB read per unknown-extension file — cache until the file changes.
static SNIFF_CACHE: LazyLock<Mutex<HashMap<PathBuf, (u64, u64, bool)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Peek at a file's first bytes to decide whether it's text in any encoding we
/// can read. Keeps unknown-extension binaries out of the tree while letting any
/// real text file through.
fn looks_like_text(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    let stamp = (mtime_of(path).unwrap_or(0), meta.len());
    if let Some(&(mtime, size, verdict)) = SNIFF_CACHE.lock().unwrap().get(path) {
        if (mtime, size) == stamp {
            return verdict;
        }
    }
    let verdict = sniff_text(path);
    SNIFF_CACHE
        .lock()
        .unwrap()
        .insert(path.to_path_buf(), (stamp.0, stamp.1, verdict));
    verdict
}

fn sniff_text(path: &Path) -> bool {
    use std::io::Read;
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut buf = [0u8; 8192];
    let Ok(n) = file.read(&mut buf) else {
        return false;
    };
    crate::encoding::looks_like_text(&buf[..n])
}

/// Image formats the viewer can display. Shown in the tree but never
/// searched or opened as text.
pub const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "tiff", "tif",
];

pub fn is_image_file(path: &Path) -> bool {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => IMAGE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()),
        None => false,
    }
}

/// Audio formats the built-in player can handle. Shown in the tree but
/// never searched or opened as text.
pub const AUDIO_EXTENSIONS: &[&str] =
    &["mp3", "wav", "ogg", "oga", "m4a", "flac", "opus", "aac", "weba"];

pub fn is_audio_file(path: &Path) -> bool {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()),
        None => false,
    }
}

/// Video formats the built-in player can handle (playback uses the system's
/// media stack — no codecs are bundled). Shown in the tree, never searched.
pub const VIDEO_EXTENSIONS: &[&str] = &["mp4", "m4v", "webm", "mov", "mkv", "ogv"];

pub fn is_video_file(path: &Path) -> bool {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => VIDEO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()),
        None => false,
    }
}

/// PDF documents — shown in the tree and rendered by the in-app viewer.
pub fn is_pdf_file(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()),
        Some(ext) if ext.eq_ignore_ascii_case("pdf")
    )
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub mtime: u64,
    pub children: Option<Vec<Entry>>,
}

fn walk(dir: &Path, depth: usize) -> Result<Vec<Entry>, String> {
    if depth > 32 {
        return Ok(vec![]);
    }
    let mut dirs: Vec<Entry> = vec![];
    let mut files: Vec<Entry> = vec![];
    let read = fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    for item in read.flatten() {
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue;
        }
        let Ok(ft) = item.file_type() else { continue };
        let mtime = mtime_of(&path).unwrap_or(0);
        if ft.is_dir() {
            dirs.push(Entry {
                children: Some(walk(&path, depth + 1)?),
                name,
                path: path.to_string_lossy().into_owned(),
                is_dir: true,
                mtime,
            });
        } else if ft.is_file()
            && (is_text_file(&path)
                || is_image_file(&path)
                || is_audio_file(&path)
                || is_video_file(&path)
                || is_pdf_file(&path))
        {
            files.push(Entry {
                name,
                path: path.to_string_lossy().into_owned(),
                is_dir: false,
                mtime,
                children: None,
            });
        }
    }
    let sort = |v: &mut Vec<Entry>| {
        v.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    };
    sort(&mut dirs);
    sort(&mut files);
    dirs.extend(files);
    Ok(dirs)
}

/// Async + spawn_blocking: synchronous commands run on the main thread, and
/// walking a big vault there freezes the UI (see collect_notes in query.rs).
#[tauri::command]
pub async fn list_tree(root: String) -> Result<Vec<Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || walk(Path::new(&root), 0))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
struct CorkOrder {
    order: Vec<String>,
}

fn collect_orders(dir: &Path, depth: usize, out: &mut HashMap<String, Vec<String>>) {
    if depth > 32 {
        return;
    }
    if let Ok(text) = fs::read_to_string(dir.join(".corkboard")) {
        if let Ok(parsed) = serde_json::from_str::<CorkOrder>(&text) {
            out.insert(dir.to_string_lossy().into_owned(), parsed.order);
        }
    }
    let Ok(read) = fs::read_dir(dir) else { return };
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue;
        }
        if item.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            collect_orders(&item.path(), depth + 1, out);
        }
    }
}

/// Every folder's manual card order under root — the `.corkboard` files the
/// corkboard mod writes, as dir path → ordered names. The frontend applies
/// them to the sidebar tree so a corkboard rearrange shows there too.
#[tauri::command]
pub async fn folder_orders(root: String) -> Result<HashMap<String, Vec<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = HashMap::new();
        collect_orders(Path::new(&root), 0, &mut out);
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn mtime_of(path: &Path) -> Result<u64, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let t = meta.modified().map_err(|e| e.to_string())?;
    Ok(t.duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64)
}

#[derive(Serialize)]
pub struct FileContent {
    pub content: String,
    pub mtime: u64,
    /// what the file uses on disk ("UTF-8", "windows-1252", …) and its line
    /// endings ("LF" / "CRLF" / "CR"); saves keep both
    pub encoding: String,
    pub eol: &'static str,
}

/// Read any text file. `encoding` overrides the detected one ("reopen with
/// encoding").
#[tauri::command]
pub fn read_file(path: String, encoding: Option<String>) -> Result<FileContent, String> {
    let p = Path::new(&path);
    let bytes = fs::read(p).map_err(|e| format!("{}: {e}", p.display()))?;
    let (content, format) = crate::encoding::decode(&bytes, encoding.as_deref())
        .map_err(|e| format!("{} {e}", p.display()))?;
    crate::encoding::remember(p, format);
    Ok(FileContent {
        content,
        mtime: mtime_of(p)?,
        encoding: format.label(),
        eol: format.eol.label(),
    })
}

/// Change how `path` will be written from the next save on.
#[tauri::command]
pub fn set_file_format(
    path: String,
    encoding: Option<String>,
    eol: Option<String>,
) -> Result<(), String> {
    let p = Path::new(&path);
    let mut format = crate::encoding::format_for(p);
    if let Some(label) = encoding {
        format = format.with_label(&label)?;
    }
    if let Some(label) = eol {
        format.eol = crate::encoding::Eol::from_label(&label).ok_or("unknown line ending")?;
    }
    crate::encoding::remember(p, format);
    Ok(())
}

#[derive(Serialize)]
pub struct ImageContent {
    pub base64: String,
    pub mtime: u64,
}

#[tauri::command]
pub fn read_image(path: String) -> Result<ImageContent, String> {
    use base64::Engine;
    let p = Path::new(&path);
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    Ok(ImageContent {
        base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
        mtime: mtime_of(p)?,
    })
}

#[derive(Serialize)]
pub struct WriteResult {
    pub mtime: u64,
    pub conflict: bool,
    /// the file had to move to UTF-8: the text now has characters its old
    /// encoding (named here) cannot hold
    pub converted_from: Option<String>,
}

/// Atomic save: write to a temp file in the same directory, then rename over
/// the target, so Dropbox never syncs a half-written note. If the file on
/// disk is newer than what the editor last saw, refuse and report a conflict.
#[tauri::command]
pub fn write_file(
    path: String,
    content: String,
    expected_mtime: Option<u64>,
) -> Result<WriteResult, String> {
    let p = PathBuf::from(&path);
    if let (Some(expected), Ok(on_disk)) = (expected_mtime, mtime_of(&p)) {
        if on_disk != expected {
            return Ok(WriteResult { mtime: on_disk, conflict: true, converted_from: None });
        }
    }
    // write through a symlink (a dotfile in a repo, say) instead of replacing it
    let target = fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
    let dir = target.parent().ok_or("path has no parent directory")?;
    let tmp = dir.join(format!(
        ".{}.text-tmp",
        target.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()
    ));
    let mut format = crate::encoding::format_for(&p);
    let mut converted_from = None;
    let bytes = crate::encoding::encode(&content, &format).unwrap_or_else(|| {
        converted_from = Some(format.label());
        format.encoding = encoding_rs::UTF_8;
        crate::encoding::encode(&content, &format).expect("UTF-8 holds any text")
    });
    crate::history::before_overwrite(&path, expected_mtime.is_none());
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    // the rename would otherwise replace the target's permissions (a script's
    // executable bit, a private file's 0600) with a new file's defaults
    if let Ok(meta) = fs::metadata(&p) {
        let _ = fs::set_permissions(&tmp, meta.permissions());
    }
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    crate::encoding::remember(&p, format);
    Ok(WriteResult { mtime: mtime_of(&p)?, conflict: false, converted_from })
}

#[tauri::command]
pub fn stat_mtime(path: String) -> Result<u64, String> {
    mtime_of(Path::new(&path))
}

#[tauri::command]
pub fn create_file(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.exists() {
        return Err(format!("{} already exists", p.display()));
    }
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(p, b"").map_err(|e| e.to_string())
}

// Drafts: writing that has no home yet. A draft is a real file from its first
// keystroke (so autosave, history, and crashes are all non-events), kept beside
// the config until "save as" moves it somewhere.

fn drafts_dir() -> Result<PathBuf, String> {
    Ok(crate::themes::config_dir()?.join("drafts"))
}

/// Start an empty draft named `name` ("draft 2026-12-13.md"); returns its path.
#[tauri::command]
pub fn new_draft(name: String) -> Result<String, String> {
    let dir = drafts_dir()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dedup_path(&dir, &name);
    fs::write(&path, b"").map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Remove `path` if it is a draft nothing was ever written in.
#[tauri::command]
pub fn discard_empty_draft(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.parent() == Some(drafts_dir()?.as_path()) && fs::metadata(p).is_ok_and(|m| m.len() == 0) {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Move a file to where a save dialog pointed. The dialog has already asked
/// about replacing anything there, and it may be on another filesystem.
#[tauri::command]
pub fn move_file(from: String, to: String) -> Result<(), String> {
    if from == to || fs::rename(&from, &to).is_ok() {
        return Ok(());
    }
    fs::copy(&from, &to).map_err(|e| format!("{to}: {e}"))?;
    fs::remove_file(&from).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_dir(path: String) -> Result<(), String> {
    fs::create_dir_all(Path::new(&path)).map_err(|e| e.to_string())
}

/// First free path for `name` in `dir`: name.png, name-1.png, name-2.png…
fn dedup_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    (1..)
        .map(|n| dir.join(format!("{stem}-{n}{ext}")))
        .find(|p| !p.exists())
        .unwrap()
}

/// Copy an outside file (drag-drop) into `dest_dir`, deduplicating the name.
/// Returns the final path.
#[tauri::command]
pub fn import_file(src: String, dest_dir: String) -> Result<String, String> {
    let src = PathBuf::from(&src);
    let name = src
        .file_name()
        .ok_or("source has no file name")?
        .to_string_lossy()
        .into_owned();
    let dir = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dedup_path(&dir, &name);
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Write base64 bytes (clipboard image paste) into `dest_dir` as `name`,
/// deduplicating. Returns the final path.
#[tauri::command]
pub fn write_base64(dest_dir: String, name: String, base64: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64)
        .map_err(|e| e.to_string())?;
    let dir = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dedup_path(&dir, &name);
    fs::write(&dest, bytes).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Free path for `name` in `dir`, inserting " copy" (then " copy 2"…) before
/// the extension when the name is taken — for duplicate / paste in the tree.
fn copy_dest(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    let first = dir.join(format!("{stem} copy{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{stem} copy {n}{ext}")))
        .find(|p| !p.exists())
        .unwrap()
}

fn copy_recursive(src: &Path, dest: &Path) -> Result<(), String> {
    if src.is_dir() {
        fs::create_dir_all(dest).map_err(|e| e.to_string())?;
        for item in fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
            copy_recursive(&item.path(), &dest.join(item.file_name()))?;
        }
    } else {
        fs::copy(src, dest).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Copy a file or folder into `dest_dir` ("paste"/"duplicate" in the tree),
/// appending " copy" to the name when it would collide. Returns the new path.
#[tauri::command]
pub fn copy_path(src: String, dest_dir: String) -> Result<String, String> {
    let src = PathBuf::from(&src);
    let name = src
        .file_name()
        .ok_or("source has no file name")?
        .to_string_lossy()
        .into_owned();
    let dir = PathBuf::from(&dest_dir);
    if src.is_dir() && (dir == src || dir.starts_with(&src)) {
        return Err("cannot copy a folder into itself".into());
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = copy_dest(&dir, &name);
    copy_recursive(&src, &dest)?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Overwrite `path` with base64 bytes (image editing tools).
#[tauri::command]
pub fn overwrite_base64(path: String, base64: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64)
        .map_err(|e| e.to_string())?;
    fs::write(Path::new(&path), bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
    if Path::new(&to).exists() {
        return Err(format!("{to} already exists"));
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn trash_path(path: String) -> Result<(), String> {
    trash::delete(Path::new(&path)).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- mod primitives
//
// Generic filesystem capabilities exposed to mods (see MOD_API.md). They take
// absolute destination paths and create parent directories as needed, so a mod
// can lay down a generated tree (e.g. a static site) without bespoke backend
// code per feature.

/// Read any file as base64 — for binary attachments a mod needs to copy or
/// upload (the static-site generator uses this for the GitHub Pages sink).
#[tauri::command]
pub fn read_base64(path: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = fs::read(Path::new(&path)).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// Write text to an exact path, creating parent directories. Non-atomic and
/// without the editor's conflict check — meant for generated output, not notes.
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(p, content.as_bytes()).map_err(|e| format!("{}: {e}", p.display()))
}

/// Copy a file to an exact destination path, creating parent directories.
#[tauri::command]
pub fn copy_file(src: String, dest: String) -> Result<(), String> {
    let dest = Path::new(&dest);
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::copy(Path::new(&src), dest).map_err(|e| format!("{}: {e}", dest.display()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str, bytes: &[u8]) -> PathBuf {
        let p = std::env::temp_dir().join(format!("text-test-{}-{}", std::process::id(), name));
        fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn unknown_extension_text_is_included() {
        let p = tmp("app.gradle", b"plugins { id 'java' }\n");
        assert!(is_text_file(&p));
        fs::remove_file(&p).ok();
    }

    #[test]
    fn unknown_extension_binary_is_excluded() {
        let p = tmp("blob.dat", &[0x00, 0x01, 0x02, 0xff, 0xfe]);
        assert!(!is_text_file(&p));
        fs::remove_file(&p).ok();
    }

    #[test]
    fn media_is_not_text() {
        // a .png is media even if (improbably) its bytes look texty
        let p = tmp("pic.png", b"not really a png");
        assert!(!is_text_file(&p));
        assert!(is_image_file(&p));
        fs::remove_file(&p).ok();
    }

    #[cfg(unix)]
    #[test]
    fn saving_keeps_encoding_endings_and_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let p = tmp("legacy.sh", b"echo caf\xe9 d\xe9j\xe0 vu\r\n");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        let path = p.to_string_lossy().into_owned();
        let file = read_file(path.clone(), None).unwrap();
        assert_eq!((file.encoding.as_str(), file.eol), ("windows-1252", "CRLF"));

        let edited = format!("{}ls\n", file.content);
        let saved = write_file(path.clone(), edited.clone(), Some(file.mtime)).unwrap();
        assert!(!saved.conflict && saved.converted_from.is_none());
        assert_eq!(fs::read(&p).unwrap(), b"echo caf\xe9 d\xe9j\xe0 vu\r\nls\r\n");
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o755);

        // a character windows-1252 lacks moves the file to UTF-8, and says so
        let saved = write_file(path, edited + "猫\n", None).unwrap();
        assert_eq!(saved.converted_from.as_deref(), Some("windows-1252"));
        assert!(String::from_utf8(fs::read(&p).unwrap()).unwrap().ends_with("ls\r\n猫\r\n"));
        fs::remove_file(&p).ok();
    }

    #[test]
    fn curated_and_extensionless_are_text() {
        assert!(is_text_file(Path::new("notes/todo.md")));
        assert!(is_text_file(Path::new("data/config.yaml")));
        assert!(is_text_file(Path::new("LICENSE")));
    }
}
