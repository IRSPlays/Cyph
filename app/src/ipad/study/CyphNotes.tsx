/* Cyph's notes: one note per chapter, written by Cyph from everything imported for it (lectures, worksheets, slides).
   Chapter cards first; a card opens the revision guide with every chapter listed beside it
   (docs/mockups/study3/notes-notebook-options.html, notes 1 and 2). He reads it, asks Cyph about it, or edits it; his edits are kept, and later imports are added as a new section. */
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { studyChapters } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { Chapter, ChapterNote } from "../../lib/types";
import { errText, Rich } from "../kit";
import "./shelf.css";

const bySubject = (chapters: Chapter[]) => [...new Set(chapters.map((c) => c.subject))].map((name) => ({ name, color: chapters.find((c) => c.subject === name)!.color, rows: chapters.filter((c) => c.subject === name) }));
const tint = (c: string) => ({ "--c": c }) as React.CSSProperties;
const count = (n: number) => `${n} import${n === 1 ? "" : "s"}`;

/** The chapter view: a card per chapter with its first lines. The subject's colour is a dot by its name. */
export function ChapterCards({ chapters, onOpen }: { chapters: Chapter[]; onOpen: (id: string) => void }) {
  if (!chapters.length) return <p className="ip-small">Import a PDF or slides into a subject, and Cyph writes one note per chapter from them here.</p>;
  return (
    <div className="chn-shelf">
      {bySubject(chapters).map((s) => (
        <section key={s.name} aria-label={s.name} style={tint(s.color)}>
          <h3 className="chn-sub"><i aria-hidden="true" />{s.name}</h3>
          <div className="chn-grid">
            {s.rows.map((c) => {
              const busy = c.state === "queued" || c.state === "writing";
              return (
              <button key={c.topic_id} className={"chn-card" + (c.ready ? "" : " wait")} onClick={() => onOpen(c.topic_id)}>
                <b>{c.topic}</b>
                {busy && <span className={"chn-state " + c.state}>{c.state === "queued" ? "Queued" : "Writing…"}</span>}
                <p>{c.ready ? c.first : busy ? "Cyph is writing this from your imports." : "This one is not written yet. Open it and Cyph writes it from your imports."}</p>
                <small>{count(c.sources)}{c.edited && <em>edited by you</em>}</small>
              </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The revision guide's chapter list, so he moves between chapters without going back. */
export function ChapterIndex({ chapters, open, onOpen }: { chapters: Chapter[]; open: string; onOpen: (id: string) => void }) {
  return (
    <nav className="chn-toc" aria-label="Chapters">
      {bySubject(chapters).map((s) => (
        <section key={s.name} style={tint(s.color)}>
          <h4 className="chn-sub"><i aria-hidden="true" />{s.name}</h4>
          {s.rows.map((c) => <button key={c.topic_id} className={c.topic_id === open ? "on" : ""} aria-current={c.topic_id === open ? "page" : undefined} onClick={() => onOpen(c.topic_id)}>{c.topic}</button>)}
        </section>
      ))}
    </nav>
  );
}

/** Ask the server again only while Cyph is writing; a failed or empty chapter waits for him. */
export const keepPolling = (state: ChapterNote["state"]) => state === "writing" || state === "queued";

/** One chapter, set like a printed revision guide. Only the page scrolls; its buttons stay put. `index` sits on its left. */
export function ChapterView({ note, onSave, onAsk, onBack, onRetry, index, color }: { note: ChapterNote; onSave: (body: string) => Promise<void>; onAsk: () => void; onBack: () => void; onRetry?: () => void; index?: React.ReactNode; color?: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.body);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!editing) setText(note.body); }, [note.body, editing]);
  const save = async () => { setBusy(true); try { await onSave(text); setEditing(false); } finally { setBusy(false); } };
  return (
    <div className="chn-guide" style={color ? tint(color) : undefined}>
      <div className="ip-row2">
        {!editing && <button className="ip-chip sm" onClick={onBack}>‹ All chapters</button>}
        <span className="ip-sp" />
        {note.state === "ready" && !editing && <><button className="ip-chip sm" onClick={() => setEditing(true)}>Edit</button><button className="ip-chip sm go" onClick={onAsk}>Ask Cyph</button></>}
        {editing && <><button className="ip-chip sm" disabled={busy} onClick={() => setEditing(false)}>Cancel</button><button className="ip-chip sm go" disabled={busy} onClick={() => void save()}>Save</button></>}
      </div>
      <div className="chn-body">
        {!editing && index}{/* leaving a chapter mid-edit would drop the edit: Save or Cancel first */}
        <article className="chn-page" key={note.topic_id}>
          <h2>{note.topic}</h2>
          {note.sources.length > 0 && <p className="chn-src">Written from {note.sources.join(", ")}{note.edited ? ". Edited by you; new imports are added at the end." : ""}</p>}
          {note.state === "queued"
            ? <p className="chn-src"><span className="ip-spin" /> Queued. Cyph writes this after the chapters before it.</p>
            : note.state === "writing"
            ? <p className="chn-src"><span className="ip-spin" /> Loading notes…</p>
            : note.state === "failed"
              ? <div className="chn-err">{note.error || "Cyph could not write this chapter just now."} {onRetry && <button onClick={onRetry}>Try again</button>}</div>
            : note.state === "empty"
              ? <p className="chn-src">Nothing imported for this chapter yet. Import a PDF or slides and file it here.</p>
            : editing
              ? <textarea className="chn-edit" value={text} onChange={(e) => setText(e.target.value)} aria-label={`Edit ${note.topic}`} />
              : <div className="ip-rd"><Rich text={note.body} /></div>}
        </article>
      </div>
    </div>
  );
}

export function CyphNotes({ subject, onAsk }: { subject?: string; onAsk?: (topic: string) => void }) {
  const list = useResource(studyChapters(subject));
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<ChapterNote | null>(null);
  const [retryAt, setRetryAt] = useState(0);              // bumped by "Try again": the next load asks Cyph to write it again
  useEffect(() => {
    setNote(null);
    if (!open) return;
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = (retry = false) => api.studyChapter(open, retry).then((n) => { if (!live) return; setNote(n); if (keepPolling(n.state)) t = setTimeout(() => load(), 3000); })
      .catch((e) => { if (live) { toast(errText(e)); setOpen(null); } });
    void load(retryAt > 0);
    return () => { live = false; if (t) clearTimeout(t); };
  }, [open, retryAt]);
  const go = (id: string | null) => { setRetryAt(0); setOpen(id); };
  if (open) {
    const row = list.data?.find((c) => c.topic_id === open);
    const shown: ChapterNote = note ?? { topic_id: open, topic: row?.topic ?? "", state: "writing", body: "", edited: false, sources: [], updated: null };     // the page stays put while it loads
    return (
      <ChapterView key={open} note={shown} color={row?.color} onBack={() => go(null)} onAsk={() => onAsk?.(shown.topic)} onRetry={() => setRetryAt(Date.now())}
        index={<ChapterIndex chapters={list.data ?? []} open={open} onOpen={go} />}
        onSave={async (body) => { try { setNote(await api.studyChapterEdit(open, body)); toast("Saved."); invalidate("study"); } catch (e) { toast(errText(e)); throw e; } }} />
    );
  }
  if (!list.ready) return <span className="ip-spin" />;
  if (list.error && !list.data) return <div className="ip-err">Could not load Cyph's notes. <button className="ip-chip sm" onClick={() => void list.refresh()}>Try again</button></div>;
  return <ChapterCards chapters={list.data ?? []} onOpen={go} />;
}
