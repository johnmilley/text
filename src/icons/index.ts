/**
 * Every icon in the app is a Material Symbol, named here by what it means
 * ("bold", "new-note"). The subset is generated: see scripts/build-icons.mjs.
 *
 * Markup: `<span data-icon="bold"></span>` in index.html, or iconEl("bold").
 */

import material from "./material";

/** Draw every `data-icon` element under `root`. */
export function drawIcons(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-icon]")) draw(el);
}

function draw(el: HTMLElement): void {
  el.classList.add("icon");
  el.innerHTML = material[el.dataset.icon!] ?? "";
}

export function iconEl(name: string, cls = ""): HTMLSpanElement {
  const el = document.createElement("span");
  if (cls) el.className = cls;
  el.dataset.icon = name;
  draw(el);
  return el;
}

/** Point an existing icon at another glyph (eye ↔ pencil). */
export function setIcon(el: HTMLElement, name: string): void {
  if (el.dataset.icon === name) return;
  el.dataset.icon = name;
  draw(el);
}
