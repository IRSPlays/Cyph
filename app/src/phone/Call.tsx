/* Realtime Mode as a phone call: full screen while you talk, a small green chip (and a bar in the chat) when you put it
   away. The phone's Android side runs the session against the PC's Omni model (Live.kt); this only draws it. Leaving the
   app ends it, by design: nothing listens in the background. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { liveCam, liveMute, liveStart, liveStop, mockUi, phoneRealtimeUi, useElapsed, useLive, useWave } from "../lib/realtime";
import { CyphCanvas } from "../ui/CyphCanvas";
import { I, say } from "./kit";

/* ---------- full or minimized, and the captions of the call that just ended */
type View = "full" | "min";
let view: View = "full";
const vs = new Set<() => void>();
export const useCallView = () => useSyncExternalStore((l) => (vs.add(l), () => void vs.delete(l)), () => view);
const setView = (v: View) => { view = v; vs.forEach((s) => s()); };
export const openCallScreen = () => setView("full");
export const minimizeCall = () => setView("min");

export interface CallLog { secs: number; lines: string[]; at: number }
let last: CallLog | null = null;
const ls = new Set<() => void>();
export const useLastCall = () => useSyncExternalStore((l) => (ls.add(l), () => void ls.delete(l)), () => last);

/* the captions of the call that is on: kept outside the screen, so minimizing it loses nothing */
let lines: string[] = [];
const cs = new Set<() => void>();
const useLines = () => useSyncExternalStore((l) => (cs.add(l), () => void cs.delete(l)), () => lines);

/** Mounted once by the app: follows the call, keeps its captions, and files them when it ends. */
export function useCallRecorder() {
  const live = useLive();
  const since = useRef(0);
  useEffect(() => {
    const said = live.text.trim();
    if (!said) return;
    const prev = lines[lines.length - 1];
    lines = prev !== undefined && (said.startsWith(prev.slice(0, 12)) || prev.startsWith(said.slice(0, 12))) ? [...lines.slice(0, -1), said] : [...lines, said].slice(-40);
    cs.forEach((f) => f());
  }, [live.text]);
  useEffect(() => {
    if (live.phase === "live" && !since.current) since.current = live.since || Date.now();
    if (live.phase === "off" && since.current) {
      const secs = Math.round((Date.now() - since.current) / 1000);
      last = { secs, lines, at: Date.now() };
      ls.forEach((f) => f());
      say(`Call ended · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`);
      since.current = 0;
      lines = [];
      cs.forEach((f) => f());
      setView("full");
    }
  }, [live.phase, live.since]);
}

export const canCall = phoneRealtimeUi;
/** Starts a call (or brings back the one that is on). */
export function startCall() {
  if (!canCall) return void say("Realtime needs the Android app.");
  setView("full");
  liveStart();
}

export function CallScreen() {
  const live = useLive();
  const on = live.phase === "live";
  const t = useElapsed(live.since, on);
  const w = useWave(on && !live.muted, live);
  const [caps, setCaps] = useState(true);
  const lines = useLines();

  const who = on && !live.muted ? w.who : "quiet";
  const lv = on && !live.muted ? 1 + w.level * 0.18 : 1;
  const state = !on ? "Waking Omni on your PC" : live.muted ? "Mic muted" : who === "you" ? "Hearing you" : who === "him" ? "Talking" : "Listening";
  const end = () => liveStop();

  return (
    <section className="call" role="dialog" aria-label="Realtime call with Cyph">
      <div className="top">
        <button className="ib" aria-label="Minimize the call" onClick={() => setView("min")}><I k="min" /></button>
        <div className="who"><b>CYPH</b><span className={on ? "" : "ld"}>{on ? t : "connecting…"}</span></div>
        <span className="ib" aria-hidden />
      </div>
      <div className="fc">
        <span className={"ring r2" + (who === "you" ? " you" : "")} style={{ ["--lv" as string]: lv * 1.04 }} />
        <span className={"ring" + (who === "you" ? " you" : "")} style={{ ["--lv" as string]: lv }} />
        <div className="face"><CyphCanvas fill={1} max={12} /></div>
      </div>
      <div className="state" aria-live="polite">{state}</div>
      {!on && <div className="loadbar"><i /></div>}
      <div className="caps" aria-live="polite">
        {caps && lines.slice(-4).map((l, i) => <p key={i + l.slice(0, 8)}><b>Cyph</b>{l}</p>)}
        {caps && on && !lines.length && <p className="small" style={{ textAlign: "center" }}>Just talk. No button needed.</p>}
      </div>
      {live.cam && mockUi && <div className="pip" style={{ position: "absolute", right: 18, top: 96, width: 96, height: 136, borderRadius: 16, border: "2px solid var(--ln2)", background: "#222", display: "grid", placeItems: "center" }}><I k="camera" /></div>}
      <div className="ctl">
        <button className={live.muted ? "on" : ""} aria-pressed={live.muted} disabled={!on} onClick={() => liveMute(!live.muted)}><span><I k={live.muted ? "micoff" : "mic"} /></span>{live.muted ? "Unmute" : "Mute"}</button>
        <button className={caps ? "on" : ""} aria-pressed={caps} onClick={() => setCaps(!caps)}><span><I k="notes" /></span>Captions</button>
        {mockUi && <button className={live.cam ? "on" : ""} aria-pressed={live.cam} disabled={!on} onClick={liveCam}><span><I k="camera" /></span>Camera</button>}
        <button onClick={() => setView("min")}><span><I k="ask" /></span>Chat</button>
      </div>
      <button className="endc" aria-label="End the call" onClick={end}><I k="call" s={30} /></button>
      <p className="fine">Runs on your PC. Nothing is recorded.</p>
    </section>
  );
}
