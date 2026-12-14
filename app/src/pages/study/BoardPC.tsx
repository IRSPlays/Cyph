import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { pageImage, studyBoards } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { StudyBoard } from "../../lib/types";

function PdfThumb({ fileId }: { fileId: string }) {
  const res = useResource(pageImage(fileId));
  if (!res.data) return <div className="s3-dim">Loading page…</div>;
  return <img src={res.data} alt="" style={{ width: "100%", borderRadius: 8, background: "#fff" }} />;
}

/** PC companion view for Freeform boards synced with the iPad. */
export function BoardPC() {
  const list = useResource(studyBoards());
  const boards = list.data ?? [];
  const [cur, setCur] = useState<string | null>(null);
  const activeId = cur && boards.some((b) => b.id === cur) ? cur : boards[0]?.id ?? null;
  const [board, setBoard] = useState<StudyBoard | null>(null);
  const [stickyText, setStickyText] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const load = (id: string) => {
    void api.studyBoard(id).then(setBoard).catch((e) => toast(String((e as Error)?.message ?? e)));
  };

  useEffect(() => {
    if (!activeId) { setBoard(null); return; }
    load(activeId);
  }, [activeId]);

  const makeBoard = async () => {
    if (!newTitle.trim() || busy) return;
    setBusy(true);
    try {
      const b = await api.studyAddBoard(newTitle.trim());
      setNewTitle("");
      setCur(b.id);
      void list.refresh();
    } catch (e) { toast(String((e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  const addSticky = async () => {
    if (!activeId || !stickyText.trim() || busy) return;
    setBusy(true);
    try {
      await api.studyPutItem(activeId, {
        kind: "sticky",
        x: 60 + ((board?.items.length ?? 0) % 4) * 230,
        y: 60,
        w: 200,
        h: 140,
        data: { text: stickyText.trim(), color: "#f3ecb2" },
      });
      setStickyText("");
      load(activeId);
    } catch (e) { toast(String((e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pc-hd">
        <p>Freeform PDF exports & synced iPad canvases</p>
        <h2>Your <i>boards</i></h2>
      </div>
      <div className="s3-row" style={{ flexWrap: "wrap", gap: 8 }}>
        {boards.map((b) => (
          <button key={b.id} className={"s3-chip" + (b.id === activeId ? " s3-on" : "")} onClick={() => setCur(b.id)}>
            {b.title}
          </button>
        ))}
        <input className="s3-root-in" style={{ maxWidth: 220 }} placeholder="New board title…" value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void makeBoard()} />
        <button className="s3-btn s3-main" disabled={!newTitle.trim() || busy} onClick={() => void makeBoard()}>+ Board</button>
      </div>

      {!board ? (
        <div className="s3-card"><p className="s3-dim">No Freeform boards yet. Import a Freeform PDF in My notes or create a board above.</p></div>
      ) : (
        <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="s3-row s3-between">
            <p className="s3-h3">{board.title} · {board.items.length} item{board.items.length === 1 ? "" : "s"}</p>
            <div className="s3-row">
              <input className="s3-root-in" style={{ minWidth: 220 }} placeholder="Add a sticky note…" value={stickyText}
                onChange={(e) => setStickyText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void addSticky()} />
              <button className="s3-go" disabled={!stickyText.trim() || busy} onClick={() => void addSticky()}>Add sticky</button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 12 }}>
            {board.items.filter((it) => it.kind !== "stroke").map((it) => (
              <div key={it.id} style={{
                padding: 12, borderRadius: 12,
                background: it.kind === "sticky" ? String(it.data?.color || "#f3ecb2") : "rgba(255,255,255,.04)",
                color: it.kind === "sticky" ? "#1c1c1e" : "var(--s3-tx)",
                border: "1px solid var(--s3-ln2)",
              }}>
                <small style={{ opacity: 0.65, textTransform: "uppercase", fontSize: 10 }}>{it.kind}</small>
                {it.kind === "pdf_page" && it.data?.file_id ? <PdfThumb fileId={String(it.data.file_id)} /> : null}
                {it.data?.text ? <p style={{ marginTop: 6, fontSize: 13 }}>{String(it.data.text)}</p> : null}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
