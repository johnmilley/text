/**
 * Press and hold on a touch screen opens the same menu a right-click does.
 * iOS never sends `contextmenu` for a long press, so this sends one itself
 * from the spot under the finger; the handlers for it stay the only place
 * that knows what the menu holds. Android does send its own, which is dropped
 * when this one got there first.
 */

const HOLD_MS = 450;
const SLOP = 10; // px a resting finger may wander before it counts as a scroll

export function onLongPress(container: HTMLElement): void {
  let timer = 0;
  let fired = false;

  container.addEventListener(
    "touchstart",
    (e) => {
      window.clearTimeout(timer);
      fired = false;
      if (e.touches.length > 1) return;
      const { clientX, clientY } = e.touches[0];
      // the rest of the gesture is delivered to this element even if the list
      // is redrawn under the finger, so listen there and not on the container
      const target = e.target as HTMLElement;

      const move = (ev: TouchEvent) => {
        const t = ev.touches[0];
        if (Math.hypot(t.clientX - clientX, t.clientY - clientY) > SLOP) window.clearTimeout(timer);
      };
      const end = (ev: TouchEvent) => {
        window.clearTimeout(timer);
        // no click from the lifting finger: the menu is under it by now
        if (fired && ev.cancelable) ev.preventDefault();
        target.removeEventListener("touchmove", move);
        target.removeEventListener("touchend", end);
        target.removeEventListener("touchcancel", end);
      };
      target.addEventListener("touchmove", move, { passive: true });
      target.addEventListener("touchend", end, { passive: false });
      target.addEventListener("touchcancel", end);

      timer = window.setTimeout(() => {
        const at = document.elementFromPoint(clientX, clientY);
        if (!at || !container.contains(at)) return;
        fired = true;
        navigator.vibrate?.(10);
        at.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }),
        );
      }, HOLD_MS);
    },
    { passive: true },
  );

  container.addEventListener(
    "contextmenu",
    (e) => {
      if (!e.isTrusted) return;
      window.clearTimeout(timer); // the browser's own came first
      if (!fired) return;
      fired = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}
