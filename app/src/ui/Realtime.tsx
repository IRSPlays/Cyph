import { useEffect, useRef, useState } from "react";
import { liveCam, liveMute, liveScreen, liveStart, liveStop, mockUi, phoneRealtimeUi, useElapsed, useLive, useRealtimeUi, useWave } from "../lib/realtime";
import { CyphCanvas } from "./CyphCanvas";
import "../styles/realtime.css";

/** Bars that move with the voice: green when he talks, coral when you do. */
export function Wave({ who, level, bars = 28 }: { who: string; level: number; bars?: number }) {
  return (
    <div className={"rt-wave " + who} aria-hidden>
      {Array.from({ length: bars }, (_, i) => {
        const bell = Math.sin(((i + 0.5) / bars) * Math.PI);
        const jitter = 0.55 + 0.45 * Math.abs(Math.sin(i * 12.9898 + level * 9));
        return <i key={i} style={{ height: `${Math.max(8, Math.round(100 * level * bell * jitter))}%` }} />;
      })}
    </div>
  );
}

const stateWord = (muted: boolean, who: string) => (muted ? "Mic muted" : who === "you" ? "Hearing you" : who === "him" ? "Talking" : "Listening");

const Icon = {
  screen: <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M9 20h6M12 16v4" /></svg>,
  cam: <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 8h3l1.5-2h5L14 8h3a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="10" cy="13" r="3" /><path d="M19 9l3-2v10l-3-2" /></svg>,
  mic: (off: boolean, s = 20) => <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />{off && <path d="M4 4l16 16" />}</svg>,
  stop: (s = 22) => <svg viewBox="0 0 24 24" width={s} height={s} fill="currentColor" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2.5" /></svg>,
};

/** Home's button, beside Talk. Not drawn in a normal build. */
export function LiveButton() {
  const live = useLive();
  const ui = useRealtimeUi();
  if (!ui) return null;
  const on = live.phase !== "off";
  return (
    <button className={"key rt-btn" + (on ? " on" : "")} aria-pressed={on} onClick={() => (on ? liveStop() : liveStart())}
      title={on ? "End Realtime Mode" : "Realtime Mode: talk with him with no button. He can see your screen if you let him."}>
      {on ? "■ END LIVE" : "◉ LIVE"}
    </button>
  );
}

/** The strip on Home (maximized) while Realtime Mode is on or loading. It sits under the chat box, so the chat stays. */
export function LivePanel() {
  const live = useLive();
  const on = live.phase === "live";
  const t = useElapsed(live.since, on);
  const w = useWave(on && !live.muted, live);
  const ui = useRealtimeUi();
  const [seen, setSeen] = useState("");
  const note = live.err || live.ended;
  if (!ui) return null;
  if (live.phase === "off") {
    if (!note || seen === note) return null;
    return (
      <div className="rt rt-note" role="status">
        <div className="rt-row">
          <span className="rt-dot off" />
          <span className="rt-state">{live.err ? `Realtime could not start: ${live.err}` : `Realtime switched off: ${live.ended}`}</span>
          <button className="rt-chipb" onClick={() => setSeen(note)}>OK</button>
        </div>
      </div>
    );
  }
  const who = live.muted ? "quiet" : w.who;
  return (
    <div className={"rt" + (on ? " live" : " loading")} role="region" aria-label="Realtime Mode"
      title="Runs on this PC with LFM3-Omni 2B. Nothing is recorded or saved. Turns itself off after 5 minutes of quiet.">
      <div className="rt-row">
        <span className="rt-dot" />
        <b className="rt-title">{on ? "Live" : "Waking Omni"}</b>
        {on ? (
          <>
            <span className="rt-state">{stateWord(live.muted, w.who)}</span>
            <time>{t}</time>
          </>
        ) : (
          <span className="rt-state">swapping out LFM3-VL</span>
        )}
      </div>
      {!on ? (
        <div className="rt-bar"><i /></div>
      ) : (
        <>
        {live.text && <p className="rt-text">{live.text}</p>}
        <div className="rt-row rt-main">
          <Wave who={who} level={live.muted ? 0.04 : w.level} bars={24} />
          <div className="rt-acts">
            <button className={"rt-chipb" + (live.screen ? " on" : "")} aria-pressed={live.screen} onClick={() => liveScreen(!live.screen)}
              title="He can see your screen about once a second, only while this is on. Nothing is saved.">{Icon.screen}Screen</button>
            <button className={"rt-chipb" + (live.muted ? " warn" : "")} aria-pressed={live.muted} onClick={() => liveMute(!live.muted)}>{Icon.mic(live.muted, 18)}{live.muted ? "Muted" : "Mute"}</button>
            <button className="rt-chipb end" onClick={liveStop}>{Icon.stop(16)}End</button>
          </div>
        </div>
        </>
      )}
    </div>
  );
}

/** The minimized window's line: that it is live, and a way to stop. Starting it is done on Home. */
export function LiveChip() {
  const live = useLive();
  const on = live.phase === "live";
  const t = useElapsed(live.since, on);
  const w = useWave(on && !live.muted, live);
  const ui = useRealtimeUi();
  // the words stay for a while if the feed ever goes blank for a moment, and the box follows the newest of them
  const [kept, setKept] = useState("");
  useEffect(() => {
    if (live.text) return setKept(live.text);
    const t = setTimeout(() => setKept(""), 12_000);
    return () => clearTimeout(t);
  }, [live.text]);
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = line.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [kept]);
  if (!ui || live.phase === "off") return null;
  return (
    <>
      <div className={"rt-chip" + (on ? "" : " loading")} role="status">
        <span className="rt-dot" />
        <b>{on ? "Live" : "Waking Omni…"}</b>
        {on && <Wave who={live.muted ? "quiet" : w.who} level={live.muted ? 0.04 : w.level} bars={12} />}
        {on && <time>{t}</time>}
        {on && live.screen && <span className="rt-seen" title="he can see your screen">{Icon.screen}</span>}
        <button className="rt-x" onClick={liveStop} aria-label="end Realtime Mode">{Icon.stop(14)}</button>
      </div>
      {on && <p ref={line} className={"rt-line" + (kept ? "" : " empty")} aria-live="polite">{kept}</p>}
    </>
  );
}

/** The phone's button in the type bar: a round "sound bars" icon beside Talk. */
export function LivePhoneButton() {
  const live = useLive();
  if (!phoneRealtimeUi) return null;
  return (
    <button className={"live-b" + (live.phase !== "off" ? " on" : "")} aria-label="start Realtime Mode" onClick={liveStart}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
        <path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />
      </svg>
    </button>
  );
}

/** The phone: a full-screen sheet over the chat. Camera only (the phone shares no screen). */
export function LiveSheet() {
  const live = useLive();
  const on = live.phase === "live";
  const t = useElapsed(live.since, on);
  const w = useWave(on && !live.muted, live);
  if (!phoneRealtimeUi || live.phase === "off") return null;
  const who = on && !live.muted ? w.who : "quiet";
  const said = live.text.trim();
  const caption = !on ? "Waking Omni on your PC" : who === "him" && said ? said : stateWord(live.muted, w.who);
  return (
    <div className="rt-sheet" role="dialog" aria-label="Realtime Mode">
      <header className="rt-sh">
        <span className="rt-dot" />
        <b>{on ? "Live" : "Connecting"}</b>
        {on && <time>{t}</time>}
      </header>
      <div className="rt-stage">
        {live.cam && (
          <div className="rt-pip" title="your camera, as he sees it">
            {Icon.cam}
            <small>Camera</small>
          </div>
        )}
        <div className={"rt-orb " + who} style={{ ["--lvl" as string]: on && !live.muted ? w.level : 0 }}>
          <CyphCanvas fill={0.9} max={40} />
        </div>
        <p className={"rt-cap " + who + (said && who === "him" ? " said" : "")}>{caption}</p>
        {!on && <div className="rt-bar"><i /></div>}
      </div>
      {on && (
        <div className="rt-sctl">
          {mockUi ? (
            <div className="rt-k">
              <button className={"rt-r" + (live.cam ? " on" : "")} aria-pressed={live.cam} aria-label="camera" onClick={liveCam}>{Icon.cam}</button>
              <span>Camera</span>
            </div>
          ) : null}
          <div className="rt-k">
            <button className="rt-r stop" aria-label="end Realtime Mode" onClick={liveStop}>{Icon.stop(26)}</button>
            <span>End</span>
          </div>
          <div className="rt-k">
            <button className={"rt-r" + (live.muted ? " warn" : "")} aria-pressed={live.muted} aria-label="mute the microphone" onClick={() => liveMute(!live.muted)}>{Icon.mic(live.muted, 22)}</button>
            <span>{live.muted ? "Unmute" : "Mute"}</span>
          </div>
        </div>
      )}
      <p className="rt-fine">Nothing is recorded</p>
    </div>
  );
}
