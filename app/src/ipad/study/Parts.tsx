/* The rest of Study on the iPad: inbox, library, notes and imports, cards, the hint tutor, practice and past papers,
   tests, and the side column (weak topics, topics, recent marks). Same server and data as the PC and the phone. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { MAX_PICS, toPic } from "../../lib/pics";
import { studyAttempts, studyCards, studyDue, studyInbox, studyLibrary, studyNotes, studySources, studyToday, studyTopic, studyTopics } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import { errorLine } from "../../lib/types";
import type { InboxItem, LibSubject, Pic, StudyCard, StudyHint, StudyMarked, StudyNote, StudyOutputs, StudyQuestion, StudySource, StudyToday } from "../../lib/types";
import { CardImage, CardImagePicker } from "../../study3/CardImage";
import { StuckCards } from "../../study3/StuckCards";
import { Merged } from "./Merged";
import { b64, errText, Failed, Icon, Rich, Seg, Sheet, Str, useTwice } from "../kit";
import { Board, Notebooks } from "./Ink";
import { AskCyph } from "./Lesson";

type Sub = { id: string; name: string; color?: string };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const short = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const daysTo = (d: string) => Math.round((new Date(d + "T00:00:00").getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
async function fileData(f: File) { const img = f.type.startsWith("image/"); return { mime: img ? "image/jpeg" : f.type || "application/pdf", data: img ? (await toPic(f)).data : await b64(f) }; }
const pasteTitle = (t: string) => { const l = t.trim().split("\n")[0].trim(); if (!l) return "Pasted text"; if (l.length <= 40) return l; const c = l.slice(0, 40); return (c.includes(" ") ? c.slice(0, c.lastIndexOf(" ")) : c) + "…"; };

/* ------------------------------------------------------------------------------------------------ inbox */
export function Inbox({ subjects }: { subjects: Sub[] }) {
  const inbox = useResource(studyInbox());
  const file = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [armed, twice] = useTwice();
  const items: InboxItem[] = inbox.data ?? [];
  useEffect(() => { if (!items.some((i) => i.status === "processing")) return; const t = setInterval(() => void inbox.refresh(), 3000); return () => clearInterval(t); }, [items, inbox]);
  const upload = async (fs: FileList | File[] | null) => {
    if (!fs?.length) return;
    setBusy(true);
    try { for (const f of Array.from(fs)) await api.studyInboxAdd({ title: f.name.replace(/\.[^.]+$/, ""), ...(await fileData(f)) }); toast("In. Cyph is reading it."); void inbox.refresh(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const paste = async () => { if (!text.trim()) return; setBusy(true); try { await api.studyInboxAdd({ title: pasteTitle(text), mime: "text/plain", text }); setText(""); toast("In. Cyph is reading it."); void inbox.refresh(); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  const move = async (id: string, s: string) => { if (!s) return; try { await api.studyMoveSource(id, s); void inbox.refresh(); toast("Moved."); } catch (e) { toast(errText(e)); } };
  const undo = async (id: string) => { try { await api.studyDeleteSource(id); void inbox.refresh(); toast("Undone. All of it removed."); } catch (e) { toast(errText(e)); } };
  const cards = items.reduce((n, i) => n + i.cards, 0), qs = items.reduce((n, i) => n + i.questions, 0);
  return (
    <div className="ip-sgrid">
      <div className="ip-card ip-scroll ip-rise">
        <div className={"ip-drop" + (over ? " over" : "")} role="button" tabIndex={0} onClick={() => file.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files); }}>
          {busy ? <><span className="ip-spin" /> Uploading…</> : over ? "Let go." : <>Drop PDFs or photos here, or tap to choose<br /><small>Cyph reads it, files it under a subject, and makes cards and questions</small></>}
        </div>
        <div className="ip-row2" style={{ margin: "12px 0" }}>
          <button className="ip-chip go" disabled={busy} onClick={() => cam.current?.click()}><Icon k="photo" size={14} /> Snap a page</button>
          <button className="ip-chip" disabled={busy} onClick={() => file.current?.click()}><Icon k="pdf" size={14} /> PDF or photos</button>
        </div>
        <input ref={file} type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        <textarea className="ip-in" placeholder="…or paste text" value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 64 }} />
        {text.trim() && <button className="ip-chip go sm" style={{ marginTop: 8 }} disabled={busy} onClick={() => void paste()}>Add the text</button>}
        <Failed res={inbox} />
        <div className="ip-rows" style={{ marginTop: 10 }}>
          {items.map((it) => (
            <div key={it.id} className="ip-item" style={it.status === "processing" ? { opacity: 0.7 } : undefined}>
              <div className="ic">{it.status === "processing" ? <span className="ip-spin" /> : it.kind === "pdf" ? "PDF" : it.kind === "photo" ? "IMG" : "TXT"}</div>
              <div><b style={{ fontWeight: 500 }}>{it.title}</b><small style={it.status === "failed" ? { color: "var(--co)" } : undefined}>{it.status === "processing" ? "Reading, about a minute" : it.status === "failed" ? `Could not read it: ${it.error || "unknown"}. Undo and try a clearer picture.` : `${it.subject || "?"}${it.topic ? " · " + it.topic : ""} · ${plural(it.cards, "card")}, ${plural(it.questions, "question")}`}</small></div>
              <div className="ip-row2" style={{ flexWrap: "nowrap" }}>
                {it.status === "ready" && <select className="ip-in" style={{ width: 150, padding: "6px 10px", fontSize: 12 }} value="" onChange={(e) => void move(it.id, e.target.value)} aria-label="wrong subject"><option value="">Wrong subject?</option>{subjects.filter((s) => s.id !== it.subject_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
                {it.status !== "processing" && <button className="ip-chip sm co" onClick={() => twice(it.id, () => void undo(it.id))}>{armed === it.id ? "Sure?" : "Undo"}</button>}
              </div>
            </div>
          ))}
        </div>
        {inbox.data && !items.length && <p className="ip-say" style={{ marginTop: 12 }}>Nothing yet. Drop a worksheet in.</p>}
      </div>
      <div className="ip-card ip-rise">
        <div className="ip-lbl">Made today</div>
        <p className="ip-say">{plural(cards, "card")} and {plural(qs, "question")} from {plural(items.length, "file")}.</p>
        <p className="ip-small" style={{ marginTop: 8 }}>They join your sessions from tomorrow, weakest topics first.</p>
        <p className="ip-small" style={{ marginTop: 8 }}>Bad card or question? Flag it when you meet it in a session and I'll bin it.</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ library */
export function Library({ open, setOpen, start, subject }: { open?: string; setOpen: (id?: string) => void; start: (kind?: string, topic?: string) => void; subject?: string }) {
  const lib = useResource(studyLibrary());
  const data: LibSubject[] = lib.data ?? [];
  const subj = data.find((s) => s.topics.some((t) => t.id === open)) ?? data.find((s) => s.id === subject) ?? data[0];
  const topic = subj?.topics.find((t) => t.id === open) ?? subj?.topics[0];
  const [cy, setCy] = useState(false);
  useEffect(() => setCy(false), [topic?.id]);
  return (
    <div className={"ip-libgrid" + (cy ? " focus" : "")}>
      <div className="ip-card ip-scroll ip-rise">
        <Failed res={lib} />
        {data.map((s) => (
          <div key={s.id} style={{ marginBottom: 14 }}>
            <div className="ip-lbl" style={{ color: s.color }}><i style={{ width: 8, height: 8, borderRadius: 9, background: s.color }} />{s.name}<span className="ip-sp" /><Str s={s.label} /></div>
            <div className="ip-list">{s.topics.map((t) => <button key={t.id} className={t.id === topic?.id ? "on" : ""} onClick={() => setOpen(t.id)}><span>{t.name}<small>{plural(t.cards, "card")} · {plural(t.questions, "question")}</small></span><Str s={t.label} /></button>)}</div>
            {!s.topics.length && <p className="ip-small">No topics yet.</p>}
          </div>
        ))}
        {lib.data && !data.length && <p className="ip-say">Nothing filed yet. Drop a worksheet in the inbox.</p>}
      </div>
      {topic ? <TopicPane key={topic.id} id={topic.id} subject={subj!.id} start={start} cy={cy} setCy={setCy} /> : <div />}
    </div>
  );
}

type TTab = "notes" | "cards" | "questions" | "pages" | "board";
function TopicPane({ id, subject, start, cy, setCy }: { id: string; subject: string; start: (kind?: string, topic?: string) => void; cy: boolean; setCy: (b: boolean) => void }) {
  const t = useResource(studyTopic(id));
  const [tab, setTab] = useState<TTab>("notes");
  const [note, setNote] = useState<string | null>(null);
  const d = t.data;
  if (!d) return <div className="ip-card"><Failed res={t} />{!t.error && <span className="ip-spin" />}</div>;
  const today = new Date().toISOString().slice(0, 10);
  const nid = note ?? d.notes[0]?.id;
  return (
    <div className="ip-topic ip-rise">
      <div className="ip-card ip-col" style={{ minHeight: 0 }}>
        <div className="ip-row2" style={{ alignItems: "flex-end" }}>
          <div><p className="ip-small">{d.subject}</p><h3 className="ip-say" style={{ fontSize: 34, fontStyle: "normal" }}>{d.name}</h3></div>
          <span className="ip-sp" /><Str s={d.label} />
        </div>
        <Seg items={[["notes", "Notes"], ["cards", plural(d.card_list.length, "card")], ["questions", plural(d.question_list.length, "question")], ["pages", "My pages"], ["board", "Board"]]} value={tab} onChange={setTab} />
        <div className="ip-scroll" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          {tab === "notes" && (d.notes.length ? <>
            {d.notes.length > 1 && <div className="ip-row2" style={{ marginBottom: 8 }}>{d.notes.map((n) => <button key={n.id} className={"ip-chip sm" + (n.id === nid ? " on" : "")} onClick={() => setNote(n.id)}>{n.title}</button>)}</div>}
            {nid && <NoteView key={nid} id={nid} onGone={() => { setNote(null); void t.refresh(); }} />}
          </> : <p className="ip-small">No notes on this topic yet. Drop a worksheet in the inbox.</p>)}
          {tab === "cards" && <div className="ip-rows">{d.card_list.map((c) => <div key={c.id} className="ip-due"><span><Rich text={c.front} inline /></span><span>{c.state === "approved" ? `due ${c.due}` : c.state}</span></div>)}{!d.card_list.length && <p className="ip-small">No cards yet.</p>}</div>}
          {tab === "questions" && <div className="ip-rows">{d.question_list.map((q) => <div key={q.id} className="ip-due"><span>{q.origin === "cyph" ? "made by Cyph · " : q.ref ? q.ref + " · " : ""}<Rich text={q.text} inline /></span><span>{plural(q.marks, "mark")}</span></div>)}{!d.question_list.length && <p className="ip-small">No questions yet.</p>}</div>}
          {tab === "pages" && <Notebooks subject={subject} />}
          {tab === "board" && <Board subject={subject} />}
        </div>
      </div>
      {cy ? <AskCyph key={id} subject={d.subject} topic={d.name} seed={`Show me ${d.name}`} onClose={() => setCy(false)} />
        : (
          <div className="ip-card ip-tside">
            <div className="ip-row2">
              <button className="ip-chip go" onClick={() => setCy(true)}>I forgot this · show me</button>
              <button className="ip-chip" onClick={() => start("topic", id)}>Practise this now</button>
              <span className="ip-sp" />
              <span className="ip-small">{d.card_list.filter((c) => c.state === "approved" && c.due <= today).length} cards due · {plural(d.question_list.length, "question")}</span>
            </div>
            {(d.record || d.slip || errorLine(d.errors)) && <p className="ip-small" style={{ marginTop: 10, ...(d.label === "weak" ? { color: "var(--co)" } : {}) }}>{d.record}{d.slip ? ` Usual slip: ${d.slip}.` : ""}{errorLine(d.errors) ? ` Where marks went: ${errorLine(d.errors)}.` : ""}</p>}
            {d.why && <p className="ip-small" style={{ marginTop: 6 }}>{d.why}</p>}
            {d.rules.length > 0 && <div style={{ marginTop: 8 }}><div className="ip-lbl" style={{ marginBottom: 4 }}>What I learned about you here</div>{d.rules.map((r, i) => <p key={i} className="ip-small">· {r}</p>)}</div>}
          </div>
        )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ notes and imports */
export function NoteView({ id, onGone }: { id: string; onGone: () => void }) {
  const [note, setNote] = useState<StudyNote | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [topic, setTopic] = useState("");
  const [armed, twice] = useTwice();
  useEffect(() => { void api.studyNote(id).then((n) => { setNote(n); setTitle(n.title); setBody(n.body); setTopic(n.topic ?? ""); setEditing(false); }).catch((e) => toast(errText(e))); }, [id]);
  if (!note) return <span className="ip-spin" />;
  const save = async () => { try { const n = await api.studyEditNote(id, { title, body, topic }); setNote(n); setEditing(false); toast("Saved."); } catch (e) { toast(errText(e)); } };
  const draft = async () => { try { const r = await api.studyDraftCards({ note_id: id }); toast(`${plural(r.cards.length, "draft card")}. Approve them in Cards.`); } catch (e) { toast(errText(e)); } };
  const del = async () => { try { await api.studyDeleteNote(id); toast("Note deleted."); onGone(); } catch (e) { toast(errText(e)); } };
  return (
    <div className="ip-col" style={{ flex: 1, minHeight: 0 }}>
      <div className="ip-row2">
        {editing ? <><button className="ip-chip go sm" onClick={() => void save()}>Save</button><button className="ip-chip sm" onClick={() => { setEditing(false); setTitle(note.title); setBody(note.body); setTopic(note.topic ?? ""); }}>Cancel</button></>
          : <button className="ip-chip sm" onClick={() => setEditing(true)}><Icon k="pen" size={13} /> Edit</button>}
        <button className="ip-chip sm" onClick={() => void draft()}>Make cards</button>
        <span className="ip-sp" />
        <button className="ip-chip sm co" onClick={() => twice("del", () => void del())}>{armed === "del" ? "Delete it?" : "Delete"}</button>
      </div>
      {editing ? (
        <div className="ip-col">
          <input className="ip-in" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="title" />
          <input className="ip-in" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="topic" aria-label="topic" />
          <textarea className="ip-in" value={body} onChange={(e) => setBody(e.target.value)} aria-label="note text" style={{ minHeight: 360 }} />
        </div>
      ) : (
        <div className="ip-rd"><h2>{note.title}</h2><p className="ip-small" style={{ marginBottom: 10 }}>{note.topic ?? "no topic"} · {note.kind} · {note.updated.slice(0, 10)}</p><Rich text={note.body} /></div>
      )}
    </div>
  );
}

const OUTS: [keyof StudyOutputs | "original", string][] = [["clean_notes", "Notes"], ["summary", "Summary"], ["key_terms", "Key terms"], ["study_guide", "Study guide"], ["likely_questions", "Questions"]];
function SourceView({ source, onGone }: { source: StudySource; onGone: () => void }) {
  const [detail, setDetail] = useState<(StudySource & { outputs: StudyOutputs }) | null>(null);
  const [tab, setTab] = useState<keyof StudyOutputs>("clean_notes");
  const [armed, twice] = useTwice();
  const load = useCallback(() => api.studySource(source.id).then(setDetail).catch(() => setDetail(null)), [source.id]);
  useEffect(() => { void load(); }, [load]);
  const status = detail?.status ?? source.status;
  useEffect(() => { if (status !== "processing") return; const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [status, load]);
  const s = detail ? { ...source, ...detail } : source;
  const o = detail?.outputs ?? {};
  const retry = async () => { try { await api.studyRetry(s.id); await load(); } catch (e) { toast(errText(e)); } };
  const del = async () => { try { await api.studyDeleteSource(s.id); toast("Deleted, with the notes made from it."); onGone(); } catch (e) { toast(errText(e)); } };
  const makeCards = async () => { try { const r = await api.studyDraftCards({ subject: s.subject_id, text: o.clean_notes ?? "" }); toast(`${plural(r.cards.length, "card")} drafted. Approve them in Cards.`); } catch (e) { toast(errText(e)); } };
  const original = async () => {
    const win = window.open("", "_blank");                 // opened inside the tap, or Safari blocks it after the await
    try { const f = await api.studyFile(s.file_id); const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], { type: f.mime })); if (win) win.location.href = url; else window.open(url, "_blank"); }
    catch (e) { win?.close(); toast(errText(e)); }
  };
  const delBtn = <button className="ip-chip sm co" onClick={() => twice("del", () => void del())}>{armed === "del" ? "Delete it and its notes?" : "Delete"}</button>;
  if (s.status !== "ready") {
    const step = s.status === "failed" ? 1 : 1;
    return (
      <div className="ip-col">
        <h3 className="ip-say" style={{ fontStyle: "normal" }}>{s.title}</h3>
        {["Uploaded", "Reading", "Notes ready"].map((x, i) => <div key={x} className="ip-due"><b>{i < step ? "✓ " : `${i + 1} `}{x}</b>{i === step && s.status === "processing" && <span className="ip-spin" />}</div>)}
        {s.status === "failed" && <><p className="ip-small" style={{ color: "var(--co)" }}>{s.error || "That did not work."}</p><button className="ip-chip go sm" onClick={() => void retry()}>Try again</button></>}
        {delBtn}
      </div>
    );
  }
  let body = o[tab] ?? "";
  if (tab === "key_terms" || tab === "likely_questions") {
    try { body = (JSON.parse(body || "[]") as ({ term: string; definition: string } | string)[]).map((x) => (typeof x === "string" ? `- ${x}` : `- **${x.term}**: ${x.definition}`)).join("\n"); } catch { /* plain text */ }
  }
  return (
    <div className="ip-col" style={{ flex: 1, minHeight: 0 }}>
      <div className="ip-row2"><h3 className="ip-say" style={{ fontStyle: "normal", fontSize: 26 }}>{s.title}</h3><span className="ip-sp" /><button className="ip-chip sm" onClick={() => void makeCards()}>Make cards</button><button className="ip-chip sm" onClick={() => void original()}>Original</button>{delBtn}</div>
      <div className="ip-stabs" style={{ marginBottom: 6 }}>{OUTS.map(([k, n]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k as keyof StudyOutputs)}>{n}</button>)}</div>
      <div className="ip-rd ip-scroll"><Rich text={body || "Nothing here."} /></div>
    </div>
  );
}

function ImportSheet({ subject, subjects, onClose, onOpen }: { subject?: string; subjects: Sub[]; onClose: () => void; onOpen: (s: StudySource) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState(subject ?? subjects[0]?.id ?? "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const upload = async (fs: FileList | null) => {
    if (!fs?.length || !target) return;
    setBusy(true);
    try { let last: StudySource | null = null; for (const f of Array.from(fs)) last = await api.studyImport({ subject: target, title: f.name.replace(/\.[^.]+$/, ""), ...(await fileData(f)) }); toast("Uploaded. Cyph is reading it."); if (last) onOpen(last); onClose(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const paste = async () => { if (!text.trim() || !target) return; setBusy(true); try { onOpen(await api.studyImport({ subject: target, title: pasteTitle(text), mime: "text/plain", text })); onClose(); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  return (
    <Sheet onClose={onClose}>
      <h3>Import</h3>
      <p className="ip-small" style={{ marginBottom: 12 }}>A PDF, photos of pages, or pasted text. Cyph writes clean notes, a summary, key terms, a study guide and likely questions.</p>
      <label className="ip-fld"><span>Add to</span><select className="ip-in" value={target} onChange={(e) => setTarget(e.target.value)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div className="ip-drop" style={{ margin: "12px 0" }} role="button" tabIndex={0} onClick={() => file.current?.click()}>{busy ? "Uploading…" : <>Choose a PDF or photos<br /><small>PDF, PNG, JPEG, WebP · up to 25 MB</small></>}</div>
      <button className="ip-chip sm" onClick={() => cam.current?.click()}><Icon k="photo" size={13} /> Take a photo</button>
      <input ref={file} type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => void upload(e.target.files)} />
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void upload(e.target.files)} />
      <textarea className="ip-in" placeholder="…or paste text" value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 70, marginTop: 10 }} />
      <div className="ip-row2" style={{ justifyContent: "flex-end", marginTop: 10 }}><button className="ip-chip" onClick={onClose}>Close</button>{text.trim() && <button className="ip-chip go" disabled={busy} onClick={() => void paste()}>Import text</button>}</div>
    </Sheet>
  );
}

function NewNoteSheet({ subject, subjects, onClose, onMade }: { subject?: string; subjects: Sub[]; onClose: () => void; onMade: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sub, setSub] = useState(subject ?? subjects[0]?.id ?? "");
  const make = async () => { try { const n = await api.studyAddNote({ subject: sub, title: title.trim() || "Untitled", body }); onMade(n.id); onClose(); } catch (e) { toast(errText(e)); } };
  return (
    <Sheet onClose={onClose}>
      <h3>New note</h3>
      <label className="ip-fld"><span>Subject</span><select className="ip-in" value={sub} onChange={(e) => setSub(e.target.value)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <input className="ip-in" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} style={{ margin: "10px 0" }} />
      <textarea className="ip-in" placeholder="Write it. Maths in $…$, chemistry like $\ce{H2O}$." value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 200 }} />
      <div className="ip-row2" style={{ justifyContent: "flex-end", marginTop: 10 }}><button className="ip-chip" onClick={onClose}>Cancel</button><button className="ip-chip go" disabled={!body.trim() || !sub} onClick={() => void make()}>Save</button></div>
    </Sheet>
  );
}

export function Notes({ subject, subjects, openId, setOpenId }: { subject?: string; subjects: Sub[]; openId?: string; setOpenId: (id?: string) => void }) {
  const notes = useResource(studyNotes(subject));
  const sources = useResource(studySources(subject));
  const [source, setSource] = useState<StudySource | null>(null);
  const [filter, setFilter] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ note_id: string; title: string; text: string }[] | null>(null);
  const [sheet, setSheet] = useState<"import" | "note" | null>(null);
  const srcs = sources.data ?? [];
  useEffect(() => { if (!srcs.some((s) => s.status === "processing")) return; const t = setInterval(() => void sources.refresh(), 4000); return () => clearInterval(t); }, [srcs, sources]);
  const list = (notes.data ?? []).filter((n) => !filter || `${n.title} ${n.preview} ${n.topic ?? ""}`.toLowerCase().includes(filter.toLowerCase()));
  const search = async () => { if (!q.trim()) return setHits(null); try { setHits((await api.studySearch(q, subject)).results); } catch (e) { toast(errText(e)); } };
  const open = (id: string) => { setSource(null); setOpenId(id); };
  return (
    <div className="ip-sgrid">
      <div className="ip-card ip-col ip-rise" style={{ minHeight: 0 }}>
        <div className="ip-compose" style={{ borderRadius: 16 }}>
          <span style={{ padding: "9px 0 0 8px", color: "var(--dim)" }}><Icon k="search" size={16} /></span>
          <textarea rows={1} value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setHits(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} placeholder="Search your notes by meaning" aria-label="search notes" />
          {q && <button className="ip-chip sm" onClick={() => void search()}>Search</button>}
        </div>
        {hits ? (
          <div className="ip-scroll ip-rows">
            <div className="ip-lbl" style={{ marginTop: 8 }}>{hits.length ? `${hits.length} found` : "Nothing found"}<span className="ip-sp" /><button className="ip-chip sm" onClick={() => { setHits(null); setQ(""); }}>Clear</button></div>
            {hits.map((h, i) => <button key={i} className="ip-card ip-inner ip-link" style={{ marginBottom: 8, textAlign: "left", width: "100%" }} onClick={() => { open(h.note_id); setHits(null); }}><div className="ip-lbl" style={{ marginBottom: 6 }}>{h.title}</div><Rich text={h.text.slice(0, 260)} /></button>)}
          </div>
        ) : source ? <SourceView key={source.id} source={source} onGone={() => { setSource(null); void sources.refresh(); }} />
          : openId ? <NoteView key={openId} id={openId} onGone={() => { setOpenId(undefined); void notes.refresh(); }} />
          : <div style={{ margin: "auto", textAlign: "center" }}><p className="ip-say">Pick a note or an import.</p><p className="ip-small" style={{ margin: "8px 0 14px" }}>Or bring in a PDF or a photo of a page.</p><div className="ip-row2" style={{ justifyContent: "center" }}><button className="ip-chip go" onClick={() => setSheet("import")}>Import</button><button className="ip-chip" onClick={() => setSheet("note")}>+ Note</button></div></div>}
      </div>
      <div className="ip-card ip-scroll ip-rise">
        <div className="ip-row2" style={{ marginBottom: 10 }}><button className="ip-chip sm go" onClick={() => setSheet("import")}>Import</button><button className="ip-chip sm" onClick={() => setSheet("note")}>+ Note</button></div>
        <input className="ip-in" placeholder="Filter by title" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ marginBottom: 8, padding: "8px 12px" }} />
        <div className="ip-lbl">Notes</div>
        <Failed res={notes} />
        <div className="ip-list">{list.map((n) => <button key={n.id} className={n.id === openId && !source ? "on" : ""} onClick={() => open(n.id)}><span>{n.title}<small>{n.topic ?? (n.kind === "import" ? "import" : "")}</small></span></button>)}</div>
        {notes.data && !list.length && <p className="ip-small">{filter ? "No notes match." : "No notes yet."}</p>}
        <div className="ip-lbl" style={{ marginTop: 14 }}>Imports</div>
        <div className="ip-list">{srcs.map((s) => <button key={s.id} className={source?.id === s.id ? "on" : ""} onClick={() => { setSource(s); setHits(null); }}><span>{s.title}</span><small style={{ color: s.status === "failed" ? "var(--co)" : s.status === "processing" ? "var(--am)" : undefined }}>{s.status === "ready" ? s.kind.toUpperCase() : s.status.toUpperCase()}</small></button>)}</div>
        {sources.data && !srcs.length && <p className="ip-small">Nothing imported yet.</p>}
      </div>
      {sheet === "import" && <ImportSheet subject={subject} subjects={subjects} onClose={() => setSheet(null)} onOpen={(s) => { setSource(s); void sources.refresh(); }} />}
      {sheet === "note" && <NewNoteSheet subject={subject} subjects={subjects} onClose={() => setSheet(null)} onMade={(id) => { open(id); void notes.refresh(); }} />}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ cards */
function ReviewDeck({ subject }: { subject?: string }) {
  const due = useResource(studyDue(subject));
  const [flip, setFlip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const queue = due.data ?? [];
  const card = queue[0];
  const grade = useCallback(async (g: 0 | 1 | 2) => {
    if (!card || busy) return;
    setBusy(true);
    try { const r = await api.studyReview(card.id, (g + 1) as 1 | 2 | 3); if (r.stuck) toast("That one keeps slipping, so I put it aside. Help is at the top of Cards."); setFlip(false); setDone((n) => n + 1); await due.refresh(); } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  }, [card, busy, due]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable]")) return;
      if (e.key === " ") { e.preventDefault(); setFlip((f) => !f); } else if (flip && ["1", "2", "3"].includes(e.key)) void grade((Number(e.key) - 1) as 0 | 1 | 2);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [flip, grade]);
  if (!due.ready) return <span className="ip-spin" />;
  if (due.error && !due.data) return <Failed res={due} />;
  if (!card) return <div style={{ textAlign: "center", padding: 30 }}><p className="ip-say">{done ? `Done for today. ${done} answered.` : "No cards left today. Nice."}</p><p className="ip-small" style={{ marginTop: 8 }}>The next ones come tomorrow.</p></div>;
  return (
    <div style={{ maxWidth: 680, margin: "0 auto", width: "100%" }}>
      <div className="ip-lbl">{done} done<span className="ip-sp" /><b>{queue.length} left{card.topic ? " · " + card.topic : ""}</b></div>
      <div className={"ip-flash" + (flip ? " flip" : "")} onClick={() => setFlip(!flip)} role="button" tabIndex={0} aria-label="flip the card">
        <div><div className="f"><small>QUESTION</small><CardImage imageId={card.image_id} /><Rich text={card.front} /></div><div className="b"><small>ANSWER</small><Rich text={card.back} /></div></div>
      </div>
      <div className="ip-row2" style={{ justifyContent: "center", marginTop: 16 }}>
        {flip ? <><button className="ip-chip co lg" disabled={busy} onClick={() => void grade(0)}>Again</button><button className="ip-chip am lg" disabled={busy} onClick={() => void grade(1)}>Hard</button><button className="ip-chip go lg" disabled={busy} onClick={() => void grade(2)}>Got it</button></>
          : <button className="ip-chip lg" onClick={() => setFlip(true)}>Show answer</button>}
      </div>
    </div>
  );
}

function CardList({ subject, state }: { subject?: string; state: "draft" | "all" }) {
  const res = useResource(studyCards(subject, state === "all" ? undefined : state));
  const [editing, setEditing] = useState<StudyCard | null>(null);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [armed, twice] = useTwice();
  const cards = res.data ?? [];
  const act = async (fn: () => Promise<unknown>, msg?: string) => { try { await fn(); if (msg) toast(msg); await res.refresh(); } catch (e) { toast(errText(e)); } };
  if (!res.ready) return <span className="ip-spin" />;
  if (res.error && !res.data) return <Failed res={res} />;
  return (
    <div className="ip-col">
      <Merged />
      {state === "draft" && cards.length > 1 && <button className="ip-chip go" style={{ alignSelf: "flex-start" }} onClick={() => void act(async () => { for (const c of cards) await api.studyApprove(c.id); }, `${cards.length} cards approved.`)}>Approve all {cards.length}</button>}
      {!cards.length && <p className="ip-small">{state === "draft" ? "No drafts waiting. Make cards from a note." : "No cards here."}</p>}
      <div className="ip-cardgrid ip-rows">
        {cards.map((c) => (
          <div key={c.id} className="ip-card ip-inner">
            <div className="ip-row2" style={{ marginBottom: 6 }}><span className={"ip-str " + (c.state === "approved" ? "solid" : c.state === "draft" ? "okay" : "")}>{c.state.toUpperCase()}</span><span className="ip-small">{c.topic ?? ""}{c.state === "approved" ? ` · due ${c.due}` : ""}</span></div>
            <CardImage imageId={c.image_id} />
            <div style={{ fontFamily: "'Instrument Serif'", fontSize: 19 }}><Rich text={c.front} /></div>
            <div className="ip-small" style={{ margin: "6px 0 10px", color: "#c7d3b9" }}><Rich text={c.back} /></div>
            <div className="ip-row2">
              {c.state === "draft" && <button className="ip-chip sm go" onClick={() => void act(() => api.studyApprove(c.id))}>Approve</button>}
              {c.state === "approved" && <button className="ip-chip sm" onClick={() => void act(() => api.studyEditCard(c.id, { state: "suspended" }), "Suspended.")}>Suspend</button>}
              {c.state === "suspended" && <button className="ip-chip sm go" onClick={() => void act(() => api.studyApprove(c.id), "Back in the deck.")}>Resume</button>}
              <button className="ip-chip sm" onClick={() => { setEditing(c); setFront(c.front); setBack(c.back); }}>Edit</button>
              <button className="ip-chip sm co" onClick={() => twice(c.id, () => void act(() => api.studyDeleteCard(c.id)))}>{armed === c.id ? "Sure?" : c.state === "draft" ? "Skip" : "Delete"}</button>
            </div>
          </div>
        ))}
      </div>
      {editing && (
        <Sheet onClose={() => setEditing(null)}>
          <h3>Edit card</h3>
          <label className="ip-small">Front</label><textarea className="ip-in" value={front} onChange={(e) => setFront(e.target.value)} style={{ minHeight: 80, margin: "4px 0 10px" }} />
          <label className="ip-small">Back</label><textarea className="ip-in" value={back} onChange={(e) => setBack(e.target.value)} style={{ minHeight: 80, marginTop: 4 }} />
          <div style={{ marginTop: 10 }}><CardImagePicker cardId={editing.id} imageId={editing.image_id} onChanged={(c) => { setEditing(c); void res.refresh(); }} /></div>
          <div className="ip-row2" style={{ justifyContent: "flex-end", marginTop: 12 }}><button className="ip-chip" onClick={() => setEditing(null)}>Cancel</button><button className="ip-chip go" onClick={() => void act(async () => { await api.studyEditCard(editing.id, { front, back }); setEditing(null); }, "Saved.")}>Save</button></div>
        </Sheet>
      )}
    </div>
  );
}

export function Cards({ subject, today }: { subject?: string; today?: StudyToday }) {
  const [tab, setTab] = useState<"review" | "draft" | "all">("review");
  const st = today?.stats;
  const dueN = subject ? today?.subjects.find((s) => s.id === subject)?.due ?? 0 : st?.due ?? 0;
  const drafts = subject ? today?.subjects.find((s) => s.id === subject)?.drafts ?? 0 : st?.drafts ?? 0;
  return (
    <div className="ip-card ip-col ip-rise" style={{ flex: 1, minHeight: 0 }}>
      <div className="ip-row2">
        <Seg items={[["review", `Review${dueN ? ` ${dueN}` : ""}`], ["draft", `Drafts${drafts ? ` ${drafts}` : ""}`], ["all", "All"]]} value={tab} onChange={setTab} />
        <span className="ip-sp" />
        {st && <span className="ip-small">{st.reviewed_today} today · {st.streak}-day streak{st.retention != null ? ` · ${Math.round(st.retention * 100)}% kept` : ""}</span>}
      </div>
      <div className="ip-scroll" style={{ flex: 1, paddingTop: 12 }}>{tab === "review" ? <><StuckCards /><ReviewDeck subject={subject} /></> : <CardList subject={subject} state={tab} />}</div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ tutor (hint ladder) */
const LADDER = ["restate", "nudge", "first step", "solution"];
interface Turn { q: string; pics: Pic[]; hints: StudyHint[]; error: string }
let kept: Turn[] = [];
export function Tutor({ subject }: { subject?: string }) {
  const [turns, setTurns] = useState<Turn[]>(kept);
  const [q, setQ] = useState("");
  const [pics, setPics] = useState<Pic[]>([]);
  const [busy, setBusy] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const put = (f: (t: Turn[]) => Turn[]) => setTurns((cur) => (kept = f(cur)));
  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" }); }, [turns, busy]);
  const context = (upto: number) => turns.slice(0, upto).map((t) => `Student: ${t.q || "(photo)"}\n` + t.hints.map((h) => `Cyph: ${h.text}`).join("\n")).join("\n").slice(-1500);
  const step = async (i: number, n: number) => {
    const t = turns[i];
    setBusy(true);
    put((cur) => cur.map((x, k) => (k === i ? { ...x, error: "" } : x)));
    try { const h = await api.studyTutor(t.q, subject, n, context(i) + (t.hints.length ? "\n" + t.hints.map((x) => x.text).join("\n") : ""), t.pics); put((cur) => cur.map((x, k) => (k === i ? { ...x, hints: [...x.hints, h] } : x))); }
    catch (e) { put((cur) => cur.map((x, k) => (k === i ? { ...x, error: errText(e) } : x))); } finally { setBusy(false); }
  };
  const ask = async () => {
    const t = q.trim();
    if ((!t && !pics.length) || busy) return;
    const i = turns.length, ps = pics;
    put((cur) => [...cur, { q: t, pics: ps, hints: [], error: "" }]);
    setQ(""); setPics([]);
    setBusy(true);
    try { const h = await api.studyTutor(t, subject, 0, context(i), ps); put((cur) => cur.map((x, k) => (k === i ? { ...x, hints: [h] } : x))); }
    catch (e) { put((cur) => cur.map((x, k) => (k === i ? { ...x, error: errText(e) } : x))); } finally { setBusy(false); }
  };
  const attach = async (fl: FileList | null) => { try { const got = await Promise.all([...(fl ?? [])].slice(0, MAX_PICS - pics.length).map((f) => toPic(f))); setPics((p) => [...p, ...got].slice(0, MAX_PICS)); } catch (e) { toast(errText(e)); } if (file.current) file.current.value = ""; };
  const lastTurn = turns[turns.length - 1], last = lastTurn?.hints[lastTurn.hints.length - 1], idx = turns.length - 1;
  return (
    <div className="ip-card ip-col ip-rise" style={{ flex: 1, minHeight: 0 }}>
      <div className="ip-lbl"><b>●</b> Tutor<span className="ip-sp" />{turns.length > 0 && <button className="ip-chip sm" onClick={() => { kept = []; setTurns([]); }}>New question</button>}</div>
      <div className="ip-askfeed" ref={feed}>
        {!turns.length && <p className="ip-msg c">Ask anything from school, or photograph the question. I won't just give the answer: first what the question is really asking, then a nudge, then the first step, then the full solution when you ask.</p>}
        {turns.map((t, i) => (
          <div key={i} className="ip-col" style={{ gap: 8 }}>
            <div className="ip-msg me">{t.q || "Photo question"}{t.pics.map((p, k) => <img key={k} alt="" src={p.url} />)}</div>
            {t.hints.map((h, k) => (
              <div key={k} className="ip-col" style={{ gap: 4 }}>
                <div className="ip-ladder">{LADDER.map((s, n) => <i key={s} className={n <= h.step ? "on" : ""} />)}<span>{LADDER[h.step]?.toUpperCase() ?? h.stage.toUpperCase()}</span></div>
                <div className="ip-msg c"><Rich text={h.text} /></div>
                {h.cites.length > 0 && <p className="ip-small">from your notes: {h.cites.map((c) => c.title).join(", ")}</p>}
              </div>
            ))}
            {t.error && <div className="ip-msg sys">{t.error} <button className="ip-chip sm" disabled={busy} onClick={() => void step(i, t.hints.length ? Math.min(3, t.hints[t.hints.length - 1].step + 1) : 0)}>Try again</button></div>}
          </div>
        ))}
        {busy && <div className="ip-msg c ip-think"><i /><i /><i /></div>}
      </div>
      {last && !last.last && !lastTurn.error && <div className="ip-row2"><button className="ip-chip go" disabled={busy} onClick={() => void step(idx, last.step + 1)}>{last.step === 0 ? "Give me a hint" : last.step === 1 ? "Show the first step" : "Show the solution"}</button><button className="ip-chip" disabled={busy} onClick={() => void step(idx, 3)}>Just solve it</button></div>}
      {pics.length > 0 && <div className="ip-thumbs">{pics.map((p, k) => <span key={k}><img alt="" src={p.url} /><button aria-label="remove picture" onClick={() => setPics((c) => c.filter((_, n) => n !== k))}>✕</button></span>)}</div>}
      <div className="ip-compose">
        <textarea rows={1} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(); } }} placeholder={turns.length ? "Ask a follow-up" : "Type the question, or add a photo"} aria-label="question" />
        <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => void attach(e.target.files)} />
        <button className="ip-round" onClick={() => file.current?.click()} disabled={pics.length >= MAX_PICS} aria-label="add a photo"><Icon k="photo" size={16} /></button>
        <button className="ip-round go" onClick={() => void ask()} disabled={busy || (!q.trim() && !pics.length)} aria-label="ask"><Icon k="send" size={16} /></button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ practice and past papers */
const KINDS: [string, string][] = [["structured", "Structured"], ["worked", "Worked"], ["sbq", "Source"], ["essay", "Essay"]];
function Result({ res, q }: { res: StudyMarked; q?: { topic: string; marks: number; question: string } | null }) {
  const full = res.score === res.marks;
  return (
    <div className="ip-card ip-inner ip-rise" style={{ marginTop: 12 }}>
      {q && <div className="ip-qbanner" style={{ margin: "0 0 10px" }}><b>{q.topic} · {q.marks} marks.</b> <Rich text={q.question} inline /></div>}
      <span className={"ip-score" + (full ? "" : " part")}>{res.score}/{res.marks}</span>
      <div className="ip-rd" style={{ marginTop: 8 }}><Rich text={res.feedback} /></div>
      {res.next && <p className="ip-small" style={{ color: "var(--ne)", marginTop: 6 }}>Next: {res.next}</p>}
    </div>
  );
}
export function Practice({ subject, subjects, setSubject }: { subject?: string; subjects: Sub[]; setSubject: (id: string) => void }) {
  const [mode, setMode] = useState<"practice" | "paper">("practice");
  if (!subject) return (
    <div className="ip-card ip-rise" style={{ textAlign: "center" }}>
      <p className="ip-say">Which subject do you want to practise?</p>
      <div className="ip-row2" style={{ justifyContent: "center", marginTop: 14 }}>{subjects.map((s) => <button key={s.id} className="ip-chip" onClick={() => setSubject(s.id)}>{s.name}</button>)}</div>
    </div>
  );
  return (
    <div className="ip-card ip-col ip-rise" style={{ flex: 1, minHeight: 0 }}>
      <Seg items={[["practice", "Practice question"], ["paper", "Mark a past paper"]]} value={mode} onChange={setMode} />
      <div className="ip-scroll" style={{ flex: 1 }}>{mode === "practice" ? <PracticeBox key={subject} subject={subject} /> : <PaperBox key={subject} subject={subject} />}</div>
    </div>
  );
}
function PracticeBox({ subject }: { subject: string }) {
  const topics = useResource(studyTopics(subject));
  const [kind, setKind] = useState("structured");
  const [topic, setTopic] = useState("");
  const [q, setQ] = useState<StudyQuestion | null>(null);
  const [answer, setAnswer] = useState("");
  const [pics, setPics] = useState<Pic[]>([]);
  const [res, setRes] = useState<StudyMarked | null>(null);
  const [asked, setAsked] = useState<StudyQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const next = async () => { setBusy(true); setRes(null); setAnswer(""); setPics([]); try { setQ(await api.studyPractice(subject, kind, topic || undefined)); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  const submit = async () => { if (!q) return; setBusy(true); try { setRes(await api.studyAnswer(q.id, answer, pics.map(({ mime, data }) => ({ mime, data })))); setAsked(q); setQ(null); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  return (
    <div className="ip-col" style={{ paddingTop: 12 }}>
      <div className="ip-row2">
        {KINDS.map(([k, n]) => <button key={k} className={"ip-chip sm" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>{n}</button>)}
        <select className="ip-in" style={{ width: 210, padding: "7px 12px" }} value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="topic"><option value="">Cyph picks (weakest)</option>{(topics.data?.topics ?? []).map((t) => <option key={t.id}>{t.name}</option>)}</select>
        <button className="ip-chip go" disabled={busy} onClick={() => void next()}>{busy && !q ? "Thinking…" : q || res ? "Next question" : "Set me a question"}</button>
      </div>
      {q && (
        <>
          <div className="ip-qbanner" style={{ margin: 0 }}><b>{q.topic} · {q.marks} marks.</b> <Rich text={q.question} inline /></div>
          <textarea className="ip-in" style={{ minHeight: 160 }} placeholder="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} />
          {pics.length > 0 && <div className="ip-thumbs">{pics.map((p, k) => <span key={k}><img alt="" src={p.url} /><button onClick={() => setPics((c) => c.filter((_, n) => n !== k))}>✕</button></span>)}</div>}
          <div className="ip-row2">
            <button className="ip-chip sm" onClick={() => pick.current?.click()}><Icon k="photo" size={13} /> Photo of working ({pics.length})</button>
            <input ref={pick} type="file" accept="image/*" capture="environment" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) try { const p = await toPic(f); setPics((c) => [...c, p].slice(0, 4)); } catch (x) { toast(errText(x)); } }} />
            <button className="ip-chip go" disabled={busy || (!answer.trim() && !pics.length)} onClick={() => void submit()}>{busy ? "Marking…" : "Mark it"}</button>
          </div>
        </>
      )}
      {res && <Result res={res} q={asked} />}
      {!q && !res && <p className="ip-small">Pick a kind and ask for a question. It's marked like an examiner and logged against the topic; weak topics come up first.</p>}
    </div>
  );
}
function PaperBox({ subject }: { subject: string }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [scheme, setScheme] = useState("");
  const [marks, setMarks] = useState(4);
  const [topic, setTopic] = useState("");
  const [pics, setPics] = useState<Pic[]>([]);
  const [res, setRes] = useState<StudyMarked | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const sch = useRef<HTMLInputElement>(null);
  const go = async () => { setBusy(true); try { setRes(await api.studyMarkPaper({ subject, question, answer, scheme, marks, topic: topic || undefined, images: pics.map(({ mime, data }) => ({ mime, data })) })); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  return (
    <div className="ip-col" style={{ paddingTop: 12 }}>
      <textarea className="ip-in" placeholder="The question (type or paste it)" value={question} onChange={(e) => setQuestion(e.target.value)} />
      <textarea className="ip-in" placeholder="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} />
      <textarea className="ip-in" placeholder="Marking scheme (optional: paste it or load a text file)" value={scheme} onChange={(e) => setScheme(e.target.value)} style={{ minHeight: 70 }} />
      {pics.length > 0 && <div className="ip-thumbs">{pics.map((p, k) => <span key={k}><img alt="" src={p.url} /><button onClick={() => setPics((c) => c.filter((_, n) => n !== k))}>✕</button></span>)}</div>}
      <div className="ip-row2">
        <label className="ip-row2 ip-small">Marks <input className="ip-in" style={{ width: 80, padding: "7px 10px" }} type="number" min={1} max={30} value={marks} onChange={(e) => setMarks(Number(e.target.value) || 1)} /></label>
        <input className="ip-in" style={{ width: 170, padding: "7px 12px" }} placeholder="topic" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <button className="ip-chip sm" onClick={() => pick.current?.click()}><Icon k="photo" size={13} /> Photo of answer ({pics.length})</button>
        <button className="ip-chip sm" onClick={() => sch.current?.click()}>Load scheme</button>
        <input ref={pick} type="file" accept="image/*" capture="environment" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) try { const p = await toPic(f); setPics((c) => [...c, p].slice(0, 4)); } catch (x) { toast(errText(x)); } }} />
        <input ref={sch} type="file" accept="text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setScheme(await f.text()); }} />
        <button className="ip-chip go" disabled={busy || !question.trim() || (!answer.trim() && !pics.length)} onClick={() => void go()}>{busy ? "Marking…" : "Mark it"}</button>
      </div>
      {res && <Result res={res} />}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ the side column */
function TestSheet({ today, subjectId, onClose }: { today: StudyToday; subjectId?: string; onClose: () => void }) {
  const res = useResource(studyToday());
  const [subject, setSubject] = useState(today.subjects.find((s) => s.id === subjectId)?.name ?? today.subjects[0]?.name ?? "");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [topics, setTopics] = useState("");
  const add = async () => {
    try { const r = await api.studyAddTest({ subject, title, date, topics: topics.split(",").map((t) => t.trim()).filter(Boolean) }); toast(`Test added. Revise ${r.blocks.map((b) => short(b.date)).join(", ") || "soon"}.`); void res.refresh(); onClose(); }
    catch (e) { toast(errText(e)); }
  };
  return (
    <Sheet onClose={onClose}>
      <h3>A test is coming</h3>
      <p className="ip-small" style={{ marginBottom: 10 }}>Cyph plans revision blocks into your week and leans on these topics in sessions.</p>
      <label className="ip-fld"><span>Subject</span><select className="ip-in" value={subject} onChange={(e) => setSubject(e.target.value)}>{today.subjects.map((s) => <option key={s.id}>{s.name}</option>)}</select></label>
      <label className="ip-fld"><span>Title</span><input className="ip-in" placeholder="Ch 5 test" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="ip-fld"><span>Date</span><input className="ip-in" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="ip-fld"><span>Topics</span><input className="ip-in" placeholder="comma separated, blank: Cyph picks" value={topics} onChange={(e) => setTopics(e.target.value)} /></label>
      <div className="ip-row2" style={{ justifyContent: "flex-end", marginTop: 12 }}><button className="ip-chip" onClick={onClose}>Cancel</button><button className="ip-chip go" disabled={!title.trim() || !date} onClick={() => void add()}>Add + plan revision</button></div>
    </Sheet>
  );
}
function TopicSheet({ topic, all, onClose, onDone }: { topic: { id: string; name: string }; all: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(topic.name);
  const [into, setInto] = useState("");
  const rename = async () => { try { await api.studyRenameTopic(topic.id, name.trim()); toast("Renamed."); onDone(); } catch (e) { toast(errText(e)); } };
  const merge = async () => { try { await api.studyMergeTopic(topic.id, into); toast("Merged."); onDone(); } catch (e) { toast(errText(e)); } };
  return (
    <Sheet onClose={onClose} center>
      <h3>{topic.name}</h3>
      <label className="ip-fld"><span>Rename</span><input className="ip-in" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="ip-row2" style={{ justifyContent: "flex-end", margin: "8px 0 14px" }}><button className="ip-chip go sm" disabled={!name.trim() || name.trim() === topic.name} onClick={() => void rename()}>Rename</button></div>
      <label className="ip-fld"><span>Merge into</span><select className="ip-in" value={into} onChange={(e) => setInto(e.target.value)}><option value="">pick a topic</option>{all.filter((t) => t.id !== topic.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <div className="ip-row2" style={{ justifyContent: "flex-end", marginTop: 8 }}><button className="ip-chip" onClick={onClose}>Close</button><button className="ip-chip am sm" disabled={!into} onClick={() => void merge()}>Merge</button></div>
    </Sheet>
  );
}
export function Side({ today, subject, refresh }: { today?: StudyToday; subject?: string; refresh: () => void }) {
  const topics = useResource(studyTopics(subject));
  const attempts = useResource(studyAttempts(subject));
  const [sheet, setSheet] = useState<"test" | { id: string; name: string } | null>(null);
  const [armed, twice] = useTwice();
  const subjects = today?.subjects ?? [];
  const weak = (subject ? topics.data?.weak : today?.weak) ?? [];
  const tests = (today?.tests ?? []).filter((t) => !subject || t.subject_id === subject);
  const del = async (id: string) => { try { await api.studyDeleteTest(id); toast("Test and its plan entry removed."); refresh(); } catch (e) { toast(errText(e)); } };
  return (
    <div className="ip-card ip-scroll ip-rise">
      <div className="ip-lbl">Coming up<span className="ip-sp" />{today && <button className="ip-chip sm" onClick={() => setSheet("test")}>+ Test</button>}</div>
      {tests.map((t) => {
        const s = subjects.find((x) => x.id === t.subject_id), n = daysTo(t.date);
        return (
          <div key={t.id} className="ip-test" style={{ "--c": s?.color ?? "var(--am)" } as React.CSSProperties}>
            <div className="d">{Math.max(0, n)}<small>{n === 1 ? "day" : "days"}</small></div>
            <div style={{ minWidth: 0, flex: 1 }}><b>{t.title}</b><small>{s?.name} · {short(t.date)}{t.topics.length ? " · " + t.topics.slice(0, 2).join(", ") : ""}</small>{t.blocks.length > 0 && <small style={{ color: "var(--ne)" }}>revise {t.blocks.map((b) => short(b.date)).join(", ")}</small>}</div>
            <button className="ip-chip sm co" onClick={() => twice(t.id, () => void del(t.id))}>{armed === t.id ? "Sure?" : "✕"}</button>
          </div>
        );
      })}
      {!tests.length && <p className="ip-small">No tests coming. Add one, or tell Cyph in chat.</p>}
      <div className="ip-lbl" style={{ marginTop: 16 }}>Weak topics</div>
      {weak.map((w) => <div key={w.id} className="ip-due"><b>{w.name}</b><span style={{ color: "var(--co)" }}>{Math.round(w.weakness * 100)}% missed</span></div>)}
      {!weak.length && <p className="ip-small">None yet. Practise and Cyph will find them.</p>}
      {subject && (topics.data?.topics ?? []).length > 0 && (
        <>
          <div className="ip-lbl" style={{ marginTop: 16 }}>Topics<span className="ip-sp" /><span>tap to rename or merge</span></div>
          <div className="ip-list">{(topics.data?.topics ?? []).map((t) => <button key={t.id} onClick={() => setSheet({ id: t.id, name: t.name })}><span>{t.name}<small>{plural(t.cards, "card")} · {plural(t.notes, "note")}</small></span></button>)}</div>
        </>
      )}
      <div className="ip-lbl" style={{ marginTop: 16 }}>Recent marks</div>
      {(attempts.data ?? []).slice(0, 6).map((a) => <div key={a.id} className="ip-due"><span>{a.topic ?? a.kind}<small className="ip-small" style={{ display: "block" }}>{a.at.slice(0, 10)}</small></span><b style={{ color: a.score === a.max ? "var(--ne)" : "var(--am)" }}>{a.score}/{a.max}</b></div>)}
      {attempts.data && !attempts.data.length && <p className="ip-small">No practice yet.</p>}
      {sheet === "test" && today && <TestSheet today={today} subjectId={subject} onClose={() => setSheet(null)} />}
      {sheet && sheet !== "test" && <TopicSheet topic={sheet} all={topics.data?.topics ?? []} onClose={() => setSheet(null)} onDone={() => { setSheet(null); void topics.refresh(); }} />}
    </div>
  );
}
