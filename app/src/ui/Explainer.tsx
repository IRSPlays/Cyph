import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { sceneMs, tex, type Lesson, type Scene } from "../lib/lesson";
import { Rich } from "./Rich";
import "../styles/explain.css";

/* The lesson player: Cyph explains by showing. Each scene is a small animation (Pascal's triangle filling in, working
   appearing a line at a time, a graph drawing itself), with one line of narration typed under it. It plays by itself, can
   be paused, stepped and replayed, and ends on the memory part: a hook, a question to test it, and cards to keep. */

const MOOD: Record<string, string> = { idea: "curious", tip: "happy", warn: "nervous", mnemonic: "proud" };
const sup = (s: string): ReactNode[] =>
  s.split(/(\^\{?-?[\w.]+\}?)/g).map((p, i) => (/^\^/.test(p) ? <sup key={i}>{p.replace(/[\^{}]/g, "")}</sup> : p));
const d = (s: number): CSSProperties => ({ "--d": `${s}s` } as CSSProperties);
const plain = (s: string) => s.replace(/\$([^$]*)\$/g, "$1").replace(/\\[a-z]+/g, " ").replace(/[{}^_]/g, " ").replace(/\s+/g, " ").trim();

/** The line Cyph "says", typed out as the scene plays. */
function Typed({ text, run }: { text: string; run: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const id = setInterval(() => setN((v) => (v >= text.length ? (clearInterval(id), v) : v + 1)), 22);
    return () => clearInterval(id);
  }, [text, run]);
  return <p className="ex-say" aria-label={text}><Rich text={text.slice(0, n)} inline />{n < text.length && <i className="ex-caret" />}</p>;
}

/** A burst of sparks, for a right answer. */
export function Burst({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <span className="burst" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => <i key={i} style={{ "--a": `${(i / 16) * 360}deg`, "--r": `${46 + (i % 3) * 18}px`, "--c": ["#5dff7a", "#f3ecb2", "#d9984a", "#2f9d8f"][i % 4] } as CSSProperties} />)}
    </span>
  );
}

/* ----------------------------------------------------------------------------------------------- scenes */

function Pascal({ rows, highlight }: { rows: number; highlight: number | null }) {
  const R = Math.max(2, Math.min(9, rows));
  const grid = useMemo(() => {
    const g: number[][] = [];
    for (let i = 0; i < R; i++) g.push(Array.from({ length: i + 1 }, (_, j) => (j === 0 || j === i ? 1 : g[i - 1][j - 1] + g[i - 1][j])));
    return g;
  }, [R]);
  const built = R * 0.3 + 0.4;
  return (
    <div className={"ex-pascal" + (highlight !== null ? " has-hl" : "")}>
      {grid.map((row, i) => (
        <div className={"pr" + (i === highlight ? " hl" : "")} key={i} style={{ "--hl": `${built}s` } as CSSProperties}>
          <span className="rn">{i}</span>
          {row.map((v, j) => (
            <b key={j} className={"pc" + (i > 0 && j > 0 && j < i ? " sum" : "")} style={{ "--d": `${i * 0.3 + j * 0.05}s`, "--fd": `${(i + 1) * 0.3 + (j + 0) * 0.05}s` } as CSSProperties}>{v}</b>
          ))}
        </div>
      ))}
      <p className="ex-hint">each number = the two above it, added</p>
    </div>
  );
}

function Build({ parts, result }: { parts: { tex: string; tag: string }[]; result: string }) {
  return (
    <div className="ex-build">
      <div className="bd-tiles">
        {parts.map((p, i) => (
          <div className="bd-wrap" key={i} style={d(i * 0.5)}>
            {i > 0 && <span className="bd-plus">+</span>}
            <div className="bd-tile"><Rich text={tex("\\displaystyle " + p.tex)} inline /><small>{p.tag}</small></div>
          </div>
        ))}
      </div>
      {result && <div className="bd-res" style={d(parts.length * 0.5 + 0.2)}><span>adds up to</span><Rich text={tex("\\displaystyle " + result)} inline /></div>}
    </div>
  );
}

function Expand({ lines }: { lines: { tex: string; note: string }[] }) {
  return (
    <div className="ex-expand">
      {lines.map((l, i) => {
        const last = i === lines.length - 1;
        return (
          <div className={"xl" + (last ? " last" : "")} key={i} style={{ "--d": `${i * 1.05}s`, "--d2": `${(i + 1) * 1.05}s` } as CSSProperties}>
            <div className="xt"><Rich text={tex("\\displaystyle " + l.tex)} inline /></div>
            {l.note && <small>{l.note}</small>}
          </div>
        );
      })}
    </div>
  );
}

function Table({ head, rows, focus }: { head: string[]; rows: string[][]; focus: number }) {
  return (
    <div className="ex-table">
      <div className="tr th">{head.map((h, i) => <b key={i}>{sup(h)}</b>)}</div>
      {rows.map((r, i) => (
        <div className={"tr" + (i === focus ? " focus" : "")} key={i} style={{ "--d": `${i * 0.18}s`, "--fo": `${rows.length * 0.18 + 0.5}s` } as CSSProperties}>
          {r.map((c, j) => <span key={j}>{sup(c)}</span>)}
        </div>
      ))}
    </div>
  );
}

const niceStep = (span: number) => {
  const raw = span / 6, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
};

function Graph({ points, marks, xlabel, ylabel }: { points: [number, number][]; marks: { x: number; y?: number; label: string }[]; xlabel: string; ylabel: string }) {
  const W = 420, H = 260, P = 34;
  const xs = [...points.map((p) => p[0]), ...marks.map((m) => m.x), 0], ys = [...points.map((p) => p[1]), ...marks.map((m) => m.y ?? 0), 0];
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (x1 - x0 < 1e-6) { x0 -= 1; x1 += 1; }
  if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
  const px = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P), py = (y: number) => H - P - ((y - y0) / (y1 - y0)) * (H - 2 * P);
  const path = points.map((p, i) => `${i ? "L" : "M"}${px(p[0]).toFixed(1)} ${py(p[1]).toFixed(1)}`).join(" ");
  const sx = niceStep(x1 - x0), sy = niceStep(y1 - y0);
  const ticks = (a: number, b: number, s: number) => { const o: number[] = []; for (let v = Math.ceil(a / s) * s; v <= b + 1e-9; v += s) o.push(Math.round(v * 1e6) / 1e6); return o.slice(0, 14); };
  return (
    <svg className="ex-graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="graph">
      {ticks(x0, x1, sx).map((v) => <g key={"x" + v}><line className="gr" x1={px(v)} x2={px(v)} y1={P / 2} y2={H - P / 2} /><text className="gt" x={px(v)} y={H - P / 2 + 12} textAnchor="middle">{v}</text></g>)}
      {ticks(y0, y1, sy).map((v) => <g key={"y" + v}><line className="gr" y1={py(v)} y2={py(v)} x1={P / 2} x2={W - P / 2} /><text className="gt" x={P / 2 - 4} y={py(v) + 3} textAnchor="end">{v}</text></g>)}
      <line className="ga" x1={px(Math.max(x0, Math.min(0, x1)))} x2={px(Math.max(x0, Math.min(0, x1)))} y1={P / 2} y2={H - P / 2} />
      <line className="ga" y1={py(Math.max(y0, Math.min(0, y1)))} y2={py(Math.max(y0, Math.min(0, y1)))} x1={P / 2} x2={W - P / 2} />
      <path className="gc" d={path} pathLength={1} />
      {marks.map((m, i) => {
        const y = m.y ?? 0;
        return <g className="gm" key={i} style={{ "--d": `${2.1 + i * 0.35}s` } as CSSProperties}><circle cx={px(m.x)} cy={py(y)} r={5} /><text x={px(m.x) + 8} y={py(y) - 8}>{m.label}</text></g>;
      })}
      <text className="gl" x={W - P / 2} y={H - 4} textAnchor="end">{xlabel}</text>
      <text className="gl" x={6} y={P / 2 + 2}>{ylabel}</text>
    </svg>
  );
}

function NumberLine({ min, max, marks, shade }: { min: number; max: number; marks: { x: number; label: string }[]; shade?: [number, number] }) {
  const W = 440, P = 24, y = 70;
  const px = (v: number) => P + ((v - min) / (max - min)) * (W - 2 * P);
  const s = niceStep(max - min);
  const ticks: number[] = [];
  for (let v = Math.ceil(min / s) * s; v <= max + 1e-9; v += s) ticks.push(Math.round(v * 1e6) / 1e6);
  return (
    <svg className="ex-nl" viewBox={`0 0 ${W} 130`} role="img" aria-label="number line">
      {shade && <rect className="nl-shade" x={px(shade[0])} y={y - 9} width={Math.max(0, px(shade[1]) - px(shade[0]))} height={18} rx={4} />}
      <line className="nl-line" x1={P - 8} x2={W - P + 8} y1={y} y2={y} />
      {ticks.slice(0, 24).map((v) => <g key={v}><line className="nl-tick" x1={px(v)} x2={px(v)} y1={y - 6} y2={y + 6} /><text x={px(v)} y={y + 22} textAnchor="middle">{v}</text></g>)}
      {marks.map((m, i) => <g className="nl-mark" key={i} style={d(0.6 + i * 0.4)}><circle cx={px(m.x)} cy={y} r={6} /><text x={px(m.x)} y={y - 18} textAnchor="middle">{m.label}</text></g>)}
    </svg>
  );
}

function Compare({ left, right }: { left: { title: string; items: string[] }; right: { title: string; items: string[] } }) {
  const side = (s: { title: string; items: string[] }, cls: string) => (
    <div className={"cp " + cls}><b>{s.title}</b>{s.items.map((t, i) => <p key={i} style={d(0.5 + i * 0.3)}><Rich text={t} inline /></p>)}</div>
  );
  return <div className="ex-compare">{side(left, "l")}{side(right, "r")}</div>;
}

function Flow({ nodes, loop }: { nodes: string[]; loop: boolean }) {
  return (
    <div className="ex-flow">
      {nodes.map((n, i) => (
        <div className="fw" key={i} style={d(i * 0.6)}>
          <div className="fn"><u>{i + 1}</u><Rich text={n} inline /></div>
          {i < nodes.length - 1 && <span className="fa">↓</span>}
        </div>
      ))}
      {loop && <div className="fl" style={d(nodes.length * 0.6)}>↺ and around again</div>}
    </div>
  );
}

function Callout({ tone, text }: { tone: string; text: string }) {
  const icon = { idea: "💡", tip: "✦", warn: "⚠", mnemonic: "♪" }[tone] ?? "✦";
  const parts = text.split(/\s{3,}/);
  return (
    <div className={"ex-call " + tone}>
      <span className="ci">{icon}</span>
      <div>{parts.map((t, i) => <p key={i} style={d(i * 0.7)}><Rich text={t} inline /></p>)}</div>
    </div>
  );
}

function SceneView({ s }: { s: Scene }) {
  switch (s.type) {
    case "pascal": return <Pascal rows={s.rows} highlight={s.highlight} />;
    case "build": return <Build parts={s.parts} result={s.result} />;
    case "expand": return <Expand lines={s.lines} />;
    case "table": return <Table head={s.head} rows={s.rows} focus={s.focus} />;
    case "graph": return <Graph points={s.points} marks={s.marks} xlabel={s.xlabel} ylabel={s.ylabel} />;
    case "numberline": return <NumberLine min={s.min} max={s.max} marks={s.marks} shade={s.shade} />;
    case "compare": return <Compare left={s.left} right={s.right} />;
    case "flow": return <Flow nodes={s.nodes} loop={s.loop} />;
    case "callout": return <Callout tone={s.tone} text={s.text} />;
    default: return <p className="ex-say">{(s as Scene).say}</p>;
  }
}

/* ----------------------------------------------------------------------------------------------- the end card */

function Lock({ lesson, onSave, onAgain }: { lesson: Lesson; onSave?: (cards: NonNullable<Lesson["cards"]>) => Promise<number>; onAgain: () => void }) {
  const [pick, setPick] = useState<number | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const ck = lesson.check;
  const ok = ck && pick === ck.answer;
  return (
    <div className="ex-lock">
      <div className="lk-h"><span>LOCK IT IN</span><button className="ex-btn" onClick={onAgain}>↺ WATCH AGAIN</button></div>
      {lesson.memory && (
        <div className="lk-mem" style={d(0.1)}>
          <p className="lk-m"><Rich text={lesson.memory.mnemonic} inline /></p>
          <ul>{lesson.memory.tips.map((t, i) => <li key={i} style={d(0.4 + i * 0.25)}><Rich text={t} inline /></li>)}</ul>
        </div>
      )}
      {ck && (
        <div className="lk-ck" style={d(0.6)}>
          <p className="lk-q"><span>NOW YOU</span><Rich text={ck.ask} inline /></p>
          <div className="lk-opts">
            {ck.options.map((o, i) => (
              <button key={i} disabled={pick !== null} className={"lk-o" + (pick === null ? "" : i === ck.answer ? " ok" : i === pick ? " no" : " dim")} onClick={() => setPick(i)}>
                <Rich text={o} inline />{pick === i && ok && <Burst on />}
              </button>
            ))}
          </div>
          {pick !== null && <p className={"lk-why " + (ok ? "ok" : "no")}>{ok ? "Yes. " : "Not that one. "}<Rich text={ck.why} inline /></p>}
        </div>
      )}
      {!!lesson.cards?.length && onSave && (
        <button className="ex-btn go" disabled={saved !== null} onClick={async () => { try { setSaved(await onSave(lesson.cards!)); } catch { setSaved(0); } }}>
          {saved === null ? `KEEP ${lesson.cards.length} CARDS` : saved ? `✓ ${saved} CARDS KEPT, I WILL ASK YOU` : "COULD NOT SAVE"}
        </button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------------------------------------- the player */

export interface ExplainerProps {
  lesson: Lesson;
  /** he reacts to what he is showing: a mood, and whether he is talking */
  onMood?: (mood: string, talking: boolean) => void;
  onSaveCards?: (cards: NonNullable<Lesson["cards"]>) => Promise<number>;
  big?: boolean;
  autoPlay?: boolean;
}

export function Explainer({ lesson, onMood, onSaveCards, big = false, autoPlay = true }: ExplainerProps) {
  const n = lesson.scenes.length;
  const [i, setI] = useState(0);
  const [run, setRun] = useState(0);                       // bumps to replay a scene's animation
  const [playing, setPlaying] = useState(autoPlay);
  const [end, setEnd] = useState(false);
  const [voice, setVoice] = useState(() => { try { return localStorage.getItem("cyph.ex.voice") === "1"; } catch { return false; } });
  const sc = lesson.scenes[Math.min(i, n - 1)];
  const dur = useMemo(() => sceneMs(sc), [sc]);

  const go = useCallback((to: number) => { setEnd(false); setI(Math.max(0, Math.min(n - 1, to))); setRun((r) => r + 1); }, [n]);
  const again = useCallback(() => { setEnd(false); setI(0); setRun((r) => r + 1); setPlaying(true); }, []);

  useEffect(() => {                                        // auto-advance while playing
    if (!playing || end) return;
    const id = setTimeout(() => (i >= n - 1 ? (setEnd(true), setPlaying(false)) : go(i + 1)), dur);
    return () => clearTimeout(id);
  }, [playing, end, i, run, dur, n, go]);

  useEffect(() => {                                        // the face follows the scene
    if (end) onMood?.("proud", false);
    else onMood?.(sc.type === "callout" ? MOOD[sc.tone] ?? "curious" : "think", playing);
  }, [sc, playing, end, onMood]);
  useEffect(() => () => onMood?.("rest", false), [onMood]);

  useEffect(() => {                                        // optional narration out loud
    const ss = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!ss) return;
    ss.cancel();
    if (voice && playing && !end) { const u = new SpeechSynthesisUtterance(plain(sc.say)); u.rate = 1.05; ss.speak(u); }
    return () => ss.cancel();
  }, [voice, playing, end, sc, run]);

  const wrap = useRef<HTMLDivElement>(null);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
  };

  return (
    <div className={"ex" + (big ? " big" : "")} ref={wrap} tabIndex={0} onKeyDown={key} aria-label={lesson.title}>
      <div className="ex-head">
        <b>{lesson.title}</b>
        <span className={"ex-by " + lesson.made_by} title={lesson.made_by === "code" ? "Every number here was computed by code" : "Made by Cyph: check it against your notes"}>{lesson.made_by === "code" ? "CHECKED BY CODE" : "MADE BY CYPH"}</span>
      </div>
      {end ? <Lock lesson={lesson} onSave={onSaveCards} onAgain={again} /> : (
        <>
          <div className="ex-stage" key={`${i}:${run}`}>
            {sc.title && <div className="ex-title">{sup(sc.title)}</div>}
            <SceneView s={sc} />
          </div>
          <Typed text={sc.say} run={run * 100 + i} />
        </>
      )}
      <div className="ex-bar">
        <div className="ex-dots">
          {lesson.scenes.map((_, k) => (
            <button key={k} className={k < i || end ? "d" : k === i ? "n" : ""} aria-label={`scene ${k + 1}`} onClick={() => { go(k); setPlaying(false); }}>
              {k === i && !end && playing && <u style={{ animationDuration: `${dur}ms` }} key={`${i}:${run}`} />}
            </button>
          ))}
        </div>
        <div className="ex-ctl">
          <button className="ex-btn" onClick={() => go(i - 1)} disabled={i === 0 && !end} aria-label="back">◀</button>
          <button className="ex-btn go" onClick={() => (end ? again() : setPlaying((p) => !p))} aria-label={playing ? "pause" : "play"}>{end ? "↺" : playing ? "❚❚" : "▶"}</button>
          <button className="ex-btn" onClick={() => (i >= n - 1 ? (setEnd(true), setPlaying(false)) : go(i + 1))} disabled={end} aria-label="next">▶▶</button>
          <button className={"ex-btn" + (voice ? " on" : "")} aria-pressed={voice} title="Read it out loud" onClick={() => setVoice((v) => { try { localStorage.setItem("cyph.ex.voice", v ? "0" : "1"); } catch { /* private mode */ } return !v; })}>🔊</button>
        </div>
      </div>
    </div>
  );
}
