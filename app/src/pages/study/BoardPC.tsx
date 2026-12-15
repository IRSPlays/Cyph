import "../../ipad/study/board.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { boardOf, fitCam, nextZoom, zoomAt } from "../../lib/boardInk";
import { COLORS } from "../../lib/ink";
import type { Cam } from "../../lib/pencil";
import { studyBoards, studyLibrary } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { BoardItem, StudyBoard } from "../../lib/types";
import { BoardCanvas, type BoardTool } from "../../ipad/study/BoardCanvas";
import { ink } from "../../ipad/study/Ink";

const STICKY_COLORS = ["#f3ecb2", "#c9f2c4", "#f6c9bd", "#c8e1ee"];
const PILL_COLORS = [COLORS[0], COLORS[3], COLORS[2], COLORS[4]];

async function toB64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** PC companion Freeform board: real infinite canvas (pan, zoom, ink, stickies, shapes, PDF pages) + direct Freeform PDF import. */
export function BoardPC({ initialBoardId }: { initialBoardId?: string }) {
  const list = useResource(studyBoards());
  const lib = useResource(studyLibrary());
  const boards = list.data ?? [];
  const subjects = lib.data ?? [];
  const [cur, setCur] = useState<string | null>(initialBoardId ?? null);
  useEffect(() => { if (initialBoardId) setCur(initialBoardId); }, [initialBoardId]);
  const activeId = cur && boards.some((b) => b.id === cur) ? cur : boards[0]?.id ?? null;

  const [board, setBoard] = useState<StudyBoard | null>(null);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [tool, setTool] = useState<BoardTool>("select");
  const [color, setColor] = useState(COLORS[0]);
  const [cam, setCam] = useState<Cam>({ x: 32, y: 32, scale: 0.75 });
  const [sel, setSel] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [subId, setSubId] = useState("");
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [askReply, setAskReply] = useState<string | null>(null);
  const pdfPick = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const size = (): [number, number] => [area.current?.clientWidth || 1000, area.current?.clientHeight || 600];

  useEffect(() => {
    if (!activeId) { setBoard(null); setItems([]); return; }
    let dead = false;
    void api.studyBoard(activeId).then((b) => {
      if (dead) return;
      setBoard(b);
      setItems(b.items);
      setCam(fitCam(b.items, ...size()));
    }).catch((e) => toast(String((e as Error)?.message ?? e)));
    return () => { dead = true; };
  }, [activeId]);

  const upsert = useCallback((it: BoardItem) => {
    if (!activeId) return;
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.id === it.id);
      if (idx >= 0) { const copy = [...prev]; copy[idx] = it; return copy; }
      return [...prev, it];
    });
    void api.studyPutItem(activeId, it).then(() => invalidate("study")).catch((e) => toast(String((e as Error)?.message ?? e)));
  }, [activeId]);

  const del = useCallback((iid: string) => {
    if (!activeId) return;
    setItems((prev) => prev.filter((x) => x.id !== iid));
    setSel((s) => (s === iid ? null : s));
    void api.studyDeleteItem(activeId, iid).catch((e) => toast(String((e as Error)?.message ?? e)));
  }, [activeId]);

  const place = (kind: "sticky" | "shape" | "text", x: number, y: number) => {
    const item: BoardItem = {
      id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      kind, x: Math.round(x), y: Math.round(y),
      w: kind === "sticky" ? 200 : kind === "shape" ? 180 : 220,
      h: kind === "sticky" ? 140 : kind === "shape" ? 110 : 64,
      data: kind === "sticky" ? { text: "", color: STICKY_COLORS[items.length % STICKY_COLORS.length] } : { text: "" },
    };
    upsert(item);
    setTool("select");
    setSel(item.id);
  };

  const makeBoard = async () => {
    if (!newTitle.trim() || busy) return;
    setBusy(true);
    try {
      const b = await api.studyAddBoard(newTitle.trim(), subId || subjects[0]?.id);
      setNewTitle("");
      setCur(b.id);
      void list.refresh();
    } catch (e) { toast(String((e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  const importPdf = async (file: File | undefined) => {
    if (!file) return;
    const sid = subId || subjects[0]?.id;
    if (!sid) { toast("Add a subject first."); return; }
    setImporting(true);
    try {
      const src = await api.inboxUpload(file.name, "application/pdf", await toB64(file));
      await api.sourceFile(src.id, sid, undefined, false, "board");
      let done = false;
      for (let i = 0; i < 225 && !done; i++) {                        // a big Freeform board takes the server a while: up to 3 minutes
        const curSrc = await api.studySource(src.id);
        if (curSrc.status === "ready") {
          const bRes = await api.studyBoards();
          await list.refresh();
          const made = boardOf(curSrc.outputs) ?? bRes.boards[0]?.id;
          if (made) setCur(made);
          toast("Freeform PDF imported onto board.");
          done = true;
        }
        if (curSrc.status === "failed") { toast(curSrc.error || "Could not import PDF."); done = true; }
        if (!done) await new Promise((r) => setTimeout(r, 800));
      }
      if (!done) toast("Still importing. The board will be in your list when it's ready.");
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setImporting(false); }
  };

  const askCyph = async () => {
    if (!activeId || busy) return;
    setBusy(true);
    try {
      const r = await api.studyBoardAsk(activeId, "What should I check or add next on this board?", true);
      setAskReply(r.reply);
      if (r.sticky) setItems((prev) => [...prev, r.sticky!]);
    } catch (e) { toast(String((e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="pc-hd">
        <p>Infinite Freeform canvases & imported iPad PDF boards</p>
        <h2>Your <i>boards</i></h2>
      </div>
      <div className="s3-row" style={{ flexWrap: "wrap", gap: 8 }}>
        {boards.map((b) => (
          <button key={b.id} className={"s3-chip" + (b.id === activeId ? " s3-on" : "")} onClick={() => setCur(b.id)}>
            {b.title}
          </button>
        ))}
        {subjects.length > 0 && (
          <select className="s3-root-in" style={{ maxWidth: 150 }} value={subId || subjects[0]?.id || ""} onChange={(e) => setSubId(e.target.value)} aria-label="Board subject">
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <input className="s3-root-in" style={{ maxWidth: 190 }} placeholder="New board title…" value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void makeBoard()} />
        <button className="s3-btn s3-main" disabled={!newTitle.trim() || busy} onClick={() => void makeBoard()}>+ Board</button>
        <button className="s3-go" disabled={importing} onClick={() => pdfPick.current?.click()}>
          {importing ? "Importing PDF…" : "Import Freeform PDF"}
        </button>
        <input ref={pdfPick} type="file" accept=".pdf,application/pdf" hidden onChange={(e) => { void importPdf(e.target.files?.[0]); e.target.value = ""; }} />
      </div>

      {!activeId ? (
        <div className="s3-card"><p className="s3-dim">No Freeform boards yet. Click "Import Freeform PDF" or create a board above.</p></div>
      ) : (
        <div ref={area} style={{ position: "relative", height: "68vh", minHeight: 500, borderRadius: 16, overflow: "hidden", border: "1px solid var(--s3-ln2)", background: "#f7f6f2" }}>
          <div style={{ display: "flex", height: "100%", flexDirection: "column" }}>
            <BoardCanvas key={activeId}
              items={items} tool={tool} color={color} width={3} pencilOnly={false}
              cam={cam} onCam={setCam} onUpsert={upsert} onDelete={del}
              onSelect={setSel} selectedId={sel} onPlace={place}
            />
          </div>
          <div className="bdf-dock" style={{ position: "absolute", bottom: 14 }} role="toolbar" aria-label="Board tools">
            {([["select", "Select"], ["pen", "Pen"], ["hl", "Highlight"], ["erase", "Eraser"], ["sticky", "Sticky"], ["shape", "Box"], ["text", "Text"]] as [BoardTool, string][]).map(([t, label]) => (
              <button key={t} className={"bdf-tl" + (tool === t ? " on" : "")} onClick={() => setTool(t)}>{label}</button>
            ))}
            <i className="bdf-sep" />
            {PILL_COLORS.map((c) => (
              <button key={c} className={"nb-col" + (color === c ? " on" : "")} style={{ "--c": ink(c) } as React.CSSProperties} aria-label="colour" onClick={() => setColor(c)} />
            ))}
            <i className="bdf-sep" />
            <button className="bdf-tl" onClick={() => setCam((c) => zoomAt(c, 1.25, ...size()))}>+</button>
            <button className="bdf-tl" onClick={() => setCam((c) => nextZoom(c, items, ...size()))}>{Math.round(cam.scale * 100)}%</button>
            <button className="bdf-tl" onClick={() => setCam((c) => zoomAt(c, 0.8, ...size()))}>-</button>
            <button className="bdf-tl go" disabled={busy} onClick={() => void askCyph()}>{busy ? "Asking…" : "Ask Cyph"}</button>
          </div>
          {askReply && (
            <div className="bdf-cyph" style={{ position: "absolute", right: 16, bottom: 74 }} role="status">
              <strong>Cyph</strong>
              <p>{askReply}</p>
              <button onClick={() => setAskReply(null)}>Dismiss</button>
            </div>
          )}
          {board && null}
        </div>
      )}
    </div>
  );
}
