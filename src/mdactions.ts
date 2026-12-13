/**
 * Markdown editing commands shared by the keymap, the phone key bar, and the
 * desktop format toolbar. Each takes the editor view and leaves it focused;
 * they all return true so they can sit directly in a CodeMirror keymap.
 */

import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export type MdAction = (view: EditorView) => boolean;

/** A line that is nothing but an explicit page break. `<!-- pagebreak -->` is
 * what insertPageBreak writes, since every other markdown renderer shows
 * nothing for it; `\newpage` is the pandoc / LaTeX spelling. Keep in step with
 * is_page_break in src-tauri/src/render.rs. */
export const PAGE_BREAK_RE = /^\s*(?:<!--\s*page[ -]?break\s*-->|\\(?:newpage|pagebreak))\s*$/;
const PAGE_BREAK = "<!-- pagebreak -->";

/** Toggle `left`…`right` around each selection, or put an empty pair at the
 * caret. */
export const wrap =
  (left: string, right = left): MdAction =>
  (view) => {
    const { state } = view;
    view.dispatch(
      state.changeByRange(({ from, to }) => {
        const before = state.sliceDoc(Math.max(0, from - left.length), from);
        const after = state.sliceDoc(to, to + right.length);
        // `*` beside a bold run is half of `**`, not an italic marker: an odd
        // number of stars means italic is on
        const stars = left === "*" ? /\**$/.exec(state.sliceDoc(Math.max(0, from - 3), from))![0].length : 1;
        if (before === left && after === right && stars % 2 === 1) {
          return {
            changes: [
              { from: from - left.length, to: from },
              { from: to, to: to + right.length },
            ],
            range: EditorSelection.range(from - left.length, to - left.length),
          };
        }
        return {
          changes: [
            { from, insert: left },
            { from: to, insert: right },
          ],
          range: EditorSelection.range(from + left.length, to + left.length),
        };
      }),
    );
    view.focus();
    return true;
  };

/** The markers one line can start with, so list/task/quote replace each other
 * instead of stacking ("- 1. x"). */
const BLOCK_PREFIX = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;

/** Toggle a block marker over the selected lines. A function gets the line's
 * position in the selection (numbered lists). */
export const linePrefix =
  (prefix: string | ((i: number) => string)): MdAction =>
  (view) => {
    const { doc, selection } = view.state;
    const first = doc.lineAt(selection.main.from).number;
    const last = doc.lineAt(selection.main.to).number;
    const at = (i: number) => (typeof prefix === "string" ? prefix : prefix(i));
    const lines = Array.from({ length: last - first + 1 }, (_, i) => doc.line(first + i));
    const marker = (text: string) => {
      const m = BLOCK_PREFIX.exec(text);
      return m ? m[0].slice(m[1].length) : "";
    };
    // a numbered line counts as "already on" whatever its number is
    const same = (a: string, b: string) => a.replace(/\d+/, "1") === b.replace(/\d+/, "1");
    const on = lines.every((l, i) => same(marker(l.text), at(i)));
    const changes = view.state.changes(
      lines.map((line, i) => {
        const indent = /^\s*/.exec(line.text)![0].length;
        const from = line.from + indent;
        return { from, to: from + marker(line.text).length, insert: on ? "" : at(i) };
      }),
    );
    // assoc 1: a marker inserted at the caret goes before it, ready to type
    view.dispatch({ changes, selection: selection.map(changes, 1), scrollIntoView: true });
    view.focus();
    return true;
  };

/** Set the selected lines to ATX heading `level`; the same level again clears
 * it. */
export const setHeading =
  (level: number): MdAction =>
  (view) => {
    const { state } = view;
    const changes: { from: number; to: number; insert: string }[] = [];
    const seen = new Set<number>();
    for (const range of state.selection.ranges) {
      const last = state.doc.lineAt(range.to).number;
      for (let n = state.doc.lineAt(range.from).number; n <= last; n++) {
        if (seen.has(n)) continue;
        seen.add(n);
        const line = state.doc.line(n);
        if (!line.text && seen.size > 1) continue; // skip blanks in multi-line selections
        const m = /^(#{1,6})\s+/.exec(line.text);
        const insert = m && m[1].length === level ? "" : "#".repeat(level) + " ";
        changes.push({ from: line.from, to: line.from + (m?.[0].length ?? 0), insert });
      }
    }
    const set = state.changes(changes);
    view.dispatch({ changes: set, selection: state.selection.map(set, 1) });
    view.focus();
    return true;
  };

/** One button for every level: plain → # → ## → ### → plain. */
export const cycleHeading: MdAction = (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const level = /^(#{1,6})\s/.exec(line.text)?.[1].length ?? 0;
  return setHeading(level >= 3 ? level : level + 1)(view);
};

const URL_RE = /^https?:\/\/\S+$/i;

/** Link from the selection: [sel](|), or [|](sel) when it is already a URL. */
export const insertLink: MdAction = (view) => {
  const { state } = view;
  view.dispatch(
    state.changeByRange(({ from, to }) => {
      const sel = state.sliceDoc(from, to);
      return URL_RE.test(sel)
        ? { changes: { from, to, insert: `[](${sel})` }, range: EditorSelection.cursor(from + 1) }
        : {
            changes: { from, to, insert: `[${sel}]()` },
            range: EditorSelection.cursor(sel ? from + sel.length + 3 : from + 1),
          };
    }),
  );
  view.focus();
  return true;
};

const NOTE_DEF_RE = /^\[\^([^\]\s]+)\]:/;

/**
 * Footnotes, as a round trip. In the text: insert the next number after the
 * caret's word, add its entry at the end of the document, and go there to
 * write it. In an entry: go back to where it is referenced.
 */
export const footnote: MdAction = (view) => {
  const { state } = view;
  const { doc } = state;
  const here = doc.lineAt(state.selection.main.head);
  const text = doc.toString();

  const entry = NOTE_DEF_RE.exec(here.text);
  if (entry) {
    const mark = `[^${entry[1]}]`;
    let at = text.indexOf(mark);
    while (at >= 0 && text[at + mark.length] === ":" && doc.lineAt(at).from === at) {
      at = text.indexOf(mark, at + 1); // that's an entry, not a reference
    }
    if (at >= 0) {
      view.dispatch({ selection: { anchor: at + mark.length }, scrollIntoView: true });
    }
    view.focus();
    return true;
  }

  let n = 1;
  for (const m of text.matchAll(/\[\^(\d+)\]/g)) n = Math.max(n, Number(m[1]) + 1);

  // never inside a word: "the hou|se" puts the mark after "house"
  let at = state.selection.main.to;
  if (state.selection.main.empty) {
    const rest = /^[\p{L}\p{N}'’]*/u.exec(here.text.slice(at - here.from))![0];
    const inWord = /[\p{L}\p{N}]$/u.test(here.text.slice(0, at - here.from));
    if (inWord) at += rest.length;
  }
  const last = doc.line(doc.lines);
  // entries sit together, one blank line below the text
  let tail = doc.lines;
  while (tail > 1 && !doc.line(tail).text.trim()) tail--;
  const lastText = doc.line(tail);
  const gap = NOTE_DEF_RE.test(lastText.text) ? "\n" : "\n\n";
  const mark = `[^${n}]`;
  const add = `${gap}[^${n}]: `;
  const changes = state.changes([
    { from: at, insert: mark },
    { from: Math.max(lastText.to, at), to: last.to, insert: add },
  ]);
  view.dispatch({
    changes,
    selection: { anchor: changes.newLength },
    scrollIntoView: true,
    userEvent: "input",
  });
  view.focus();
  return true;
};

/** Put `block` on lines of its own below the caret, with blank lines around it.
 * The caret goes `caret` characters into the block, or on the line where text
 * continues after it. */
const insertBlock =
  (block: string, caret?: number): MdAction =>
  (view) => {
    const { state } = view;
    const { doc } = state;
    const line = doc.lineAt(state.selection.main.head);
    const blank = !line.text.trim();
    const textAbove = line.number > 1 && !!doc.line(line.number - 1).text.trim();
    const next = line.number < doc.lines ? doc.line(line.number + 1).text : null;
    const above = blank ? (textAbove ? "\n" : "") : "\n\n";
    // always leaves an empty line to write on, apart from the text that follows
    const below = next?.trim() ? "\n\n\n" : "\n\n";
    const from = blank ? line.from : line.to;
    const changes = state.changes({ from, to: line.to, insert: above + block + below });
    const start = from + above.length;
    const after = changes.apply(doc);
    const last = after.lineAt(start + block.length).number;
    const anchor =
      caret === undefined ? after.line(Math.min(last + 2, after.lines)).from : start + caret;
    view.dispatch({ changes, selection: { anchor }, scrollIntoView: true });
    view.focus();
    return true;
  };

export const insertPageBreak = insertBlock(PAGE_BREAK);
export const insertRule = insertBlock("---");
export const insertTable = insertBlock("|  |  |\n| --- | --- |\n|  |  |", 2);

export interface FormatItem {
  icon: string;
  label: string;
  run: MdAction;
}

/** The format toolbar, in groups. The phone sheet draws from the same list. */
export const FORMAT: Record<string, FormatItem> = {
  heading: { icon: "heading", label: "heading", run: cycleHeading },
  bold: { icon: "bold", label: "bold", run: wrap("**") },
  italic: { icon: "italic", label: "italic", run: wrap("*") },
  strike: { icon: "strike", label: "strike", run: wrap("~~") },
  highlight: { icon: "highlight", label: "highlight", run: wrap("==") },
  code: { icon: "inline-code", label: "code", run: wrap("`") },
  list: { icon: "list", label: "list", run: linePrefix("- ") },
  numbered: { icon: "numbered-list", label: "numbered", run: linePrefix((i) => `${i + 1}. `) },
  task: { icon: "task", label: "task", run: linePrefix("- [ ] ") },
  quote: { icon: "quote", label: "quote", run: linePrefix("> ") },
  link: { icon: "link", label: "link", run: insertLink },
  wikilink: { icon: "wikilink", label: "wikilink", run: wrap("[[", "]]") },
  footnote: { icon: "footnote", label: "footnote", run: footnote },
  table: { icon: "table", label: "table", run: insertTable },
  pagebreak: { icon: "page-break", label: "page break", run: insertPageBreak },
};

export const TOOLBAR_GROUPS: (keyof typeof FORMAT)[][] = [
  ["heading", "bold", "italic", "strike", "highlight", "code"],
  ["list", "numbered", "task", "quote"],
  ["link", "wikilink", "footnote"],
  ["table", "pagebreak"],
];
