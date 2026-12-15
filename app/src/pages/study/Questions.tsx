import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import { fixLabel } from "../../lib/mistakes";
import type { Dissect, DueCard, SessionStep, SessionView, StepResult } from "../../lib/types";
import { CardImage } from "../../study3/CardImage";
import { Dissection } from "../../study3/Dissection";
import { Grades } from "../../study3/Grades";
import { MistakeLesson } from "../../study3/MistakeLesson";
import { WeakSpots } from "../../study3/WeakSpots";
import { Rich } from "../../ui/Rich";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/** What Cyph's column needs from the running step. `act` drives a dissected answer's replies (the dissect itself is result.dissect). */
export interface Live { sid: string; step: SessionStep | null; result: StepResult | null; act?: (a: "fix" | "hint" | "explain") => void }

/** Questions: the session runs here, one step at a time. With no session open, he picks a topic to practise. */
export function Questions({ sid, onLive, onPractise, onEnd }: {
  sid: string | null; onLive: (l: Live | null) => void; onPractise: (topicId: string) => void; onEnd: () => void;
}) {
  if (!sid) return (
    <>
      <div className="pc-hd"><p>Nothing running right now</p><h2>Practise a <i>topic</i></h2></div>
      <WeakSpots onPractise={onPractise} />
    </>
  );
  return <Runner key={sid} sid={sid} onLive={onLive} onPractise={onPractise} onEnd={onEnd} />;
}

function Runner({ sid, onLive, onPractise, onEnd }: { sid: string; onLive: (l: Live | null) => void; onPractise: (topicId: string) => void; onEnd: () => void }) {
  const [v, setV] = useState<SessionView | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setErr(""); api.studySession(sid).then(setV, (e) => setErr(errText(e))); }, [sid]);
  useEffect(load, [load]);
  const step = v?.step ?? null;
  const result = step?.result ?? null;
  const [fixLine, setFixLine] = useState(false);
  const [lessonFor, setLessonFor] = useState<string | null>(null);
  const cur = useRef(result);
  cur.current = result;
  useEffect(() => { setFixLine(false); setLessonFor(null); }, [step?.q?.id, step?.card?.id, v?.pos]);
  // hint lives in Cyph's column (StudyPC), which owns the hint ladder; fix and explain act on this card
  const act = useCallback((a: "fix" | "hint" | "explain") => {
    const d = cur.current?.dissect;
    if (!d) return;
    if (a === "fix") { setLessonFor(null); setFixLine(true); }
    else if (a === "explain") setLessonFor(d.mistake);
  }, []);
  useEffect(() => { onLive(v && v.state === "open" ? { sid, step, result, act } : null); }, [v, sid, step, result, act, onLive]);
  // a confirm or fix changes the dissection: write it into the step's result so Cyph's line and replies follow it
  const onDissect = useCallback((d: Dissect | null, say?: string) => {
    setV((x) => x && x.step?.result ? { ...x, step: { ...x.step, result: { ...x.step.result, dissect: d ? { ...d, say: say ?? d.say } : null, ...(d || !say ? {} : { headline: say }) } } } : x);
  }, []);
  useEffect(() => () => onLive(null), [onLive]);

  const answer = async (b: Parameters<typeof api.studyStep>[1]) => {
    setBusy(true);
    try { const r = await api.studyStep(sid, b); setV((x) => x && x.step ? { ...x, step: { ...x.step, result: r } } : x); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const next = async () => { setBusy(true); try { setV(await api.studyNext(sid)); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  const end = async () => { setBusy(true); try { setV(await api.studyEnd(sid)); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };

  if (err) return <div className="s3-fail">{err} <button className="s3-btn" onClick={load}>Retry</button></div>;
  if (!v) return <p className="s3-dim">Loading the session…</p>;
  if (v.state !== "open") return <Summary v={v} onEnd={onEnd} />;

  const label = step?.type === "card" ? "Card" : step?.type === "lesson" ? "Quick lesson" : step?.type === "homework" ? "Homework" : "Question";
  return (
    <>
      <div className="pc-hd pc-qhd">
        <div><p>{step?.subject || step?.card?.subject || step?.q?.subject || ""}{(step?.topic || step?.q?.topic || step?.card?.topic) ? `, ${step?.topic || step?.q?.topic || step?.card?.topic}` : ""}</p>
          <h2>{label} <i>{v.pos + 1} of {v.total}</i></h2></div>
        <div className="pc-prog" aria-label={`Step ${v.pos + 1} of ${v.total}`}>
          {v.types.map((_, i) => <i key={i} className={i < v.pos ? "d" : i === v.pos ? "n" : ""} />)}
        </div>
      </div>
      {!step || step.gone ? (
        <div className="s3-card"><p>This one was removed since the session started.</p><div className="s3-row pc-gap"><button className="s3-btn s3-main" onClick={next}>Next</button></div></div>
      ) : step.type === "card" ? <CardStep key={`${v.id}:${v.pos}`} step={step} busy={busy} onGrade={(r) => answer({ rating: r })} onNext={next} />
        : step.type === "lesson" ? <LessonStep step={step} busy={busy} onPick={(o) => answer({ option: o })} onNext={next} />
        : step.type === "homework" ? <HomeworkStep step={step} busy={busy} onDone={() => answer({})} onNext={next} />
        : step.type === "paragraph" ? <ParagraphStep step={step} busy={busy} onTicks={(t) => answer({ ticks: t })} onNext={next} />
        : <QuestionStep key={step.q?.id} step={step} busy={busy} onAnswer={answer} onNext={next} fixLine={fixLine} onDissect={onDissect} onFixDone={() => setFixLine(false)} />}
      {lessonFor && result?.dissect && <MistakeLesson mid={lessonFor} fixLabel={fixLabel(result.dissect)} onPractise={onPractise} onClose={() => setLessonFor(null)}
        onFix={result.dissect.state === "fixed" ? undefined : () => { setLessonFor(null); setFixLine(true); }} />}
      <p className="pc-end"><button onClick={end} disabled={busy}>End for now</button>, Cyph keeps what you did.</p>
    </>
  );
}

function CardStep({ step, busy, onGrade, onNext }: { step: SessionStep; busy: boolean; onGrade: (r: 1 | 2 | 3 | 4) => void; onNext: () => void }) {
  const [shown, setShown] = useState(false);
  const c = step.card!;
  const done = !!step.result;
  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if (e.key === "Enter" && !typing(e.target) && !e.repeat) { e.preventDefault(); if (done) onNext(); else setShown(true); } };
    addEventListener("keydown", kd); return () => removeEventListener("keydown", kd);
  }, [done, onNext]);
  return (
    <div className="s3-card pc-qc">
      {c.why && <small>{c.why}</small>}
      <CardImage imageId={c.image_id} />
      <Rich className="pc-front" text={c.front} />
      {shown || done ? <Rich className="pc-ans" text={c.back} /> : null}
      <div className="pc-gap">
        {done ? <div className="s3-row"><span className="s3-dim">Saved.</span><button className="s3-btn s3-main" onClick={onNext}>Next <kbd className="s3-kb">Enter</kbd></button></div>
          : shown ? <Grades card={{ ...(c as unknown as DueCard), next: c.next ?? { "1": 0, "2": 0, "3": 0, "4": 0 } }} onGrade={onGrade} disabled={busy} />
          : <button className="s3-btn s3-main" onClick={() => setShown(true)}>Show the answer <kbd className="s3-kb">Enter</kbd></button>}
      </div>
    </div>
  );
}

function QuestionStep({ step, busy, onAnswer, onNext, fixLine, onDissect, onFixDone }: {
  step: SessionStep; busy: boolean; onAnswer: (b: { answer?: string; option?: number; value?: string }) => void; onNext: () => void;
  fixLine: boolean; onDissect: (d: Dissect | null, say?: string) => void; onFixDone: () => void;
}) {
  const q = step.q!;
  const r = step.result;
  const [text, setText] = useState("");
  const [opt, setOpt] = useState<number | null>(null);
  const [val, setVal] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const quick = !!q.options?.length;
  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if ((e.key === "t" || e.key === "T") && !typing(e.target) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); box.current?.focus(); } };
    addEventListener("keydown", kd); return () => removeEventListener("keydown", kd);
  }, []);
  const can = quick ? opt !== null : text.trim().length > 0;
  return (
    <>
      <div className="s3-card pc-qc">
        <small>{q.subject}{q.topic ? `, ${q.topic}` : ""}, {q.marks} mark{q.marks === 1 ? "" : "s"}{q.why ? `. ${q.why}` : ""}{q.source ? ` · ${q.source}${q.ref ? " " + q.ref : ""}` : ""}</small>
        <Rich className="pc-qtext" text={q.text} />
      </div>
      {!r ? (
        <div className="pc-work">
          {quick && (
            <div className="pc-opts">
              {q.ask && <p className="pc-ask">{q.ask}</p>}
              <div className="s3-row">{q.options!.map((o, i) => <button key={o} className={"s3-chip" + (opt === i ? " s3-on" : "")} aria-pressed={opt === i} onClick={() => setOpt(i)}>{o}</button>)}</div>
              {q.final_label && <label className="s3-pick">{q.final_label}{q.unit ? ` (${q.unit})` : ""}<input value={val} onChange={(e) => setVal(e.target.value)} /></label>}
            </div>
          )}
          {!quick && <textarea ref={box} className="pc-answer" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write your working and answer here" aria-label="Your answer" />}
          <div className="s3-row">
            <button className="s3-go" disabled={!can || busy} onClick={() => onAnswer(quick ? { option: opt!, value: val } : { answer: text })}>{busy ? "Marking…" : "Mark it"}</button>
            {!quick && <span className="s3-dim">no iPad? press <kbd className="s3-kb">T</kbd> to type</span>}
          </div>
        </div>
      ) : (
        <div className="s3-card pc-mark">
          <p className="s3-h3">{r.score ?? 0} / {r.max ?? q.marks}{r.headline ? <span className="pc-head"> {r.headline}</span> : null}</p>
          {r.points?.length ? (
            <ul className="pc-points">{r.points.map((p, i) => <li key={i} className={p.got ? "ok" : p.got === false ? "no" : "un"}><b>{p.got ? "✓" : p.got === false ? "✗" : "?"}</b> <Rich inline text={p.point} />{p.why ? <small><Rich inline text={p.why} /></small> : null}</li>)}</ul>
          ) : r.explain ? <Rich className="s3-why" text={r.explain} /> : null}
          {r.dissect ? <Dissection d={r.dissect} fixLine={fixLine} onChange={onDissect} onFixDone={onFixDone} />
            : r.slip && <p className="s3-dim">Slip: {r.slip}</p>}
          <div className="s3-row"><button className="s3-btn s3-main" onClick={onNext}>Next</button></div>
        </div>
      )}
    </>
  );
}

function LessonStep({ step, busy, onPick, onNext }: { step: SessionStep; busy: boolean; onPick: (o: number) => void; onNext: () => void }) {
  const l = step.lesson!;
  const r = step.result;
  return (
    <div className="s3-card pc-qc">
      <small>Worked example{l.source ? ` · ${l.source}` : ""}</small>
      <Rich className="pc-qtext" text={l.example.problem} />
      <ol className="pc-steps">{l.example.steps.map((s, i) => <li key={i}><Rich inline text={s} /></li>)}</ol>
      <p className="pc-ask">{l.ask}</p>
      <div className="s3-row">{l.options.map((o, i) => <button key={o} disabled={busy || !!r} className={"s3-chip" + (r && r.answer === i ? " s3-on" : "")} onClick={() => onPick(i)}>{o}</button>)}</div>
      {r && <><p className="s3-why">{r.correct ? "Right. " : "Not quite. "}<Rich inline text={r.explain ?? ""} /></p><button className="s3-btn s3-main" onClick={onNext}>Next</button></>}
    </div>
  );
}

function ParagraphStep({ step, busy, onTicks, onNext }: { step: SessionStep; busy: boolean; onTicks: (t: boolean[]) => void; onNext: () => void }) {
  const q = step.q!;
  const list = q.checklist ?? [];
  const [ticks, setTicks] = useState<boolean[]>(() => list.map(() => false));
  const r = step.result;
  return (
    <div className="s3-card pc-qc">
      <small>{q.subject}, paragraph{q.why ? `. ${q.why}` : ""}</small>
      <p>{q.text}</p>
      {q.plan?.length ? <ol className="pc-steps">{q.plan.map((p) => <li key={p}>{p}</li>)}</ol> : null}
      <p className="s3-dim">Write it by hand, then tick what your paragraph has.</p>
      <div className="pc-ticks">{list.map((c, i) => (
        <label key={c}><input type="checkbox" checked={ticks[i]} disabled={!!r} onChange={(e) => setTicks((t) => t.map((x, j) => (j === i ? e.target.checked : x)))} /> {c}</label>
      ))}</div>
      {r ? <><p className="s3-why">{r.ticked ?? 0} of {r.of ?? list.length}. {r.headline ?? ""}</p><button className="s3-btn s3-main" onClick={onNext}>Next</button></>
        : <button className="s3-btn s3-main" disabled={busy} onClick={() => onTicks(ticks)}>Done</button>}
    </div>
  );
}

function HomeworkStep({ step, busy, onDone, onNext }: { step: SessionStep; busy: boolean; onDone: () => void; onNext: () => void }) {
  const h = step.homework!;
  return (
    <div className="s3-card pc-qc">
      <small>{h.subject} homework, due {h.due}</small>
      <p>{h.title}</p>
      {step.result ? <button className="s3-btn s3-main" onClick={onNext}>Next</button> : <button className="s3-btn s3-main" disabled={busy} onClick={onDone}>I've done it</button>}
    </div>
  );
}

function Summary({ v, onEnd }: { v: SessionView; onEnd: () => void }) {
  const s = v.summary;
  return (
    <>
      <div className="pc-hd"><p>{v.state === "done" ? "All done" : "Stopped for now"}</p><h2>{s?.headline || "Session over"}</h2></div>
      <div className="s3-card">
        <p>{s ? `${s.minutes} min · ${s.cards} card${s.cards === 1 ? "" : "s"}, ${s.good} remembered` : ""}</p>
        {s?.moved.length ? <ul className="pc-points">{s.moved.map((m) => <li key={m.id} className={m.now === "solid" || m.now === "okay" ? "ok" : "no"}>{m.name}: {m.was} to {m.now}</li>)}</ul> : null}
        {s?.next && <p className="s3-why">{s.next}</p>}
        <button className="s3-btn s3-main" onClick={onEnd}>Back to today</button>
      </div>
    </>
  );
}
