import type { Config } from "./api";
import type { HelpItemSpec } from "./mods/types";
import { baseKey } from "./keys";
import { drawIcons, iconEl } from "./icons";
import { infoBox } from "./modal";
import { dragSwap, swapIds, toolbarOrder } from "./toolbar";

/**
 * The settings panel (Ctrl+,): a friendly face over config.toml. Everything
 * applies immediately and saves through the host; the raw file stays
 * available for hand-editing at the bottom.
 */

export interface SettingsHost {
  config: Config;
  /** persist the config (debounced by the host) */
  save(): void;
  applyFontSizes(): void;
  applyMargin(): void;
  applyLineWidth(): void;
  applyVim(): void;
  /** push the single-line-breaks setting to the renderer + re-render preview */
  applySingleLineBreaks(): void;
  /** line numbers + current-line highlight */
  applyEditorView(): void;
  /** move the sidebar to the configured edge */
  applySidebarSide(): void;
  /** on desktop, preview replaces the editor instead of splitting beside it */
  applyPreviewMode(): void;
  /** show/hide the optional top-bar icons (capture, calendar, preview toggle) */
  applyToolbar(): void;
  /** re-apply writing-mode state when its settings change */
  applyWriting(): void;
  /** button size, names, file extensions, format toolbar */
  applyChrome(): void;
  /** false on the web, which has no terminal to offer */
  desktop: boolean;
  /** open the bundled markdown reference note */
  openDemo(): void;
  /** shown at the bottom of the help tab */
  appVersion: string;
  /** mod-registered rows for the help tab (e.g. the lessons generator) */
  helpItems: HelpItemSpec[];
  /** closes settings (pickers replace the modal) */
  pickTheme(): void;
  pickFont(): void;
  openConfigFile(): void;
  /** current editor-font display label ("theme default", "Inter", …) */
  fontLabel(): string;
  /** in display order; `section` heads each run of rows */
  actions: { id: string; combo: string; what: string; section?: string }[];
  effectiveCombo(id: string): string;
  /** combo = null resets the action to its default */
  setKey(id: string, combo: string | null): void;
  isOverridden(id: string): boolean;
  prettyCombo(combo: string): string;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const TABS = [
  { id: "appearance", label: "appearance" },
  { id: "editing", label: "editing" },
  { id: "writing", label: "writing mode" },
  { id: "files", label: "files" },
  { id: "shortcuts", label: "shortcuts" },
  { id: "help", label: "help" },
] as const;

export function openSettings(host: SettingsHost) {
  infoBox((box) => {
    box.classList.add("settings-box");
    box.appendChild(el("div", "modal-caption", "settings"));

    const tabBar = el("div", "settings-tabs");
    const panes = new Map<string, HTMLElement>();
    box.append(tabBar);

    const showTab = (id: string) => {
      for (const [pid, pane] of panes) pane.hidden = pid !== id;
      for (const btn of tabBar.querySelectorAll("button")) {
        btn.classList.toggle("active", btn.dataset.tab === id);
      }
    };
    for (const t of TABS) {
      const btn = el("button", "settings-tab", t.label);
      btn.dataset.tab = t.id;
      btn.addEventListener("click", () => showTab(t.id));
      tabBar.appendChild(btn);
      const pane = el("div", "settings-body settings-pane");
      pane.hidden = true;
      panes.set(t.id, pane);
      box.appendChild(pane);
    }
    showTab(TABS[0].id);

    let body = panes.get("appearance")!;
    const section = (title: string) => {
      body.appendChild(el("div", "settings-section", title));
    };
    const row = (label: string, control: HTMLElement, hint?: string) => {
      const r = el("div", "set-row");
      const left = el("div", "set-label", label);
      if (hint) left.appendChild(el("div", "set-hint", hint));
      r.append(left, control);
      body.appendChild(r);
      return r;
    };

    // ---------------------------------------------------------- appearance

    const themeBtn = el("button", "set-btn", host.config.theme);
    themeBtn.addEventListener("click", host.pickTheme);
    row("theme", themeBtn, "live preview while browsing");

    const fontBtn = el("button", "set-btn", host.fontLabel());
    fontBtn.addEventListener("click", host.pickFont);
    row("editor font", fontBtn);

    const select = (
      get: () => string,
      set: (v: string) => void,
      options: [string, string][],
      apply: () => void,
    ) => {
      const sel = el("select", "set-select") as HTMLSelectElement;
      for (const [value, label] of options) {
        const opt = el("option", undefined, label) as HTMLOptionElement;
        opt.value = value;
        sel.appendChild(opt);
      }
      sel.value = get();
      sel.addEventListener("change", () => {
        set(sel.value);
        apply();
        host.save();
      });
      return sel;
    };

    const stepper = (
      get: () => number,
      set: (n: number) => void,
      lo: number,
      hi: number,
      apply: () => void,
      step = 1,
    ) => {
      const wrap = el("span", "set-stepper");
      const minus = el("button");
      minus.append(iconEl("minus"));
      const value = el("span", "set-value", String(get()));
      const plus = el("button");
      plus.append(iconEl("plus"));
      const bump = (d: number) => {
        set(Math.min(hi, Math.max(lo, get() + d)));
        value.textContent = String(get());
        apply();
        host.save();
      };
      minus.setAttribute("aria-label", "less");
      plus.setAttribute("aria-label", "more");
      minus.addEventListener("click", () => bump(-step));
      plus.addEventListener("click", () => bump(step));
      wrap.append(minus, value, plus);
      return wrap;
    };
    row(
      "editor font size",
      stepper(() => host.config.font_size, (n) => (host.config.font_size = n), 9, 40, host.applyFontSizes),
    );
    row(
      "UI font size",
      stepper(() => host.config.ui_font_size, (n) => (host.config.ui_font_size = n), 9, 28, host.applyFontSizes),
      "sidebar, tabs, dialogs",
    );
    row(
      "line width",
      stepper(
        () => host.config.line_width,
        (n) => (host.config.line_width = n),
        0,
        200,
        host.applyLineWidth,
        4,
      ),
      "longest line in characters — the column centers in wider windows (0 fills the window)",
    );
    row(
      "editor margins",
      stepper(
        () => host.config.editor_margin,
        (n) => (host.config.editor_margin = n),
        0,
        400,
        host.applyMargin,
        8,
      ),
      "minimum px between text and window edge",
    );

    const checkbox = (
      get: () => boolean,
      set: (v: boolean) => void,
      apply: () => void,
    ) => {
      const input = el("input") as HTMLInputElement;
      input.type = "checkbox";
      input.checked = get();
      input.addEventListener("change", () => {
        set(input.checked);
        apply();
        host.save();
      });
      return input;
    };

    row(
      "live preview",
      checkbox(
        () => host.config.live_preview,
        (v) => (host.config.live_preview = v),
        host.applyEditorView,
      ),
      "hide markdown syntax except on the line you're editing (Ctrl+Shift+L)",
    );
    row(
      "status bar",
      checkbox(
        () => host.config.status_bar,
        (v) => (host.config.status_bar = v),
        host.applyEditorView,
      ),
      "words, characters and line:col along the bottom edge",
    );
    row(
      "line numbers",
      checkbox(
        () => host.config.line_numbers,
        (v) => (host.config.line_numbers = v),
        host.applyEditorView,
      ),
    );
    row(
      "highlight current line",
      checkbox(
        () => host.config.highlight_line,
        (v) => (host.config.highlight_line = v),
        host.applyEditorView,
      ),
    );
    row(
      "sidebar on the right",
      checkbox(
        () => host.config.sidebar_right,
        (v) => (host.config.sidebar_right = v),
        host.applySidebarSide,
      ),
    );
    row(
      "preview replaces editor",
      checkbox(
        () => host.config.preview_replaces_editor,
        (v) => (host.config.preview_replaces_editor = v),
        host.applyPreviewMode,
      ),
      "toggling preview (Ctrl+Shift+M) swaps the editor out instead of splitting beside it — same as on phones",
    );

    row(
      "show file extensions",
      checkbox(
        () => host.config.show_extensions,
        (v) => (host.config.show_extensions = v),
        host.applyChrome,
      ),
      "note.md instead of note — off leaves the icons to tell types apart",
    );

    // ------------------------------------------------------------ top bar
    section("buttons and top bar");

    // phones keep one thumb-sized set of buttons (styles.css)
    const phone = matchMedia("(max-width: 700px)").matches && document.body.classList.contains("web");
    if (!phone) {
      row(
        "button size",
        stepper(
          () => host.config.button_scale,
          (n) => (host.config.button_scale = n),
          1,
          4,
          host.applyChrome,
          0.25,
        ),
        "2 is the default, 1 is compact — Alt+Z puts them all away while you write",
      );
    }
    row(
      "names under icons",
      checkbox(
        () => host.config.button_names,
        (v) => (host.config.button_names = v),
        host.applyChrome,
      ),
    );
    if (!matchMedia("(max-width: 700px)").matches) {
      row(
        "format toolbar",
        checkbox(
          () => host.config.format_toolbar,
          (v) => (host.config.format_toolbar = v),
          host.applyChrome,
        ),
        "a row of markdown buttons above the editor: headings, lists, footnotes, page breaks…",
      );
    }

    // shown/hidden individually, and reorderable: drag a row onto another
    // to swap them (the up/down buttons do the same from the keyboard)
    type ToolbarIcon = { id: string; label: string; get?: () => boolean; set?: (v: boolean) => void };
    const TOOLBAR_ICONS: ToolbarIcon[] = [
      { id: "loose-note", label: "new note (own window)" },
      {
        id: "editview",
        label: "edit/preview toggle",
        get: () => host.config.toolbar_preview,
        set: (v) => (host.config.toolbar_preview = v),
      },
      {
        id: "capture",
        label: "quick capture",
        get: () => host.config.toolbar_capture,
        set: (v) => (host.config.toolbar_capture = v),
      },
      {
        id: "calendar",
        label: "calendar",
        get: () => host.config.toolbar_calendar,
        set: (v) => (host.config.toolbar_calendar = v),
      },
      {
        id: "corkboard",
        label: "corkboard",
        get: () => host.config.toolbar_corkboard,
        set: (v) => (host.config.toolbar_corkboard = v),
      },
      {
        id: "scratchpad",
        label: "scratchpad",
        get: () => host.config.toolbar_scratchpad,
        set: (v) => (host.config.toolbar_scratchpad = v),
      },
      ...(host.desktop
        ? [
            {
              id: "terminal",
              label: "terminal",
              get: () => host.config.toolbar_terminal,
              set: (v: boolean) => (host.config.toolbar_terminal = v),
            },
          ]
        : []),
      { id: "writing", label: "writing mode" },
      { id: "settings", label: "settings" },
    ];
    host.config.toolbar_order = toolbarOrder(host.config.toolbar_order);

    body.appendChild(el("div", "set-hint", "top-bar icons: drag a row onto another to swap them, or drag the icons in the top bar itself"));
    const orderList = el("div", "toolbar-order-list");
    const reorder = (a: string, b: string) => {
      swapIds(host.config.toolbar_order, a, b);
      host.applyToolbar();
      host.save();
      renderOrderList();
    };
    dragSwap(orderList, ".toolbar-order-item", (from, to) => reorder(from.dataset.id!, to.dataset.id!));
    const renderOrderList = () => {
      orderList.replaceChildren();
      const shown = host.config.toolbar_order.filter((id) => TOOLBAR_ICONS.some((t) => t.id === id));
      shown.forEach((id, i) => {
        const icon = TOOLBAR_ICONS.find((t) => t.id === id)!;
        const item = el("div", "toolbar-order-item");
        item.dataset.id = id;
        item.appendChild(el("span", "toolbar-order-grip", "⠿"));
        if (icon.get && icon.set) item.appendChild(checkbox(icon.get, icon.set, host.applyToolbar));
        else {
          const always = document.createElement("input");
          always.type = "checkbox";
          always.checked = true;
          always.disabled = true;
          always.title = "always shown";
          item.appendChild(always);
        }
        item.appendChild(el("span", "toolbar-order-label", icon.label));
        const up = el("button", "toolbar-order-btn");
        up.append(iconEl("arrow-up"));
        up.title = "move up";
        up.disabled = i === 0;
        up.addEventListener("click", () => reorder(id, shown[i - 1]));
        const down = el("button", "toolbar-order-btn");
        down.append(iconEl("arrow-down"));
        down.title = "move down";
        down.disabled = i === shown.length - 1;
        down.addEventListener("click", () => reorder(id, shown[i + 1]));
        item.append(up, down);
        orderList.appendChild(item);
      });
    };
    renderOrderList();
    body.appendChild(orderList);


    // ------------------------------------------------------------- editing
    body = panes.get("editing")!;

    row(
      "vim mode",
      checkbox(
        () => host.config.vim_mode,
        (v) => (host.config.vim_mode = v),
        host.applyVim,
      ),
      "modal editing via codemirror-vim",
    );

    row(
      "single line breaks",
      checkbox(
        () => host.config.single_line_breaks,
        (v) => (host.config.single_line_breaks = v),
        host.applySingleLineBreaks,
      ),
      "render every newline in the preview (more wysiwyg), not just blank-line paragraph breaks",
    );

    row(
      "spellcheck",
      checkbox(
        () => host.config.spellcheck,
        (v) => (host.config.spellcheck = v),
        host.applyEditorView,
      ),
      "underline misspelled words using the browser/OS dictionary",
    );

    // --------------------------------------------------------- writing mode
    body = panes.get("writing")!;

    row(
      "keep the sidebar",
      checkbox(
        () => host.config.writing_sidebar,
        (v) => (host.config.writing_sidebar = v),
        host.applyWriting,
      ),
      "show the file tree in writing mode instead of hiding it",
    );
    row(
      "typewriter scrolling",
      checkbox(
        () => host.config.writing_typewriter,
        (v) => (host.config.writing_typewriter = v),
        host.applyWriting,
      ),
      "hold the cursor line at a fixed spot as you type",
    );
    row(
      "cursor position",
      select(
        () => host.config.typewriter_anchor,
        (v) => (host.config.typewriter_anchor = v),
        [
          ["top", "upper third"],
          ["center", "middle"],
        ],
        host.applyWriting,
      ),
      "where the typewriter line rests",
    );

    // --------------------------------------------------------------- files
    body = panes.get("files")!;

    const textInput = (get: () => string, set: (v: string) => void, placeholder: string) => {
      const input = el("input", "set-input") as HTMLInputElement;
      input.value = get();
      input.placeholder = placeholder;
      input.spellcheck = false;
      input.addEventListener("change", () => {
        set(input.value.trim());
        host.save();
      });
      return input;
    };
    row(
      "daily notes folder",
      textInput(() => host.config.daily_dir, (v) => (host.config.daily_dir = v || "daily"), "daily"),
      "relative to the notes folder",
    );
    row(
      "images folder",
      textInput(() => host.config.image_dir, (v) => (host.config.image_dir = v), "(folder root)"),
      "where dropped/pasted images land",
    );

    row(
      "PDF page size",
      select(
        () => host.config.paper,
        (v) => (host.config.paper = v),
        [
          ["", "by region"],
          ["letter", "letter"],
          ["a4", "A4"],
        ],
        () => {},
      ),
    );
    if (host.desktop) {
      row(
        "terminal app",
        textInput(() => host.config.terminal, (v) => (host.config.terminal = v), "first one found"),
        "for “open in terminal”: kitty, foot, alacritty, konsole…",
      );
    }

    // ----------------------------------------------------------- shortcuts
    body = panes.get("shortcuts")!;
    body.appendChild(
      el("div", "set-hint settings-keys-hint", "click a shortcut, then press the new keys (needs ctrl or alt; esc cancels)"),
    );

    const keyRows = new Map<string, { kbd: HTMLElement; reset: HTMLElement }>();

    const refreshKeys = () => {
      // mark combos used twice
      const used = new Map<string, string[]>();
      for (const a of host.actions) {
        const combo = host.effectiveCombo(a.id);
        used.set(combo, [...(used.get(combo) ?? []), a.what]);
      }
      for (const a of host.actions) {
        const entry = keyRows.get(a.id);
        if (!entry) continue;
        const combo = host.effectiveCombo(a.id);
        entry.kbd.textContent = host.prettyCombo(combo);
        const clash = (used.get(combo) ?? []).length > 1;
        entry.kbd.classList.toggle("conflict", clash);
        entry.kbd.title = clash
          ? `also bound to: ${used.get(combo)!.filter((w) => w !== a.what).join(", ")}`
          : "click to rebind";
        (entry.reset as HTMLButtonElement).hidden = !host.isOverridden(a.id);
      }
    };

    let capturing: (() => void) | null = null;

    const captureFor = (id: string, kbd: HTMLElement) => {
      capturing?.(); // cancel a previous capture
      kbd.textContent = "press keys…";
      kbd.classList.add("capturing");
      const done = () => {
        window.removeEventListener("keydown", onKey, true);
        kbd.classList.remove("capturing");
        capturing = null;
        refreshKeys();
      };
      const onKey = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") return done();
        if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          kbd.textContent = "needs ctrl or alt…";
          return;
        }
        // store the *unshifted* key (ctrl+shift+\, not ctrl+shift+|), so the
        // combo matches what the dispatcher in main.ts looks up
        const key = baseKey(e) ?? e.key.toLowerCase();
        const combo =
          `${e.ctrlKey || e.metaKey ? "ctrl+" : ""}${e.shiftKey ? "shift+" : ""}` +
          `${e.altKey ? "alt+" : ""}${key}`;
        host.setKey(id, combo);
        done();
      };
      capturing = done;
      window.addEventListener("keydown", onKey, true);
    };

    let keySection: string | undefined;
    for (const a of host.actions) {
      if (a.section && a.section !== keySection) {
        keySection = a.section;
        body.appendChild(el("div", "settings-keys-section", keySection));
      }
      const wrap = el("span", "set-key");
      const kbd = el("kbd");
      kbd.addEventListener("click", () => captureFor(a.id, kbd));
      const reset = el("button", "set-key-reset");
      reset.append(iconEl("reset"));
      reset.title = `reset to ${host.prettyCombo(a.combo)}`;
      reset.addEventListener("click", () => {
        host.setKey(a.id, null);
        refreshKeys();
      });
      wrap.append(kbd, reset);
      keyRows.set(a.id, { kbd, reset });
      row(a.what, wrap);
    }
    refreshKeys();

    // ---------------------------------------------------------------- help
    body = panes.get("help")!;

    const helpRow = (label: string, button: string, run: () => void, hint?: string) => {
      const btn = el("button", "set-btn", button);
      btn.addEventListener("click", run);
      row(label, btn, hint);
    };
    helpRow(
      "markdown reference",
      "open",
      host.openDemo,
      "a demo note showing everything markdown can do here",
    );
    for (const item of host.helpItems) {
      helpRow(item.label, item.button ?? "open", item.run, item.hint);
    }
    body.appendChild(el("div", "set-hint settings-version", `text v${host.appVersion}`));

    // ---------------------------------------------------------------- file
    const foot = el("div", "settings-foot");
    const openRaw = el("button", "set-btn", "open config.toml");
    openRaw.addEventListener("click", host.openConfigFile);
    foot.append(openRaw);
    box.appendChild(foot);
    drawIcons(box);
  });
}
