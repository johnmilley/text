use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

/// One watcher per watched root, shared by the windows showing it and dropped
/// with the last of them (its debounce thread then exits on its own).
/// Re-watching a root replaces its watcher.
pub struct Watchers<W> {
    by_root: HashMap<String, W>,
    /// window label → the root it shows
    showing: HashMap<String, String>,
}

impl<W> Default for Watchers<W> {
    fn default() -> Self {
        Watchers { by_root: HashMap::new(), showing: HashMap::new() }
    }
}

impl<W> Watchers<W> {
    /// `window` now shows `root`; its watcher may still be on the way.
    fn show(&mut self, window: &str, root: &str) {
        self.showing.insert(window.into(), root.into());
        self.prune();
    }

    /// A watcher is set up. It is dropped if every window has moved on since.
    fn add(&mut self, root: String, watcher: W) {
        self.by_root.insert(root, watcher);
        self.prune();
    }

    fn close(&mut self, window: &str) {
        self.showing.remove(window);
        self.prune();
    }

    fn prune(&mut self) {
        let showing = &self.showing;
        self.by_root.retain(|root, _| showing.values().any(|r| r == root));
    }
}

#[derive(Default)]
pub struct WatcherState(Mutex<Watchers<RecommendedWatcher>>);

impl WatcherState {
    pub fn close_window(&self, label: &str) {
        self.0.lock().unwrap().close(label);
    }
}

/// `root` is the watched folder, exactly as the window asked for it.
#[derive(Clone, Serialize)]
struct Changed {
    root: String,
    paths: Vec<String>,
}

/// Watch a notes root and emit a debounced "fs:changed" event with the
/// affected paths. Every window gets it, and reloads its tree only if the root
/// is its own. Used to refresh the tree and detect external edits to the open
/// file (e.g. Dropbox sync).
///
/// Async so the recursive watch setup (one inotify watch per directory) runs
/// off the main thread — sync commands run on it and would freeze the UI.
#[tauri::command]
pub async fn watch_root(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, WatcherState>,
    root: String,
) -> Result<(), String> {
    state.0.lock().unwrap().show(window.label(), &root);
    let (tx, rx) = mpsc::channel::<Vec<String>>();

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        if let Ok(event) = res {
            // Access events fire when files are merely *read* — forwarding
            // them makes opening a file look like an external change, which
            // re-opens it, which reads it again: an endless reload loop.
            if matches!(event.kind, notify::EventKind::Access(_)) {
                return;
            }
            let paths: Vec<String> = event
                .paths
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .filter(|p| !p.ends_with(".text-tmp"))
                .collect();
            if !paths.is_empty() {
                let _ = tx.send(paths);
            }
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(Path::new(&root), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    state.0.lock().unwrap().add(root.clone(), watcher);

    std::thread::spawn(move || {
        // Debounce: collect events for 300ms after the first one, then emit.
        while let Ok(first) = rx.recv() {
            let mut paths = first;
            let deadline = std::time::Instant::now() + Duration::from_millis(300);
            while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
                match rx.recv_timeout(left) {
                    Ok(more) => paths.extend(more),
                    Err(_) => break,
                }
            }
            paths.sort();
            paths.dedup();
            // the search cache holds file text keyed by mtime+len; a rewrite
            // inside the same second at the same length would look unchanged
            crate::search::invalidate_cache(&paths);
            let _ = app.emit("fs:changed", Changed { root: root.clone(), paths });
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roots(w: &Watchers<u8>) -> Vec<&str> {
        let mut roots: Vec<&str> = w.by_root.keys().map(String::as_str).collect();
        roots.sort();
        roots
    }

    #[test]
    fn a_root_is_watched_only_while_a_window_shows_it() {
        let mut w = Watchers::default();
        for (window, root) in [("main", "/a"), ("win-1", "/a"), ("win-2", "/b")] {
            w.show(window, root);
            w.add(root.into(), 0);
        }
        assert_eq!(roots(&w), ["/a", "/b"]);
        w.show("main", "/c"); // win-1 still shows /a
        w.add("/c".into(), 0);
        assert_eq!(roots(&w), ["/a", "/b", "/c"]);
        w.close("win-1");
        w.close("win-2");
        assert_eq!(roots(&w), ["/c"]);
    }

    #[test]
    fn a_slow_watcher_for_a_folder_already_left_is_dropped() {
        let mut w = Watchers::default();
        w.show("main", "/big");
        w.show("main", "/small");
        w.add("/small".into(), 0);
        w.add("/big".into(), 0);
        assert_eq!(roots(&w), ["/small"]);
    }
}
