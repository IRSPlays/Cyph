/* Two fingers on the notebook zoom it around their midpoint, like Notes. The page box gets a real width (--z), so the
   scroller and useInk's rect mapping keep working at any zoom. While two fingers are down the scroller carries
   data-pinch, and useInk drops the stroke or pan a first finger may have started. A palm resting while the Pencil
   writes never starts a pinch: one only begins on a second finger landing with no Pencil on the glass. */
import { useEffect, useRef } from "react";
import { pinchBegan, pinchZoom, zoomScroll, type FingerPair } from "../../lib/pencil";

export function usePinchZoom(ref: React.RefObject<HTMLElement | null>, zoom: number, onZoom: (z: number) => void) {
  const z = useRef(zoom);
  z.current = zoom;
  const cb = useRef(onZoom);
  cb.current = onZoom;
  useEffect(() => {
    const sc = ref.current;
    if (!sc) return;
    const pts = new Map<number, { x: number; y: number }>();
    let prev: FingerPair | null = null;
    let from: FingerPair | null = null;              // where the two contacts landed: no zoom until they really spread
    let pen = false;
    const pair = (): FingerPair => { const [a, b] = [...pts.values()]; return { x1: a.x, y1: a.y, x2: b.x, y2: b.y }; };
    const end = () => { prev = null; from = null; delete sc.dataset.pinch; };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen = true; if (prev) end(); return; }
      if (e.pointerType !== "touch") return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && !pen) { from = pair(); prev = null; sc.dataset.pinch = "1"; }
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!from || pts.size < 2) return;
      const cur = pair();
      if (!prev) { if (pinchBegan(from, cur)) prev = cur; return; }       // a resting palm never zooms
      const next = pinchZoom(prev, cur, z.current);
      const r = sc.getBoundingClientRect();
      const cs = getComputedStyle(sc);
      const mid = (p: FingerPair) => ({ x: (p.x1 + p.x2) / 2 - r.left, y: (p.y1 + p.y2) / 2 - r.top });
      const s = zoomScroll({ zoom: z.current, left: sc.scrollLeft, top: sc.scrollTop }, next, { x: parseFloat(cs.paddingLeft) || 0, y: parseFloat(cs.paddingTop) || 0 }, mid(prev), mid(cur));
      sc.style.setProperty("--z", String(next));      // lay the page out now, so the scroll lands on the new width
      sc.scrollLeft = s.left;
      sc.scrollTop = s.top;
      z.current = next;
      prev = cur;
      cb.current(next);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen = false; return; }
      if (!pts.delete(e.pointerId)) return;
      if (pts.size < 2) { prev = null; from = null; }
      if (pts.size === 0) end();
    };
    sc.addEventListener("pointerdown", down, true);
    sc.addEventListener("pointermove", move, true);
    sc.addEventListener("pointerup", up, true);
    sc.addEventListener("pointercancel", up, true);
    return () => {
      sc.removeEventListener("pointerdown", down, true);
      sc.removeEventListener("pointermove", move, true);
      sc.removeEventListener("pointerup", up, true);
      sc.removeEventListener("pointercancel", up, true);
      end();
    };
  }, [ref]);
}
