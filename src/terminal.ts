/**
 * The built-in terminal (Ctrl+`): a panel under the editor holding one or more
 * shells. Shells run in the Rust core (src-tauri/src/terminal.rs); this is the
 * xterm.js screen over them. Desktop only, and loaded the first time it opens.
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { iconEl } from "./icons";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) =>
  document.querySelector(sel) as T;

interface Shell {
  id: number | null; // null until the backend answers
  name: string;
  term: Terminal;
  fit: FitAddon;
  host: HTMLElement;
  ended: boolean;
}

let shells: Shell[] = [];
let current: Shell | null = null;
let onHide: () => void = () => {};
/** The panel's own shortcut, as main.ts matches it. */
let isToggleKey: (e: KeyboardEvent) => boolean = () => false;

const cssVar = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** The 16 ANSI colours stay recognisable in every theme; the rest follows it. */
function theme() {
  const dark = document.documentElement.dataset.dark !== "false";
  const ansi = dark
    ? ["#5c6370", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#d7dae0"]
    : ["#383a42", "#c8322c", "#3f8f3f", "#986801", "#2f6fd0", "#a626a4", "#0f7f96", "#8a8d94"];
  const [black, red, green, yellow, blue, magenta, cyan, white] = ansi;
  return {
    background: cssVar("--bg"),
    foreground: cssVar("--fg"),
    cursor: cssVar("--cursor"),
    cursorAccent: cssVar("--bg"),
    selectionBackground: cssVar("--selection"),
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack: dark ? "#7f848e" : "#6b6e76",
    brightRed: red,
    brightGreen: green,
    brightYellow: yellow,
    brightBlue: blue,
    brightMagenta: magenta,
    brightCyan: cyan,
    brightWhite: dark ? "#ffffff" : "#383a42",
  };
}

const fontSize = () => Math.round(parseFloat(cssVar("--editor-font-size")) || 15) - 1;

/** Follow a theme or font change while shells are open. */
export function refreshTerminal(): void {
  for (const { term } of shells) {
    term.options.theme = theme();
    term.options.fontFamily = cssVar("--font-code");
    term.options.fontSize = fontSize();
  }
  refit();
}

export const terminalOpen = () => !$("#terminal").hidden;

function refit(): void {
  if (!current || !terminalOpen()) return;
  current.fit.fit(); // fires onResize, which tells the shell
}

function select(shell: Shell): void {
  current = shell;
  for (const s of shells) s.host.hidden = s !== shell;
  renderTabs();
  refit();
  shell.term.focus();
}

function renderTabs(): void {
  $("#terminal-tabs").replaceChildren(
    ...shells.map((s) => {
      const el = document.createElement("div");
      el.className = "tab" + (s === current ? " current" : "");
      const label = document.createElement("span");
      label.className = "tab-label";
      label.textContent = s.name;
      const close = document.createElement("button");
      close.className = "tab-close";
      close.title = "End this shell";
      close.setAttribute("aria-label", "End this shell");
      close.append(iconEl("close"));
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        closeShell(s);
      });
      el.append(label, close);
      el.addEventListener("click", () => select(s));
      return el;
    }),
  );
}

function closeShell(s: Shell): void {
  if (!shells.includes(s)) return;
  if (s.id !== null && !s.ended) void invoke("term_close", { id: s.id });
  s.ended = true;
  s.term.dispose();
  s.host.remove();
  const i = shells.indexOf(s);
  shells = shells.filter((x) => x !== s);
  if (!shells.length) {
    current = null;
    renderTabs();
    hideTerminal();
  } else if (current === s) select(shells[Math.min(i, shells.length - 1)]);
  else renderTabs();
}

/** Start a shell in `cwd` (the home folder when null) and show it. */
export async function newShell(cwd: string | null): Promise<void> {
  $("#terminal").hidden = false;
  const [xterm, fitAddon] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/xterm/css/xterm.css"),
  ]);
  const host = document.createElement("div");
  host.className = "terminal-screen";
  $("#terminal-host").append(host);
  const term = new xterm.Terminal({
    fontFamily: cssVar("--font-code"),
    fontSize: fontSize(),
    theme: theme(),
    cursorBlink: true,
    scrollback: 5000,
    minimumContrastRatio: 3,
  });
  const fit = new fitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(host);
  const name = cwd?.split(/[\\/]/).filter(Boolean).pop() ?? "~";
  const shell: Shell = { id: null, name, term, fit, host, ended: false };
  shells.push(shell);
  select(shell);

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    if (isToggleKey(e) || e.key === "F11") return false; // the app's
    // Ctrl+C must reach the shell, so copy and paste take Shift, as in kitty
    const copyMod = /Mac/i.test(navigator.platform) ? e.metaKey : e.ctrlKey && e.shiftKey;
    if (copyMod && e.code === "KeyC") {
      if (term.hasSelection()) void navigator.clipboard.writeText(term.getSelection());
      e.preventDefault();
      return false;
    }
    if (copyMod && e.code === "KeyV") return false; // the native paste event
    return true;
  });

  const output = new Channel<ArrayBuffer | number[]>();
  output.onmessage = (data) => {
    const bytes = new Uint8Array(data);
    if (bytes.length) return term.write(bytes);
    // an empty message: the shell exited
    shell.ended = true;
    closeShell(shell);
  };
  try {
    shell.id = await invoke<number>("term_open", {
      cwd,
      cols: term.cols,
      rows: term.rows,
      output,
    });
  } catch (err) {
    term.write(`could not start a shell: ${String(err)}\r\n`);
    return;
  }
  if (shell.ended) return void invoke("term_close", { id: shell.id }); // closed meanwhile
  const id = shell.id;
  term.onData((data) => void invoke("term_write", { id, data }));
  term.onResize(({ cols, rows }) => void invoke("term_resize", { id, cols, rows }));
  void invoke("term_resize", { id, cols: term.cols, rows: term.rows });
}

export async function showTerminal(cwd: string | null): Promise<void> {
  $("#terminal").hidden = false;
  if (current) select(current);
  else await newShell(cwd);
}

export function hideTerminal(): void {
  $("#terminal").hidden = true; // shells keep running
  onHide();
}

export function initTerminal(opts: {
  cwd: () => string | null;
  onHide: () => void;
  isToggleKey: (e: KeyboardEvent) => boolean;
}): void {
  onHide = opts.onHide;
  isToggleKey = opts.isToggleKey;
  $("#terminal-new").addEventListener("click", () => void newShell(opts.cwd()));
  $("#terminal-hide").addEventListener("click", hideTerminal);
  new ResizeObserver(() => refit()).observe($("#terminal-host"));

  const panel = $("#terminal");
  const saved = Number(localStorage.getItem("text.terminalHeight"));
  if (saved) panel.style.height = `${saved}px`;
  $("#terminal-grip").addEventListener("mousedown", (e) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => {
      const h = panel.getBoundingClientRect().bottom - ev.clientY;
      panel.style.height = `${Math.min(Math.max(h, 120), window.innerHeight - 160)}px`;
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      localStorage.setItem("text.terminalHeight", String(panel.offsetHeight));
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
}
