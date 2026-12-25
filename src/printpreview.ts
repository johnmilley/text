/**
 * The look-before-you-print sheet that sits in front of every PDF export and
 * print: the document on the left, page and printer options on the right, and
 * the choice of printing it or saving it as a PDF.
 *
 * Linux desktop previews the real thing: the PDF WebKitGTK writes, drawn with
 * pdf.js, page breaks and all, and that PDF is what goes to the printer.
 * Elsewhere the PDF only comes out of the system print dialog, so the preview
 * is the document at page width on one long sheet, with the print styles
 * applied, and the printer's options are the dialog's.
 */

import * as api from "./api";
import { infoBox, closeModal } from "./modal";
import { renderPdfPreview } from "./pdf";
import { type Paper, writesPdfDirectly } from "./pdfexport";

export type Margin = "narrow" | "normal" | "wide";

export interface PageOptions {
  paper: Paper;
  orientation: "portrait" | "landscape";
  margin: Margin;
  numbers: "none" | "page" | "total";
  /** the document's own font, or a plain one */
  font: "own" | "serif" | "sans" | "mono";
  /** body text, in points */
  size: number;
  spacing: "tight" | "normal" | "loose";
  /** links as their words only, with the address after them, or numbered with
   * the addresses listed at the end */
  links: "plain" | "address" | "notes";
  /** whether a `---` rule starts a new page (a Ctrl+Alt+Enter page break always does) */
  ruleBreaks: boolean;
}

export interface PreviewChoice {
  action: "pdf" | "print";
  /** the document with the chosen options applied */
  html: string;
  page: api.SheetSpec;
  /** the print job to send, or `null` to go through the system print dialog */
  job: Omit<api.PrintJob, "title"> | null;
}

const MARGIN_MM: Record<Margin, number> = { narrow: 12, normal: 20, wide: 30 };
const SIZES = [8, 9, 10, 11, 12, 13, 14, 16, 18];
const LINE_HEIGHT = { tight: 1.35, normal: 0, loose: 2 };
const FONTS = {
  own: "",
  serif: '"Charter", "Iowan Old Style", "Palatino Linotype", Georgia, "Times New Roman", serif',
  sans: '"Inter", "Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif',
  mono: 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace',
};
/** CSS page-size keyword, and width × height in CSS px (96 per inch). */
const SHEET: Record<Paper, { css: string; w: number; h: number }> = {
  letter: { css: "letter", w: 816, h: 1056 },
  legal: { css: "legal", w: 816, h: 1344 },
  a4: { css: "A4", w: 794, h: 1123 },
  a5: { css: "A5", w: 559, h: 794 },
};

/** Page numbers come from us on Linux; elsewhere from CSS margin boxes, which
 * only Chromium-based views (131+) draw. */
const canNumber =
  writesPdfDirectly || Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 131;

/** Widest a previewed page is drawn: small enough to read as a sheet. */
const PREVIEW_MAX_PX = 640;

const STORE = "text.page-options";
const PRINTER_STORE = "text.printer-options";

const readStore = (key: string): Record<string, unknown> => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>) ?? {};
  } catch {
    return {}; // unreadable: defaults
  }
};

/** The options last used, with the paper size coming from settings. */
function savedOptions(paper: Paper): PageOptions {
  const saved = readStore(STORE);
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T =>
    allowed.includes(saved[key] as T) ? (saved[key] as T) : fallback;
  // sizes were once named
  const named: Record<string, number> = { small: 10, normal: 11, large: 13 };
  const size = named[String(saved.size)] ?? Number(saved.size);
  return {
    paper,
    orientation: pick("orientation", ["portrait", "landscape"], "portrait"),
    margin: pick("margin", ["narrow", "normal", "wide"], "normal"),
    numbers: canNumber ? pick("numbers", ["none", "page", "total"], "none") : "none",
    font: pick("font", ["own", "serif", "sans", "mono"], "own"),
    size: SIZES.includes(size) ? size : 11,
    spacing: pick("spacing", ["tight", "normal", "loose"], "normal"),
    links: pick("links", ["plain", "address", "notes"], "plain"),
    ruleBreaks: typeof saved.ruleBreaks === "boolean" ? saved.ruleBreaks : true,
  };
}

const saveOptions = ({ paper: _, ...rest }: PageOptions) =>
  localStorage.setItem(STORE, JSON.stringify(rest));

const sheetSpec = (o: PageOptions): api.SheetSpec => ({
  paper: o.paper,
  margin: MARGIN_MM[o.margin],
  landscape: o.orientation === "landscape",
  numbers: o.numbers,
});

/** Write web addresses into the document, after each link or as a list at the
 * end. A link that already reads as its address is left alone. */
function spellOutLinks(html: string, mode: "address" | "notes"): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const bare = (s: string) => s.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
  const notes: string[] = [];
  for (const a of doc.querySelectorAll<HTMLAnchorElement>('a[href^="http" i]')) {
    const href = a.getAttribute("href")!;
    if (bare(a.textContent ?? "") === bare(href)) continue;
    const mark = doc.createElement(mode === "notes" ? "sup" : "span");
    mark.className = "link-address";
    if (mode === "notes") {
      if (!notes.includes(href)) notes.push(href);
      mark.textContent = `[${notes.indexOf(href) + 1}]`;
    } else mark.textContent = ` (${href})`;
    a.after(mark);
  }
  if (notes.length) {
    const list = doc.createElement("section");
    list.className = "link-notes";
    for (const [i, href] of notes.entries()) {
      const line = doc.createElement("p");
      line.textContent = `[${i + 1}] ${href}`;
      list.append(line);
    }
    (doc.querySelector("article") ?? doc.body).append(list);
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** `html` with the page options laid over its own styles. */
export function applyPageOptions(html: string, o: PageOptions): string {
  const { css: size } = SHEET[o.paper];
  const footer =
    o.numbers === "none"
      ? ""
      : ` @bottom-center { font: 9pt serif; color: #444; content: counter(page)` +
        `${o.numbers === "total" ? ' " / " counter(pages)' : ""}; }`;
  let css =
    `@page { size: ${size} ${o.orientation}; margin: ${MARGIN_MM[o.margin]}mm;${footer} }\n` +
    `@media print { body { font-size: ${o.size}pt !important; } }\n`;
  if (FONTS[o.font]) {
    css +=
      `:root { --font-text: ${FONTS[o.font]}; --font-heading: var(--font-text); }\n` +
      `body { font-family: ${FONTS[o.font]} !important; }\n`;
  }
  if (LINE_HEIGHT[o.spacing]) css += `body { line-height: ${LINE_HEIGHT[o.spacing]} !important; }\n`;
  if (!o.ruleBreaks) {
    css +=
      "@media print { article hr { break-after: auto !important; border: none !important;" +
      " border-top: 1px solid #bbb !important; margin: 1.6em 0 !important; } }\n";
  }
  if (o.links !== "plain") {
    html = spellOutLinks(html, o.links);
    css +=
      ".link-address { font-size: 0.8em; color: #444; overflow-wrap: anywhere; }\n" +
      "sup.link-address { font-size: 0.65em; line-height: 0; }\n" +
      ".link-notes { margin-top: 2em; padding-top: 0.8em; border-top: 1px solid #bbb; font-size: 0.8em; }\n" +
      ".link-notes p { margin: 0.2em 0; text-indent: 0; text-align: left; overflow-wrap: anywhere; }\n";
  }
  const style = `<style data-page-options>\n${css}</style>`;
  // a function, so `$` in the styles is never read as a replacement pattern
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `${style}</head>`) : style + html;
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

// ------------------------------------------------------------- controls

function optionRow(label: string, control: HTMLElement): HTMLElement {
  const row = document.createElement("label");
  row.className = "preview-option";
  const name = document.createElement("span");
  name.className = "preview-option-name";
  name.textContent = label;
  row.append(name, control);
  return row;
}

function selectRow<T extends string>(
  label: string,
  values: [T, string][],
  current: T,
  onPick: (v: T) => void,
): HTMLElement {
  const select = document.createElement("select");
  select.className = "set-select";
  for (const [value, text] of values) select.add(new Option(text, value, false, value === current));
  select.addEventListener("change", () => onPick(select.value as T));
  return optionRow(label, select);
}

function inputRow(label: string, attrs: Partial<HTMLInputElement>): [HTMLElement, HTMLInputElement] {
  const input = document.createElement("input");
  input.className = "set-input";
  Object.assign(input, attrs);
  return [optionRow(label, input), input];
}

function section(title: string, open: boolean, ...rows: HTMLElement[]): HTMLDetailsElement {
  const box = document.createElement("details");
  box.className = "preview-section";
  box.open = open;
  const head = document.createElement("summary");
  head.textContent = title;
  box.append(head, ...rows);
  return box;
}

/** "1-3, 5" tidied to "1-3,5"; `null` if it isn't a page range or asks for
 * pages past the end. Empty means every page. */
export function parsePages(text: string, total: number | null): string | null {
  const parts = text.split(/[,;]/).map((p) => p.replace(/\s+/g, "").replace(/[–—]/g, "-"));
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    const m = /^(\d+)?(-)?(\d+)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) return null;
    const from = Number(m[1] ?? 1);
    const to = m[2] ? Number(m[3] ?? total ?? from) : from;
    if (from < 1 || to < from || (total !== null && from > total)) return null;
    out.push(m[2] ? (m[3] || total !== null ? `${from}-${to}` : `${from}-`) : `${from}`);
  }
  return out.join(",");
}

/** The printer half of the sheet (Linux): which printer, and what to ask of
 * it. `job()` is null while there is nothing to send it to, and throws a
 * message for the user when a field can't be read. */
function printerSection(open: boolean, pageCount: () => number | null) {
  const saved = readStore(PRINTER_STORE);
  let features: api.PrinterFeatures | null = null;
  let printer = "";
  let sides = (saved.sides ?? "") as api.Sides | "";
  let gray = saved.gray === true;
  let perSide = saved.perSide === 2 || saved.perSide === 4 ? saved.perSide : 1;

  const box = section("printer", open);
  const extra = document.createElement("div"); // rows that depend on the printer
  extra.className = "preview-rows";
  const [copiesRow, copies] = inputRow("copies", { type: "number", min: "1", max: "999", value: "1" });
  const [pagesRow, pages] = inputRow("pages", { type: "text", placeholder: "all, or 1-3, 5" });
  const note = document.createElement("div");
  note.className = "preview-status";
  note.textContent = "looking for printers…";
  box.append(note);

  const showFeatures = () => {
    extra.replaceChildren();
    if (features?.duplex) {
      extra.append(
        selectRow<api.Sides>(
          "two-sided",
          [
            ["one-sided", "off"],
            ["two-sided-long-edge", "flip on long edge"],
            ["two-sided-short-edge", "flip on short edge"],
          ],
          sides || features.sides || "one-sided",
          (v) => (sides = v),
        ),
      );
    }
    if (features?.color) {
      extra.append(
        selectRow("colour", [["color", "colour"], ["gray", "black and white"]], gray ? "gray" : "color", (v) => {
          gray = v === "gray";
        }),
      );
    }
  };
  const choosePrinter = async (name: string) => {
    printer = name;
    features = null;
    showFeatures();
    note.textContent = "asking the printer what it can do…";
    note.hidden = false;
    const found = await api.printerFeatures(name).catch(() => null);
    if (printer !== name) return; // another was picked meanwhile
    features = found;
    note.hidden = true;
    showFeatures();
  };

  void api
    .listPrinters()
    .catch(() => [] as api.Printer[])
    .then((list) => {
      if (!list.length) {
        note.textContent = "no printers found; “print…” opens the system dialog";
        return;
      }
      const first =
        list.find((p) => p.name === saved.printer) ?? list.find((p) => p.default) ?? list[0];
      const perSideRow = selectRow(
        "pages per side",
        [["1", "1"], ["2", "2"], ["4", "4"]],
        String(perSide),
        (v) => (perSide = Number(v)),
      );
      box.append(
        selectRow(
          "printer",
          list.map((p): [string, string] => [p.name, p.name.replace(/_/g, " ")]),
          first.name,
          (v) => void choosePrinter(v),
        ),
        copiesRow,
        pagesRow,
        extra,
        perSideRow,
        note,
      );
      void choosePrinter(first.name);
    });

  return {
    box,
    job(): PreviewChoice["job"] {
      if (!printer) return null;
      const range = parsePages(pages.value, pageCount());
      if (range === null) {
        pages.focus();
        throw new Error(`can't print pages “${pages.value}”`);
      }
      const count = Number(copies.value);
      if (!Number.isInteger(count) || count < 1 || count > 999) {
        copies.focus();
        throw new Error("copies should be between 1 and 999");
      }
      return {
        printer,
        copies: count,
        // only what this printer was shown to do; otherwise its own defaults
        sides: features?.duplex ? sides || features.sides || "one-sided" : "",
        pages: range,
        perSide,
        gray: !!features?.color && gray,
      };
    },
    save: () => {
      if (printer) localStorage.setItem(PRINTER_STORE, JSON.stringify({ printer, sides, gray, perSide }));
    },
  };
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
    let pageCount: number | null = null;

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

        const draw = async () => {
          const mine = ++generation;
          const current = () => mine === generation && !settled;
          const width = Math.min(PREVIEW_MAX_PX, stage.clientWidth - 40);
          status.textContent = "laying out…";
          pageCount = null;
          if (writesPdfDirectly) {
            try {
              const bytes = await api.previewPdf(applyPageOptions(html, o), sheetSpec(o));
              if (!current()) return;
              const n = await renderPdfPreview(bytes, pages, width, current);
              if (!current()) return;
              pageCount = n;
              status.textContent = n === 1 ? "1 page" : `${n} pages`;
            } catch (err) {
              if (current()) status.textContent = `no preview: ${err}`;
            }
            return;
          }
          // one long sheet at page width, scaled to fit the stage
          const frame = document.createElement("iframe");
          frame.className = "preview-frame";
          frame.setAttribute("sandbox", "allow-same-origin"); // readable, but no scripts
          const sheet = SHEET[o.paper];
          const sheetWidth = o.orientation === "landscape" ? sheet.h : sheet.w;
          const scale = width / sheetWidth;
          frame.style.width = `${sheetWidth}px`;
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

        /** A row that changes one page option and lays the document out again. */
        const row = <K extends keyof PageOptions>(
          label: string,
          key: K,
          values: [PageOptions[K] & string, string][],
        ) =>
          selectRow(label, values, o[key] as PageOptions[K] & string, (v) => {
            o[key] = v;
            refresh();
          });
        const refresh = () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void draw(), 120);
        };

        const pageRows = [
          row("paper", "paper", [["letter", "Letter"], ["legal", "Legal"], ["a4", "A4"], ["a5", "A5"]]),
          row("orientation", "orientation", [["portrait", "portrait"], ["landscape", "landscape"]]),
          row("margins", "margin", [["narrow", "narrow"], ["normal", "normal"], ["wide", "wide"]]),
        ];
        if (canNumber) {
          pageRows.push(row("page numbers", "numbers", [["none", "none"], ["page", "3"], ["total", "3 / 12"]]));
        }
        pageRows.push(
          selectRow(
            "--- starts a page",
            [["yes", "yes"], ["no", "no"]],
            o.ruleBreaks ? "yes" : "no",
            (v) => {
              o.ruleBreaks = v === "yes";
              refresh();
            },
          ),
        );
        const textRows = [
          row("font", "font", [["own", "document's own"], ["serif", "serif"], ["sans", "sans-serif"], ["mono", "monospace"]]),
          selectRow(
            "size",
            SIZES.map((n): [string, string] => [String(n), `${n} pt`]),
            String(o.size),
            (v) => {
              o.size = Number(v);
              refresh();
            },
          ),
          row("line spacing", "spacing", [["tight", "tight"], ["normal", "normal"], ["loose", "double"]]),
          row("web links", "links", [["plain", "just the words"], ["address", "address after"], ["notes", "listed at the end"]]),
        ];
        const printer = writesPdfDirectly
          ? printerSection(opts.prefer === "print", () => pageCount)
          : null;
        const options = document.createElement("div");
        options.className = "preview-options";
        if (printer) options.append(printer.box);
        options.append(section("page", true, ...pageRows), section("text", true, ...textRows));

        const buttons = document.createElement("div");
        buttons.className = "modal-buttons preview-buttons";
        const choose = (action: "pdf" | "print", job: PreviewChoice["job"] = null) =>
          finish({ action, html: applyPageOptions(html, o), page: sheetSpec(o), job });
        const button = (text: string, run: () => void, title = "") => {
          const b = document.createElement("button");
          b.textContent = text;
          b.title = title;
          b.addEventListener("click", run);
          return b;
        };
        const print = button(printer ? "print" : "print…", () => {
          if (!printer) return choose("print");
          // coming from "export as PDF": show where it would go before it goes
          if (!printer.box.open) {
            printer.box.open = true;
            printer.box.scrollIntoView({ block: "nearest" });
            return;
          }
          try {
            const job = printer.job();
            printer.save();
            choose("print", job);
          } catch (err) {
            status.textContent = (err as Error).message;
          }
        });
        const pdf = button(
          writesPdfDirectly ? "save PDF…" : "PDF…",
          () => choose("pdf"),
          writesPdfDirectly ? "" : "choose “Save as PDF” in the print dialog",
        );
        const [main, other] = opts.prefer === "pdf" ? [pdf, print] : [print, pdf];
        main.classList.add("primary");
        buttons.append(main, other);
        if (printer) {
          buttons.append(
            button(
              "system dialog…",
              () => choose("print"),
              "the desktop's own print dialog, for paper trays, quality and the like; page numbers are left out",
            ),
          );
        }
        buttons.append(button("cancel", () => closeModal()));
        side.append(options, status, buttons);

        box.append(stage, side);
        box.addEventListener("keydown", (e) => {
          if (e.key !== "Enter") return;
          if (e.target instanceof HTMLElement && e.target.matches("button, select, summary")) return;
          main.click();
        });
        main.focus();
        requestAnimationFrame(() => void draw());
      },
      () => finish(null),
    );
  });
}
