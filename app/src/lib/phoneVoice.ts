/** Talking to Cyph from the phone. Tap Talk to start recording and tap again to send (or hold it and let go). What you said
 *  goes to your own server to be turned into text, is sent as an ordinary chat message, and his answer is spoken back, in the
 *  same voice as on the PC. Only turns you started with Talk are spoken. The microphone is open only while you are recording. */
import { useEffect, useRef, useState } from "react";
import { parseMood } from "./chat";
import { onServerMessage, say } from "./chatStore";
import { setPace } from "./pace";
import { ipc } from "./ipc";
import { native } from "./native";
import { toast } from "./toast";
import type { ClientEvent } from "./types";

export const HOLD_MS = 450;
const RATE = 16000;
const PIECE_S = 25;         // the server takes 30 s at a time
const SEEK_S = 3;           // a long recording is cut at the quietest moment in the last few seconds of a piece

/** base64 16 kHz mono s16le cut into pieces the server can hear, each cut where it is quietest so no word is split. */
export function splitPcm(b64: string): string[] {
  const bin = atob(b64);
  const n = bin.length >> 1;
  if (n <= PIECE_S * RATE) return [b64];
  const s = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    s[i] = v > 32767 ? v - 65536 : v;
  }
  const win = RATE / 10;                                // 100 ms
  const out: string[] = [];
  let from = 0;
  while (n - from > PIECE_S * RATE) {
    let best = from + PIECE_S * RATE;
    let low = Infinity;
    for (let at = from + (PIECE_S - SEEK_S) * RATE; at + win <= from + PIECE_S * RATE; at += win / 2) {
      let e = 0;
      for (let k = at; k < at + win; k++) e += s[k] * s[k];
      if (e < low) (low = e), (best = at + win / 2);
    }
    out.push(toB64(s.subarray(from, best)));
    from = best;
  }
  out.push(toB64(s.subarray(from)));
  return out;
}

function toB64(a: Int16Array): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let bin = "";
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The answer to what Talk sent is spoken sentence by sentence while it is still being written, and its text is shown only
 *  as far as his voice has got (pace.ts). Nothing waits for the whole reply. */
interface Part {
  a: number;            // where this sentence starts in the answer's body
  b: number;            // and ends
  dur: number;          // seconds of audio, once it is made
  startedAt: number;    // when it began to play (0 = not yet)
}
interface Turn {
  raw: string;          // the answer so far
  cut: number;          // how much of its body has been handed to the voice
  parts: Part[];
  chain: Promise<void>; // the voice is asked for one sentence after another, in order
  final: boolean;
  failed: boolean;
  since: number;
  timer?: ReturnType<typeof setInterval>;
}
let turn: Turn | null = null;

const SENT = /[.!?…]+["')\]]*(?=\s)/g;
const FIRST_MIN = 10;       // the first sentence goes out early so he starts talking quickly
const NEXT_MIN = 30;
const NO_SOUND_MS = 12_000;

function endTurn(stop = false) {
  if (!turn) return;
  clearInterval(turn.timer);
  turn = null;
  setPace(null);
  if (stop) native?.stopPlay();
}

async function sayPart(t: Turn, text: string, a: number, b: number) {
  const part: Part = { a, b, dur: 0, startedAt: 0 };
  t.parts.push(part);
  t.chain = t.chain.then(async () => {
    if (turn !== t || t.failed) return;
    try {
      const r = await ipc.api<{ wav: string }>("POST", "/voice/tts", { text });
      if (turn !== t) return;
      part.dur = Math.max(0.3, (r.wav.length * 3 / 4 - 44) / 48000);   // 24 kHz, 16-bit
      native?.enqueue(r.wav);
    } catch {
      t.failed = true;                                  // no voice for this answer: the text just shows
    }
  });
}

/** Hands the voice every finished sentence of `body` it has not had yet; `all` also sends the unfinished rest. */
function feed(t: Turn, body: string, all: boolean) {
  for (;;) {
    const from = t.cut;
    const min = t.parts.length === 0 ? FIRST_MIN : NEXT_MIN;
    SENT.lastIndex = from;
    let end = -1;
    for (let m = SENT.exec(body); m; m = SENT.exec(body)) {
      if (m.index + m[0].length - from >= min) {
        end = m.index + m[0].length;
        break;
      }
    }
    if (end < 0) {
      if (!all) return;
      end = body.length;
    }
    const text = body.slice(from, end).trim();
    t.cut = end;
    if (/\w/.test(text)) void sayPart(t, text, from, end);
    if (end >= body.length) return;
  }
}

function tick(t: Turn) {
  if (turn !== t) return;
  const now = Date.now();
  const st = native?.started() ?? 0;
  t.parts.forEach((p, k) => {
    if (k < st && !p.startedAt) p.startedAt = now;
  });
  let shown = 0;
  for (let k = t.parts.length - 1; k >= 0; k--) {
    const p = t.parts[k];
    if (!p.startedAt) continue;
    const f = p.dur ? Math.min(1, (now - p.startedAt) / (p.dur * 1000)) : 0;
    shown = p.a + (p.b - p.a) * f;
    break;
  }
  setPace({ shown: Math.floor(shown) });
  const quiet = st === 0 && now - t.since > NO_SOUND_MS;
  const done = t.final && t.parts.every((p) => p.startedAt) && (native?.finished() ?? 0) >= t.parts.length;
  if (t.failed || quiet || done || (t.final && t.parts.length === 0)) endTurn();
}

function beginTurn() {
  endTurn(true);
  turn = { raw: "", cut: 0, parts: [], chain: Promise.resolve(), final: false, failed: false, since: Date.now() };
  const t = turn;
  t.timer = setInterval(() => tick(t), 50);
}

onServerMessage.add((e: ClientEvent) => {
  const t = turn;
  if (!t) return;
  if (e.type === "delta") {
    t.raw += e.text;
    if (!t.parts.length && t.cut === 0) setPace({ shown: 0 });             // hide the answer until he starts saying it
    feed(t, parseMood(t.raw).body, false);
  } else if (e.type === "final") {
    const body = parseMood(e.text).body;
    feed(t, body.length >= t.cut ? body : parseMood(t.raw).body, true);
    t.final = true;
  } else if (e.type === "error" || e.type === "busy") {
    endTurn(true);
  }
});

/** His next answer is spoken too, though you typed (read-aloud on). Call it just before say(). */
export function speakNextAnswer() {
  if (native?.enqueue) beginTurn();
}

/** Says one of his old messages again, sentence by sentence. Stops whatever he was saying. */
export async function readAloud(text: string): Promise<boolean> {
  if (!native?.enqueue) return false;
  endTurn(true);
  native.stopPlay();
  const body = parseMood(text).body.replace(/\$+[^$]*\$+/g, " ").trim();
  const parts = body.split(/(?<=[.!?…])\s+/).reduce<string[]>((acc, s) => {
    const last = acc[acc.length - 1];
    if (last !== undefined && last.length < 30) acc[acc.length - 1] = last + " " + s;
    else acc.push(s);
    return acc;
  }, []).filter((s) => /\w/.test(s));
  if (!parts.length) return false;
  try {
    for (const p of parts) {
      const r = await ipc.api<{ wav: string }>("POST", "/voice/tts", { text: p });
      native.enqueue(r.wav);
    }
    return true;
  } catch (e) {
    const d = (e as { status?: number; detail?: string }) ?? {};
    toast(d.status === 501 ? "His voice is not set up on the server yet." : d.detail || "Could not say that.");
    return false;
  }
}

/** Stops him talking at once. */
export function stopVoice() {
  endTurn(true);
  native?.stopPlay();
}

export type TalkPhase = "idle" | "rec" | "hearing" | "speaking";

export function usePhoneTalk() {
  const [phase, setPhase] = useState<TalkPhase>("idle");
  const [level, setLevel] = useState(0);
  const at = useRef(0);
  const phaseRef = useRef<TalkPhase>("idle");
  phaseRef.current = phase;
  const supported = !!native?.micStart;

  useEffect(() => {
    if (phase !== "rec") return;
    const t = setInterval(() => setLevel(native?.micLevel() ?? 0), 90);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => {                                   // is his answer still playing?
    if (phase !== "idle" && phase !== "speaking") return;
    const t = setInterval(() => {
      const s = !!native?.speaking();
      if (s && phaseRef.current === "idle") setPhase("speaking");
      else if (!s && phaseRef.current === "speaking") setPhase("idle");
    }, 250);
    return () => clearInterval(t);
  }, [phase]);

  const finish = async () => {
    if (phaseRef.current !== "rec") return;
    const audio = native?.micStop() ?? "";
    setLevel(0);
    if (!audio) {
      setPhase("idle");
      return void toast("I didn't hear anything. Tap Talk and try again.");
    }
    setPhase("hearing");
    try {
      const parts: string[] = [];
      for (const pcm of splitPcm(audio)) {
        const r = await ipc.api<{ text: string }>("POST", "/voice/stt", { pcm });
        parts.push((r.text ?? "").trim());
      }
      const text = parts.filter(Boolean).join(" ");
      if (!text) toast("I didn't catch that. Try again?");
      else {
        beginTurn();
        if (!(await say(text))) endTurn();
      }
    } catch (e) {
      const d = (e as { status?: number; detail?: string }) ?? {};
      toast(d.status === 501 ? "Hearing is not set up on the server yet." : d.detail || "Could not hear that. Try again?");
    }
    setPhase("idle");
  };

  const press = async () => {
    if (!native?.micStart) return;
    if (phaseRef.current === "rec") return void finish();                 // second tap: send
    if (phaseRef.current === "hearing") return;
    native.stopPlay();                                                    // talking over him: he stops
    endTurn(true);
    if (native.micState() !== "granted") {
      native.askMic();
      return void toast("Allow the microphone, then tap Talk again.");
    }
    if (!native.micStart()) return void toast("The microphone is busy. Try again in a moment.");
    at.current = Date.now();
    setPhase("rec");
  };
  const release = () => {
    if (phaseRef.current === "rec" && Date.now() - at.current > HOLD_MS) void finish();
  };
  const cancel = () => {                                                // throw the recording away
    if (phaseRef.current !== "rec") return;
    native?.micStop();
    setLevel(0);
    setPhase("idle");
  };
  return { supported, phase, level, press, release, cancel };
}
