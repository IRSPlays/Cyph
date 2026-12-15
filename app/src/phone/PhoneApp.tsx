/* Cyph for phone: its own app (mockups/phone.html), built for one thumb on a tall Android phone. It talks to the same
   server as the PC and the iPad through ../lib and draws nothing of theirs. It borrows the iPad's look, not its code.
   Four tabs, Cyph in the middle of the bar (tap to chat, hold to call); everything else opens on top and Back closes it. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useArm } from "../lib/armStore";
import { parseMood } from "../lib/chat";
import { useChatState } from "../lib/chatStore";
import { useClock } from "../lib/clock";
import { hasNative, notifyNow, pushAlarms, pushSnapshot } from "../lib/native";
import { proposalsRes, planRange, studyNow, studyNudges } from "../lib/resources";
import { useLive, useElapsed } from "../lib/realtime";
import { useResource } from "../lib/store";
import { useSync } from "../lib/sync";
import { useToast } from "../lib/toast";
import { CyphCanvas } from "../ui/CyphCanvas";
import { CallScreen, openCallScreen, useCallRecorder, useCallView } from "./Call";
import { dropSnack, I, push, tab, useNav, useSnack, type Screen, type Tab } from "./kit";
import { Today } from "./Today";
import "./phone.css";

const Chat = lazy(() => import("./Chat").then((m) => ({ default: m.Chat })));
const Plan = lazy(() => import("./Plan").then((m) => ({ default: m.Plan })));
const Study = lazy(() => import("./Study").then((m) => ({ default: m.Study })));
const Tool = lazy(() => import("./Study").then((m) => ({ default: m.Tool })));
const TutorPage = lazy(() => import("./Tutor").then((m) => ({ default: m.TutorPage })));
const BoardPage = lazy(() => import("./Board").then((m) => ({ default: m.BoardPage })));
const StudyCards = lazy(() => import("./StudyCards").then((m) => ({ default: m.StudyCards })));
const More = lazy(() => import("./More").then((m) => ({ default: m.More })));
const Settings = lazy(() => import("./More").then((m) => ({ default: m.Settings })));
const Memory = lazy(() => import("./Memory").then((m) => ({ default: m.Memory })));
const Arm = lazy(() => import("./Arm").then((m) => ({ default: m.Arm })));
const Alerts = lazy(() => import("./Alerts").then((m) => ({ default: m.Alerts })));
const Widgets = lazy(() => import("./Widgets").then((m) => ({ default: m.Widgets })));

const TABS: [Tab, string, string][] = [["today", "Today", "today"], ["plan", "Plan", "plan"], ["study", "Study", "study"], ["more", "More", "more"]];

function screenOf(s: Screen, unpair: () => void) {
  switch (s.k) {
    case "today": return <Today />;
    case "plan": return <Plan />;
    case "study": return <Study />;
    case "more": return <More />;
    case "chat": return <Chat />;
    case "memory": return <Memory />;
    case "arm": return <Arm />;
    case "widgets": return <Widgets />;
    case "alerts": return <Alerts />;
    case "settings": return <Settings onUnpaired={unpair} />;
    case "tool": return <Tool key={s.tool + (s.note ?? "")} tool={s.tool} subject={s.subject} note={s.note} />;
    case "board": return <BoardPage id={s.id} />;
    case "tutor": return <TutorPage id={s.id} />;
    case "cards3": return <StudyCards subject={s.subject} />;
  }
}

export function PhoneApp({ onUnpaired }: { onUnpaired: () => void }) {
  const nav = useNav();
  const cur = nav.stack[nav.stack.length - 1];
  const isTab = nav.stack.length === 1 && cur.k !== "chat";
  const chat = useChatState();
  const studyNowRes = useResource(studyNow("phone"));
  const props = useResource(proposalsRes());
  const live = useLive();
  const view = useCallView();
  const inCall = live.phase !== "off";
  const sn = useSnack();
  useCallRecorder();
  const toastText = useToast();

  // a reply that lands while you are elsewhere puts a dot on Cyph
  const [unread, setUnread] = useState(false);
  const replies = chat.messages.filter((m) => m.role === "cyph" && !m.streaming).length;
  const seen = useRef(replies);
  useEffect(() => {
    if (cur.k === "chat") { seen.current = replies; setUnread(false); }
    else if (replies > seen.current) setUnread(true);
  }, [replies, cur.k]);

  const due = studyNowRes.data?.budget.today_left ?? studyNowRes.data?.budget.due ?? 0;              // cards left today, the same count every screen shows
  const tabBtn = ([k, label, ic]: [Tab, string, string]) => (
    <button key={k} className={cur.k === k ? "on" : ""} aria-current={cur.k === k ? "page" : undefined} onClick={() => tab(k)}>
      <I k={ic} />{label}
      {k === "study" && due > 0 && <span className="bdg">{due > 99 ? "99+" : due}</span>}
      {k === "more" && (props.data?.length ?? 0) > 0 && <span className="bdg">{props.data!.length}</span>}
    </button>
  );
  const text = sn?.text ?? toastText;

  return (
    <div className={"ph" + (inCall && view === "min" ? " incall" : "")}>
      {hasNative && <NativeFeed />}
      <div key={nav.stack.length + ":" + cur.k} className={"pg" + (isTab ? " tabpg" : nav.dir < 0 ? " rev" : "") + (isTab ? "" : " sub")}>
        <Suspense fallback={<div className="empty" style={{ marginTop: 120 }}><span className="spin" /></div>}>
          {screenOf(cur, onUnpaired)}
        </Suspense>
      </div>
      {isTab && (
        <nav className="ptabs" aria-label="Main">
          {TABS.slice(0, 2).map(tabBtn)}
          <button className="orb" aria-label={unread ? "Chat with Cyph, new reply. Hold to call." : "Chat with Cyph. Hold to call."} onClick={() => push({ k: "chat" })}
            onContextMenu={(e) => { e.preventDefault(); openCallScreen(); }}>
            <div className="face"><CyphCanvas fill={1} max={4} live={false} /></div>
            {unread && <i className="unread" />}
          </button>
          {TABS.slice(2).map(tabBtn)}
        </nav>
      )}
      {inCall && view === "min" && <CallPill />}
      {inCall && view === "full" && <CallScreen />}
      <div className={"snack" + (text ? " on" : "") + (isTab ? "" : cur.k === "chat" ? " chat" : " low")} role="status" aria-live="polite">
        <span>{text}</span>
        {sn?.act && <button onClick={() => { sn.run?.(); dropSnack(); }}>{sn.act}</button>}
      </div>
    </div>
  );
}

function CallPill() {
  const live = useLive();
  const t = useElapsed(live.since, live.phase === "live");
  return (
    <button className="callpill" onClick={openCallScreen} aria-label="Back to the call with Cyph">
      <I k="call" s={11} />{live.phase === "live" ? t : "connecting"}
    </button>
  );
}

/** Feeds the home-screen widgets and the reminders. Renders nothing. */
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
  const nudges = useResource(studyNudges()).data;

  useEffect(() => { if (events) pushAlarms(events, nudges ?? []); }, [events, nudges]);
  useEffect(() => {
    if (!events) return;
    const t = setTimeout(() => pushSnapshot({ events, connected: sync.connected, mood, arm: brain ? { state: brain.state, goal: brain.goal, step: brain.last } : undefined }), 400);
    return () => clearTimeout(t);
  }, [events, sync.connected, mood, brain?.state, brain?.goal, brain?.last, clock.minutes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                                   // an arm job that ends while the app is open: say how it went
    const was = prevBrain.current;
    prevBrain.current = brain?.state;
    if (was === "running" && (brain?.state === "done" || brain?.state === "failed")) {
      notifyNow("arm", brain.state === "done" ? "Done" : "Could not finish", brain.msg || brain.goal || "", brain.state === "done" ? "proud" : "nervous", "arm:result");
    }
  }, [brain?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                                   // the link home is gone for a minute and a half: say so, once per drop
    if (sync.connected) return;
    const t = setTimeout(() => notifyNow("alert", "Lost the home link", "Cyph cannot reach the server. Reminders already set still ring.", "nervous", "alert:link"), 90_000);
    return () => clearTimeout(t);
  }, [sync.connected]);
  return null;
}
