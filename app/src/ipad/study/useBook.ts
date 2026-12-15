/* Fingers on the notebook. The whole book (cover, paper, ink, Cyph's marks) moves as one object: while two fingers are
   down it is only moved and scaled by the compositor, so nothing is laid out or redrawn mid-pinch; when they lift it is
   laid out once at its new size, with its corner left exactly where it was, and the ink is redrawn sharp (Ink.tsx).
   One finger scrolls wherever a finger does not draw, and turns the page sideways in Pencil-only mode; two fingers always
   can. The scroller carries data-pinch while two fingers are down, and useInk drops what a first finger had started.
   The Pencil wins: it stops any movement at once, and a palm beside it or just after it does nothing. */
import { useEffect, useRef } from "react";
import { BOOK_MAX, fitZoom, flingSpeed, pinchView, snapZoom, turnOf } from "../../lib/bookView";
import { PALM_GUARD_MS, getPencilOnly, pinchBegan, sawPencil, type FingerPair } from "../../lib/pencil";

type Ref = React.RefObject<HTMLElement | null>;
interface Opts {
  zoom: number; onZoom: (z: number) => void;
  /** palm rejection is on: once a Pencil was used, fingers scroll instead of drawing */
  palm: boolean;
  /** what turning that way does, or null when there is no page there */
  turn: (step: -1 | 1) => (() => void) | null;
}
const SLOP = 8;
const calm = () => matchMedia("(prefers-reduced-motion:reduce)").matches || !!document.querySelector(".ip.calm");
const EASE = "cubic-bezier(.2,.8,.25,1)";

/** Returns `toggle`: from any other zoom back to full width, and from full width out to the whole book. */
export function useBook(scroller: Ref, bookRef: Ref, opts: Opts): () => void {
  const o = useRef(opts);
  o.current = opts;
  const z = useRef(opts.zoom);
  const toggle = useRef(() => {});
  useEffect(() => {
    const sc = scroller.current, book = bookRef.current;
    if (!sc || !book) return;
    let alive = true;
    const pts = new Map<number, { x: number; y: number }>();
    let pen = false, penUp = 0, glide = 0;
    let pinch: { land: FingerPair; from: FingerPair | null; at: { x: number; y: number }; k: number; min: number; xs: { t: number; v: number }[]; moved: { x: number; y: number } } | null = null;
    let pan: { id: number; x: number; y: number; l: number; t: number; axis: "" | "x" | "y" | "free"; swipe: boolean; over: number; xs: { t: number; v: number }[]; ys: { t: number; v: number }[] } | null = null;

    const place = (x: number, y: number, k = 1) => { book.style.transform = x || y || k !== 1 ? `translate(${x}px,${y}px) scale(${k})` : ""; };
    const still = () => { cancelAnimationFrame(glide); glide = 0; book.getAnimations().forEach((a) => a.finish()); };
    const min = () => {
      const pad = getComputedStyle(sc);
      return fitZoom({ w: sc.clientWidth - 2 * parseFloat(pad.paddingLeft), h: sc.clientHeight - parseFloat(pad.paddingTop) - 20 }, { w: book.offsetWidth / z.current, h: book.offsetHeight / z.current });
    };
    /** Lays the book out at `next`, leaving its corner where `was` shows it; returns how far off the edges stop it. */
    const layOut = (next: number, was: { left: number; top: number }) => {
      place(0, 0);
      z.current = next;
      sc.style.setProperty("--z", String(next));
      const a = book.getBoundingClientRect();
      sc.scrollLeft += a.left - was.left;
      sc.scrollTop += a.top - was.top;
      const b = book.getBoundingClientRect();
      o.current.onZoom(next);
      return { x: was.left - b.left, y: was.top - b.top, w: b.width };
    };
    const settle = (x: number, y: number, k = 1) => {
      place(0, 0);
      if (!calm() && (Math.abs(x) > 1 || Math.abs(y) > 1 || Math.abs(k - 1) > 0.002)) book.animate([{ transform: `translate(${x}px,${y}px) scale(${k})` }, { transform: "none" }], { duration: 240, easing: EASE });
    };
    /** Slides this page away from where the finger left it, then shows the next. False when there is none. */
    const turnPage = (step: -1 | 0 | 1, x: number) => {
      const go = step && o.current.turn(step);
      if (!go) return false;
      const done = () => { if (alive) go(); };
      place(0, 0);
      if (calm()) { done(); return true; }
      void book.animate([{ transform: `translate(${x}px,0)` }, { transform: `translate(${-step * (sc.clientWidth + 40)}px,0)` }], { duration: 190, easing: "ease-out", fill: "forwards" }).finished.then(done, () => undefined);
      return true;
    };

    const pair = (): FingerPair => { const [a, b] = [...pts.values()]; return { x1: a.x, y1: a.y, x2: b.x, y2: b.y }; };
    const endPinch = (mayTurn: boolean) => {
      const p = pinch;
      pinch = null;
      if (!p?.from) return;
      const was = book.getBoundingClientRect(), off = layOut(snapZoom(z.current, p.k), was);
      const step = mayTurn && Math.abs(off.x) > 20 ? turnOf(p.moved, flingSpeed(p.xs, performance.now()), p.k, sc.clientWidth) : 0;
      if (!turnPage(step, off.x)) settle(off.x, off.y, was.width / off.w);
    };
    const endPan = (mayTurn: boolean) => {
      const p = pan;
      pan = null;
      if (!p) return;
      const now = performance.now();
      if (p.over) {
        const step = mayTurn && p.swipe ? turnOf({ x: p.over, y: 0 }, flingSpeed(p.xs, now), 1, sc.clientWidth) : 0;
        const shown = new DOMMatrix(getComputedStyle(book).transform).e;
        if (!turnPage(step, shown)) settle(shown, 0);
      } else if (mayTurn && p.axis && p.axis !== "x" && !calm()) {
        let vx = p.axis === "free" ? flingSpeed(p.xs, now) : 0, vy = flingSpeed(p.ys, now), last = now;
        if (Math.hypot(vx, vy) < 0.1) return;
        let l = sc.scrollLeft, t = sc.scrollTop;
        const step = (at: number) => {
          const dt = Math.min(32, at - last);
          last = at;
          l = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, l - vx * dt));
          t = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, t - vy * dt));
          sc.scrollLeft = l; sc.scrollTop = t;
          const f = Math.exp(-dt / 325);
          vx *= f; vy *= f;
          glide = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
        };
        glide = requestAnimationFrame(step);
      }
    };
    const off = () => { endPinch(false); endPan(false); pts.clear(); delete sc.dataset.pinch; };

    const down = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen = true; off(); still(); return; }
      if (e.pointerType !== "touch" || pen || performance.now() - penUp < PALM_GUARD_MS) return;
      still();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        const draws = (e.target as Element).tagName === "CANVAS" && !getPencilOnly() && !(sawPencil() && o.current.palm);
        if (!draws) pan = { id: e.pointerId, x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop, axis: "", swipe: getPencilOnly(), over: 0, xs: [], ys: [] };
      } else if (pts.size === 2) {
        pan = null;
        place(0, 0);
        const r = book.getBoundingClientRect();
        pinch = { land: pair(), from: null, at: { x: r.left, y: r.top }, k: 1, min: min(), xs: [], moved: { x: 0, y: 0 } };
        sc.dataset.pinch = "1";
      }
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = performance.now();
      if (pinch && pts.size === 2) {
        const cur = pair();
        if (!pinch.from) { if (pinchBegan(pinch.land, cur)) pinch.from = cur; return; }       // a resting palm never zooms
        const v = pinchView(pinch.from, cur, z.current, pinch.at, { min: pinch.min, max: BOOK_MAX });
        pinch.k = v.k;
        const mx = (cur.x1 + cur.x2) / 2;
        pinch.moved = { x: mx - (pinch.from.x1 + pinch.from.x2) / 2, y: (cur.y1 + cur.y2 - pinch.from.y1 - pinch.from.y2) / 2 };
        pinch.xs.push({ t: now, v: mx });
        place(v.x, v.y, v.k);
        return;
      }
      if (!pan || e.pointerId !== pan.id) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (!pan.axis) {
        if (Math.hypot(dx, dy) < SLOP) return;
        pan.axis = sc.scrollWidth > sc.clientWidth + 1 ? "free" : Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
      }
      pan.xs.push({ t: now, v: e.clientX });
      pan.ys.push({ t: now, v: e.clientY });
      if (pan.axis !== "x") sc.scrollTop = pan.t - dy;
      if (pan.axis === "free") { sc.scrollLeft = pan.l - dx; return; }                        // zoomed in: two fingers turn the page
      if (pan.axis === "x" && pan.swipe) { pan.over = dx; place(o.current.turn(dx < 0 ? 1 : -1) ? dx : dx * 0.25, 0); }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen = false; penUp = performance.now(); return; }
      if (!pts.delete(e.pointerId)) return;
      const ok = e.type === "pointerup";
      if (pinch) endPinch(ok);
      if (pan?.id === e.pointerId) endPan(ok);
      if (!pts.size) delete sc.dataset.pinch;
    };
    toggle.current = () => {
      still();
      const was = book.getBoundingClientRect(), next = Math.abs(z.current - 1) > 0.01 ? 1 : min(), k = next / z.current;
      if (k === 1) return;
      const s = sc.getBoundingClientRect(), cx = s.left + sc.clientWidth / 2, cy = s.top + sc.clientHeight / 2;
      const a = layOut(next, { left: cx - (cx - was.left) * k, top: cy - (cy - was.top) * k });
      const now = book.getBoundingClientRect();
      settle(was.left - now.left, was.top - now.top, was.width / a.w);
    };
    const evs = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", up]] as const;
    evs.forEach(([n, f]) => sc.addEventListener(n, f, true));
    return () => { alive = false; cancelAnimationFrame(glide); delete sc.dataset.pinch; evs.forEach(([n, f]) => sc.removeEventListener(n, f, true)); };
  }, [scroller, bookRef]);
  return useRef(() => toggle.current()).current;
}
