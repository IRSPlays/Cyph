/* Keeps Safari's hands off the Pencil on a drawing surface. While the Pencil is on the glass, every touch there (the
   Pencil's own touch and a resting palm) is cancelled, so iPadOS never turns the stroke into Scribble, a scroll or a text
   selection, and so never fires the pointercancel that cut strokes short. Pointer events still arrive, so drawing works.
   A single touch landing straight on the canvas is cancelled too (no magnifier or callout on a long press).
   These must be native { passive: false } listeners: React's onTouchStart is passive, its preventDefault does nothing.
   Buttons, fields and stickies being typed in are left alone, so a Pencil tap still presses a button. */
import { useEffect } from "react";
import { blockTouches } from "../../lib/pencil";

const LEAVE = "button,input,textarea,select,a,[contenteditable],label";

/** `target`: the surface (a ref), or a function finding it once mounted (the scroller around a canvas). */
export function useStylusGuard(target: React.RefObject<HTMLElement | null> | (() => HTMLElement | null)) {
  useEffect(() => {
    const el = typeof target === "function" ? target() : target.current;
    if (!el) return;
    type Kinds = ArrayLike<{ touchType?: string }>;      // touchType is Safari's, not in TypeScript's DOM types
    let pens = 0;                                        // a backup to touchType: the Pencil's own pointer events
    const pen = (d: number) => (e: PointerEvent) => { if (e.pointerType === "pen") pens = Math.max(0, pens + d); };
    const penDown = pen(1), penUp = pen(-1);
    const f = (e: TouchEvent) => {
      const at = e.target as Element | null;
      if (at?.closest?.(LEAVE)) return;
      const onCanvas = at?.tagName === "CANVAS" && e.type === "touchstart" && e.touches.length <= 1;
      if (e.cancelable && (onCanvas || pens > 0 || blockTouches(e.touches as unknown as Kinds) || blockTouches(e.changedTouches as unknown as Kinds))) e.preventDefault();
    };
    const opt: AddEventListenerOptions = { passive: false };
    el.addEventListener("pointerdown", penDown, true);
    el.addEventListener("pointerup", penUp, true);
    el.addEventListener("pointercancel", penUp, true);
    el.addEventListener("touchstart", f, opt);
    el.addEventListener("touchmove", f, opt);
    return () => {
      el.removeEventListener("pointerdown", penDown, true);
      el.removeEventListener("pointerup", penUp, true);
      el.removeEventListener("pointercancel", penUp, true);
      el.removeEventListener("touchstart", f, opt);
      el.removeEventListener("touchmove", f, opt);
    };
  }, [target]);
}
