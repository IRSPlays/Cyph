import "./board.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { COLORS } from "../../lib/ink";
import { flushBoardQueue, getPencilOnly, pendingBoardItems, queueBoardItem, setPencilOnly, type Cam } from "../../lib/pencil";
import { studyBoards, studyLibrary } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem, StudyBoard } from "../../lib/types";
import { errText, Sheet } from "../kit";
import { BoardCanvas, type BoardTool } from "./BoardCanvas";
import { ink } from "./Ink";

const STICKY_COLORS = ["#f3ecb2", "#c9f2c4", "#f6c9bd", "#c8e1ee"];
const PILL_COLORS = [COLORS[0], COLORS[3], COLORS[2], COLORS[4]];

export function BoardFull({ boardId, subject, onClose, onNotebook }: {
  boardId?: string; subject?: string; onClose: () => void; onNotebook: () => void;
}) {
  const list = useResource(studyBoards());
  const lib = useResource(studyLibrary());
  const boards = (list.data ?? []).filter((b) => !subject || b.subject_id === subject || !b.subject_id);
  const [curId, setCurId] = useState<string | null>(boardId ?? null);
  useEffect(() => { if (boardId) setCurId(boardId); }, [boardId]);
  const activeId = curId && boards.some((b) => b.id === curId) ? curId : boards[0]?.id ?? null;
  const [importing, setImporting] = useState(false);
  const pdfPick = useRef<HTMLInputElement>(null);
  const [board, setBoard] = useState<StudyBoard | null>(null);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [tool, setTool] = useState<BoardTool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [pencilOnly, setPO] = useState(() => getPencilOnly());
  const [cam, setCam] = useState<Cam>({ x: 40, y: 80, scale: 1 });
  const [sel, setSel] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState("");
  const [asking, setAsking] = useState(false);
  const [askQ, setAskQ] = useState("");
  const [askReply, setAskReply] = useState<string | null>(null);

  useEffect(() => {
    if (!activeId) { setBoard(null); setItems([]); return; }
    let dead = false;
    void api.studyBoard(activeId).then((b) => {
      if (dead) return;
      setBoard(b);
      const pending = pendingBoardItems(b.id);
      const map = new Map<string, BoardItem>();
      for (const it of b.items) map.set(it.id, it);
      for (const it of pending) map.set(it.id, it);
      setItems([...map.values()]);
      if (pending.length) void flushBoardQueue(b.id, (it) => api.studyPutItem(b.id, it));
    }).catch((e) => toast(errText(e)));
    return () => { dead = true; };
  }, [activeId]);

  useEffect(() => {
    if (!activeId) return;
    const onOnline = () => void flushBoardQueue(activeId, (it) => api.studyPutItem(activeId, it));
    addEventListener("online", onOnline);
    return () => removeEventListener("online", onOnline);
  }, [activeId]);

  const togglePencil = () => {
    const next = !pencilOnly;
    setPO(next);
    setPencilOnly(next);
    toast(next ? "Pencil only: fingers pan & zoom." : "Touch + Pencil can draw.");
  };

  const upsert = useCallback((it: BoardItem) => {
    if (!activeId) return;
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.id === it.id);
      if (idx >= 0) { const copy = [...prev]; copy[idx] = it; return copy; }
      return [...prev, it];
    });
    queueBoardItem(activeId, it);
    void api.studyPutItem(activeId, it).then(() => {
      invalidate("study");
    }).catch(() => {
      /* stays in offline queue */
    });
  }, [activeId]);

  const del = useCallback((iid: string) => {
    if (!activeId) return;
    setItems((prev) => prev.filter((x) => x.id !== iid));
    setSel((s) => (s === iid ? null : s));
    void api.studyDeleteItem(activeId, iid).catch((e) => toast(errText(e)));
  }, [activeId]);

  const place = (kind: "sticky" | "shape" | "text", x: number, y: number) => {
    const item: BoardItem = {
      id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      kind,
      x: Math.round(x),
      y: Math.round(y),
      w: kind === "sticky" ? 200 : kind === "shape" ? 180 : 220,
      h: kind === "sticky" ? 140 : kind === "shape" ? 110 : 64,
      data: kind === "sticky" ? { text: "", color: STICKY_COLORS[items.length % STICKY_COLORS.length] } : { text: "" },
    };
    upsert(item);
    setTool("select");
    setSel(item.id);
  };

  const makeBoard = async () => {
    if (!newName.trim()) return;
    try {
      const b = await api.studyAddBoard(newName.trim(), subject);
      setNaming(false);
      setNewName("");
      setCurId(b.id);
      void list.refresh();
    } catch (e) { toast(errText(e)); }
  };

  const importPdf = async (file: File | undefined) => {
    if (!file) return;
    const sid = subject || lib.data?.[0]?.id;
    if (!sid) { toast("Add a subject first."); return; }
    setImporting(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const src = await api.inboxUpload(file.name, "application/pdf", btoa(s));
      await api.sourceFile(src.id, sid, undefined, false, "board");
      for (let i = 0; i < 30; i++) {
        const curSrc = await api.studySource(src.id);
        if (curSrc.status === "ready") {
          const bRes = await api.studyBoards();
          await list.refresh();
          if (bRes.boards.length) setCurId(bRes.boards[0].id);
          toast("Freeform PDF imported onto board.");
          break;
        }
        if (curSrc.status === "failed") { toast(curSrc.error || "Could not import PDF."); break; }
        await new Promise((r) => setTimeout(r, 800));
      }
    } catch (e) { toast(errText(e)); }
    finally { setImporting(false); }
  };

  const askCyph = async () => {
    if (!activeId || asking) return;
    setAsking(true);
    try {
      const r = await api.studyBoardAsk(activeId, askQ || "What should I check or add next?", true);
      setAskReply(r.reply);
      if (r.sticky) setItems((prev) => [...prev, r.sticky!]);
      setAskQ("");
    } catch (e) { toast(errText(e)); } finally { setAsking(false); }
  };

  return (
    <div className="bdf" role="dialog" aria-label="Freeform Board">
      <header className="nbf-bar">
        <button className="nbf-back" onClick={onClose}>‹ Study</button>
        <select className="bdf-pick" aria-label="Choose board" value={activeId ?? ""} onChange={(e) => setCurId(e.target.value)}>
          {boards.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
        </select>
        <button className="nbf-btn" onClick={() => setNaming(true)}>+ Board</button>
        <button className="nbf-btn go" disabled={importing} onClick={() => pdfPick.current?.click()}>{importing ? "Importing…" : "Import PDF"}</button>
        <input ref={pdfPick} type="file" accept=".pdf,application/pdf" hidden onChange={(e) => { void importPdf(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="nbf-seg" role="tablist" aria-label="Notebook or boards">
          <button role="tab" aria-selected="false" onClick={onNotebook}>Notebook</button>
          <button role="tab" aria-selected="true" className="on">Boards</button>
        </div>
        <button className={"bdf-pill" + (pencilOnly ? " on" : "")} aria-pressed={pencilOnly} onClick={togglePencil}>
          {pencilOnly ? "Pencil only" : "Touch + Pencil"}
        </button>
        <button className="bdf-pill" onClick={() => setCam({ x: 40, y: 80, scale: 1 })} title="Reset zoom">
          {Math.round(cam.scale * 100)}%
        </button>
      </header>

      {!activeId ? (
        <div className="nbf-empty">
          <div className="nbf-make">
            <h3>No boards yet</h3>
            <p>Make a Freeform board for mind-maps, diagrams, or import a Freeform PDF export.</p>
            <button className="nbf-btn go" onClick={() => setNaming(true)}>New board</button>
          </div>
        </div>
      ) : (
        <BoardCanvas
          items={items} tool={tool} color={color} width={3} pencilOnly={pencilOnly}
          cam={cam} onCam={setCam} onUpsert={upsert} onDelete={del}
          onSelect={setSel} selectedId={sel} onPlace={place}
        />
      )}

      {activeId && (
        <div className="bdf-dock" role="toolbar" aria-label="Board tools">
          {([["select", "Select"], ["pen", "Pen"], ["hl", "Highlight"], ["erase", "Eraser"], ["sticky", "Sticky"], ["shape", "Box"], ["text", "Text"]] as [BoardTool, string][]).map(([t, label]) => (
            <button key={t} className={"bdf-tl" + (tool === t ? " on" : "")} onClick={() => setTool(t)}>{label}</button>
          ))}
          <i className="bdf-sep" />
          {PILL_COLORS.map((c) => (
            <button key={c} className={"nb-col" + (color === c ? " on" : "")} style={{ "--c": ink(c) } as React.CSSProperties} aria-label="colour" onClick={() => setColor(c)} />
          ))}
          <i className="bdf-sep" />
          <button className="bdf-tl go" disabled={asking} onClick={() => void askCyph()}>{asking ? "Asking…" : "Ask Cyph"}</button>
        </div>
      )}

      {askReply && (
        <div className="bdf-cyph" role="status">
          <strong>Cyph</strong>
          <p>{askReply}</p>
          <button onClick={() => setAskReply(null)}>Dismiss</button>
        </div>
      )}

      {naming && (
        <Sheet onClose={() => setNaming(false)} center>
          <h3>New Freeform board</h3>
          <input className="ip-in" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void makeBoard()} placeholder="e.g. Organic chemistry map" style={{ margin: "12px 0" }} />
          <div className="ip-row2" style={{ justifyContent: "flex-end" }}>
            <button className="ip-chip" onClick={() => setNaming(false)}>Cancel</button>
            <button className="ip-chip go" disabled={!newName.trim()} onClick={() => void makeBoard()}>Create</button>
          </div>
        </Sheet>
      )}
      {board && null}
    </div>
  );
}
