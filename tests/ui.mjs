// Drives the real frontend in headless Chromium over a fake Tauri backend
// (.claude/skills/verify/tauri-ipc-stub.js) whose disk can be made slow.
//   npm test                 all of it
//   npm test -- typing       only tests with "typing" in their name
//   CHROME=/path/to/chrome   if it isn't found
//   DIST=/path/to/build      test that build instead of making one
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { build, preview } from "vite";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const stub = fs.readFileSync(path.join(repo, ".claude/skills/verify/tauri-ipc-stub.js"), "utf8");
const chrome = [
  process.env.CHROME,
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => p && fs.existsSync(p));
if (!chrome) throw new Error("no Chromium found: set CHROME to its path");

/** Runs in the page after the stub: a disk with real mtimes and save
 * conflicts, delays per command, and a log of the calls. */
function harness() {
  const inner = window.__TAURI_INTERNALS__;
  const answer = inner.invoke;
  const listeners = {};
  const files = window.__files;
  const mtimes = {};
  let clock = 100;
  const mtime = (p) => (mtimes[p] ??= 1);
  const t = (window.t = {
    calls: [],
    /** command → ms, or args → ms */
    delay: {},
    /** command → (args, original) => answer */
    over: {},
    disk: (p) => files[p],
    /** another program writes the file */
    sync(p, text) {
      files[p] = text;
      mtimes[p] = ++clock;
      t.changed([p]);
    },
    changed(paths, root = "/vault") {
      window[`_cb_${listeners["fs:changed"]}`]({ event: "fs:changed", payload: { root, paths } });
    },
    view(pane = 1) {
      const el = document.querySelector(pane === 1 ? "#editor-host .cm-content" : "#editor2-host .cm-content");
      const tile = el.cmTile ?? el.cmView;
      return tile.view ?? tile.root.view;
    },
    doc: (pane) => t.view(pane).state.doc.toString(),
    type: (text, pane) => t.view(pane).dispatch({ changes: { from: 0, insert: text } }),
    count: (cmd) => t.calls.filter((c) => c === cmd).length,
    tabs: (sel = "#tabs") =>
      [...document.querySelectorAll(`${sel} .tab`)].map(
        (e) => (e.classList.contains("current") ? "*" : "") + e.querySelector(".tab-label").textContent,
      ),
    issue: () => (document.querySelector("#status").hidden ? "" : document.querySelector("#status").textContent),
  });
  const disk = {
    async read_file(a, original) {
      const at = mtime(a.path);
      return { ...(await original()), mtime: at };
    },
    stat_mtime({ path }) {
      if (!(path in files)) throw `no such file: ${path}`;
      return mtime(path);
    },
    async write_file(a) {
      if (a.expectedMtime != null && a.expectedMtime !== mtime(a.path))
        return { mtime: mtime(a.path), conflict: true, converted_from: null };
      files[a.path] = a.content;
      return { mtime: (mtimes[a.path] = ++clock), conflict: false, converted_from: null };
    },
  };
  inner.invoke = async (cmd, args = {}) => {
    if (cmd === "plugin:event|listen") return (listeners[args.event] = args.handler), 1;
    t.calls.push(cmd);
    const original = () => answer(cmd, args);
    // the disk is read first and the answer is late, like a slow drive
    const run = async () => (t.over[cmd] ?? disk[cmd] ?? original)(args, original);
    const wait = t.delay[cmd];
    const ms = typeof wait === "function" ? wait(args) : wait;
    if (!ms) return run();
    const result = await run().then((v) => () => v, (e) => () => { throw e; });
    await new Promise((r) => setTimeout(r, ms));
    return result();
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOTES = "/vault/notes.md";
const OTHER = "/vault/other.md";
const LIVE = "/vault/live.md";

/** One page = one app window, with shorthands for what the tests do to it. */
class App {
  constructor(page) {
    this.page = page;
  }
  run(fn, ...args) {
    return this.page.evaluate(fn, ...args);
  }
  async open(p) {
    await this.page.click(`.tree-row[data-path="${p}"]`);
    await sleep(60);
  }
  async openTab(p) {
    await this.page.click("#tab-new");
    await sleep(100);
    await this.open(p);
    await sleep(100);
  }
  clickTab(i, strip = "#tabs") {
    return this.page.click(`${strip} .tab:nth-child(${i + 1}) .tab-label`);
  }
  async menu(p, label) {
    await this.page.click(`.tree-row[data-path="${p}"]`, { button: "right" });
    await sleep(100);
    await this.press(label);
  }
  async press(label) {
    const found = await this.run((label) => {
      const el = [...document.querySelectorAll("button, .ctx-menu *, #ctx-menu *, [role=menuitem]")].find(
        (e) => e.offsetParent && e.textContent.trim().toLowerCase().startsWith(label),
      );
      el?.click();
      return !!el;
    }, label);
    assert.ok(found, `nothing to press called "${label}"`);
    await sleep(150);
  }
  async chord(mod, key) {
    await this.page.keyboard.down(mod);
    await this.page.keyboard.press(key);
    await this.page.keyboard.up(mod);
  }
  title() {
    return this.page.$eval("#tabs .tab.current .tab-label", (e) => e.textContent);
  }
  doc(pane) {
    return this.run((pane) => t.doc(pane), pane);
  }
  disk(p) {
    return this.run((p) => t.disk(p), p);
  }
  type(text, pane) {
    return this.run((text, pane) => t.type(text, pane), text, pane);
  }
  tabs(strip) {
    return this.run((s) => t.tabs(s), strip);
  }
  issue() {
    return this.run(() => t.issue());
  }
  slow(cmd, ms, only) {
    return this.run((cmd, ms, only) => void (t.delay[cmd] = (a) => (!only || a.path === only ? ms : 0)), cmd, ms, only);
  }
}

const tests = {
  async "open, type, autosave, back and forward"(app) {
    await app.open(NOTES);
    await app.type("HELLO ");
    await sleep(1100);
    assert.match(await app.disk(NOTES), /^HELLO /);
    await app.open(OTHER);
    await app.open(LIVE);
    await app.chord("Alt", "ArrowLeft");
    await sleep(100);
    assert.equal(await app.title(), "other.md");
    await app.chord("Alt", "ArrowLeft");
    await sleep(100);
    assert.equal(await app.title(), "notes.md");
    await app.chord("Alt", "ArrowRight");
    await sleep(100);
    assert.equal(await app.title(), "other.md");
    assert.equal(await app.issue(), "");
  },

  async "typing while another note loads is kept"(app) {
    await app.open(NOTES);
    await app.slow("read_file", 500, OTHER);
    await app.open(OTHER);
    await app.type("TYPED ");
    await sleep(1300);
    assert.equal(await app.title(), "other.md");
    assert.match(await app.doc(), /^# Other note/);
    assert.match(await app.disk(NOTES), /^TYPED # Alpha/);
    assert.match(await app.disk(OTHER), /^# Other note/);
    await app.open(NOTES);
    assert.match(await app.doc(), /^TYPED # Alpha/);
  },

  async "the note clicked last is the one that opens"(app) {
    await app.slow("read_file", 500, NOTES);
    await app.open(NOTES);
    await app.open(OTHER);
    await sleep(700);
    assert.equal(await app.title(), "other.md");
    assert.match(await app.doc(), /^# Other note/);
  },

  async "back twice, quickly"(app) {
    for (const p of [NOTES, OTHER, LIVE]) await app.open(p);
    await app.slow("read_file", 250);
    await app.chord("Alt", "ArrowLeft");
    await sleep(40);
    await app.chord("Alt", "ArrowLeft");
    await sleep(500);
    assert.equal(await app.title(), "notes.md");
    await app.chord("Alt", "ArrowRight");
    await sleep(400);
    assert.equal(await app.title(), "other.md");
    await app.chord("Alt", "ArrowRight");
    await sleep(400);
    assert.equal(await app.title(), "live.md");
  },

  async "typing while a synced version loads asks which to keep"(app) {
    await app.open(NOTES);
    await app.slow("read_file", 400);
    await app.run((p) => t.sync(p, "# FROM SYNC\n"), NOTES);
    await sleep(100);
    await app.type("TYPED ");
    await sleep(1800);
    assert.match(await app.doc(), /^TYPED # Alpha/);
    assert.equal(await app.disk(NOTES), "# FROM SYNC\n");
    assert.match(await app.issue(), /changed on disk/);
    await app.press("overwrite with mine").catch(() => app.press("keep mine"));
    await sleep(200);
    assert.match(await app.disk(NOTES), /^TYPED # Alpha/);
  },

  async "a synced version loads by itself when nothing was typed"(app) {
    await app.open(NOTES);
    await app.run((p) => t.sync(p, "# FROM SYNC\n"), NOTES);
    await sleep(200);
    assert.equal(await app.doc(), "# FROM SYNC\n");
    assert.equal(await app.run(() => t.count("snapshot_file")), 1); // the replaced text
    await sleep(1000);
    assert.equal(await app.run(() => t.count("write_file")), 0);
  },

  async "switching notes while a synced version loads"(app) {
    await app.open(NOTES);
    await app.slow("read_file", 400, NOTES);
    await app.run((p) => t.sync(p, "# FROM SYNC\n"), NOTES);
    await sleep(100);
    await app.open(OTHER);
    await sleep(600);
    assert.match(await app.doc(), /^# Other note/);
    await app.type("x");
    await sleep(1100);
    assert.match(await app.disk(OTHER), /^x# Other note/);
    assert.equal(await app.disk(NOTES), "# FROM SYNC\n");
  },

  async "typing while another tab comes up is kept"(app) {
    await app.open(NOTES);
    await app.openTab(OTHER);
    await app.slow("stat_mtime", 400);
    await app.clickTab(0);
    await sleep(60);
    await app.type("TYPED ");
    await sleep(700);
    assert.equal(await app.title(), "notes.md");
    assert.match(await app.doc(), /^# Alpha/);
    assert.match(await app.disk(OTHER), /^TYPED # Other/);
    await app.clickTab(1);
    await sleep(600);
    assert.match(await app.doc(), /^TYPED # Other/);
    assert.deepEqual(await app.tabs(), ["notes.md", "*other.md"]);
  },

  async "typing that can't be saved goes with its tab"(app) {
    await app.open(NOTES);
    await app.openTab(OTHER);
    await app.slow("stat_mtime", 400);
    // changed on disk, and the watcher hasn't said so yet
    await app.run((p) => {
      t.changed = () => {};
      t.sync(p, "# THEIRS\n");
    }, OTHER);
    await app.clickTab(0);
    await sleep(60);
    await app.type("TYPED ");
    await sleep(900);
    assert.equal(await app.title(), "notes.md");
    assert.match(await app.doc(), /^# Alpha/);
    assert.equal(await app.disk(OTHER), "# THEIRS\n");
    assert.equal(await app.issue(), "");
    await app.clickTab(1);
    await sleep(1600);
    assert.match(await app.doc(), /^TYPED # Other/);
    assert.match(await app.issue(), /changed on disk/);
  },

  async "clicking through tabs faster than they load"(app) {
    await app.open(NOTES);
    await app.openTab(OTHER);
    await app.openTab(LIVE);
    await app.slow("stat_mtime", 300);
    await app.slow("read_file", 300);
    await app.clickTab(0);
    await sleep(50);
    await app.clickTab(1);
    await sleep(50);
    await app.clickTab(0);
    await sleep(900);
    assert.deepEqual(await app.tabs(), ["*notes.md", "other.md", "live.md"]);
    assert.match(await app.doc(), /^# Alpha/);
    // a note opened while a tab comes up replaces that tab's note
    await app.clickTab(2);
    await sleep(50);
    await app.open("/vault/blocks.md");
    await sleep(1200);
    assert.deepEqual(await app.tabs(), ["notes.md", "other.md", "*blocks.md"]);
    await app.clickTab(1);
    await sleep(900);
    assert.match(await app.doc(), /^# Other note/);
  },

  async "closing a tab while it comes up"(app) {
    await app.open(NOTES);
    await app.openTab(OTHER);
    await app.slow("stat_mtime", 300);
    await app.clickTab(0);
    await sleep(50);
    await app.page.click("#tabs .tab:nth-child(1) .tab-close");
    await sleep(900);
    assert.deepEqual(await app.tabs(), ["*other.md"]);
    assert.match(await app.doc(), /^# Other note/);
  },

  async "split pane: typing, order and tabs over a slow disk"(app) {
    await app.open(LIVE);
    await app.menu(NOTES, "open in split");
    assert.match(await app.doc(2), /^# Alpha/);
    await app.slow("read_file", 400, OTHER);
    await app.page.click("#editor2-host .cm-content");
    await app.open(OTHER);
    await app.type("TYPED ", 2);
    await sleep(1200);
    assert.match(await app.doc(2), /^# Other note/);
    assert.match(await app.disk(NOTES), /^TYPED # Alpha/);
    assert.match(await app.disk(OTHER), /^# Other note/);
    // the last click wins
    await app.open(NOTES);
    await app.open(OTHER);
    await app.open(NOTES);
    await sleep(600);
    assert.match(await app.doc(2), /^TYPED # Alpha/);
    // tabs
    await app.page.click("#pane2-new");
    await sleep(100);
    await app.open(OTHER);
    await sleep(600);
    await app.slow("stat_mtime", 400);
    await app.clickTab(0, "#pane2-tabs");
    await sleep(60);
    await app.type("MORE ", 2);
    await sleep(900);
    assert.deepEqual(await app.tabs("#pane2-tabs"), ["*notes.md", "other.md"]);
    assert.match(await app.doc(2), /^TYPED # Alpha/);
    assert.match(await app.disk(OTHER), /^MORE # Other/);
    assert.match(await app.doc(1), /^# Live preview/);
  },

  async "split pane: typing while a synced version loads asks"(app) {
    await app.open(LIVE);
    await app.menu(NOTES, "open in split");
    await app.slow("read_file", 400);
    await app.run((p) => t.sync(p, "# FROM SYNC\n"), NOTES);
    await sleep(100);
    await app.type("TYPED ", 2);
    await sleep(1500);
    assert.match(await app.doc(2), /^TYPED # Alpha/);
    assert.equal(await app.disk(NOTES), "# FROM SYNC\n");
    assert.match(await app.issue(), /changed on disk/);
    await app.press("reload from disk").catch(() => app.press("take theirs"));
    await sleep(600);
    assert.equal(await app.doc(2), "# FROM SYNC\n");
  },

  async "deleting a folder leaves its namesakes open"(app) {
    await app.run(() => {
      window.__files["/vault/stuff-notes.md"] = "# Sibling\n";
      t.over.list_tree = async (_, original) => [
        ...(await original()),
        { name: "stuff-notes.md", path: "/vault/stuff-notes.md", is_dir: false, mtime: 1, children: null },
      ];
      t.changed(["/vault/stuff-notes.md"]);
    });
    await sleep(150);
    await app.open("/vault/stuff-notes.md");
    await app.menu("/vault/stuff", "delete");
    await app.press("trash it");
    assert.equal(await app.run(() => t.count("trash_path")), 1);
    assert.equal(await app.title(), "stuff-notes.md");
    await app.menu("/vault/stuff-notes.md", "delete");
    await app.press("trash it");
    assert.equal(await app.title(), "new tab"); // its own deletion still closes it
  },

  async "slow search results don't replace newer ones"(app) {
    await app.run(() => void (t.delay.search_text = (a) => (a.query === "b" ? 700 : 0)));
    await app.page.click('[data-tab="search"]');
    await app.page.type("#search-input", "b");
    await sleep(320);
    await app.page.type("#search-input", "eta");
    await sleep(900);
    const marks = await app.run(() => [...document.querySelectorAll("#search-results mark")].map((m) => m.textContent.toLowerCase()));
    assert.ok(marks.length && marks.every((m) => m === "beta"), marks.join());
  },

  async "the tag list follows edits"(app) {
    await app.run(() => {
      window.tag = "old";
      t.over.collect_notes = () => [
        { path: "/vault/notes.md", rel: "notes.md", name: "notes", mtime: 1, tags: [window.tag], fields: {}, tasks: [] },
      ];
      t.changed(["/vault/notes.md"]);
    });
    const tags = async () => {
      await app.chord("Control", "p");
      await sleep(150);
      await app.page.keyboard.type("@");
      await sleep(250);
      const seen = await app.run(() => document.body.innerText.match(/#(old|fresh)\b/g));
      await app.page.keyboard.press("Escape"); // out of the tags
      await app.page.keyboard.press("Escape"); // and closed
      await sleep(100);
      return seen;
    };
    await app.open(NOTES);
    assert.deepEqual(await tags(), ["#old"]);
    await app.run(() => ((window.tag = "fresh"), t.changed(["/vault/notes.md"])));
    await sleep(200);
    assert.deepEqual(await tags(), ["#fresh"]);
    // the list is already on screen when the new tags arrive
    await app.run(() => ((window.tag = "old"), (t.delay.collect_notes = 700), t.changed(["/vault/notes.md"])));
    await sleep(200);
    await app.chord("Control", "p");
    await app.page.keyboard.type("@");
    await sleep(1000);
    assert.match(await app.page.$eval(".modal-list", (e) => e.innerText), /#old/);
  },

  async "changes in another window's folder are left to it"(app) {
    await app.open(NOTES);
    const trees = () => app.run(() => t.count("list_tree"));
    const before = await trees();
    await app.run(() => t.changed(["/elsewhere/x.md"], "/elsewhere"));
    await sleep(150);
    assert.equal(await trees(), before);
    await app.run(() => t.changed(["/vault/new.md"]));
    await sleep(150);
    assert.equal(await trees(), before + 1);
  },
};

const wanted = process.argv.slice(2).join(" ");
const names = Object.keys(tests).filter((n) => n.includes(wanted));
let outDir = process.env.DIST;
let made;
if (!outDir) {
  outDir = made = fs.mkdtempSync(path.join(os.tmpdir(), "text-ui-test-"));
  await build({ root: repo, logLevel: "error", build: { outDir, emptyOutDir: true, minify: false } });
}
const server = await preview({
  root: repo,
  logLevel: "error",
  build: { outDir },
  preview: { host: "127.0.0.1", port: 4179 },
});
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
let failed = 0;

async function runTest(name) {
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.setViewport({ width: 1200, height: 800 });
    await page.evaluateOnNewDocument(stub);
    await page.evaluateOnNewDocument(harness);
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForSelector(".tree-row");
    await sleep(400);
    await tests[name](new App(page));
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}\n      ${String(err.message).trim().replaceAll("\n", "\n      ")}`);
  } finally {
    await context.close();
  }
}

try {
  const queue = [...names];
  // each has its own browser context, so a few can go at once
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) await runTest(queue.shift());
  }));
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
  if (made) fs.rmSync(made, { recursive: true });
}
console.log(`${names.length - failed} of ${names.length} passed`);
process.exit(failed || !names.length ? 1 : 0);
