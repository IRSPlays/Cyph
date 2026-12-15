/* Chat with Cyph. Type, send photos (camera or gallery, up to four), or Talk: tap the mic, speak, tap send; your words go
   to the server's hearing, arrive as a normal message, and his answer is spoken back (Voice.kt). Voice mode keeps the
   conversation going hands-free: when he finishes, he listens again. A realtime call is one tap away and shows as a bar
   here while it runs. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { moodColor, moodGlyph, type CyphEngine } from "../face/engine";
import { hasMaths } from "../lib/rich";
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
type Intent = { talk?: boolean; photo?: boolean; draft?: string; pics?: Pic[] };
let intent: Intent | null = null;
export function openChat(i?: Intent) {
  intent = i ?? null;
  push({ k: "chat" });
}

const PREF = "cyph.phone.chat";
const loadPrefs = (): { voice: boolean; aloud: boolean } => { try { return { voice: false, aloud: false, ...JSON.parse(localStorage.getItem(PREF) ?? "{}") }; } catch { return { voice: false, aloud: false }; } };
const clockOf = (t?: number) => (t ? new Date(t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Singapore" }) : "");
const SEEN = "cyph.phone.chat.seen";
const loadSeen = () => { const v = Number(localStorage.getItem(SEEN)); return Number.isFinite(v) && v > 0 ? v : null; };
const moodName = (m: string) => (m === "rest" ? "Chilling" : m.charAt(0).toUpperCase() + m.slice(1));

/** What his face does while you type: the first match wins, so the serious ones come first and never get a joke. */
const REACT: [RegExp, string, string][] = [
  [/\b(die|dying|kill|suicid|hate myself|hurt myself|self.?harm|cutting|can'?t do this)/i, "sad", "I'm here. Take your time."],
  [/\b(sad|cry|crying|tired|hurt|alone|lonely|scared|anxious|stressed)/i, "sad", "I'm here."],
  [/\b(cute|pretty|blush)/i, "shy", "aww ♥"],
  [/(love|<3|♥|ily)/i, "love", "aww"],
  [/(:3|>w<|uwu|owo|meow)/i, "happy", "meow :3"],
  [/(haha|lol|lmao|hehe|lmfao)/i, "laugh", "heh"],
  [/\b(sorry|my bad)/i, "shy", "it's okay"],
  [/\b(test|exam|chem|study|homework|math)/i, "nervous", "uh oh, school"],
  [/\b(hug|cuddle|pet)/i, "purr", "prrr"],
  [/\b(dance|song|music)/i, "dance", "♪ ♪"],
  [/\b(food|eat|hungry|dinner|lunch)/i, "excited", "food??"],
  [/!{2,}/, "excited", "!!"],
  [/\?\s*$/, "think", "hmm…"],
];
const reactTo = (v: string): [string, string] => { for (const [re, m, line] of REACT) if (re.test(v)) return [m, line]; return ["curious", "reading…"]; };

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
  const [pics, setPics] = useState<Pic[]>(() => intent?.pics ?? []);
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
  const cmpw = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);          // the empty space after the last message (see layout below)
  const face = useRef<CyphEngine | null>(null);
  const [focus, setFocus] = useState(false);
  const [mood, setMood] = useState("rest");
  const [reaction, setReaction] = useState("");
  const lastReact = useRef("");
  const [geo, setGeo] = useState({ h: 0, c: 0 });   // the screen's height and the composer's, to seat him on the box
  const [more, setMore] = useState(false);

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

  /* ---------- scrolling. The list never chases the bottom while he writes (that was the up-and-down: a smooth scroll
     started on every streamed piece, each one cutting off the last). Instead:
     - opening lands on the first message you have not seen, or the bottom when there is none;
     - sending scrolls ONCE, putting your message at the top, and the space below it is already there (the tail), so his
       answer grows into it and nothing moves;
     - a reload or a message from another device only keeps you at the bottom if you were already there, instantly;
     - when there is more below than you can see, a pill says so. */
  const atBottom = useRef(true);
  const placed = useRef(false);
  const pinned = useRef(false);                       // after you send: keep room under your last message
  const justSent = useRef(false);
  const seenAtOpen = useRef(loadSeen());
  const [newFrom, setNewFrom] = useState<{ t: number; n: number } | null>(null);
  const contentEnd = () => tail.current?.offsetTop ?? list.current?.scrollHeight ?? 0;
  const measure = useCallback(() => {
    const l = list.current;
    if (!l) return;
    const end = contentEnd();
    atBottom.current = l.scrollTop + l.clientHeight >= end - 60;
    setMore(end - (l.scrollTop + l.clientHeight) > 80);
    if (atBottom.current) {                           // you have seen everything: remember it for next time
      const t = Math.max(0, ...chatRef.current.map((m) => m.t ?? 0));
      if (t) try { localStorage.setItem(SEEN, String(t)); } catch { /* private mode */ }
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const chatRef = useRef(hist);
  chatRef.current = hist;
  const fitTail = () => {
    const l = list.current, tl = tail.current;
    if (!l || !tl) return;
    const last = l.querySelector<HTMLElement>("[data-last-user]");
    if (!pinned.current || !last) { tl.style.height = "0px"; return; }
    const room = l.clientHeight - 24 - (tl.offsetTop - last.offsetTop);
    tl.style.height = Math.max(0, room) + "px";
  };
  useLayoutEffect(() => {
    const l = list.current;
    if (!l || q !== null) return;
    if (!placed.current) {
      if (!hist.length) return;
      placed.current = true;
      const seen = seenAtOpen.current;
      const fresh = seen ? hist.filter((m) => (m.role === "user" || m.role === "cyph") && (m.t ?? 0) > seen) : [];
      if (fresh.length && fresh.length < hist.length) {
        setNewFrom({ t: fresh[0].t!, n: fresh.length });
        requestAnimationFrame(() => { const d = l.querySelector<HTMLElement>(".newdiv"); l.scrollTop = d ? d.offsetTop - 8 : l.scrollHeight; measure(); });
        return;
      }
      l.scrollTop = l.scrollHeight;
      measure();
      return;
    }
    fitTail();
    if (justSent.current) {
      const last = l.querySelector<HTMLElement>("[data-last-user]");
      if (last) { justSent.current = false; l.scrollTo({ top: last.offsetTop - 12, behavior: "smooth" }); }
    } else if (!pinned.current && atBottom.current) {
      l.scrollTop = contentEnd() - l.clientHeight + 10;
    }
    measure();
  }, [hist, q]); // eslint-disable-line react-hooks/exhaustive-deps
  // the keyboard, the stage folding away, a growing message box: the list changes size. Stay at the bottom if you were.
  useEffect(() => {
    const l = list.current, pg = l?.parentElement, c = cmpw.current;
    if (!l || !pg || !c) return;
    const ro = new ResizeObserver(() => {
      setGeo({ h: pg.clientHeight, c: c.offsetHeight });
      fitTail();
      if (atBottom.current && !pinned.current) l.scrollTop = contentEnd() - l.clientHeight + 10;
      measure();
    });
    ro.observe(l); ro.observe(pg); ro.observe(c);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toEnd = () => { const l = list.current; if (l) l.scrollTo({ top: contentEnd() - l.clientHeight + 10, behavior: "smooth" }); };

  /* ---------- his face reacts to what you type */
  const onEngine = useCallback((e: CyphEngine | null) => {
    face.current = e;
    if (!e) return;
    setMood(e.mood());
    e.onMood = (m) => setMood(m);
  }, []);
  const react = (v: string) => {
    const f = face.current;
    if (!v.trim()) { lastReact.current = ""; setReaction(""); f?.lookAt(null); return; }
    const [m, line] = reactTo(v);
    f?.lookAt(0.6, 1);                                // down at the box, where you are typing
    if (m !== lastReact.current) { lastReact.current = m; f?.setMood(m, 30); setReaction(line); }
  };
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
    if (box.current) box.current.style.height = "";
    lastReact.current = ""; setReaction(""); face.current?.lookAt(null);
    pinned.current = true; justSent.current = true;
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
  const lastUserId = !needle && lastU >= 0 ? hist[lastU].id : -1;
  let divDone = false;
  const rows = shown.map((m) => {
    const day = m.t ? dateOf(m.t) : "";
    const dsep = day && day !== lastDay ? (lastDay = day, <div className="day" key={"d" + m.id}>{day === clock.date ? "Today" : dayLabel(day)}</div>) : null;
    const nsep = !needle && newFrom && !divDone && (m.t ?? 0) >= newFrom.t ? (divDone = true, <div className="newdiv" key={"n" + m.id}><span>{newFrom.n} new since you left</span></div>) : null;
    const sep = [dsep, nsep];
    if (m.role === "user") {
      const n = m.pics?.length ?? 0;
      return [sep, (
        <div key={m.id} className={"m u" + (needle ? " hit" : "")} data-last-user={m.id === lastUserId ? "" : undefined}>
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
          <div className="b">{hasMaths(body) ? <Rich text={body} inline /> : body}{m.streaming && <span className="caret" />}</div>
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
  const busyVoice = talk.phase === "rec" || talk.phase === "hearing";
  // he hops down onto the message box while you type, and back up to the stage to think and answer
  const low = q === null && (focus || !!text.trim()) && !thinking && !streaming && !busyVoice && talk.phase !== "speaking";
  const color = moodColor(mood);
  const line = reaction || (busyVoice ? "I'm listening" : thinking ? "hmm, let me think" : focus ? "go on, I'm reading" : "tap me, or say something");
  const quiet = !reaction && !busyVoice && !thinking;
  const seat = geo.h - geo.c;                         // the top edge of the message box
  const facePos = low ? { top: seat - 116 } : undefined;   // on the stage, the stylesheet places him
  return (
    <>
      <header className={"chathd" + (low ? " low" : "") + (q !== null ? " srch-on" : "")}>
        <div className="bar">
        <button className="ib" aria-label="Back" onClick={back}><I k="back" /></button>
        {q === null ? <>
          <div className="nm"><b>CYPH</b><span className={"st " + status[0]}>{status[1]}</span></div>
          {low && <span className="mchip" style={{ borderColor: color + "66" }}><i style={{ background: color }} />{moodName(mood)}<span>{moodGlyph(mood)}</span></span>}
          {talk.supported && <button className={"vpill" + (prefs.voice ? " on" : "")} aria-pressed={prefs.voice} onClick={() => { setPrefs({ voice: !prefs.voice }); say(prefs.voice ? "Voice mode off." : "Voice mode on: after he answers, he listens again."); }}><I k="wave" s={16} />Voice</button>}
          {canCall && <button className="ib" aria-label={inCall ? "Back to the call" : "Call Cyph"} onClick={inCall ? openCallScreen : startCall}><I k="call" /></button>}
          <button className="ib" aria-label="Chat options" onClick={() => setMenu(true)}><I k="dots" /></button>
        </> : <>
          <div className="srch" style={{ flex: 1, margin: "0 4px" }}><I k="search" s={18} /><input autoFocus value={q} placeholder="Search this chat" onChange={(e) => setQ(e.target.value)} aria-label="Search this chat" /></div>
          <button className="ib" aria-label="Close search" onClick={() => setQ(null)}><I k="x" /></button>
        </>}
        </div>
        {q === null && (
          <div className="stg" aria-hidden={low}>
            <div className="side">
              <span className="mpill" style={{ borderColor: color + "66" }}><i style={{ background: color }} />{moodName(mood)}<span>{moodGlyph(mood)}</span></span>
              {!streaming && talk.phase !== "speaking" && <p className={"sayb" + (quiet ? " quiet" : "")} key={line}>{line}</p>}
            </div>
          </div>
        )}
      </header>

      {/* One Cyph for the whole screen: on the stage, or sitting on the message box while you type. */}
      <div className={"actor" + (low ? " down" : "")} hidden={q !== null} style={facePos} role="img" aria-label={`Cyph, ${moodName(mood).toLowerCase()}. Tap to boop him.`}>
        <span className="glow" style={{ background: color }} />
        <CyphCanvas scale={4} onEngine={onEngine} />
      </div>
      {low && <>
        <span className="paw" style={{ left: 28, top: seat - 6 }} />
        <span className="paw" style={{ left: 84, top: seat - 6 }} />
        <p className={"bub" + (quiet ? " quiet" : "")} style={{ top: seat - 96 }} key={line}>{line}</p>
      </>}

      {inCall && callView === "min" && <button className="callbar" onClick={openCallScreen}><I k="call" s={16} />On a call with Cyph · <CallTime /> · tap to return</button>}

      <div className={"msgs" + (low ? " low" : "")} ref={list} onScroll={measure}>
        {rows}
        {!needle && lastCall && (
          <div className="sysm" style={{ padding: 0, border: 0 }}>
            <button className="pbtn sm" onClick={() => setCallOpen(!callOpen)}><I k="call" s={15} />Realtime call · {mmss(lastCall.secs)}{lastCall.lines.length ? " · captions" : ""}</button>
            {callOpen && <div className="card" style={{ marginTop: 8, textAlign: "left", fontSize: 12 }}>{lastCall.lines.length ? lastCall.lines.map((l, i) => <p key={i} style={{ marginBottom: 6 }}><b style={{ color: "var(--ne)", fontWeight: 500 }}>Cyph </b>{l}</p>) : <p className="small">He said nothing this call.</p>}<p className="small">Kept on this phone until the app closes. Nothing is saved.</p></div>}
          </div>
        )}
        {!needle && !chat.messages.length && !thinking && <div className="empty"><span className="pserif">Say hi</span>He remembers what you tell him.</div>}
        {needle && !shown.length && <div className="empty">Nothing matches "{q}".</div>}
        {needle && shown.length > 0 && <div className="day">{shown.length} match{shown.length > 1 ? "es" : ""}</div>}
        <div ref={tail} className="tail" aria-hidden />
      </div>
      {more && !needle && <button className="morep" style={{ bottom: geo.c + (low ? 132 : 12) }} onClick={toEnd}><I k="min" s={15} />more</button>}

      <div className="cmpw" ref={cmpw}>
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
              onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
              onChange={(e) => { setText(e.target.value); react(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(120, e.target.scrollHeight) + "px"; }}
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
