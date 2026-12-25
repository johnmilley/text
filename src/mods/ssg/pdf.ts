/**
 * One note → one PDF, looking like the published page: no title page, no
 * contents, nothing else from the folder. Works for a file opened by itself
 * too, since links and images resolve through the host.
 */

import type { TextAPI } from "../types";
import { inlineMermaid } from "./render";
import { stemOf, baseOf } from "./site";
import siteCss from "./assets/style.css?raw";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A complete document for the PDF writer. `data-theme="light"` keeps a dark
 * desktop from printing pale text on white paper. */
export const pdfDocument = (title: string, css: string, body: string, paper: string) =>
  `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${css}
main{max-width:none}
@page { size: ${paper === "a4" ? "A4" : "letter"}; margin: 20mm; }
</style></head><body><main><article>
${body}</article></main></body></html>`;

/** The folder's `_export.css`, which restyles every export from it. */
export const customCss = async (app: TextAPI, root: string | null): Promise<string> => {
  if (!root) return "";
  return app.fs.readText(`${root}/_export.css`).catch(() => "");
};

/** One note as a self-contained, printable document. */
async function noteDocument(app: TextAPI, path: string): Promise<string> {
  const html = await app.render.markdownToHtml(await app.fs.readText(path));
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // links to other notes lead nowhere from a lone PDF: keep their words
  for (const a of body.querySelectorAll("a[data-wikilink], a[data-path]")) {
    a.replaceWith(...a.childNodes);
  }
  for (const img of body.querySelectorAll<HTMLImageElement>("img[data-embed]")) {
    const target = img.dataset.embed!;
    const src = await app.render.resolveImage(target, path).catch(() => null);
    if (src) {
      img.src = src;
      img.removeAttribute("data-embed");
    } else img.replaceWith(`[missing image: ${target}]`);
  }
  // the PDF writer runs no scripts and may not wait for lazy images
  for (const img of body.querySelectorAll("img")) img.removeAttribute("loading");
  await inlineMermaid(body);
  const title = stemOf(baseOf(path));
  const css = `${siteCss}\n${await customCss(app, app.currentRoot())}`;
  return pdfDocument(title, css, body.innerHTML, app.render.paper());
}

export async function exportNotePdf(app: TextAPI, path: string): Promise<string | null> {
  const doc = await noteDocument(app, path);
  return app.ui.savePdf(doc, `${stemOf(baseOf(path))}.pdf`, { near: path });
}

/** One note on paper, laid out exactly like its PDF. */
export async function printNote(app: TextAPI, path: string): Promise<string | null> {
  return app.ui.print(await noteDocument(app, path), { title: stemOf(baseOf(path)) });
}
