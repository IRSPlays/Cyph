/** Say it instead of typing it: tap, talk, tap again, and the words are handed over. The app's own recorder on the phone,
 *  the browser's on the iPad. Undefined where there is no microphone or no hearing. */
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { native } from "./native";
import { toast } from "./toast";
import { canRecord, record, type Recording } from "./webMic";

export interface Mic { on: boolean; busy: boolean; tap: () => void }

class NotYet extends Error {}
async function open(): Promise<Recording> {
  if (!native?.micStart) return record();
  native.stopPlay();
  if (native.micState() !== "granted") { native.askMic(); throw new NotYet("Allow the microphone, then tap it again."); }
  if (!native.micStart()) throw new NotYet("The microphone is busy. Try again in a moment.");
  return { stop: async () => native!.micStop(), cancel: () => void native!.micStop() };
}

export function useMic(asking: boolean, onText: (t: string) => void): Mic | undefined {
  const [ready, setReady] = useState(false), [on, setOn] = useState(false), [busy, setBusy] = useState(false);
  const rec = useRef<Recording | null>(null), turn = useRef(0);
  useEffect(() => {
    if (!asking) return;
    let dead = false;
    if (native?.micStart || canRecord()) void api.voiceReady().then((r) => { if (!dead) setReady(r.stt); }).catch(() => {});
    return () => { dead = true; turn.current++; rec.current?.cancel(); rec.current = null; setOn(false); setBusy(false); };
  }, [asking]);
  const tap = async () => {
    if (busy) return;
    const mine = turn.current, r = rec.current;
    setBusy(true);
    try {
      if (!r) {
        const got = await open();
        if (mine !== turn.current) return got.cancel();
        rec.current = got;
        setOn(true);
        return;
      }
      rec.current = null;
      setOn(false);
      const { splitPcm } = await import("./phoneVoice"), sound = await r.stop(), said: string[] = [];
      for (const p of sound ? splitPcm(sound) : []) said.push((await api.hear(p)).text.trim());
      if (mine !== turn.current) return;
      const text = said.filter(Boolean).join(" ");
      if (text) onText(text); else toast("I didn't catch that. Try again?");
    } catch (e) {
      if (mine === turn.current) toast((e as Error)?.name === "NotAllowedError" ? "Safari is blocking the microphone for Cyph. Allow it in the page settings." : String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? "That did not work"));
    } finally { if (mine === turn.current) setBusy(false); }
  };
  return ready ? { on, busy, tap: () => void tap() } : undefined;
}
