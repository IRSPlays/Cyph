import { useEffect, useRef, useState, type ReactNode } from "react";
import { parseMood } from "../lib/chat";
import { armCommand, useArm } from "../lib/armStore";
import { useBrain } from "../lib/brain";
import { onServerMessage, useChatState } from "../lib/chatStore";
import { usePaced } from "../lib/pace";
import { isMuted, usePrefs } from "../lib/prefs";
import { goSmooth, PAGES, SOON, type PageKey } from "../lib/route";
import { useSync } from "../lib/sync";
import { TALK_KEY, useVoice } from "../lib/voiceStore";
import { toast, useToast } from "../lib/toast";
import type { ClientEvent } from "../lib/types";
import { CyphCanvas } from "./CyphCanvas";

/** The stop that is always on screen while an arm is there: the Arm page's own button scrolls out of small windows.
 *  Ctrl+Shift+E stops from the keyboard on any page. The keyboard only ever stops; releasing is a deliberate click. */
function EStop() {
  const arm = useArm();
  const [pending, setPending] = useState(false);
  const on = arm.present;
  const stopped = !!arm.state.estop;
  const go = async (want: boolean) => {
    setPending(true);
    const err = await armCommand({ cmd: "estop", on: want });
    setPending(false);
    if (err) toast(err);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "e" && on && !stopped) {
        e.preventDefault();
        void go(true);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  if (!on) return null;
  return (
    <button className={"bar-estop" + (stopped ? " rel" : "")} disabled={pending} onClick={() => void go(!stopped)}
      title={stopped ? "The arm is stopped. Click to release it." : "Stop the arm at once (Ctrl+Shift+E)"}>
      {stopped ? "■ STOPPED · RELEASE" : "■ E-STOP"}
    </button>
  );
}

export function Bar({ page }: { page: PageKey }) {
  const sync = useSync();
  const arm = useArm();
  const vc = useVoice();
  const brain = useBrain();
  return (
    <div className="bar">
      <div className="logo">CYPH<em>/</em>{page.toUpperCase()}</div>
      <div className="nav">
        {PAGES.map(([name, key]) => (
          SOON.includes(key)
            ? <a key={key} className="soon" aria-disabled="true" title="Not built yet" style={{ opacity: 0.4, cursor: "default" }} onClick={(e) => { e.preventDefault(); toast(`${name[0] + name.slice(1).toLowerCase()} is not built yet`); }}>{name}</a>
            : <a key={key} className={key === page ? "on" : ""} href={`#/${key}`} onClick={key === "study" ? (e) => { e.preventDefault(); goSmooth("study"); } : undefined}>{name}</a>
        ))}
      </div>
      <div className="leds">
        <EStop />
        <div><i className={sync.connected ? "" : "x"} />SERVER <b>{sync.connected ? "SYNCED" : "OFFLINE"}</b></div>
        <div title={brain.title}><i className={brain.tone} />BRAIN <b>{brain.label}</b></div>
        <div><i className={arm.present ? (arm.state.estop || arm.state.arm_ok === false ? "o" : "") : "x"} />ARM <b>{arm.present ? (arm.state.estop ? "E-STOP" : arm.state.arm_ok === false ? "RECONNECTING" : "LIVE") : "OFFLINE"}</b></div>
        <div title={vc.available ? `${vc.engine} The microphone is closed until you press Talk (or hold ${TALK_KEY}).` : vc.engine}>
          <i className={vc.tone} />VOICE <b>{vc.label}</b></div>
      </div>
    </div>
  );
}

export function Buddy() {
  const chat = useChatState();
  const prefs = usePrefs();
  const muted = isMuted(prefs);
  // Only a reply to the latest thing said counts; an older one must not pop up again after a history reload.
  const msgs = usePaced(chat.messages);
  const lastUser = msgs.findLastIndex((m) => m.role === "user");
  const lastCyph = msgs.findLastIndex((m) => m.role === "cyph");
  const last = lastCyph > lastUser ? msgs[lastCyph] : undefined;
  const streaming = !!last?.streaming;
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hideSoon = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(false), 7000);
  };
  // Any reply, streamed or arriving whole, opens the bubble; failures have nowhere else to show on these pages.
  useEffect(() => {
    const on = (e: ClientEvent) => {
      if (e.type === "delta") {
        clearTimeout(timer.current);
        setShown(true);
      } else if (e.type === "final") {
        setShown(true);
        hideSoon();
      } else if (e.type === "error") {
        toast(e.message);
        hideSoon();
      } else if (e.type === "busy") toast("Cyph is still answering the last thing.");
    };
    onServerMessage.add(on);
    return () => {
      onServerMessage.delete(on);
      clearTimeout(timer.current);
    };
  }, []);
  // Thinking: show the bubble the moment something is sent, not when the first word comes back.
  useEffect(() => {
    if (chat.busy) {
      clearTimeout(timer.current);
      setShown(true);
    } else if (shown) hideSoon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.busy]);
  const { mood, body } = parseMood(last?.text ?? "");
  const text = body || (chat.busy ? "…" : "");
  const open = shown && !muted && !!text;
  return (
    <div className="buddy">
      <div className={"bb" + (open ? "" : " quiet")} style={open ? undefined : { opacity: 0, transform: "translateX(12px)", pointerEvents: "none" }}>
        <div className="h"><i /><i /><i />CYPH <span style={{ marginLeft: "auto", color: "var(--dim)" }}>{(mood ?? "").toUpperCase()}</span></div>
        <div className="b">{text}{(streaming || (chat.busy && !body)) && <span className="caret" />}</div>
      </div>
      <CyphCanvas scale={{ S: 3, M: 5, L: 7 }[prefs.size] ?? 5} />
    </div>
  );
}

export function ToastHost() {
  const t = useToast();
  return <div className={"toast" + (t ? " on" : "")}>{t}</div>;
}

export function Shell({ page, children, buddy = true, className = "" }: { page: PageKey; children: ReactNode; buddy?: boolean; className?: string }) {
  return (
    <div className={"deck " + className}>
      <Bar page={page} />
      {children}
      {buddy && <Buddy />}
      <ToastHost />
    </div>
  );
}
