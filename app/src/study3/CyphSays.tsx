import "./study3.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CyphEngine } from "../face/engine";
import { plain } from "../lib/rich";
import { voice } from "../lib/voiceStore";
import { say, stopSaying } from "../lib/voiceOut";
import { CyphCanvas } from "../ui/CyphCanvas";
import { TalkButton } from "../ui/TalkButton";

export interface Reply { label: string; onPick: () => void }
const VOICE_KEY = "cyph.study.voice";
const voiceListeners = new Set<() => void>();
const notifyVoice = () => { for (const fn of voiceListeners) fn(); };
const subscribeVoice = (fn: () => void) => {
  voiceListeners.add(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === VOICE_KEY) fn(); };
  addEventListener("storage", onStorage);
  return () => { voiceListeners.delete(fn); removeEventListener("storage", onStorage); };
};
export const studyVoiceOn = () => { try { return localStorage.getItem(VOICE_KEY) !== "off"; } catch { return true; } };
export const useStudyVoice = () => useSyncExternalStore(subscribeVoice, studyVoiceOn, () => true);
export const setStudyVoice = (on: boolean) => {
  try { localStorage.setItem(VOICE_KEY, on ? "on" : "off"); } catch { /* private mode */ }
  if (!on) stopSaying();
  notifyVoice();
};

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text with the `hot` substrings in coral and the `bold` ones in cream bold (v3-notes); the text itself is unchanged. */
function stressed(text: string, hot: string[] = [], bold: string[] = []): React.ReactNode {
  const all = [...hot, ...bold].filter(Boolean);
  if (!all.length) return text;
  const parts = text.split(new RegExp(`(${all.sort((a, b) => b.length - a.length).map(esc).join("|")})`, "g"));
  return parts.map((p, i) => (i % 2 === 0 ? p : bold.includes(p) ? <b key={i}>{p}</b> : <em key={i}>{p}</em>));
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(t.tagName));

/** Cyph speaks first on every study page: his face, what he says, and 2 or 3 replies. `column` is the PC's right column
 *  (with Hold Space to talk and a box to type in), `line` a one-row strip, `panel` a card inside a page. */
export function CyphSays({ layout, mood, text, replies, speak = false, onAsk, hot, bold }: {
  layout: "column" | "line" | "panel"; mood: string; text: string; replies: Reply[]; speak?: boolean; onAsk?: (text: string) => void;
  /** Parts of `text` to stress: `hot` in coral (what he skipped), `bold` in cream (a word to confirm). */
  hot?: string[]; bold?: string[];
}) {
  const eng = useRef<CyphEngine | null>(null);
  const [typed, setTyped] = useState("");
  const voiceOn = useStudyVoice();

  useEffect(() => { eng.current?.setMood(mood || "rest", 8); }, [mood]);

  // say it once per change of text, if he may speak; the face talks while the audio plays
  useEffect(() => {
    if (!speak || !text || !voiceOn) return;
    const ac = new AbortController();
    void say(plain(text), { signal: ac.signal, onStart: () => eng.current?.speak(true), onEnd: () => eng.current?.speak(false) });
    return () => { ac.abort(); stopSaying(); eng.current?.speak(false); };
  }, [text, speak, voiceOn]);

  // in the column, holding Space is the same as holding the talk key
  useEffect(() => {
    if (layout !== "column") return;
    let down = false;
    const set = (on: boolean) => { if (on !== down) { down = on; void voice.ptt(on); } };
    const kd = (e: KeyboardEvent) => { if (e.code === "Space" && !typing(e.target)) { e.preventDefault(); if (!e.repeat) set(true); } };
    const ku = (e: KeyboardEvent) => { if (e.code === "Space") set(false); };
    const off = () => set(false);
    addEventListener("keydown", kd); addEventListener("keyup", ku); addEventListener("blur", off);
    return () => { removeEventListener("keydown", kd); removeEventListener("keyup", ku); removeEventListener("blur", off); set(false); };
  }, [layout]);

  const face = (
    <div className="s3-face">
      <CyphCanvas live={false} fill={0.98} onEngine={(e) => { eng.current = e; e?.setMood(mood || "rest", 8); }} />
    </div>
  );
  return (
    <aside className={`s3-cyph s3-cyph-${layout}`} aria-label="Cyph">
      {face}
      <div className="s3-cyph-body">
        {layout === "column" && <p className="s3-who"><b>CYPH</b> your study buddy</p>}
        <p className="s3-say" aria-live="polite">{stressed(text, hot, bold)}</p>
        {replies.length > 0 && (
          <div className="s3-replies">
            {replies.slice(0, 3).map((r, i) => <button key={r.label} className={i === 0 ? "s3-main" : ""} onClick={r.onPick}>{r.label}</button>)}
          </div>
        )}
      </div>
      {layout === "column" && (
        <form className="s3-talk" onSubmit={(e) => { e.preventDefault(); const t = typed.trim(); if (t && onAsk) { onAsk(t); setTyped(""); } }}>
          {onAsk
            ? <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type, or hold Space to talk" aria-label="Type to Cyph" />
            : <span>Hold Space to talk</span>}
          {/* the first submit button is what Enter presses: without this one it would be the mic (disabled when voice is off) */}
          <button type="submit" className="s3-vh" tabIndex={-1}>Send</button>
          <TalkButton short />
        </form>
      )}
    </aside>
  );
}
