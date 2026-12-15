import { Rich } from "./Rich";
import { useEffect, useRef, useState } from "react";
import { hasMaths } from "../lib/rich";
import { useArm } from "../lib/armStore";
import { parseMood } from "../lib/chat";
import { useBrain } from "../lib/brain";
import { usePhoneTalk } from "../lib/phoneVoice";
import { LivePhoneButton, LiveSheet } from "./Realtime";
import { usePaced } from "../lib/pace";
import { say, useChatState } from "../lib/chatStore";
import { dateOf, dayLabel, useClock } from "../lib/clock";
import { ipc } from "../lib/ipc";
import { MAX_PICS, toPic } from "../lib/pics";
import { isMuted, setPrefs, usePrefs } from "../lib/prefs";
import { useSync } from "../lib/sync";
import { toast, useToast } from "../lib/toast";
import type { Pic } from "../lib/types";
import { CyphCanvas } from "./CyphCanvas";
import { MobileMemory } from "./MobileMemory";
import { MobilePlan } from "./MobilePlan";
import { CardList, ImportBox, NewNote, NoteEditor, NoteList, PaperBox, PracticeBox, SearchBox, SourceList, SourceView, TutorBox } from "./StudyParts";
import { Notebooks } from "./StudyInk";
import { Boards } from "./StudyBoard";
import { studyToday } from "../lib/resources";
import { useResource } from "../lib/store";
import type { StudySource } from "../lib/types";
import "katex/dist/katex.min.css";
import "../styles/study.css";
import "../styles/studynow.css";
import { PhoneStudy } from "./StudyPhone";
import "../styles/studyphone.css";
import { hasNative, native, notifyNow, pushAlarms, pushSnapshot } from "../lib/native";
import { planRange } from "../lib/resources";
import "../styles/mobile.css";

type Tab = "chat" | "plan" | "study" | "memory" | "more";
const TABS: [Tab, string, string][] = [
  ["chat", "◉", "CYPH"],
  ["plan", "▤", "PLAN"],
  ["study", "✎", "STUDY"],
  ["memory", "✦", "MEMORY"],
  ["more", "⚙", "MORE"],
];

/** Feeds the widgets and the reminders. Renders nothing. */
function NativeFeed() {
  const clock = useClock();
  const plan = useResource(planRange(clock.date, 3));
  const sync = useSync();
  const chat = useChatState();
  const arm = useArm();
  const lastCyph = chat.messages.findLast((m) => m.role === "cyph");
  const mood = (lastCyph && parseMood(lastCyph.text).mood) || "rest";
  const brain = arm.state.brain;
  const prevBrain = useRef<string | undefined>(undefined);
  const events = plan.data;

  useEffect(() => {
    if (!events) return;
    pushAlarms(events);
  }, [events]);
  useEffect(() => {
    if (!events) return;
    const t = setTimeout(() => pushSnapshot({ events, connected: sync.connected, mood, arm: brain ? { state: brain.state, goal: brain.goal, step: brain.last } : undefined }), 400);
    return () => clearTimeout(t);
  }, [events, sync.connected, mood, brain?.state, brain?.goal, brain?.last, clock.minutes]);
  // an arm job that ends while the app is open: say how it went
  useEffect(() => {
    const was = prevBrain.current;
    prevBrain.current = brain?.state;
    if (was === "running" && (brain?.state === "done" || brain?.state === "failed")) {
      notifyNow("arm", brain.state === "done" ? "Done" : "Could not finish", brain.msg || brain.goal || "", brain.state === "done" ? "proud" : "nervous", "arm:result");
    }
  }, [brain?.state]);
  // the link to home is gone for a minute and a half: tell him (once per drop)
  useEffect(() => {
    if (sync.connected) return;
    const t = setTimeout(() => notifyNow("alert", "Lost the home link", "Cyph cannot reach the server. Reminders already set still ring.", "nervous", "alert:link"), 90_000);
    return () => clearTimeout(t);
  }, [sync.connected]);
  return null;
}

/** The phone layout: one screen at a time with a tab bar, the same Corner look as the desktop. */
export function Mobile({ onUnpaired }: { onUnpaired: () => void }) {
  const [tab, setTab] = useState<Tab>(() => {
    const k = location.hash.replace(/^#\/?/, "").split(/[?/]/)[0];
    return (["chat", "plan", "study", "memory", "more"] as string[]).includes(k) ? (k as Tab) : "chat";
  });
  const sync = useSync();
  const brain = useBrain();
  const t = useToast();
  const go =(k: Tab) => {
    setTab(k);
    location.hash = "/" + k;
  };
  return (
    <div className="mob">
      <div className="mhd">
        <b>CYPH<em>/</em>{tab === "chat" ? "CHAT" : tab.toUpperCase()}</b>
        <span>
          <i className={"ledi" + (brain.tone ? " " + brain.tone : "")} title={brain.title} />{brain.label.toLowerCase()}
          <em className="mdot">·</em>
          <i className={"ledi" + (sync.connected ? "" : " x")} />{sync.connected ? "synced" : "offline"}
        </span>
      </div>
      {hasNative && <NativeFeed />}
      <div className="mbody">
        {tab === "chat" && <Chat />}
        {tab === "plan" && <MobilePlan />}
        {tab === "study" && <Study />}
        {tab === "memory" && <MobileMemory />}
        {tab === "more" && <More onUnpaired={onUnpaired} />}
      </div>
      <div className="mtabs">
        {TABS.map(([k, ic, name]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => go(k)}><i>{ic}</i>{name}</button>
        ))}
      </div>
      <div className={"mtoast" + (t ? " on" : "")}>{t}</div>
    </div>
  );
}

/** The Talk button's icon: a microphone, a stop square while recording, three dots while he hears you, a speaker while he talks. */
function TalkIcon({ phase }: { phase: string }) {
  const p = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (phase === "rec") return <svg {...p} fill="currentColor" stroke="none"><rect x="6" y="6" width="12" height="12" rx="2.5" /></svg>;
  if (phase === "hearing") return <svg {...p} fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>;
  if (phase === "speaking") return <svg {...p}><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" /><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /></svg>;
  return <svg {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>;
}

function Chat() {
  const chat = useChatState();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const typing = focused || text.length > 0;      // while typing, the picture / Talk / Live buttons step aside
  const [pics, setPics] = useState<Pic[]>([]);
  const fileIn = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const clock = useClock();
  const talk = usePhoneTalk();

  const hist = usePaced(chat.messages); // in talk mode his words show as he says them
  const lastC = hist.map((m) => m.role).lastIndexOf("cyph");
  const lastU = hist.map((m) => m.role).lastIndexOf("user");
  const latest = lastC > lastU ? hist[lastC] : undefined; // his answer to the newest thing you said
  const streaming = !!latest?.streaming;
  const thinking = chat.busy && !streaming;

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [hist, thinking]);

  const addPics = async (files: File[]) => {
    for (const f of files) {
      if (pics.length >= MAX_PICS) return void toast(`At most ${MAX_PICS} pictures at a time.`);
      try {
        const p = await toPic(f);
        setPics((l) => (l.length >= MAX_PICS ? l : [...l, p]));
      } catch (e) {
        toast((e as Error).message);
      }
    }
  };
  const send = () => {
    if (!text.trim() && !pics.length) return;
    void say(text, pics).then((ok) => {
      if (ok) {
        setText("");
        setPics([]);
      }
    });
  };

  let lastDay = "";
  const rows = hist.map((m) => {
    const day = m.t ? dateOf(m.t) : "";
    let sep = null;
    if (day && day !== lastDay) {
      lastDay = day;
      sep = <div className="m t">· {day === clock.date ? "today" : dayLabel(day).toLowerCase()} ·</div>;
    }
    let row;
    if (m.role === "user") {
      row = (
        <div className="m u">
          {m.pics?.map((u, k) => <img key={k} className="up" src={u} alt="picture you sent" />)}
          {m.imgs ? <div>📷 {m.imgs} picture{m.imgs > 1 ? "s" : ""}</div> : null}
          {m.text}
        </div>
      );
    } else if (m.role === "cyph") {
      row = <div className={"m" + (m === latest ? " now" : "")}>{(() => { const b = parseMood(m.text).body; return hasMaths(b) ? <Rich text={b} inline /> : b; })()}{m.streaming && <span className="caret" />}</div>;
    } else {
      row = <div className={"m t" + (m.ok === false || m.role === "system" ? " bad" : "")}>⚙ {m.text}{m.role === "event" ? (m.ok === false ? " failed" : " ok") : ""}</div>;
    }
    return <div key={m.id} className="mrow">{sep}{row}</div>;
  });

  return (
    <div className="mchat">
      <LiveSheet />
      <div className="msgs" ref={list}>
        {rows}
        {thinking && <div className="m now"><span className="dots"><i /><i /><i /></span></div>}
        {chat.messages.length === 0 && !thinking && <div className="m t">· say hi ·</div>}
      </div>
      <div className="cy">
        <div className="cyface"><CyphCanvas scale={3} /></div>
      </div>
      {pics.length > 0 && (
        <div className="mpics">
          {pics.map((p, i) => (
            <div key={i} className="mpic"><img src={p.url} alt={`attached picture ${i + 1}`} /><button aria-label="remove picture" onClick={() => setPics((l) => l.filter((_, j) => j !== i))}>✕</button></div>
          ))}
        </div>
      )}
      <div className={"min" + (typing ? " typing" : "")}>
        <input ref={fileIn} type="file" accept="image/*" multiple hidden onChange={(e) => { void addPics([...(e.target.files ?? [])]); e.target.value = ""; }} />
        <button className="pic" aria-label="attach a picture" onClick={() => fileIn.current?.click()}>＋</button>
        {talk.supported && (
          <button className={"talk" + (talk.phase === "rec" ? " rec" : talk.phase === "speaking" ? " say" : "")} style={{ ["--lvl" as string]: talk.level }}
            aria-label={talk.phase === "rec" ? "send what you said" : talk.phase === "speaking" ? "stop him and talk" : "talk to Cyph"}
            disabled={!chat.connected || talk.phase === "hearing"}
            onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); void talk.press(); }}
            onPointerUp={talk.release}>
            <TalkIcon phase={talk.phase} />
          </button>
        )}
        <LivePhoneButton />
        <input value={text} placeholder={talk.phase === "rec" ? "Listening… tap ■ to send" : talk.phase === "hearing" ? "Hearing you…" : chat.connected ? "Say something to Cyph…" : "Cyph is offline…"} autoComplete="off" enterKeyHint="send"
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        <button className="go" aria-label="send" disabled={!text.trim() && !pics.length} onClick={send}>➤</button>
      </div>
    </div>
  );
}

/** The Study page is not built on the desktop either; this says so instead of faking a quiz. */
type StudyTab = "tutor" | "notes" | "practice" | "add" | "cards" | "pen" | "boards";
const STABS: [StudyTab, string][] = [["tutor", "TUTOR"], ["notes", "NOTES"], ["practice", "PRACTICE"], ["add", "ADD"], ["cards", "CARDS"], ["pen", "PEN"], ["boards", "BOARDS"]];

function MNotes({ subj, subjects }: { subj?: string; subjects: { id: string; name: string }[] }) {
  const [id, setId] = useState<string | undefined>(undefined);
  const [q, setQ] = useState("");
  if (id) return <div className="mcard"><button className="mbtn" onClick={() => setId(undefined)}>‹ ALL NOTES</button><NoteEditor key={id} id={id} onGone={() => setId(undefined)} /></div>;
  return (
    <div className="mcard">
      <SearchBox subject={subj} onOpen={setId} />
      <input className="f" placeholder="Filter by title" value={q} onChange={(e) => setQ(e.target.value)} aria-label="filter notes" style={{ margin: "8px 0" }} />
      <NoteList subject={subj} q={q} onOpen={setId} />
      <div style={{ marginTop: 8 }}><NewNote subject={subj} subjects={subjects} onMade={setId} /></div>
    </div>
  );
}

function Study() {
  const today = useResource(studyToday());
  const [tab, setTab] = useState<StudyTab>("notes");
  const [subj, setSubj] = useState<string | undefined>(undefined);
  const [source, setSource] = useState<StudySource | undefined>(undefined);
  const subjects = today.data?.subjects ?? [];
  const cur = subjects.find((s) => s.id === subj);
  const st = today.data?.stats;
  const [cardsTab, setCardsTab] = useState<"draft" | "all">("draft");
  const [tools, setTools] = useState(false);
  if (!tools) return <div className="pg-study mstudy mbody"><PhoneStudy subjects={subjects} tools={() => setTools(true)} /></div>;
  return (
    <div className="mpage pg-study mstudy">
      <button className="mbtn" style={{ flex: "none" }} onClick={() => setTools(false)}>‹ STUDY</button>
      <div className="tabs" style={{ overflowX: "auto", flex: "none" }}>
        {STABS.map(([k, n]) => <button key={k} className={tab === k ? "on" : ""} onClick={(e) => { setTab(k); e.currentTarget.scrollIntoView?.({ inline: "center", block: "nearest", behavior: "smooth" }); }}>{n}</button>)}
      </div>
      {tab !== "add" && (
        <select className="f" value={subj ?? ""} onChange={(e) => setSubj(e.target.value || undefined)} aria-label="subject">
          <option value="">All subjects</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      {tab === "tutor" && <div style={{ height: "60vh", display: "flex" }}><TutorBox subject={subj} subjectName={cur?.name} /></div>}
      {tab === "notes" && <MNotes subj={subj} subjects={subjects} />}
      {tab === "practice" && (
        <div className="mcard">
          {subj ? <><PracticeBox subject={subj} subjectName={cur?.name} /><div className="sub2">PAST PAPER</div><PaperBox subject={subj} /></> : (
            <><div className="empty">Which subject?</div><div className="pick">{subjects.map((s) => <button key={s.id} className="mbtn" style={{ flex: "none" }} onClick={() => setSubj(s.id)}>{s.name.toUpperCase()}</button>)}</div></>
          )}
        </div>
      )}
      {tab === "add" && (
        <div className="mcard">
          <ImportBox subject={subj} subjects={subjects} onOpen={(s) => setSource(s)} />
          {source && <div style={{ marginTop: 10 }}><SourceView key={source.id} source={source} onGone={() => setSource(undefined)} /></div>}
          <div className="sub2">IMPORTS</div>
          <SourceList subject={subj} cur={source?.id} onOpen={setSource} />
        </div>
      )}
      {tab === "cards" && (
        <div className="mcard">
          <div className="tabs" style={{ marginBottom: 10 }}>
            <button className={cardsTab === "draft" ? "on" : ""} onClick={() => setCardsTab("draft")}>DRAFTS{st?.drafts ? ` ${st.drafts}` : ""}</button>
            <button className={cardsTab === "all" ? "on" : ""} onClick={() => setCardsTab("all")}>ALL</button>
          </div>
          <CardList subject={subj} state={cardsTab} />
        </div>
      )}
      {tab === "pen" && <div className="mcard"><Notebooks subject={subj} /></div>}
      {tab === "boards" && <div className="mcard"><Boards subject={subj} /></div>}
    </div>
  );
}

function More({ onUnpaired }: { onUnpaired: () => void }) {
  const sync = useSync();
  const arm = useArm();
  const prefs = usePrefs();
  const muted = isMuted(prefs);
  const [confirm, setConfirm] = useState(false);
  const unpair = async () => {
    try {
      await ipc.unpair();
      onUnpaired();
    } catch (e) {
      toast(String((e as { detail?: string }).detail ?? e));
    }
  };
  return (
    <div className="mpage">
      <div className="mcard">
        <div className="lbl">STATUS</div>
        <div className="mrow2"><span><i className={"ledi" + (sync.connected ? "" : " x")} />SERVER</span><b>{sync.connected ? "SYNCED" : "OFFLINE"}</b></div>
        <div className="mrow2"><span><i className={"ledi" + (arm.present ? "" : " x")} />ARM</span><b>{arm.present ? (arm.state.estop ? "E-STOP" : "LIVE") : "NOT CONNECTED"}</b></div>
      </div>
      {hasNative && <Alerts />}
      <div className="mcard">
        <div className="lbl">QUIET</div>
        <div className="mbtns">
          <button className={"mbtn" + (muted ? " on" : "")} onClick={() => setPrefs({ mutedUntil: muted ? 0 : Date.now() + 3600_000 })}>{muted ? "UNMUTE" : "MUTE 1 H"}</button>
        </div>
        <p>While muted he keeps his bubbles back. He still answers what you type.</p>
      </div>
      <div className="mcard">
        <div className="lbl">THIS PHONE</div>
        <p>Unpairing forgets this phone. To use it again you need a new pairing link.</p>
        {confirm ? (
          <div className="mbtns"><button className="mbtn red" onClick={() => void unpair()}>YES, UNPAIR</button><button className="mbtn" onClick={() => setConfirm(false)}>CANCEL</button></div>
        ) : (
          <div className="mbtns"><button className="mbtn red" onClick={() => setConfirm(true)}>UNPAIR</button></div>
        )}
      </div>
    </div>
  );
}

function Alerts() {
  const [state, setState] = useState(() => native?.notifyState() ?? "denied");
  const [listen, setListen] = useState(() => native?.listenState() ?? false);
  useEffect(() => {
    const t = setInterval(() => setState(native?.notifyState() ?? "denied"), 1500);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mcard">
      <div className="lbl">NOTIFICATIONS</div>
      <div className="mrow2"><span><i className={"ledi" + (state === "granted" ? "" : " x")} />ALLOWED</span><b>{state === "granted" ? "YES" : "NO"}</b></div>
      <div className="mrow2"><span><i className={"ledi" + (listen ? "" : " x")} />REPLIES WHEN CLOSED</span><b>{listen ? "ON" : "OFF"}</b></div>
      <div className="mbtns"><button className={"mbtn" + (listen ? " on" : "")} onClick={() => { native?.setListen(!listen); setListen(!listen); }}>{listen ? "TURN OFF" : "TURN ON"}</button></div>
      <p>With this on, Cyph tells you when he answers after you left the app, and you can answer right from the notification. Android insists on a small “listening” line while it works; you can hide that line and he keeps working.</p>
      <div className="mbtns"><button className="mbtn" onClick={() => native?.openServiceChannel()}>HIDE THE LISTENING LINE</button></div>
      <p>Reminders ring 10 minutes before things in your plan, and a nudge before a long block ends, even when the app is closed.</p>
      <div className="mbtns">
        {state !== "granted" && <button className="mbtn on" onClick={() => native?.askNotify()}>ALLOW</button>}
        <button className="mbtn" onClick={() => notifyNow("nudge", "Planner ends in 10 min", "Want me to hold the next one?", "smug", "test:nudge")}>TEST</button>
      </div>
      <p>Xiaomi stops apps from waking up for alarms unless they may start themselves. If a reminder never rings, allow autostart and set battery to “No restrictions”.</p>
      <div className="mbtns"><button className="mbtn" onClick={() => native?.openAutostart()}>AUTOSTART SETTINGS</button></div>
    </div>
  );
}
