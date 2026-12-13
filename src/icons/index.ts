/**
 * Every icon in the app, by what it means ("bold", "new-note") rather than by
 * any one pack's file name, so the whole UI can switch packs at once
 * (settings → appearance → icons). The packs are generated subsets: see
 * scripts/build-icons.mjs.
 *
 * Markup: `<span data-icon="bold"></span>` in index.html, or iconEl("bold").
 * Either way setIconPack() can find it again and redraw it.
 */

import material from "./material";

export const ICON_PACKS: { id: string; label: string }[] = [
  { id: "material", label: "Material Symbols" },
  { id: "lucide", label: "Lucide" },
  { id: "phosphor", label: "Phosphor" },
  { id: "tabler", label: "Tabler" },
  { id: "iconoir", label: "Iconoir" },
];

const load: Record<string, () => Promise<{ default: Record<string, string> }>> = {
  lucide: () => import("./lucide"),
  phosphor: () => import("./phosphor"),
  tabler: () => import("./tabler"),
  iconoir: () => import("./iconoir"),
};

let pack: Record<string, string> = material;

/** Draw (or redraw) every `data-icon` element under `root`. */
export function drawIcons(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-icon]")) draw(el);
}

function draw(el: HTMLElement): void {
  el.classList.add("icon");
  el.innerHTML = pack[el.dataset.icon!] ?? "";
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

/** Switch packs and redraw everything on screen. Unknown ids mean Material. */
export async function setIconPack(id: string): Promise<void> {
  const next = load[id] ? (await load[id]()).default : material;
  if (next === pack) return;
  pack = next;
  drawIcons();
}
