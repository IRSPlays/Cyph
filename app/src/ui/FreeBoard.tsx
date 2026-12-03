import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { studyBoards } from "../lib/resources";
import { useResource } from "../lib/store";
import { toPic } from "../lib/pics";
import { toast } from "../lib/toast";
import type { BoardItem, StudyBoard } from "../lib/types";
import "../styles/freeboard.css";

/* A Freeform-style board for the iPad: the whole screen is the canvas, an infinite camera you pan with a finger and
 * pinch to zoom, glass bars floating over it, and Apple Pencil that simply writes wherever it touches. Same items and
 * same server as the desktop board, so both stay in step. Every change shows at once and is sent behind it; changes the
 * server has not taken yet are retried until they land. */

type Tool = "fine" | "pen" | "marker" | "erase" | "lasso";
type Cam = { ox: number; oy: number; z: number };
type Snap = Map<string, BoardItem | null>;
type Gesture =
  | { k: "pan"; id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { k: "move"; id: number; sx: number; sy: number; start: BoardItem[]; moved: boolean; hit: string; wasSel: boolean }
  | { k: "size"; id: number; sx: number; sy: number; start: BoardItem }
  | { k: "ink"; id: number; pts: number[][]; hit: string | null; pen: boolean }
  | { k: "erase"; id: number; gone: BoardItem[] }
  | { k: "lasso"; id: number; pts: number[][] };

const INK = ["#1d1d1f", "#2f6fdf", "#e5484d", "#2f9e5a", "#f08c00", "#8e4ec6", "#5dff7a"];
const STICKY = ["#ffe58a", "#b8f0c2", "#b6dcff", "#ffc6dc", "#d9c8ff", "#ffd0a1"];
const NIB: Record<Exclude<Tool, "erase" | "lasso">, { w: number; a: number }> = { fine: { w: 1.6, a: 1 }, pen: { w: 3.2, a: 1 }, marker: { w: 16, a: 0.35 } };
const SIZES = [0.6, 1, 1.8];
const SHAPES = ["rect", "round", "circle", "tri", "diamond"] as const;
const RETRY_MS = 5000;
const ZMIN = 0.1, ZMAX = 5;
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const errText = (e: unknown) => (e as { detail?: string })?.detail ?? "That did not work";
const clampZ = (z: number) => Math.max(ZMIN, Math.min(ZMAX, z));
const coalesced = (e: React.PointerEvent): PointerEvent[] => {
  const got = e.nativeEvent.getCoalescedEvents?.() ?? [];
  return got.length ? got : [e.nativeEvent];
};
const lum = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};
/** ink drawn on one canvas colour stays readable on the other */
const inkFor = (c: unknown, dark: boolean) => {
  const s = String(c ?? "#1d1d1f");
  if (dark && lum(s) < 0.18) return "#ece7d8";
  if (!dark && lum(s) > 0.86) return "#1d1d1f";
  return s;
};
const near = (pts: number[][], x: number, y: number, r: number) => pts.some((p, i) => {
  const q = pts[i + 1] ?? p;
  const dx = q[0] - p[0], dy = q[1] - p[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y) <= r;
});
const inside = (poly: number[][], x: number, y: number) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const bounds = (its: BoardItem[]) => {
  const b = its.filter((i) => i.kind !== "connector");
  if (!b.length) return null;
  const x0 = Math.min(...b.map((i) => i.x)), y0 = Math.min(...b.map((i) => i.y));
  return { x: x0, y: y0, w: Math.max(...b.map((i) => i.x + i.w)) - x0, h: Math.max(...b.map((i) => i.y + i.h)) - y0 };
};
const shift = (it: BoardItem, dx: number, dy: number): BoardItem => ({
  ...it, x: Math.max(0, it.x + dx), y: Math.max(0, it.y + dy),
  ...(it.kind === "stroke" ? { data: { ...it.data, pts: (it.data.pts as number[][]).map(([x, y]) => [Math.round((x + dx) * 10) / 10, Math.round((y + dy) * 10) / 10]) } } : {}),
});
const editable = (k: BoardItem["kind"]) => k === "sticky" || k === "text" || k === "shape" || k === "link";

/* ---------- icons (SF-Symbols-like strokes) ---------- */
const I = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const IC = {
  back: <I><path d="M15 5l-7 7 7 7" /></I>,
  undo: <I><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></I>,
  redo: <I><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 000 12h3" /></I>,
  sticky: <I><path d="M5 4h14v10l-6 6H5z" /><path d="M13 20v-6h6" /></I>,
  shape: <I><rect x="3" y="10" width="10" height="10" rx="1.5" /><circle cx="16" cy="8" r="5" /></I>,
  text: <I><path d="M5 7V4h14v3M12 4v16M9 20h6" /></I>,
  media: <I><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-9 8" /></I>,
  connect: <I><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" /><path d="M8 16l8-8" /></I>,
  link: <I><path d="M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1" /><path d="M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1" /></I>,
  pen: <I><path d="M4 20l4-1 11-11-3-3L5 16z" /><path d="M14 6l3 3" /></I>,
  more: <I><circle cx="5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="19" cy="12" r="1.2" fill="currentColor" /></I>,
  trash: <I><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></I>,
  dup: <I><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3" /></I>,
  plus: <I><path d="M12 5v14M5 12h14" /></I>,
  minus: <I><path d="M5 12h14" /></I>,
  fit: <I><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></I>,
  close: <I><path d="M6 6l12 12M18 6L6 18" /></I>,
  edit: <I><path d="M4 20h4L19 9l-4-4L4 16z" /></I>,
  bigger: <I><path d="M4 18l5-12 5 12M6 14h6M17 8v6M14 11h6" /></I>,
  smaller: <I><path d="M4 18l5-12 5 12M6 14h6M14 11h6" /></I>,
  fill: <I><path d="M5 12l7-7 7 7-7 7z" fill="currentColor" fillOpacity={0.3} /></I>,
};
const ShapeGlyph = ({ s }: { s: string }) => (
  <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="2">
    {s === "rect" && <rect x="4" y="6" width="22" height="18" />}
    {s === "round" && <rect x="4" y="6" width="22" height="18" rx="6" />}
    {s === "circle" && <circle cx="15" cy="15" r="11" />}
    {s === "tri" && <path d="M15 4l12 21H3z" />}
    {s === "diamond" && <path d="M15 3l12 12-12 12L3 15z" />}
  </svg>
);
const Nib = ({ t, color, on }: { t: Tool; color: string; on: boolean }) => (
  <svg width="30" height="54" viewBox="0 0 30 54" className={"fb-nib" + (on ? " on" : "")} aria-hidden>
    {t === "erase" ? (
      <><rect x="7" y="14" width="16" height="40" rx="3" fill="#f2f2f2" stroke="#bbb" /><rect x="7" y="8" width="16" height="12" rx="3" fill="#f6a6b2" /></>
    ) : t === "lasso" ? (
      <><rect x="9" y="20" width="12" height="34" rx="2" fill="#f2f2f2" stroke="#bbb" /><ellipse cx="15" cy="10" rx="10" ry="6" fill="none" stroke="#888" strokeDasharray="3 2" /></>
    ) : (
      <>
        <path d={t === "marker" ? "M8 20h14v34H8z" : "M9 22h12v32H9z"} fill="#f4f4f4" stroke="#bbb" />
        <path d={t === "marker" ? "M9 20l2-12h8l2 12z" : t === "fine" ? "M10 22l5-18 5 18z" : "M10 22l5-14 5 14z"} fill="#e8e3d6" stroke="#bbb" />
        <path d={t === "marker" ? "M11 8h8v4h-8z" : t === "fine" ? "M14 6l1-3 1 3z" : "M13.5 10l1.5-4 1.5 4z"} fill={color} />
        <rect x={t === "marker" ? 8 : 9} y="34" width={t === "marker" ? 14 : 12} height="5" fill={color} />
      </>
    )}
  </svg>
);

/* ---------- the gallery: every board as a card with a live thumbnail ---------- */
export function FreeBoards({ subject }: { subject?: string }) {
  const list = useResource(studyBoards());
  const boards = (list.data ?? []).filter((b) => !subject || b.subject_id === subject);
  const [open, setOpenRaw] = useState<string | null>(() => { try { return localStorage.getItem("cyph.ipad.board"); } catch { return null; } });
  const setOpen = (v: string | null) => { setOpenRaw(v); try { if (v) localStorage.setItem("cyph.ipad.board", v); else localStorage.removeItem("cyph.ipad.board"); } catch { /* private mode */ } };
  const [full, setFull] = useState<Record<string, StudyBoard>>({});
  const [q, setQ] = useState("");
  useEffect(() => {
    for (const b of boards.slice(0, 40)) {
      if (full[b.id]?.updated === b.updated) continue;
      void api.studyBoard(b.id).then((fb) => setFull((f) => ({ ...f, [b.id]: fb }))).catch(() => undefined);
    }
  }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const make = async () => {
    const title = prompt("Name the new board", "Untitled board")?.trim();
    if (!title) return;
    try { const b = await api.studyAddBoard(title, subject); void list.refresh(); setOpen(b.id); } catch (e) { toast(errText(e)); }
  };
  const live = open && (list.data ?? []).some((b) => b.id === open) ? open : null;
  if (live) return <FreeBoard key={live} id={live} onBack={() => { setOpen(null); void list.refresh(); }} onGone={() => { setOpen(null); void list.refresh(); }} />;
  const shown = boards.filter((b) => !q || b.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="fbg">
      <div className="fbg-bar">
        <input className="fbg-q" placeholder="Search boards" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="fbg-n">{boards.length} board{boards.length === 1 ? "" : "s"}</span>
      </div>
      <div className="fbg-grid">
        <button className="fbg-card fbg-new" onClick={() => void make()}>
          <div className="fbg-th"><span>{IC.plus}</span></div>
          <b>New board</b><small>a blank, endless canvas</small>
        </button>
        {shown.map((b) => (
          <button key={b.id} className="fbg-card" onClick={() => setOpen(b.id)}>
            <div className="fbg-th"><Thumb board={full[b.id]} /></div>
            <b>{b.title}</b>
            <small>{new Date(b.updated).toLocaleDateString(undefined, { day: "numeric", month: "short" })}{full[b.id] ? ` · ${full[b.id].items.filter((i) => i.kind !== "connector").length} items` : ""}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Thumb({ board }: { board?: StudyBoard }) {
  const its = board?.items ?? [];
  const b = bounds(its);
  if (!b) return <div className="fbg-empty" />;
  const pad = 40, vb = `${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`;
  return (
    <svg viewBox={vb} preserveAspectRatio="xMidYMid meet" width="100%" height="100%">
      {its.map((i) => {
        if (i.kind === "stroke") return <polyline key={i.id} points={(i.data.pts as number[][]).map((p) => p.join(",")).join(" ")} fill="none" stroke={inkFor(i.data.color, false)} strokeWidth={Math.max(2, Number(i.data.width ?? 3))} strokeOpacity={Number(i.data.alpha ?? 1)} strokeLinecap="round" strokeLinejoin="round" />;
        if (i.kind === "sticky") return <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} rx="4" fill={String(i.data.color ?? STICKY[0])} />;
        if (i.kind === "image" || i.kind === "pdf_page") return <image key={i.id} href={String(i.data.src)} x={i.x} y={i.y} width={i.w} height={i.h} />;
        if (i.kind === "shape") return <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} rx={i.data.round ? i.h / 2 : 6} fill="none" stroke={inkFor(i.data.color, false)} strokeWidth="4" />;
        if (i.kind === "text" || i.kind === "link") return <rect key={i.id} x={i.x} y={i.y + i.h * 0.3} width={i.w} height={Math.max(8, i.h * 0.4)} rx="4" fill="#c9c9cf" />;
        return null;
      })}
    </svg>
  );
}

/* ---------- one board, full screen ---------- */
function FreeBoard({ id, onBack, onGone }: { id: string; onBack: () => void; onGone: () => void }) {
  const [board, setBoard] = useState<StudyBoard | null>(null);
  const items = board?.items ?? [];
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const stage = useRef<HTMLDivElement>(null);
  const [cam, setCamS] = useState<Cam>({ ox: 40, oy: 40, z: 1 });
  const camRef = useRef(cam);
  const setCam = (c: Cam) => { const n = { ox: Math.min(c.ox, 320), oy: Math.min(c.oy, 320), z: c.z }; camRef.current = n; setCamS(n); };
  const [sel, setSel] = useState<string[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [inking, setInking] = useState(false);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(INK[0]);
  const [size, setSize] = useState(1);
  const [connect, setConnect] = useState<{ from: string | null } | null>(null);
  const [pop, setPop] = useState<"shape" | "more" | null>(null);
  const pref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
  const [dark, setDarkS] = useState(() => pref("cyph.fb.dark", "0") === "1");
  const [bg, setBgS] = useState(() => pref("cyph.fb.bg", "dots"));
  const setDark = (v: boolean) => { setDarkS(v); try { localStorage.setItem("cyph.fb.dark", v ? "1" : "0"); } catch { /* */ } };
  const setBg = (v: string) => { setBgS(v); try { localStorage.setItem("cyph.fb.bg", v); } catch { /* */ } };
  const g = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number; mx: number; my: number; ox: number; oy: number } | null>(null);
  const sawPen = useRef(false);
  const liveLine = useRef<SVGPolylineElement>(null);
  const liveLasso = useRef<SVGPolygonElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);

  /* ---- load, and fit the camera to what is there ---- */
  const fit = (its = itemsRef.current, maxZ = 1.5) => {
    const r = stage.current?.getBoundingClientRect(), b = bounds(its);
    if (!r) return;
    if (!b) return setCam({ ox: 40, oy: 90, z: 1 });
    const z = clampZ(Math.min(maxZ, (r.width - 120) / Math.max(b.w, 1), (r.height - 200) / Math.max(b.h, 1)));
    setCam({ ox: r.width / 2 - (b.x + b.w / 2) * z, oy: r.height / 2 + 20 - (b.y + b.h / 2) * z, z });
  };
  useEffect(() => {
    api.studyBoard(id).then((b) => { setBoard(b); requestAnimationFrame(() => fit(b.items, 1)); }).catch((e) => { toast(errText(e)); onGone(); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- saving: optimistic, queued, retried ---- */
  const queue = useRef(new Map<string, BoardItem | null>());
  const [waiting, setWaiting] = useState(0);
  const sendOne = async (iid: string) => {
    const it = queue.current.get(iid);
    if (it === undefined) return;
    try {
      if (it) await api.studyPutItem(id, it); else await api.studyDeleteItem(id, iid);
      if (queue.current.get(iid) === it) queue.current.delete(iid);
    } catch (e) {
      const st = (e as { status?: number })?.status;
      if (st && st >= 400 && st < 500 && st !== 408 && st !== 429) { queue.current.delete(iid); if (it) toast(errText(e)); }
    }
    setWaiting(queue.current.size);
  };
  const persist = (iid: string, it: BoardItem | null) => { queue.current.set(iid, it); setWaiting(queue.current.size); void sendOne(iid); };
  useEffect(() => {
    const retry = () => { for (const k of [...queue.current.keys()]) void sendOne(k); };
    const t = setInterval(() => { if (queue.current.size) retry(); }, RETRY_MS);
    addEventListener("online", retry);
    return () => { clearInterval(t); removeEventListener("online", retry); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const applyLocal = (snap: Snap) => setBoard((b) => {
    if (!b) return b;
    let its = b.items.filter((i) => !snap.has(i.id) || snap.get(i.id));
    its = its.map((i) => snap.get(i.id) ?? i);
    for (const [k, v] of snap) if (v && !b.items.some((i) => i.id === k)) its.push(v);
    return { ...b, items: its };
  });
  const apply = (snap: Snap) => { applyLocal(snap); for (const [k, v] of snap) persist(k, v); };
  /* ---- undo / redo: every change is a before and an after ---- */
  const undos = useRef<{ before: Snap; after: Snap }[]>([]);
  const redos = useRef<{ before: Snap; after: Snap }[]>([]);
  const [, bump] = useState(0);
  const record = (before: Snap, after: Snap) => { undos.current.push({ before, after }); if (undos.current.length > 100) undos.current.shift(); redos.current = []; bump((n) => n + 1); };
  /** change items: `next` are the new versions (or new items), `gone` the ids removed */
  const change = (next: BoardItem[], gone: string[] = []) => {
    const before: Snap = new Map(), after: Snap = new Map();
    for (const it of next) { before.set(it.id, itemsRef.current.find((i) => i.id === it.id) ?? null); after.set(it.id, it); }
    for (const k of gone) { before.set(k, itemsRef.current.find((i) => i.id === k) ?? null); after.set(k, null); }
    apply(after);
    record(before, after);
  };
  const undo = () => { const u = undos.current.pop(); if (!u) return; apply(u.before); redos.current.push(u); setSel([]); bump((n) => n + 1); };
  const redo = () => { const u = redos.current.pop(); if (!u) return; apply(u.after); undos.current.push(u); bump((n) => n + 1); };

  /* ---- coordinates ---- */
  const world = (cx: number, cy: number) => {
    const r = stage.current!.getBoundingClientRect(), c = camRef.current;
    return [(cx - r.left - c.ox) / c.z, (cy - r.top - c.oy) / c.z];
  };
  const viewCenter = () => {
    const r = stage.current!.getBoundingClientRect(), c = camRef.current;
    return [Math.max(0, (r.width / 2 - c.ox) / c.z), Math.max(0, (r.height / 2 - c.oy) / c.z)];
  };
  const zoomAt = (z: number, sx?: number, sy?: number) => {
    const r = stage.current!.getBoundingClientRect(), c = camRef.current;
    const px = sx ?? r.width / 2, py = sy ?? r.height / 2;
    const nz = clampZ(z), wx = (px - c.ox) / c.z, wy = (py - c.oy) / c.z;
    setCam({ ox: px - wx * nz, oy: py - wy * nz, z: nz });
  };

  /* ---- inserting ---- */
  const insert = (kind: BoardItem["kind"], data: Record<string, unknown>, w: number, h: number, edit = false) => {
    const [cx, cy] = viewCenter();
    // like Freeform: in the middle of the screen, but never on top of something already there
    const taken = itemsRef.current.filter((i) => i.kind !== "connector");
    const free = (x: number, y: number) => !taken.some((i) => x < i.x + i.w + 16 && x + w + 16 > i.x && y < i.y + i.h + 16 && y + h + 16 > i.y);
    let [x, y] = [Math.max(0, cx - w / 2), Math.max(0, cy - h / 2)];
    search: for (let ring = 1; ring < 12 && !free(x, y); ring++) {
      for (let a = 0; a < 8; a++) {
        const tx = Math.max(0, cx - w / 2 + Math.cos((a * Math.PI) / 4) * ring * (w * 0.6)), ty = Math.max(0, cy - h / 2 + Math.sin((a * Math.PI) / 4) * ring * (h * 0.6));
        if (free(tx, ty)) { [x, y] = [tx, ty]; break search; }
      }
    }
    const it = { id: newId(), kind, x: Math.round(x), y: Math.round(y), w, h, data } as BoardItem;
    change([it]);
    setSel([it.id]);
    setInking(false);
    if (edit) setEditId(it.id);
  };
  const addSticky = () => insert("sticky", { text: "", color: STICKY[(undos.current.length) % STICKY.length] }, 220, 220, true);
  const addText = () => insert("text", { text: "", color: dark ? "#ece7d8" : "#1d1d1f", size: 30 }, 320, 60, true);
  const addShape = (s: string) => { setPop(null); insert("shape", { text: "", shape: s, round: s === "circle", color: color === INK[0] && dark ? "#ece7d8" : color, fill: true }, s === "circle" ? 180 : 220, 180); };
  const addLink = () => { const t = prompt("Link to which note or card? Type its title.")?.trim(); if (t) insert("link", { text: t }, 240, 56); };
  const pic = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("Pick a photo or a screenshot.");
    try {
      for (const [side, q] of [[1400, 0.78], [1100, 0.72], [800, 0.62], [600, 0.55]] as const) {
        const p = await toPic(file, side, q);
        if (p.url.length < 380_000) {
          const img = new Image();
          img.src = p.url;
          await img.decode().catch(() => undefined);
          const ar = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : 0.7;
          return insert("image", { src: p.url, name: file.name }, 360, Math.round(360 * ar));
        }
      }
      toast("That picture is too detailed for a board. Crop it first.");
    } catch (e) { toast((e as Error).message); }
  };

  /* ---- selection actions ---- */
  const selItems = items.filter((i) => sel.includes(i.id));
  const removeSel = () => {
    const gone = new Set(sel);
    for (const i of items) if (i.kind === "connector" && (gone.has(String(i.data.from)) || gone.has(String(i.data.to)))) gone.add(i.id);
    change([], [...gone]);
    setSel([]);
    setEditId(null);
  };
  const duplicate = () => {
    const map = new Map<string, string>();
    const copies = selItems.filter((i) => i.kind !== "connector").map((i) => { const n = { ...shift(i, 40, 40), id: newId() }; map.set(i.id, n.id); return n; });
    const links = items.filter((i) => i.kind === "connector" && map.has(String(i.data.from)) && map.has(String(i.data.to)))
      .map((c) => ({ ...c, id: newId(), data: { ...c.data, from: map.get(String(c.data.from)), to: map.get(String(c.data.to)) } }));
    change([...copies, ...links]);
    setSel(copies.map((c) => c.id));
  };
  const recolor = (c: string) => change(selItems.map((i) => ({ ...i, data: { ...i.data, color: c } })));
  const resize = (f: number) => change(selItems.filter((i) => i.kind === "text" || i.kind === "sticky" || i.kind === "shape")
    .map((i) => ({ ...i, data: { ...i.data, size: Math.max(10, Math.min(120, Math.round(Number(i.data.size ?? (i.kind === "text" ? 30 : 20)) * f))) } })));
  const toggleFill = () => change(selItems.filter((i) => i.kind === "shape").map((i) => ({ ...i, data: { ...i.data, fill: !i.data.fill } })));
  const saveText = (it: BoardItem, text: string) => {
    setEditId(null);
    const cur = itemsRef.current.find((i) => i.id === it.id);
    if (!cur) return;
    if (it.kind === "text" && !text.trim()) return change([], [it.id]);
    if (text !== String(cur.data.text ?? "")) change([{ ...cur, data: { ...cur.data, text } }]);
  };
  const delBoard = async () => {
    setPop(null);
    if (!confirm("Delete this board and everything on it?")) return;
    try { await api.studyDeleteBoard(id); onGone(); } catch (e) { toast(errText(e)); }
  };

  /* ---- pointers ---- */
  const hitAt = (e: React.PointerEvent) => (e.target as Element).closest("[data-id]")?.getAttribute("data-id") ?? null;
  const endPinchIfAny = () => { if (touches.current.size < 2) pinch.current = null; };
  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    const r = stage.current!.getBoundingClientRect(), c = camRef.current;
    // a finger that had started something gives way to the pinch
    const cur = g.current;
    if (cur?.k === "move") applyLocal(new Map(cur.start.map((i) => [i.id, i])));
    if (cur?.k === "ink" || cur?.k === "lasso") clearLive();
    g.current = null;
    pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: c.z, mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, ox: c.ox, oy: c.oy };
  };
  const movePinch = () => {
    const p = pinch.current;
    const [a, b] = [...touches.current.values()];
    if (!p || !a || !b) return;
    const r = stage.current!.getBoundingClientRect();
    const z = clampZ((p.z * Math.hypot(a.x - b.x, a.y - b.y)) / p.d);
    const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
    const wx = (p.mx - p.ox) / p.z, wy = (p.my - p.oy) / p.z;      // the board point first under the fingers stays under them
    setCam({ ox: mx - wx * z, oy: my - wy * z, z });
  };
  const clearLive = () => {
    liveLine.current?.setAttribute("points", "");
    liveLasso.current?.setAttribute("points", "");
  };
  const showLive = (pts: number[][], lasso: boolean) => (lasso ? liveLasso : liveLine).current?.setAttribute("points", pts.map((p) => p.join(",")).join(" "));

  const down = (e: React.PointerEvent) => {
    const finger = e.pointerType === "touch", pen = e.pointerType === "pen";
    if (finger) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const penBusy = g.current && (g.current.k === "ink" || g.current.k === "erase" || g.current.k === "lasso") && !touches.current.has(g.current.id);
      if (touches.current.size === 2 && !penBusy) {
        stage.current!.setPointerCapture(e.pointerId);
        return startPinch();
      }
      if (touches.current.size > 2) return;
    }
    if (pinch.current || g.current) return;                 // one thing at a time: a resting palm changes nothing
    if (pen) sawPen.current = true;
    const hit = hitAt(e);
    if (editId && hit === editId) return;                  // typing in a box: let the caret work
    if (editId) (document.activeElement as HTMLElement | null)?.blur?.();
    setPop(null);
    stage.current!.setPointerCapture(e.pointerId);
    const ink = pen || (inking && !sawPen.current);
    if (ink && !connect) {
      if (pen && !inking) setInking(true);
      if (sel.length && tool !== "lasso") setSel([]);
      const t = pen && e.buttons === 32 ? "erase" : tool;
      if (t === "erase") { g.current = { k: "erase", id: e.pointerId, gone: [] }; return eraseAt(e); }
      const p = world(e.clientX, e.clientY);
      if (t === "lasso") { g.current = { k: "lasso", id: e.pointerId, pts: [p] }; setSel([]); return; }
      g.current = { k: "ink", id: e.pointerId, pts: [p], hit, pen };
      return;
    }
    const [sx, sy] = [e.clientX, e.clientY];
    if ((e.target as Element).closest(".fb-rz") && selItems.length === 1) {
      g.current = { k: "size", id: e.pointerId, sx, sy, start: selItems[0] };
      return;
    }
    if (hit) {
      const group = sel.includes(hit) ? items.filter((i) => sel.includes(i.id)) : items.filter((i) => i.id === hit);
      g.current = { k: "move", id: e.pointerId, sx, sy, start: group, moved: false, hit, wasSel: sel.includes(hit) };
      return;
    }
    const c = camRef.current;
    g.current = { k: "pan", id: e.pointerId, sx, sy, ox: c.ox, oy: c.oy, moved: false };
  };
  const eraseAt = (e: React.PointerEvent) => {
    const cur = g.current;
    if (cur?.k !== "erase") return;
    const z = camRef.current.z, hit = new Set<string>();
    for (const ev of coalesced(e)) {
      const [x, y] = world(ev.clientX, ev.clientY);
      for (const it of itemsRef.current) if (it.kind === "stroke" && near(it.data.pts as number[][], x, y, 12 / z + Number(it.data.width ?? 3) / 2)) hit.add(it.id);
    }
    if (!hit.size) return;
    cur.gone.push(...itemsRef.current.filter((i) => hit.has(i.id)));
    applyLocal(new Map([...hit].map((k) => [k, null])));
  };
  const move = (e: React.PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current) { if (e.pointerType === "touch") movePinch(); return; }
    const cur = g.current;
    if (!cur || cur.id !== e.pointerId) return;
    const z = camRef.current.z;
    if (cur.k === "pan") {
      const dx = e.clientX - cur.sx, dy = e.clientY - cur.sy;
      if (Math.hypot(dx, dy) > 4) cur.moved = true;
      setCam({ ox: cur.ox + dx, oy: cur.oy + dy, z });
    } else if (cur.k === "move") {
      const dx = (e.clientX - cur.sx) / z, dy = (e.clientY - cur.sy) / z;
      if (!cur.moved && Math.hypot(e.clientX - cur.sx, e.clientY - cur.sy) < 6) return;
      cur.moved = true;
      applyLocal(new Map(cur.start.map((i) => [i.id, shift(i, dx, dy)])));
    } else if (cur.k === "size") {
      const dx = (e.clientX - cur.sx) / z, dy = (e.clientY - cur.sy) / z, s = cur.start;
      const keep = s.kind === "image" || s.kind === "pdf_page" || (s.kind === "shape" && s.data.shape === "circle");
      const w = Math.max(40, s.w + dx), h = keep ? (w * s.h) / Math.max(1, s.w) : Math.max(30, s.h + dy);
      applyLocal(new Map([[s.id, { ...s, w, h }]]));
    } else if (cur.k === "erase") eraseAt(e);
    else {
      for (const ev of coalesced(e)) { const [x, y] = world(ev.clientX, ev.clientY); cur.pts.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]); }
      showLive(cur.pts, cur.k === "lasso");
    }
  };
  const up = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current) return endPinchIfAny();
    const cur = g.current;
    if (!cur || cur.id !== e.pointerId) return;
    g.current = null;
    if (cur.k === "pan") {
      if (!cur.moved) { setSel([]); setEditId(null); }
    } else if (cur.k === "move") {
      if (cur.moved) {
        const before: Snap = new Map(cur.start.map((i) => [i.id, i]));
        const after: Snap = new Map(cur.start.map((i) => [i.id, itemsRef.current.find((x) => x.id === i.id) ?? i]));
        for (const [k, v] of after) persist(k, v);
        record(before, after);
      } else if (connect) {
        if (!connect.from) setConnect({ from: cur.hit });
        else if (connect.from !== cur.hit) { change([{ id: newId(), kind: "connector", x: 0, y: 0, w: 0, h: 0, data: { from: connect.from, to: cur.hit, color: inkFor(color, dark) } } as BoardItem]); setConnect({ from: null }); }
      } else {
        const it = cur.start.find((i) => i.id === cur.hit);
        if (cur.wasSel && sel.length === 1 && it && editable(it.kind)) setEditId(it.id);
        else setSel([cur.hit]);
      }
    } else if (cur.k === "size") {
      const now = itemsRef.current.find((i) => i.id === cur.start.id);
      if (now) { persist(now.id, now); record(new Map([[now.id, cur.start]]), new Map([[now.id, now]])); }
    } else if (cur.k === "erase") {
      if (cur.gone.length) { for (const it of cur.gone) persist(it.id, null); record(new Map(cur.gone.map((i) => [i.id, i])), new Map(cur.gone.map((i) => [i.id, null]))); }
    } else if (cur.k === "lasso") {
      clearLive();
      if (cur.pts.length > 4) setSel(itemsRef.current.filter((i) => i.kind !== "connector" && (i.kind === "stroke"
        ? (i.data.pts as number[][]).filter((_, n, a) => n % Math.max(1, Math.floor(a.length / 12)) === 0).some(([x, y]) => inside(cur.pts, x, y))
        : inside(cur.pts, i.x + i.w / 2, i.y + i.h / 2))).map((i) => i.id));
    } else {
      clearLive();
      const pts = cur.pts, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const span = Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
      if (pts.length < 3 || span * camRef.current.z < 3) {       // a Pencil tap: pick the thing under it
        if (cur.hit) setSel([cur.hit]); else setSel([]);
        return;
      }
      const nib = NIB[tool === "erase" || tool === "lasso" ? "pen" : tool];
      change([{ id: newId(), kind: "stroke", x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
        data: { pts, color, width: Math.round(nib.w * SIZES[size] * 10) / 10, ...(nib.a < 1 ? { alpha: nib.a } : {}) } } as BoardItem]);
    }
  };
  const wheel = (e: React.WheelEvent) => {
    const r = stage.current!.getBoundingClientRect(), c = camRef.current;
    if (e.ctrlKey || e.metaKey) zoomAt(c.z * Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top);
    else setCam({ ox: c.ox - e.deltaX, oy: c.oy - e.deltaY, z: c.z });
  };
  // a hardware keyboard: undo, redo, delete
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (editId || (e.target as HTMLElement)?.isContentEditable || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if ((e.key === "Backspace" || e.key === "Delete") && sel.length) { e.preventDefault(); removeSel(); }
      else if (e.key === "Escape") { setSel([]); setConnect(null); setInking(false); }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  useEffect(() => { const s = stage.current; if (!s) return; const stop = (e: Event) => e.preventDefault(); s.addEventListener("gesturestart", stop); return () => s.removeEventListener("gesturestart", stop); }, []);

  /* ---- drawing the board (memoised: panning only moves one transform) ---- */
  const editRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = editRef.current;
    if (!el) return;
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
  }, [editId]);
  const layer = useMemo(() => {
    const byId = new Map(items.map((i) => [i.id, i]));
    const ctr = (i: BoardItem) => [i.x + i.w / 2, i.y + i.h / 2];
    return (
      <>
        <svg className="fb-ink" width="1" height="1">
          <defs><marker id="fb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5 0 10z" fill="context-stroke" /></marker></defs>
          {items.filter((i) => i.kind === "connector").map((c) => {
            const a = byId.get(String(c.data.from)), b = byId.get(String(c.data.to));
            if (!a || !b) return null;
            const [x1, y1] = ctr(a), [x2, y2] = ctr(b);
            // stop at the edge of the target box, so the arrowhead shows
            const t = Math.min(1, Math.max(0, 1 - Math.min(b.w / 2 / Math.max(1, Math.abs(x2 - x1)), b.h / 2 / Math.max(1, Math.abs(y2 - y1)))));
            const col = inkFor(c.data.color, dark);
            return <line key={c.id} x1={x1} y1={y1} x2={x1 + (x2 - x1) * t} y2={y1 + (y2 - y1) * t} stroke={col} strokeWidth={2.5} strokeLinecap="round" markerEnd="url(#fb-arrow)" />;
          })}
          {items.filter((i) => i.kind === "stroke").map((s) => (
            <polyline key={s.id} points={(s.data.pts as number[][]).map((p) => p.join(",")).join(" ")} fill="none" stroke={inkFor(s.data.color, dark)} strokeOpacity={Number(s.data.alpha ?? 1)}
              strokeWidth={Number(s.data.width ?? 3)} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </svg>
        {items.filter((i) => i.kind !== "connector" && i.kind !== "stroke").map((it) => {
          const on = sel.includes(it.id) || connect?.from === it.id, editing = editId === it.id;
          const col = inkFor(it.data.color, dark), fs = Number(it.data.size ?? (it.kind === "text" ? 30 : 20));
          const text = editing
            ? <div ref={editRef} className="fb-tx" contentEditable suppressContentEditableWarning spellCheck onBlur={(e) => saveText(it, e.currentTarget.innerText.replace(/\n$/, ""))} style={{ fontSize: fs }}>{String(it.data.text ?? "")}</div>
            : <div className="fb-tx" style={{ fontSize: fs }}>{String(it.data.text ?? "") || (it.kind === "sticky" ? "" : it.kind === "text" ? "Text" : "")}</div>;
          const shape = String(it.data.shape ?? (it.data.round ? "circle" : "round"));
          return (
            <div key={it.id} data-id={it.id} className={`fbi ${it.kind}${on ? " sel" : ""}${editing ? " editing" : ""}`}
              style={{ left: it.x, top: it.y, width: it.w, height: it.kind === "text" ? undefined : it.h, minHeight: it.kind === "text" ? it.h : undefined,
                ...(it.kind === "sticky" ? { background: String(it.data.color ?? STICKY[0]) } : {}), ...(it.kind === "text" ? { color: col } : {}) }}>
              {it.kind === "shape" && (
                <svg className="fb-shp" viewBox={`0 0 ${it.w} ${it.h}`} preserveAspectRatio="none">
                  {(() => {
                    const p = { fill: it.data.fill ? col : "none", fillOpacity: 0.18, stroke: col, strokeWidth: 3, vectorEffect: "non-scaling-stroke" as const };
                    const W = it.w, H = it.h;
                    if (shape === "circle") return <ellipse cx={W / 2} cy={H / 2} rx={W / 2 - 2} ry={H / 2 - 2} {...p} />;
                    if (shape === "tri") return <path d={`M${W / 2} 2L${W - 2} ${H - 2}H2z`} {...p} />;
                    if (shape === "diamond") return <path d={`M${W / 2} 2L${W - 2} ${H / 2}L${W / 2} ${H - 2}L2 ${H / 2}z`} {...p} />;
                    return <rect x="1.5" y="1.5" width={W - 3} height={H - 3} rx={shape === "round" ? 18 : 2} {...p} />;
                  })()}
                </svg>
              )}
              {it.kind === "image" || it.kind === "pdf_page" ? <img src={String(it.data.src)} alt={String(it.data.name ?? "picture")} draggable={false} />
                : it.kind === "link" ? <div className="fb-tx"><span className="fb-lk">{IC.link}</span>{String(it.data.text ?? "")}</div>
                : text}
              {on && sel.length === 1 && !editing && !connect && <span className="fb-rz" style={{ transform: `scale(${1 / cam.z})` }} />}
            </div>
          );
        })}
      </>
    );
  }, [items, sel, editId, dark, connect, cam.z < 0.5 ? Math.round(cam.z * 20) : Math.round(cam.z * 4)]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- the context bar over a selection ---- */
  let ctx: ReactNode = null;
  const sb = bounds(selItems);
  if (sb && !editId && !connect && !g.current) {
    const r = stage.current?.getBoundingClientRect();
    const x = sb.x * cam.z + cam.ox + (sb.w * cam.z) / 2, top = sb.y * cam.z + cam.oy;
    const y = top > 140 ? top - 64 : sb.y * cam.z + cam.oy + sb.h * cam.z + 14;
    const kinds = new Set(selItems.map((i) => i.kind));
    const one = selItems.length === 1 ? selItems[0] : null;
    const palette = kinds.has("sticky") && kinds.size === 1 ? STICKY : kinds.has("image") || kinds.has("pdf_page") || kinds.has("link") ? null : INK;
    ctx = (
      <div className="fb-ctx" style={{ left: Math.max(16, Math.min((r?.width ?? 800) - 16, x)), top: Math.max(76, y) }} onPointerDown={(e) => e.stopPropagation()}>
        {one && editable(one.kind) && <button onClick={() => setEditId(one.id)}>{IC.edit}<span>Edit</span></button>}
        {palette && palette.map((c) => <button key={c} className="fb-sw" style={{ background: c }} aria-label={"colour " + c} onClick={() => recolor(c)} />)}
        {(kinds.has("text") || kinds.has("sticky") || kinds.has("shape")) && <><button onClick={() => resize(1 / 1.2)} aria-label="smaller text">{IC.smaller}</button><button onClick={() => resize(1.2)} aria-label="bigger text">{IC.bigger}</button></>}
        {kinds.has("shape") && <button onClick={toggleFill} aria-label="fill">{IC.fill}</button>}
        {one && one.kind !== "stroke" && <button onClick={() => setConnect({ from: one.id })}>{IC.connect}<span>Connect</span></button>}
        <button onClick={duplicate}>{IC.dup}<span>Duplicate</span></button>
        <button className="danger" onClick={removeSel}>{IC.trash}<span>Delete</span></button>
      </div>
    );
  }

  const dot = 24 * cam.z * (cam.z < 0.35 ? 4 : cam.z < 0.7 ? 2 : 1);
  return (
    <div className={"fb" + (dark ? " dark" : "") + " bg-" + bg}>
      <div ref={stage} className={"fb-stage" + (inking ? " inking" : "") + (connect ? " connecting" : "")}
        style={{ backgroundSize: `${dot}px ${dot}px`, backgroundPosition: `${cam.ox}px ${cam.oy}px` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel} onContextMenu={(e) => e.preventDefault()}>
        <div className="fb-world" style={{ transform: `translate(${cam.ox}px,${cam.oy}px) scale(${cam.z})` }}>
          {layer}
          <svg className="fb-ink fb-live" width="1" height="1">
            <polyline ref={liveLine} fill="none" stroke={inkFor(color, dark)} strokeOpacity={tool === "marker" ? 0.35 : 1} strokeWidth={NIB[tool === "erase" || tool === "lasso" ? "pen" : tool].w * SIZES[size]} strokeLinecap="round" strokeLinejoin="round" />
            <polygon ref={liveLasso} fill="rgba(47,111,223,.08)" stroke="#2f6fdf" strokeWidth={1.5 / cam.z} strokeDasharray={`${6 / cam.z} ${5 / cam.z}`} />
          </svg>
        </div>
        {board && !items.length && <div className="fb-hint">Write anywhere with Apple Pencil.<br />One finger moves the board, two fingers zoom.<br />Add notes, shapes, text and photos from the top bar.</div>}
      </div>

      {/* top bar: Freeform's layout */}
      <div className="fb-top">
        <div className="fb-grp">
          <button className="fb-b wide" onClick={onBack} aria-label="all boards">{IC.back}<span>Boards</span></button>
          <div className="fb-title">{board?.title ?? "…"}</div>
          <button className="fb-b" onClick={undo} disabled={!undos.current.length} aria-label="undo">{IC.undo}</button>
          <button className="fb-b" onClick={redo} disabled={!redos.current.length} aria-label="redo">{IC.redo}</button>
        </div>
        <div className="fb-grp fb-ins">
          <button className="fb-b" onClick={addSticky} aria-label="sticky note">{IC.sticky}</button>
          <button className={"fb-b" + (pop === "shape" ? " on" : "")} onClick={() => setPop(pop === "shape" ? null : "shape")} aria-label="shape">{IC.shape}</button>
          <button className="fb-b" onClick={addText} aria-label="text box">{IC.text}</button>
          <button className="fb-b" onClick={() => fileIn.current?.click()} aria-label="photo">{IC.media}</button>
          <button className={"fb-b" + (connect ? " on" : "")} onClick={() => { setConnect(connect ? null : { from: null }); setInking(false); setSel([]); }} aria-label="connect">{IC.connect}</button>
          <button className="fb-b" onClick={addLink} aria-label="link to a note">{IC.link}</button>
          <input ref={fileIn} type="file" accept="image/*" hidden onChange={(e) => { void pic(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        <div className="fb-grp">
          <button className={"fb-b" + (inking ? " on" : "")} onClick={() => { setInking(!inking); setConnect(null); }} aria-label="draw">{IC.pen}</button>
          <button className={"fb-b" + (pop === "more" ? " on" : "")} onClick={() => setPop(pop === "more" ? null : "more")} aria-label="more">{IC.more}</button>
        </div>
      </div>
      {pop === "shape" && (
        <div className="fb-pop shapes">
          {SHAPES.map((s) => <button key={s} onClick={() => addShape(s)} aria-label={s}><ShapeGlyph s={s} /></button>)}
        </div>
      )}
      {pop === "more" && (
        <div className="fb-pop more">
          <div className="fb-lbl">Background</div>
          <div className="fb-seg">{["dots", "grid", "lines", "plain"].map((b) => <button key={b} className={bg === b ? "on" : ""} onClick={() => setBg(b)}>{b[0].toUpperCase() + b.slice(1)}</button>)}</div>
          <div className="fb-lbl">Canvas</div>
          <div className="fb-seg"><button className={!dark ? "on" : ""} onClick={() => setDark(false)}>Light</button><button className={dark ? "on" : ""} onClick={() => setDark(true)}>Cyph dark</button></div>
          <button className="fb-row" onClick={() => { setPop(null); fit(); }}>{IC.fit}Zoom to fit everything</button>
          <button className="fb-row danger" onClick={() => void delBoard()}>{IC.trash}Delete board</button>
        </div>
      )}
      {connect && <div className="fb-banner">{connect.from ? "Now tap the item to point at" : "Tap the item to start from"}<button onClick={() => setConnect(null)}>Done</button></div>}
      {ctx}

      {/* the Pencil palette */}
      {inking && (
        <div className="fb-pal" onPointerDown={(e) => e.stopPropagation()}>
          <div className="fb-nibs">
            {(["fine", "pen", "marker", "erase", "lasso"] as Tool[]).map((t) => (
              <button key={t} onClick={() => setTool(t)} aria-label={t} className={tool === t ? "on" : ""}><Nib t={t} color={inkFor(color, dark)} on={tool === t} /></button>
            ))}
          </div>
          <span className="fb-sep" />
          <div className="fb-sizes">{SIZES.map((s, n) => <button key={s} className={size === n ? "on" : ""} onClick={() => setSize(n)} aria-label={"size " + (n + 1)}><i style={{ width: 4 + n * 5, height: 4 + n * 5 }} /></button>)}</div>
          <span className="fb-sep" />
          <div className="fb-cols">{INK.map((c) => <button key={c} className={"fb-sw" + (color === c ? " on" : "")} style={{ background: inkFor(c, dark) }} onClick={() => { setColor(c); if (tool === "erase" || tool === "lasso") setTool("pen"); }} aria-label={"ink " + c} />)}</div>
          <button className="fb-b" onClick={() => setInking(false)} aria-label="close the pen tools">{IC.close}</button>
        </div>
      )}

      <div className="fb-zoom">
        <button onClick={() => zoomAt(camRef.current.z / 1.25)} aria-label="zoom out">{IC.minus}</button>
        <button className="pct" onClick={() => zoomAt(1)}>{Math.round(cam.z * 100)}%</button>
        <button onClick={() => zoomAt(camRef.current.z * 1.25)} aria-label="zoom in">{IC.plus}</button>
        <button onClick={() => fit()} aria-label="zoom to fit">{IC.fit}</button>
      </div>
      {waiting > 0 && <div className="fb-sync">{waiting} change{waiting === 1 ? "" : "s"} waiting to sync</div>}
    </div>
  );
}
