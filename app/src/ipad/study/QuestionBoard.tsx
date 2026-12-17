/* A written question, worked on a whole board. The same board as the Boards tab (the dotted paper, the pen palette, the
   zoom pill, undo), full screen. On the right, where the notebook has Cyph's panel, a panel holds the question: read it
   again, check the answer, take a hint, or ask Cyph about it. Nothing here is saved as a board: the working is sent with
   the answer and kept with the attempt. */
import "./notebook.css";
import "./board.css";
import "./qboard.css";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EMPTY, record, redo, undo, type Op } from "../../lib/boardHistory";
import { COLORS } from "../../lib/ink";
import { getPencilOnly, setPencilOnly, type Cam } from "../../lib/pencil";
import { pageImage } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem } from "../../lib/types";
import { workBounds, workScale, workText } from "../../lib/working";
import { holdFullBoard, Icon } from "../kit";
import { BoardCanvas, type BoardTool } from "./BoardCanvas";
import { BoardPalette, ZoomPill } from "./BoardParts";
import { ink } from "./Ink";
import { useMethod } from "./method/useMethod";

const AskCyph = lazy(() => import("./Lesson").then((m) => ({ default: m.AskCyph })));   // his chat loads when he asks

const HOME: Cam = { x: 60, y: 110, scale: 1 };
const STICKY = "#f3ecb2";
const newId = () => "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** The working as a JPEG (base64, no prefix), cropped to what he wrote: what the marker reads. Null on an empty board. */
export function boardJpeg(items: BoardItem[]): string | null {
  const b = workBounds(items);
  if (!b) return null;
  const s = workScale(b);
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(b.w * s));
  cv.height = Math.max(1, Math.round(b.h * s));
  const ctx = cv.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.scale(s, s);
  ctx.translate(-b.x, -b.y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const it of items) {
    if (it.kind === "sticky" || it.kind === "shape" || it.kind === "text") {
      if (it.kind === "sticky") { ctx.fillStyle = String(it.data?.color || STICKY); ctx.fillRect(it.x, it.y, it.w, it.h); }
      if (it.kind === "shape") { ctx.strokeStyle = "#1d2a6b"; ctx.lineWidth = 2; ctx.strokeRect(it.x, it.y, it.w, it.h); }
      const text = String(it.data?.text ?? "").trim();
      if (text) {
        ctx.fillStyle = "#1c1c1e";
        ctx.font = "20px sans-serif";
        text.split("\n").forEach((ln, i) => ctx.fillText(ln, it.x + 10, it.y + 28 + i * 26, it.w - 20));
      }
    }
  }
  for (const it of items) {
    if (it.kind !== "stroke") continue;
    const pts = ((it.data?.pts as number[][] | undefined) ?? []).map((p) => [it.x + p[0], it.y + p[1]]);
    if (!pts.length) continue;
    ctx.globalAlpha = it.data?.k === "hl" ? 0.3 : 1;
    ctx.strokeStyle = ctx.fillStyle = ink(String(it.data?.c || COLORS[0]));
    ctx.lineWidth = Number(it.data?.w || 3);
    ctx.beginPath();
    if (pts.length === 1) { ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, 7); ctx.fill(); continue; }
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return cv.toDataURL("image/jpeg", 0.85).split(",")[1] ?? null;
}

/** His working from the last time this question came up. */
function LastWork({ id }: { id: string }) {
  const img = useResource(pageImage(id));
  const [big, setBig] = useState(false);
  return (
    <div className="qbf-last">
      <button onClick={() => setBig(!big)} aria-expanded={big}>{big ? "Hide" : "Your working last time"}</button>
      {big && (img.data ? <img src={img.data} alt="your working last time" /> : <span className="ip-spin" />)}
    </div>
  );
}

export interface QuestionBoardProps {
  items: BoardItem[];
  setItems: (f: (prev: BoardItem[]) => BoardItem[]) => void;
  /** the bar: "Chemistry · Titration · 4 marks" */
  title: string;
  /** the question, its figure, Check my answer, the hints, and the marks once marked */
  children: React.ReactNode;
  done: boolean;
  /** being marked: the board holds still, so nothing is drawn that the marker did not see */
  busy?: boolean;
  lastWork?: string;
  /** left out where there is nothing to ask about yet (working written for the Tutor) */
  ask?: { subject?: string; topic?: string; question: string; /** a stored question: "Show me the method" teaches it on the board */ id?: string; session?: string };
  back?: string; label?: string;
  onBack: () => void;
  onType: () => void;
}

export function QuestionBoard({ items, setItems, title, children, done, busy = false, lastWork, ask, back = "Question", label = "Write out your answer", onBack, onType }: QuestionBoardProps) {
  useEffect(() => holdFullBoard(), []);
  const still = done || busy;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [hist, setHist] = useState(EMPTY);
  const [seed, setSeed] = useState<string | undefined>();
  const method = useMethod(ask?.id ? { id: ask.id, text: ask.question, subject: ask.subject, topic: ask.topic, session: ask.session } : null, (c) => { setSeed(c); setPane("ask"); });
  const [tool, setTool] = useState<BoardTool>("pen");
  const [width, setWidth] = useState(3);
  const [color, setColor] = useState(COLORS[0]);
  const [pencilOnly, setPO] = useState(() => getPencilOnly());
  const [cam, setCam] = useState<Cam>(HOME);
  const [sel, setSel] = useState<string | null>(null);
  const [side, setSide] = useState(true);
  const [pane, setPane] = useState<"q" | "ask">("q");

  const save = useCallback((it: BoardItem) => setItems((prev) => {
    const i = prev.findIndex((x) => x.id === it.id);
    if (i < 0) return [...prev, it];
    const copy = [...prev]; copy[i] = it; return copy;
  }), [setItems]);
  const drop = useCallback((id: string) => { setItems((prev) => prev.filter((x) => x.id !== id)); setSel((s) => (s === id ? null : s)); }, [setItems]);
  const upsert = useCallback((it: BoardItem, key?: string) => {
    if (still) return;                                   // marked, or being marked: the working is what was marked, it stays
    const before = itemsRef.current.find((x) => x.id === it.id) ?? null;
    setHist((h) => record(h, [{ before, after: it }], key));
    save(it);
  }, [save, still]);
  const del = useCallback((id: string, key?: string) => {
    if (still) return;
    const before = itemsRef.current.find((x) => x.id === id);
    if (!before) return;
    setHist((h) => record(h, [{ before, after: null }], key));
    drop(id);
  }, [drop, still]);
  const apply = (ops: Op[]) => { for (const o of ops) if ("put" in o) save(o.put); else drop(o.del); };
  const doUndo = () => { const r = undo(hist); setHist(r.history); apply(r.apply); };
  const doRedo = () => { const r = redo(hist); setHist(r.history); apply(r.apply); };
  const pickTool = (t: BoardTool, w?: number) => { setTool(t); if (w) setWidth(w); if (t !== "select") setSel(null); };
  const place = (kind: "sticky" | "shape" | "text", x: number, y: number) => {
    const it: BoardItem = { id: newId(), kind, x: Math.round(x), y: Math.round(y), w: kind === "shape" ? 180 : 220, h: kind === "sticky" ? 140 : kind === "shape" ? 110 : 64,
      data: kind === "sticky" ? { text: "", color: STICKY } : { text: "" } };
    upsert(it);
    setTool("select");
    setSel(it.id);
  };
  const togglePencil = () => {
    const next = !pencilOnly;
    setPO(next);
    setPencilOnly(next);
    toast(next ? "Pencil only: fingers pan and zoom." : "Touch and Pencil both draw.");
  };

  const root = (typeof document !== "undefined" && document.querySelector(".ip")) || null;
  const view = (
    <div className={"nbf bdf qbf" + (side ? " side" : "")} role="dialog" aria-label={label}>
      <BoardCanvas items={items} tool={done ? "select" : tool} color={color} width={width} pencilOnly={pencilOnly}
        cam={cam} onCam={setCam} onUpsert={upsert} onDelete={del} onSelect={setSel} selectedId={sel} onPlace={place} />
      {!items.length && !done && <p className="qbf-hint" aria-hidden>Write your working anywhere on the board, like on paper.</p>}

      <header className="nbf-bar">
        {!done && <button className="nbf-back" onClick={onBack}>‹ {back}</button>}
        <span className="nbf-nm">{title}</span>
        <div className="bdf-right">
          {!done && <button className="nbf-btn" onClick={onType}>Type it instead</button>}
          <button className={"nbf-btn" + (pencilOnly ? " go" : "")} aria-pressed={pencilOnly} onClick={togglePencil}>{pencilOnly ? "Pencil only" : "Touch + Pencil"}</button>
        </div>
      </header>

      {!done && (
        <div className="nbf-pal">
          <BoardPalette tool={tool} width={width} color={color} canUndo={hist.past.length > 0} canRedo={hist.future.length > 0} selected={!!sel}
            onTool={pickTool} onColor={setColor} onUndo={doUndo} onRedo={doRedo} onDelete={() => sel && del(sel)} />
        </div>
      )}
      <ZoomPill zoom={cam.scale} onReset={() => setCam(HOME)} />
      <button className="nbf-handle" aria-label={side ? "Hide the question" : "Show the question"} onClick={() => setSide(!side)}><i /></button>

      <aside className="qbf-side" aria-label="The question" aria-hidden={!side}>
        {pane === "q"
          ? (
            <div className="qbf-body">
              {children}
              {lastWork && <LastWork id={lastWork} />}
              {ask && <button className="qbf-ask" onClick={() => setPane("ask")}><Icon k="chat" size={15} /> Ask Cyph about this question</button>}
            </div>
          )
          : (
            <div className="qbf-askwrap">
              <button className="qbf-backq" onClick={() => setPane("q")}>‹ The question</button>
              <Suspense fallback={<span className="ip-spin" />}><AskCyph key={seed ?? ""} seed={seed} subject={ask?.subject} topic={ask?.topic} question={ask?.question ?? ""} onMethod={method.open && (() => method.open!(workText(itemsRef.current)))} /></Suspense>
            </div>
          )}
      </aside>
      {method.node}
    </div>
  );
  return root ? createPortal(view, root) : view;
}
