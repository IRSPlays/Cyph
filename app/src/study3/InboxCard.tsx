import "./study3.css";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { inboxCurrent, studyLibrary } from "../lib/resources";
import { invalidate, useResource } from "../lib/store";
import { flowLine, undoLine } from "../lib/study3";
import { toast } from "../lib/toast";
import type { ImportMode, InboxFile, LibSubject } from "../lib/types";
import { CyphSays } from "./CyphSays";
import { Triage } from "./Triage";

const MAX = 25 * 1024 * 1024;
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const BY_EXT: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", txt: "text/plain", pptx: PPTX };
const OK = new Set(Object.values(BY_EXT));
export const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.txt,.pptx," + [...OK].join(",");
const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

/** The file's type, from the extension when the browser gives none (PPTX on Android often has none). "" if unknown. */
export function mimeOf(f: File): string {
  if (f.type && OK.has(f.type)) return f.type;
  return BY_EXT[f.name.split(".").pop()?.toLowerCase() ?? ""] ?? "";
}

async function b64(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Every dropped file goes up as waiting, in order, one request at a time, with no subject: he picks that once for all, or per file. */
export async function uploadAll(files: File[]): Promise<void> {
  for (const f of files) {
    const mime = mimeOf(f);
    if (!mime) { toast(`${f.name}: Cyph reads PDF, slides, photos and text files only.`); continue; }
    if (f.size > MAX) { toast(`${f.name} is over 25 MB. Split it or export a smaller copy.`); continue; }
    try { await api.inboxUpload(f.name, mime, await b64(f)); }
    catch (e) { toast(`${f.name} did not upload: ${errText(e)}`); }
  }
}

const LANES: [ImportMode, string, string][] = [
  ["notes", "Notes / Slides", "Clean notes + flashcards"],
  ["flow", "Flow notebook", "Inkable PDF pages"],
  ["exam", "Graded exam", "Marks & weak spots only"],
  ["board", "Freeform board", "Infinite iPad canvas"],
];

/** The inbox, one file at a time: pick a lane, drop files, pick subject, let Cyph read/import it,
 *  sort or accept cards, and move on. */
export function InboxCard({ showCyph = true, onOpenNotebook, onOpenBoard }: { showCyph?: boolean; onOpenNotebook?: (nbId: string) => void; onOpenBoard?: (boardId: string) => void }) {
  const res = useResource(inboxCurrent());
  const lib = useResource(studyLibrary());
  const [sorting, setSorting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickedMode, setPickedMode] = useState<ImportMode>("notes");
  const q = res.data;
  const cur = q?.current ?? null;
  // nothing pushes "done reading" to every client, so while Cyph reads, look again every 2 s
  const reading = cur?.status === "processing";
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => void res.refresh(), 2000);
    return () => clearInterval(t);
  }, [reading]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); await res.refresh(); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };

  if (res.error && !q) return <div className="s3-fail">Could not reach the inbox. <button className="s3-btn" onClick={() => void res.refresh()}>Retry</button></div>;
  if (!res.ready) return <div className="s3-dim">Loading the inbox…</div>;
  if (sorting) return <Triage subject={sorting} onDone={() => setSorting(null)} />;

  const more = q && q.queued > 0 ? <p className="s3-dim s3-more">{q.queued} more waiting</p> : null;
  let body;
  if (!cur) body = <Drop busy={busy} mode={pickedMode} onMode={setPickedMode} onFiles={(fs) => run(() => uploadAll(fs))} doneToday={q?.done_today ?? 0} />;
  else if (cur.status === "waiting") body = <Waiting key={cur.id} f={cur} initialMode={pickedMode} more={q?.queued ?? 0} subjects={lib.data ?? []} busy={busy} onFile={(s, t, mode) => run(() => api.sourceFile(cur.id, s, t, mode === "flow", mode))}
    onFileAll={(s, t) => run(async () => { const r = await api.inboxFileAll(s, t); toast(`Reading ${r.filed} file${r.filed === 1 ? "" : "s"} as ${lib.data?.find((x) => x.id === s)?.name ?? s}.`); })} onUndo={() => run(async () => { const r = await api.sourceDelete(cur.id); toast(undoLine(r.kept_notebook)); })} />;
  else if (cur.status === "processing") body = (
    <div className="s3-card s3-inbox">
      <p className="s3-dim">{cur.title} · {cur.subject}</p>
      {showCyph ? <CyphSays layout="panel" mood="think" text="Cyph is reading… I'm checking it against the syllabus and drafting cards." replies={[]} /> : <p className="s3-h3">Cyph is reading…</p>}
    </div>
  );
  else if (cur.status === "failed") body = (
    <div className="s3-card s3-inbox">
      <p className="s3-dim">{cur.title}</p>
      <p className="s3-fail">{cur.error || "Cyph could not read this file."}</p>
      <div className="s3-row"><button className="s3-btn s3-main" disabled={busy} onClick={() => run(() => api.studyRetry(cur.id))}>Retry</button><button className="s3-btn" disabled={busy} onClick={() => run(async () => { const r = await api.sourceDelete(cur.id); toast(undoLine(r.kept_notebook)); })}>Remove it</button></div>
    </div>
  );
  else body = <Receipt f={cur} more={q?.queued ?? 0} busy={busy} onSort={() => setSorting(cur.subject_id ?? "")}
    onOpenNotebook={onOpenNotebook} onOpenBoard={onOpenBoard}
    onAcceptAll={() => run(async () => { const r = await api.studyApproveAll(cur.subject_id ?? undefined, cur.id); invalidate("study"); toast(`Accepted ${r.approved} card${r.approved === 1 ? "" : "s"}.`); })}
    onDone={() => run(() => api.sourceDone(cur.id))} onDoneAll={() => run(() => api.inboxDoneAll())} />;
  return <div className="s3-inboxwrap">{body}{more}</div>;
}

function Drop({ busy, mode, onMode, onFiles, doneToday }: { busy: boolean; mode: ImportMode; onMode: (m: ImportMode) => void; onFiles: (f: File[]) => void; doneToday: number }) {
  const pick = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const accept = mode === "flow" || mode === "board" ? ".pdf,application/pdf" : ACCEPT;
  const activeLane = LANES.find(([m]) => m === mode) ?? LANES[0];
  return (
    <div
      className={"s3-drop" + (over ? " s3-over" : "")}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...e.dataTransfer.files]); }}
    >
      <p className="s3-h3">Import Station · choose what you're bringing in</p>
      <div className="s3-modes" role="radiogroup" aria-label="Import lane" style={{ width: "100%", maxWidth: 640 }}>
        {LANES.map(([m, label, sub]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={"s3-mode" + (mode === m ? " s3-on" : "")} onClick={() => onMode(m)}>
            <b>{label}</b>
            <small>{sub}</small>
          </button>
        ))}
      </div>
      <p className="s3-dim">Drop files here, or pick them below.{doneToday ? ` ${doneToday} done today.` : ""}</p>
      <button className="s3-btn s3-main" disabled={busy} onClick={() => pick.current?.click()}>
        {busy ? "Uploading…" : `Choose files for ${activeLane[1]}`}
      </button>
      <input ref={pick} type="file" multiple accept={accept} hidden aria-label="Choose files to add" onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
    </div>
  );
}

function Waiting({ f, initialMode, more, subjects, busy, onFile, onFileAll, onUndo }: { f: InboxFile; initialMode: ImportMode; more: number; subjects: LibSubject[]; busy: boolean; onFile: (subject: string, topic?: string, mode?: ImportMode) => void; onFileAll: (subject: string, topic?: string) => void; onUndo: () => void }) {
  const [sid, setSid] = useState<string>("");
  const [tid, setTid] = useState<string>("");
  const isPdf = f.kind === "pdf" || f.title.toLowerCase().endsWith(".pdf");
  const isPhoto = f.kind === "photo";
  const modes: [ImportMode, string, string][] = isPdf
    ? LANES
    : isPhoto
      ? [["notes", "Notes / Photo", "Clean notes + cards"], ["exam", "Graded exam", "Weak spots only"]]
      : [];
  const [mode, setMode] = useState<ImportMode>(() => (modes.some(([m]) => m === initialMode) ? initialMode : "notes"));
  const s = subjects.find((x) => x.id === sid);
  const topics = s ? [...(s.upper ?? s.topics), ...(s.lower ?? [])] : [];
  const cta = mode === "flow" ? "Import pages" : mode === "board" ? "Open in Freeform" : mode === "exam" ? "Analyse exam" : "Read it";
  return (
    <div className="s3-card s3-inbox">
      <p className="s3-dim">Next file</p>
      <p className="s3-h3 s3-fname">{f.title}</p>
      <div className="s3-row s3-between"><p>Which subject?</p><button className="s3-btn" disabled={busy} onClick={onUndo}>Undo</button></div>
      <div className="s3-chips" role="radiogroup" aria-label="Subject">
        {subjects.map((x) => (
          <button key={x.id} role="radio" aria-checked={sid === x.id} className={"s3-chip" + (sid === x.id ? " s3-on" : "")} style={{ ["--c" as string]: x.color }} onClick={() => { setSid(x.id); setTid(""); }}>{x.name}</button>
        ))}
      </div>
      {s && (
        <label className="s3-pick">Topic (optional)
          <select value={tid} onChange={(e) => setTid(e.target.value)}>
            <option value="">Let Cyph sort it</option>
            {topics.map((t) => <option key={t.id} value={t.id}>{t.name}{(s.lower ?? []).some((l) => l.id === t.id) ? " (lower sec)" : ""}</option>)}
          </select>
        </label>
      )}
      {modes.length > 0 && (
        <div className="s3-modes" role="radiogroup" aria-label="Import lane">
          {modes.map(([m, label, sub]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={"s3-mode" + (mode === m ? " s3-on" : "")} onClick={() => setMode(m)}>
              <b>{label}</b>
              <small>{sub}</small>
            </button>
          ))}
        </div>
      )}
      <div className="s3-row">
        <button className="s3-go" disabled={!sid || busy} onClick={() => onFile(sid, tid || undefined, mode)}>{cta}</button>
        {more > 0 && mode === "notes" && <button className="s3-btn" disabled={!sid || busy} onClick={() => onFileAll(sid, tid || undefined)}>Read all {more + 1}{s ? ` as ${s.name}` : ""}</button>}
        {!sid && <span className="s3-dim">Pick a subject first</span>}
      </div>
    </div>
  );
}

function Receipt({ f, more, busy, onSort, onOpenNotebook, onOpenBoard, onAcceptAll, onDone, onDoneAll }: { f: InboxFile; more: number; busy: boolean; onSort: () => void; onOpenNotebook?: (nbId: string) => void; onOpenBoard?: (boardId: string) => void; onAcceptAll: () => void; onDone: () => void; onDoneAll: () => void }) {
  const r = f.receipt ?? { summary: "", drafts: 0, questions: 0, topic: "", missing: [] };
  const line = r.notebook
    ? [r.topic || f.subject, flowLine(r.notebook.pages)].filter(Boolean).join(" · ")
    : r.board
      ? [f.subject, `${r.board.pages} page${r.board.pages === 1 ? "" : "s"} on board`].filter(Boolean).join(" · ")
      : r.exam
        ? [f.subject, r.exam.score != null && r.exam.max != null ? `${r.exam.score}/${r.exam.max}` : "", `${r.exam.mistakes} weak spot${r.exam.mistakes === 1 ? "" : "s"} logged`, r.questions ? `${r.questions} question${r.questions === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")
        : [r.topic || f.subject, `${r.drafts} draft card${r.drafts === 1 ? "" : "s"}`, `${r.questions} question${r.questions === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
  return (
    <div className="s3-card s3-inbox">
      <p className="s3-dim">{f.title} · {r.exam ? "exam analysed" : r.board ? "board ready" : "read"}</p>
      <p className="s3-h3">{line}</p>
      {r.summary && <p className="s3-why">{r.summary}</p>}
      {r.exam && r.exam.weak_topics.length > 0 && (
        <div className="s3-chips">{r.exam.weak_topics.map((t) => <span key={t} className="s3-chip s3-on">{t}</span>)}</div>
      )}
      {r.missing.length > 0 && (
        <div className="s3-missing"><p className="s3-dim">Not in your notes yet</p><ul>{r.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>
      )}
      <div className="s3-row">
        {r.notebook && onOpenNotebook && <button className="s3-go" disabled={busy} onClick={() => onOpenNotebook(r.notebook!.id)}>Open notebook</button>}
        {r.board && onOpenBoard && <button className="s3-go" disabled={busy} onClick={() => onOpenBoard(r.board!.id)}>Open board</button>}
        {r.drafts > 0 && <button className="s3-go" disabled={busy} onClick={onAcceptAll}>Accept all {r.drafts} card{r.drafts === 1 ? "" : "s"}</button>}
        {r.drafts > 0 && <button className="s3-btn" disabled={busy} onClick={onSort}>Sort cards</button>}
        <button className={"s3-btn" + (r.drafts || r.notebook || r.board ? "" : " s3-main")} disabled={busy} onClick={onDone}>Done, next file</button>
        {more > 0 && <button className="s3-btn" disabled={busy} onClick={onDoneAll} title="Their draft cards wait in Drafts">Done with every read file</button>}
      </div>
    </div>
  );
}
