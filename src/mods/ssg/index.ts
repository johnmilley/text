/**
 * Static-site-generation mod — the reference example for the text mod API.
 *
 * Publishes a folder of notes as a website: rendered markdown with resolved
 * wikilinks/embeds, a sidebar nav, and three destinations (a local folder,
 * GitHub Pages, or a print-to-PDF page). It reaches the app only through
 * {@link TextAPI}; nothing here imports the editor's internals.
 *
 * This replaces the old built-in "share" feature, reborn as a removable mod.
 */

import type { Mod, TextAPI } from "../types";
import { exportNotePdf, printNote } from "./pdf";
import { openPublishDialog } from "./ui";

export const ssgMod: Mod = {
  id: "ssg",
  name: "Static site / publish",
  activate(app: TextAPI) {
    const publish = (folder: string | null) => {
      if (folder) openPublishDialog(app, folder);
    };
    // publish a single note: the open root anchors asset resolution
    const publishFile = (file: string) => {
      const root = app.currentRoot();
      if (root) openPublishDialog(app, root, file);
    };

    const isNote = (path: string) => /\.(md|markdown|mdown|txt)$/i.test(path);
    const exportPdf = async (path: string | null) => {
      if (!path || !isNote(path)) return;
      try {
        await exportNotePdf(app, path);
      } catch (err) {
        await app.ui.confirm(`could not export the PDF: ${err}`);
      }
    };
    const print = async (path: string | null) => {
      if (!path || !isNote(path)) return;
      try {
        await printNote(app, path);
      } catch (err) {
        await app.ui.confirm(`could not print: ${err}`);
      }
    };
    // Ctrl+P is quick switch, so printing takes Ctrl+Shift+Alt+P
    app.registerCommand({
      id: "print",
      title: "print this note",
      combo: "ctrl+shift+alt+p",
      run: () => void print(app.editor.currentNote()),
    });
    app.addContextMenuItem({
      label: "print…",
      scope: ["file"],
      when: (target) => isNote(target.path),
      run: (target) => void print(target.path),
    });
    app.registerCommand({
      id: "export_pdf",
      title: "export this note as a PDF",
      combo: "ctrl+alt+p",
      run: () => void exportPdf(app.editor.currentNote()),
    });
    app.addContextMenuItem({
      label: "export as PDF…",
      scope: ["file"],
      when: (target) => isNote(target.path),
      run: (target) => void exportPdf(target.path),
    });

    // Ctrl+Shift+S (rebindable in config.toml [keys] under "publish")
    app.registerCommand({
      id: "publish",
      title: "publish folder as a website",
      combo: "ctrl+shift+s",
      run: () => publish(app.currentRoot()),
    });

    app.addContextMenuItem({
      label: "publish…",
      scope: ["folder", "root"],
      run: (target) => publish(target.path),
    });
    app.addContextMenuItem({
      label: "publish…",
      scope: ["file"],
      run: (target) => publishFile(target.path),
    });

    // no toolbar button: publish is an occasional action, so it lives in the
    // right-click menu, the shortcut, and settings → help — not the file bar
    app.addHelpItem({
      label: "export as PDF",
      button: "export…",
      hint: "the open note as a PDF — also on any note's right-click, or Ctrl+Alt+P",
      run: () => void exportPdf(app.editor.currentNote()),
    });
    app.addHelpItem({
      label: "print",
      button: "print…",
      hint: "the open note on a printer, laid out like its PDF — also on any note's right-click, or Ctrl+Shift+Alt+P",
      run: () => void print(app.editor.currentNote()),
    });
    app.addHelpItem({
      label: "publish",
      button: "publish…",
      hint: "this folder as a website or PDF — also on any folder's right-click, or Ctrl+Shift+S",
      run: () => publish(app.currentRoot()),
    });
  },
};
