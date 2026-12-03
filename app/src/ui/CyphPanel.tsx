import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { CyphReply, Lesson } from "../lib/lesson";
import { toast } from "../lib/toast";
import type { CyphEngine } from "../face/engine";
import { CyphCanvas } from "./CyphCanvas";
import { Explainer } from "./Explainer";
import { Rich } from "./Rich";
import { errText } from "./StudyParts";
import "../styles/explain.css";
import "../styles/cyphpanel.css";

/* Cyph beside the work. Ask him anything; when showing beats telling he answers with a lesson that plays as an animation
   (ui/Explainer.tsx). With a question on screen he teaches the idea with a different example and never solves it. */

type Msg = { id: number; role: "user" | "cyph"; text: string; lesson?: Lesson | null; chips?: string[]; subject?: string | null; fresh?: boolean };

export interface CyphPanelProps {
  /** the subject's name or id, so his cards and examples fit it */
  subject?: string;
  topic?: string;
  /** the question on screen, if any: he must not solve it */
  question?: string;
  /** a first thing to say, sent when the panel opens (the "I forgot this" button on a topic) */
  seed?: string;
  suggest?: string[];
  big?: boolean;
  onClose?: () => void;
  className?: string;
}

let nextId = 1;

export function CyphPanel({ subject, topic, question, seed, suggest, big = false, onClose, className = "" }: CyphPanelProps) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const engine = useRef<CyphEngine | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const seeded = useRef<string | null>(null);

  const mood = useCallback((m: string, talking: boolean) => { engine.current?.setMood(m, 90); engine.current?.speak(talking); }, []);
  const setEngine = useCallback((e: CyphEngine | null) => { engine.current = e; }, []);

  const send = useCallback(async (raw: string, want: "auto" | "visual" = "auto") => {
    const message = raw.trim();
    if (!message || busy) return;
    const history = msgs.slice(-8).map((m) => ({ role: m.role === "user" ? "user" : "cyph", text: m.text }));
    setMsgs((m) => [...m, { id: nextId++, role: "user", text: message }]);
    setText("");
    setBusy(true);
    engine.current?.setMood("think", 10);
    try {
      const r: CyphReply = await Promise.race([
        api.studyCyph({ message, subject, question: question || undefined, topic, history, want }),
        new Promise<never>((_, no) => setTimeout(() => no(new Error("Cyph took too long. Try again?")), 75000)),
      ]);
      setMsgs((m) => [...m, { id: nextId++, role: "cyph", text: r.say, lesson: r.lesson, chips: r.chips, subject: r.subject, fresh: true }]);
      if (!r.lesson) engine.current?.setMood("happy", 3);
    } catch (e) {
      toast(errText(e));
      engine.current?.setMood("confused", 3);
    } finally {
      setBusy(false);
      engine.current?.speak(false);
    }
  }, [busy, msgs, subject, question, topic]);

  useEffect(() => {                                       // the "show me" that opened the panel
    if (seed && seeded.current !== seed) { seeded.current = seed; void send(seed, "visual"); }
  }, [seed, send]);
  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" }); }, [msgs.length, busy]);

  const latest = [...msgs].reverse().find((m) => m.lesson)?.id;
  const [open, setOpen] = useState<number | null>(null);
  const keep = async (m: Msg, cards: NonNullable<Lesson["cards"]>) => {
    const r = await api.studyLessonCards({ subject: m.subject ?? subject, topic: m.lesson?.topic ?? topic, cards });
    return r.saved;
  };

  const starters = suggest ?? (question
    ? ["Show me the method", "Explain it in simple words", "What should my first step be?"]
    : ["How do I remember binomial expansion?", "Show me how factorising works", "Explain completing the square"]);

  return (
    <aside className={"cp-panel" + (big ? " big" : "") + " " + className} aria-label="Ask Cyph">
      <header className="cp-top">
        <div className="cp-face"><CyphCanvas scale={big ? 4 : 3} live={false} onEngine={setEngine} /></div>
        <div className="cp-who"><b>Cyph</b><small>{question ? "I will not solve it. I will show you how." : "ask me anything, or ask me to show you"}</small></div>
        {onClose && <button className="ex-btn" onClick={onClose} aria-label="close">✕</button>}
      </header>
      <div className="cp-feed" ref={feed}>
        {!msgs.length && (
          <div className="cp-empty">
            <p>{question ? "Stuck, or just blank? Tell me, or tap one." : "Forgot something? Ask me and I will show you, not just tell you."}</p>
            <div className="cp-chips">{starters.map((s) => <button key={s} className="cp-chip" onClick={() => void send(s, "visual")}>{s}</button>)}</div>
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className={"cp-msg " + m.role}>
            {m.role === "cyph" && m.text && <div className="cp-bub"><Rich text={m.text} inline /></div>}
            {m.role === "user" && <div className="cp-bub me">{m.text}</div>}
            {m.lesson && (m.id === latest || open === m.id
              ? <Explainer lesson={m.lesson} big={big} onMood={mood} onSaveCards={(c) => keep(m, c)} autoPlay={m.id === latest && !!m.fresh} />
              : <button className="cp-old" onClick={() => setOpen(m.id)}>▶ {m.lesson.title}</button>)}
            {m.role === "cyph" && m.id === msgs[msgs.length - 1]?.id && !!m.chips?.length && (
              <div className="cp-chips">{m.chips.map((c) => <button key={c} className="cp-chip" onClick={() => void send(c)}>{c}</button>)}</div>
            )}
          </div>
        ))}
        {busy && <div className="cp-msg cyph"><div className="cp-bub think"><i /><i /><i /></div></div>}
      </div>
      <form className="cp-in" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={question ? "Ask about this question…" : "Ask Cyph…"} aria-label="Ask Cyph" />
        <button type="button" className="ex-btn" disabled={busy || !text.trim()} onClick={() => void send(text, "visual")} title="Answer with an animation">SHOW ME</button>
        <button className="ex-btn go" disabled={busy || !text.trim()}>ASK</button>
      </form>
    </aside>
  );
}
