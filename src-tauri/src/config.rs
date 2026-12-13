use crate::themes::config_dir;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;

/// Comment header written at the top of config.toml on every save, so the
/// file documents itself (the serializer alone would strip comments).
const HEADER: &str = r#"# text — config
#
# Ctrl+, opens the settings panel, which manages this file. It also stays
# hand-editable ("open config.toml" in settings) and applies when saved.
# Values:
#
#   theme         a file stem from the themes folder (~/.config/text/themes);
#                 the "theme" key below opens a picker with all of them
#   font_size     editor text size      (fixed keys: Ctrl+= / Ctrl+-)
#   ui_font_size  sidebar/dialog size   (fixed keys: Ctrl+Shift+= / Ctrl+Shift+-,
#                 Ctrl+0 resets both)
#   editor_font   CSS font stack for the editor; "" uses the theme's font.
#                 The "editor_font" key (Ctrl+Shift+E) opens a curated picker.
#   editor_margin minimum horizontal space (px) between the text and the
#                 window edge
#   line_width    longest line, in characters, before text wraps — the column
#                 centers when the window is wider (0 = fill the window).
#                 Also applies to the preview pane; writing mode caps at 68.
#   line_numbers  show a line-number gutter in the editor (off by default)
#   highlight_line subtly tint the cursor's line (on by default)
#   vim_mode      modal editing via codemirror-vim
#   single_line_breaks  render every newline as a line break in the preview /
#                 exported HTML (wysiwyg), instead of joining wrapped lines
#                 into one paragraph (CommonMark default)
#   root          last opened notes folder (managed by the app)
#   recent_roots  folder-switcher history (managed by the app)
#   pinned_roots  folders kept at the top of the switcher (pin/unpin there)
#   daily_dir     daily notes folder, relative to the root
#                 (notes are created as daily_dir/YYYY/MM/YYYY-MM-DD.md)
#   image_dir     where dropped/pasted images land, relative to the root
#                 ("" = the root itself)
#   sidebar_right put the sidebar on the right edge instead of the left
#   writing_sidebar  keep the file sidebar visible in writing mode
#   writing_typewriter  typewriter scrolling in writing mode (the cursor line
#                 holds a fixed spot on screen as you type)
#   typewriter_anchor  where that line sits: "top" (upper third) or "center"
#   spellcheck    underline misspelled words in the editor (browser/OS dictionary)
#   live_preview  hide markdown syntax except on the line being edited, so the
#                 note reads like the rendered page while you write it (on by
#                 default). The file on disk is untouched either way; turn it
#                 off for plain source with every marker visible
#   status_bar    show words / characters / line:col along the bottom edge
#   preview_replaces_editor  on desktop, markdown preview replaces the editor
#                 pane instead of showing beside it (phones always replace)
#   show_extensions  show file name endings (.md, .txt) in tabs, the title and
#                 the file tree; off leaves the icons to tell types apart
#   button_scale  size of the UI buttons: 1 is compact, 2 is the default
#   toolbar_labels  show names under the top-bar icons
#   icon_pack     "material", "lucide", "phosphor", "tabler" or "iconoir"
#   format_toolbar  desktop: a row of markdown buttons (headings, bold, lists,
#                 footnotes, page breaks) above the editor
#   terminal      terminal app that "open in terminal" starts, e.g. "kitty";
#                 "" picks the first one installed
#   paper         PDF page size: "letter", "a4", or "" to go by your region
#   toolbar_capture   show the quick-capture icon in the top bar
#   toolbar_calendar  show the daily-note calendar icon in the top bar
#   toolbar_corkboard show the corkboard icon in the top bar
#   toolbar_scratchpad  show the scratchpad icon in the top bar
#   toolbar_preview   show the edit/preview toggle icon in the top bar
#   toolbar_order     display order of the capture/calendar/corkboard/
#                 scratchpad icons
#
# Version history (Ctrl+Shift+H) is kept beside this file, under
# history/<note>-<hash>/, one snapshot every couple of minutes while a note
# is being edited. It is outside your notes folder on purpose, so it never
# syncs and never shows up in the file tree. Delete the directory to forget
# everything; nothing else depends on it.
#
# [keys] rebinds the app shortcuts. Format: modifiers + key, e.g.
# "ctrl+shift+f", "ctrl+,", "alt+d". Modifiers: ctrl, shift, alt.
# The "shortcuts" action (Ctrl+/ by default) shows the full reference.
# Editor keys are fixed: Ctrl+B/I bold/italic, Ctrl+Shift+X strikethrough,
# Ctrl+K link, Ctrl+1..6 headings, Ctrl+Enter follow wikilink.
"#;

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// theme id (file stem in the themes dir)
    pub theme: String,
    pub font_size: u16,
    pub ui_font_size: u16,
    /// editor font stack override; "" = use the theme's editor font
    pub editor_font: String,
    /// minimum horizontal space (px) between the editor text and the window edge
    pub editor_margin: u16,
    /// longest line in characters before text wraps; the column centers in
    /// wider windows (0 = fill the window)
    pub line_width: u16,
    /// show a line-number gutter in the editor
    pub line_numbers: bool,
    /// subtly tint the line the cursor is on
    pub highlight_line: bool,
    pub vim_mode: bool,
    /// render each single newline as a line break (wysiwyg) instead of the
    /// CommonMark default of joining wrapped lines into one paragraph
    pub single_line_breaks: bool,
    /// last opened notes folder
    pub root: Option<String>,
    /// recently opened folders, newest first (for the folder switcher)
    pub recent_roots: Vec<String>,
    /// folders pinned to the top of the folder switcher (managed by the app)
    pub pinned_roots: Vec<String>,
    /// folder for daily notes, relative to the notes root
    pub daily_dir: String,
    /// where dropped/pasted images land, relative to the notes root
    /// ("" = the root itself)
    pub image_dir: String,
    pub sidebar_width: u16,
    /// put the sidebar on the right edge instead of the left
    pub sidebar_right: bool,
    /// keep the file sidebar visible in writing mode (called zen before 1.0)
    #[serde(alias = "zen_sidebar")]
    pub writing_sidebar: bool,
    /// typewriter scrolling in writing mode (cursor line holds a fixed spot)
    #[serde(alias = "zen_typewriter")]
    pub writing_typewriter: bool,
    /// where the typewriter line sits: "top" (upper third) or "center"
    pub typewriter_anchor: String,
    /// underline misspelled words in the editor (browser/OS dictionary)
    pub spellcheck: bool,
    /// hide markdown syntax except on the line being edited
    pub live_preview: bool,
    /// word/char/cursor counters along the bottom edge
    pub status_bar: bool,
    /// on desktop, preview replaces the editor pane instead of a side-by-side split
    pub preview_replaces_editor: bool,
    /// file name endings in tabs, title and tree
    pub show_extensions: bool,
    /// UI button size multiplier (1 = compact)
    pub button_scale: f64,
    /// names under the top-bar icons
    pub toolbar_labels: bool,
    /// which bundled icon set to draw the UI with
    pub icon_pack: String,
    /// desktop markdown button row above the editor
    pub format_toolbar: bool,
    /// terminal app for "open in terminal" ("" = first one installed)
    pub terminal: String,
    /// PDF page size: "letter", "a4", "" = by region
    pub paper: String,
    /// show the quick-capture icon in the top bar
    pub toolbar_capture: bool,
    /// show the daily-note calendar icon in the top bar
    pub toolbar_calendar: bool,
    /// show the corkboard icon in the top bar
    pub toolbar_corkboard: bool,
    /// show the scratchpad icon in the top bar
    pub toolbar_scratchpad: bool,
    /// show the terminal icon in the top bar
    pub toolbar_terminal: bool,
    /// show the edit/preview toggle icon in the top bar
    pub toolbar_preview: bool,
    /// display order of the capture/calendar/corkboard/scratchpad top-bar icons
    pub toolbar_order: Vec<String>,
    /// app-level shortcut overrides: action -> "ctrl+shift+x" style combo
    pub keys: BTreeMap<String, String>,
}

fn default_keys() -> BTreeMap<String, String> {
    [
        ("quick_switch", "ctrl+p"),
        ("new_note", "ctrl+n"),
        ("daily_note", "ctrl+shift+d"),
        ("open_folder", "ctrl+o"),
        ("switch_folder", "ctrl+shift+o"),
        ("search", "ctrl+shift+f"),
        ("backlinks", "ctrl+shift+b"),
        ("theme", "ctrl+shift+t"),
        ("editor_font", "ctrl+shift+e"),
        ("share", "ctrl+shift+s"),
        ("config", "ctrl+,"),
        ("shortcuts", "ctrl+/"),
        ("toggle_sidebar", "ctrl+\\"),
        ("new_tab", "ctrl+t"),
        ("close_tab", "ctrl+w"),
        ("next_tab", "ctrl+tab"),
        ("prev_tab", "ctrl+shift+tab"),
        ("new_window", "ctrl+shift+n"),
        ("split", "ctrl+shift+\\"),
        ("preview", "ctrl+shift+m"),
        ("focus_tree", "ctrl+e"),
        ("calendar", "ctrl+shift+c"),
        ("writing_mode", "alt+z"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect()
}

/// (action, old default, new default): stored combos still equal to a
/// retired default move to the new one on load, so rebound defaults don't
/// strand users on stale keys (their own custom combos are left alone).
const KEY_MIGRATIONS: &[(&str, &str, &str)] = &[
    ("daily_note", "ctrl+t", "ctrl+shift+d"),
    ("new_tab", "ctrl+shift+n", "ctrl+t"),
    ("new_window", "ctrl+alt+n", "ctrl+shift+n"),
];

impl Default for Config {
    fn default() -> Self {
        Config {
            theme: "text-dark".into(),
            font_size: 15,
            ui_font_size: 13,
            editor_font: "".into(),
            editor_margin: 24,
            line_width: 80,
            line_numbers: false,
            highlight_line: true,
            vim_mode: false,
            single_line_breaks: false,
            root: None,
            recent_roots: vec![],
            pinned_roots: vec![],
            daily_dir: "daily".into(),
            image_dir: "".into(),
            sidebar_width: 240,
            sidebar_right: false,
            writing_sidebar: false,
            writing_typewriter: true,
            typewriter_anchor: "top".into(),
            spellcheck: false,
            live_preview: true,
            status_bar: false,
            preview_replaces_editor: false,
            show_extensions: true,
            button_scale: 2.0,
            toolbar_labels: false,
            icon_pack: "material".into(),
            format_toolbar: false,
            terminal: "".into(),
            paper: "".into(),
            toolbar_capture: true,
            toolbar_calendar: true,
            toolbar_corkboard: true,
            toolbar_scratchpad: true,
            toolbar_terminal: false,
            toolbar_preview: true,
            toolbar_order: vec!["capture".into(), "calendar".into(), "corkboard".into(), "scratchpad".into()],
            keys: default_keys(),
        }
    }
}

#[tauri::command]
pub fn load_config() -> Result<Config, String> {
    let path = config_dir()?.join("config.toml");
    let mut config: Config = match fs::read_to_string(&path) {
        Ok(src) => toml::from_str(&src).map_err(|e| e.to_string())?,
        Err(_) => Config::default(),
    };
    // zen mode became writing mode; a custom key for it carries over
    if let Some(combo) = config.keys.remove("zen") {
        config.keys.insert("writing_mode".into(), combo);
    }
    for (action, old, new) in KEY_MIGRATIONS {
        if config.keys.get(*action).is_some_and(|c| c == old) {
            config.keys.insert((*action).to_string(), (*new).to_string());
        }
    }
    Ok(config)
}

#[tauri::command]
pub fn save_config(config: Config) -> Result<(), String> {
    let dir = config_dir()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let src = toml::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(dir.join("config.toml"), format!("{HEADER}\n{src}")).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_zen_settings_still_load() {
        let c: Config = toml::from_str("zen_sidebar = true\nzen_typewriter = false\n").unwrap();
        assert!(c.writing_sidebar && !c.writing_typewriter);
        assert!(c.show_extensions && c.button_scale == 2.0); // new fields default
        let again: Config = toml::from_str(&toml::to_string_pretty(&c).unwrap()).unwrap();
        assert!(again.writing_sidebar);
    }
}
