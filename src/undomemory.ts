import { Text, type EditorSelection, type StateEffect } from "@codemirror/state";

/** Where a file was left: enough to pick it up again, undo included. It holds
 * no EditorState on purpose. A state is bound to the editor that made it (its
 * compartments, and callbacks that save *that* pane), and a file may well be
 * reopened in the other one. */
export interface LeftOff {
  doc: Text;
  selection: EditorSelection;
  history: unknown; // the value of CodeMirror's historyField
  scroll: StateEffect<unknown>;
}

const LIMIT = 30;
const left = new Map<string, LeftOff>(); // least recently left first

const within = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");

/** Memory only: quitting the app is where undo ends. */
export function rememberLeftOff(path: string, entry: LeftOff) {
  left.delete(path);
  left.set(path, entry);
  if (left.size > LIMIT) left.delete(left.keys().next().value!);
}

/** What was kept for `path`, provided `content` is still the text it was left
 * with. Undo steps only make sense against that exact text, and comparing it
 * is surer than an mtime, which a sync can change without changing a word. */
export function recallLeftOff(path: string, content: string): LeftOff | null {
  const entry = left.get(path);
  if (!entry) return null;
  return entry.doc.eq(Text.of(content.split(/\r\n?|\n/))) ? entry : null;
}

/** `from` (a file or a folder) is now called `to`. */
export function renameLeftOff(from: string, to: string) {
  for (const [path, entry] of [...left]) {
    if (!within(path, from)) continue;
    left.delete(path);
    left.set(to + path.slice(from.length), entry);
  }
}

/** `path` (a file or a folder) was deleted. */
export function forgetLeftOff(path: string) {
  for (const p of [...left.keys()]) if (within(p, path)) left.delete(p);
}
