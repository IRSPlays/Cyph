/** Realtime Mode: talk with Cyph with no button per sentence, through the LFM3-Omni model on the PC (it hears and answers in
 *  speech by itself). This file is the state every window draws from.
 *
 *  On the desktop it is the PC's own report (`voice.rt`) and the controls send the `rt` command. `?mock` in the URL swaps in a
 *  made-up session so the screens can be looked at in a plain browser (`?live` opens it already live, `?live=cam` with the
 *  camera on, `?live=loading` while Omni loads). The phone's Realtime Mode is not built yet: its controls show only in `?mock`. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { native } from "./native";
import { toast } from "./toast";
import { useVoice, voice } from "./voiceStore";

export type LivePhase = "off" | "loading" | "live";
export interface Live {
  phase: LivePhase;
  screen: boolean;     // he can see the screen (PC only)
  cam: boolean;        // he can see the camera (phone only)
  muted: boolean;      // the microphone is closed but the session stays
  since: number;       // when it went live (ms)
  who: "you" | "him" | "quiet";
  text: string;        // what he is saying
  err: string;
  ended: string;       // why it switched itself off
}

const q = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const mock = q.has("mock");
const OFF: Live = { phase: "off", screen: false, cam: false, muted: false, since: 0, who: "quiet", text: "", err: "", ended: "" };

const start = q.get("live");
let sim: Live = start === null
  ? OFF
  : { ...OFF, phase: start === "loading" ? "loading" : "live", screen: start !== "cam", cam: start === "cam", since: Date.now() - 42_000 };
const listeners = new Set<() => void>();
const set = (p: Partial<Live>) => {
  sim = { ...sim, ...p };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const getSim = () => sim;

/** The desktop's controls show when the PC's voice is running (or in `?mock`); the phone's only in `?mock` for now. */
export function useRealtimeUi(): boolean {
  const { available } = useVoice();
  return mock || available;
}
/** The phone's controls show in a build that can run it (Android with the live bridge) or in `?mock`. */
export const mockUi = mock;
export const phoneLive = !!native?.liveStart;
export const phoneRealtimeUi = mock || phoneLive;

// ---- the phone: the Android side runs the session and this reads its one-line status a few times a second
let ph: Live = OFF;
let phTimer: ReturnType<typeof setInterval> | undefined;
let phLevel = 0;
const phPoll = () => {
  let o: Partial<Live> & { level?: number } = {};
  try {
    o = JSON.parse(native?.liveStatus?.() ?? "{}");
  } catch {
    /* keep the last */
  }
  phLevel = o.level ?? 0;
  const phase = (o.phase ?? "off") as LivePhase;
  const next: Live = {
    ...ph, phase, muted: !!o.muted, who: (o.who ?? "quiet") as Live["who"], text: o.text ?? "",
    err: phase === "off" ? o.err || ph.err : "", ended: phase === "off" ? o.ended || ph.ended : "",
    since: phase === "live" ? (ph.phase === "live" ? ph.since : Date.now()) : 0,
  };
  const same = (Object.keys(next) as (keyof Live)[]).every((k) => next[k] === ph[k]);
  if (!same) {
    ph = next;
    listeners.forEach((l) => l());
  }
  if (phase === "off" && phTimer) {
    clearInterval(phTimer);
    phTimer = undefined;
    if (next.err || next.ended) toast(next.err ? `Realtime could not run: ${next.err}` : `Realtime ended: ${next.ended}`);
  }
};
const getPh = () => ph;

let liveAt = 0;           // when this window first saw it live (the server's bounds on numbers rule out sending the clock time)

export function useLive(): Live {
  const s = useSyncExternalStore(subscribe, phoneLive && !mock ? getPh : getSim);
  const { v } = useVoice();
  if (mock || phoneLive) return s;
  const r = v.rt;
  if (!r) return OFF;
  if (r.phase === "live") liveAt = liveAt || Date.now();
  else liveAt = 0;
  return { phase: r.phase, screen: r.screen, muted: r.muted, cam: false, since: liveAt || Date.now(), who: r.who, text: r.text, err: r.err ?? "", ended: r.ended ?? "" };
}

export const liveStart = () => {
  if (phoneLive && !mock) {
    if (ph.phase !== "off") return;
    if (native!.micState() !== "granted") {
      native!.askMic();
      return void toast("Allow the microphone, then tap Realtime again.");
    }
    ph = { ...OFF, phase: "loading" };
    listeners.forEach((l) => l());
    if (!native!.liveStart!()) {
      ph = { ...OFF, err: "Could not start. Is this phone paired?" };
      return void listeners.forEach((l) => l());
    }
    phTimer ??= setInterval(phPoll, 200);
    return;
  }
  if (!mock) return void voice.rt({ on: true });
  if (sim.phase !== "off") return;
  set({ phase: "loading", screen: false, cam: false, muted: false });
  setTimeout(() => sim.phase === "loading" && set({ phase: "live", since: Date.now() }), 1800);   // stands in for loading the model
};
export const liveStop = () => (phoneLive && !mock ? (native!.liveStop!(), phPoll()) : mock ? set({ phase: "off", screen: false, cam: false, muted: false }) : void voice.rt({ on: false }));
export const liveScreen = (now: boolean) => (mock ? set({ screen: now }) : void voice.rt({ screen: now }));
export const liveCam = () => set({ cam: !sim.cam });
export const liveMute = (now: boolean) => (phoneLive && !mock ? (native!.liveMute!(now), phPoll()) : mock ? set({ muted: now }) : void voice.rt({ muted: now }));

/** mm:ss since it went live. */
export function useElapsed(since: number, on: boolean): string {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
  const s = on ? Math.max(0, Math.floor((Date.now() - since) / 1000)) : 0;
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Who is talking and how loud, for the wave. In `?mock` it is made up; for real it follows the PC (your mic level while you
 *  talk, a gentle stand-in motion while he does: the speaker level is not sent). */
export function useWave(on: boolean, live?: Live): { who: "you" | "him" | "quiet"; level: number } {
  const { v } = useVoice();
  const [s, setS] = useState({ who: "quiet" as "you" | "him" | "quiet", level: 0 });
  useEffect(() => {
    if (!on) return setS({ who: "quiet", level: 0 });
    let t0 = 0;
    const t = setInterval(() => {
      t0 += 0.08;
      if (mock) {
        const phase = Math.floor(t0 / 3.2) % 3;
        const who = phase === 0 ? "you" : phase === 1 ? "him" : "quiet";
        const level = who === "quiet" ? 0.04 : 0.35 + 0.35 * Math.abs(Math.sin(t0 * 6)) * (0.6 + 0.4 * Math.sin(t0 * 2.3));
        return setS({ who, level });
      }
      const who = live?.who ?? "quiet";
      const level = who === "you" ? Math.max(0.06, (phoneLive ? phLevel : v.level) ?? 0.1) : who === "him" ? 0.35 + 0.3 * Math.abs(Math.sin(t0 * 6)) : 0.04;
      setS({ who, level });
    }, 80);
    return () => clearInterval(t);
  }, [on, live?.who, v.level]);
  return s;
}
