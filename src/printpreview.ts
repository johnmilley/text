/**
 * The look-before-you-print sheet that sits in front of every PDF export and
 * print: the document on the left, a few page options on the right, and the
 * choice of printing it or saving it as a PDF.
 *
 * Linux desktop previews the real thing: the PDF WebKitGTK writes, drawn with
 * pdf.js, page breaks and all. Elsewhere the PDF only comes out of the system
 * print dialog, so the preview is the document at page width on one long
 * sheet, with the print styles applied.
 */

import * as api from "./api";
import { infoBox, closeModal } from "./modal";
import { renderPdfPreview } from "./pdf";
import { type Paper, writesPdfDirectly } from "./pdfexport";

export type Margin = "narrow" | "normal" | "wide";
export type TextSize = "small" | "normal" | "large";

export interface PageOptions {
  paper: Paper;
  margin: Margin;
  size: TextSize;
  /** whether a `---` rule starts a new page (a Ctrl+Alt+Enter page break always does) */
  ruleBreaks: boolean;
}

export interface PreviewChoice {
  action: "pdf" | "print";
  /** the document with the chosen options applied */
  html: string;
  paper: Paper;
  /** millimetres, all round */
  marginMm: number;
}

const MARGIN_MM: Record<Margin, number> = { narrow: 12, normal: 20, wide: 30 };
const SIZE_PT: Record<TextSize, number> = { small: 10, normal: 11, large: 13 };
/** Page width in CSS px (96 per inch). */
const PAGE_PX: Record<Paper, number> = { letter: 816, a4: 794 };

/** Widest a previewed page is drawn: small enough to read as a sheet. */
const PREVIEW_MAX_PX = 640;

const STORE = "text.page-options";

/** The options last used, with the paper size coming from settings. */
function savedOptions(paper: Paper): PageOptions {
  const base: PageOptions = { paper, margin: "normal", size: "normal", ruleBreaks: true };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    if (saved.margin in MARGIN_MM) base.margin = saved.margin;
    if (saved.size in SIZE_PT) base.size = saved.size;
    if (typeof saved.ruleBreaks === "boolean") base.ruleBreaks = saved.ruleBreaks;
  } catch {
    /* unreadable: defaults */
  }
  return base;
}

function saveOptions(o: PageOptions) {
  const { margin, size, ruleBreaks } = o;
  localStorage.setItem(STORE, JSON.stringify({ margin, size, ruleBreaks }));
}

/** `html` with the page options laid over its own styles. */
export function applyPageOptions(html: string, o: PageOptions): string {
  let css =
    `@page { size: ${o.paper === "a4" ? "A4" : "letter"}; margin: ${MARGIN_MM[o.margin]}mm; }\n` +
    `@media print { body { font-size: ${SIZE_PT[o.size]}pt !important; } }\n`;
  if (!o.ruleBreaks) {
    css +=
      "@media print { article hr { break-after: auto !important; border: none !important;" +
      " border-top: 1px solid #bbb !important; margin: 1.6em 0 !important; } }\n";
  }
  const style = `<style data-page-options>\n${css}</style>`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : style + html;
}

/** The printed look on screen: print rules always on, the margin as padding. */
function screenVersion(html: string, o: PageOptions): string {
  const page =
    `<style>html { background: #fff; } body { margin: 0; padding: ${MARGIN_MM[o.margin]}mm;` +
    ` box-sizing: border-box; }</style>`;
  return applyPageOptions(html, o)
    .replace(/@media\s+print/gi, "@media all")
    .replace(/<\/head>/i, `${page}</head>`);
}

function choiceRow<T extends string>(
  label: string,
  values: [T, string][],
  current: T,
  onPick: (v: T) => void,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "preview-option";
  const name = document.createElement("div");
  name.className = "preview-option-name";
  name.textContent = label;
  const group = document.createElement("div");
  group.className = "preview-choices";
  for (const [value, text] of values) {
    const b = document.createElement("button");
    b.textContent = text;
    b.classList.toggle("active", value === current);
    b.addEventListener("click", () => {
      for (const other of group.children) other.classList.remove("active");
      b.classList.add("active");
      onPick(value);
    });
    group.append(b);
  }
  row.append(name, group);
  return row;
}

/**
 * Show `html` as it will come out, with options to change. Resolves to what
 * the user chose to do with it, or `null` if they closed the sheet.
 */
export function previewDocument(
  html: string,
  opts: { paper: Paper; prefer: "pdf" | "print" },
): Promise<PreviewChoice | null> {
  return new Promise((resolve) => {
    const o = savedOptions(opts.paper);
    let settled = false;
    let generation = 0;
    let timer: number | undefined;

    const finish = (choice: PreviewChoice | null) => {
      if (settled) return;
      settled = true;
      generation++; // stop any preview still drawing
      window.clearTimeout(timer);
      if (choice) {
        saveOptions(o);
        closeModal();
      }
      resolve(choice);
    };

    infoBox(
      (box) => {
        box.classList.add("preview-box");
        const stage = document.createElement("div");
        stage.className = "preview-stage";
        const pages = document.createElement("div");
        pages.className = "preview-pages";
        stage.append(pages);

        const side = document.createElement("div");
        side.className = "preview-side";
        const status = document.createElement("div");
        status.className = "preview-status";

        const refresh = () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void draw(), 120);
        };
        const draw = async () => {
          const mine = ++generation;
          const current = () => mine === generation && !settled;
          const width = Math.min(PREVIEW_MAX_PX, stage.clientWidth - 40);
          status.textContent = "laying out…";
          if (writesPdfDirectly) {
            try {
              const bytes = await api.previewPdf(
                applyPageOptions(html, o),
                o.paper,
                MARGIN_MM[o.margin],
              );
              if (!current()) return;
              const n = await renderPdfPreview(bytes, pages, width, current);
              if (current()) status.textContent = n === 1 ? "1 page" : `${n} pages`;
            } catch (err) {
              if (current()) status.textContent = `no preview: ${err}`;
            }
            return;
          }
          // one long sheet at page width, scaled to fit the stage
          const frame = document.createElement("iframe");
          frame.className = "preview-frame";
          frame.setAttribute("sandbox", "allow-same-origin"); // readable, but no scripts
          const scale = width / PAGE_PX[o.paper];
          frame.style.width = `${PAGE_PX[o.paper]}px`;
          frame.style.transform = `scale(${scale})`;
          const holder = document.createElement("div");
          holder.className = "preview-sheet";
          holder.style.width = `${width}px`;
          holder.append(frame);
          frame.addEventListener("load", () => {
            const h = frame.contentDocument?.documentElement.scrollHeight ?? 1100;
            frame.style.height = `${h}px`;
            holder.style.height = `${Math.ceil(h * scale)}px`;
            if (current()) status.textContent = "pages are split in the print dialog";
          });
          frame.srcdoc = screenVersion(html, o);
          pages.replaceChildren(holder);
        };

        side.append(
          choiceRow<Paper>("paper", [["letter", "Letter"], ["a4", "A4"]], o.paper, (v) => {
            o.paper = v;
            refresh();
          }),
          choiceRow<Margin>(
            "margins",
            [["narrow", "narrow"], ["normal", "normal"], ["wide", "wide"]],
            o.margin,
            (v) => {
              o.margin = v;
              refresh();
            },
          ),
          choiceRow<TextSize>(
            "text size",
            [["small", "small"], ["normal", "normal"], ["large", "large"]],
            o.size,
            (v) => {
              o.size = v;
              refresh();
            },
          ),
          choiceRow<"yes" | "no">(
            "--- starts a new page",
            [["yes", "yes"], ["no", "no"]],
            o.ruleBreaks ? "yes" : "no",
            (v) => {
              o.ruleBreaks = v === "yes";
              refresh();
            },
          ),
          status,
        );

        const buttons = document.createElement("div");
        buttons.className = "modal-buttons preview-buttons";
        const cancel = document.createElement("button");
        cancel.textContent = "cancel";
        const choose = (action: "pdf" | "print") =>
          finish({
            action,
            html: applyPageOptions(html, o),
            paper: o.paper,
            marginMm: MARGIN_MM[o.margin],
          });
        const print = document.createElement("button");
        print.textContent = "print…";
        print.addEventListener("click", () => choose("print"));
        const pdf = document.createElement("button");
        pdf.textContent = writesPdfDirectly ? "save PDF…" : "PDF…";
        pdf.title = writesPdfDirectly ? "" : "choose “Save as PDF” in the print dialog";
        pdf.addEventListener("click", () => choose("pdf"));
        const main = opts.prefer === "pdf" ? pdf : print;
        main.classList.add("primary");
        cancel.addEventListener("click", () => closeModal());
        buttons.append(main, opts.prefer === "pdf" ? print : pdf, cancel);
        side.append(buttons);

        box.append(stage, side);
        box.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) main.click();
        });
        main.focus();
        requestAnimationFrame(() => void draw());
      },
      () => finish(null),
    );
  });
}
