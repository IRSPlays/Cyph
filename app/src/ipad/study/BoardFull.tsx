/* The iPad board, in the notebook's look (docs/mockups/study3/board.html, screens 1 and 2): light paper with dots, the
   notebook's top bar, the white pen palette on the right edge, the zoom pill bottom left, and the green handle that pulls
   Cyph in. Asking Cyph about the board goes through his panel, like the notebook. */
import "./notebook.css";
import "./board.css";
import { CyphPill, LookBoxes, useBoardCyph } from "./BoardCyph";
import { CyphButton } from "./CyphButton";
import { measureNote } from "./CyphNote";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { EMPTY, record, redo, undo, type Change, type Op } from "../../lib/boardHistory";
import type { BoardCyph } from "../../lib/boardCyph";
import { boardOf, fitCam, moveBy, nextZoom, recolour, textBoxFor } from "../../lib/boardInk";
import { camOn } from "../../lib/boardNotes";
import { BoardOutbox, waitingBoards } from "../../lib/boardOutbox";
import { COLORS } from "../../lib/ink";
import { getPencilOnly, setPencilOnly, type Cam } from "../../lib/pencil";
import { studyBoards, studyLibrary } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem, LookAsk, Pic } from "../../lib/types";
import { closeCyph, errText, holdFullBoard, Icon, openCyph, Sheet, useOver } from "../kit";
import { setOverStudy } from "../Over";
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

export function BoardFull({ boardId, subject, onClose, onNotebook, onChat = openCyph }: {
  boardId?: string; subject?: string; onClose: () => void; /** left out on the phone, which has no notebook page to switch to */ onNotebook?: () => void;
  /** opens the chat with Cyph: his panel on the iPad, the chat page on the phone */ onChat?: (draft?: string, pics?: Pic[]) => void;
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
  const [pencilOnly, setPO] = useState(() => !!onNotebook && getPencilOnly());   // the phone has no Pencil: a finger always draws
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

  const told = useRef<BoardCyph | null>(null);                      // Cyph hears of every change: a note goes once its writing is redone
  // commit changes the board and the server in one go; upsert / del / step also go on the undo history
  const commit = useCallback((puts: BoardItem[], dels: string[]) => {
    if (!activeId || (!puts.length && !dels.length)) return;
    told.current?.touch(puts, dels);
    const put = new Map(puts.map((i) => [i.id, i])), gone = new Set(dels);
    const next = itemsRef.current.filter((x) => !gone.has(x.id)).map((x) => { const p = put.get(x.id); put.delete(x.id); return p ?? x; });
    itemsRef.current = [...next, ...put.values()];       // now, not at the next drawing: Cyph counts his notes straight after putting them down
    setItems(itemsRef.current);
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
  const onBoard = () => new Set(itemsRef.current.map((i) => i.id));
  const doUndo = () => { const r = undo(hist, onBoard()); setHist(r.history); apply(r.apply); };
  const doRedo = () => { const r = redo(hist, onBoard()); setHist(r.history); apply(r.apply); };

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

  // Cyph stays small on a board: his face offers, looks and answers (lib/boardCyph.ts); the panel opens only when asked for
  const flight = useRef(0);
  const land = () => { cancelAnimationFrame(flight.current); flight.current = 0; };
  useEffect(() => land, [activeId]);
  const camNow = useRef(cam);
  camNow.current = cam;
  const fly = (to: Cam) => {
    land();
    const from = camNow.current, t0 = performance.now(), quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = (t: number) => {
      const k = quick ? 1 : Math.min(1, Math.max(0, (t - t0) / 650)), e = 1 - (1 - k) ** 3;
      setCam({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, scale: from.scale + (to.scale - from.scale) * e });
      flight.current = k < 1 ? requestAnimationFrame(frame) : 0;
    };
    flight.current = requestAnimationFrame(frame);
  };
  const toChat = async (ids: string[], said: string) => {
    const bid = activeId, draft = said ? `You said: "${said}" ` : "";
    if (!bid || !ids.length) { onChat(draft); return; }
    try {
      if (!(await outbox(bid).flush())) { toast("Cyph needs the internet to see what you circled."); onChat(draft); return; }
      const p = await api.studyBoardPicture(bid, ids);
      if (boardNow.current === bid) onChat(draft, [{ ...p, url: `data:${p.mime};base64,${p.data}` }]);
    } catch (e) { toast(errText(e)); if (boardNow.current === bid) onChat(draft); }
  };
  const { cyph, state: his } = useBoardCyph({
    items: () => itemsRef.current, picked: () => picked, newId, step, put: commit, measure: measureNote,
    later: (ms, run) => { const t = setTimeout(run, ms); return () => clearTimeout(t); },
    flush: () => (activeId ? outbox(activeId).flush() : Promise.resolve(false)),
    start: (ids, ask, q) => api.studyLook(activeId!, ids, ask, q), poll: api.studyLookAt, stop: api.studyLookStop,
    fly: (b) => fly(b ? camOn(b, innerWidth, innerHeight) : fitCam(itemsRef.current, innerWidth, innerHeight)),
    chat: (ids, said) => void toChat(ids, said), unpick: () => setPicked(new Set()), wait: (ms) => new Promise((ok) => setTimeout(ok, ms)), say: errText,
  }, activeId);
  told.current = cyph;
  useEffect(() => { if (loaded && loaded === activeId) cyph.sweep(); }, [loaded, activeId, cyph]);
  useEffect(() => {
    const ask = (what: LookAsk) => () => { closeCyph(); setPicked(new Set()); setTimeout(() => void cyph.look(what)); };
    setOverStudy(activeId && loaded === activeId ? {
      text: "Draw it out with me. What's on this board shows on the PC too.", mood: "excited",
      replies: [{ label: "What should I add next?", onPick: ask("next") }, { label: "Check my board", onPick: ask("check") }, { label: "Not now", onPick: () => closeCyph() }],
    } : null, "notebook");
  }, [activeId, loaded, cyph]);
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
          cam={cam} onCam={(c) => { land(); setCam(c); }} onInk={() => { land(); cyph.penDown(); }} onUpsert={upsert} onDelete={del}
          onSelect={setSel} selectedId={sel} onPlace={place} onFixed={cyph.fixed}
          assist picked={picked} onPick={(ids) => setPicked(new Set(ids))} onMovePicked={movePicked}
          pickedBar={his.mode === "idle" && <LassoBar ink={inkPicked} reading={reading} onColor={colorPicked} onText={() => void readPicked()} onDelete={dropPicked} />}
        />
      )}

      <header className="nbf-bar">
        <button className="nbf-back" onClick={onClose}>‹ Boards</button>
        {boards.length > 0 && (
          <select className="bdf-pick" aria-label="Choose board" value={activeId ?? ""} onChange={(e) => setCurId(e.target.value)}>
            {boards.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
          </select>
        )}
        {onNotebook && <div className="nbf-seg" role="tablist" aria-label="Notebook or boards">
          <button role="tab" aria-selected="false" onClick={onNotebook}>Notebook</button>
          <button role="tab" aria-selected="true" className="on">Boards</button>
        </div>}
        <div className="bdf-right">
          {onNotebook && <button className={"nbf-btn" + (pencilOnly ? " go" : "")} aria-pressed={pencilOnly} onClick={togglePencil} title="Apple Pencil only mode">
            {pencilOnly ? "Pencil only" : "Touch + Pencil"}
          </button>}
          <button className="bdf-ic" aria-label="New board" title="New board" onClick={() => setNaming(true)}><Icon k="plus" size={18} /></button>
          <button className="bdf-ic" aria-label={importing ? "Importing the PDF" : "Import a PDF"} title="Import a PDF" disabled={importing} onClick={() => pdfPick.current?.click()}>
            {importing ? <span className="ip-spin" /> : <Icon k="pdf" size={18} />}
          </button>
          <input ref={pdfPick} type="file" accept=".pdf,application/pdf" hidden onChange={(e) => { void importPdf(e.target.files?.[0]); e.target.value = ""; }} />
          <span className="bcy-room" />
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
          <LookBoxes parts={his.mode === "look" ? his.parts : []} cam={cam} />
          <div className={"nbf-pal" + (ov.open ? " away" : "")}>
            <BoardPalette tool={tool} width={width} color={color} canUndo={hist.past.length > 0} canRedo={hist.future.length > 0} selected={!!sel} ruler={{ on: ruler, toggle: () => setRuler(!ruler) }}
              onTool={pickTool} onColor={setColor} onUndo={doUndo} onRedo={doRedo} onDelete={() => sel && del(sel)} />
          </div>
          <ZoomPill zoom={cam.scale} onReset={() => { land(); setCam((c) => nextZoom(c, items, innerWidth, innerHeight)); }} />
          {ruler && <RulerOn />}
        </>
      )}

      {activeId && loaded === activeId && !ov.open && <CyphPill state={his} circled={picked.size > 0} onTap={cyph.tap} onAsk={(q) => void cyph.look("own", q)} onAskClose={cyph.tap} />}
      {!(activeId && loaded === activeId) && !ov.open && <div className="bcy"><CyphButton open={false} onToggle={() => onChat()} /></div>}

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
