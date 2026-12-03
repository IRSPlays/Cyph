/** Voice, as the app sees it. The microphone, the speech recognition and the speaking all happen on the PC (its arm agent);
 *  the app shows what it reports and sends the few controls: Talk (he hears nothing otherwise), settings, a test line.
 *  Nothing here records or plays sound. */
import { useEffect, useRef, useState } from "react";
import { armCommand, useArm } from "./armStore";
import { toast } from "./toast";
import type { ArmCommand, VoiceCfg, VoiceState } from "./types";

export type Tone = "" | "o" | "x";

export interface VoiceView {
  /** the PC's voice is running and reachable */
  available: boolean;
  v: VoiceState;
  /** one or two words for the status light */
  label: string;
  tone: Tone;
  /** which models do the listening and speaking right now, for the light's tooltip */
  engine: string;
}

/** Realtime Mode: LFM3-Omni on the PC hears and speaks by itself. Otherwise: speech-to-text, the server's chat model,
 *  text-to-speech. */
export function voiceEngine(v: VoiceState): string {
  if (v.rt && (v.rt.phase === "live" || v.rt.phase === "loading")) return "Realtime: LFM3-Omni 2B on your PC (hears and speaks itself)";
  const name = (s?: string) => (s || "?").split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return `Hears with ${name(v.stt)}, speaks with ${name(v.tts)}. The words come from the chat model (see Brain).`;
}

const LABEL: Record<string, [string, Tone]> = {
  off: ["MIC OFF", "o"],
  idle: ["READY", ""],
  hearing: ["RECORDING", ""],
  thinking: ["THINKING", ""],
  speaking: ["SPEAKING", ""],
  asleep: ["ASLEEP", "o"],
};

export function useVoice(): VoiceView {
  const arm = useArm();
  const v = arm.state.voice;
  if (!arm.connected) return { available: false, v: {}, label: "OFFLINE", tone: "x", engine: "Voice runs on your PC, which is not connected" };
  if (!v) return { available: false, v: {}, label: "NO VOICE", tone: "x", engine: "Voice is not running on your PC" };
  const engine = voiceEngine(v);
  if (v.err) return { available: true, v, label: v.err.toUpperCase().slice(0, 14), tone: "o", engine };
  if (v.rt?.phase === "live") return { available: true, v, label: "OMNI LIVE", tone: "", engine };
  if (v.rt?.phase === "loading") return { available: true, v, label: "OMNI LOADING", tone: "o", engine };
  let [label, tone] = LABEL[v.state ?? "idle"] ?? ["…", "o" as Tone];
  if (v.ptt && v.state !== "speaking") label = "RECORDING";
  return { available: true, v, label, tone, engine };
}

async function send(c: ArmCommand, quiet = false) {
  const err = await armCommand(c);
  if (err && !quiet) toast(err === "The arm is not connected." ? "Voice is not running on your PC." : err);
  return !err;
}

export const voice = {
  on: (on: boolean) => send({ cmd: "voice", on }),
  ptt: (on: boolean, o: { cancel?: boolean; screen?: boolean } = {}) => send({ cmd: "ptt", on, ...o }, on === false),
  cfg: (set: Partial<VoiceCfg>) => send({ cmd: "voice_cfg", set }),
  test: () => send({ cmd: "voice_test" }),
  say: (text: string) => send({ cmd: "say", text }, true),
  sleep: () => send({ cmd: "sleep" }),
  rt: (o: { on?: boolean; screen?: boolean; muted?: boolean }) => send({ cmd: "rt", ...o }),
};

/** Hold F8 anywhere in the app to talk (the same as holding the Talk button). Releasing it, or leaving the window, lets go. */
export const TALK_KEY = "F8";
export function useTalkKey() {
  useEffect(() => {
    let down = false;
    const set = (on: boolean) => {
      if (on !== down) {
        down = on;
        void voice.ptt(on);
      }
    };
    let beat = 0;
    const kd = (e: KeyboardEvent) => {
      if (e.key === TALK_KEY) {
        e.preventDefault();
        if (!e.repeat) set(true);
        else if (down && Date.now() - beat > KEEPALIVE_MS) {       // held: keep the PC's recording going
          beat = Date.now();
          void voice.ptt(true);
        }
      }
    };
    const ku = (e: KeyboardEvent) => e.key === TALK_KEY && set(false);
    const off = () => set(false);
    addEventListener("keydown", kd);
    addEventListener("keyup", ku);
    addEventListener("blur", off);
    return () => {
      removeEventListener("keydown", kd);
      removeEventListener("keyup", ku);
      removeEventListener("blur", off);
      set(false);
    };
  }, []);
}

const HOLD_MS = 450;        // held longer than this, letting go sends it; a quicker tap keeps recording until the next tap
const KEEPALIVE_MS = 10_000;  // the PC's agent closes the mic 30 s after the last "down", so a recording runs only while this beats

/** Talk: tap to start and tap again to send, or hold and let go to send. Escape throws the recording away.
 *  `screen`: this is the minimized window, so what he hears may come with a screenshot of the screen. */
export function useTalk(screen = false) {
  const { available, v, label, tone } = useVoice();
  const [rec, setRec] = useState(false);
  const at = useRef(0);
  const recRef = useRef(false);
  recRef.current = rec;
  const was = useRef(false);
  useEffect(() => {                         // the PC reports it stopped (25 s limit, or the other window sent it)
    if (was.current && !v.ptt) setRec(false);
    was.current = !!v.ptt;
  }, [v.ptt]);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => void voice.ptt(true, screen ? { screen: true } : {}), KEEPALIVE_MS);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setRec(false);
      void voice.ptt(false, { cancel: true });
    };
    addEventListener("keydown", esc);
    return () => {
      clearInterval(t);
      removeEventListener("keydown", esc);
    };
  }, [rec, screen]);
  const press = async () => {
    if (recRef.current) {                   // second tap: send it
      setRec(false);
      void voice.ptt(false);
      return;
    }
    if (!available) return void toast("Voice is not running on your PC.");
    at.current = Date.now();
    setRec(true);
    if (!(await voice.ptt(true, screen ? { screen: true } : {}))) setRec(false);
  };
  const release = () => {
    if (recRef.current && Date.now() - at.current > HOLD_MS) {
      setRec(false);
      void voice.ptt(false);
    }
  };
  /** send it now, however it was started (letting go of a long-press on Cyph) */
  const stop = () => {
    if (!recRef.current) return;
    setRec(false);
    void voice.ptt(false);
  };
  return { available, v, label, tone, rec, press, release, stop };
}
