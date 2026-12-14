import "./study3.css";
import { Rich } from "../ui/Rich";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { studyDrafts } from "../lib/resources";
import { invalidate, useResource } from "../lib/store";
import { CardImage, CardImagePicker } from "./CardImage";
import { swipe } from "../lib/study3";
import { toast } from "../lib/toast";
import type { DraftCard } from "../lib/types";

const UNDO_MS = 4000;
const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

/** Binning waits 4 s behind an Undo, so a slipped swipe costs nothing. Module-level: a bin still goes through if the
 *  deck closes (flush on unmount), and only the newest pending bin is undone. */
const pending = new Map<string, ReturnType<typeof setTimeout>>();
const order: string[] = [];
const send = (id: string) => {
  const t = pending.get(id);
  if (t !== undefined) clearTimeout(t);
  pending.delete(id);
  order.splice(order.indexOf(id), 1);
  void api.studyTriage(id, "bin").catch((e) => toast(`Could not bin that card: ${errText(e)}`));
};
export const triageQueue = {
  pending,
  bin(id: string) {
    if (pending.has(id)) return;
    pending.set(id, setTimeout(() => send(id), UNDO_MS));
    order.push(id);
  },
  /** Takes back the newest bin still waiting. Returns its id, or null when there is nothing to undo. */
  undo(): string | null {
    const id = order.pop();
    if (!id) return null;
    clearTimeout(pending.get(id));
    pending.delete(id);
    return id;
  },
  flush() {
    for (const id of [...order]) send(id);
  },
};

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/** The drafts deck: right keeps, left bins, a tap edits. Keys: → keep, ← bin, E edit, Z undo. */
export function Triage({ subject, onDone }: { subject?: string; onDone: () => void }) {
  const res = useResource(studyDrafts(subject));
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [done, setDone] = useState(0);
  const [edit, setEdit] = useState<{ front: string; back: string } | null>(null);
  const [snack, setSnack] = useState<string | null>(null);
  const [fling, setFling] = useState<"keep" | "bin" | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; t: number; id: number; moved: boolean; vx: number; lx: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const snackT = useRef<ReturnType<typeof setTimeout>>(undefined);

  const deck = (res.data ?? []).filter((c) => !gone.has(c.id));
  const card: DraftCard | undefined = deck[0];
  const total = done + deck.length;

  useEffect(() => () => { triageQueue.flush(); clearTimeout(snackT.current); }, []);

  const hide = (id: string, on: boolean) => setGone((g) => { const n = new Set(g); if (on) n.add(id); else n.delete(id); return n; });
  const after = (kind: "keep" | "bin", run: () => void) => {
    setFling(kind);
    setTimeout(() => { setFling(null); setDx(0); run(); }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220);
  };
  const keep = (c: DraftCard, patch?: { front: string; back: string }) => after("keep", () => {
    hide(c.id, true); setDone((n) => n + 1); setEdit(null);
    api.studyTriage(c.id, "keep", patch).catch((e) => { hide(c.id, false); setDone((n) => n - 1); toast(`Could not keep that card: ${errText(e)}`); });
  });
  const bin = (c: DraftCard) => after("bin", () => {
    hide(c.id, true); setDone((n) => n + 1); setEdit(null);
    triageQueue.bin(c.id);
    setSnack(c.id);
    clearTimeout(snackT.current);
    snackT.current = setTimeout(() => setSnack(null), UNDO_MS);
  });
  const undo = () => {
    const id = triageQueue.undo();
    if (!id) return;
    hide(id, false); setDone((n) => Math.max(0, n - 1)); setSnack(null);
  };
  const acceptAll = async () => {
    if (busyAll || !deck.length) return;
    setBusyAll(true);
    try {
      triageQueue.flush();
      const r = await api.studyApproveAll(subject);
      invalidate("study");
      toast(`Accepted ${r.approved} card${r.approved === 1 ? "" : "s"}.`);
      onDone();
    } catch (e) { toast(`Could not accept all cards: ${errText(e)}`); }
    finally { setBusyAll(false); }
  };

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "z" || e.key === "Z") { e.preventDefault(); undo(); return; }
      if (!card || edit) return;
      if (e.key === "ArrowRight") { e.preventDefault(); keep(card); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); bin(card); }
      else if (e.key === "e" || e.key === "E") { e.preventDefault(); setEdit({ front: card.front, back: card.back }); }
    };
    addEventListener("keydown", kd);
    return () => removeEventListener("keydown", kd);
  });

  if (res.error && !res.data) return <div className="s3-fail">Could not load your drafts. <button className="s3-btn" onClick={() => void res.refresh()}>Retry</button></div>;
  if (!res.ready) return <div className="s3-dim">Loading drafts…</div>;
  if (!card) return (
    <div className="s3-tri s3-tri-empty">
      <p className="s3-h3">No drafts left.</p>
      <p className="s3-dim">{done ? `You sorted ${done} card${done === 1 ? "" : "s"}. The kept ones join your reviews.` : "When Cyph reads your notes, his card ideas land here for you to keep or bin."}</p>
      <button className="s3-btn s3-main" onClick={onDone}>Back to today</button>
      {snack && <Snack onUndo={undo} />}
    </div>
  );

  const down = (e: React.PointerEvent) => {
    if (edit) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, t: performance.now(), id: e.pointerId, moved: false, vx: 0, lx: 0 };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const now = performance.now();
    const nx = e.clientX - d.x;
    d.vx = (nx - d.lx) / Math.max(1, now - d.t);
    d.t = now;
    d.lx = nx;
    if (Math.abs(nx) > 6) d.moved = true;
    setDx(nx);
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) { setDx(0); setEdit({ front: card.front, back: card.back }); return; }
    const w = box.current?.clientWidth ?? 400;
    const r = swipe(d.lx, d.vx, w);
    if (r === "keep") keep(card);
    else if (r === "bin") bin(card);
    else setDx(0);
  };

  const style = fling ? undefined : { transform: `translateX(${dx}px) rotate(${dx / 20}deg)` };
  return (
    <div className="s3-tri" ref={box}>
      <p className="s3-dim s3-count">{done + 1} of {total} · from {card.source_title}</p>
      <div className="s3-deck">
        {deck[1] && <div className="s3-tcard s3-under" aria-hidden />}
        <div
          className={"s3-tcard" + (fling ? ` s3-fling-${fling}` : "") + (dx > 40 ? " s3-hint-keep" : dx < -40 ? " s3-hint-bin" : "")}
          style={style}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setDx(0); }}
          role="group" aria-label="Draft card"
        >
          {card.topic && <small className="s3-dim">{card.topic}</small>}
          {edit ? (
            <form className="s3-edit" onSubmit={(e) => { e.preventDefault(); keep(card, edit); }}>
              <label>Front<textarea value={edit.front} onChange={(e) => setEdit({ ...edit, front: e.target.value })} rows={2} autoFocus /></label>
              <label>Back<textarea value={edit.back} onChange={(e) => setEdit({ ...edit, back: e.target.value })} rows={3} /></label>
              <CardImagePicker cardId={card.id} imageId={card.image_id} />
              <div className="s3-row"><button type="button" className="s3-btn" onClick={() => setEdit(null)}>Cancel</button><button className="s3-btn s3-main">Keep</button></div>
            </form>
          ) : (
            <>
              <CardImage imageId={card.image_id} />
              <Rich className="s3-front" text={card.front} />
              <Rich className="s3-back" text={card.back} />
            </>
          )}
        </div>
      </div>
      {!edit && (
        <div className="s3-row s3-tri-btns">
          <button className="s3-btn s3-bin" disabled={busyAll} onClick={() => bin(card)}>Bin <kbd className="s3-kb">←</kbd></button>
          <button className="s3-btn" disabled={busyAll} onClick={() => setEdit({ front: card.front, back: card.back })}>Edit <kbd className="s3-kb">E</kbd></button>
          <button className="s3-btn s3-main" disabled={busyAll} onClick={() => keep(card)}>Keep <kbd className="s3-kb">→</kbd></button>
          {deck.length > 1 && <button className="s3-btn" disabled={busyAll} onClick={() => void acceptAll()}>{busyAll ? "Accepting…" : `Accept all ${deck.length}`}</button>}
        </div>
      )}
      {snack && <Snack onUndo={undo} />}
    </div>
  );
}

function Snack({ onUndo }: { onUndo: () => void }) {
  return <div className="s3-snack" role="status">Binned · <button onClick={onUndo}>Undo</button> <kbd className="s3-kb">Z</kbd></div>;
}
