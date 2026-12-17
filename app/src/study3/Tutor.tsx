/* The Tutor (docs/mockups/study3/tutor.html): he sends a photo of his working and says where he is stuck; Cyph checks the
   working, then explains one next step and why. The phone and the iPad put these same pieces on their own pages. */
import "./tutor.css";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CyphEngine } from "../face/engine";
import { api } from "../lib/api";
import { MAX_PICS, toPic } from "../lib/pics";
import { pageImage, tutorThread, tutorThreads } from "../lib/resources";
import { ago } from "../lib/shelf";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import { addPics, draftOf, flat, rowState, sentDraft, setDraft, stepLine, threadGroups, useDraft, useTutorThread } from "../lib/tutor";
import type { StudySubject, TutorBody, TutorChat, TutorLine, TutorThread, TutorTurn } from "../lib/types";
import { useMic } from "../lib/useMic";
import { Rich } from "../ui/Rich";

const CyphCanvas = lazy(() => import("../ui/CyphCanvas").then((m) => ({ default: m.CyphCanvas })));

export type Device = "phone" | "ipad";
type Subj = Pick<StudySubject, "id" | "name" | "color">;
const errText = (e: unknown) => (e as { detail?: string })?.detail ?? (e as Error)?.message ?? "That did not work";

const ICON = {
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 9.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
  photo: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM21 16l-5-5-8 8",
  mic: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  send: "M5 12h14M13 6l6 6-6 6",
  stop: "M7 7h10v10H7z",
  x: "M6 6l12 12M18 6L6 18",
  pen: "M4 20l4-1 11-11a2.1 2.1 0 0 0-3-3L5 16z",
  book: "M6 3h12v18H6zM10 3v18",
};
export const Ico = ({ k, s = 20 }: { k: keyof typeof ICON; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[k]} /></svg>
);

export function Face({ mood, size = 44 }: { mood: string; size?: number }) {
  const eng = useRef<CyphEngine | null>(null);
  useEffect(() => { eng.current?.setMood(mood, 8); }, [mood]);
  return <span className="tt-face" style={{ width: size, height: size }} aria-hidden="true"><Suspense fallback={null}><CyphCanvas live={false} fill={0.92} onEngine={(e) => { eng.current = e; e?.setMood(mood, 8); }} /></Suspense></span>;
}

const MARK: Record<TutorLine["mark"], [string, string]> = { ok: ["✓", "right"], wrong: ["✗", "this is where it goes wrong"], stuck: ["?", "this is where you got stuck"], "": ["", ""] };

/** His working, line by line, as Cyph read it. */
export function Paper({ body }: { body: Partial<TutorBody> }) {
  return (
    <div className="tt-paper">
      {body.question && <div className="tt-q"><Rich inline text={flat(body.question)} /></div>}
      <ol>
        {(body.lines ?? []).map((l, i) => (
          <li key={i} className={`tt-l ${l.mark}`}>
            <Rich inline text={flat(l.t)} />
            {l.mark && <b role="img" aria-label={MARK[l.mark][1]}>{MARK[l.mark][0]}</b>}
          </li>
        ))}
      </ol>
    </div>
  );
}

const moodOf = (b: Partial<TutorBody>) => (b.done ? "proud" : b.lines?.some((l) => l.mark === "wrong") ? "think" : "curious");

/** One answer: what he asked, his lines marked, the reason, and the one next step. The full solution only when he taps for it. */
export function Answer({ turn, last, showSol, onOpenNote, paper = true }: {
  turn: TutorTurn; last: boolean; showSol: boolean; onOpenNote: (id: string) => void;
  /** false when his working already stands beside the chat (iPad, landscape) */ paper?: boolean;
}) {
  const b = turn.body, c = b.cite;
  return (
    <article className="tt-ans">
      <div className="tt-row top">
        {last && <Face mood={moodOf(b)} />}
        <div className="tt-big"><Rich text={b.verdict ?? ""} /></div>
      </div>
      {paper && (b.lines?.length ?? 0) > 0 && <Paper body={b} />}
      {b.why && <><h4>{b.why_title || "Why"}</h4><Rich text={b.why} /></>}
      {c && (
        <div className="tt-cite">
          <div><b>From your notes: {c.title}</b><p>“{c.quote}”</p></div>
          <button onClick={() => onOpenNote(c.note_id)}>Open</button>
        </div>
      )}
      {b.step && <><h4>{b.done ? "Try this next" : "Your next step"}</h4><Rich text={b.step} /></>}
      {last && showSol && (
        <section className="tt-sol" aria-label="Full solution">
          {b.solution
            ? <><h4>Full solution</h4><Rich text={b.solution} />{b.answer && <p className="tt-final"><Rich inline text={flat(b.answer)} /></p>}</>
            : turn.state === "run" ? <p className="tt-st"><i className="tt-spin" /> Working out the full solution</p> : null}
        </section>
      )}
    </article>
  );
}

/** While he works it out: only what he is really doing, as the server reports it. */
export function Waiting({ turn, photo, device }: { turn: TutorTurn; photo: boolean; device: Device }) {
  return (
    <div className="tt-wait">
      <div className="tt-row top">
        <Face mood="think" />
        <ul role="status" aria-live="polite">
          {turn.steps.map((s) => <li key={s.k} className={s.state}>{s.state === "now" && <i className="tt-spin" />}{stepLine(s, photo)}</li>)}
          {!turn.steps.length && <li className="now"><i className="tt-spin" />Getting started</li>}
        </ul>
      </div>
      <p className="tt-hint">{photo ? "A photo takes me about two minutes. " : ""}You can leave this page. It's saved, and it opens on your {device === "phone" ? "iPad" : "phone"} too.</p>
    </div>
  );
}

function Shot({ id }: { id: string }) {
  const img = useResource(pageImage(id)), [big, setBig] = useState(false);
  if (!img.data) return <span className="tt-shot empty">{img.error ? "This photo didn't load" : <i className="tt-spin" />}</span>;
  return <button className={"tt-shot" + (big ? " big" : "")} aria-expanded={big} aria-label={big ? "Make your photo smaller" : "See your photo whole"} onClick={() => setBig(!big)}><img src={img.data} alt="what you sent" /></button>;
}

/* ---------- writing to him */

/** The two ways to a photo. The camera opens straight away where there is one; an iPad's own chooser offers both. */
export function usePicker(key: string, then?: () => void) {
  const cam = useRef<HTMLInputElement>(null), gal = useRef<HTMLInputElement>(null);
  const take = async (files: FileList | null) => {
    const list = [...(files ?? [])], room = MAX_PICS - draftOf(key).pics.length;
    if (!list.length) return;
    if (list.length > room) toast(`I can read ${MAX_PICS} photos at a time.`);
    try { addPics(key, await Promise.all(list.slice(0, room).map((f) => toPic(f)))); then?.(); } catch (e) { toast(errText(e)); }
  };
  const on = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files; void take(f).finally(() => { e.target.value = ""; }); };
  return {
    camera: () => cam.current?.click(), gallery: () => gal.current?.click(),
    inputs: <><input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={on} /><input ref={gal} type="file" accept="image/*" multiple hidden onChange={on} /></>,
  };
}

/** His message: photos, words (typed or said) and Send. What he has not sent stays here if he leaves or sending fails. */
export function Composer({ id, device, disabled, placeholder, extra, onSent, focus, inline }: {
  id: string | null; device: Device; disabled?: boolean; placeholder: string; extra?: ReactNode; onSent?: (id: string) => void;
  /** the iPad's Tutor page: the buttons sit inside the box (his ask, 18 Dec 2026) */ inline?: boolean;
  /** bumped to put the cursor in the box */ focus?: number;
}) {
  const key = id ?? "new", d = useDraft(key), pick = usePicker(key), box = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false), here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const mic = useMic(true, (t) => { const was = draftOf(key).text.trim(); setDraft(key, { text: was ? `${was} ${t}` : t }); });
  useLayoutEffect(() => { const b = box.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(140, b.scrollHeight)}px`; } }, [d.text]);
  useEffect(() => { if (focus) box.current?.focus(); }, [focus]);
  const ready = !busy && !disabled && (d.text.trim() !== "" || d.pics.length > 0);
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    const b = { text: d.text.trim(), images: d.pics.map(({ mime, data }) => ({ mime, data })) };
    try {
      const c = id ? await api.tutorSay(id, b) : await api.tutorStart(b);
      tutorThread(c.id).put(c);
      sentDraft(key, d);
      void tutorThreads().refresh();
      if (!id && here.current) onSent?.(c.id);             // he may have gone somewhere else while it was sending
    } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const area = <textarea ref={box} rows={1} value={d.text} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setDraft(key, { text: e.target.value })}
    onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />;
  const tools = (
    <div className="tt-tools">
      {device === "phone" && <button type="button" className="tt-ib" aria-label="Take a photo" onClick={pick.camera}><Ico k="camera" /></button>}
      <button type="button" className="tt-ib" aria-label={device === "phone" ? "Choose a photo" : "Add a photo"} onClick={pick.gallery}><Ico k={device === "phone" ? "photo" : "camera"} /></button>
      {mic && <button type="button" className={"tt-ib" + (mic.on ? " rec" : "")} aria-pressed={mic.on} aria-label={mic.on ? "Stop, and put in what I said" : "Say it"} disabled={mic.busy} onClick={mic.tap}>{mic.busy && !mic.on ? <i className="tt-spin" /> : <Ico k={mic.on ? "stop" : "mic"} />}</button>}
      {extra}
      {!inline && <span className="tt-sp" />}
      <button className="tt-ib go" aria-label="Send" disabled={!ready} onClick={() => void send()}>{busy ? <i className="tt-spin" /> : <Ico k="send" />}</button>
    </div>
  );
  return (
    <div className={"tt-cmp" + (inline ? " inline" : "")}>
      {d.pics.length > 0 && (
        <div className="tt-pics">
          {d.pics.map((p, i) => (
            <span key={i}><img src={p.url} alt={`photo ${i + 1}`} /><button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => setDraft(key, { pics: d.pics.filter((_, n) => n !== i) })}><Ico k="x" s={14} /></button></span>
          ))}
        </div>
      )}
      {inline ? <div className="tt-box">{area}{tools}</div> : <>{area}{tools}</>}
      {pick.inputs}
    </div>
  );
}

/* ---------- one chat */

export function Conversation({ id, device, beside, extra, onOpenNote, onNew, onSent }: {
  id: string | null; device: Device; onOpenNote: (id: string) => void; onNew: () => void; onSent: (id: string) => void;
  /** his working is shown beside the chat, so the newest answer leaves it out */ beside?: boolean;
  /** more ways to add working (iPad: the Pencil, his notebook) */ extra?: ReactNode;
}) {
  const t = useTutorThread(id), turns = t.data?.turns ?? [], last = turns[turns.length - 1];
  const feed = useRef<HTMLDivElement>(null), [busy, setBusy] = useState(false), [sol, setSol] = useState("");
  const pick = usePicker(id ?? "new"), [focus, setFocus] = useState(0);
  const photo = !!turns.findLast((v) => v.who === "me")?.pics.length;
  const stage = last ? `${last.id}:${last.state === "run" && !last.body.verdict}` : "";
  const answered = last?.who === "cyph" && !!last.body.verdict, solved = !!last?.body.done;
  const open = !!last && sol === last.id, showSol = open && (!!last.body.solution || last.state === "run" || busy);

  // a new message or a new answer: bring its start into view, so he reads it from the top
  useLayoutEffect(() => {
    const el = feed.current?.lastElementChild as HTMLElement | null;
    if (el) feed.current!.scrollTo({ top: el.offsetTop - 8 });
  }, [stage, id]);

  const act = async (go: () => Promise<TutorChat>) => {
    if (busy) return;
    setBusy(true);
    try { const c = await go(); tutorThread(c.id).put(c); void tutorThreads().refresh(); return true; }
    catch (e) { toast(errText(e)); return false; } finally { setBusy(false); }
  };
  const solution = async () => {
    if (!id || !last) return;
    if (showSol) return setSol("");
    setSol(last.id);
    if (!last.body.solution && last.state !== "run" && !(await act(() => api.tutorSolution(id)))) return setSol("");
    requestAnimationFrame(() => feed.current?.querySelector(".tt-sol")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="tt-conv">
      <div className="tt-feed" ref={feed}>
        {!id && (
          <div className="tt-row top tt-hello">
            <Face mood="happy" />
            <p className="tt-bub">Add a photo of the question and whatever you've done so far. Messy is fine. Then tell me where you're stuck.</p>
          </div>
        )}
        {id && !t.data && (t.error ? <div className="tt-err">This chat didn't load: {t.error} <button className="tt-btn" onClick={() => void t.refresh?.()}>Try again</button></div> : <p className="tt-st"><i className="tt-spin" /> Opening</p>)}
        {turns.map((v) => {
          const isLast = v === last;
          if (v.who === "me") return (
            <div key={v.id} className="tt-me">
              {v.pics.length > 0 && <div className="tt-shots">{v.pics.map((p) => <Shot key={p} id={p} />)}</div>}
              {v.text && <p>{v.text}</p>}
              {!v.text && v.want === "differently" && <p>Explain it differently</p>}
            </div>
          );
          if (v.state === "run" && !v.body.verdict) return <Waiting key={v.id} turn={v} photo={photo} device={device} />;
          return (
            <div key={v.id}>
              {v.body.verdict && <Answer turn={v} last={isLast} showSol={showSol} onOpenNote={onOpenNote} paper={!(beside && isLast)} />}
              {isLast && v.error && <div className="tt-err">{v.error} <button className="tt-btn" disabled={busy} onClick={() => void (v.body.verdict ? solution() : act(() => api.tutorRetry(id!)))}>Try again</button></div>}
              {isLast && v.state === "stopped" && !v.error && !v.body.verdict && <div className="tt-err">You stopped me. <button className="tt-btn" disabled={busy} onClick={() => void act(() => api.tutorRetry(id!))}>Try again</button></div>}
            </div>
          );
        })}
      </div>
      {id && t.run && <div className="tt-acts"><button className="tt-btn" disabled={busy} onClick={() => void act(() => api.tutorStop(id))}>Stop</button></div>}
      {id && answered && !t.run && (
        <div className="tt-acts">
          {solved
            ? <button className="tt-btn go" onClick={onNew}>New question</button>
            : <button className="tt-btn go" onClick={() => { (device === "phone" ? pick.camera : pick.gallery)(); setFocus((n) => n + 1); }}><Ico k="camera" s={18} /> Send my next line</button>}
          <button className="tt-btn" disabled={busy} onClick={() => void act(() => api.tutorSay(id, { text: "", want: "differently" }))}>Explain differently</button>
          {last.body.question && <button className="tt-btn" aria-expanded={showSol} disabled={busy && !showSol} onClick={() => void solution()}>{showSol ? "Hide solution" : "Show full solution"}</button>}
        </div>
      )}
      {pick.inputs}
      <Composer key={id ?? "new"} id={id} device={device} inline={device === "ipad"} disabled={t.run} focus={focus} extra={extra} onSent={onSent}
        placeholder={id ? (t.run ? "I'm on it. You can add more after." : "Ask about any of this") : "Where are you stuck?"} />
    </div>
  );
}

/** The working he is on now, for the column beside the chat: the newest answer's lines, else the photo he sent. */
export function Working({ id }: { id: string | null }) {
  const t = useTutorThread(id), turns = t.data?.turns ?? [];
  const b = turns.findLast((v) => v.who === "cyph" && (v.body.lines?.length ?? 0) > 0)?.body, pics = turns.findLast((v) => v.pics.length > 0)?.pics ?? [];
  return (
    <aside className="tt-work" aria-label="Your working">
      <h4>Your working</h4>
      {b ? <Paper body={b} /> : pics.length ? <div className="tt-shots">{pics.map((p) => <Shot key={p} id={p} />)}</div> : <p className="tt-hint">When you send your working, I mark each line here.</p>}
    </aside>
  );
}

/* ---------- the chats he has */

export function ThreadList({ threads, subjects, cur, onOpen }: { threads: TutorThread[]; subjects: Subj[]; cur?: string | null; onOpen: (id: string) => void }) {
  return (
    <div className="tt-list">
      {threadGroups(threads).map((g) => (
        <section key={g.name}>
          <h4><i style={{ background: subjects.find((s) => s.name === g.name)?.color ?? "var(--dim)" }} />{g.name}</h4>
          {g.items.map((t) => (
            <button key={t.id} className="tt-it" aria-current={t.id === cur ? "true" : undefined} onClick={() => onOpen(t.id)}>
              <span>{t.title}</span><small>{[ago(t.updated), rowState(t)].filter(Boolean).join(", ")}</small>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

/** The list with its data. */
export function Threads({ subjects, cur, onOpen }: { subjects: Subj[]; cur?: string | null; onOpen: (id: string) => void }) {
  const l = useResource(tutorThreads());
  if (l.error && !l.data) return <div className="tt-err">Your questions didn't load. <button className="tt-btn" onClick={() => void l.refresh()}>Try again</button></div>;
  if (!l.data) return <p className="tt-st"><i className="tt-spin" /> Opening</p>;
  if (!l.data.length) return <p className="tt-hint">Questions you ask are kept here, by subject, on your phone and your iPad.</p>;
  return <ThreadList threads={l.data} subjects={subjects} cur={cur} onOpen={onOpen} />;
}

/** What else can be done with a chat: put it under another subject, or delete it (two taps). */
export function ChatMenu({ id, subjects, onGone, compact }: { id: string; subjects: Subj[]; onGone: () => void; /** the iPad: Delete waits in the ⋯ menu */ compact?: boolean }) {
  const t = useResource(tutorThread(id)), [sure, setSure] = useState(false);
  useEffect(() => { if (!sure) return; const k = setTimeout(() => setSure(false), 3000); return () => clearTimeout(k); }, [sure]);
  const move = async (subject: string) => { try { tutorThread(id).put(await api.tutorEdit(id, { subject })); void tutorThreads().refresh(); } catch (e) { toast(errText(e)); } };
  const drop = async () => {
    if (!sure) return setSure(true);
    try { await api.tutorDelete(id); onGone(); void tutorThreads().refresh(); } catch (e) { toast(errText(e)); }
  };
  return <ChatMenuView subjectId={t.data?.subject_id ?? ""} subjects={subjects} onMove={(v) => void move(v)} onDrop={() => void drop()} sure={sure} compact={compact} />;
}

export function ChatMenuView({ subjectId, subjects, onMove, onDrop, sure, compact }: {
  subjectId: string; subjects: Subj[]; onMove: (subject: string) => void; onDrop: () => void; sure: boolean; compact?: boolean;
}) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("pointerdown", off); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", off); removeEventListener("keydown", esc); };
  }, [open]);
  const del = <button className={(compact ? "tt-mi" : "tt-btn") + (sure ? " bad" : "")} role={compact ? "menuitem" : undefined} onClick={onDrop}>{sure ? "Tap again to delete" : compact ? "Delete this question" : "Delete"}</button>;
  return (
    <div className={"tt-menu" + (compact ? " compact" : "")} ref={box}>
      <select aria-label="Subject" value={subjectId} onChange={(e) => onMove(e.target.value)}>
        {!subjectId && <option value="">No subject</option>}
        {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {compact
        ? <><button className="tt-dots" aria-label="More for this question" aria-expanded={open} onClick={() => setOpen(!open)}><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg></button>
            {open && <div className="tt-pop" role="menu">{del}</div>}</>
        : del}
    </div>
  );
}

/** The Study page's way in: "Stuck on a question?" and the last few chats. */
export function TutorCard({ device, recent, extra, onOpen }: { device: Device; recent: number; extra?: ReactNode; /** null: a new question */ onOpen: (id: string | null) => void }) {
  const l = useResource(tutorThreads()), open = useCallback(() => onOpen(null), [onOpen]), pick = usePicker("new", open);
  const rows = (l.data ?? []).slice(0, recent);
  return (
    <section className={`tt-card ${device}`} aria-label="Tutor">
      <div className="tt-row">
        <Face mood="curious" size={device === "phone" ? 52 : 84} />
        <div><h3>Stuck on a question?</h3><p>{device === "phone" ? "Show me your working. I'll find where it stops." : "Show me your working and tell me where it stops making sense."}</p></div>
      </div>
      {device === "phone"
        ? <div className="tt-row g"><button className="tt-btn go" onClick={pick.camera}><Ico k="camera" s={18} /> Photo</button><button className="tt-btn" onClick={open}>Type it</button></div>
        : <><Composer id={null} device={device} placeholder="Where are you stuck?" onSent={onOpen} /><div className="tt-row g">{extra}</div></>}
      {rows.length > 0 && device === "ipad" && <h4>Recent</h4>}
      {rows.map((t) => (
        <button key={t.id} className="tt-cont" onClick={() => onOpen(t.id)}>
          <span>{t.title}</span><small>{[t.subject, ago(t.updated)].filter(Boolean).join(", ")}</small><em className={t.solved ? "done" : ""}>{rowState(t)}</em>
        </button>
      ))}
      {pick.inputs}
    </section>
  );
}
