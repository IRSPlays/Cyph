/* The Study you open every day: what to do now, the session itself (cards, lessons, questions written with the Pencil,
   homework), and the debrief. Same engine and the same session as the PC and the phone ("desk" device). */
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { MAX_PICS, toPic } from "../../lib/pics";
import { studyInbox, studyNow } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import { afterDispute, dissectReplies, fixLabel, replyLabel } from "../../lib/mistakes";
import { replyAction } from "../../lib/notesCheck";
import type { BoardItem, DebriefOut, Dissect, MarkPoint, Pic, SessionStep, SessionView, StepResult } from "../../lib/types";
import { Dissection } from "../../study3/Dissection";
import { MistakeLesson } from "../../study3/MistakeLesson";
import { errText, Failed, Icon, Rich, setIPadPrefs, Str, useIPadPrefs } from "../kit";
import { InkPad } from "./Ink";
import { boardJpeg, QuestionBoard } from "./QuestionBoard";
import { QuestionPick } from "./QuestionPick";
import { answerImages, firstPick, workBounds, workText } from "../../lib/working";
import { AskCyph } from "./Lesson";
import { useMethod } from "./method/useMethod";
import { say, stopSaying } from "../../lib/voiceOut";

/** Which device this session belongs to on the server: "desk" for the iPad, "phone" for the phone app. */
export let DEVICE = "desk";
export const setStudyDevice = (d: string) => { DEVICE = d; };
export type Go = (to: "debrief" | "inbox" | "library", topic?: string) => void;
const daysWord = (n: number) => (n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

/* ------------------------------------------------------------------------------------------------ now */
export function NowPane({ start, resume, go }: { start: (kind?: string, topic?: string) => void; resume: (id: string) => void; go: Go }) {
  const now = useResource(studyNow(DEVICE));
  const inbox = useResource(studyInbox());
  const d = now.data;
  if (!d) return <div className="ip-card"><Failed res={now} />{!now.error && <p className="ip-small">Looking at what you have…</p>}</div>;
  const hw = async (id: string) => { try { await api.studyHomeworkDone(id); toast("Homework ticked off."); void now.refresh(); } catch (e) { toast(errText(e)); } };
  const label = d.state === "ready" ? (d.kind === "comeback" ? "Welcome back" : d.kind === "prep" ? "Test prep" : "Today's session") : d.state === "open" ? "In progress" : d.state === "done" ? "Done today" : d.state === "idle" ? "Nothing is due" : "Nothing in my head yet";
  return (
    <div className="ip-sgrid">
      <div className="ip-col ip-rise" style={{ gap: 16, overflow: "auto" }}>
        <div className={"ip-card" + (d.state === "ready" ? " ip-glow" : "")}>
          <div className="ip-now">
            <div className="ip-ring" style={{ "--p": d.state === "done" ? 100 : d.state === "ready" ? 100 : 0 } as React.CSSProperties}><div>{d.minutes || "–"}<small>min</small></div></div>
            <div>
              <div className="ip-lbl">{label}{d.test && <><span className="ip-sp" /><span style={{ color: "var(--am)" }}>{d.test.subject} test {daysWord(d.test.days)}</span></>}</div>
              <p className="ip-say">{d.headline}</p>
              {d.state === "ready" && <ol className="ip-steplist ip-rows">{d.steps.map((s, i) => <li key={i}><u>{i + 1}</u><div>{s.label}<small>{s.sub}</small></div><em>{s.min} min</em></li>)}</ol>}
              <div className="ip-row2" style={{ marginTop: 12 }}>
                {d.state === "ready" && <><button className="ip-chip go lg" onClick={() => start(d.kind === "comeback" ? "comeback" : "")}>Start · {d.minutes} min</button><button className="ip-chip" onClick={() => start("mini")}>Just 3 cards</button></>}
                {d.state === "open" && d.session && <><button className="ip-chip go lg" onClick={() => resume(d.session!)}>Continue{d.session_device && d.session_device !== DEVICE ? ` (from your ${d.session_device === "phone" ? "phone" : "PC"})` : ""}</button><button className="ip-chip" onClick={() => start(d.kind)}>Start a fresh one</button></>}
                {d.state === "done" && <button className="ip-chip lg" onClick={() => start("more")}>One more · 5 min</button>}
                {d.state === "idle" && <button className="ip-chip lg" onClick={() => start("more")}>A bit of the weakest topic</button>}
                {d.state === "empty" && <button className="ip-chip go lg" onClick={() => go("inbox")}>Open the inbox</button>}
              </div>
              {d.state === "empty" && <p className="ip-small" style={{ marginTop: 10 }}>I have nothing to ask you yet. Drop a worksheet in the inbox, or tell me about a test in chat.</p>}
            </div>
          </div>
        </div>
        <div className="ip-two">
          <button className="ip-card ip-link" onClick={() => go("debrief")}>
            <div className="ip-lbl">Debrief<span className="ip-sp" /><span>{d.debrief.done ? "done today" : "one line counts"}</span></div>
            <p className="ip-say" style={{ fontSize: 20 }}>{d.debrief.done ? "You told me about today. Nice." : d.debrief.open ? "Finish telling me about today." : "Okay, spill. One thing school put in your head today?"}</p>
          </button>
          <button className="ip-card ip-link" onClick={() => go("inbox")}>
            <div className="ip-lbl">Inbox<span className="ip-sp" /><span>{d.inbox.reading ? "reading…" : `${d.inbox.today} filed today`}</span></div>
            <p className="ip-small">{(inbox.data ?? []).slice(0, 3).map((i) => i.title).join(" · ") || "Nothing yet. Snap a worksheet."}</p>
          </button>
        </div>
        {d.homework.length > 0 && (
          <div className="ip-card">
            <div className="ip-lbl">Homework</div>
            <div className="ip-rows">{d.homework.map((h) => <div key={h.id} className="ip-due"><span><b>{h.title}</b><small className="ip-small" style={{ display: "block" }}>{h.subject} · due {h.due}</small></span><button className="ip-chip sm go" onClick={() => void hw(h.id)}>Done</button></div>)}</div>
          </div>
        )}
        <div className="ip-card">
          <div className="ip-lbl">Weakest right now<span className="ip-sp" /><span>tap one to open it</span></div>
          <div className="ip-rows">{d.weak.map((w) => <button key={w.id} className="ip-weak" onClick={() => go("library", w.id)}><div className="ip-weak-t"><b>{w.name}</b><small className="ip-small">{w.subject}{w.test ? ` · test ${w.test}` : ""}</small></div><Str s={w.label} /></button>)}</div>
          {!d.weak.length && <p className="ip-small">Nothing weak yet. Do a session and I'll find something.</p>}
        </div>
      </div>
      <AskCyph subject={d.weak[0]?.subject} topic={d.weak[0]?.name} suggest={[...d.weak.slice(0, 2).map((w) => `Show me ${w.name}`), "How do I remember what I just learned?"]} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ the runner */
export function Runner({ view, onView, onExit, onPause, onMore, onPractise, go }: { view: SessionView; onView: (v: SessionView) => void; onExit: () => void; onPause?: () => void; onMore: () => void; onPractise?: (topicId: string) => void; go: Go }) {
  const [busy, setBusy] = useState(false);
  const [cy, setCy] = useState(false);              // Ask Cyph starts closed: he opens it when he wants to ask
  const [chip, setChip] = useState<{ at: string; text: string } | null>(null);   // a chip tapped under the method, for this step only
  const [missed, setMissed] = useState("");          // the card step whose method he watched: it can only be Missed it
  const sq = view.state === "open" ? view.step?.q : undefined, sc = view.state === "open" ? view.step?.card : undefined;
  const method = useMethod(sq ? { id: sq.id, text: sq.text, subject: sq.subject, topic: sq.topic, session: view.id }
    : sc ? { card: sc.id, text: sc.front, subject: sc.subject, topic: sc.topic, session: view.id } : null, (c) => { setChip({ at: view.id + ":" + view.pos, text: c }); setCy(true); });
  const act = async (f: () => Promise<SessionView>) => { if (busy) return; setBusy(true); try { onView(await f()); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  if (view.state !== "open") return <Done view={view} onExit={onExit} onMore={onMore} go={go} />;
  const st = view.step;
  const next = () => void act(() => api.studyNext(view.id));
  const q = st?.q, card = st?.card;
  const ctx = q ? { subject: q.subject, topic: q.topic, question: q.text } : card ? { subject: card.subject, topic: card.topic, question: card.front } : st?.lesson ? { subject: st.subject, topic: st.topic } : {};
  const split = !!q && (q.mode === "full" || q.mode === "paragraph");     // paper on the left, everything else beside it
  const seed = chip?.at === view.id + ":" + view.pos ? chip.text : undefined;
  const aside = cy ? <AskCyph key={"cy:" + view.id + ":" + view.pos + (seed ?? "")} {...ctx} seed={seed} onMethod={q ? () => void method.open?.() : card ? () => { const at = view.id + ":" + view.pos; void method.open?.().then((ok) => ok && setMissed(at)); } : undefined} onClose={() => { setCy(false); setChip(null); }} /> : null;
  return (
    <div className="ip-sess">
      <div className="ip-sesstop">
        <div className="ip-prog" aria-label={`step ${view.pos + 1} of ${view.total}`}>{view.types.map((_, i) => <i key={i} className={i < view.pos ? "d" : i === view.pos ? "n" : ""} />)}</div>
        <span className="ip-small">step {view.pos + 1} of {view.total}</span>
        <button className={"ip-chip sm" + (cy ? " on" : "")} onClick={() => setCy(!cy)}>{cy ? "Hide Cyph" : "Ask Cyph"}</button>
        {onPause && <button className="ip-chip sm" onClick={onPause}>Leave for now</button>}
        <button className="ip-chip sm co" onClick={() => void act(() => api.studyEnd(view.id))}>End</button>
      </div>
      {st && split
        ? <Step key={view.id + ":" + view.pos} sid={view.id} step={st} busy={busy} next={next} aside={aside} onPractise={onPractise} />
        : <div className={"ip-sgrid" + (cy ? "" : " solo")}>
            {st ? <Step key={view.id + ":" + view.pos} sid={view.id} step={st} busy={busy} next={next} onPractise={onPractise} missed={missed === view.id + ":" + view.pos} /> : <div className="ip-card"><p className="ip-say">That one is gone.</p><button className="ip-chip go" onClick={next}>Next</button></div>}
            {aside}
          </div>}
      {method.node}
    </div>
  );
}

function Step({ sid, step, busy, next, aside, onPractise, missed }: { sid: string; step: SessionStep; busy: boolean; next: () => void; aside?: React.ReactNode; onPractise?: (topicId: string) => void; missed?: boolean }) {
  const [res, setRes] = useState<StepResult | null>(step.result);
  const send = async (b: Parameters<typeof api.studyStep>[1]) => { try { const r = await api.studyStep(sid, b); setRes(r); return r; } catch (e) { toast(errText(e)); return null; } };
  const nextBtn = <button className="ip-chip go lg" disabled={busy} onClick={next}>Next</button>;
  if (step.type === "card" && step.card) return <CardStep card={step.card} res={res} send={send} next={next} busy={busy} missed={!!missed} />;
  if (step.type === "lesson" && step.lesson) {
    const l = step.lesson;
    return (
      <div className="ip-card ip-scroll ip-rise">
        <div className="ip-lbl"><b>●</b> 3-minute lesson · {step.subject} · {step.topic}</div>
        {step.why && <p className="ip-small" style={{ marginBottom: 10 }}>{step.why}</p>}
        <div className="ip-card ip-inner"><div className="ip-lbl">Worked example</div><div className="ip-qtext" style={{ fontSize: 22 }}><Rich text={l.example.problem} /></div>
          <ol className="ip-steplist ip-rows">{l.example.steps.map((s, i) => <li key={i}><u>{i + 1}</u><div><Rich text={s} inline /></div><em /></li>)}</ol></div>
        {l.source && <p className="ip-small" style={{ margin: "8px 0" }}>From your notes: {l.source}</p>}
        <div className="ip-lbl" style={{ marginTop: 14 }}>Your turn</div>
        <div className="ip-qtext"><Rich text={l.ask} /></div>
        {l.options.map((o, i) => <button key={i} className={"ip-opt" + (res ? (i === res.answer ? " ok" : " no") : "")} disabled={!!res} onClick={() => void send({ option: i })}><Rich text={o} inline /></button>)}
        {res && <><p className="ip-say" style={{ fontSize: 20, margin: "10px 0" }}>{res.correct ? "Yes, that's it." : "Not quite."} <Rich text={res.explain ?? ""} inline /></p>{nextBtn}</>}
      </div>
    );
  }
  if (step.type === "homework" && step.homework) {
    const h = step.homework;
    return (
      <div className="ip-card ip-rise">
        <div className="ip-lbl">Homework · {h.subject}</div>
        <p className="ip-qtext">{h.title}</p>
        <p className="ip-small" style={{ marginBottom: 14 }}>Due {h.due}. I can't do this one for you. Tell me when it's done.</p>
        {res ? nextBtn : <div className="ip-row2"><button className="ip-chip go lg" onClick={() => void send({})}>Done</button><button className="ip-chip" onClick={next}>Not now</button></div>}
      </div>
    );
  }
  if (step.q) return <QuestionStep sid={sid} step={step} res={res} setRes={setRes} send={send} next={next} busy={busy} aside={aside} onPractise={onPractise} />;
  return <div className="ip-card"><p className="ip-say">That one is gone.</p>{nextBtn}</div>;
}

function CardStep({ card, res, send, next, busy, missed }: { card: NonNullable<SessionStep["card"]>; res: StepResult | null; send: (b: { grade: number }) => Promise<unknown>; next: () => void; busy: boolean; missed: boolean }) {
  const [flip, setFlip] = useState(!!res);
  const grade = async (g: number) => { if (await send({ grade: missed ? 0 : g })) next(); };   // after the method it is always Missed it (the server agrees)
  const flag = async () => { try { const r = await api.studyFlagCard(card.id); toast(r.rule || "Binned."); next(); } catch (e) { toast(errText(e)); } };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea,[contenteditable]")) return;
      if (e.key === " ") { e.preventDefault(); setFlip(true); } else if (flip && e.key === "1") void grade(0); else if (flip && e.key === "2") void grade(2);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  return (
    <div className="ip-card ip-rise">
      <div className="ip-lbl">{card.subject} · {card.topic}<span className="ip-sp" /><button className="ip-chip sm" onClick={() => void flag()}>⚑ Bad card</button></div>
      {card.why && <p className="ip-small" style={{ marginBottom: 10 }}>{card.why}</p>}
      {card.image_id && <Figure id={card.image_id} />}
      <div className={"ip-flash" + (flip ? " flip" : "")} role="button" tabIndex={0} aria-label="flip the card" onClick={() => setFlip(true)}>
        <div><div className="f"><small>QUESTION</small><Rich text={card.front} /></div><div className="b"><small>ANSWER</small><Rich text={card.back} /></div></div>
      </div>
      <div className="ip-row2" style={{ justifyContent: "center", marginTop: 16 }}>
        {!flip ? <button className="ip-chip go lg" onClick={() => setFlip(true)}>Show answer</button>
          : <><button className="ip-chip co lg" disabled={busy} onClick={() => void grade(0)}>Missed it</button>{!missed && <button className="ip-chip go lg" disabled={busy} onClick={() => void grade(2)}>Got it</button>}</>}
      </div>
      {missed && <p className="ip-small" style={{ textAlign: "center", marginTop: 8 }}>You watched the method, so this card counts as Missed it.</p>}
    </div>
  );
}

function Figure({ id }: { id: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => { let on = true; setSrc(""); api.studyFile(id).then((f) => on && setSrc(`data:${f.mime};base64,${f.data}`)).catch(() => undefined); return () => { on = false; }; }, [id]);
  return src ? <img className="ip-fig" src={src} alt="the diagram from your worksheet" /> : null;
}

function QuestionStep({ sid, step, res, setRes, send, next, busy, aside, onPractise }: { sid: string; step: SessionStep; res: StepResult | null; setRes: (r: StepResult) => void; send: (b: Parameters<typeof api.studyStep>[1]) => Promise<StepResult | null>; next: () => void; busy: boolean; aside?: React.ReactNode; onPractise?: (topicId: string) => void }) {
  const q = step.q!;
  const [text, setText] = useState("");
  const [pics, setPics] = useState<Pic[]>([]);
  const [opt, setOpt] = useState<number | null>(null);
  const [val, setVal] = useState("");
  const [ticks, setTicks] = useState<boolean[]>([]);
  const [hints, setHints] = useState<string[]>(step.hints ?? []);
  const [lastHint, setLastHint] = useState(false);
  const [sending, setSending] = useState(false);
  const ip = useIPadPrefs();
  const [how, setHow] = useState(() => firstPick(ip.qWrite));      // a written question: ask, or open the way he went last time
  const [work, setWork] = useState<BoardItem[]>([]);              // his working on the question board, kept while he switches
  const [sent, setSent] = useState<string | null>(null);     // the working JPEG he was marked on; null when typed or photos only
  const file = useRef<HTMLInputElement>(null);
  const go = async (b: Parameters<typeof api.studyStep>[1]) => { setSending(true); try { await send(b); } finally { setSending(false); } };
  const hint = async () => { try { const r = await api.studyHint(sid); setHints(r.hints); setLastHint(r.last); } catch (e) { toast(errText(e)); } };
  const addPics = async (fs: FileList | null) => {
    try { const got: Pic[] = []; for (const f of Array.from(fs ?? [])) got.push(await toPic(f)); setPics((p) => [...p, ...got].slice(0, how === "board" ? MAX_PICS - 1 : MAX_PICS)); /* the board picture takes one place */ } catch (e) { toast(errText(e)); }
    if (file.current) file.current.value = "";
  };
  const source = q.origin === "cyph" ? "made by Cyph, not from your notes" : [q.source && `from ${q.source}`, q.ref].filter(Boolean).join(", ");
  const head = (
    <>
      <div className="ip-lbl"><b>●</b> {q.subject} · {q.topic}{q.marks > 1 ? ` · ${q.marks} marks` : ""}<span className="ip-sp" /><span>{source}</span></div>
      {q.why && <p className="ip-small" style={{ marginBottom: 6 }}>{q.why}</p>}
    </>
  );
  const hintBox = !res && (
    <div style={{ marginTop: 10 }}>
      {hints.length > 0 && <div className="ip-ladder">{[0, 1, 2, 3].map((n) => <i key={n} className={n < hints.length ? "on" : ""} />)}<span>HINT {hints.length} OF 4</span></div>}
      {hints.map((h, i) => <div key={i} className="ip-hint"><b>{i + 1}</b><Rich text={h} inline /></div>)}
      {!lastHint && hints.length < 4 && <button className="ip-chip sm am" style={{ marginTop: 8 }} onClick={() => void hint()}>{hints.length ? "Another hint" : "Stuck? Give me a hint"}</button>}
    </div>
  );
  const after = res && <Marked res={res} q={q} setRes={setRes} next={next} busy={busy} image={sent ? "data:image/jpeg;base64," + sent : undefined} onHint={() => void hint()} onPractise={onPractise} />;

  if (q.mode === "quick") {
    const needVal = !!q.final_label;
    return (
      <div className="ip-card ip-scroll ip-rise">{head}{q.figure && <Figure id={q.figure} />}
        <div className="ip-qtext"><Rich text={q.ask ?? q.text} /></div>
        {(q.options ?? []).map((o, i) => <button key={i} className={"ip-opt" + (opt === i ? " pick" : "") + (res && res.answer === i ? " ok" : "")} disabled={!!res} onClick={() => setOpt(i)}><Rich text={o} inline /></button>)}
        {needVal && !res && <label className="ip-fld"><span>{q.final_label}</span><span className="ip-row2" style={{ flexWrap: "nowrap" }}><input className="ip-in" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} placeholder="a number" />{q.unit && <i>{q.unit}</i>}</span></label>}
        {!res && <button className="ip-chip go lg" style={{ marginTop: 12 }} disabled={sending || opt === null || (needVal && !val.trim())} onClick={() => void go({ option: opt ?? -1, value: val })}>{sending ? "Checking…" : "Check"}</button>}
        {hintBox}{after}
      </div>
    );
  }
  if (q.mode === "plan") {
    return (
      <div className="ip-card ip-scroll ip-rise">{head}
        <div className="ip-qtext"><Rich text={q.text} /></div>
        <div className="ip-lbl">Plan it, don't write it</div>
        <ol className="ip-steplist ip-rows">{(q.plan ?? []).map((p, i) => <li key={i}><u>{i + 1}</u><div><Rich text={p} inline /></div><em /></li>)}</ol>
        {!res ? <div className="ip-row2"><button className="ip-chip lg" onClick={() => void go({ had: false })}>Not yet</button><button className="ip-chip go lg" onClick={() => void go({ had: true })}>I have a plan</button></div>
          : <><p className="ip-say" style={{ fontSize: 20, margin: "10px 0" }}>{res.had ? "Good. A plan beats a blank page." : "That's fine. Take the points above, then try again."}</p><button className="ip-chip go lg" disabled={busy} onClick={next}>Next</button></>}
      </div>
    );
  }
  if (q.mode === "paragraph") {
    const list = q.checklist ?? [];
    return (
      <div className="ip-qsplit ip-rise">
        <InkPad disabled={!!res} banner={<><b>{q.subject} · weekly paragraph.</b> <Rich text={q.text} inline /></>} />
        <div className="ip-qside">
        <div className="ip-card ip-scroll">
          {q.figure && <Figure id={q.figure} />}
          <div className="ip-lbl">Check it yourself</div>
          {list.map((c, i) => <label key={i} className="ip-tickrow"><input type="checkbox" disabled={!!res} checked={!!ticks[i]} onChange={(e) => setTicks((t) => { const n = [...t]; n[i] = e.target.checked; return n; })} /><span><Rich text={c} inline /></span></label>)}
          <p className="ip-small" style={{ margin: "10px 0" }}>{res ? `${res.ticked} of ${res.of} ticked. ` : ""}I don't mark writing. When your teacher marks real work, tell me the score in chat. That's the number I trust.</p>
          {res ? <button className="ip-chip go lg" disabled={busy} onClick={next}>Next</button> : <button className="ip-chip go lg" disabled={sending} onClick={() => void go({ ticks: list.map((_, i) => !!ticks[i]), answer: "" })}>Done</button>}
        </div>
        {aside}
        </div>
      </div>
    );
  }
  // full: written out on a whole board, or typed; marked against the scheme
  const title = [q.subject, q.topic, q.marks > 1 ? `${q.marks} marks` : ""].filter(Boolean).join(" · ");
  const pick = (h: "board" | "type") => { setHow(h); setIPadPrefs({ qWrite: h === "board" }); };
  const onBoard = how === "board";
  const mark = async () => {
    setSending(true);
    try {
      const shot = onBoard ? boardJpeg(work) : null;
      const { images, work: at } = answerImages(pics.map(({ mime, data }) => ({ mime, data })), shot);
      setSent(shot);
      await send({ answer: onBoard ? workText(work) : text, images, ...(at !== undefined ? { work: at } : {}) });
    } finally { setSending(false); }
  };
  const ready = onBoard ? !!workBounds(work) || pics.length > 0 : !!text.trim() || pics.length > 0;
  const photos = (
    <>
      <input ref={file} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => void addPics(e.target.files)} />
      {pics.length > 0 && <div className="ip-thumbs">{pics.map((p, i) => <span key={i}><img src={p.url} alt={`working ${i + 1}`} /><button aria-label="remove" onClick={() => setPics((x) => x.filter((_, j) => j !== i))}>✕</button></span>)}</div>}
    </>
  );
  const check = !res && (
    <>
      <div className="qbf-actions">
        <button className="ip-chip go lg" disabled={sending || !ready} onClick={() => void mark()}>{sending ? "Marking…" : "Check my answer"}</button>
        <button className="ip-chip sm" onClick={() => file.current?.click()}><Icon k="photo" size={13} /> Photo{pics.length ? ` (${pics.length})` : ""}</button>
        {!onBoard && <button className="ip-chip sm" onClick={() => pick("board")}>Write it out instead</button>}
      </div>
      {photos}
    </>
  );
  if (how === "ask" && !res) {
    return <QuestionPick text={q.text} marks={q.marks} head={head} figure={q.figure ? <Figure id={q.figure} /> : undefined} onPick={pick} />;
  }
  if (onBoard && !(res && !work.length)) {                       // a marked question reopened later has no board to show
    return (
      <QuestionBoard items={work} setItems={setWork} title={title} done={!!res} busy={sending} lastWork={q.last_work || undefined}
        ask={{ subject: q.subject, topic: q.topic, question: q.text, id: q.id, session: sid }} onBack={() => setHow("ask")} onType={() => pick("type")}>
        {head}
        <div className="ip-qtext"><Rich text={q.text} /></div>
        {q.figure && <Figure id={q.figure} />}
        {check}
        {!res && !ready && <p className="ip-small">Write your working on the board. I read your handwriting and mark it like an examiner.</p>}
        {hintBox}{after}
      </QuestionBoard>
    );
  }
  return (
    <div className="ip-qsplit ip-rise">
      <div className="ip-card ip-col"><div className="ip-qbanner" style={{ margin: 0 }}><b>Q.</b> <Rich text={q.text} inline /></div><textarea className="ip-in" style={{ flex: 1, minHeight: 240 }} placeholder="Show your working, one line per step" value={text} disabled={!!res} onChange={(e) => setText(e.target.value)} /></div>
      <div className="ip-qside">
      <div className="ip-card ip-scroll">
        {head}
        {q.figure && <Figure id={q.figure} />}
        {check}
        {hintBox}{after}
      </div>
      {aside}
      </div>
    </div>
  );
}

const MARK = (p: MarkPoint) => (p.got === true ? "✓" : p.got === false ? "✗" : "?");
function Marked({ res, q, setRes, next, busy, image, onHint, onPractise }: {
  res: StepResult; q: NonNullable<SessionStep["q"]>; setRes: (r: StepResult) => void; next: () => void; busy: boolean; image?: string; onHint?: () => void; onPractise?: (topicId: string) => void;
}) {
  const [again, setAgain] = useState(false);
  const [fixLine, setFixLine] = useState(false);
  const [lesson, setLesson] = useState(false);
  const d = res.dissect ?? null;
  // a confirm or fix changes the dissection; "that line is right" (no dissect) leaves Cyph's answer as the headline
  const onDissect = (nd: Dissect | null, said?: string) => setRes({ ...res, dissect: nd ? { ...nd, say: said ?? nd.say } : null, ...(nd || !said ? {} : { headline: said }) });
  const pick = (label: string) => {
    switch (replyAction(label)) {
      case "fix": setLesson(false); setFixLine(true); break;
      case "hint": onHint?.(); break;
      case "explain": setLesson(true); break;
    }
  };
  const [given, setGiven] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [flagged, setFlagged] = useState<string | null>(null);
  const dispute = async () => {
    if (!res.attempt || again) return;
    setAgain(true);
    try { const r = await api.studyDispute(res.attempt); setRes(afterDispute(res, r)); setGiven(r.changed); if (!r.changed) toast("I looked again. I'd still mark it the same."); }
    catch (e) { toast(errText(e)); } finally { setAgain(false); }
  };
  const flag = async (reason: string) => { try { setFlagged((await api.studyFlagQuestion(q.id, reason)).rule || "Binned."); } catch (e) { toast(errText(e)); } };
  if (flagged !== null) return <div style={{ marginTop: 14 }}><div className="ip-lbl">Cyph changed</div><p className="ip-say" style={{ fontSize: 20 }}>Fair. That one was mine, and it was bad.</p><p className="ip-small" style={{ margin: "6px 0 12px" }}>{flagged}</p><button className="ip-chip go lg" onClick={next}>Next question</button></div>;
  const perfect = res.score !== undefined && res.max !== undefined && res.score === res.max;
  const scored = res.score !== undefined && res.max !== undefined;
  return (
    <div style={{ marginTop: 14 }}>
      {scored && <div className="ip-row2" style={{ alignItems: "baseline", gap: 12 }}><span className={"ip-score" + (perfect ? "" : " part")}>{res.score}/{res.max}</span><span className="ip-small">{q.key === "printed" ? "your teacher's mark scheme" : "Cyph's marking"}</span></div>}
      {res.headline && <p className="ip-say" style={{ fontSize: 20, margin: "6px 0" }}>{res.headline}</p>}
      {res.correct !== undefined && !scored && <p className="ip-say" style={{ fontSize: 20 }}>{res.correct ? "Yes, that's it." : "Not quite."} <Rich text={res.explain ?? ""} inline /></p>}
      {res.unsure && <p className="ip-small" style={{ color: "var(--am)" }}>I'm not sure about this one. Check it against your own working.</p>}
      {(res.points ?? []).map((p, i) => (
        <div key={i} className={"ip-pt " + (p.got === true ? "ok" : p.got === false ? "no" : "")} style={{ animationDelay: `${i * 0.08}s` }}>
          <i>{MARK(p)}</i>
          <div><Rich text={p.point} inline />{p.got === true && p.quote && <small><Rich text={`“${p.quote}”`} inline /></small>}{p.got !== true && p.why && <small><Rich text={p.why} inline /></small>}{p.checked && <small>Number checked by calculation.</small>}</div>
        </div>
      ))}
      {d ? (
        <div className="ip-dlight" style={{ marginTop: 10 }}>
          <p className="ip-say" style={{ fontSize: 18, margin: "4px 0 8px" }}><Rich text={d.say} inline /></p>
          <Dissection d={d} image={image} fixLine={fixLine} onChange={onDissect} onFixDone={() => setFixLine(false)} />
          <div className="ip-row2" style={{ marginTop: 8 }}>
            {dissectReplies(d).map((a) => { const label = replyLabel(a, d); return <button key={a} className={"ip-chip sm" + (a === "fix" ? " am" : "")} onClick={() => pick(label)}>{label}</button>; })}
          </div>
          {lesson && <MistakeLesson mid={d.mistake} className="ip-sheet center ip-mlesson" fixLabel={fixLabel(d)} onPractise={onPractise} onClose={() => setLesson(false)}
            onFix={d.state === "fixed" ? undefined : () => { setLesson(false); setFixLine(true); }} />}
        </div>
      ) : res.slip && <p className="ip-small" style={{ marginTop: 8 }}>Your usual slip: {res.slip}</p>}
      {given && <p className="ip-small" style={{ color: "var(--ne)" }}>I checked again. Mark given. My bad.</p>}
      <div className="ip-row2" style={{ marginTop: 14 }}>
        <button className="ip-chip go lg" disabled={busy} onClick={next}>Next</button>
        {!perfect && res.attempt && <button className="ip-chip" disabled={again} onClick={() => void dispute()}>{again ? "Looking again…" : "I think I'm right"}</button>}
        <button className="ip-chip sm" onClick={() => setFlagOpen(!flagOpen)}>⚑ Bad question</button>
      </div>
      {flagOpen && (
        <div className="ip-col" style={{ marginTop: 10, gap: 0 }}>
          <div className="ip-lbl">What's wrong with it?</div>
          <button className="ip-opt" onClick={() => void flag("not_in_notes")}>It's not in my notes</button>
          <button className="ip-opt" onClick={() => void flag("wrong")}>The answer is wrong</button>
          <button className="ip-opt" onClick={() => void flag("confusing")}>It makes no sense</button>
        </div>
      )}
    </div>
  );
}

function Done({ view, onExit, onMore, go }: { view: SessionView; onExit: () => void; onMore: () => void; go: Go }) {
  const s = view.summary;
  if (view.state === "ended" || !s) return <div className="ip-card ip-rise" style={{ maxWidth: 620 }}><p className="ip-say">No problem. Nothing lost.</p><button className="ip-chip go lg" style={{ marginTop: 14 }} onClick={onExit}>Back</button></div>;
  return (
    <div className="ip-card ip-rise" style={{ maxWidth: 720 }}>
      <div className="ip-lbl"><b>●</b> Session done</div>
      <p className="ip-say" style={{ fontSize: 32 }}>{s.headline}</p>
      <p className="ip-small" style={{ margin: "6px 0 14px" }}>{s.minutes} min{s.cards ? ` · ${s.good} of ${s.cards} cards` : ""}</p>
      {s.moved.length > 0 && <><div className="ip-lbl">What moved</div><div className="ip-rows">{s.moved.map((m) => <div key={m.id} className="ip-due"><b>{m.name}</b><span className="ip-row2">{m.was !== m.now ? <><Str s={m.was} />→<Str s={m.now} /></> : <Str s={m.now} />}</span></div>)}</div></>}
      {s.next && <p className="ip-small" style={{ marginTop: 12 }}>Next time I'd look at <b style={{ color: "var(--tx)" }}>{s.next}</b>.</p>}
      <div className="ip-row2" style={{ marginTop: 16 }}>
        <button className="ip-chip go lg" onClick={onExit}>Done</button>
        <button className="ip-chip" onClick={onMore}>One more, 5 min</button>
        <button className="ip-chip" onClick={() => { onExit(); go("debrief"); }}>Tell me what stuck</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ debrief */
export function Debrief({ done }: { done: () => void }) {
  const now = useResource(studyNow(DEVICE));
  const [turns, setTurns] = useState<{ who: "you" | "cyph"; text: string }[]>([]);
  const [text, setText] = useState("");
  const [out, setOut] = useState<DebriefOut | null>(null);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(() => { try { return localStorage.getItem("cyph.ex.voice") === "1"; } catch { return false; } });
  const feed = useRef<HTMLDivElement>(null);
  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" }); }, [turns.length, busy]);
  useEffect(() => () => stopSaying(), []);
  const flipVoice = () => setVoice((v) => { try { localStorage.setItem("cyph.ex.voice", v ? "0" : "1"); } catch { /* private mode */ } if (v) stopSaying(); return !v; });
  const send = async (finish = false) => {
    if (busy || (!text.trim() && !finish)) return;
    const said = text.trim();
    if (said) setTurns((t) => [...t, { who: "you", text: said }]);
    setBusy(true);
    try {
      const r = await api.studyDebrief(said, finish); setTurns(r.turns); setOut(r); setText("");
      const reply = r.turns[r.turns.length - 1];
      if (voice && reply?.who === "cyph") void say(reply.text);
      if (r.done) { void now.refresh(); toast("Counts as studied."); }
    }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const result = out ?? (now.data?.debrief.done ? now.data.debrief.result : null);
  const finished = !!out?.done || (!!now.data?.debrief.done && !out);
  return (
    <div className="ip-sgrid">
      <div className="ip-card ip-col ip-rise" style={{ minHeight: 0 }}>
        <div className="ip-askfeed" ref={feed}>
          {!turns.length && <p className="ip-msg c">{finished ? "You already told me about today." : "Home? Good. One thing you learned today, in your own words. One line counts."}</p>}
          {turns.map((t, i) => <p key={i} className={"ip-msg " + (t.who === "you" ? "me" : "c")}>{t.text}</p>)}
          {busy && <div className="ip-msg c ip-think"><i /><i /><i /></div>}
        </div>
        <div className="ip-compose">
          <textarea rows={2} value={text} disabled={!!out?.done} placeholder="Type it like you'd say it. Enter to send." onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
          <button className="ip-round go" disabled={busy || !text.trim()} onClick={() => void send()} aria-label="send"><Icon k="send" size={16} /></button>
        </div>
        <div className="ip-row2">
          {turns.length > 0 && !out?.done && <button className="ip-chip" disabled={busy} onClick={() => void send(true)}>That's all for today</button>}
          {(out?.done || finished) && <button className="ip-chip go" onClick={done}>Back to Now</button>}
          <span className="ip-sp" />
          <button className="ip-chip" aria-pressed={voice} style={voice ? { borderColor: "var(--ne)" } : undefined} onClick={flipVoice}>{voice ? "Reading replies aloud" : "Read replies aloud"}</button>
        </div>
      </div>
      <div className="ip-card ip-rise">
        <div className="ip-lbl">What I heard</div>
        <div className="ip-rows">{(result?.topics ?? []).map((t, i) => <div key={i} className="ip-due"><span><b>{t.topic}</b><small className="ip-small" style={{ display: "block" }}>{t.subject}{t.gap ? ` · missing: ${t.gap}` : ""}</small></span><span className={"ip-str " + (t.state === "solid" ? "solid" : t.state === "shaky" ? "okay" : "weak")}>{t.state.toUpperCase()}</span></div>)}</div>
        {!result?.topics.length && <p className="ip-small">Nothing yet. Say one thing.</p>}
        <div className="ip-lbl" style={{ marginTop: 16 }}>What I did</div>
        <p className="ip-small">{result ? `${result.cards} card${result.cards === 1 ? "" : "s"} made from the gaps.` : "I'll make cards from the gaps."}</p>
      </div>
    </div>
  );
}
