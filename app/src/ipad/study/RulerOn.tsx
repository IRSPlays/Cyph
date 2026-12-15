/* The ruler lying on the board or the notebook, as in Freeform (lib/ruler.ts has its geometry). It never catches the Pencil:
   the drawing surface reads where it is when a stroke starts. Fingers on it are taken here, before the page or the board can
   pan or zoom with them. */
import { useEffect, useRef, useState } from "react";
import { angleShown, dragRuler, keepOn, onRuler, RULER_L, RULER_T, setRulerNow, type Ruler } from "../../lib/ruler";
import { PALM_GUARD_MS } from "../../lib/pencil";

let last: Ruler | null = null;                       // where he left it, for the next time it comes out
const SLOP = 6;                                      // a resting palm wobbles less than this

export function RulerOn() {
  const [r, setR] = useState<Ruler>(() => keepOn(last ?? { x: innerWidth / 2, y: innerHeight / 2, a: 0 }, innerWidth, innerHeight));
  const now = useRef(r);
  now.current = last = r;
  useEffect(() => setRulerNow(r), [r]);
  useEffect(() => {
    const at = new Map<number, number[]>();
    let from: number[][] = [], was = now.current, live = false, pen = false, penUp = 0;
    const grab = () => { from = [...at.values()].slice(0, 2); was = now.current; live = at.size > 1; };
    const mine = (e: PointerEvent) => { e.stopImmediatePropagation(); e.preventDefault(); };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen = true; return; }
      if (e.pointerType !== "touch" || !(e.target as Element).closest?.(".bdf-stage,.nbf-scroll") || (e.target as Element).closest("button,select,input,.bdf-heldbar")) return;
      if (!at.size && !onRuler(now.current, e.clientX, e.clientY)) return;
      mine(e);
      at.set(e.pointerId, [e.clientX, e.clientY]);
      grab();
    };
    const move = (e: PointerEvent) => {
      if (!at.has(e.pointerId)) return;
      mine(e);
      at.set(e.pointerId, [e.clientX, e.clientY]);
      if (pen || performance.now() - penUp < PALM_GUARD_MS) { grab(); return; }       // it lies still while he draws along it
      const to = [...at.values()].slice(0, 2);
      if (!live) { if (Math.hypot(to[0][0] - from[0][0], to[0][1] - from[0][1]) < SLOP) return; live = true; from = to; return; }
      setR(keepOn(dragRuler(was, from, to), innerWidth, innerHeight));
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "pen") { pen = false; penUp = performance.now(); return; }
      if (!at.delete(e.pointerId)) return;
      mine(e);
      const go = live;
      grab();
      live = go && at.size > 0;
    };
    const lost = () => { at.clear(); pen = live = false; };            // Safari may never report a lift once the app is in the background
    document.addEventListener("visibilitychange", lost);
    const fit = () => setR((x) => keepOn(x, innerWidth, innerHeight));
    const evs = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", up]] as const;
    evs.forEach(([n, f]) => addEventListener(n, f, true));
    addEventListener("resize", fit);
    return () => { evs.forEach(([n, f]) => removeEventListener(n, f, true)); removeEventListener("resize", fit); document.removeEventListener("visibilitychange", lost); setRulerNow(null); };
  }, []);
  const deg = angleShown(r.a);
  return (
    <div className="rul-on" aria-label={`Ruler at ${deg} degrees`} role="img">
      <div className="rul" style={{ width: RULER_L, height: RULER_T, transform: `translate(${r.x - RULER_L / 2}px,${r.y - RULER_T / 2}px) rotate(${r.a}deg)` }}>
        <b style={{ transform: `translate(-50%,-50%) rotate(${-r.a}deg)` }}>{deg}°</b>
      </div>
    </div>
  );
}

/** The ruler's button in a pen palette. */
export function RulerButton({ on, toggle }: { on: boolean; toggle: () => void }) {
  return (
    <button className={"nb-tl" + (on ? " on" : "")} aria-label="Ruler" title={on ? "Put the ruler away" : "Ruler"} aria-pressed={on} onClick={toggle}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <path d="M3 16.5L16.5 3 21 7.5 7.5 21zM7 12.5l2 2M10 9.5l3 3M13 6.5l2 2" />
      </svg>
    </button>
  );
}
