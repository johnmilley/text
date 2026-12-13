import type { Theme } from "./api";

/**
 * Themes are applied by setting CSS custom properties on :root; both the UI
 * stylesheet and the CodeMirror theme read everything through var(--token).
 * A theme's optional raw CSS rides along in a dedicated <style> tag.
 */
const TOKEN_DEFAULTS: Record<string, string> = {
  bg: "#151618",
  "bg-panel": "#1b1d20",
  "bg-hover": "#222428",
  fg: "#d4d4d0",
  "fg-muted": "#84878c",
  accent: "#8fb4d8",
  heading: "#e8e6e0",
  link: "#8fb4d8",
  tag: "#a8a3c7",
  quote: "#9aa3a8",
  code: "#c9b99a",
  "code-bg": "#1f2125",
  border: "#26282c",
  cursor: "#d4d4d0",
  selection: "#2c3a48",
};

const FONT_DEFAULTS: Record<string, string> = {
  editor: "ui-monospace, monospace",
  ui: "system-ui, sans-serif",
};

/** config.editor_font: a font stack that wins over the theme's editor font. */
let editorFontOverride: string | null = null;
let currentTheme: Theme | null = null;

export function applyTheme(theme: Theme) {
  currentTheme = theme;
  const root = document.documentElement;
  // ==highlight== wash: themes may set their own; the fallback tracks dark/light
  const defaults = { ...TOKEN_DEFAULTS, highlight: theme.dark ? "#4d4020" : "#ffef9e" };
  for (const [token, fallback] of Object.entries(defaults)) {
    root.style.setProperty(`--${token}`, theme.colors[token] ?? fallback);
  }
  for (const [token, fallback] of Object.entries(FONT_DEFAULTS)) {
    root.style.setProperty(`--font-${token}`, theme.fonts[token] ?? fallback);
  }
  if (editorFontOverride) root.style.setProperty("--font-editor", editorFontOverride);
  applyCodeFont();
  root.dataset.dark = String(theme.dark);
  // browser / iOS status-bar tint follows the theme's chrome colour, and
  // color-scheme keeps native controls (scrollbars, pickers) in step
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme.colors["bg-panel"] ?? TOKEN_DEFAULTS["bg-panel"]);
  root.style.colorScheme = theme.dark ? "dark" : "light";

  let style = document.getElementById("theme-css");
  if (!style) {
    style = document.createElement("style");
    style.id = "theme-css";
    document.head.appendChild(style);
  }
  style.textContent = theme.css ?? "";
}

/** Source files need fixed-width columns: use the editor font when it is
 * monospaced, else a bundled one. */
function applyCodeFont() {
  const root = document.documentElement.style;
  const font = root.getPropertyValue("--font-editor");
  root.setProperty(
    "--font-code",
    /monospace/.test(font) ? font : "'JetBrains Mono', ui-monospace, monospace",
  );
}

/** UI button size: `--btn` is the square every icon button occupies (28px at
 * 1×). Icons grow more slowly than the button around them, or a 2× bar
 * would be all glyph and no air. */
export function setButtonScale(scale: number) {
  const s = Math.min(4, Math.max(1, scale || 1));
  const root = document.documentElement.style;
  root.setProperty("--btn", `${Math.round(28 * s)}px`);
  root.setProperty("--icon", `${Math.round(17 * (1 + (s - 1) * 0.5))}px`);
  root.setProperty("--strip", `${Math.round(30 * (1 + (s - 1) * 0.35))}px`);
}

/** Set (or with null/"" clear) the editor font override and apply it now. */
export function setEditorFont(stack: string | null) {
  editorFontOverride = stack || null;
  const root = document.documentElement;
  root.style.setProperty(
    "--font-editor",
    editorFontOverride ?? currentTheme?.fonts.editor ?? FONT_DEFAULTS.editor,
  );
  applyCodeFont();
}

export function setEditorMargin(px: number) {
  document.documentElement.style.setProperty("--editor-margin", `${px}px`);
}

/** Cap the text column at `ch` characters, centered when the pane is wider
 * (0 = fill the pane, the pre-0.2.8 behaviour). 100vw stands in for "no
 * limit": no pane can be wider than the viewport, and it keeps the editor's
 * and preview's calc()/max() expressions valid. `ch` resolves against each
 * pane's own font, so editor and preview measure their own characters. */
export function setLineWidth(ch: number) {
  document.documentElement.style.setProperty(
    "--line-width",
    ch > 0 ? `${ch}ch` : "100vw",
  );
}

export function setFontSize(px: number) {
  document.documentElement.style.setProperty("--editor-font-size", `${px}px`);
}

export function setUiFontSize(px: number) {
  document.documentElement.style.setProperty("--ui-font-size", `${px}px`);
}
