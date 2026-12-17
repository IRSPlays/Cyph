/** "Show me the method": Cyph teaches his actual question on a board that covers the whole work area. The pen writes, circles
 *  and links; the figure comes in piece by piece; he reads each step out. Ported from the approved mockup. */
import "@fontsource/caveat/700.css";
import "@fontsource/newsreader/400.css";
import "./method.css";
import { useEffect, useRef, useState } from "react";
import type { CyphEngine } from "../../../face/engine";
import { api } from "../../../lib/api";
import { toast } from "../../../lib/toast";
import { say, stopSaying } from "../../../lib/voiceOut";
import { CyphCanvas } from "../../../ui/CyphCanvas";
import { errText, Icon, Rich } from "../../kit";
import type { MethodReply } from "./model";
import { BoardPlayer, type Voice } from "./player";

const appVoice: Voice = { say: (t, o) => say(t, o), stop: stopSaying };
const plain = (s: string) => s.replace(/\$+([^$]*)\$+/g, "$1").replace(/\\[a-z]+\{?/gi, "").replace(/[{}]/g, "");

const IC = {
  play: <path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />,
  pause: <><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /></>,
  prev: <path d="M15 6l-6 6 6 6" />,
  next: <path d="M9 6l6 6-6 6" />,
  sound: <><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor" stroke="none" /><path d="M16 9a4 4 0 0 1 0 6" /></>,
  muted: <><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor" stroke="none" /><path d="M17 9l5 6M22 9l-5 6" /></>,
};
const Ic = ({ k }: { k: keyof typeof IC }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{IC[k]}</svg>;

export interface MethodPlayerProps { reply: MethodReply; question: string; questionId?: string; onClose: () => void; onAsk?: (chip: string) => void; voice?: Voice }

const WHY = ["Wrong answer", "Too fast", "Not how my notes do it", "Still confused"];

export function MethodPlayer({ reply, question, questionId, onClose, onAsk, voice = appVoice }: MethodPlayerProps) {
  const lesson = reply.lesson;
  const board = useRef<HTMLDivElement>(null), done = useRef<HTMLDivElement>(null), fig = useRef<SVGSVGElement>(null);
  const player = useRef<BoardPlayer | null>(null);
  const face = useRef<CyphEngine | null>(null);
  const [at, setAt] = useState(0);
  const [prog, setProg] = useState<number[]>(() => lesson?.steps.map(() => 0) ?? []);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [open, setOpen] = useState(false);
  const [flag, setFlag] = useState<"no" | "ask" | "sent">("no");
  const sendFlag = async (reason: string) => {
    try { await api.studyMethodFlag({ question_id: questionId, question, recipe: reply.recipe, lesson: lesson, reason }); setFlag("sent"); }
    catch (e) { toast(errText(e)); }
  };

  useEffect(() => {
    requestAnimationFrame(() => setOpen(true));
    if (!lesson || !board.current || !done.current) return;
    const p = new BoardPlayer(board.current, done.current, fig.current, lesson, voice, {
      step: (i) => { setAt(i); setEnded(false); setProg((old) => old.map((v, k) => (k < i ? 1 : k === i ? 0 : v > 0 && k > i ? 0 : v))); },
      progress: (i, v) => setProg((old) => old.map((x, k) => (k === i ? v : x))),
      talk: (on) => { face.current?.speak(on); },
      end: () => setEnded(true),
    });
    player.current = p;
    p.go(0);
    return () => p.destroy();
  }, [lesson, voice]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  const go = (i: number) => { const p = player.current; if (!p || !lesson) return; const n = Math.max(0, Math.min(lesson.steps.length - 1, i)); p.setPlaying(true); setPlaying(true); p.go(n); };
  const toggle = () => { const p = player.current; if (!p) return; if (ended && !p.playing) { go(0); return; } p.setPlaying(!playing); setPlaying(!playing); if (!playing && !muted) p.go(at); };
  const mute = () => { const p = player.current; const m = !muted; setMuted(m); if (p) p.setMuted(m); else if (m) voice.stop(); };
  const step = lesson?.steps[at];

  return (
    <div className={"mth" + (open ? " open" : "")} role="dialog" aria-label="the method">
      <div className="mth-pin">
        <small>Your question</small>
        <div className="mth-q"><Rich text={question} inline /></div>
        <button className="ip-round" style={{ width: 34, height: 34 }} aria-label="close method" onClick={onClose}><Icon k="x" size={15} /></button>
      </div>
      <div className={"mth-body" + (lesson?.figure ? "" : " wide")}>
        <div className="mth-board" ref={board}>
          {!lesson && <p className="mth-none">{reply.say}</p>}
          <div className="mth-done" ref={done} />
        </div>
        {lesson?.figure && (
          <div className="mth-fig">
            <h5>{lesson.figure.title}</h5>
            <svg ref={fig} />
          </div>
        )}
      </div>
      <div className="mth-cap">
        <div className="mth-face"><CyphCanvas fill={0.9} max={6} onEngine={(e) => { face.current = e; }} /></div>
        <div className="mth-say">{step ? <span key={at}>{plain(step.say)}</span> : <span>{reply.say}</span>}</div>
        {lesson && (
          <div className="mth-ctl">
            <button className="mth-ib" aria-label="previous step" onClick={() => go(at - 1)} disabled={at === 0}><Ic k="prev" /></button>
            <button className="mth-ib big" aria-label={playing && !ended ? "pause" : "play"} onClick={toggle}><Ic k={playing && !ended ? "pause" : "play"} /></button>
            <button className="mth-ib" aria-label="next step" onClick={() => go(at + 1)} disabled={at >= lesson.steps.length - 1}><Ic k="next" /></button>
            <button className="mth-ib" aria-label="mute" aria-pressed={muted} onClick={mute}><Ic k={muted ? "muted" : "sound"} /></button>
          </div>
        )}
        {lesson && (
          <div className="mth-steps" style={{ gridTemplateColumns: `repeat(${lesson.steps.length}, minmax(0, 1fr))` }}>
            {lesson.steps.map((s, i) => (
              <button key={i} className={i === at ? "now" : prog[i] >= 1 || i < at ? "seen" : ""} onClick={() => go(i)}>
                <span>{i + 1}. {s.name}</span>
                <i style={{ ["--p" as string]: Math.round((i === at ? prog[i] : i < at ? 1 : 0) * 100) + "%" }} />
              </button>
            ))}
          </div>
        )}
        <div className="mth-chips">
          {reply.chips.map((c) => <button key={c} className="ip-chip sm" onClick={() => onAsk?.(c)}>{c}</button>)}
          {lesson && flag === "no" && <button className="ip-chip sm co mth-flag" onClick={() => setFlag("ask")}>This didn't help</button>}
          {flag === "ask" && <span className="mth-why">{WHY.map((w) => <button key={w} className="ip-chip sm" onClick={() => void sendFlag(w)}>{w}</button>)}</span>}
          {flag === "sent" && <span className="ip-small mth-flag">Saved. I'll fix it so the next one is better.</span>}
        </div>
      </div>
    </div>
  );
}
