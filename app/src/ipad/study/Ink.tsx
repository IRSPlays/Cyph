/* Ink on the iPad: the answer pad a question is written on, the notebooks, and the freeboard. Pages are cream paper with
   real ink colours; strokes are stored in the shared palette (lib/ink COLORS) so the PC shows them in its own colours. */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { COLORS, PAGE_H, PAGE_W, dequeuePage, eraseAt, flushPending, lassoed, moveStrokes, pendingPage, queuePage, ruled, shapePoints, simplify } from "../../lib/ink";
import { toPic } from "../../lib/pics";
import { studyBoards, studyNotebooks } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem, InkStroke, StudyBoard, StudyPage } from "../../lib/types";
import { errText, Icon, Sheet, useIPadPrefs, useTwice } from "../kit";
import { getPencilOnly, isEraserEnd, logPen, markPencil, sawPencil, shouldIgnoreTouch } from "../../lib/pencil";
import { canvasScale } from "../../lib/bookView";
import { Hold, straighten } from "../../lib/hold";
import { edgeAt, onEdge, rulerNow, type Ruler } from "../../lib/ruler";
import { RulerButton } from "./RulerOn";
import { PageBg } from "../../study3/PageCanvas";
import { useStylusGuard } from "./useStylusGuard";

/** The shared palette, as ink on cream paper. */
const PAPER: Record<string, string> = { "#e8e4d8": "#1d2a6b", "#5dff7a": "#1f8a3a", "#d9984a": "#b8641a", "#f08a73": "#c0392b", "#5b9fb8": "#2a6f93", "#b79df0": "#6a4bb5" };
export const ink = (c: string) => PAPER[c] ?? c;
const coalesced = (e: React.PointerEvent): PointerEvent[] => { const g = e.nativeEvent.getCoalescedEvents?.() ?? []; return g.length ? g : [e.nativeEvent]; };

export function paint(ctx: CanvasRenderingContext2D, W: number, H: number, strokes: InkStroke[], sel: Set<number>, live?: InkStroke | null, lasso?: number[][], bg?: string, over = false) {
  if (!over) ctx.clearRect(0, 0, W, H);
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const draw = (s: InkStroke, glow: boolean) => {
    const c = ink(s.c);
    ctx.globalAlpha = s.k === "hl" ? 0.32 : 1;
    ctx.strokeStyle = ctx.fillStyle = c;
    ctx.lineWidth = s.w;
    ctx.shadowColor = glow ? "#d9984a" : "transparent";
    ctx.shadowBlur = glow ? 10 : 0;
    if (s.pts.length === 1) { ctx.beginPath(); ctx.arc(s.pts[0][0], s.pts[0][1], s.w / 2, 0, 7); ctx.fill(); return; }
    ctx.beginPath();
    ctx.moveTo(s.pts[0][0], s.pts[0][1]);
    if (s.k === "line" || s.k === "rect" || s.k === "ellipse") {           // shapes keep their corners
      for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
      ctx.stroke();
      return;
    }
    for (let i = 1; i < s.pts.length - 1; i++) ctx.quadraticCurveTo(s.pts[i][0], s.pts[i][1], (s.pts[i][0] + s.pts[i + 1][0]) / 2, (s.pts[i][1] + s.pts[i + 1][1]) / 2);
    const l = s.pts[s.pts.length - 1];
    ctx.lineTo(l[0], l[1]);
    ctx.stroke();
  };
  strokes.forEach((s, i) => draw(s, sel.has(i)));
  if (live) draw(live, false);
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  if (lasso && lasso.length > 1) {
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = "#d9984a";
    ctx.lineWidth = 3;
    ctx.beginPath();
    lasso.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

type Tool = "pen" | "hl" | "erase" | "lasso" | "line" | "rect" | "ellipse";
const TOOL_ICON: [Tool, string, string][] = [["pen", "pen", "Pen"], ["hl", "hl", "Highlighter"], ["erase", "erase", "Eraser"], ["lasso", "lasso", "Lasso"], ["line", "line", "Line"], ["rect", "rect", "Box"], ["ellipse", "ellipse", "Oval"]];

const isShape = (t: Tool): t is "line" | "rect" | "ellipse" => t === "line" || t === "rect" || t === "ellipse";
const NO_SEL = new Set<number>();

/** Everything that turns pointer events into strokes on one page: tools, palm rejection, undo, lasso. */
function useInk(opts: { W: number; H: number; initial: InkStroke[]; onChange?: (s: InkStroke[]) => void; disabled?: boolean; sharp?: boolean }) {
  const { W, H, sharp = false } = opts;
  const prefs = useIPadPrefs();
  const [strokes, setStrokes] = useState<InkStroke[]>(opts.initial);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(3);
  const [ruler, setRuler] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [loop, setLoop] = useState<number[][] | null>(null);
  const [, bump] = useState(0);
  const undo = useRef<InkStroke[][]>([]);
  const redo = useRef<InkStroke[][]>([]);
  const cv = useRef<HTMLCanvasElement>(null);
  const live = useRef<InkStroke | null>(null);
  const aid = useRef<{ edge?: { r: Ruler; side: -1 | 1 }; clean?: string; at?: number[] }>({});      // the ruler's edge, or hold to straighten
  const hold = useRef(new Hold());
  useEffect(() => { const h = hold.current; return () => h.stop(); }, []);
  const lasso = useRef<number[][]>([]);
  const base = useRef<{ cv: HTMLCanvasElement; strokes: InkStroke[] | null; sel: Set<number> } | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const moveBase = useRef<InkStroke[] | null>(null);
  const sawPen = useRef(sawPencil());                 // palm rejection from the first touch once this iPad has seen a Pencil
  const penId = useRef<number | null>(null);
  const penType = useRef("");
  const lastPenUp = useRef(0);
  const rectRef = useRef<DOMRect | null>(null);
  const rafRef = useRef<number | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; l: number; t: number } | null>(null);
  const latest = useRef(strokes);
  latest.current = strokes;
  const onChange = useRef(opts.onChange);
  onChange.current = opts.onChange;

  const redraw = useCallback(() => {
    const c = cv.current, ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const k = c.width / W;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    if (!sharp || !live.current) { paint(ctx, W, H, latest.current, sel, live.current, tool === "lasso" ? lasso.current : undefined); return; }
    // writing on a big sharp page: what is already there is kept as a picture, so each frame draws only the new stroke
    const b = (base.current ??= { cv: document.createElement("canvas"), strokes: null, sel });
    if (b.strokes !== latest.current || b.sel !== sel || b.cv.width !== c.width) {
      paint(ctx, W, H, latest.current, sel);
      b.cv.width = c.width; b.cv.height = c.height;
      b.cv.getContext("2d")?.drawImage(c, 0, 0);
      b.strokes = latest.current; b.sel = sel;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(b.cv, 0, 0);
      ctx.setTransform(k, 0, 0, k, 0, 0);
    }
    paint(ctx, W, H, [], NO_SEL, live.current, undefined, undefined, true);
  }, [sel, tool, W, H, sharp]);
  const draw = useRef(redraw);
  draw.current = redraw;
  // sharp: the canvas has the screen's own pixels at whatever size the page is laid out; redrawn before that size is shown
  useEffect(() => {
    const c = cv.current;
    if (!sharp || !c) return;
    const fit = () => {
      const k = canvasScale(c.clientWidth, globalThis.devicePixelRatio || 1), w = Math.round(W * k);
      if (w === c.width) return;
      c.width = w; c.height = Math.round(H * k);
      draw.current();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => { ro.disconnect(); c.width = 0; if (base.current) base.current.cv.width = 0; base.current = null; };      // Safari keeps canvas memory until told
  }, [sharp, W, H]);
  const scheduleRedraw = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      redraw();
    });
  }, [redraw]);
  useEffect(() => { redraw(); }, [strokes, redraw]);
  useEffect(() => {
    const invalidateRect = () => { rectRef.current = null; };
    addEventListener("resize", invalidateRect);
    addEventListener("scroll", invalidateRect, true);
    return () => {
      removeEventListener("resize", invalidateRect);
      removeEventListener("scroll", invalidateRect, true);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const change = (next: InkStroke[], keepRedo = false, base: InkStroke[] | null = latest.current) => {
    if (base) undo.current.push(base);
    if (undo.current.length > 100) undo.current.shift();
    if (!keepRedo) redo.current = [];
    latest.current = next;
    setStrokes(next);
    onChange.current?.(next);
  };
  const at = (x: number, y: number) => {
    const r = rectRef.current ?? (rectRef.current = cv.current!.getBoundingClientRect());
    return [Math.round(((x - r.left) / r.width) * W * 10) / 10, Math.round(((y - r.top) / r.height) * H * 10) / 10];
  };
  /** Where the Pencil's ink goes: under it, or on the ruler's edge for a stroke begun there. */
  const along = (x: number, y: number, w: number) => {
    const g = aid.current.edge;
    if (!g) return at(x, y);
    const [ex, ey] = onEdge(g.r, g.side, x, y, (w * (rectRef.current?.width ?? W)) / W / 2);
    return at(ex, ey);
  };
  const scroller = () => cv.current?.closest(".ip-paper") as HTMLElement | null;

  const pinching = () => !!scroller()?.dataset.pinch;
  const down = (e: React.PointerEvent) => {
    if (opts.disabled) return;
    if (e.pointerType === "touch" && pinching()) { dropTouch(); return; }     // a second finger: the page zooms instead
    rectRef.current = cv.current?.getBoundingClientRect() ?? null;
    const pencilOnly = getPencilOnly();
    if (e.pointerType === "pen") { sawPen.current = true; markPencil(); }
    else if (shouldIgnoreTouch(lastPenUp.current, performance.now(), e.pointerType, pencilOnly || (sawPen.current && prefs.palm))) {
      // palm rejection / no-lift guard: a finger scrolls instead of drawing (the full-screen notebook scrolls itself, useBook)
      const sc = scroller();
      if (sc && !sc.dataset.book && penId.current == null) { pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop }; (e.target as Element).setPointerCapture(e.pointerId); }
      return;
    }
    if (penId.current != null) {
      if (e.pointerType !== "pen" || penType.current === "pen") return;
      dropTouch();                                         // a palm got there first: the Pencil takes over, the palm's mark goes
      logPen({ kind: "drop", type: "touch", note: "the Pencil took over from a palm or finger" });
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    penId.current = e.pointerId;
    penType.current = e.pointerType;
    pan.current = null;
    const p = at(e.clientX, e.clientY);
    const t: Tool = isEraserEnd(e) ? "erase" : tool;   // a pen's eraser end
    if (t === "erase") {
      drag.current = { x: p[0], y: p[1] };
      moveBase.current = latest.current;
      const next = eraseAt(latest.current, p[0], p[1], 16);
      if (next !== latest.current) { latest.current = next; setStrokes(next); }
    } else if (t === "lasso") {
      const picked = latest.current.filter((_, i) => sel.has(i)).flatMap((s) => s.pts);
      const xs = picked.map((q) => q[0]), ys = picked.map((q) => q[1]);
      const inBox = picked.length > 0 && p[0] > Math.min(...xs) - 24 && p[0] < Math.max(...xs) + 24 && p[1] > Math.min(...ys) - 24 && p[1] < Math.max(...ys) + 24;
      if (inBox) { drag.current = { x: p[0], y: p[1] }; moveBase.current = latest.current; }
      else { lasso.current = [p]; setLoop(null); if (sel.size) setSel(new Set()); }
    } else {
      const hl = t === "hl";
      const r = sharp && !isShape(t) ? rulerNow() : null, side = r ? edgeAt(r, e.clientX, e.clientY) : 0;
      aid.current = r && side ? { edge: { r, side } } : {};
      const s: InkStroke = { c: color, w: hl ? width * 6 : e.pointerType === "pen" ? width * (0.5 + (e.pressure || 0.5)) : width, pts: [p], ...(hl ? { k: "hl" } : t !== "pen" ? { k: t } : {}) };
      s.pts = [along(e.clientX, e.clientY, s.w)];
      live.current = s;
      if (sharp && !side && !isShape(t)) hold.current.start(e.clientX, e.clientY, () => {
        const c = live.current === s ? straighten(s.pts) : null;
        if (c) { s.pts = c.pts; aid.current.clean = c.kind; draw.current(); }
      });
      redraw();
    }
  };
  // two fingers are pinching: whatever the first finger started (a stroke, a pan) is dropped, never saved
  const dropTouch = () => {
    pan.current = null;
    hold.current.stop();
    if (penId.current != null && penType.current === "touch") { penId.current = null; live.current = null; lasso.current = []; drag.current = null;
      if (moveBase.current) { latest.current = moveBase.current; setStrokes(moveBase.current); }   // put back what that finger erased or moved
      moveBase.current = null; redraw();
    }
  };
  const move = (e: React.PointerEvent) => {
    if (e.pointerType === "touch" && pinching()) { dropTouch(); return; }
    if (pan.current) {
      if (e.pointerId === pan.current.id) { const sc = scroller(); if (sc) { sc.scrollTop = pan.current.t - (e.clientY - pan.current.y); sc.scrollLeft = pan.current.l - (e.clientX - pan.current.x); } }
      return;
    }
    if (e.pointerId !== penId.current) return;
    const p = at(e.clientX, e.clientY);
    const t: Tool = isEraserEnd(e) ? "erase" : tool;
    if (t === "erase" && drag.current) {
      let next = latest.current;
      for (const ev of coalesced(e)) { const q = at(ev.clientX, ev.clientY); next = eraseAt(next, q[0], q[1], 16); }
      if (next !== latest.current) { latest.current = next; setStrokes(next); }
      return;
    }
    if (t === "lasso") {
      if (drag.current && sel.size) {
        const dx = p[0] - drag.current.x, dy = p[1] - drag.current.y;
        drag.current = { x: p[0], y: p[1] };
        latest.current = moveStrokes(latest.current, [...sel], dx, dy);
        setStrokes(latest.current);
      } else if (lasso.current.length) { lasso.current.push(p); scheduleRedraw(); }
      return;
    }
    const s = live.current;
    if (!s) return;
    const a = aid.current;
    if (a.clean) {                                          // straightened: a line still follows the Pencil, by its end
      if (a.clean !== "line") return;
      a.at ??= [e.clientX, e.clientY];
      if (Math.hypot(e.clientX - a.at[0], e.clientY - a.at[1]) <= 10) return;
      s.pts = [s.pts[0], p];
    } else if (isShape(t)) s.pts = shapePoints(t, s.pts[0], p);
    else {
      hold.current.move(e.clientX, e.clientY);
      for (const ev of coalesced(e)) s.pts.push(along(ev.clientX, ev.clientY, s.w));
    }
    scheduleRedraw();
  };
  const up = (e: React.PointerEvent) => {
    if (e.pointerType === "pen") lastPenUp.current = performance.now();
    if (e.type === "pointercancel") logPen({ kind: "cancel", type: e.pointerType, note: e.pointerId === penId.current ? "notebook: stroke cut short by Safari (kept what was drawn)" : "notebook: other pointer" });
    if (pan.current) { if (e.pointerId === pan.current.id) pan.current = null; return; }
    if (e.pointerId !== penId.current) return;
    penId.current = null;
    hold.current.stop();
    if (drag.current && moveBase.current && (tool === "erase" || tool === "lasso" || e.pointerType === "pen")) {
      const base = moveBase.current;
      drag.current = null;
      moveBase.current = null;
      if (latest.current !== base) change(latest.current, false, base);           // one gesture, one undo step
      return;
    }
    if (tool === "lasso") {
      if (lasso.current.length > 2) {
        const pts = lasso.current.map((q) => [...q]);
        setSel(new Set(lassoed(latest.current, pts)));
        setLoop(pts);
      }
      lasso.current = [];
      redraw();
      return;
    }
    const s = live.current;
    live.current = null;
    if (!s) return;
    const done = aid.current.clean ? s : tool === "pen" || tool === "hl" ? { ...s, pts: simplify(ruler ? ruled(s.pts) : s.pts) } : s;
    change([...latest.current, done]);
  };
  const doUndo = () => { const prev = undo.current.pop(); if (!prev) return; redo.current.push(latest.current); change(prev, true, null); bump((n) => n + 1); };
  const doRedo = () => { const next = redo.current.pop(); if (next) { change(next, true, latest.current); bump((n) => n + 1); } };
  const delSel = () => { if (!sel.size) return; change(latest.current.filter((_, i) => !sel.has(i))); setSel(new Set()); setLoop(null); };
  const clear = () => { if (latest.current.length) change([]); setLoop(null); };
  const pick = (t: Tool) => { setTool(t); setSel(new Set()); setLoop(null); lasso.current = []; redraw(); };
  const clearLoop = () => setLoop(null);
  return { strokes, cv, tool, pick, color, setColor, width, setWidth, ruler, setRuler, sel, loop, clearLoop, delSel, doUndo, doRedo, clear, canUndo: undo.current.length > 0, canRedo: redo.current.length > 0, handlers: { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onContextMenu: (e: React.MouseEvent) => e.preventDefault() } };
}

export type Ink = ReturnType<typeof useInk>;
/** The pens, the colours and undo for one page. `pill` is the full-screen notebook's vertical white palette
 *  (docs/mockups/study3/devices.html): pen nibs, then navy/red/orange/blue, then the eraser and the lasso; its look is in
 *  notebook.css. The bar is the dark strip under every other page. */
export function Tools({ k, full = true, extra, layout = "bar", ruler }: { k: Ink; full?: boolean; extra?: React.ReactNode; layout?: "bar" | "pill"; ruler?: { on: boolean; toggle: () => void } }) {
  if (layout === "pill") return <Pill k={k} ruler={ruler} />;
  const tools = full ? TOOL_ICON : TOOL_ICON.filter(([t]) => t === "pen" || t === "hl" || t === "erase");
  return (
    <div className="ip-tools" role="toolbar" aria-label="pen tools">
      {tools.map(([t, ic, name]) => <button key={t} className={k.tool === t ? "on" : ""} aria-label={name} title={name} onClick={() => k.pick(t)}><Icon k={ic} size={18} /></button>)}
      <i />
      {(full ? COLORS : COLORS.slice(0, 4)).map((c) => <button key={c} className={k.color === c ? "on" : ""} aria-label={"colour " + c} onClick={() => k.setColor(c)}><span className="ip-dot" style={{ "--c": ink(c) } as React.CSSProperties} /></button>)}
      {full && <><i /><input className="ip-wd" type="range" min={1} max={10} value={k.width} onChange={(e) => k.setWidth(Number(e.target.value))} aria-label="pen width" />
        <button className={k.ruler ? "on" : ""} title="Ruler: pen strokes snap straight" aria-label="ruler" onClick={() => k.setRuler(!k.ruler)}>📏</button></>}
      <i />
      <button aria-label="undo" disabled={!k.canUndo} onClick={k.doUndo}><Icon k="undo" size={18} /></button>
      <button aria-label="redo" disabled={!k.canRedo} onClick={k.doRedo}><Icon k="redo" size={18} /></button>
      {k.sel.size > 0 && <button className="on" style={{ background: "var(--co)" }} onClick={k.delSel}>Delete {k.sel.size}</button>}
      {extra}
    </div>
  );
}

// the pill's nibs (tool, pen width, name) and its four colours (navy, red, orange, blue as ink on paper)
const NIBS: [Tool, number, string][] = [["pen", 3, "Pen"], ["pen", 6, "Marker"], ["hl", 3, "Highlighter"]];
const PILL = [COLORS[0], COLORS[3], COLORS[2], COLORS[4]];
function Pill({ k, ruler }: { k: Ink; ruler?: { on: boolean; toggle: () => void } }) {
  return (
    <div className="nb-pal" role="toolbar" aria-label="pens" aria-orientation="vertical">
      {NIBS.map(([t, w, name]) => {
        const on = k.tool === t && (t !== "pen" || k.width === w);
        return <button key={name} className={"nb-nib" + (t === "hl" ? " hl" : "") + (on ? " on" : "")} aria-label={name} aria-pressed={on} title={name}
          style={{ "--c": ink(k.color) } as React.CSSProperties} onClick={() => { k.pick(t); k.setWidth(w); }} />;
      })}
      {PILL.map((c) => <button key={c} className={"nb-col" + (k.color === c ? " on" : "")} aria-label={"colour " + ink(c)} aria-pressed={k.color === c} style={{ "--c": ink(c) } as React.CSSProperties} onClick={() => k.setColor(c)} />)}
      <button className={"nb-tl" + (k.tool === "erase" ? " on" : "")} aria-label="Eraser" title="Eraser" aria-pressed={k.tool === "erase"} onClick={() => k.pick("erase")}><Icon k="erase" size={18} /></button>
      <button className={"nb-tl" + (k.tool === "lasso" ? " on" : "")} aria-label="Lasso" title="Lasso" aria-pressed={k.tool === "lasso"} onClick={() => k.pick("lasso")}><Icon k="lasso" size={18} /></button>
      {ruler && <RulerButton {...ruler} />}
      <button className="nb-tl" aria-label="undo" disabled={!k.canUndo} onClick={k.doUndo}><Icon k="undo" size={17} /></button>
      <button className="nb-tl" aria-label="redo" disabled={!k.canRedo} onClick={k.doRedo}><Icon k="redo" size={17} /></button>
      {k.sel.size > 0 && <button className="nb-del" onClick={k.delSel}>Delete {k.sel.size}</button>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- the answer pad */
export type PadHandle = { jpeg: () => string | null; empty: () => boolean };
const PW = 1000, PH = 1300;
/** Write the answer with the Pencil; the picture goes to Cyph with the answer. Nothing is stored. */
export const InkPad = forwardRef<PadHandle, { disabled?: boolean; onInk?: (has: boolean) => void; banner?: React.ReactNode; bg?: "lined" | "grid" }>(function InkPad({ disabled, onInk, banner, bg = "lined" }, ref) {
  const k = useInk({ W: PW, H: PH, initial: [], disabled, onChange: (s) => onInk?.(s.length > 0) });
  const paper = useRef<HTMLDivElement>(null);
  useStylusGuard(paper);
  useImperativeHandle(ref, () => ({
    empty: () => k.strokes.length === 0,
    jpeg: () => {
      if (!k.strokes.length) return null;
      const c = document.createElement("canvas");
      c.width = PW; c.height = PH;
      paint(c.getContext("2d")!, PW, PH, k.strokes, new Set(), null, undefined, "#f4f1e4");
      return c.toDataURL("image/jpeg", 0.85).split(",")[1];
    },
  }), [k.strokes]);
  return (
    <div className="ip-paperwrap">
      {banner && <div className="ip-qbanner">{banner}</div>}
      <div className="ip-paper" ref={paper}>
        <div className={"ip-sheetpg " + bg}><canvas ref={k.cv} width={PW} height={PH} style={{ aspectRatio: `${PW}/${PH}` }} {...k.handlers} aria-label="answer pad" /></div>
      </div>
      {!disabled && <Tools k={k} full={false} extra={<button aria-label="clear" onClick={k.clear}><Icon k="trash" size={17} /></button>} />}
    </div>
  );
});

/* ------------------------------------------------------------------------------------------- notebooks */
/** `paper` draws the sheet's own paper under the ink, and turns on ink at the screen's full sharpness (the full-screen notebook). */
export function usePage({ page, onSaved, onDelete, n, paper }: { page: StudyPage; onSaved: () => void; onDelete?: () => void; n: number; paper?: (bg: string) => React.ReactNode }) {
  const waiting = useMemo(() => pendingPage(page.id), [page.id]);
  const [bg, setBg] = useState(waiting?.background ?? page.background);
  const [saved, setSaved] = useState<"saved" | "saving" | "waiting">(waiting ? "waiting" : "saved");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ strokes: waiting?.strokes ?? page.strokes, bg });
  const [strokes, setStrokes] = useState(latest.current.strokes);
  const send = useCallback(async () => {
    const { strokes, bg: b } = latest.current;
    setSaved("saving");
    try { await api.studySavePage(page.id, strokes, b); dequeuePage(page.id); setSaved("saved"); onSaved(); }
    catch { queuePage(page.id, strokes, b); setSaved("waiting"); }
  }, [page.id, onSaved]);
  const k = useInk({
    W: PAGE_W, H: PAGE_H, initial: latest.current.strokes, sharp: !!paper,
    onChange: (s) => { latest.current = { ...latest.current, strokes: s }; setStrokes(s); queuePage(page.id, s, latest.current.bg); setSaved("saving"); clearTimeout(timer.current); timer.current = setTimeout(() => void send(), 700); },
  });
  useEffect(() => {
    if (pendingPage(page.id)) void send();
    const online = () => void flushPending((id, s, b) => api.studySavePage(id, s, b), () => toast("One page could not be saved and was dropped.")).then((x) => x && setSaved("saved"));
    addEventListener("online", online);
    const tick = setInterval(online, 20000);
    return () => { removeEventListener("online", online); clearInterval(tick); clearTimeout(timer.current); if (pendingPage(page.id)) void send(); };
  }, [page.id, send]);
  const setBackground = (b: string) => { setBg(b); latest.current = { ...latest.current, bg: b }; queuePage(page.id, latest.current.strokes, b); void send(); };
  /** Send what is waiting now (Done on a blurt reads the page straight after). True once the server has the page. */
  const flush = useCallback(async () => { clearTimeout(timer.current); if (pendingPage(page.id)) await send(); return !pendingPage(page.id); }, [page.id, send]);
  return { k, bg, setBackground, saved, flush, strokes, node: (
    <div className={"ip-sheetpg " + (page.image_id ? "blank has-img" : bg)}>
      {page.image_id && <PageBg imageId={page.image_id} className="s3-pagebg" />}
      {paper?.(page.image_id ? "blank" : bg)}
      <canvas ref={k.cv} width={PAGE_W} height={PAGE_H} style={{ aspectRatio: `${PAGE_W}/${PAGE_H}` }} {...k.handlers} aria-label={`page ${n}`} />
      <span className="ip-pgn">{n}</span>
      {onDelete && <button className="ip-pgx" onClick={onDelete}>delete page</button>}
    </div>
  ) };
}
function PageView(p: Parameters<typeof usePage>[0] & { extra?: React.ReactNode }) {
  const pg = usePage(p);
  return (
    <>
      <span className="ip-save">{pg.saved === "saved" ? "● saved" : pg.saved === "saving" ? "● saving…" : "● on this iPad, sends when back online"}</span>
      <div className="ip-bgpick" role="group" aria-label="paper">{["blank", "lined", "grid", "dots"].map((b) => <button key={b} className={pg.bg === b ? "on" : ""} onClick={() => pg.setBackground(b)}>{b}</button>)}</div>
      <div className="ip-paper">{pg.node}{p.extra}</div>
      <Tools k={pg.k} />
    </>
  );
}

function download(mime: string, data: string, name: string) {
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function NameSheet({ title, onClose, onDone }: { title: string; onClose: () => void; onDone: (name: string) => void }) {
  const [v, setV] = useState("");
  return (
    <Sheet onClose={onClose} center>
      <h3>{title}</h3>
      <input className="ip-in" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && v.trim() && onDone(v.trim())} placeholder="Name" style={{ margin: "12px 0" }} />
      <div className="ip-row2" style={{ justifyContent: "flex-end" }}><button className="ip-chip" onClick={onClose}>Cancel</button><button className="ip-chip go" disabled={!v.trim()} onClick={() => onDone(v.trim())}>Make it</button></div>
    </Sheet>
  );
}

export function Notebooks({ subject }: { subject?: string }) {
  const list = useResource(studyNotebooks());
  const [cur, setCur] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [page, setPage] = useState<StudyPage | null>(null);
  const [naming, setNaming] = useState(false);
  const [armed, twice] = useTwice();
  const nbs = (list.data ?? []).filter((n) => !subject || n.subject_id === subject || !n.subject_id);
  const nb = nbs.find((n) => n.id === cur) ?? nbs[0];
  const idx = nb ? Math.max(0, nb.pages.findIndex((p) => p.id === pageId)) : 0;
  const pid = nb?.pages[idx]?.id;
  useEffect(() => { setPage(null); if (pid) void api.studyPage(pid).then(setPage).catch((e) => toast(errText(e))); }, [pid]);
  const saved = useCallback(() => undefined, []);
  const make = async (title: string) => { setNaming(false); try { const n = await api.studyAddNotebook(title, subject); setCur(n.id); setPageId(null); void list.refresh(); } catch (e) { toast(errText(e)); } };
  const addPage = async () => { if (!nb) return; try { const p = await api.studyAddPage(nb.id, page?.background ?? "lined"); setPageId(p.id); void list.refresh(); } catch (e) { toast(errText(e)); } };
  const delNb = async () => { if (!nb) return; try { await api.studyDeleteNotebook(nb.id); setCur(null); void list.refresh(); toast("Notebook deleted."); } catch (e) { toast(errText(e)); } };
  const delPage = async () => { if (!pid) return; try { await api.studyDeletePage(pid); setPageId(nb?.pages[idx - 1]?.id ?? null); void list.refresh(); } catch (e) { toast(errText(e)); } };
  const pdf = async () => { if (!nb) return; try { const f = await api.studyPdf(nb.id); download(f.mime, f.data, `${nb.title}.pdf`); } catch (e) { toast(errText(e)); } };
  return (
    <div className="ip-nbwrap">
      <div className="ip-row2 ip-nbbar">
        {nbs.map((n) => <button key={n.id} className={"ip-chip sm" + (n.id === nb?.id ? " on" : "")} onClick={() => { setCur(n.id); setPageId(null); }}>{n.title}</button>)}
        <button className="ip-chip sm" onClick={() => setNaming(true)}><Icon k="plus" size={13} /> Notebook</button>
        <span className="ip-sp" />
        {nb && <>
          <button className="ip-chip sm" disabled={idx === 0} onClick={() => setPageId(nb.pages[idx - 1]?.id ?? null)}>‹</button>
          <span className="ip-small">page {idx + 1} of {nb.pages.length || 1}</span>
          <button className="ip-chip sm" disabled={idx >= nb.pages.length - 1} onClick={() => setPageId(nb.pages[idx + 1]?.id ?? null)}>›</button>
          <button className="ip-chip sm" onClick={() => void addPage()}>+ Page</button>
          <button className="ip-chip sm" onClick={() => void pdf()}><Icon k="pdf" size={13} /> PDF</button>
          <button className={"ip-chip sm co"} onClick={() => twice("nb", () => void delNb())}>{armed === "nb" ? "Delete all pages?" : "Delete"}</button>
        </>}
      </div>
      {!nb && list.ready && <div className="ip-card" style={{ textAlign: "center" }}><p className="ip-say">No notebooks yet.</p><p className="ip-small" style={{ margin: "8px 0 14px" }}>Make one, then write with the Apple Pencil. Pages save themselves, even offline.</p><button className="ip-chip go" onClick={() => setNaming(true)}>Make a notebook</button></div>}
      {nb && (
        <div className="ip-paperwrap">
          {page ? <PageView key={page.id} page={page} n={idx + 1} onSaved={saved} onDelete={nb.pages.length > 1 ? () => twice("pg", () => void delPage()) : undefined} />
            : <div className="ip-paper"><div className="ip-sheetpg lined" style={{ aspectRatio: `${PAGE_W}/${PAGE_H}`, display: "grid", placeItems: "center" }}>{pid ? <span className="ip-spin" /> : <button className="ip-chip go" onClick={() => void addPage()}>Add the first page</button>}</div></div>}
          {armed === "pg" && <div className="ip-toastin">Tap “delete page” again to delete it.</div>}
        </div>
      )}
      {naming && <NameSheet title="New notebook" onClose={() => setNaming(false)} onDone={(t) => void make(t)} />}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- the board */
type Mode = "select" | "draw" | "erase" | "connect";
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const SIZE: Record<string, [number, number]> = { sticky: [190, 140], text: [240, 56], shape: [190, 110], link: [210, 56], image: [280, 200] };
const STICKY = ["#f3ecb2", "#c9f2c4", "#f6c9bd", "#c8e1ee"];
const near = (pts: number[][], x: number, y: number, r: number) => pts.some((p, i) => {
  const q = pts[i + 1] ?? p, dx = q[0] - p[0], dy = q[1] - p[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y) <= r;
});

export function Board({ subject }: { subject?: string }) {
  const prefs = useIPadPrefs();
  const list = useResource(studyBoards());
  const [cur, setCur] = useState<string | null>(null);
  const boards = (list.data ?? []).filter((b) => !subject || b.subject_id === subject);
  const id = cur && boards.some((b) => b.id === cur) ? cur : boards[0]?.id;
  const [board, setBoard] = useState<StudyBoard | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("select");
  const [color, setColor] = useState(COLORS[1]);
  const [from, setFrom] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [liveD, setLiveD] = useState<number[][] | null>(null);
  const [naming, setNaming] = useState<"board" | "link" | null>(null);
  const [armed, twice] = useTwice();
  const sheet = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const live = useRef<number[][] | null>(null);
  const drag = useRef<{ id: string; ox: number; oy: number; ow: number; oh: number; how: "move" | "size"; sx: number; sy: number } | null>(null);
  const unsaved = useRef(new Map<string, { bid: string; it: BoardItem }>());
  const [waiting, setWaiting] = useState(0);
  const undos = useRef<({ add: BoardItem } | { erased: BoardItem[] })[]>([]);
  const [undoN, setUndoN] = useState(0);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(() => { if (id) api.studyBoard(id).then(setBoard).catch(() => setBoard(null)); else setBoard(null); }, [id]);
  useEffect(() => { load(); undos.current = []; setUndoN(0); setSel(null); }, [load]);
  useEffect(() => { if (id && !drag.current && !live.current && !unsaved.current.size) load(); }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = board?.items ?? [];
  const put = async (it: Partial<BoardItem> & { kind: BoardItem["kind"] }) => {
    if (!id) return;
    try {
      const s = await api.studyPutItem(id, it);
      setBoard((b) => b && { ...b, items: b.items.some((x) => x.id === s.id) ? b.items.map((x) => (x.id === s.id ? s : x)) : [...b.items, s] });
      return s;
    } catch (e) { toast(errText(e)); }
  };
  const send = async (bid: string, it: BoardItem) => {
    try { await api.studyPutItem(bid, it); unsaved.current.delete(it.id); }
    catch (e) {
      const st = (e as { status?: number })?.status;
      if (st && st >= 400 && st < 500 && st !== 408 && st !== 429) { unsaved.current.delete(it.id); toast(errText(e)); }
      else unsaved.current.set(it.id, { bid, it });
    }
    setWaiting(unsaved.current.size);
  };
  useEffect(() => {
    const retry = () => { for (const { bid, it } of [...unsaved.current.values()]) void send(bid, it); };
    const t = setInterval(() => unsaved.current.size && retry(), 5000);
    addEventListener("online", retry);
    return () => { clearInterval(t); removeEventListener("online", retry); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pushUndo = (u: { add: BoardItem } | { erased: BoardItem[] }) => { undos.current.push(u); if (undos.current.length > 60) undos.current.shift(); setUndoN(undos.current.length); };
  const addStroke = (it: BoardItem, record = true) => { if (!id) return; setBoard((b) => b && { ...b, items: [...b.items, it] }); void send(id, it); if (record) pushUndo({ add: it }); };
  const undo = () => {
    const u = undos.current.pop();
    setUndoN(undos.current.length);
    if (!u || !id) return;
    if ("add" in u) { unsaved.current.delete(u.add.id); setWaiting(unsaved.current.size); setBoard((b) => b && { ...b, items: b.items.filter((i) => i.id !== u.add.id) }); void api.studyDeleteItem(id, u.add.id).catch(() => undefined); }
    else for (const it of u.erased) addStroke(it, false);
  };
  const add = (kind: BoardItem["kind"], data: Record<string, unknown> = {}) => {
    const [w, h] = SIZE[kind] ?? [160, 100];
    const sc = wrap.current;
    void put({ kind, x: Math.round((sc?.scrollLeft ?? 0) / zoom + 90 + Math.random() * 80), y: Math.round((sc?.scrollTop ?? 0) / zoom + 90 + Math.random() * 60), w, h, data }).then((s) => { if (s) { setSel(s.id); setMode("select"); } });
  };
  const remove = async () => {
    if (!id || !sel) return;
    const gone = items.filter((i) => i.id === sel || (i.kind === "connector" && (i.data.from === sel || i.data.to === sel)));
    try { for (const g of gone) await api.studyDeleteItem(id, g.id); setBoard((b) => b && { ...b, items: b.items.filter((i) => !gone.includes(i)) }); setSel(null); } catch (e) { toast(errText(e)); }
  };
  const make = async (title: string) => { setNaming(null); try { const b = await api.studyAddBoard(title, subject); setCur(b.id); void list.refresh(); } catch (e) { toast(errText(e)); } };
  const delBoard = async () => { if (!id) return; try { await api.studyDeleteBoard(id); setCur(null); void list.refresh(); toast("Board deleted."); } catch (e) { toast(errText(e)); } };
  const pic = async (f: File | undefined) => {
    if (!f) return;
    try {
      for (const [side, q] of [[1100, 0.75], [800, 0.65], [600, 0.55]] as const) {
        const p = await toPic(f, side, q);
        if (p.url.length < 330_000) return add("image", { src: p.url, name: f.name });
      }
      toast("That picture is too detailed for a board. Crop it first.");
    } catch (e) { toast(errText(e)); }
  };

  const pos = (x: number, y: number) => { const r = sheet.current!.getBoundingClientRect(); return [Math.round(((x - r.left) / zoom) * 10) / 10, Math.round(((y - r.top) / zoom) * 10) / 10]; };
  const zoomTo = (z: number) => setZoom(Math.round(Math.max(0.4, Math.min(2, z)) * 100) / 100);
  const startItem = (e: React.PointerEvent, it: BoardItem, how: "move" | "size") => {
    e.stopPropagation();
    if (mode === "connect") {
      if (!from) return void setFrom(it.id);
      if (from !== it.id) void put({ kind: "connector", x: 0, y: 0, w: 0, h: 0, data: { from, to: it.id, color } });
      return void setFrom(null);
    }
    setSel(it.id);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const [px, py] = pos(e.clientX, e.clientY);
    drag.current = { id: it.id, ox: it.x, oy: it.y, ow: it.w, oh: it.h, how, sx: px, sy: py };
  };
  const moveItem = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [px, py] = pos(e.clientX, e.clientY);
    setBoard((b) => b && { ...b, items: b.items.map((i) => i.id !== d.id ? i : d.how === "move" ? { ...i, x: Math.max(0, d.ox + px - d.sx), y: Math.max(0, d.oy + py - d.sy) } : { ...i, w: Math.max(60, d.ow + px - d.sx), h: Math.max(30, d.oh + py - d.sy) }) });
  };
  const endItem = () => {
    const d = drag.current;
    drag.current = null;
    const it = d && board?.items.find((i) => i.id === d.id);
    if (it && (it.x !== d.ox || it.y !== d.oy || it.w !== d.ow || it.h !== d.oh)) void put(it);
  };
  // drawing, erasing, panning and pinching on the sheet
  const sawPen = useRef(false);
  const penId = useRef<number | null>(null);
  const erasing = useRef(false);
  const erasedNow = useRef<BoardItem[]>([]);
  const pan = useRef<{ id: number; x: number; y: number; l: number; t: number } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number; mx: number; my: number; l: number; t: number } | null>(null);
  const erase = (e: React.PointerEvent) => {
    if (!id) return;
    const hit = new Set<string>();
    for (const ev of coalesced(e)) {
      const [x, y] = pos(ev.clientX, ev.clientY);
      for (const it of items) if (it.kind === "stroke" && near(it.data.pts as number[][], x, y, 14 + Number(it.data.width ?? 3) / 2)) hit.add(it.id);
    }
    if (!hit.size) return;
    erasedNow.current.push(...items.filter((i) => hit.has(i.id)));
    setBoard((b) => b && { ...b, items: b.items.filter((i) => !hit.has(i.id)) });
    for (const h of hit) { unsaved.current.delete(h); void api.studyDeleteItem(id, h).catch(() => undefined); }
    setWaiting(unsaved.current.size);
  };
  const down = (e: React.PointerEvent) => {
    const pen = e.pointerType === "pen", finger = e.pointerType === "touch";
    if (pen) sawPen.current = true;
    if (finger) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2 && penId.current == null) {
        const [a, b] = [...touches.current.values()], sc = wrap.current!, r = sc.getBoundingClientRect();
        pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: zoom, mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, l: sc.scrollLeft, t: sc.scrollTop };
        pan.current = null;
        live.current = null; setLiveD(null);
        return;
      }
    }
    const inks = mode === "draw" || mode === "erase" || (pen && mode === "select");
    if (finger && ((sawPen.current && prefs.palm) || !inks)) {
      if (penId.current != null) return;
      const sc = wrap.current;
      if (sc) pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      setSel(null);
      return;
    }
    if (!inks || penId.current != null) return setSel(null);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    penId.current = e.pointerId;
    pan.current = null;
    setSel(null);
    erasing.current = mode === "erase" || (pen && e.buttons === 32);
    erasedNow.current = [];
    if (erasing.current) return erase(e);
    live.current = [pos(e.clientX, e.clientY)];
    setLiveD([...live.current]);
  };
  const move = (e: React.PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pc = pinch.current;
    if (pc) {
      const [a, b] = [...touches.current.values()], sc = wrap.current;
      if (!a || !b || !sc) return;
      const z = Math.round(Math.max(0.4, Math.min(2, (pc.z * Math.hypot(a.x - b.x, a.y - b.y)) / pc.d)) * 100) / 100;
      const r = sc.getBoundingClientRect(), mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
      const sx = (pc.l + pc.mx) / pc.z, sy = (pc.t + pc.my) / pc.z;
      setZoom(z);
      requestAnimationFrame(() => { sc.scrollLeft = sx * z - mx; sc.scrollTop = sy * z - my; });
      return;
    }
    if (pan.current && e.pointerId === pan.current.id) { const sc = wrap.current; if (sc) { sc.scrollLeft = pan.current.l - (e.clientX - pan.current.x); sc.scrollTop = pan.current.t - (e.clientY - pan.current.y); } return; }
    if (e.pointerId !== penId.current) return moveItem(e);
    if (erasing.current) return erase(e);
    if (!live.current) return;
    for (const ev of coalesced(e)) live.current.push(pos(ev.clientX, ev.clientY));
    setLiveD([...live.current]);
  };
  const up = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current) { if (touches.current.size < 2) pinch.current = null; return; }
    if (pan.current && e.pointerId === pan.current.id) { pan.current = null; return; }
    if (e.pointerId !== penId.current) return endItem();
    penId.current = null;
    if (erasing.current) { erasing.current = false; if (erasedNow.current.length) pushUndo({ erased: erasedNow.current }); erasedNow.current = []; return; }
    const pts = live.current;
    live.current = null;
    setLiveD(null);
    if (!pts || pts.length < 2) return;
    const s = simplify(pts, 0.8), xs = s.map((p) => p[0]), ys = s.map((p) => p[1]);
    addStroke({ id: newId(), kind: "stroke", x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), data: { pts: s, color, width: 3 } });
  };
  const edit = (it: BoardItem, text: string) => { if (text !== String(it.data.text ?? "")) void put({ ...it, data: { ...it.data, text } }); };
  const center = (i: BoardItem) => [i.x + i.w / 2, i.y + i.h / 2];
  const W = Math.max(2400, ...items.map((i) => i.x + i.w + 400)), H = Math.max(1600, ...items.map((i) => i.y + i.h + 400));
  const selIt = items.find((i) => i.id === sel);

  return (
    <div className="ip-nbwrap">
      <div className="ip-row2 ip-nbbar">
        {boards.map((b) => <button key={b.id} className={"ip-chip sm" + (b.id === id ? " on" : "")} onClick={() => setCur(b.id)}>{b.title}</button>)}
        <button className="ip-chip sm" onClick={() => setNaming("board")}><Icon k="plus" size={13} /> Board</button>
        <span className="ip-sp" />
        {waiting > 0 && <span className="ip-small" style={{ color: "var(--am)" }}>{waiting} stroke{waiting === 1 ? "" : "s"} waiting to save</span>}
        {from && <span className="ip-small" style={{ color: "var(--ne)" }}>now tap the second item</span>}
        {id && <>
          <button className="ip-chip sm" onClick={() => zoomTo(zoom - 0.2)}>−</button>
          <button className="ip-chip sm" onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
          <button className="ip-chip sm" onClick={() => zoomTo(zoom + 0.2)}>+</button>
          <button className="ip-chip sm co" onClick={() => twice("bd", () => void delBoard())}>{armed === "bd" ? "Delete board?" : "Delete"}</button>
        </>}
      </div>
      {!id && list.ready && <div className="ip-card" style={{ textAlign: "center" }}><p className="ip-say">No boards yet.</p><p className="ip-small" style={{ margin: "8px 0 14px" }}>A big blank sheet for mind maps, worked problems and links between ideas. Pinch to zoom, Pencil to write.</p><button className="ip-chip go" onClick={() => setNaming("board")}>Make a board</button></div>}
      {board && (
        <div className="ip-board" ref={wrap} onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); zoomTo(zoom - e.deltaY / 500); } }}>
          <div style={{ width: W * zoom, height: H * zoom, position: "relative" }}>
            <div ref={sheet} style={{ transform: `scale(${zoom})`, transformOrigin: "0 0", width: W, height: H, position: "absolute", touchAction: "none" }}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              <svg width={W} height={H} style={{ pointerEvents: "none" }}>
                {items.filter((i) => i.kind === "connector").map((c) => {
                  const a = items.find((i) => i.id === c.data.from), b = items.find((i) => i.id === c.data.to);
                  if (!a || !b) return null;
                  const [x1, y1] = center(a), [x2, y2] = center(b);
                  return <line key={c.id} x1={x1} y1={y1} x2={x2} y2={y2} stroke={String(c.data.color ?? "#5dff7a")} strokeWidth={2.5} strokeLinecap="round" strokeDasharray="1 7" />;
                })}
                {items.filter((i) => i.kind === "stroke").map((s) => <polyline key={s.id} points={(s.data.pts as number[][]).map((p) => p.join(",")).join(" ")} fill="none" stroke={String(s.data.color ?? "#5dff7a")} strokeWidth={Number(s.data.width ?? 3)} strokeLinecap="round" strokeLinejoin="round" opacity={Number(s.data.alpha ?? 1)} />)}
                {liveD && <polyline points={liveD.map((p) => p.join(",")).join(" ")} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />}
              </svg>
              {items.filter((i) => !["connector", "stroke"].includes(i.kind)).map((it) => (
                <div key={it.id} className={`ip-bi ${it.kind}${it.id === sel || it.id === from ? " sel" : ""}`}
                  style={{ left: it.x, top: it.y, width: it.w, height: it.kind === "text" ? "auto" : it.h, borderRadius: it.data.round ? "50%" : undefined, "--c": String(it.data.color ?? "#5dff7a"), ...(it.kind === "sticky" ? { background: STICKY.includes(String(it.data.color)) ? String(it.data.color) : STICKY[0] } : {}), ...(it.kind === "link" ? { border: "1px solid var(--ln2)", background: "var(--pn2)", color: "var(--ne)" } : {}) } as React.CSSProperties}
                  onPointerDown={(e) => (mode === "draw" || mode === "erase" || (e.pointerType === "pen" && mode === "select") ? undefined : startItem(e, it, "move"))}>
                  {it.kind === "image" || it.kind === "pdf_page"
                    ? <img src={String(it.data.src)} alt={String(it.data.name ?? "picture")} />
                    : <div contentEditable={mode === "select"} suppressContentEditableWarning spellCheck={false} onPointerDown={(e) => it.id === sel && e.stopPropagation()} onBlur={(e) => edit(it, e.currentTarget.textContent ?? "")}>{it.kind === "link" ? "↗ " : ""}{String(it.data.text ?? "")}</div>}
                  {it.id === sel && <span className="ip-rz" onPointerDown={(e) => startItem(e, it, "size")} />}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {board && (
        <div className="ip-tools" role="toolbar" aria-label="board tools">
          <button aria-label="undo" disabled={!undoN} onClick={undo}><Icon k="undo" size={18} /></button>
          <i />
          {([["select", "hand", "Select and move"], ["draw", "pen", "Draw"], ["erase", "erase", "Erase strokes"], ["connect", "line", "Connect two items"]] as [Mode, string, string][]).map(([m, ic, n]) => (
            <button key={m} className={mode === m ? "on" : ""} title={n} aria-label={n} onClick={() => { setMode(m); setFrom(null); }}><Icon k={ic} size={18} /></button>
          ))}
          <i />
          <button title="Sticky note" aria-label="sticky" onClick={() => add("sticky", { text: "", color: STICKY[Math.floor(Math.random() * STICKY.length)] })}><Icon k="sticky" size={18} /></button>
          <button title="Text" aria-label="text" onClick={() => add("text", { text: "Text" })}><Icon k="text" size={18} /></button>
          <button title="Box" aria-label="box" onClick={() => add("shape", { text: "", round: false, color })}><Icon k="rect" size={18} /></button>
          <button title="Oval" aria-label="oval" onClick={() => add("shape", { text: "", round: true, color })}><Icon k="ellipse" size={18} /></button>
          <button title="Link to a note" aria-label="link" onClick={() => setNaming("link")}>↗</button>
          <button title="Picture" aria-label="picture" onClick={() => file.current?.click()}><Icon k="image" size={18} /></button>
          <i />
          {COLORS.slice(1).map((c) => <button key={c} className={color === c ? "on" : ""} aria-label={"colour " + c} onClick={() => { setColor(c); if (selIt && (selIt.kind === "shape")) void put({ ...selIt, data: { ...selIt.data, color: c } }); }}><span className="ip-dot" style={{ "--c": c } as React.CSSProperties} /></button>)}
          {sel && <><i /><button className="on" style={{ background: "var(--co)" }} onClick={() => void remove()}>Delete</button></>}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pic(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      )}
      {naming === "board" && <NameSheet title="New board" onClose={() => setNaming(null)} onDone={(t) => void make(t)} />}
      {naming === "link" && <NameSheet title="Link to which note or card?" onClose={() => setNaming(null)} onDone={(t) => { setNaming(null); add("link", { text: t }); }} />}
    </div>
  );
}
