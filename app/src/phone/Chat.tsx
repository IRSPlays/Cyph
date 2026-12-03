/* Chat with Cyph. Type, send photos (camera or gallery, up to four), or Talk: tap the mic, speak, tap send; your words go
   to the server's hearing, arrive as a normal message, and his answer is spoken back (Voice.kt). Voice mode keeps the
   conversation going hands-free: when he finishes, he listens again. A realtime call is one tap away and shows as a bar
   here while it runs. */
import { useEffect, useMemo, useRef, useState } from "react";
import { parseMood } from "../lib/chat";
import { say as send, useChatState } from "../lib/chatStore";
import { dateOf, dayLabel, useClock } from "../lib/clock";
import { native } from "../lib/native";
import { usePaced } from "../lib/pace";
import { readAloud, speakNextAnswer, stopVoice, usePhoneTalk } from "../lib/phoneVoice";
import { MAX_PICS, toPic } from "../lib/pics";
import { useElapsed, useLive } from "../lib/realtime";
import type { Pic } from "../lib/types";
import { CyphCanvas } from "../ui/CyphCanvas";
import { canCall, openCallScreen, startCall, useCallView, useLastCall } from "./Call";
import { back, I, push, Rich, say, Sheet, Tog } from "./kit";

/* ---------- what the chat should do when it opens (Today's Talk / Snap it / Plan with him) */
type Intent = { talk?: boolean; photo?: boolean; draft?: string };
let intent: Intent | null = null;
export function openChat(i?: Intent) {
  intent = i ?? null;
  push({ k: "chat" });
}

const PREF = "cyph.phone.chat";
const loadPrefs = (): { voice: boolean; aloud: boolean } => { try { return { voice: false, aloud: false, ...JSON.parse(localStorage.getItem(PREF) ?? "{}") }; } catch { return { voice: false, aloud: false }; } };
const clockOf = (t?: number) => (t ? new Date(t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Singapore" }) : "");
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function Chat() {
  const chat = useChatState();
  const clock = useClock();
  const talk = usePhoneTalk();
  const live = useLive();
  const callView = useCallView();
  const lastCall = useLastCall();
  const [prefs, setPrefsRaw] = useState(loadPrefs);
  const setPrefs = (p: Partial<typeof prefs>) => { const n = { ...prefs, ...p }; setPrefsRaw(n); try { localStorage.setItem(PREF, JSON.stringify(n)); } catch { /* private mode */ } };
  const [text, setText] = useState(() => intent?.draft ?? "");
  const [pics, setPics] = useState<Pic[]>([]);
  const [picker, setPicker] = useState(false);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const [callOpen, setCallOpen] = useState(false);
  const [reading, setReading] = useState<number | null>(null);
  const [recSecs, setRecSecs] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const hist = usePaced(chat.messages);
  const lastC = hist.map((m) => m.role).lastIndexOf("cyph");
  const lastU = hist.map((m) => m.role).lastIndexOf("user");
  const streaming = lastC > lastU && !!hist[lastC]?.streaming;
  const thinking = chat.busy && !streaming;

  // Today asked for something on the way in
  useEffect(() => {
    const i = intent;
    intent = null;
    if (i?.talk) void talk.press();
    if (i?.photo) setPicker(true);
    if (i?.draft) setTimeout(() => box.current?.focus(), 350);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (q === null) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" }); }, [hist, thinking, q]);
  useEffect(() => {                                      // recording timer (Android caps nothing, the server takes 25 s pieces)
    if (talk.phase !== "rec") return setRecSecs(0);
    const t0 = Date.now();
    const t = setInterval(() => setRecSecs(Math.floor((Date.now() - t0) / 1000)), 250);
    return () => clearInterval(t);
  }, [talk.phase]);
  // voice mode: when he stops talking, he listens again
  const prevPhase = useRef(talk.phase);
  useEffect(() => {
    const was = prevPhase.current;
    prevPhase.current = talk.phase;
    if (prefs.voice && was === "speaking" && talk.phase === "idle" && chat.connected) void talk.press();
  }, [talk.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  // a message read aloud: clear the marker when the voice goes quiet
  useEffect(() => {
    if (reading === null) return;
    const t = setInterval(() => { if (!native?.speaking()) setReading(null); }, 400);
    return () => clearInterval(t);
  }, [reading]);

  const addPics = async (files: File[]) => {
    let n = pics.length;
    for (const f of files) {
      if (n >= MAX_PICS) { say(`At most ${MAX_PICS} photos at a time.`); break; }
      try { const p = await toPic(f); n++; setPics((l) => (l.length >= MAX_PICS ? l : [...l, p])); } catch (e) { say((e as Error).message); }
    }
  };
  const go = () => {
    if (!text.trim() && !pics.length) return;
    if (prefs.aloud) speakNextAnswer();
    const t = text, p = pics;
    setText(""); setPics([]);
    void send(t, p).then((ok) => { if (!ok) { setText(t); setPics(p); } });
  };
  const listen = async (id: number, body: string) => {
    if (reading === id) { stopVoice(); setReading(null); return; }
    setReading(id);
    if (!(await readAloud(body))) setReading(null);
  };

  const status = talk.phase === "rec" ? ["rec", "listening to you…"] : talk.phase === "hearing" ? ["busy", "hearing you…"] : talk.phase === "speaking" || reading !== null ? ["spk", "talking"] : thinking ? ["busy", "thinking…"] : streaming ? ["busy", "typing…"] : chat.connected ? ["", "online"] : ["off", "offline"];

  const needle = q?.trim().toLowerCase() ?? "";
  const shown = useMemo(() => needle ? hist.filter((m) => (m.role === "cyph" ? parseMood(m.text).body : m.text).toLowerCase().includes(needle)) : hist, [hist, needle]);

  let lastDay = "";
  const rows = shown.map((m) => {
    const day = m.t ? dateOf(m.t) : "";
    const sep = day && day !== lastDay ? (lastDay = day, <div className="day" key={"d" + m.id}>{day === clock.date ? "Today" : dayLabel(day)}</div>) : null;
    if (m.role === "user") {
      const n = m.pics?.length ?? 0;
      return [sep, (
        <div key={m.id} className={"m u" + (needle ? " hit" : "")}>
          <div className={"b" + (n && !m.text ? " only" : "")}>
            {n > 0 && <div className={"imgs n" + Math.min(4, n)}>{m.pics!.map((u, k) => <img key={k} src={u} alt={`photo ${k + 1} you sent`} onClick={() => setView(u)} />)}</div>}
            {m.imgs ? <div className="small">📷 {m.imgs} photo{m.imgs > 1 ? "s" : ""} from {m.src ?? "another device"}</div> : null}
            {m.text}
          </div>
          <span className="t">{clockOf(m.t)}{m.src && m.src !== "app" ? ` · ${m.src === "tg" ? "Telegram" : m.src}` : ""}</span>
        </div>
      )];
    }
    if (m.role === "cyph") {
      const { mood, body } = parseMood(m.text);
      const spk = reading === m.id;
      return [sep, (
        <div key={m.id} className={"m c" + (needle ? " hit" : "")}>
          <div className="b">{body.includes("$") ? <Rich text={body} inline /> : body}{m.streaming && <span className="caret" />}</div>
          {!m.streaming && (
            <div className="ba">
              {talk.supported && body && <button className={spk ? "on" : ""} onClick={() => void listen(m.id, m.text)} aria-label={spk ? "Stop reading" : "Read it aloud"}>{spk ? <><span className="wave"><i /><i /><i /><i /><i /></span>Stop</> : <><I k="speaker" s={14} />Listen</>}</button>}
              {mood && <span className="md">{mood}</span>}
              <span>{clockOf(m.t)}</span>
            </div>
          )}
        </div>
      )];
    }
    return [sep, <div key={m.id} className={"sysm" + (m.ok === false || m.role === "system" ? " bad" : "")}>{m.text}{m.role === "event" ? (m.ok === false ? " · failed" : " · done") : ""}</div>];
  });

  const inCall = live.phase !== "off";
  return (
    <>
      <header className="chathd">
        <button className="ib" aria-label="Back" onClick={back}><I k="back" /></button>
        {q === null ? <>
          <div className="av"><div className="face"><CyphCanvas scale={1} /></div></div>
          <div className="nm"><b>CYPH</b><span className={"st " + status[0]}>{status[1]}</span></div>
          {talk.supported && <button className={"vpill" + (prefs.voice ? " on" : "")} aria-pressed={prefs.voice} onClick={() => { setPrefs({ voice: !prefs.voice }); say(prefs.voice ? "Voice mode off." : "Voice mode on: after he answers, he listens again."); }}><I k="wave" s={16} />Voice</button>}
          {canCall && <button className="ib" aria-label={inCall ? "Back to the call" : "Call Cyph"} onClick={inCall ? openCallScreen : startCall}><I k="call" /></button>}
          <button className="ib" aria-label="Chat options" onClick={() => setMenu(true)}><I k="dots" /></button>
        </> : <>
          <div className="srch" style={{ flex: 1, margin: "0 4px" }}><I k="search" s={18} /><input autoFocus value={q} placeholder="Search this chat" onChange={(e) => setQ(e.target.value)} aria-label="Search this chat" /></div>
          <button className="ib" aria-label="Close search" onClick={() => setQ(null)}><I k="x" /></button>
        </>}
      </header>

      {inCall && callView === "min" && <button className="callbar" onClick={openCallScreen}><I k="call" s={16} />On a call with Cyph · <CallTime /> · tap to return</button>}

      <div className="msgs" ref={list}>
        {rows}
        {!needle && lastCall && (
          <div className="sysm" style={{ padding: 0, border: 0 }}>
            <button className="pbtn sm" onClick={() => setCallOpen(!callOpen)}><I k="call" s={15} />Realtime call · {mmss(lastCall.secs)}{lastCall.lines.length ? " · captions" : ""}</button>
            {callOpen && <div className="card" style={{ marginTop: 8, textAlign: "left", fontSize: 12 }}>{lastCall.lines.length ? lastCall.lines.map((l, i) => <p key={i} style={{ marginBottom: 6 }}><b style={{ color: "var(--ne)", fontWeight: 500 }}>Cyph </b>{l}</p>) : <p className="small">He said nothing this call.</p>}<p className="small">Kept on this phone until the app closes. Nothing is saved.</p></div>}
          </div>
        )}
        {!needle && thinking && <div className="m c"><div className="b typing"><i /><i /><i /></div></div>}
        {!needle && !chat.messages.length && !thinking && <div className="empty"><span className="pserif">Say hi</span>He remembers what you tell him.</div>}
        {needle && !shown.length && <div className="empty">Nothing matches "{q}".</div>}
        {needle && shown.length > 0 && <div className="day">{shown.length} match{shown.length > 1 ? "es" : ""}</div>}
      </div>

      <div className="cmpw">
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void addPics([...(e.target.files ?? [])]); e.target.value = ""; }} />
        <input ref={gal} type="file" accept="image/*" multiple hidden onChange={(e) => { void addPics([...(e.target.files ?? [])]); e.target.value = ""; }} />
        {talk.phase === "rec" || talk.phase === "hearing" ? <>
          <div className="rechint">{talk.phase === "rec" ? "Speak, then tap send. Tap ✕ to throw it away." : "Turning what you said into words…"}</div>
          <div className="recb">
            <button className="ib x" aria-label="Cancel recording" disabled={talk.phase !== "rec"} onClick={talk.cancel}><I k="x" /></button>
            <div className={"meter" + (talk.phase === "hearing" ? " hear" : "")}>
              {talk.phase === "rec" ? <><span className="dot" /><span>{mmss(recSecs)}</span><Level v={talk.level} /></> : <><span className="spin" style={{ width: 16, height: 16 }} /><span>Hearing you…</span></>}
            </div>
            <button className="ib go" aria-label="Send what you said" disabled={talk.phase !== "rec"} onClick={() => void talk.press()}><I k="send" /></button>
          </div>
        </> : <>
          {pics.length > 0 && (
            <div className="strip">
              {pics.map((p, i) => <div key={i} className="th"><img src={p.url} alt={`photo ${i + 1} to send`} onClick={() => setView(p.url)} /><button aria-label={`Remove photo ${i + 1}`} onClick={() => setPics((l) => l.filter((_, j) => j !== i))}><I k="x" s={13} /></button></div>)}
            </div>
          )}
          <div className="cmp">
            <button className="ib" aria-label="Add photos" onClick={() => setPicker(true)}><I k="plus" /></button>
            <textarea ref={box} className="tx" rows={1} value={text} placeholder={chat.connected ? "Message Cyph" : "Cyph is offline…"} enterKeyHint="send"
              onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(120, e.target.scrollHeight) + "px"; }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }} />
            {text.trim() || pics.length ? (
              <button className="ib go" aria-label="Send" disabled={!chat.connected} onClick={go}><I k="send" /></button>
            ) : talk.phase === "speaking" ? (
              <button className="ib spk" aria-label="Stop him talking" onClick={stopVoice}><I k="stop" /></button>
            ) : talk.supported ? (
              <button className="ib mic" aria-label="Talk to Cyph" disabled={!chat.connected} onClick={() => void talk.press()}><I k="mic" /></button>
            ) : (
              <button className="ib go" aria-label="Send" disabled><I k="send" /></button>
            )}
          </div>
        </>}
      </div>

      <Sheet open={picker} onClose={() => setPicker(false)} title="Add photos">
        <div className="pick">
          <button onClick={() => { setPicker(false); cam.current?.click(); }}><I k="camera" />Camera</button>
          <button onClick={() => { setPicker(false); gal.current?.click(); }}><I k="photo" />Gallery</button>
        </div>
        <p className="small">Up to {MAX_PICS} at once ({pics.length} added). He sees them with your message; the server keeps none of them.</p>
      </Sheet>

      <Sheet open={menu} onClose={() => setMenu(false)} title="Chat">
        <div className="card list">
          {talk.supported && <div className="it"><div className="ic"><I k="speaker" s={18} /></div><div><b>Read his answers aloud</b><small>Even when you type</small></div><Tog on={prefs.aloud} label="Read answers aloud" onClick={() => setPrefs({ aloud: !prefs.aloud })} /></div>}
          {talk.supported && <div className="it"><div className="ic" style={{ ["--c" as string]: "var(--bl)" }}><I k="wave" s={18} /></div><div><b>Voice mode</b><small>He listens again after he answers</small></div><Tog on={prefs.voice} label="Voice mode" onClick={() => setPrefs({ voice: !prefs.voice })} /></div>}
          <button className="it" onClick={() => { setMenu(false); setQ(""); }}><div className="ic"><I k="search" s={18} /></div><div><b>Search the chat</b><small>{chat.messages.length} messages here</small></div><span className="chev"><I k="chev" s={18} /></span></button>
          <button className="it" onClick={() => { setMenu(false); push({ k: "memory" }); }}><div className="ic" style={{ ["--c" as string]: "var(--am)" }}><I k="memory" s={18} /></div><div><b>What he remembers</b><small>Edit or remove anything</small></div><span className="chev"><I k="chev" s={18} /></span></button>
        </div>
        <p className="small">The chat is the same one as on your PC and iPad. It lives on your server.</p>
      </Sheet>

      {view && <div className="viewer" onClick={() => setView(null)}><img src={view} alt="photo, full size" /><button className="ib" aria-label="Close photo"><I k="x" /></button></div>}
    </>
  );
}

function CallTime() {
  const live = useLive();
  return <>{useElapsed(live.since, live.phase === "live")}</>;
}

/** The mic level as bars that scroll in from the right. */
function Level({ v }: { v: number }) {
  const [bars, setBars] = useState<number[]>(() => Array(26).fill(0.08));
  useEffect(() => { setBars((b) => [...b.slice(1), Math.max(0.08, Math.min(1, v * 1.6))]); }, [v]);
  return <span className="lv">{bars.map((h, i) => <i key={i} style={{ height: `${Math.round(h * 100)}%` }} />)}</span>;
}
