import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { COLORS } from "../lib/ink";
import { studyBoards } from "../lib/resources";
import { useResource } from "../lib/store";
import { toPic } from "../lib/pics";
import { toast } from "../lib/toast";
import type { BoardItem, StudyBoard } from "../lib/types";

const errText = (e: unknown) => (e as { detail?: string })?.detail ?? "That did not work";
type Mode = "select" | "draw" | "erase" | "connect";
const RETRY_MS = 5000;                     // unsaved strokes (offline, server away) are sent again this often
const ERASE_PX = 14;                       // the eraser takes strokes passing this close
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** the points of one pointer move, including the ones Safari batches up between frames (smoother Pencil lines) */
const coalesced = (e: React.PointerEvent): PointerEvent[] => {
  const got = e.nativeEvent.getCoalescedEvents?.() ?? [];
  return got.length ? got : [e.nativeEvent];
};
const near = (pts: number[][], x: number, y: number, r: number) => pts.some((p, i) => {
  const q = pts[i + 1] ?? p;
  const dx = q[0] - p[0], dy = q[1] - p[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y) <= r;
});
const SIZE: Record<string, [number, number]> = { sticky: [180, 130], text: [220, 50], shape: [180, 100], link: [200, 54], image: [260, 180], pdf_page: [260, 340] };

/** A freeform board: stickies, text, shapes, connectors, pen strokes, pictures and links to notes or cards on an infinite-feeling sheet.
 * Apple Pencil writes in any mode (except CONNECT); once a Pencil has touched it, fingers only move the sheet, so a
 * resting palm never draws or scrolls mid-stroke. Strokes show at once and are saved in the background: if the
 * server cannot be reached they stay on the board and are sent again until they land. */
export function Boards({ subject, ipad = false }: { subject?: string; ipad?: boolean }) {
  const list = useResource(studyBoards());
  const [cur, setCur] = useState<string | null>(null);
  const boards = (list.data ?? []).filter((b) => !subject || b.subject_id === subject);   // this subject's boards
  const id = cur && boards.some((b) => b.id === cur) ? cur : boards[0]?.id;
  const [board, setBoard] = useState<StudyBoard | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("select");
  const [color, setColor] = useState(COLORS[1]);
  const [from, setFrom] = useState<string | null>(null);
  const live = useRef<number[][] | null>(null);
  const [liveD, setLiveD] = useState<number[][] | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const scroller = () => sheet.current?.closest(".board") as HTMLElement | null;
  const zoomTo = (z: number) => setZoom(Math.round(Math.max(0.4, Math.min(2, z)) * 100) / 100);
  const drag = useRef<{ id: string; ox: number; oy: number; mode: "move" | "size"; sx: number; sy: number } | null>(null);

  const load = () => id ? api.studyBoard(id).then(setBoard).catch(() => setBoard(null)) : setBoard(null);
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // another device changed the board
  useEffect(() => { if (id && !drag.current && !live.current && !unsaved.current.size) void load(); }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = board?.items ?? [];
  const put = async (it: Partial<BoardItem> & { kind: BoardItem["kind"] }) => {
    if (!id) return;
    try {
      const saved = await api.studyPutItem(id, it);
      setBoard((b) => b && { ...b, items: b.items.some((x) => x.id === saved.id) ? b.items.map((x) => (x.id === saved.id ? saved : x)) : [...b.items, saved] });
      return saved;
    } catch (e) { toast(errText(e)); }
  };
  // strokes: on the board at once, saved behind it; the ones that did not land are retried
  const unsaved = useRef(new Map<string, { bid: string; it: BoardItem }>());
  const [waiting, setWaiting] = useState(0);
  const send = async (bid: string, it: BoardItem) => {
    try {
      await api.studyPutItem(bid, it);
      unsaved.current.delete(it.id);
    } catch (e) {
      const st = (e as { status?: number })?.status;
      if (st && st >= 400 && st < 500 && st !== 408 && st !== 429) { unsaved.current.delete(it.id); toast(errText(e)); }   // refused: retrying will not help
      else unsaved.current.set(it.id, { bid, it });
    }
    setWaiting(unsaved.current.size);
  };
  useEffect(() => {
    const retry = () => { for (const { bid, it } of [...unsaved.current.values()]) void send(bid, it); };
    const t = setInterval(() => { if (unsaved.current.size) retry(); }, RETRY_MS);
    addEventListener("online", retry);
    return () => { clearInterval(t); removeEventListener("online", retry); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // UNDO: strokes drawn and strokes erased (a whole eraser gesture is one step)
  const undos = useRef<({ add: BoardItem } | { erased: BoardItem[] })[]>([]);
  const [undoN, setUndoN] = useState(0);
  const pushUndo = (u: { add: BoardItem } | { erased: BoardItem[] }) => { undos.current.push(u); if (undos.current.length > 60) undos.current.shift(); setUndoN(undos.current.length); };
  const addStroke = (it: BoardItem, record = true) => {
    if (!id) return;
    setBoard((b) => b && { ...b, items: [...b.items, it] });
    void send(id, it);
    if (record) pushUndo({ add: it });
  };
  const undo = () => {
    const u = undos.current.pop();
    setUndoN(undos.current.length);
    if (!u || !id) return;
    if ("add" in u) {
      unsaved.current.delete(u.add.id);
      setWaiting(unsaved.current.size);
      setBoard((b) => b && { ...b, items: b.items.filter((i) => i.id !== u.add.id) });
      void api.studyDeleteItem(id, u.add.id).catch(() => undefined);
    } else for (const it of u.erased) addStroke(it, false);
  };
  useEffect(() => { undos.current = []; setUndoN(0); }, [id]);
  // where the screen is on the sheet, for the map in the corner
  const [view, setView] = useState({ l: 0, t: 0, w: 1, h: 1 });
  const track = () => { const sc = scroller(); if (sc) setView({ l: sc.scrollLeft / zoom, t: sc.scrollTop / zoom, w: sc.clientWidth / zoom, h: sc.clientHeight / zoom }); };
  useEffect(() => { track(); }, [zoom, board?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (kind: BoardItem["kind"], data: Record<string, unknown> = {}) => {
    const [w, h] = SIZE[kind] ?? [160, 100];
    const sc = scroller();
    void put({ kind, x: (sc?.scrollLeft ?? 0) / zoom + 80 + Math.random() * 60, y: (sc?.scrollTop ?? 0) / zoom + 80 + Math.random() * 60, w, h, data }).then((s) => s && setSel(s.id));
  };
  const remove = async () => {
    if (!id || !sel) return;
    const gone = items.filter((i) => i.id === sel || (i.kind === "connector" && (i.data.from === sel || i.data.to === sel)));
    try {
      for (const g of gone) await api.studyDeleteItem(id, g.id);
      setBoard((b) => b && { ...b, items: b.items.filter((i) => !gone.includes(i)) });
      setSel(null);
    } catch (e) { toast(errText(e)); }
  };
  const make = async () => {
    const title = prompt("Board name?")?.trim();
    if (!title) return;
    try { const b = await api.studyAddBoard(title, subject); setCur(b.id); void list.refresh(); } catch (e) { toast(errText(e)); }
  };
  const delBoard = async () => {
    if (!id || !confirm("Delete this board?")) return;
    try { await api.studyDeleteBoard(id); setCur(null); void list.refresh(); } catch (e) { toast(errText(e)); }
  };

  const pos = (e: React.PointerEvent) => {
    const r = sheet.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
  };
  const startItem = (e: React.PointerEvent, it: BoardItem, how: "move" | "size") => {
    e.stopPropagation();
    if (mode === "connect") {
      if (!from) return void setFrom(it.id);
      if (from !== it.id) void put({ kind: "connector", data: { from, to: it.id, color } });
      setFrom(null);
      return;
    }
    setSel(it.id);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const [px, py] = pos(e);
    drag.current = { id: it.id, ox: it.x, oy: it.y, mode: how, sx: px, sy: py };
  };
  const moveItem = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !board) return;
    const [px, py] = pos(e);
    setBoard({ ...board, items: board.items.map((i) => i.id !== d.id ? i : d.mode === "move" ? { ...i, x: Math.max(0, d.ox + px - d.sx), y: Math.max(0, d.oy + py - d.sy) } : { ...i, w: Math.max(60, i.w + (px - d.sx)), h: Math.max(30, i.h + (py - d.sy)) }) });
    if (d.mode === "size") drag.current = { ...d, sx: px, sy: py };
  };
  const endItem = () => {
    const d = drag.current;
    drag.current = null;
    const it = d && board?.items.find((i) => i.id === d.id);
    if (it) void put(it);
  };
  const pan = useRef<{ id: number; x: number; y: number; l: number; t: number } | null>(null);
  const sawPen = useRef(false);                          // a Pencil was used: fingers never draw (palm rejection)
  const penId = useRef<number | null>(null);             // the pointer drawing or erasing now
  const erasing = useRef(false);
  const erasedNow = useRef<BoardItem[]>([]);
  // two fingers pinch to zoom (about the point between them)
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number; mx: number; my: number; l: number; t: number } | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pinchStart = () => {
    const [a, b] = [...touches.current.values()];
    const sc = scroller();
    if (!a || !b || !sc) return;
    const r = sc.getBoundingClientRect();
    pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: zoomRef.current, mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, l: sc.scrollLeft, t: sc.scrollTop };
    pan.current = null;
  };
  const pinchMove = () => {
    const pc = pinch.current, sc = scroller();
    const [a, b] = [...touches.current.values()];
    if (!pc || !sc || !a || !b) return;
    const z = Math.round(Math.max(0.4, Math.min(2, (pc.z * Math.hypot(a.x - b.x, a.y - b.y)) / pc.d)) * 100) / 100;
    const r = sc.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
    const sx = (pc.l + pc.mx) / pc.z, sy = (pc.t + pc.my) / pc.z;     // the sheet point that was under the fingers
    setZoom(z);
    requestAnimationFrame(() => { sc.scrollLeft = sx * z - mx; sc.scrollTop = sy * z - my; });
  };
  const eraseAt = (e: React.PointerEvent) => {
    if (!id) return;
    const hit = new Set<string>();
    const r = sheet.current!.getBoundingClientRect();
    for (const ev of coalesced(e)) {
      const x = (ev.clientX - r.left) / zoom, y = (ev.clientY - r.top) / zoom;
      for (const it of items) if (it.kind === "stroke" && near(it.data.pts as number[][], x, y, ERASE_PX + Number(it.data.width ?? 3) / 2)) hit.add(it.id);
    }
    if (!hit.size) return;
    erasedNow.current.push(...items.filter((i) => hit.has(i.id)));
    setBoard((b) => b && { ...b, items: b.items.filter((i) => !hit.has(i.id)) });
    for (const h of hit) { unsaved.current.delete(h); void api.studyDeleteItem(id, h).catch(() => undefined); }
    setWaiting(unsaved.current.size);
  };
  const drawDown = (e: React.PointerEvent) => {
    const pen = e.pointerType === "pen";
    if (pen) sawPen.current = true;
    const finger = e.pointerType === "touch";
    if (finger) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2 && penId.current == null) { (e.currentTarget as Element).setPointerCapture(e.pointerId); return pinchStart(); }
    }
    const inks = mode === "draw" || mode === "erase" || (pen && mode === "select");
    if (finger && (sawPen.current || !inks)) {           // a finger (or a palm) moves the sheet, never mid-stroke
      if (penId.current != null) return;
      const sc = scroller();
      if (sc) pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      setSel(null);
      return;
    }
    if (!inks || penId.current != null) return setSel(null);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    penId.current = e.pointerId;
    pan.current = null;                                  // the pen wins over a finger that was already scrolling
    setSel(null);
    erasing.current = mode === "erase" || (pen && e.buttons === 32);   // a pen's eraser end, where it has one
    erasedNow.current = [];
    if (erasing.current) return eraseAt(e);
    live.current = [pos(e)];
    setLiveD([...live.current]);
  };
  const drawMove = (e: React.PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current) { if (e.pointerType === "touch") pinchMove(); return; }
    if (pan.current && e.pointerId === pan.current.id) {
      const sc = scroller();
      if (sc) { sc.scrollLeft = pan.current.l - (e.clientX - pan.current.x); sc.scrollTop = pan.current.t - (e.clientY - pan.current.y); }
      return;
    }
    if (e.pointerId !== penId.current) return;
    if (erasing.current) return eraseAt(e);
    if (!live.current) return;
    const r = sheet.current!.getBoundingClientRect();
    for (const ev of coalesced(e)) live.current.push([Math.round(((ev.clientX - r.left) / zoom) * 10) / 10, Math.round(((ev.clientY - r.top) / zoom) * 10) / 10]);
    setLiveD([...live.current]);
  };
  const drawUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current) { if (touches.current.size < 2) pinch.current = null; return; }
    if (pan.current && e.pointerId === pan.current.id) { pan.current = null; return; }
    if (e.pointerId !== penId.current) return;
    penId.current = null;
    if (erasing.current) {
      erasing.current = false;
      if (erasedNow.current.length) pushUndo({ erased: erasedNow.current });
      erasedNow.current = [];
      return;
    }
    const pts = live.current;
    live.current = null;
    setLiveD(null);
    if (!pts || pts.length < 2) return;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    addStroke({ id: newId(), kind: "stroke", x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), data: { pts, color, width: 3 } } as BoardItem);
  };
  const pic = async (file: File | undefined, kind: "image" | "pdf_page") => {
    if (!file) return;
    if (file.type.startsWith("image/")) {                // shrink instead of refusing: a phone photo is several MB
      try {
        for (const [side, q] of [[1100, 0.75], [800, 0.65], [600, 0.55]] as const) {
          const p = await toPic(file, side, q);
          if (p.url.length < 330_000) return void add(kind, { src: p.url, name: file.name });
        }
        return toast("That picture is too detailed for a board. Crop it first.");
      } catch (e) { return toast((e as Error).message); }
    }
    if (file.size > 250_000) return toast("Files on a board must be under 250 KB.");
    const r = new FileReader();
    r.onload = () => add(kind, { src: String(r.result), name: file.name });
    r.readAsDataURL(file);
  };
  const edit = (it: BoardItem, text: string) => { if (text !== (it.data.text ?? "")) void put({ ...it, data: { ...it.data, text } }); };
  const center = (i: BoardItem) => [i.x + i.w / 2, i.y + i.h / 2];

  const MAP = 168 / 2400;
  // the sheet grows to hold what the iPad board put beyond it (that board is endless)
  const W = Math.max(2400, ...items.map((i) => i.x + i.w + 400)), H = Math.max(1600, ...items.map((i) => i.y + i.h + 400));
  return (
    <div className={"center" + (ipad ? " ipb" : "")}>
      <div className="web">
        {boards.map((b) => <button key={b.id} className={"btn sm" + (b.id === id ? " go" : "")} onClick={() => setCur(b.id)}>{b.title.toUpperCase()}</button>)}
        <button className="btn sm am" onClick={() => void make()}>+ BOARD</button>
        {id && <button className="btn sm red" onClick={() => void delBoard()}>DELETE</button>}
      </div>
      {!id && <div className="empty">No boards yet. A board is a big blank sheet for mind maps, worked problems and links between ideas.</div>}
      {board && (
        <>
          <div className="tools">
            <button className="btn sm" onClick={undo} disabled={!undoN} aria-label="undo">↶ UNDO</button>
            {(["select", "draw", "erase", "connect"] as Mode[]).map((m) => <button key={m} className={"btn sm" + (mode === m ? " go" : "")} onClick={() => { setMode(m); setFrom(null); }}>{m.toUpperCase()}</button>)}
            <button className="btn sm" onClick={() => add("sticky", { text: "" })}>STICKY</button>
            <button className="btn sm" onClick={() => add("text", { text: "Text" })}>TEXT</button>
            <button className="btn sm" onClick={() => add("shape", { text: "", round: false, color })}>BOX</button>
            <button className="btn sm" onClick={() => add("shape", { text: "", round: true, color })}>OVAL</button>
            <button className="btn sm" onClick={() => { const t = prompt("Link to which note or card? Type its title.")?.trim(); if (t) add("link", { text: t }); }}>LINK</button>
            <label className="btn sm">PICTURE<input type="file" accept="image/*" hidden onChange={(e) => void pic(e.target.files?.[0], "image")} /></label>
            {COLORS.map((c) => <button key={c} className={"dot" + (c === color ? " on" : "")} style={{ background: c }} aria-label={"colour " + c} onClick={() => setColor(c)} />)}
            <button className="btn sm" aria-label="zoom out" onClick={() => zoomTo(zoom - 0.2)}>−</button>
            <button className="btn sm" aria-label="reset zoom" onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
            <button className="btn sm" aria-label="zoom in" onClick={() => zoomTo(zoom + 0.2)}>+</button>
            {sel && <button className="btn sm red" onClick={() => void remove()}>DELETE</button>}
            {from && <span className="mini">now tap the second item</span>}
            {waiting > 0 && <span className="mini">{waiting} stroke{waiting === 1 ? "" : "s"} not saved yet, retrying</span>}
          </div>
          {ipad && (
            <div className="ipb-map" aria-label="map of the board" onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect(), sc = scroller();
              if (sc) { sc.scrollLeft = (((e.clientX - r.left) / MAP) - view.w / 2) * zoom; sc.scrollTop = (((e.clientY - r.top) / MAP) - view.h / 2) * zoom; }
            }}>
              {items.filter((i) => i.kind !== "connector" && i.kind !== "stroke").map((i) => (
                <i key={i.id} style={{ left: i.x * MAP, top: i.y * MAP, width: Math.max(2, i.w * MAP), height: Math.max(2, i.h * MAP), background: i.kind === "sticky" ? "#f3ecb2" : String(i.data.color ?? "#5b9fb8") }} />
              ))}
              {items.filter((i) => i.kind === "stroke").map((i) => <i key={i.id} className="st" style={{ left: i.x * MAP, top: i.y * MAP, width: Math.max(1, i.w * MAP), height: Math.max(1, i.h * MAP) }} />)}
              <b style={{ left: view.l * MAP, top: view.t * MAP, width: Math.min(168, view.w * MAP), height: Math.min(112, view.h * MAP) }} />
            </div>
          )}
          <div className="board" onScroll={track} onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); zoomTo(zoom - e.deltaY / 500); } }}>
            <div className="zoomer" style={{ width: W * zoom, height: H * zoom }}>
            <div style={{ transform: `scale(${zoom})`, transformOrigin: "0 0", width: W, height: H }}>
            <div className={"sheet" + (mode === "draw" || mode === "erase" ? " drawing" : "")} ref={sheet} onPointerDown={drawDown} onPointerMove={(e) => { drawMove(e); moveItem(e); }}
              onPointerUp={(e) => { drawUp(e); endItem(); }} onPointerCancel={(e) => { drawUp(e); endItem(); }}>
              <svg width={W} height={H} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
                {items.filter((i) => i.kind === "connector").map((c) => {
                  const a = items.find((i) => i.id === c.data.from), b = items.find((i) => i.id === c.data.to);
                  if (!a || !b) return null;
                  const [x1, y1] = center(a), [x2, y2] = center(b);
                  return <line key={c.id} x1={x1} y1={y1} x2={x2} y2={y2} stroke={String(c.data.color ?? "#5dff7a")} strokeWidth={2.5} strokeLinecap="round" />;
                })}
                {items.filter((i) => i.kind === "stroke").map((s) => (
                  <polyline key={s.id} points={(s.data.pts as number[][]).map((p) => p.join(",")).join(" ")} fill="none" stroke={String(s.data.color ?? "#5dff7a")} strokeWidth={Number(s.data.width ?? 3)} strokeLinecap="round" strokeLinejoin="round" opacity={(s.id === sel ? 0.7 : 1) * Number(s.data.alpha ?? 1)} />
                ))}
                {liveD && <polyline points={liveD.map((p) => p.join(",")).join(" ")} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" />}
              </svg>
              {items.filter((i) => !["connector", "stroke"].includes(i.kind)).map((it) => (
                <div key={it.id} className={`bi ${it.kind}${it.data.round ? " round" : ""}${it.id === sel ? " sel" : ""}${it.id === from ? " sel" : ""}`}
                  style={{ left: it.x, top: it.y, width: it.w, height: it.kind === "text" ? "auto" : it.h, ...(it.kind === "shape" ? { borderColor: String(it.data.color ?? "#5dff7a") } : {}), ...(it.kind === "sticky" && it.data.color ? { background: String(it.data.color) } : {}) }}
                  onPointerDown={(e) => mode === "draw" || mode === "erase" || (e.pointerType === "pen" && mode === "select") ? undefined : startItem(e, it, "move")} data-id={it.id}>
                  {it.kind === "image" || it.kind === "pdf_page"
                    ? <img src={String(it.data.src)} alt={String(it.data.name ?? "picture")} style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }} />
                    : <div contentEditable suppressContentEditableWarning spellCheck={false} onPointerDown={(e) => e.stopPropagation()} onBlur={(e) => edit(it, e.currentTarget.textContent ?? "")}>{String(it.data.text ?? "")}</div>}
                  {it.id === sel && <span className="rz" onPointerDown={(e) => startItem(e, it, "size")} />}
                </div>
              ))}
            </div>
            </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
