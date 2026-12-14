/* Cyph's notes: one note per chapter, written by Cyph from everything imported for it (lectures, worksheets, slides).
   He reads it, asks Cyph about it, or edits it; his edits are kept, and later imports are added as a new section. */
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { studyChapters } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { Chapter, ChapterNote } from "../../lib/types";
import { errText, Rich } from "../kit";
import "./shelf.css";

export function ChapterList({ chapters, onOpen }: { chapters: Chapter[]; onOpen: (id: string) => void }) {
  if (!chapters.length) return <p className="ip-small">Import a PDF or slides into a subject, and Cyph writes one note per chapter from them here.</p>;
  const subjects = [...new Set(chapters.map((c) => c.subject))];
  return (
    <div className="ip-col" style={{ gap: 18 }}>
      {subjects.map((s) => (
        <section key={s} aria-label={s}>
          <h3 className="ip-lbl">{s}</h3>
          <div className="ip-chlist">
            {chapters.filter((c) => c.subject === s).map((c) => (
              <button key={c.topic_id} className="ip-chrow" style={{ "--c": c.color } as React.CSSProperties} onClick={() => onOpen(c.topic_id)}>
                <i aria-hidden="true" />
                <span>{c.topic}<small>{c.ready ? `from ${c.sources} import${c.sources === 1 ? "" : "s"}${c.edited ? " · edited by you" : ""}` : "not written yet: open it and Cyph writes it"}</small></span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Ask the server again only while Cyph is writing; a failed or empty chapter waits for him. */
export const keepPolling = (state: ChapterNote["state"]) => state === "writing";

export function ChapterView({ note, onSave, onAsk, onBack, onRetry }: { note: ChapterNote; onSave: (body: string) => Promise<void>; onAsk: () => void; onBack: () => void; onRetry?: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.body);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!editing) setText(note.body); }, [note.body, editing]);
  const save = async () => { setBusy(true); try { await onSave(text); setEditing(false); } finally { setBusy(false); } };
  return (
    <article className="ip-card ip-chapter">
      <div className="ip-row2">
        <button className="ip-chip sm" onClick={onBack}>‹ Chapters</button>
        <span className="ip-sp" />
        {note.state === "ready" && !editing && <><button className="ip-chip sm" onClick={onAsk}>Ask Cyph</button><button className="ip-chip sm" onClick={() => setEditing(true)}>Edit</button></>}
        {editing && <><button className="ip-chip sm" disabled={busy} onClick={() => setEditing(false)}>Cancel</button><button className="ip-chip sm go" disabled={busy} onClick={() => void save()}>Save</button></>}
      </div>
      <p className="ip-small">Written from {note.sources.join(", ")}{note.edited ? " · edited by you; new imports are added at the end" : ""}</p>
      {note.state === "writing"
        ? <div className="ip-row2"><span className="ip-spin" /><p className="ip-small">Cyph is writing this chapter from your imports. It takes about a minute.</p></div>
        : note.state === "failed"
          ? <div className="ip-err">{note.error || "Cyph could not write this chapter just now."} {onRetry && <button className="ip-chip sm" onClick={onRetry}>Try again</button>}</div>
        : note.state === "empty"
          ? <p className="ip-small">Nothing imported for this chapter yet. Import a PDF or slides and file it here.</p>
        : editing
          ? <textarea className="ip-in ip-chedit" value={text} onChange={(e) => setText(e.target.value)} aria-label={`Edit ${note.topic}`} />
          : <div className="ip-rd"><Rich text={note.body} /></div>}
    </article>
  );
}

export function CyphNotes({ subject, onAsk }: { subject?: string; onAsk?: (topic: string) => void }) {
  const list = useResource(studyChapters(subject));
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<ChapterNote | null>(null);
  const [retryAt, setRetryAt] = useState(0);              // bumped by "Try again": the next load asks Cyph to write it again
  useEffect(() => {
    if (!open) { setNote(null); return; }
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = (retry = false) => api.studyChapter(open, retry).then((n) => { if (!live) return; setNote(n); if (keepPolling(n.state)) t = setTimeout(() => load(), 3000); })
      .catch((e) => { if (live) { toast(errText(e)); setOpen(null); } });
    void load(retryAt > 0);
    return () => { live = false; if (t) clearTimeout(t); };
  }, [open, retryAt]);
  if (open) return note ? (
    <ChapterView note={note} onBack={() => { setOpen(null); setRetryAt(0); }} onAsk={() => onAsk?.(note.topic)} onRetry={() => setRetryAt(Date.now())}
      onSave={async (body) => { try { setNote(await api.studyChapterEdit(note.topic_id, body)); toast("Saved."); invalidate("study"); } catch (e) { toast(errText(e)); throw e; } }} />
  ) : <span className="ip-spin" />;
  if (!list.ready) return <span className="ip-spin" />;
  if (list.error && !list.data) return <div className="ip-err">Could not load Cyph's notes. <button className="ip-chip sm" onClick={() => void list.refresh()}>Try again</button></div>;
  return <ChapterList chapters={list.data ?? []} onOpen={setOpen} />;
}
