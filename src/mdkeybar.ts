/**
 * The phone key bar: a floating pill that rides on top of the on-screen
 * keyboard while the editor has focus, laid out like iA Writer's. Left to
 * right: find, previous / next, hide keyboard, undo, redo, ⌘. Previous and
 * next step through matches while the find panel is open, and from heading to
 * heading when it isn't.
 *
 * ⌘ opens a card of everything else: new document, headings, lists, links,
 * footnotes, page breaks, a row of inline styles, and a field that searches
 * every command in the app. A contextual "open →" chip appears when the caret
 * sits inside a [[wikilink]], since a plain tap only moves the caret.
 *
 * Web build only, and only when a soft keyboard is plausible (coarse pointer).
 * Positioning tracks window.visualViewport every animation frame while the
 * bar is visible: event-driven updates proved to miss iOS keyboard
 * transitions, leaving the bar stranded mid-screen or under the keyboard.
 */

import { redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { findNext, findPrevious, openSearchPanel, searchPanelOpen } from "@codemirror/search";
import type { EditorView } from "@codemirror/view";
import { fuzzyFilter } from "./fuzzy";
import { iconEl } from "./icons";
import { cycleHeading, FORMAT, type FormatItem } from "./mdactions";
import { wikilinkAt } from "./mdstyle";

export interface KeyBarOptions {
  /** The editor view that currently holds focus, or null. */
  activeView: () => EditorView | null;
  /** Follow a wikilink target (same handler the desktop Ctrl+click uses). */
  openWikilink: (target: string) => void;
  newDocument: () => void;
  /** Every command in the app, for the card's search field. */
  commands: () => { label: string; run: () => void }[];
  /** Whether to mount at all: web build on a touch device. */
  enabled: () => boolean;
}

/** Move the caret to the nearest heading before / after it. */
function jumpHeading(view: EditorView, dir: 1 | -1): void {
  const { doc, selection } = view.state;
  let fence = false;
  const heads: number[] = [];
  for (let n = 1; n <= doc.lines; n++) {
    const { text } = doc.line(n);
    if (/^\s{0,3}(`{3,}|~{3,})/.test(text)) fence = !fence;
    else if (!fence && /^#{1,6}\s/.test(text)) heads.push(n);
  }
  const here = doc.lineAt(selection.main.head).number;
  const to =
    dir > 0
      ? (heads.find((n) => n > here) ?? doc.lines)
      : (heads.filter((n) => n < here).pop() ?? 1);
  view.dispatch({ selection: { anchor: doc.line(to).to }, scrollIntoView: true });
}

export function initMdKeyBar(opts: KeyBarOptions): void {
  if (!opts.enabled()) return;

  const bar = document.createElement("div");
  bar.id = "md-keybar";
  bar.hidden = true;

  // preventDefault on pointerdown keeps the caret and the keyboard up
  const keepFocus = (b: HTMLElement) =>
    b.addEventListener("pointerdown", (e) => e.preventDefault());

  const mkBtn = (icon: string, title: string, cls: string, run: (v: EditorView) => void) => {
    const b = document.createElement("button");
    b.className = cls;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.tabIndex = -1;
    b.append(iconEl(icon));
    keepFocus(b);
    b.addEventListener("click", () => {
      const v = opts.activeView();
      if (v) run(v);
    });
    return b;
  };

  // ------------------------------------------------------------- the card
  const card = document.createElement("div");
  card.className = "mk-card";
  card.hidden = true;

  const menu = document.createElement("div");
  menu.className = "mk-menu";
  const group = (...rows: HTMLElement[]) => {
    const g = document.createElement("div");
    g.className = "mk-group";
    g.append(...rows);
    menu.append(g);
  };
  const menuRow = (icon: string, label: string, run: (v: EditorView) => void) => {
    const b = mkBtn(icon, label, "mk-item", (v) => {
      closeCard();
      run(v);
    });
    const text = document.createElement("span");
    text.textContent = label;
    b.append(text);
    return b;
  };
  const item = ({ icon, run }: FormatItem, label: string) => menuRow(icon, label, (v) => void run(v));

  group(menuRow("new-note", "New document", () => opts.newDocument()));
  group(
    menuRow("heading", "Heading", (v) => void cycleHeading(v)),
    item(FORMAT.list, "List"),
    item(FORMAT.task, "Task"),
    item(FORMAT.quote, "Quote"),
  );
  group(
    item(FORMAT.footnote, "Footnote"),
    item(FORMAT.wikilink, "Wikilink"),
    item(FORMAT.link, "Link"),
    item(FORMAT.pagebreak, "Page break"),
  );
  const styles = document.createElement("div");
  styles.className = "mk-styles";
  for (const f of [FORMAT.bold, FORMAT.italic, FORMAT.strike, FORMAT.highlight, FORMAT.code]) {
    styles.append(
      mkBtn(f.icon, f.label, `mk-style mk-${f.icon}`, (v) => {
        closeCard();
        f.run(v);
      }),
    );
  }
  group(styles);

  const results = document.createElement("div");
  results.className = "mk-results";
  results.hidden = true;

  const field = document.createElement("label");
  field.className = "mk-search";
  const input = document.createElement("input");
  input.placeholder = "Search commands";
  input.setAttribute("aria-label", "Search commands");
  input.autocapitalize = "off";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.enterKeyHint = "go";
  field.append(iconEl("search"), input);

  const runCommand = (run: () => void) => {
    closeCard();
    opts.activeView()?.focus(); // commands act on the editor, not this field
    run();
  };
  const listCommands = () => {
    const query = input.value.trim();
    menu.hidden = !!query;
    results.hidden = !query;
    const found = fuzzyFilter(query, opts.commands(), (c) => c.label, 8);
    results.replaceChildren(
      ...found.map((c) => {
        const b = document.createElement("button");
        b.className = "mk-item";
        b.textContent = c.label;
        keepFocus(b);
        b.addEventListener("click", () => runCommand(c.run));
        return b;
      }),
    );
    if (!found.length) {
      const none = document.createElement("div");
      none.className = "mk-none";
      none.textContent = "No command matches";
      results.append(none);
    }
  };
  input.addEventListener("input", listCommands);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      results.querySelector("button")?.click();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      closeCard();
      opts.activeView()?.focus();
    }
  });
  card.append(menu, results, field);

  // -------------------------------------------------------------- the pill
  const row = document.createElement("div");
  row.className = "mk-row";

  const openBtn = document.createElement("button");
  openBtn.className = "mk-open";
  openBtn.hidden = true;
  openBtn.tabIndex = -1;
  openBtn.append("open", iconEl("forward"));
  let openTarget: string | null = null;
  keepFocus(openBtn);
  openBtn.addEventListener("click", () => {
    if (openTarget) opts.openWikilink(openTarget);
  });

  const step = (dir: 1 | -1) => (v: EditorView) => {
    if (searchPanelOpen(v.state)) (dir > 0 ? findNext : findPrevious)(v);
    else jumpHeading(v, dir);
  };
  const undoBtn = mkBtn("undo", "Undo", "mk-btn", (v) => void undo(v));
  const redoBtn = mkBtn("redo", "Redo", "mk-btn", (v) => void redo(v));
  const moreBtn = mkBtn("command", "Commands", "mk-btn mk-more", () =>
    card.hidden ? openCard() : closeCard(),
  );
  moreBtn.setAttribute("aria-expanded", "false");
  row.append(
    mkBtn("search", "Find in this note", "mk-btn", (v) => void openSearchPanel(v)),
    mkBtn("chevron-up", "Previous match or heading", "mk-btn", step(-1)),
    mkBtn("chevron-down", "Next match or heading", "mk-btn", step(1)),
    mkBtn("hide-keyboard", "Hide keyboard", "mk-btn", () =>
      (document.activeElement as HTMLElement | null)?.blur(),
    ),
    undoBtn,
    redoBtn,
    moreBtn,
  );

  function openCard(): void {
    card.hidden = false;
    input.value = "";
    listCommands();
    moreBtn.classList.add("mk-on");
    moreBtn.setAttribute("aria-expanded", "true");
  }
  function closeCard(): void {
    card.hidden = true;
    moreBtn.classList.remove("mk-on");
    moreBtn.setAttribute("aria-expanded", "false");
  }

  // a tap anywhere else (back into the text, usually) dismisses the card
  document.addEventListener("pointerdown", (e) => {
    if (!card.hidden && !bar.contains(e.target as Node)) closeCard();
  });

  bar.append(openBtn, card, row);
  document.body.appendChild(bar);

  // ----------------------------------------------------------- positioning
  const vv = window.visualViewport;
  const place = (): void => {
    if (!vv) return;
    // the layout viewport's height not covered by the visual viewport is the
    // keyboard; lift the bar by that much to ride its top edge
    const gap = window.innerHeight - vv.height - vv.offsetTop;
    bar.style.transform = `translateY(${-Math.max(0, gap)}px)`;
    // the card fills what is left between the top bar and the pill
    bar.style.setProperty("--mk-room", `${Math.round(vv.height)}px`);
  };
  let raf = 0;
  const track = (): void => {
    place();
    raf = requestAnimationFrame(track);
  };

  const refresh = (): void => {
    const v = opts.activeView();
    openTarget = v ? wikilinkAt(v, v.state.selection.main.head) : null;
    openBtn.hidden = !openTarget;
    undoBtn.disabled = !v || undoDepth(v.state) === 0;
    redoBtn.disabled = !v || redoDepth(v.state) === 0;
  };

  const show = (): void => {
    if (!opts.enabled()) return;
    if (bar.hidden) {
      bar.hidden = false;
      document.body.classList.add("keybar-on");
      cancelAnimationFrame(raf);
      track();
    }
    refresh();
  };
  const hide = (): void => {
    bar.hidden = true;
    document.body.classList.remove("keybar-on");
    closeCard();
    cancelAnimationFrame(raf);
  };

  const ours = (el: Element | null) => !!el?.closest(".cm-editor, #md-keybar");
  document.addEventListener("focusin", (e) => {
    if (ours(e.target as Element)) show();
  });
  document.addEventListener("focusout", () => {
    // let focus settle: moving between the text and the card isn't leaving
    setTimeout(() => {
      if (!ours(document.activeElement)) hide();
    }, 0);
  });

  let pending = 0;
  const soon = (): void => {
    if (bar.hidden) return;
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(refresh);
  };
  document.addEventListener("selectionchange", soon);
  document.addEventListener("input", soon);
  bar.addEventListener("click", soon);
}
