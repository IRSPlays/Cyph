/* Ask Cyph, beside the work: his real face, a short thread, and when showing beats telling, a lesson that plays as an
   animation. With a question on screen he teaches the idea with a different example and never solves it. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CyphEngine } from "../../face/engine";
import { api } from "../../lib/api";
import { sceneMs, tex, type CyphReply, type Lesson, type Scene } from "../../lib/lesson";
import { toast } from "../../lib/toast";
import { CyphCanvas } from "../../ui/CyphCanvas";
import { errText, Icon, Rich } from "../kit";
import { say } from "../../lib/voiceOut";

const d = (s: number) => ({ "--d": `${s}s`, animationDelay: `${s}s` } as CSSProperties);
const sup = (s: string): ReactNode[] => s.split(/(\^\{?-?[\w.]+\}?)/g).map((p, i) => (/^\^/.test(p) ? <sup key={i}>{p.replace(/[\^{}]/g, "")}</sup> : p));
const plain = (s: string) => s.replace(/\$([^$]*)\$/g, "$1").replace(/\\[a-z]+/g, " ").replace(/[{}^_]/g, " ").replace(/\s+/g, " ").trim();
const nice = (span: number) => { const raw = span / 6, p = Math.pow(10, Math.floor(Math.log10(raw || 1))), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; };
const ticks = (a: number, b: number, s: number) => { const o: number[] = []; for (let v = Math.ceil(a / s) * s; v <= b + 1e-9 && o.length < 16; v += s) o.push(Math.round(v * 1e6) / 1e6); return o; };

function Typed({ text, run }: { text: string; run: number }) {
  const [n, setN] = useState(0);
  useEffect(() => { setN(0); const id = setInterval(() => setN((v) => (v >= text.length ? (clearInterval(id), v) : v + 1)), 22); return () => clearInterval(id); }, [text, run]);
  return <p className="ip-saytext" aria-label={text}><Rich text={text.slice(0, n)} inline />{n < text.length && <span className="ip-caret" />}</p>;
}

function SceneView({ s }: { s: Scene }) {
  switch (s.type) {
    case "callout": {
      const icon = { idea: "💡", tip: "✦", warn: "⚠", mnemonic: "♪" }[s.tone] ?? "✦";
      return <div className={"ip-callout " + s.tone}>{s.text.split(/\s{3,}/).map((t, i) => <p key={i} className="ip-line" style={d(i * 0.7)}><b>{i === 0 ? icon : ""}</b><Rich text={t} inline /></p>)}</div>;
    }
    case "pascal": {
      const R = Math.max(2, Math.min(9, s.rows)), g: number[][] = [];
      for (let i = 0; i < R; i++) g.push(Array.from({ length: i + 1 }, (_, j) => (j === 0 || j === i ? 1 : g[i - 1][j - 1] + g[i - 1][j])));
      return <div className="ip-pascal">{g.map((row, i) => <div key={i} style={d(i * 0.3)}>{row.map((v, j) => <span key={j} className={i === s.highlight ? "h" : ""}>{v}</span>)}</div>)}<p className="ip-small" style={{ marginTop: 8 }}>each number = the two above it, added</p></div>;
    }
    case "build":
      return (
        <div className="ip-flow">
          {s.parts.map((p, i) => <span key={i} style={d(i * 0.5)}><Rich text={tex("\\displaystyle " + p.tex)} inline /><small className="ip-small" style={{ display: "block" }}>{p.tag}</small></span>)}
          {s.result && <b style={{ ...d(s.parts.length * 0.5 + 0.2), animation: "ip-pop .45s var(--spring) backwards", color: "var(--ne)" }}>= <Rich text={tex("\\displaystyle " + s.result)} inline /></b>}
        </div>
      );
    case "expand":
      return <div>{s.lines.map((l, i) => <div key={i} className="ip-line" style={{ ...d(i * 1.05), ...(i === s.lines.length - 1 ? { color: "var(--ne)" } : {}) }}><Rich text={tex("\\displaystyle " + l.tex)} inline />{l.note && <small>{l.note}</small>}</div>)}</div>;
    case "table":
      return <table><thead><tr>{s.head.map((h, i) => <th key={i}>{sup(h)}</th>)}</tr></thead><tbody>{s.rows.map((r, i) => <tr key={i} className={i === s.focus ? "f" : ""}>{r.map((c, j) => <td key={j} style={d(i * 0.18)}>{sup(c)}</td>)}</tr>)}</tbody></table>;
    case "graph": {
      const W = 420, H = 250, P = 32;
      const xs = [...s.points.map((p) => p[0]), ...s.marks.map((m) => m.x), 0], ys = [...s.points.map((p) => p[1]), ...s.marks.map((m) => m.y ?? 0), 0];
      let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      if (x1 - x0 < 1e-6) { x0 -= 1; x1 += 1; }
      if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
      const px = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P), py = (y: number) => H - P - ((y - y0) / (y1 - y0)) * (H - 2 * P);
      const path = s.points.map((p, i) => `${i ? "L" : "M"}${px(p[0]).toFixed(1)} ${py(p[1]).toFixed(1)}`).join(" ");
      return (
        <svg className="ip-graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="graph">
          {ticks(x0, x1, nice(x1 - x0)).map((v) => <g key={"x" + v}><line x1={px(v)} x2={px(v)} y1={P / 2} y2={H - P / 2} className="gr" /><text x={px(v)} y={H - 6} textAnchor="middle">{v}</text></g>)}
          {ticks(y0, y1, nice(y1 - y0)).map((v) => <g key={"y" + v}><line y1={py(v)} y2={py(v)} x1={P / 2} x2={W - P / 2} className="gr" /><text x={P / 2 - 2} y={py(v) + 3} textAnchor="end">{v}</text></g>)}
          <line className="ga" x1={px(Math.max(x0, Math.min(0, x1)))} x2={px(Math.max(x0, Math.min(0, x1)))} y1={P / 2} y2={H - P / 2} />
          <line className="ga" y1={py(Math.max(y0, Math.min(0, y1)))} y2={py(Math.max(y0, Math.min(0, y1)))} x1={P / 2} x2={W - P / 2} />
          <path className="gc" d={path} pathLength={1} />
          {s.marks.map((m, i) => <g key={i} className="gm" style={d(2.1 + i * 0.35)}><circle cx={px(m.x)} cy={py(m.y ?? 0)} r={5} /><text x={px(m.x) + 8} y={py(m.y ?? 0) - 8}>{m.label}</text></g>)}
          <text x={W - P / 2} y={H - 18} textAnchor="end" className="gl">{s.xlabel}</text>
          <text x={6} y={P / 2 - 2} className="gl">{s.ylabel}</text>
        </svg>
      );
    }
    case "numberline": {
      const W = 440, P = 24, y = 62, px = (v: number) => P + ((v - s.min) / (s.max - s.min || 1)) * (W - 2 * P);
      return (
        <svg className="ip-graph" viewBox={`0 0 ${W} 110`} role="img" aria-label="number line">
          {s.shade && <rect x={px(s.shade[0])} y={y - 9} width={Math.max(0, px(s.shade[1]) - px(s.shade[0]))} height={18} rx={4} fill="rgba(93,255,122,.18)" />}
          <line className="ga" x1={P - 8} x2={W - P + 8} y1={y} y2={y} />
          {ticks(s.min, s.max, nice(s.max - s.min)).map((v) => <g key={v}><line className="ga" x1={px(v)} x2={px(v)} y1={y - 6} y2={y + 6} /><text x={px(v)} y={y + 22} textAnchor="middle">{v}</text></g>)}
          {s.marks.map((m, i) => <g key={i} className="gm" style={d(0.6 + i * 0.4)}><circle cx={px(m.x)} cy={y} r={6} /><text x={px(m.x)} y={y - 16} textAnchor="middle">{m.label}</text></g>)}
        </svg>
      );
    }
    case "compare":
      return <div className="ip-cmp">{[s.left, s.right].map((side, k) => <div key={k}><b>{side.title}</b>{side.items.map((t, i) => <p key={i} className="ip-line" style={d(0.5 + i * 0.3)}><Rich text={t} inline /></p>)}</div>)}</div>;
    case "flow":
      return <div className="ip-flow">{s.nodes.map((n, i) => <span key={i} style={d(i * 0.6)}><b style={{ color: "var(--ne)", marginRight: 6 }}>{i + 1}</b><Rich text={n} inline />{i < s.nodes.length - 1 ? " →" : ""}</span>)}{s.loop && <span style={d(s.nodes.length * 0.6)}>↺ and around again</span>}</div>;
    default:
      return null;
  }
}

function LockIn({ lesson, onSave, onAgain }: { lesson: Lesson; onSave?: (c: NonNullable<Lesson["cards"]>) => Promise<number>; onAgain: () => void }) {
  const [pick, setPick] = useState<number | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const ck = lesson.check;
  return (
    <div className="ip-scene">
      <div className="ip-lbl">Lock it in<span className="ip-sp" /><button className="ip-chip sm" onClick={onAgain}>↺ Watch again</button></div>
      {lesson.memory && <div className="ip-callout mnemonic" style={{ marginBottom: 10 }}><p className="ip-say" style={{ fontSize: 20 }}><Rich text={lesson.memory.mnemonic} inline /></p>{lesson.memory.tips.map((t, i) => <p key={i} className="ip-line" style={d(0.3 + i * 0.25)}>· <Rich text={t} inline /></p>)}</div>}
      {ck && (
        <>
          <p style={{ margin: "6px 0 8px" }}><b style={{ color: "var(--am)", fontWeight: 500 }}>Now you · </b><Rich text={ck.ask} inline /></p>
          {ck.options.map((o, i) => <button key={i} disabled={pick !== null} className={"ip-opt" + (pick === null ? "" : i === ck.answer ? " ok" : " no")} onClick={() => setPick(i)}><Rich text={o} inline /></button>)}
          {pick !== null && <p className="ip-small" style={{ color: pick === ck.answer ? "var(--ne)" : "var(--co)" }}>{pick === ck.answer ? "Yes. " : "Not that one. "}<Rich text={ck.why} inline /></p>}
        </>
      )}
      {!!lesson.cards?.length && onSave && (
        <button className="ip-chip go" style={{ marginTop: 10 }} disabled={saved !== null} onClick={async () => { try { setSaved(await onSave(lesson.cards!)); } catch (e) { toast(errText(e)); setSaved(0); } }}>
          {saved === null ? `Keep ${lesson.cards.length} cards` : saved ? `✓ ${saved} cards kept. I'll ask you.` : "Could not save"}
        </button>
      )}
    </div>
  );
}

/** The lesson player: scenes play by themselves, can be paused, stepped and replayed, and end on the memory part. */
export function Player({ lesson, onMood, onSave, autoPlay = true }: { lesson: Lesson; onMood?: (m: string, talking: boolean) => void; onSave?: (c: NonNullable<Lesson["cards"]>) => Promise<number>; autoPlay?: boolean }) {
  const n = lesson.scenes.length;
  const [i, setI] = useState(0);
  const [run, setRun] = useState(0);
  const [playing, setPlaying] = useState(autoPlay && n > 0);
  const [end, setEnd] = useState(n === 0);
  const [voice, setVoice] = useState(() => { try { return localStorage.getItem("cyph.ex.voice") === "1"; } catch { return false; } });
  const sc = lesson.scenes[Math.min(i, Math.max(0, n - 1))];
  const dur = useMemo(() => (sc ? sceneMs(sc) : 3000), [sc]);
  const go = useCallback((to: number) => { setEnd(false); setI(Math.max(0, Math.min(n - 1, to))); setRun((r) => r + 1); }, [n]);
  const again = () => { setEnd(false); setI(0); setRun((r) => r + 1); setPlaying(true); };
  useEffect(() => {
    if (!playing || end) return;
    const id = setTimeout(() => (i >= n - 1 ? (setEnd(true), setPlaying(false)) : go(i + 1)), dur);
    return () => clearTimeout(id);
  }, [playing, end, i, run, dur, n, go]);
  useEffect(() => { if (end) onMood?.("proud", false); else if (sc) onMood?.(sc.type === "callout" ? ({ idea: "curious", tip: "happy", warn: "nervous", mnemonic: "proud" } as Record<string, string>)[sc.tone] ?? "curious" : "think", playing); }, [sc, playing, end, onMood]);
  useEffect(() => () => onMood?.("rest", false), [onMood]);
  useEffect(() => {                                        // optional narration, in his own voice
    if (!(voice && playing && !end && sc)) return;
    const ac = new AbortController();
    void say(plain(sc.say), { signal: ac.signal });
    return () => ac.abort();
  }, [voice, playing, end, sc, run]);
  return (
    <div className="ip-lesson">
      <div className="ip-row2" style={{ alignItems: "baseline" }}>
        <h4>{lesson.title}</h4><span className="ip-sp" />
        <span className={"ip-str " + (lesson.made_by === "code" ? "solid" : "okay")} title={lesson.made_by === "code" ? "Every number here was computed by code" : "Made by Cyph: check it against your notes"}>{lesson.made_by === "code" ? "CHECKED BY CODE" : "MADE BY CYPH"}</span>
      </div>
      {lesson.hook && <p className="ip-hook">{lesson.hook}</p>}
      {end ? <LockIn lesson={lesson} onSave={onSave} onAgain={again} /> : sc && (
        <div className="ip-scene" key={`${i}:${run}`}>
          {sc.title && <div className="ip-lbl">{sup(sc.title)}</div>}
          <SceneView s={sc} />
          <Typed text={sc.say} run={run * 100 + i} />
        </div>
      )}
      <div className="ip-lnav">
        <div className="ip-prog">{lesson.scenes.map((_, k) => <i key={k} className={k < i || end ? "d" : k === i ? "n" : ""} onClick={() => { go(k); setPlaying(false); }} />)}</div>
        <button className="ip-round" style={{ width: 32, height: 32 }} disabled={i === 0 && !end} onClick={() => go(i - 1)} aria-label="back">◀</button>
        <button className="ip-round go" style={{ width: 32, height: 32 }} onClick={() => (end ? again() : setPlaying((p) => !p))} aria-label={playing ? "pause" : "play"}>{end ? "↺" : playing ? "❚❚" : "▶"}</button>
        <button className="ip-round" style={{ width: 32, height: 32 }} disabled={end} onClick={() => (i >= n - 1 ? (setEnd(true), setPlaying(false)) : go(i + 1))} aria-label="next">▶</button>
        <button className="ip-round" style={{ width: 32, height: 32, ...(voice ? { borderColor: "var(--ne)" } : {}) }} aria-pressed={voice} title="Read it out loud" onClick={() => setVoice((v) => { try { localStorage.setItem("cyph.ex.voice", v ? "0" : "1"); } catch { /* private mode */ } return !v; })}>🔊</button>
      </div>
    </div>
  );
}

type Msg = { id: number; role: "user" | "cyph"; text: string; lesson?: Lesson | null; chips?: string[]; subject?: string | null; fresh?: boolean };
let nextId = 1;

export interface AskProps { subject?: string; topic?: string; question?: string; seed?: string; suggest?: string[]; onClose?: () => void; title?: string; /** set on a question he can be taught on the full board */ onMethod?: () => void }

/** Cyph as a tutor: his face, a short thread, lessons that play, chips for the next thing to ask. */
export function AskCyph({ subject, topic, question, seed, suggest, onClose, title, onMethod }: AskProps) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const engine = useRef<CyphEngine | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const seeded = useRef<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const mood = useCallback((m: string, talking: boolean) => { engine.current?.setMood(m, 90); engine.current?.speak(talking); }, []);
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
    } catch (e) { toast(errText(e)); engine.current?.setMood("confused", 3); }
    finally { setBusy(false); engine.current?.speak(false); }
  }, [busy, msgs, subject, question, topic]);
  useEffect(() => { if (seed && seeded.current !== seed) { seeded.current = seed; void send(seed, "visual"); } }, [seed, send]);
  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" }); }, [msgs.length, busy]);
  const latest = [...msgs].reverse().find((m) => m.lesson)?.id;
  const starters = suggest ?? (question ? ["Show me the method", "Explain it in simple words", "What should my first step be?"] : ["How do I remember what I just learned?", "Show me how factorising works", "Explain completing the square"]);
  const keep = async (m: Msg, cards: NonNullable<Lesson["cards"]>) => (await api.studyLessonCards({ subject: m.subject ?? subject, topic: m.lesson?.topic ?? topic, cards })).saved;
  return (
    <div className="ip-card ip-ask">
      <div className="ip-askhd">
        <div className="ip-askface"><CyphCanvas fill={0.9} max={6} onEngine={(e) => { engine.current = e; }} /></div>
        <div style={{ minWidth: 0, flex: 1 }}><b>{title ?? "Ask Cyph"}</b><small>{busy ? "thinking…" : question ? "I won't solve it. I'll show you how." : "ask anything, or ask me to show you"}</small></div>
        {onClose && <button className="ip-round" style={{ width: 32, height: 32 }} aria-label="close" onClick={onClose}><Icon k="x" size={14} /></button>}
      </div>
      <div className="ip-askfeed" ref={feed}>
        {!msgs.length && (
          <div className="ip-col">
            <p className="ip-msg c">{question ? "Stuck, or just blank? Tell me, or tap one." : "Forgot something? Ask me and I'll show you, not just tell you."}</p>
            <div className="ip-row2">{starters.map((s) => <button key={s} className="ip-chip sm" onClick={() => (onMethod && s === "Show me the method" ? onMethod() : void send(s, "visual"))}>{s}</button>)}</div>
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className="ip-col" style={{ gap: 6 }}>
            {m.role === "user" ? <div className="ip-msg me">{m.text}</div> : m.text && <div className="ip-msg c"><Rich text={m.text} inline /></div>}
            {m.lesson && (m.id === latest || open === m.id
              ? <Player lesson={m.lesson} onMood={mood} onSave={(c) => keep(m, c)} autoPlay={m.id === latest && !!m.fresh} />
              : <button className="ip-chip sm" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(m.id)}>▶ {m.lesson.title}</button>)}
            {m.role === "cyph" && m.id === msgs[msgs.length - 1]?.id && !!m.chips?.length && <div className="ip-row2">{m.chips.map((c) => <button key={c} className="ip-chip sm" onClick={() => void send(c)}>{c}</button>)}</div>}
          </div>
        ))}
        {busy && <div className="ip-msg c ip-think"><i /><i /><i /></div>}
      </div>
      <div className="ip-compose">
        <textarea rows={1} value={text} placeholder={question ? "Ask about this step…" : "Ask Cyph…"} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }} aria-label="Ask Cyph" />
        <button className="ip-chip sm" disabled={busy || !text.trim()} onClick={() => void send(text, "visual")} title="Answer with an animation">Show me</button>
        <button className="ip-round go" disabled={busy || !text.trim()} onClick={() => void send(text)} aria-label="ask"><Icon k="send" size={16} /></button>
      </div>
    </div>
  );
}
