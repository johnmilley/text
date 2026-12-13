//! One-time move from the app's previous name. It shipped as `pt` from
//! v0.3.0 to v0.3.2; everything it left on disk follows it back to `text`, so
//! an upgrade keeps its settings, themes, file history, open tabs, and window
//! position. Each step is keyed on the old location existing, so after the
//! first launch this is a handful of failed `stat`s.

use std::fs;
use std::path::{Path, PathBuf};

const OLD_ID: &str = "com.johnathan.pt";
const NEW_ID: &str = "com.johnathan.text";

pub fn run() {
    if let Some(base) = dirs::config_dir() {
        migrate_config(&base);
    }
    // the webview's own storage (localStorage holds the open tabs and recents)
    // and the window-state plugin's file live under the bundle identifier
    let mut bases: Vec<PathBuf> = [
        dirs::data_dir(),
        dirs::data_local_dir(),
        dirs::config_dir(),
        dirs::cache_dir(),
        dirs::home_dir().map(|h| h.join("Library/WebKit")), // macOS
    ]
    .into_iter()
    .flatten()
    .collect();
    bases.sort();
    bases.dedup();
    for base in bases {
        take_over(&base.join(OLD_ID), &base.join(NEW_ID));
    }
}

/// Move `old` to `new`. Something already at `new` dates from before the app
/// was called `pt`, so it is stale: it is set aside as `<new>.old`, never
/// deleted. If that name is taken too, nothing is touched.
fn take_over(old: &Path, new: &Path) -> bool {
    if !old.exists() {
        return false;
    }
    if new.exists() {
        let mut aside = new.as_os_str().to_owned();
        aside.push(".old");
        let aside = PathBuf::from(aside);
        if aside.exists() || fs::rename(new, &aside).is_err() {
            return false;
        }
    }
    fs::rename(old, new).is_ok()
}

fn migrate_config(base: &Path) {
    let dir = base.join("text");
    if !take_over(&base.join("pt"), &dir) {
        return;
    }
    // the app's own theme pair carried the old name; edits made to them stay
    let themes = dir.join("themes");
    for (old, new, old_label, new_label) in [
        ("pt-dark", "text-dark", "\"PT Dark\"", "\"Text Dark\""),
        ("pt-light", "text-light", "\"PT Light\"", "\"Text Light\""),
    ] {
        let to = themes.join(format!("{new}.toml"));
        if take_over(&themes.join(format!("{old}.toml")), &to) {
            if let Ok(src) = fs::read_to_string(&to) {
                let _ = fs::write(&to, src.replace(old_label, new_label));
            }
        }
        take_over(
            &themes.join(format!("{old}.css")),
            &themes.join(format!("{new}.css")),
        );
    }
    let config = dir.join("config.toml");
    if let Ok(src) = fs::read_to_string(&config) {
        let fixed = src
            .replace("theme = \"pt-dark\"", "theme = \"text-dark\"")
            .replace("theme = \"pt-light\"", "theme = \"text-light\"");
        if fixed != src {
            let _ = fs::write(&config, fixed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("text-migrate-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn config_follows_the_rename() {
        let base = sandbox("config");
        let old = base.join("pt/themes");
        fs::create_dir_all(&old).unwrap();
        fs::write(base.join("pt/config.toml"), "theme = \"pt-dark\"\nfont_size = 19\n").unwrap();
        fs::write(old.join("pt-dark.toml"), "name = \"PT Dark\"\n# my edit\n").unwrap();
        fs::write(old.join("text-dark.toml"), "name = \"stale\"\n").unwrap();

        migrate_config(&base);

        assert!(!base.join("pt").exists());
        let config = fs::read_to_string(base.join("text/config.toml")).unwrap();
        assert!(config.contains("theme = \"text-dark\"") && config.contains("font_size = 19"));
        let theme = fs::read_to_string(base.join("text/themes/text-dark.toml")).unwrap();
        assert!(theme.contains("\"Text Dark\"") && theme.contains("# my edit"), "{theme}");
        assert!(base.join("text/themes/text-dark.toml.old").exists());
        // a second run finds nothing to do
        migrate_config(&base);
        assert!(base.join("text/config.toml").exists());
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn stale_data_is_set_aside_not_deleted() {
        let base = sandbox("data");
        fs::create_dir_all(base.join(OLD_ID)).unwrap();
        fs::write(base.join(OLD_ID).join("live"), "1").unwrap();
        fs::create_dir_all(base.join(NEW_ID)).unwrap();
        fs::write(base.join(NEW_ID).join("stale"), "1").unwrap();

        assert!(take_over(&base.join(OLD_ID), &base.join(NEW_ID)));
        assert!(base.join(NEW_ID).join("live").exists());
        assert!(base.join(format!("{NEW_ID}.old")).join("stale").exists());
        fs::remove_dir_all(&base).ok();
    }
}
