import { canGrab, resizeTo, textLook } from "../../lib/boardResize";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { boundsOf, gridStep, hitItem, lassoItems, MIN_ZOOM, onScreen, sameInk } from "../../lib/boardInk";
import { alignTo, type Guide } from "../../lib/guides";
import { Hold, straighten } from "../../lib/hold";
import { isNote, leaders } from "../../lib/boardNotes";
import { COLORS, simplify } from "../../lib/ink";
import { edgeAt, onEdge, rulerNow, type Ruler } from "../../lib/ruler";
import { isEraserEnd, logPen, markPencil, pinchBegan, sawPencil, pinchTransform, shouldIgnoreTouch, type Cam, type FingerPair } from "../../lib/pencil";
import { useStylusGuard } from "./useStylusGuard";
import { pageImage } from "../../lib/resources";
import { useResource } from "../../lib/store";
import type { BoardItem } from "../../lib/types";
import { useIPadPrefs } from "../kit";
import { CyphNote } from "./CyphNote";
import { ink } from "./Ink";

export type BoardTool = "select" | "pen" | "hl" | "erase" | "lasso" | "sticky" | "shape" | "text";

/** One stroke as a path from its own corner, kept for as long as the stroke is unchanged (moving it changes only x and y). */
const paths = new WeakMap<object, Path2D>();
function pathOf(pts: number[][]): Path2D {
  const p = new Path2D();
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) p.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  const last = pts[pts.length - 1];
  p.lineTo(last[0] + (pts.length === 1 ? 0.01 : 0), last[1]);          // one point: the round cap makes the dot
  return p;
}
const MANY = 600;                                  // more ink than this on screen: a moving board shows its last picture, then sharpens

function PdfItemImg({ fileId }: { fileId: string }) {
  const res = useResource(pageImage(fileId));
  if (!res.data) return <div className="bdf-pdfload">Loading page…</div>;
  return <img src={res.data} alt="" draggable={false} />;
}

const NONE: Set<string> = new Set();
const NOTHING: BoardItem[] = [];

/** Full-bleed Freeform infinite canvas with Apple Pencil "no-lift" optimization:
 *  - Cached DOMRect (zero layout thrash in pointermove)
 *  - requestAnimationFrame stroke batching + coalesced events
 *  - 2-finger pinch-zoom & pan + 150ms post-pen palm guard + Safari Scribble/callout suppression
 *  - the notebook's palm rejection (once a Pencil is seen, fingers pan), its eraser end, and erasing by sweeping
 *  - a board of thousands of strokes (a Freeform import): paths are cached, ink off the screen is skipped, and while the
 *    Pencil writes or a lasso moves things, everything else is one kept picture
 *  - `assist` (the iPad) adds the ruler, hold to straighten and alignment guides; the lasso needs `picked` and its callbacks
 *  Changes carry a key per gesture (a drag, an eraser sweep, typing in a note), so one gesture is one undo step. */
export function BoardCanvas({
  items, tool, color, width, pencilOnly, cam, onCam, onUpsert, onDelete, onSelect, selectedId, onPlace, assist = false, picked = NONE, onPick, onMovePicked, pickedBar, onInk, onFixed,
}: {
  items: BoardItem[];
  tool: BoardTool;
  color: string;
  width: number;
  pencilOnly: boolean;
  cam: Cam;
  onCam: (c: Cam) => void;
  onUpsert: (it: BoardItem, key?: string) => void;
  onDelete: (id: string, key?: string) => void;
  onSelect: (id: string | null) => void;
  selectedId: string | null;
  onPlace?: (kind: "sticky" | "shape" | "text", x: number, y: number) => void;
  assist?: boolean;
  /** what the lasso holds, and what to do with it; `pickedBar` sits above the selection */
  picked?: Set<string>;
  onPick?: (ids: string[]) => void;
  onMovePicked?: (dx: number, dy: number) => void;
  pickedBar?: React.ReactNode;
  /** a pen, eraser or lasso has gone down (not a pan, a zoom or a palm) */
  onInk?: () => void;
  /** "Fixed, next" on one of Cyph's notes; without it the note just goes */
  onFixed?: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastPenUp = useRef(0);
  const penId = useRef<number | null>(null);
  const liveStroke = useRef<{ pts: number[][]; c: string; w: number; k: "pen" | "hl"; clean?: string; cleanAt?: number[]; edge?: { r: Ruler; side: -1 | 1 } } | null>(null);
  const loop = useRef<number[][] | null>(null);                // the lasso being drawn
  const lift = useRef<{ x: number; y: number } | null>(null);  // the lasso's things being dragged, from here
  const [off, setOff] = useState<{ x: number; y: number } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const hold = useRef(new Hold());
  useEffect(() => { const h = hold.current; return () => h.stop(); }, []);
  const inkRef = useRef(NOTHING);
  const strokes = (inkRef.current = useMemo(() => sameInk(inkRef.current, items), [items]));
  const still = useMemo(() => items.filter((it) => it.kind !== "stroke"), [items]);
  const lines = useMemo(() => leaders(items), [items]);              // from each of Cyph's notes to what it is about
  const held = useMemo(() => (picked.size ? items.filter((it) => picked.has(it.id)) : NOTHING), [items, picked]);
  const heldBox = useMemo(() => boundsOf(held), [held]);
  const dragItem = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number; size?: { w: number; h: number } } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const prevPair = useRef<FingerPair | null>(null);
  const pinchFrom = useRef<FingerPair | null>(null);           // where two contacts landed; they zoom only once they spread
  const activeType = useRef<string | null>(null);              // what drew the stroke in progress: a palm never drops the Pencil's
  useStylusGuard(wrapRef);
  const camRef = useRef(cam);
  camRef.current = cam;
  const prefs = useIPadPrefs();
  const sawPen = useRef(sawPencil());
  const erasing = useRef<string | null>(null);     // the sweep's undo key while the eraser is down
  const dragKey = useRef("");

  const toWorld = (cx: number, cy: number): [number, number] => {
    const r = rectRef.current ?? (rectRef.current = wrapRef.current!.getBoundingClientRect());
    const c = camRef.current;
    return [Math.round(((cx - r.left - c.x) / c.scale) * 10) / 10, Math.round(((cy - r.top - c.y) / c.scale) * 10) / 10];
  };

  const pic = useRef<{ cv: HTMLCanvasElement; items: BoardItem[] | null; cam: Cam; lifted: boolean; many: boolean; settle?: ReturnType<typeof setTimeout> } | null>(null);
  const drawStrokes = useCallback((sharp = false) => {
    const cv = cvRef.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const dpr = globalThis.devicePixelRatio || 1;
    const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    if (!W || !H) return;

    const stroke = (g: CanvasRenderingContext2D, path: Path2D, x: number, y: number, c: string, lw: number, hl: boolean) => {
      const k = dpr * cam.scale;
      g.setTransform(k, 0, 0, k, dpr * (cam.x + x * cam.scale), dpr * (cam.y + y * cam.scale));
      g.globalAlpha = hl ? 0.3 : 1;
      g.strokeStyle = ink(c);
      g.lineWidth = lw;
      g.stroke(path);
    };
    const item = (g: CanvasRenderingContext2D, it: BoardItem, dx = 0, dy = 0) => {
      const pts = it.data?.pts as number[][] | undefined;
      if (!pts?.length) return;
      let path = paths.get(it.data);
      if (!path) paths.set(it.data, (path = pathOf(pts)));
      stroke(g, path, it.x + dx, it.y + dy, String(it.data.c || COLORS[0]), Number(it.data.w || 3), it.data.k === "hl");
    };
    const round = (g: CanvasRenderingContext2D) => { g.lineCap = "round"; g.lineJoin = "round"; };

    // everything that is not being touched right now is one picture, redrawn only when it or the view changes
    const p = (pic.current ??= { cv: document.createElement("canvas"), items: null, cam, lifted: false, many: false });
    const lifted = !!off;
    const fits = p.cv.width === W && p.cv.height === H && p.items === strokes && p.lifted === lifted;
    const moved = p.cam.x !== cam.x || p.cam.y !== cam.y || p.cam.scale !== cam.scale;
    const rough = fits && moved && p.many && !sharp;
    clearTimeout(p.settle);
    if (rough) p.settle = setTimeout(() => drawRef.current(true), 90);
    else if (!fits || moved) {
      if (p.cv.width !== W || p.cv.height !== H) { p.cv.width = W; p.cv.height = H; }
      const g = p.cv.getContext("2d")!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      round(g);
      const view = { x: -cam.x / cam.scale, y: -cam.y / cam.scale, w: cv.clientWidth / cam.scale, h: cv.clientHeight / cam.scale };
      let n = 0;
      for (const it of strokes) if (!(lifted && picked.has(it.id)) && onScreen(it, view)) { item(g, it); n++; }
      Object.assign(p, { items: strokes, cam, lifted, many: n > MANY });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    const k = cam.scale / p.cam.scale;
    ctx.drawImage(p.cv, dpr * (cam.x - p.cam.x * k), dpr * (cam.y - p.cam.y * k), W * k, H * k);
    round(ctx);
    if (off) for (const it of held) if (it.kind === "stroke") item(ctx, it, off.x, off.y);
    const l = liveStroke.current;
    if (l?.pts.length) stroke(ctx, pathOf(l.pts), 0, 0, l.c, l.w, l.k === "hl");
    if (loop.current && loop.current.length > 1) {
      const path = new Path2D();
      loop.current.forEach((q, i) => (i ? path.lineTo(q[0], q[1]) : path.moveTo(q[0], q[1])));
      ctx.setLineDash([8 / cam.scale, 6 / cam.scale]);
      stroke(ctx, path, 0, 0, "#1f8a3a", 2 / cam.scale, false);
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
  }, [strokes, cam, off, picked, held]);
  const drawRef = useRef(drawStrokes);
  drawRef.current = drawStrokes;
  useEffect(() => () => { const p = pic.current; if (p) { clearTimeout(p.settle); p.cv.width = 0; pic.current = null; } }, []);    // Safari keeps canvas memory until told

  const scheduleDraw = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawRef.current();
    });
  }, []);

  useEffect(() => { drawStrokes(); }, [drawStrokes]);
  useEffect(() => {
    const inv = () => { rectRef.current = null; drawStrokes(); };
    addEventListener("resize", inv);
    return () => removeEventListener("resize", inv);
  }, [drawStrokes]);
  // only when the board closes: a frame cancelled between strokes must not leave the ref set, or live ink stops showing
  useEffect(() => () => { if (rafRef.current != null) cancelAnimationFrame(rafRef.current); rafRef.current = null; }, []);

  const pairOf = (): FingerPair | null => {
    const vals = [...touches.current.values()];
    if (vals.length < 2) return null;
    return { x1: vals[0].x, y1: vals[0].y, x2: vals[1].x, y2: vals[1].y };
  };

  /** A pen position on the board; a stroke begun at the ruler stays on its edge. */
  const along = (l: { w: number; edge?: { r: Ruler; side: -1 | 1 } }, cx: number, cy: number): [number, number] => {
    if (!l.edge) return toWorld(cx, cy);
    const [x, y] = onEdge(l.edge.r, l.edge.side, cx, cy, (l.w * camRef.current.scale) / 2);
    return toWorld(x, y);
  };
  const gone = useRef(new Set<string>());
  const tapped = useRef<{ x: number; y: number } | null>(null);
  /** The eraser rubs out ink; a picture, note or text box goes only when it is tapped, not when ink on it is rubbed out. */
  const eraseAt = (cx: number, cy: number, tap = false) => {
    const [wx, wy] = toWorld(cx, cy);
    const hit = hitItem(items, wx, wy, 10 / camRef.current.scale);
    if (hit && (tap || hit.kind === "stroke") && !gone.current.has(hit.id)) { gone.current.add(hit.id); onDelete(hit.id, erasing.current ?? undefined); }
  };

  /** Forgets whatever is half done: a stroke, an eraser sweep, a drag, a lasso. */
  const letGo = () => {
    hold.current.stop();
    liveStroke.current = null; erasing.current = null; dragItem.current = null; loop.current = null; lift.current = null;
    setOff(null); setGuides([]);
    scheduleDraw();
  };
  const down = (e: React.PointerEvent) => {
    rectRef.current = wrapRef.current?.getBoundingClientRect() ?? null;
    if (e.pointerType === "pen") {
      sawPen.current = true; markPencil();
      touches.current.clear(); pinchFrom.current = null; prevPair.current = null;      // whatever is resting there is a palm now
    }
    if (e.pointerType === "touch") {
      if (activeType.current === "pen") return;                                         // a palm while the Pencil writes: ignored
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2) {
        if (penId.current != null) logPen({ kind: "drop", type: "touch", note: "second finger: finger stroke dropped" });
        letGo();
        penId.current = null;
        activeType.current = null;
        pinchFrom.current = pairOf();
        prevPair.current = null;
        return;
      }
      const palm = pencilOnly || (sawPen.current && prefs.palm);
      if (shouldIgnoreTouch(lastPenUp.current, performance.now(), "touch", palm)) {
        // a finger pans instead of drawing (Pencil only, or palm rejection once a Pencil has been seen)
        if (palm && penId.current == null) {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          penId.current = e.pointerId;
          activeType.current = "touch";
          dragItem.current = { id: "__pan__", startX: e.clientX, startY: e.clientY, origX: camRef.current.x, origY: camRef.current.y };
        }
        return;
      }
    }
    if (penId.current != null) {
      if (e.pointerType !== "pen") return;
      letGo();     // the Pencil beats a finger's pan or stroke, and its own last stroke if Safari never said it was lifted
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    penId.current = e.pointerId;
    activeType.current = e.pointerType;
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    if (tool !== "select") onInk?.();

    if ((tool === "sticky" || tool === "shape" || tool === "text") && !isEraserEnd(e)) {
      onPlace?.(tool, wx, wy);
      penId.current = null;
      return;
    }
    if (tool === "erase" || isEraserEnd(e)) {
      erasing.current = "erase:" + e.pointerId + ":" + Math.round(e.timeStamp);
      gone.current = new Set();
      tapped.current = { x: e.clientX, y: e.clientY };
      eraseAt(e.clientX, e.clientY);
      return;
    }
    if (tool === "select") {
      onSelect(null);                                  // empty paper: drag the board itself
      dragItem.current = { id: "__pan__", startX: e.clientX, startY: e.clientY, origX: camRef.current.x, origY: camRef.current.y };
      return;
    }
    if (tool === "lasso") {
      const pad = 14 / camRef.current.scale, b = heldBox;
      if (b && wx > b.x - pad && wx < b.x + b.w + pad && wy > b.y - pad && wy < b.y + b.h + pad) lift.current = { x: wx, y: wy };
      else { loop.current = [[wx, wy]]; if (picked.size) onPick?.([]); }
      return;
    }
    const hl = tool === "hl", w = hl ? width * 6 : e.pointerType === "pen" ? width * (0.55 + (e.pressure || 0.5)) : width;
    const ruler = assist ? rulerNow() : null, side = ruler ? edgeAt(ruler, e.clientX, e.clientY) : 0;
    const l: NonNullable<typeof liveStroke.current> = { pts: [], c: color, w, k: hl ? "hl" : "pen", ...(ruler && side ? { edge: { r: ruler, side } } : {}) };
    l.pts.push(along(l, e.clientX, e.clientY));
    liveStroke.current = l;
    if (assist && !l.edge) hold.current.start(e.clientX, e.clientY, () => {
      const s = liveStroke.current === l ? straighten(l.pts) : null;
      if (s) { l.pts = s.pts; l.clean = s.kind; l.cleanAt = undefined; scheduleDraw(); }
    });
    scheduleDraw();
  };

  const move = (e: React.PointerEvent) => {
    if (e.pointerType === "touch" && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2 && pinchFrom.current) {
        const cur = pairOf();
        if (cur && !prevPair.current && pinchBegan(pinchFrom.current, cur)) prevPair.current = cur;   // a resting palm never zooms
        else if (cur && prevPair.current) {
          onCam(pinchTransform(prevPair.current, cur, camRef.current, MIN_ZOOM));
          prevPair.current = cur;
        }
        return;
      }
    }
    if (e.pointerId !== penId.current) return;
    if (dragItem.current?.id === "__pan__") {
      const d = dragItem.current;
      onCam({ ...camRef.current, x: d.origX + (e.clientX - d.startX), y: d.origY + (e.clientY - d.startY) });
      return;
    }
    if (erasing.current) {
      const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of (evs.length ? evs : [e.nativeEvent])) eraseAt(ev.clientX, ev.clientY);
      return;
    }
    if (dragItem.current) {
      const d = dragItem.current;
      const it = items.find((x) => x.id === d.id);
      if (it) {
        const dx = (e.clientX - d.startX) / camRef.current.scale;
        const dy = (e.clientY - d.startY) / camRef.current.scale;
        if (d.size) { onUpsert(resizeTo(it, d.size.w, d.size.h, dx, dy), dragKey.current); return; }
        const at = { x: d.origX + dx, y: d.origY + dy, w: it.w || 0, h: it.h || 0 };
        const c = camRef.current, view = { x: -c.x / c.scale, y: -c.y / c.scale, w: (cvRef.current?.clientWidth ?? 0) / c.scale, h: (cvRef.current?.clientHeight ?? 0) / c.scale };
        const g = assist ? alignTo(at, still.filter((o) => o.id !== it.id && onScreen(o, view)), 6 / c.scale) : { dx: 0, dy: 0, lines: [] };
        setGuides((was) => (was.length || g.lines.length ? g.lines : was));
        onUpsert({ ...it, x: Math.round(at.x + g.dx), y: Math.round(at.y + g.dy) }, dragKey.current);
      }
      return;
    }
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [], all = evs.length ? evs : [e.nativeEvent];
    if (lift.current) {
      const [wx, wy] = toWorld(e.clientX, e.clientY);
      setOff({ x: wx - lift.current.x, y: wy - lift.current.y });
      return;
    }
    if (loop.current) { for (const ev of all) loop.current.push(toWorld(ev.clientX, ev.clientY)); scheduleDraw(); return; }
    const l = liveStroke.current;
    if (!l) return;
    if (l.clean) {                                                     // straightened: a line still follows the Pencil, by its end
      if (l.clean !== "line") return;
      l.cleanAt ??= [e.clientX, e.clientY];
      if (Math.hypot(e.clientX - l.cleanAt[0], e.clientY - l.cleanAt[1]) > 10) { l.pts = [l.pts[0], toWorld(e.clientX, e.clientY)]; scheduleDraw(); }
      return;
    }
    hold.current.move(e.clientX, e.clientY);
    for (const ev of all) l.pts.push(along(l, ev.clientX, ev.clientY));
    scheduleDraw();
  };

  const grabs = (e: React.PointerEvent) => canGrab({ pointerType: e.pointerType, pencilOnly, sawPen: sawPen.current, palm: prefs.palm,
                                                    busy: penId.current !== null && penId.current !== e.pointerId });

  const up = (e: React.PointerEvent) => {
    if (e.pointerType === "pen") lastPenUp.current = performance.now();
    if (e.pointerType === "touch") {
      touches.current.delete(e.pointerId);
      if (touches.current.size < 2) { prevPair.current = null; pinchFrom.current = null; }
    }
    if (e.type === "pointercancel") logPen({ kind: "cancel", type: e.pointerType, note: e.pointerId === penId.current ? "board: stroke cut short by Safari" : "board: other pointer" });
    if (e.pointerId !== penId.current) return;
    penId.current = null;
    activeType.current = null;
    if (erasing.current) {
      const t = tapped.current;
      if (t && !gone.current.size && e.type === "pointerup" && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 8) eraseAt(e.clientX, e.clientY, true);
      erasing.current = null;
      return;
    }
    if (dragItem.current) {
      dragItem.current = null;
      setGuides([]);
      return;
    }
    if (lift.current) {
      const [wx, wy] = toWorld(e.clientX, e.clientY), dx = wx - lift.current.x, dy = wy - lift.current.y;
      lift.current = null;
      if (e.type !== "pointercancel" && Math.hypot(dx, dy) * camRef.current.scale > 2) onMovePicked?.(dx, dy);
      setOff(null);
      return;
    }
    if (loop.current) {
      const path = loop.current, far = path.some((q) => Math.hypot(q[0] - path[0][0], q[1] - path[0][1]) * camRef.current.scale > 12);
      loop.current = null;
      const tap = far ? undefined : hitItem(items, path[0][0], path[0][1], 10 / camRef.current.scale);
      onPick?.(far ? lassoItems(items, path) : tap ? [tap.id] : []);
      scheduleDraw();
      return;
    }
    hold.current.stop();
    const l = liveStroke.current;
    liveStroke.current = null;
    if (!l || !l.pts.length) return;
    const simp = l.clean ? l.pts : simplify(l.pts, Math.min(0.6, 0.6 / camRef.current.scale));
    const xs = simp.map((p) => p[0]);
    const ys = simp.map((p) => p[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const rel = simp.map((p) => [Math.round((p[0] - minX) * 10) / 10, Math.round((p[1] - minY) * 10) / 10]);
    const item: BoardItem = {
      id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      kind: "stroke",
      x: minX,
      y: minY,
      w: Math.max(8, Math.max(...xs) - minX),
      h: Math.max(8, Math.max(...ys) - minY),
      data: { pts: rel, c: l.c, w: l.w, k: l.k },
    };
    onUpsert(item);
  };

  return (
    <div
      ref={wrapRef}
      className={"bdf-stage" + (tool === "select" ? "" : " inking")}
      style={{ backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${gridStep(cam.scale)}px ${gridStep(cam.scale)}px` }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="bdf-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})` }}>
        {lines.length > 0 && (
          <svg className="bdf-leads" aria-hidden="true">
            {lines.map((l) => { const o = off && picked.has(l.id) ? off : { x: 0, y: 0 }; return <g key={l.id}><path d={`M${l.from[0] + o.x} ${l.from[1] + o.y}L${l.to[0]} ${l.to[1]}`} /><circle cx={l.to[0]} cy={l.to[1]} r={4} /></g>; })}
          </svg>
        )}
        {still.map((it) => (
          <div
            key={it.id}
            className={"bdf-item bdf-k-" + it.kind + (it.data?.clear ? " clear" : "") + (isNote(it) ? " cyph" : "") + (selectedId === it.id ? " sel" : "")}
            style={{
              left: it.x, top: it.y, width: it.w || undefined, [isNote(it) ? "minHeight" : "height"]: it.h || undefined,
              ...(off && picked.has(it.id) ? { transform: `translate(${off.x}px, ${off.y}px)` } : {}),
              ...(it.kind === "sticky" && it.data?.color && !isNote(it) ? { background: String(it.data.color) } : {}),
            }}
            onPointerDown={(e) => {
              if (tool !== "select" || isEraserEnd(e)) return;
              if (!grabs(e)) return;                                       // a palm on a note is not a drag
              e.stopPropagation();
              onSelect(it.id);
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              penId.current = e.pointerId;
              dragItem.current = { id: it.id, startX: e.clientX, startY: e.clientY, origX: it.x, origY: it.y };
              dragKey.current = "move:" + it.id + ":" + Math.round(e.timeStamp);
            }}
          >
            {(it.kind === "pdf_page" || it.kind === "image") && !!it.data?.file_id && <PdfItemImg fileId={String(it.data.file_id)} />}
            {isNote(it) && <CyphNote item={it} onFixed={onFixed ?? onDelete} onRemove={(id) => onDelete(id)} />}
            {it.kind === "sticky" && !isNote(it) && (
              <textarea
                value={String(it.data?.text ?? "")}
                placeholder="Sticky note…"
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => onUpsert({ ...it, data: { ...it.data, text: e.target.value } }, "type:" + it.id)}
              />
            )}
            {it.kind === "text" && (() => {
              const look = textLook(it.data);
              return (
                <textarea
                  className={look.doc ? "doc" : undefined}
                  style={look.doc ? { fontSize: look.fontSize, fontWeight: look.fontWeight, ...(it.data?.c ? { color: ink(String(it.data.c)) } : {}) } : undefined}
                  value={String(it.data?.text ?? "")}
                  placeholder="Type text…"
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const grow = Math.max(it.h || 0, e.target.scrollHeight);       // the box grows as he types, like Freeform
                    onUpsert({ ...it, h: grow, data: { ...it.data, text: e.target.value } }, "type:" + it.id);
                  }}
                />
              );
            })()}
            {it.kind === "shape" && <div className="bdf-shape">{String(it.data?.text ?? "")}</div>}
            {it.kind === "link" && <span className="bdf-link">{String(it.data?.title ?? it.data?.url ?? "Link")}</span>}
            {selectedId === it.id && !isNote(it) && it.kind !== "connector" && it.kind !== "link" && (
              <i
                className="bdf-size"
                aria-label="Resize"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (!grabs(e)) return;                                     // same palm rule as dragging
                  (e.currentTarget as Element).setPointerCapture(e.pointerId);
                  penId.current = e.pointerId;
                  dragItem.current = { id: it.id, startX: e.clientX, startY: e.clientY, origX: it.x, origY: it.y, size: { w: it.w || 200, h: it.h || 120 } };
                  dragKey.current = "size:" + it.id + ":" + Math.round(e.timeStamp);
                }}
              />
            )}
          </div>
        ))}
        {guides.map((g) => <i key={g.axis} className="bdf-guide" style={g.axis === "x"
          ? { left: g.at, top: g.from, width: 1.5 / cam.scale, height: g.to - g.from } : { left: g.from, top: g.at, width: g.to - g.from, height: 1.5 / cam.scale }} />)}
      </div>
      <canvas ref={cvRef} className="bdf-ink" aria-label="Freeform board canvas" />
      {heldBox && (() => {
        const x = cam.x + (heldBox.x + (off?.x ?? 0)) * cam.scale, y = cam.y + (heldBox.y + (off?.y ?? 0)) * cam.scale, w = heldBox.w * cam.scale, h = heldBox.h * cam.scale;
        const W = cvRef.current?.clientWidth ?? 1180, H = cvRef.current?.clientHeight ?? 820;
        return (
          <>
            <div className="bdf-held" style={{ left: x - 8, top: y - 8, width: w + 16, height: h + 16 }} />
            {!off && pickedBar && (
              <div className="bdf-heldbar" onPointerDown={(e) => e.stopPropagation()}
                style={{ left: Math.max(190, Math.min(W - 270, x + w / 2)), top: y > 140 ? y - 64 : Math.min(H - 70, y + h + 18) }}>{pickedBar}</div>
            )}
          </>
        );
      })()}
    </div>
  );
}
