/* Keeps Safari's hands off the Pencil on a drawing surface. While the Pencil is on the glass, every touch there (the
   Pencil's own touch and a resting palm) is cancelled, so iPadOS never turns the stroke into Scribble, a scroll or a text
   selection, and so never fires the pointercancel that cut strokes short. Pointer events still arrive, so drawing works.
   A single touch landing straight on the canvas is cancelled too (no magnifier or callout on a long press).
   These must be native { passive: false } listeners: React's onTouchStart is passive, its preventDefault does nothing.
   Buttons, fields and stickies being typed in are left alone, so a Pencil tap still presses a button. */
import { useEffect } from "react";
import { blockTouches, PenSet } from "../../lib/pencil";

const LEAVE = "button,input,textarea,select,a,[contenteditable],label";

/** `target`: the surface (a ref), or a function finding it once mounted (the scroller around a canvas). */
export function useStylusGuard(target: React.RefObject<HTMLElement | null> | (() => HTMLElement | null)) {
  useEffect(() => {
    const el = typeof target === "function" ? target() : target.current;
    if (!el) return;
    type Kinds = ArrayLike<{ touchType?: string }>;      // touchType is Safari's, not in TypeScript's DOM types
    const pens = new PenSet();                           // a backup to touchType: the Pencil's own pointer events
    const down = (e: PointerEvent) => pens.down(e.pointerId, e.pointerType);
    const lift = (e: PointerEvent) => pens.up(e.pointerId);
    const away = () => pens.clear();
    const f = (e: TouchEvent) => {
      if (e.type === "touchstart") pens.touches(e.touches as unknown as Kinds);
      const at = e.target as Element | null;
      if (at?.closest?.(LEAVE)) return;
      const onCanvas = at?.tagName === "CANVAS" && e.type === "touchstart" && e.touches.length <= 1;
      if (e.cancelable && (onCanvas || pens.on() || blockTouches(e.touches as unknown as Kinds) || blockTouches(e.changedTouches as unknown as Kinds))) e.preventDefault();
    };
    const opt: AddEventListenerOptions = { passive: false };
    el.addEventListener("pointerdown", down, true);
    addEventListener("pointerup", lift, true);           // on the window: a lift outside the surface still counts
    addEventListener("pointercancel", lift, true);
    document.addEventListener("visibilitychange", away);
    el.addEventListener("touchstart", f, opt);
    el.addEventListener("touchmove", f, opt);
    return () => {
      el.removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", lift, true);
      removeEventListener("pointercancel", lift, true);
      document.removeEventListener("visibilitychange", away);
      el.removeEventListener("touchstart", f, opt);
      el.removeEventListener("touchmove", f, opt);
    };
  }, [target]);
}
