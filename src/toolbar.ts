/** Top-bar icon order, and drag-onto-another-to-swap (the top bar itself and
 * the list in settings both use it). */

/** Every icon in the top bar's action group, in the built-in order. Each id
 * is the button's id without its `tb-` prefix. */
export const TOOLBAR_IDS = [
  "loose-note",
  "editview",
  "capture",
  "calendar",
  "corkboard",
  "scratchpad",
  "terminal",
  "writing",
  "settings",
] as const;

/** The stored order, made whole: unknown ids are dropped, and any it lacks
 * (an older config, an icon added since) go back next to where they sit in
 * the built-in order, instead of all piling up at the end. */
export function toolbarOrder(stored: readonly string[] | undefined): string[] {
  const known = new Set<string>(TOOLBAR_IDS);
  const order = [...new Set((stored ?? []).filter((id) => known.has(id)))];
  TOOLBAR_IDS.forEach((id, i) => {
    if (order.includes(id)) return;
    // after the nearest earlier built-in neighbour that is placed, else first
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = order.indexOf(TOOLBAR_IDS[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    order.splice(at, 0, id);
  });
  return order;
}

/** Swap two ids in an order, in place. */
export function swapIds(order: string[], a: string, b: string) {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i >= 0 && j >= 0) [order[i], order[j]] = [order[j], order[i]];
}

/** Press on an item inside `container`, drag it onto another, let go: the
 * two swap (`onSwap` does the work). A press that doesn't travel is still an
 * ordinary click; one that dragged swallows the click that follows. */
export function dragSwap(
  container: HTMLElement,
  selector: string,
  onSwap: (from: HTMLElement, to: HTMLElement) => void,
) {
  const THRESHOLD = 6; // px before a press becomes a drag
  let src: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let dragging = false;

  const setTarget = (el: HTMLElement | null) => {
    if (el === target) return;
    target?.classList.remove("swap-target");
    target = el;
    target?.classList.add("swap-target");
  };
  const end = () => {
    src?.classList.remove("swap-source");
    if (src) src.style.transform = "";
    container.classList.remove("swapping");
    setTarget(null);
    src = null;
    dragging = false;
  };

  container.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(selector);
    if (!el || !container.contains(el)) return;
    // leave checkboxes and the like alone
    if ((e.target as HTMLElement).closest("input, select, textarea")) return;
    src = el;
    startX = e.clientX;
    startY = e.clientY;
  });

  container.addEventListener("pointermove", (e) => {
    if (!src) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < THRESHOLD) return;
      dragging = true;
      container.setPointerCapture(e.pointerId);
      container.classList.add("swapping");
      src.classList.add("swap-source"); // pointer-events: none, so the hit test sees past it
    }
    src.style.transform = `translate(${dx}px, ${dy}px)`;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(selector);
    setTarget(hit && hit !== src && container.contains(hit) && !hit.hidden ? hit : null);
  });

  container.addEventListener("pointerup", (e) => {
    if (!src) return;
    const from = src;
    const to = target;
    const dragged = dragging;
    if (container.hasPointerCapture(e.pointerId)) container.releasePointerCapture(e.pointerId);
    end();
    if (!dragged) return;
    // the click this release fires belongs to the drag, not the button
    const swallow = (ev: Event) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    if (to) onSwap(from, to);
  });

  container.addEventListener("pointercancel", end);
}
