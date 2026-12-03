import { useCallback, useEffect, useRef, useState } from "react";
import type { CyphEngine } from "../face/engine";
import { armCommand, useArm } from "../lib/armStore";
import "../styles/dance.css";

/* Dance mode: Shift+D on the home page. Lights, Cyph losing it, a hype meter, and the arm dancing too.
 *
 * One beat clock drives everything. With the arm agent running (it is the PC), the clock is the arm's own beat
 * count, which follows whatever music the PC is playing (the agent listens to the PC's output while dancing). With
 * music: our chiptune goes quiet and the screen dances to the song. Without: the chiptune plays, started on the
 * arm's beat. No agent at all: the chiptune is the clock. */

export const BPM = 124;                     // the built-in beat
const KEEPALIVE_MS = 4000;                  // the arm stops by itself if it hears nothing for 12 s
const FACE_LOOP = ["dance", "excited", "dance", "laugh", "dance", "zoomies", "dance", "happy"];
const BITS = ["♪", "♫", "★", "♥", "✦", "♪"];
/** the CSS animations that ride the beat (the rest are one-off entrances and particles) */
const BEAT_ANIMS = /^(dg-|ds-hop|dsl-|dj-|dm-|dfx-(pulse|sweep|tile)|dh-blink)/;
export const MOVES: { id: string; glyph: string; mood: string; label: string }[] = [
  { id: "wiggle", glyph: "≈", mood: "dance", label: "wiggle" },
  { id: "spin", glyph: "↻", mood: "zoomies", label: "spin" },
  { id: "headbang", glyph: "‼", mood: "excited", label: "headbang" },
  { id: "wave", glyph: "✋", mood: "wave", label: "wave" },
  { id: "boop", glyph: "•", mood: "boop", label: "boop" },
  { id: "freeze", glyph: "❄", mood: "startle", label: "freeze" },
];

/** Shift+D toggles, Esc leaves. Ignored while typing in a box. */
export function useDanceKey(): [boolean, (on: boolean) => void, boolean] {
  const [mode, setMode] = useState<null | "free" | "song">(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (e.ctrlKey) setMode((m) => (m === "song" ? null : "song"));     // Ctrl+Shift+D: the song, from just before its drop
        else setMode((m) => (m ? null : "free"));
      } else if (e.key === "Escape") setMode(null);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const set = useCallback((on: boolean) => setMode((m) => (on ? m ?? "free" : null)), []);
  return [mode !== null, set, mode === "song"];
}

/** Song mode's song (Ctrl+Shift+D): public/songs/NAME.json is its beat map (python -m cyph.song_map), the arm agent has
 * the same map, and the app plays NAME's audio from map.start (a few seconds before the drop). */
export const SONG = "getdown";
const SONG_REPORT_MS = 1000;                // how often the arm is told where the song is
const DROP_BEATS = 16;                      // = body.py: the drop's headbang
interface SongMap { name: string; file: string; beats: number[]; drop_index: number; drop: number; drop_beat: number; start: number; bpm: number }

/** where the song is now: its beat number (fractional, on the arm's count), the local beat length, and seconds */
function songAt(m: SongMap, pos: number) {
  const bs = m.beats;
  let lo = 0, hi = bs.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bs[mid] <= pos) lo = mid; else hi = mid; }
  const i = Math.max(0, Math.min(bs.length - 2, lo));
  const ibi = bs[i + 1] - bs[i];
  const n = i + (pos - bs[i]) / ibi;
  const a = Math.max(0, i - 8), b = Math.min(bs.length - 1, i + 8);
  return { k: n + (m.drop_beat - m.drop_index), ibi, avg: (bs[b] - bs[a]) / (b - a), dropK: m.drop_beat };
}
const LAG_KEY = "cyph.dance.lag";
function loadLag(): number {
  try { const v = Number(localStorage.getItem(LAG_KEY)); return Number.isFinite(v) ? v : 0; } catch { return 0; }
}

/* ---- a tiny chiptune loop, synthesised (no audio files), its bars starting on the clock's beat 0 ---- */
function startBeat(bpm: number, epoch: number): { stop: () => void } {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const out = ctx.createGain();
  out.gain.value = 0.22;
  out.connect(ctx.destination);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const kick = (t: number) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.2);
  };
  const hiss = (t: number, len: number, vol: number, hp: number) => {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; f.type = "highpass"; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    s.connect(f).connect(g).connect(out);
    s.start(t); s.stop(t + len);
  };
  const tone = (t: number, hz: number, len: number, vol: number, type: OscillatorType) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = hz;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + len + 0.02);
  };
  const hz = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
  const ROOTS = [57, 53, 48, 55];               // A F C G
  const ARP = [0, 12, 7, 12, 3, 12, 7, 15];
  const stepMs = 60000 / bpm / 4;
  // performance.now() -> audio clock
  const toCtx = (perf: number) => ctx.currentTime + (perf - performance.now()) / 1000;
  let n = Math.ceil((performance.now() + 80 - epoch) / stepMs);    // the next sixteenth on the clock's grid
  const tick = () => {
    while (true) {
      const at = epoch + n * stepMs;
      if (at > performance.now() + 150) break;
      const t = toCtx(at), step = stepMs / 1000;
      const s = ((n % 16) + 16) % 16, bar = ((Math.floor(n / 16) % 4) + 4) % 4;
      if (t > ctx.currentTime) {
        if (s % 4 === 0) kick(t);
        if (s === 4 || s === 12) hiss(t, 0.16, 0.5, 1200);           // clap
        if (s % 4 === 2) hiss(t, 0.05, 0.25, 7000);                  // hat
        if (s % 2 === 0) tone(t, hz(ROOTS[bar] - 12), step * 1.6, 0.18, "triangle");
        tone(t, hz(ROOTS[bar] + 12 + ARP[s % 8]), step * 0.8, 0.05, "square");
      }
      n++;
    }
  };
  const id = window.setInterval(tick, 25);
  tick();
  return { stop: () => { clearInterval(id); void ctx.close(); } };
}

/** Snap every beat-riding CSS animation on the page onto the clock (they start whenever their class lands). */
function realign(epoch: number) {
  const now = performance.now();
  for (const a of document.getAnimations()) {
    const name = (a as CSSAnimation).animationName;
    if (!name || !BEAT_ANIMS.test(name)) continue;
    const d = Number(a.effect?.getComputedTiming().duration);
    if (!(d > 0)) continue;
    a.currentTime = (((now - epoch) % d) + d) % d;
  }
}

interface Bit { id: number; ch: string; x: number; dx: number; hue: number }
interface Confetti { id: number; x: number; dx: number; rot: number; c: string; d: number }

/** Everything dance mode draws over the home page. Mounted only while dancing. */
export function DanceLayer({ engine, onExit, onStage, song }: { engine: CyphEngine | null; onExit: () => void; onStage: (cls: string) => void; song?: string }) {
  const arm = useArm();
  const [muted, setMuted] = useState(true);       // no built-in beat unless asked for: wait for real music
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  // ---- song mode: play the song from just before its drop, tell the arm where it is, run the clock off its map ----
  const [map, setMap] = useState<SongMap | null>(null);
  const [songErr, setSongErr] = useState<string | null>(null);
  const [lag, setLag] = useState(loadLag);        // ms the sound comes out late: [ and ] nudge it
  const lagRef = useRef(lag);
  lagRef.current = lag;
  const audio = useRef<HTMLAudioElement | null>(null);
  const [songPos, setSongPos] = useState<number | null>(null);
  useEffect(() => {
    if (!song) return;
    let dead = false;
    fetch(`/songs/${song}.json`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((m: SongMap) => { if (!dead) setMap(m); })
      .catch((e) => !dead && setSongErr(`no song map (${e})`));
    return () => { dead = true; };
  }, [song]);
  useEffect(() => {
    if (!map) return;
    const a = new Audio(`/songs/${map.file}`);
    audio.current = a;
    a.preload = "auto";
    const report = () => {
      if (a.paused || a.ended) return;
      void armCommand({ cmd: "dance", on: true, bpm: map.bpm, music: true, wait: true, song: map.name, pos: a.currentTime, lag: lagRef.current });
    };
    const go = () => { a.currentTime = map.start; a.play().catch((e) => setSongErr(`cannot play: ${e}`)); };
    a.addEventListener("loadedmetadata", go, { once: true });
    a.addEventListener("playing", report);
    a.addEventListener("ended", () => { setSongPos(null); void armCommand({ cmd: "dance", song: null }); });
    const id = setInterval(report, SONG_REPORT_MS);
    const tick = setInterval(() => setSongPos(a.paused && !a.ended ? null : a.ended ? null : a.currentTime), 50);
    return () => { clearInterval(id); clearInterval(tick); a.pause(); a.src = ""; audio.current = null; };
  }, [map]);
  useEffect(() => { try { localStorage.setItem(LAG_KEY, String(lag)); } catch { /* fine */ } }, [lag]);
  const sa = map && songPos != null ? songAt(map, songPos - lag / 1000) : null;   // where the song is, as you hear it

  const [hype, setHype] = useState(0);
  const [combo, setCombo] = useState(0);
  const [fever, setFever] = useState(false);
  const [move, setMove] = useState<string | null>(null);
  const [bits, setBits] = useState<Bit[]>([]);
  const [confetti, setConfetti] = useState<Confetti[]>([]);
  const hypeNow = useRef(0);                       // the live value, so a tap can decide FEVER outside a state updater
  hypeNow.current = hype;
  const uid = useRef(0);

  // ---- the beat clock ----
  const ad = arm.connected && arm.state.dance?.on ? arm.state.dance : null;
  const synced = !!sa || (ad?.src === "music" && !!ad.bpm);
  const dropping = sa ? sa.k >= sa.dropK && sa.k < sa.dropK + DROP_BEATS : ad?.move === "drop";   // the beat just dropped
  const chill = !sa && synced && !dropping && ad?.section === "chill";   // intro or breakdown: everything calms down
  const build = sa ? sa.k < sa.dropK : synced && !dropping && ad?.section === "build";   // build-up: count the drop down
  const chillRef = useRef(chill);
  chillRef.current = chill;
  const [clock, setClock] = useState(() => ({ bpm: BPM, epoch: performance.now() + 60 }));
  const best = useRef<{ bpm: number; epoch: number; at: number } | null>(null);
  useEffect(() => {                                // song mode: the map is the clock (tempo averaged over 16 beats)
    if (!sa) return;
    const bpm = Math.round(60000 / sa.avg) / 1000;
    const e = performance.now() - sa.k * sa.ibi * 1000;
    setClock((c) => {
      const bm = 60000 / c.bpm;
      const off = (((e - c.epoch) % bm) + bm) % bm;
      const drift = Math.min(off, bm - off);
      return Math.abs(c.bpm - bpm) > 0.3 || drift > 15 ? { bpm, epoch: e } : c;
    });
  }, [sa?.k]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (song || !ad?.bpm || ad.beats == null) return;
    const beatMs = 60000 / ad.bpm;
    const now = performance.now();
    const cand = now - ad.beats * beatMs;          // the network only ever makes this later: keep the earliest recent one
    const b = best.current;
    const keep = b && Math.abs(b.bpm - ad.bpm) <= 0.05 && now - b.at <= 5000 && cand >= b.epoch;
    const e = keep ? b.epoch : cand;
    if (!keep) best.current = { bpm: ad.bpm, epoch: cand, at: now };
    setClock((c) => {
      const off = (((e - c.epoch) % beatMs) + beatMs) % beatMs;
      const drift = Math.min(off, beatMs - off);
      return Math.abs(c.bpm - ad.bpm!) > 0.05 || drift > 25 ? { bpm: ad.bpm!, epoch: e } : c;
    });
  }, [ad?.beats, ad?.bpm]); // eslint-disable-line react-hooks/exhaustive-deps

  const beatMs = 60000 / clock.bpm;
  useEffect(() => {
    document.documentElement.style.setProperty("--dance-beat", `${beatMs / 1000}s`);
    requestAnimationFrame(() => realign(clock.epoch));
    return () => void document.documentElement.style.removeProperty("--dance-beat");
  }, [clock, beatMs]);

  // ---- the arm: dance on, kept alive, off when we leave ----
  useEffect(() => {
    const on = () => void armCommand({ cmd: "dance", on: true, bpm: BPM, music: true, wait: mutedRef.current || !!song });
    on();
    const id = setInterval(on, KEEPALIVE_MS);
    return () => { clearInterval(id); void armCommand({ cmd: "dance", on: false }); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!song) void armCommand({ cmd: "dance", on: true, bpm: BPM, music: true, wait: muted }); }, [muted, song]);

  // the page itself dances too: Home puts these classes on its root
  useEffect(() => onStage((move ? ` mv-${move}` : "") + (fever || dropping ? " fever" : "") + (dropping ? " drop" : "")
    + (chill ? " chill" : "") + (build ? " build" : "") + (synced ? " music" : "")), [move, fever, dropping, chill, build, synced, onStage]);

  // ---- our chiptune: only when the PC is not already playing music, started on the clock's beat ----
  useEffect(() => {
    if (synced || muted || song) return;
    let b: { stop: () => void } | null = null;
    try { b = startBeat(clock.bpm, clock.epoch); } catch { b = null; }
    return () => b?.stop();
  }, [synced, muted, clock]);

  // ---- on every beat: notes off him, hype drains, a new face every two bars, the CSS kept on the grid ----
  const faceRef = useRef(engine);
  faceRef.current = engine;
  useEffect(() => {
    faceRef.current?.setMood("excited", 3);
    let last = Math.floor((performance.now() - clock.epoch) / beatMs);
    const id = setInterval(() => {
      const n = Math.floor((performance.now() - clock.epoch) / beatMs);
      if (n === last) return;
      last = n;
      const k = ++uid.current;
      setBits((b) => [...b.slice(-14), { id: k, ch: BITS[k % BITS.length], x: 30 + Math.random() * 40, dx: (Math.random() - 0.5) * 160, hue: Math.floor(Math.random() * 360) }]);
      setHype((h) => Math.max(0, h - 2));
      if (n % 8 === 0 && !chillRef.current) faceRef.current?.setMood(FACE_LOOP[Math.floor(n / 8) % FACE_LOOP.length], (beatMs * 8) / 1000 + 0.5);
      if (n % 4 === 0) realign(clock.epoch);
    }, 20);
    return () => clearInterval(id);
  }, [clock, beatMs]);
  useEffect(() => () => faceRef.current?.setMood("proud", 4), []);

  const burst = useCallback(() => {
    const now = ++uid.current * 1000;
    const cols = ["#5dff7a", "#f3ecb2", "#d9984a", "#f08a73", "#5b9fb8", "#c78bff"];
    setConfetti(Array.from({ length: 70 }, (_, i) => ({ id: now + i, x: Math.random() * 100, dx: (Math.random() - 0.5) * 30, rot: Math.random() * 720, c: cols[i % cols.length], d: 1.6 + Math.random() * 1.4 })));
    setTimeout(() => setConfetti([]), 3200);
  }, []);

  // the song's parts: calm in a breakdown, then on the drop: DROP!!, confetti, zoomies, the lights go wild
  const [dropFlash, setDropFlash] = useState(false);
  const wasDrop = useRef(false);
  useEffect(() => {
    if (dropping && !wasDrop.current) {
      burst();
      engine?.setMood("zoomies", (beatMs * 16) / 1000);
      hypeNow.current = 100;
      setHype(100);
      setDropFlash(true);
      setTimeout(() => setDropFlash(false), 2000);
      requestAnimationFrame(() => realign(clock.epoch));
    }
    wasDrop.current = dropping;
  }, [dropping]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (chill) engine?.setMood("purr", 30);
  }, [chill, engine]);

  const doMove = useCallback((id: string) => {
    const m = MOVES.find((x) => x.id === id);
    if (!m) return;
    engine?.setMood(m.mood, (beatMs * 8) / 1000);
    void armCommand({ cmd: "dance", move: id });          // the arm plays it for a phrase (8 beats)
    setMove(id);
    setTimeout(() => setMove((cur) => (cur === id ? null : cur)), beatMs * 8);
    requestAnimationFrame(() => realign(clock.epoch));
  }, [engine, beatMs, clock]);

  const pump = useCallback((amount = 12) => {
    setCombo((c) => c + 1);
    const v = hypeNow.current + amount;
    if (v >= 100 && !fever) {
      setHype(0);
      setFever(true);
      burst();
      engine?.setMood("zoomies", 4);
      void armCommand({ cmd: "dance", move: "fever" });
      setTimeout(() => { setFever(false); setCombo(0); }, 4000);
    } else {
      hypeNow.current = Math.min(100, v);
      setHype(hypeNow.current);
    }
  }, [fever, burst, engine]);

  // Space = hype, 1-6 = moves
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.code === "Space") { e.preventDefault(); if (!e.repeat) pump(); }
      if (song && (e.key === "[" || e.key === "]")) setLag((l) => l + (e.key === "]" ? 10 : -10));   // sync by eye
      const n = Number(e.key);
      if (n >= 1 && n <= MOVES.length) doMove(MOVES[n - 1].id);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [pump, doMove, song]);

  const src = song ? `SONG MODE · ${song.toUpperCase()}` : synced ? "YOUR MUSIC" : muted ? "WAITING FOR MUSIC" : ad ? "BUILT-IN BEAT · ARM ON" : "BUILT-IN BEAT";
  // the predicted drop, on our own beat clock (the arm says how many beats away; the network only delays that)
  const dropAt = useRef<number | null>(null);
  useEffect(() => {
    if (!build || ad?.drop_in == null || ad.beats == null) { if (!build) dropAt.current = null; return; }
    const n = Math.round(ad.beats + ad.drop_in);                      // the drop's beat number
    dropAt.current = clock.epoch + n * beatMs;
  }, [build, ad?.drop_in, ad?.beats, clock, beatMs]);
  const left = sa ? (build ? Math.max(0, Math.ceil(sa.dropK - sa.k - 0.02)) : null)
    : build && dropAt.current != null ? Math.max(0, Math.ceil((dropAt.current - performance.now()) / beatMs - 0.02)) : null;


  return (
    <>
      <div className={"dance-fx" + (fever || dropping ? " fever" : "") + (chill ? " chill" : "") + (build ? " build" : "")} aria-hidden>
        <div className="beams"><i /><i /><i /><i /></div>
        <div className="floor">{Array.from({ length: 48 }, (_, i) => <i key={i} style={{ "--d": `${(i * 7) % 11}` } as React.CSSProperties} />)}</div>
      </div>


      <div className={"dance-viz" + (dropping || fever ? " hot" : "") + (chill ? " calm" : "") + (build ? " build" : "")} aria-hidden>
        <Visualizer bands={ad?.bands} epoch={clock.epoch} beatMs={beatMs} hot={dropping || fever} calm={chill} />
      </div>

      <div className={"dance-hud" + (synced ? " music" : "")}>
        <div className="dh-top">
          <span className="dh-live"><i />DANCE MODE</span>
          <span className="dh-bpm">{Math.round(clock.bpm)} BPM</span>
          {!synced && !song && <button onClick={() => setMuted((m) => !m)} title="the built-in beat">{muted ? "♪ OFF" : "♪ ON"}</button>}
          <button onClick={onExit}>✕ STOP</button>
        </div>
        {synced && (dropping || chill || build) && <div className={"dh-part" + (dropping ? " drop" : build ? " build" : "")}>
          {dropping ? "▲ THE DROP" : build ? `▲ BUILD-UP · DROP IN ${left ?? "?"} ${left === 1 ? "BEAT" : "BEATS"}` : "… breakdown, wait for it"}</div>}
        <div className="dh-src"><b>♪ {src}</b>{song ? <span>{songErr ?? (ad?.song ? "arm on the map" : ad ? "arm: waiting for the map" : "arm agent not running")} · sync {lag > 0 ? "+" : ""}{lag} ms <kbd>[</kbd><kbd>]</kbd></span>
          : synced && ad?.device ? <span>{ad.device}</span> : !ad ? <span>arm agent not running: screen only</span> : muted ? <span>play a song, or ♪ for the built-in beat</span> : null}</div>
        <div className="dh-hype">
          <span>HYPE</span>
          <div className="dh-meter"><i style={{ width: `${hype}%` }} /></div>
          <b>{fever ? "FEVER!!" : combo > 1 ? `x${combo}` : ""}</b>
        </div>
        <small>tap <kbd>SPACE</kbd> on the beat · fill it for FEVER</small>
      </div>

      <div className="dance-bits" aria-hidden>
        {bits.map((b) => (
          <span key={b.id} style={{ left: `${b.x}%`, "--dx": `${b.dx}px`, color: `hsl(${b.hue} 90% 70%)` } as React.CSSProperties}
            onAnimationEnd={() => setBits((l) => l.filter((x) => x.id !== b.id))}>{b.ch}</span>
        ))}
      </div>

      {fever && !dropFlash && <div className="dance-fever" aria-live="polite">FEVER!!</div>}
      {dropFlash && <div className="dance-fever dance-drop" aria-live="polite">DROP!!</div>}
      {build && left != null && left >= 1 && left <= 4 && <div key={left} className="dance-count" aria-hidden>{left}</div>}
      <div className="dance-confetti" aria-hidden>
        {confetti.map((c) => (
          <i key={c.id} style={{ left: `${c.x}%`, background: c.c, "--dx": `${c.dx}vw`, "--rot": `${c.rot}deg`, "--d": `${c.d}s` } as React.CSSProperties} />
        ))}
      </div>

      <div className="dance-dock">
        {MOVES.map((m, i) => (
          <button key={m.id} className={move === m.id ? "on" : ""} onClick={() => doMove(m.id)}>
            {m.glyph}<small>{m.label}</small><kbd>{i + 1}</kbd>
          </button>
        ))}
        <button className="hype" onClick={() => pump()}>⚡<small>hype</small><kbd>␣</kbd></button>
      </div>
    </>
  );
}


/** The music visualizer where the chat was: mirrored spectrum bars (lows in the middle), peak caps, a reflection.
 * Fed by the arm agent's bands of what the PC is playing (~10 a second, smoothed here and kicked on the beat); with
 * no music it makes its own spectrum from the beat clock. A canvas, drawn every frame. */
function Visualizer({ bands, epoch, beatMs, hot, calm }: { bands?: number[]; epoch: number; beatMs: number; hot: boolean; calm: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const live = useRef({ bands, epoch, beatMs, hot, calm, got: 0 });
  live.current = { ...live.current, epoch, beatMs, hot, calm };
  useEffect(() => {
    if (bands && bands.length) live.current.bands = bands, live.current.got = performance.now();
  }, [bands]);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    let raf = 0;
    let val: number[] = [], peak: number[] = [];
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const L = live.current;
      const dpr = window.devicePixelRatio || 1;
      const W = c.clientWidth, H = c.clientHeight;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const now = performance.now();
      const ph = ((((now - L.epoch) / L.beatMs) % 1) + 1) % 1;           // where in the beat we are
      const kick = Math.exp(-ph * 6);
      const fresh = L.bands && L.bands.length && now - L.got < 1500;
      const n = fresh ? L.bands!.length : 20;
      const target = Array.from({ length: n }, (_, i) => {
        const x = i / (n - 1);
        if (fresh) return L.bands![i] * (0.82 + 0.3 * kick * (1 - x));   // the beat snaps the lows
        const hat = Math.exp(-(((ph + 0.5) % 1) * 8));                   // no music: our own on the beat
        return Math.min(1, (1 - x) * 0.9 * kick + x * 0.6 * hat + 0.18 + 0.12 * Math.sin(now / 260 + i * 1.3));
      });
      if (val.length !== n) { val = target.map(() => 0); peak = target.map(() => 0); }
      for (let i = 0; i < n; i++) {
        val[i] += (target[i] - val[i]) * (target[i] > val[i] ? 0.5 : 0.14);   // fast up, slower down
        peak[i] = Math.max(peak[i] - 0.008, val[i]);
      }
      const bars = Math.max(n * 2, Math.floor(W / 15) & ~1), gap = Math.max(2, W / bars * 0.24);
      const bw = (W - gap * (bars + 1)) / bars;
      const base = H * 0.84, tall = H * 0.8;
      const at = (arr: number[], f: number) => {                       // a band in between two, for a wide screen
        const a = Math.floor(f), b = Math.min(n - 1, a + 1);
        return arr[a] + (arr[b] - arr[a]) * (f - a);
      };
      const scale = L.calm ? 0.55 : 1;
      const top = L.hot ? "#f08a73" : L.calm ? "#5b9fb8" : "#c78bff";
      const low = L.calm ? "#2c4a5a" : "#5dff7a";
      for (let k = 0; k < bars; k++) {
        const f = Math.abs(k - (bars - 1) / 2) / (bars / 2) * (n - 1);    // mirrored: the lows meet in the middle
        const v = at(val, f), pk = at(peak, f);
        const h = Math.max(3, v * tall * scale);
        const x = gap + k * (bw + gap);
        const grad = g.createLinearGradient(0, base, 0, base - tall);
        grad.addColorStop(0, low);
        grad.addColorStop(0.6, top);
        grad.addColorStop(1, L.hot ? "#f3ecb2" : "#f08a73");
        g.fillStyle = grad;
        g.shadowColor = L.hot ? "#f08a73" : top;
        g.shadowBlur = L.hot ? 18 : 10;
        g.fillRect(x, base - h, bw, h);
        g.shadowBlur = 0;
        g.globalAlpha = 0.18;                                            // the reflection
        g.fillRect(x, base + 4, bw, Math.min(h * 0.35, H - base - 4));
        g.globalAlpha = 1;
        g.fillStyle = "#f3ecb2";                                         // the peak cap
        g.fillRect(x, base - Math.max(3, pk * tall * scale) - 5, bw, 3);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={cv} />;
}
