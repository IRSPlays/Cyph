/** Talk mode: his words appear as he says them. The text of an answer to something you said out loud is held back and shown
 *  only as far as his voice has got, a word at a time, instead of the whole reply appearing before the first sound.
 *
 *  A pace is "how much of the newest answer to show": `shown` characters of its body (the text after the mood tag). When
 *  there is none (null), everything shows as usual. The controllers (talkSync.ts for the PC's voice, phoneVoice.ts for the
 *  phone's) set it while he speaks and clear it when he is done, so a failure anywhere only means the text shows early. */
import { useMemo, useSyncExternalStore } from "react";
import { parseMood, type Message } from "./chat";

export interface Pace {
  shown: number;
}

let pace: Pace | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export const getPace = () => pace;
export function setPace(p: Pace | null) {
  if (p === pace || (p && pace && p.shown === pace.shown)) return;
  pace = p;
  listeners.forEach((l) => l());
}

/** `text` cut to `n` characters of its body, at a word end (a half-written word never flickers in). The mood tag stays. */
export function cutBody(text: string, n: number): string {
  const { body } = parseMood(text);
  if (n >= body.length) return text;
  const head = text.slice(0, text.length - body.length);
  let cut = body.slice(0, Math.max(0, n));
  if (!/\s/.test(body[Math.max(0, n)] ?? "")) cut = cut.replace(/\S+$/, "");   // inside a word: back to the last whole one
  cut = cut.trimEnd();
  return cut ? head + cut : head.trimEnd();
}

/** The messages as they should be drawn now: the newest answer cut to what has been said. */
export function paceMessages(messages: Message[], p: Pace | null): Message[] {
  if (!p) return messages;
  const at = messages.findLastIndex((m) => m.role === "cyph");
  if (at < 0) return messages;
  const m = messages[at];
  const text = cutBody(m.text, p.shown);
  if (text === m.text) return messages;
  const copy = messages.slice();
  copy[at] = { ...m, text, streaming: true };                           // the caret stays while he is still talking
  return copy;
}

export function usePaced(messages: Message[]): Message[] {
  const p = useSyncExternalStore(subscribe, getPace);
  return useMemo(() => paceMessages(messages, p), [messages, p]);
}

/** Roughly how fast Sonic speaks, in characters a second at normal speed. A little under the real rate, so the text trails
 *  his voice rather than running ahead of it. */
export const SPEECH_CPS = 14.5;
