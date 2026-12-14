/* The iPad board, in the notebook's look (docs/mockups/study3/board.html, screens 1 and 2): light paper with dots, the
   notebook's top bar, the white pen palette on the right edge, the zoom pill bottom left, and the green handle that pulls
   Cyph in. Asking Cyph about the board goes through his panel, like the notebook. */
import "./notebook.css";
import "./board.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { EMPTY, record, redo, undo, type Op } from "../../lib/boardHistory";
import { COLORS } from "../../lib/ink";
import { dequeueBoardItem, flushBoardQueue, getPencilOnly, pendingBoardItems, queueBoardItem, setPencilOnly, type Cam } from "../../lib/pencil";
import { studyBoards, studyLibrary } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem } from "../../lib/types";
import { closeCyph, errText, holdFullBoard, Icon, openCyph, Sheet, useOver } from "../kit";
import { setOverStudy, type StudyLine } from "../Over";
import { BoardCanvas, type BoardTool } from "./BoardCanvas";
import { BoardPalette, ZoomPill } from "./BoardParts";

const STICKY_COLORS = ["#f3ecb2", "#c9f2c4", "#f6c9bd", "#c8e1ee"];
const HOME: Cam = { x: 40, y: 90, scale: 1 };
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function BoardFull({ boardId, subject, onClose, onNotebook }: {
  boardId?: string; subject?: string; onClose: () => void; onNotebook: () => void;
}) {
  const list = useResource(studyBoards());
  const lib = useResource(studyLibrary());
  const ov = useOver();
  const boards = (list.data ?? []).filter((b) => !subject || b.subject_id === subject || !b.subject_id);
  const [curId, setCurId] = useState<string | null>(boardId ?? null);
  useEffect(() => { if (boardId) setCurId(boardId); }, [boardId]);
  const activeId = curId && boards.some((b) => b.id === curId) ? curId : boards[0]?.id ?? null;
  const [importing, setImporting] = useState(false);
  const pdfPick = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<BoardItem[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [hist, setHist] = useState(EMPTY);
  const [tool, setTool] = useState<BoardTool>("pen");
  const [width, setWidth] = useState(3);
  const [color, setColor] = useState(COLORS[0]);
  const [pencilOnly, setPO] = useState(() => getPencilOnly());
  const [cam, setCam] = useState<Cam>(HOME);
  const [sel, setSel] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    setHist(EMPTY);
    setSel(null);
    if (!activeId) { setItems([]); return; }
    let dead = false;
    void api.studyBoard(activeId).then((b) => {
      if (dead) return;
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
    toast(next ? "Pencil only: fingers pan and zoom." : "Touch and Pencil both draw.");
  };

  // save / drop change the board and the server; upsert / del also go on the undo history
  const save = useCallback((it: BoardItem) => {
    if (!activeId) return;
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.id === it.id);
      if (idx >= 0) { const copy = [...prev]; copy[idx] = it; return copy; }
      return [...prev, it];
    });
    queueBoardItem(activeId, it);
    void api.studyPutItem(activeId, it).then(() => { dequeueBoardItem(activeId, it.id); invalidate("study"); }).catch(() => { /* stays in the offline queue */ });
  }, [activeId]);
  const drop = useCallback((iid: string) => {
    if (!activeId) return;
    setItems((prev) => prev.filter((x) => x.id !== iid));
    setSel((s) => (s === iid ? null : s));
    dequeueBoardItem(activeId, iid);
    void api.studyDeleteItem(activeId, iid).catch((e) => toast(errText(e)));
  }, [activeId]);
  const upsert = useCallback((it: BoardItem, key?: string) => {
    const before = itemsRef.current.find((x) => x.id === it.id) ?? null;
    setHist((h) => record(h, [{ before, after: it }], key));
    save(it);
  }, [save]);
  const del = useCallback((iid: string, key?: string) => {
    const before = itemsRef.current.find((x) => x.id === iid);
    if (!before) return;
    setHist((h) => record(h, [{ before, after: null }], key));
    drop(iid);
  }, [drop]);
  const apply = (ops: Op[]) => { for (const o of ops) if ("put" in o) save(o.put); else drop(o.del); };
  const doUndo = () => { const r = undo(hist); setHist(r.history); apply(r.apply); };
  const doRedo = () => { const r = redo(hist); setHist(r.history); apply(r.apply); };

  const pickTool = (t: BoardTool, w?: number) => { setTool(t); if (w) setWidth(w); if (t !== "select") setSel(null); };

  const place = (kind: "sticky" | "shape" | "text", x: number, y: number) => {
    const item: BoardItem = {
      id: newId(), kind, x: Math.round(x), y: Math.round(y),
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
          toast("PDF imported onto a board.");
          break;
        }
        if (curSrc.status === "failed") { toast(curSrc.error || "Could not import the PDF."); break; }
        await new Promise((r) => setTimeout(r, 800));
      }
    } catch (e) { toast(errText(e)); }
    finally { setImporting(false); }
  };

  // Cyph's side of the board lives in his panel, like the notebook: pull the handle, pick what to ask
  const askRef = useRef<(q: string) => void>(() => {});
  askRef.current = (q: string) => {
    if (!activeId) return;
    setOverStudy({ text: "Reading your board…", mood: "think", replies: [], status: "reading the board" }, "notebook");
    openCyph();
    void api.studyBoardAsk(activeId, q, true).then((r) => {
      if (r.sticky) { setHist((h) => record(h, [{ before: null, after: r.sticky! }])); setItems((prev) => [...prev.filter((x) => x.id !== r.sticky!.id), r.sticky!]); }
      setOverStudy(line(r.reply + (r.sticky ? " I put it on a sticky note." : ""), "happy"), "notebook");
    }).catch((e) => setOverStudy(line(errText(e), "confused"), "notebook"));
  };
  const line = (text: string, mood: string): StudyLine => ({
    text, mood,
    replies: [
      { label: "What should I add next?", onPick: () => askRef.current("What should I check or add next?") },
      { label: "Check my board", onPick: () => askRef.current("Check what's on my board. Is anything wrong or missing?") },
      { label: "Not now", onPick: () => closeCyph() },
    ],
  });
  useEffect(() => {
    setOverStudy(activeId ? line("Draw it out with me. What's on this board shows on the PC too.", "excited") : null, "notebook");
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setOverStudy(null, "notebook"), []);
  useEffect(() => holdFullBoard(), []);

  return (
    <div className="nbf bdf" role="dialog" aria-label="Board">
      {activeId && (
        <BoardCanvas
          items={items} tool={tool} color={color} width={width} pencilOnly={pencilOnly}
          cam={cam} onCam={setCam} onUpsert={upsert} onDelete={del}
          onSelect={setSel} selectedId={sel} onPlace={place}
        />
      )}

      <header className="nbf-bar">
        <button className="nbf-back" onClick={onClose}>‹ Boards</button>
        {boards.length > 0 && (
          <select className="bdf-pick" aria-label="Choose board" value={activeId ?? ""} onChange={(e) => setCurId(e.target.value)}>
            {boards.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
          </select>
        )}
        <div className="nbf-seg" role="tablist" aria-label="Notebook or boards">
          <button role="tab" aria-selected="false" onClick={onNotebook}>Notebook</button>
          <button role="tab" aria-selected="true" className="on">Boards</button>
        </div>
        <div className="bdf-right">
          <button className={"nbf-btn" + (pencilOnly ? " go" : "")} aria-pressed={pencilOnly} onClick={togglePencil} title="Apple Pencil only mode">
            {pencilOnly ? "Pencil only" : "Touch + Pencil"}
          </button>
          <button className="bdf-ic" aria-label="New board" title="New board" onClick={() => setNaming(true)}><Icon k="plus" size={18} /></button>
          <button className="bdf-ic" aria-label={importing ? "Importing the PDF" : "Import a PDF"} title="Import a PDF" disabled={importing} onClick={() => pdfPick.current?.click()}>
            {importing ? <span className="ip-spin" /> : <Icon k="pdf" size={18} />}
          </button>
          <input ref={pdfPick} type="file" accept=".pdf,application/pdf" hidden onChange={(e) => { void importPdf(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </header>

      {!activeId && (
        <div className="nbf-empty">
          {list.ready || list.data
            ? (
              <div className="nbf-make">
                <h3>No boards yet</h3>
                <p>A board is for mind maps, diagrams and PDFs you want to draw on. Cyph can read it with you.</p>
                <button className="nbf-btn go" onClick={() => setNaming(true)}>New board</button>
              </div>
            )
            : <span className="ip-spin" />}
        </div>
      )}

      {activeId && (
        <>
          <div className={"nbf-pal" + (ov.open ? " away" : "")}>
            <BoardPalette tool={tool} width={width} color={color} canUndo={hist.past.length > 0} canRedo={hist.future.length > 0} selected={!!sel}
              onTool={pickTool} onColor={setColor} onUndo={doUndo} onRedo={doRedo} onDelete={() => sel && del(sel)} />
          </div>
          <ZoomPill zoom={cam.scale} onReset={() => setCam(HOME)} />
          <button className="nbf-handle" aria-label={ov.open ? "Push Cyph away" : "Pull Cyph in"} onClick={() => (ov.open ? closeCyph() : openCyph())}><i /></button>
        </>
      )}

      {naming && (
        <Sheet onClose={() => setNaming(false)} center>
          <h3>New board</h3>
          <input className="ip-in" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void makeBoard()} placeholder="e.g. Organic chemistry map" style={{ margin: "12px 0" }} />
          <div className="ip-row2" style={{ justifyContent: "flex-end" }}>
            <button className="ip-chip" onClick={() => setNaming(false)}>Cancel</button>
            <button className="ip-chip go" disabled={!newName.trim()} onClick={() => void makeBoard()}>Create</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
