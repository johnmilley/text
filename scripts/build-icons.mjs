/**
 * Generates src/icons/<pack>.ts and THIRD_PARTY_ICONS.md from the published
 * icon packages. Only the ~70 glyphs the app draws are kept from each pack.
 *
 *   mkdir /tmp/icons && cd /tmp/icons && npm init -y
 *   npm i --ignore-scripts lucide-static @phosphor-icons/core @tabler/icons \
 *     iconoir @material-symbols/svg-400
 *   node <repo>/scripts/build-icons.mjs /tmp/icons/node_modules
 *
 * To add an icon: add a row to ICONS with its name in each pack, rerun.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const modules = process.argv[2];
const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

const PACKS = {
  lucide: { pkg: "lucide-static", label: "Lucide", file: (n) => `icons/${n}.svg` },
  phosphor: { pkg: "@phosphor-icons/core", label: "Phosphor", file: (n) => `assets/regular/${n}.svg` },
  tabler: { pkg: "@tabler/icons", label: "Tabler", file: (n) => `icons/outline/${n}.svg` },
  iconoir: { pkg: "iconoir", label: "Iconoir", file: (n) => `icons/regular/${n}.svg` },
  material: { pkg: "@material-symbols/svg-400", label: "Material Symbols", file: (n) => `rounded/${n}.svg` },
};

// name: [lucide, phosphor, tabler, iconoir, material]
const ICONS = {
  // top bar
  sidebar: ["panel-left", "sidebar-simple", "layout-sidebar", "sidebar-collapse", "dock_to_right"],
  back: ["arrow-left", "arrow-left", "arrow-left", "arrow-left", "arrow_back"],
  forward: ["arrow-right", "arrow-right", "arrow-right", "arrow-right", "arrow_forward"],
  preview: ["eye", "eye", "eye", "eye", "visibility"],
  edit: ["pencil", "pencil-simple", "pencil", "edit-pencil", "edit"],
  capture: ["notebook-pen", "note-pencil", "edit", "page-edit", "edit_note"],
  calendar: ["calendar-days", "calendar-dots", "calendar-month", "calendar", "calendar_month"],
  corkboard: ["layout-grid", "squares-four", "layout-grid", "view-grid", "grid_view"],
  scratchpad: ["sticky-note", "note", "note", "notes", "sticky_note_2"],
  settings: ["sliders-horizontal", "sliders-horizontal", "adjustments-horizontal", "settings", "tune"],
  writing: ["feather", "feather", "feather", "design-nib", "stylus"],
  terminal: ["square-terminal", "terminal-window", "terminal-2", "terminal", "terminal"],
  minimize: ["minus", "minus", "minus", "minus", "remove"],
  maximize: ["square", "square", "square", "square", "crop_square"],
  close: ["x", "x", "x", "xmark", "close"],
  // sidebar and tabs
  files: ["files", "files", "files", "multiple-pages", "folder_copy"],
  search: ["search", "magnifying-glass", "search", "search", "search"],
  links: ["link-2", "link-simple", "link", "link", "link"],
  "new-note": ["file-plus", "file-plus", "file-plus", "page-plus", "note_add"],
  "new-folder": ["folder-plus", "folder-plus", "folder-plus", "folder-plus", "create_new_folder"],
  collapse: ["list-collapse", "arrows-in-line-vertical", "fold", "collapse", "unfold_less"],
  plus: ["plus", "plus", "plus", "plus", "add"],
  minus: ["minus", "minus", "minus", "minus", "remove"],
  "rotate-left": ["rotate-ccw", "arrow-counter-clockwise", "rotate-2", "undo-circle", "rotate_left"],
  "rotate-right": ["rotate-cw", "arrow-clockwise", "rotate-clockwise-2", "redo-circle", "rotate_right"],
  "chevron-right": ["chevron-right", "caret-right", "chevron-right", "nav-arrow-right", "chevron_right"],
  "chevron-left": ["chevron-left", "caret-left", "chevron-left", "nav-arrow-left", "chevron_left"],
  "chevron-down": ["chevron-down", "caret-down", "chevron-down", "nav-arrow-down", "keyboard_arrow_down"],
  "chevron-up": ["chevron-up", "caret-up", "chevron-up", "nav-arrow-up", "keyboard_arrow_up"],
  // file types
  note: ["file-text", "file-text", "file-text", "page", "description"],
  image: ["image", "image", "photo", "media-image", "image"],
  pdf: ["book-open-text", "file-pdf", "file-type-pdf", "book", "picture_as_pdf"],
  audio: ["music", "music-note", "music", "music-double-note", "music_note"],
  video: ["film", "film-strip", "movie", "movie", "movie"],
  code: ["file-code", "file-code", "file-code", "code", "code"],
  data: ["table", "table", "table", "table", "table"],
  file: ["file", "file", "file", "empty-page", "draft"],
  folder: ["folder", "folder", "folder", "folder", "folder"],
  // writing
  undo: ["undo-2", "arrow-u-up-left", "arrow-back-up", "undo", "undo"],
  redo: ["redo-2", "arrow-u-up-right", "arrow-forward-up", "redo", "redo"],
  command: ["command", "command", "command", "apple-shortcuts", "keyboard_command_key"],
  "hide-keyboard": ["keyboard-off", "keyboard", "keyboard-hide", "fast-arrow-down", "keyboard_hide"],
  heading: ["heading", "text-h", "heading", "text-size", "format_h1"],
  bold: ["bold", "text-b", "bold", "bold", "format_bold"],
  italic: ["italic", "text-italic", "italic", "italic", "format_italic"],
  strike: ["strikethrough", "text-strikethrough", "strikethrough", "strikethrough", "strikethrough_s"],
  highlight: ["highlighter", "highlighter", "highlight", "fill-color", "ink_highlighter"],
  "inline-code": ["code", "code", "code", "code-brackets", "code"],
  list: ["list", "list-bullets", "list", "list", "format_list_bulleted"],
  "numbered-list": ["list-ordered", "list-numbers", "list-numbers", "numbered-list-left", "format_list_numbered"],
  task: ["list-todo", "check-square", "checkbox", "check-square", "check_box"],
  quote: ["text-quote", "quotes", "blockquote", "quote", "format_quote"],
  link: ["link", "link", "link", "link", "link"],
  wikilink: ["brackets", "brackets-square", "brackets", "code-brackets-square", "data_array"],
  footnote: ["superscript", "text-superscript", "superscript", "asterisk", "superscript"],
  "page-break": ["separator-horizontal", "arrows-out-line-vertical", "page-break", "divide-three", "insert_page_break"],
  table: ["table", "table", "table", "table-2-columns", "table"],
  rule: ["minus", "minus", "separator-horizontal", "minus", "horizontal_rule"],
  export: ["file-down", "file-arrow-down", "file-export", "download", "file_save"],
};

const order = Object.keys(PACKS);
let bad = 0;
let credits =
  "# Icon packs\n\nGenerated by `scripts/build-icons.mjs`. The app ships a small subset of each\n" +
  "pack below; pick one in settings → appearance → icons.\n";

for (const [i, id] of order.entries()) {
  const { pkg, label, file } = PACKS[id];
  const base = join(modules, pkg);
  const out = {};
  for (const [name, names] of Object.entries(ICONS)) {
    const path = join(base, file(names[i]));
    if (!existsSync(path)) {
      console.error(`${id}: no "${names[i]}" (for ${name})`);
      bad++;
      continue;
    }
    const svg = readFileSync(path, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    const [, attrs, body] = /<svg([^>]*)>([\s\S]*)<\/svg>/.exec(svg);
    const viewBox = /viewBox="([^"]+)"/.exec(attrs)[1];
    const stroked = /stroke="currentColor"/.test(attrs + body);
    const width = /stroke-width="([^"]+)"/.exec(attrs)?.[1] ?? "1.5";
    const paint = stroked
      ? `fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`
      : `fill="currentColor"`;
    out[name] =
      `<svg viewBox="${viewBox}" ${paint} aria-hidden="true">` +
      body.replace(/<path stroke="none" d="M0 0h24v24H0z" fill="none"\s*\/>/, "").replace(/\s*\n\s*/g, "").trim() +
      "</svg>";
  }
  const meta = JSON.parse(readFileSync(join(base, "package.json"), "utf8"));
  writeFileSync(
    join(repo, "src/icons", `${id}.ts`),
    `// ${label} ${meta.version} (${meta.license}). Generated by scripts/build-icons.mjs; do not edit.\n` +
      `export default ${JSON.stringify(out, null, 1)} as Record<string, string>;\n`,
  );
  const license = ["LICENSE", "LICENSE.md", "license"].map((f) => join(base, f)).find(existsSync);
  credits += `\n## ${label} ${meta.version} (${meta.license})\n\n\`\`\`\n${license ? readFileSync(license, "utf8").trim() : "See the package's published license."}\n\`\`\`\n`;
}
if (bad) process.exit(1);
writeFileSync(join(repo, "THIRD_PARTY_ICONS.md"), credits);
console.log(`${Object.keys(ICONS).length} icons × ${order.length} packs`);
