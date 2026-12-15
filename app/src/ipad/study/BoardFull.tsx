/* The iPad board, in the notebook's look (docs/mockups/study3/board.html, screens 1 and 2): light paper with dots, the
   notebook's top bar, the white pen palette on the right edge, the zoom pill bottom left, and the green handle that pulls
   Cyph in. Asking Cyph about the board goes through his panel, like the notebook. */
import "./notebook.css";
import "./board.css";
import { CyphButton } from "./CyphButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { EMPTY, record, redo, undo, type Change, type Op } from "../../lib/boardHistory";
import { boardOf, fitCam, moveBy, nextZoom, recolour, textBoxFor } from "../../lib/boardInk";
import { BoardOutbox, waitingBoards } from "../../lib/boardOutbox";
import { COLORS } from "../../lib/ink";
import { getPencilOnly, setPencilOnly, type Cam } from "../../lib/pencil";
import { studyBoards, studyLibrary } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem } from "../../lib/types";
import { closeCyph, errText, holdFullBoard, Icon, openCyph, Sheet, useOver } from "../kit";
import { setOverStudy, type StudyLine } from "../Over";
import { BoardCanvas, type BoardTool } from "./BoardCanvas";
import { BoardPalette, LassoBar, ZoomPill } from "./BoardParts";
import { RulerOn } from "./RulerOn";

const STICKY_COLORS = ["#f3ecb2", "#c9f2c4", "#f6c9bd", "#c8e1ee"];
const HOME: Cam = { x: 40, y: 90, scale: 1 };
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** One outbox per board for as long as the app runs: leaving a board does not stop what it is still sending. */
const boxes = new Map<string, BoardOutbox>();
function outbox(bid: string): BoardOutbox {
  let o = boxes.get(bid);
  if (!o) boxes.set(bid, (o = new BoardOutbox(bid, (puts, dels) => api.studyBoardBatch(bid, puts, dels).then(() => invalidate("study")), localStorage, (e) => toast(errText(e)),
    () => toast("This iPad's storage is full. Get back online before closing Cyph, or the newest changes here could be lost."))));
  return o;
}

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
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState<string | null>(null);        // the board on screen; nothing can be drawn before it is here
  const [lost, setLost] = useState(false);
  const [tries, setTries] = useState(0);
  const [reading, setReading] = useState(false);
  const [ruler, setRuler] = useState(false);
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    setHist(EMPTY);
    setSel(null);
    setPicked(new Set());
    setItems([]);
    setLoaded(null);
    setLost(false);
    if (!activeId) return;
    let dead = false;
    // what he did here last goes first, so the server's copy is never older than his
    void outbox(activeId).flush().then(() => api.studyBoard(activeId)).then((b) => {
      if (dead) return;
      const all = outbox(b.id).over(b.items);
      setItems(all);
      setCam(fitCam(all, innerWidth, innerHeight));
      setLoaded(b.id);
    }).catch((e) => { if (!dead) { setLost(true); toast(errText(e)); } });
    return () => { dead = true; };
  }, [activeId, tries]);
  useEffect(() => { for (const b of waitingBoards(localStorage)) void outbox(b).flush(); }, []);      // from before the app closed

  useEffect(() => {
    if (!activeId) return;
    const onOnline = () => { void outbox(activeId).flush(); if (lost) setTries((n) => n + 1); };
    addEventListener("online", onOnline);
    return () => { removeEventListener("online", onOnline); void outbox(activeId).flush(); };
  }, [activeId, lost]);

  const togglePencil = () => {
    const next = !pencilOnly;
    setPO(next);
    setPencilOnly(next);
    toast(next ? "Pencil only: fingers pan and zoom." : "Touch and Pencil both draw.");
  };

  // commit changes the board and the server in one go; upsert / del / step also go on the undo history
  const commit = useCallback((puts: BoardItem[], dels: string[]) => {
    if (!activeId || (!puts.length && !dels.length)) return;
    setItems((prev) => {
      const put = new Map(puts.map((i) => [i.id, i])), gone = new Set(dels);
      const next = prev.filter((x) => !gone.has(x.id)).map((x) => { const p = put.get(x.id); put.delete(x.id); return p ?? x; });
      return [...next, ...put.values()];
    });
    if (dels.length) setSel((s) => (s && dels.includes(s) ? null : s));
    outbox(activeId).change(puts, dels);
  }, [activeId]);
  const step = (changes: Change[]) => {
    setHist((h) => record(h, changes));
    commit(changes.flatMap((c) => (c.after ? [c.after] : [])), changes.flatMap((c) => (c.after ? [] : [c.before!.id])));
  };
  const upsert = useCallback((it: BoardItem, key?: string) => {
    const before = itemsRef.current.find((x) => x.id === it.id) ?? null;
    setHist((h) => record(h, [{ before, after: it }], key));
    commit([it], []);
  }, [commit]);
  const del = useCallback((iid: string, key?: string) => {
    const before = itemsRef.current.find((x) => x.id === iid);
    if (!before) return;
    setHist((h) => record(h, [{ before, after: null }], key));
    commit([], [iid]);
  }, [commit]);
  const apply = (ops: Op[]) => commit(ops.flatMap((o) => ("put" in o ? [o.put] : [])), ops.flatMap((o) => ("del" in o ? [o.del] : [])));
  const doUndo = () => { const r = undo(hist); setHist(r.history); apply(r.apply); };
  const doRedo = () => { const r = redo(hist); setHist(r.history); apply(r.apply); };

  // what the lasso holds: each of these is one undo step
  const swap = (next: BoardItem[]) => { const was = new Map(itemsRef.current.map((i) => [i.id, i])); if (next.length) step(next.map((after) => ({ before: was.get(after.id)!, after }))); };
  const movePicked = (dx: number, dy: number) => swap(moveBy(itemsRef.current, picked, dx, dy));
  const colorPicked = (c: string) => swap(recolour(itemsRef.current, picked, c));
  const dropPicked = () => { step(itemsRef.current.filter((i) => picked.has(i.id)).map((before) => ({ before, after: null }))); setPicked(new Set()); };
  const inkPicked = useMemo(() => items.filter((i) => i.kind === "stroke" && picked.has(i.id)).length, [items, picked]);
  const toolNow = useRef(tool);
  toolNow.current = tool;
  const boardNow = useRef<string | null>(activeId);
  boardNow.current = activeId;
  useEffect(() => { const b = boardNow; return () => { b.current = null; }; }, []);      // gone: a late answer must not touch his ink
  const readPicked = async () => {
    if (!activeId || reading) return;
    const bid = activeId, mine = (i: BoardItem) => i.kind === "stroke" && picked.has(i.id);
    setReading(true);
    try {
      if (!(await outbox(bid).flush())) { toast("Cyph needs the internet to read your handwriting."); return; }
      const { text } = await api.studyBoardText(bid, itemsRef.current.filter(mine).map((i) => i.id));
      const ink = boardNow.current === bid ? itemsRef.current.filter(mine) : [];        // as it is now: he may have undone or left
      if (!ink.length) return;
      const n: Record<string, number> = {};
      for (const i of ink) { const c = String(i.data.c); n[c] = (n[c] ?? 0) + 1; }
      const box = textBoxFor(newId(), text, ink, Object.keys(n).sort((a, b) => n[b] - n[a])[0]);
      step([...ink.map((before) => ({ before, after: null })), { before: null, after: box }]);
      setPicked(new Set());
      if (toolNow.current === "lasso") { setTool("select"); setSel(box.id); }       // unless he has gone back to writing
    } catch (e) { toast(errText(e)); }
    finally { setReading(false); }
  };

  const pickTool = (t: BoardTool, w?: number) => { setTool(t); if (w) setWidth(w); if (t !== "select") setSel(null); if (t !== "lasso") setPicked(new Set()); };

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
      let done = false;
      for (let i = 0; i < 225 && !done; i++) {                        // a big Freeform board takes the server a while: up to 3 minutes
        const curSrc = await api.studySource(src.id);
        if (curSrc.status === "ready") {
          const bRes = await api.studyBoards();
          await list.refresh();
          const made = boardOf(curSrc.outputs) ?? bRes.boards[0]?.id;
          if (made) setCurId(made);
          toast("PDF imported onto a board.");
          done = true;
        }
        if (curSrc.status === "failed") { toast(curSrc.error || "Could not import the PDF."); done = true; }
        if (!done) await new Promise((r) => setTimeout(r, 800));
      }
      if (!done) toast("Still importing. The board will be in your list when it's ready.");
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
      {activeId && loaded !== activeId && (
        <div className="nbf-empty">{lost ? <button className="nbf-btn go" onClick={() => setTries((n) => n + 1)}>This board didn't load. Try again</button> : <span className="ip-spin" />}</div>
      )}
      {activeId && loaded === activeId && (
        <BoardCanvas key={activeId}
          items={items} tool={tool} color={color} width={width} pencilOnly={pencilOnly}
          cam={cam} onCam={setCam} onUpsert={upsert} onDelete={del}
          onSelect={setSel} selectedId={sel} onPlace={place}
          assist picked={picked} onPick={(ids) => setPicked(new Set(ids))} onMovePicked={movePicked}
          pickedBar={<LassoBar ink={inkPicked} reading={reading} onColor={colorPicked} onText={() => void readPicked()} onDelete={dropPicked} />}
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
          <CyphButton open={ov.open} onToggle={openCyph} />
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
            <BoardPalette tool={tool} width={width} color={color} canUndo={hist.past.length > 0} canRedo={hist.future.length > 0} selected={!!sel} ruler={{ on: ruler, toggle: () => setRuler(!ruler) }}
              onTool={pickTool} onColor={setColor} onUndo={doUndo} onRedo={doRedo} onDelete={() => sel && del(sel)} />
          </div>
          <ZoomPill zoom={cam.scale} onReset={() => setCam((c) => nextZoom(c, items, innerWidth, innerHeight))} />
          {ruler && <RulerOn />}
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
