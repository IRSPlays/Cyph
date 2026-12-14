/* Cyph for iPad: its own app, built for a touch screen and the Pencil (mockups/ipad.html). It talks to the same server as
   the PC and the phone through ../lib, and draws nothing of theirs. */
import { EstopButton } from "./EstopButton";
import { lazy, Suspense, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { armCommand, useArm } from "../lib/armStore";
import { useBrain } from "../lib/brain";
import { useChatState } from "../lib/chatStore";
import { ipc } from "../lib/ipc";
import { proposalsRes } from "../lib/resources";
import { go, useRoute, type PageKey } from "../lib/route";
import { cyphPinned, railCollapsed } from "../lib/shelf";
import { useResource } from "../lib/store";
import { useSync } from "../lib/sync";
import { toast, useToast } from "../lib/toast";
import type { ApiError } from "../lib/types";
import { useVoice } from "../lib/voiceStore";
import { CyphCanvas } from "../ui/CyphCanvas";
import { closeNotebook, Icon, openCyph, openNotebook, setIPadPrefs, studyHandoff, transition, useFullBoard, useIPadPrefs, useNotebookAt, useOver, usePortrait, useStudyFocus } from "./kit";
import { Over, useOverStudy } from "./Over";
import { PenDebug } from "./PenDebug";
import { Home } from "./Home";
import "./ipad.css";

const Plan = lazy(() => import("./Plan").then((m) => ({ default: m.Plan })));
const Study = lazy(() => import("./study/Study").then((m) => ({ default: m.Study })));
const Memory = lazy(() => import("./Memory").then((m) => ({ default: m.Memory })));
const Arm = lazy(() => import("./Arm").then((m) => ({ default: m.Arm })));
const Settings = lazy(() => import("./Settings").then((m) => ({ default: m.Settings })));
const NotebookFull = lazy(() => import("./study/NotebookFull").then((m) => ({ default: m.NotebookFull })));

const NAV: [PageKey, string, string][] = [["home", "Home", "home"], ["calendar", "Plan", "calendar"], ["study", "Study", "study"], ["memory", "Memory", "memory"], ["arm", "Arm", "arm"], ["settings", "Settings", "settings"]];


export function IPadApp() {
  const route = useRoute();
  const [page, setPage] = useState<PageKey>(route);
  useEffect(() => setPage(route), [route]);
  const port = usePortrait();
  const prefs = useIPadPrefs();
  const ov = useOver();
  const nb = useNotebookAt();                          // the full-screen notebook, open above everything
  const board = useFullBoard();                        // a full-screen board, the same: its panel is on the right
  // while he answers a question everything else goes: the sidebar, the tabs, Cyph's pinned panel
  const focus = useStudyFocus() && page === "study";
  const pinned = cyphPinned({ notebook: !!nb, board, portrait: port, pin: page === "study" ? prefs.studyPin : prefs.pin, focus });
  const studyLine = useOverStudy();
  const [peek, setPeek] = useState(false);
  useEffect(() => { if (!focus) setPeek(false); }, [focus]);
  const rail = !port && railCollapsed({ rail: prefs.rail, focus, peek });
  const fold = () => (focus ? setPeek(rail) : setIPadPrefs({ rail: !prefs.rail }));
  const overProps = nb ? { study: studyLine } : page === "study" ? { study: studyLine, onPin: (on: boolean) => setIPadPrefs({ studyPin: on }) } : {};
  const sync = useSync();
  const brain = useBrain();
  const arm = useArm();
  const voice = useVoice();
  const chat = useChatState();
  const props = useResource(proposalsRes());
  const toastText = useToast();
  const [lastToast, setLastToast] = useState("");
  useEffect(() => { if (toastText) setLastToast(toastText); }, [toastText]);
  const [unread, setUnread] = useState(false);
  const replies = chat.messages.filter((m) => m.role === "cyph" && !m.streaming).length;
  useEffect(() => { if (!ov.open && !pinned && replies) setUnread(true); }, [replies]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ov.open || pinned) setUnread(false); }, [ov.open, pinned]);

  const nav = (k: PageKey) => {
    if (k === page) return;
    transition(() => flushSync(() => setPage(k)));
    go(k);
  };
  // the Pencil touching any page (not Study) opens the notebook, full screen, on the newest notebook's last page
  useEffect(() => {
    if (!prefs.pencilStudy || page === "study" || nb) return;
    const f = (e: PointerEvent) => {
      if (e.pointerType !== "pen" || (e.target as Element)?.closest?.("input,textarea,button,select,.ip-over")) return;
      openNotebook();
    };
    addEventListener("pointerdown", f);
    return () => removeEventListener("pointerdown", f);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // ⌘K / Ctrl+K: talk to Cyph from anywhere (an iPad keyboard)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCyph(); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  const est = !!arm.state.estop;
  const estop = async () => {
    const err = await armCommand({ cmd: "estop", on: !est });
    toast(err || (est ? "Released." : "E-STOP. Everything stopped."));
  };
  const badge = (k: PageKey) => (k === "memory" && props.data?.length ? String(props.data.length) : "");
  const navBtns = () => NAV.map(([k, label, ic]) => (
    <button key={k} className={"ip-nav" + (page === k ? " on" : "")} onClick={() => nav(k)} aria-current={page === k ? "page" : undefined}>
      <span className="ip-pill" /><Icon k={ic} /><span>{label}</span>{badge(k) && <span className="ip-badge">{badge(k)}</span>}
    </button>
  ));
  const P = { home: Home, calendar: Plan, study: Study, memory: Memory, arm: Arm, settings: Settings }[page] ?? Home;

  return (
    <div className={"ip" + (port ? " port" : "") + (pinned ? " pin" : "") + (prefs.calm ? " calm" : "") + (nb ? " nbopen" : "") + (rail ? " rail" : "")}>
      {!port && !focus && (
        <aside className="ip-side">
          <h1><span className="ip-brand">Cyph <small>iPad</small></span>
            <button className="ip-fold" aria-label={rail ? "Show the sidebar" : "Hide the sidebar"} aria-expanded={!rail} onClick={fold}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /><path className="ip-fold-arrow" d="M15 10l-2 2 2 2" /></svg>
            </button>
          </h1>
          {navBtns()}
          <div className="ip-stat">
            <span title={sync.connected ? "Live feed connected" : "Feed offline, retrying"}><i className={"ip-led" + (sync.connected ? "" : " x")} />Server<em>{sync.connected ? "synced" : "offline"}</em></span>
            <span title={brain.title}><i className={"ip-led " + brain.tone} />Brain<em>{brain.label}</em></span>
            <span title={arm.present ? "The arm is connected" : "No arm"}><i className={"ip-led" + (arm.present ? (est ? " o" : "") : " x")} />Arm<em>{arm.present ? (est ? "stopped" : "live") : "off"}</em></span>
            <span title={voice.engine}><i className={"ip-led " + voice.tone} />Voice<em>{voice.available ? "PC" : "off"}</em></span>
          </div>
          <EstopButton on={est} present={!!arm.present} onPress={() => void estop()} />
        </aside>
      )}
      <main className="ip-main">
        <div className="ip-view">
          <Suspense fallback={<div className="ip-page"><div className="ip-empty"><span className="ip-spin" /></div></div>}>
            <P />
          </Suspense>
        </div>
        {pinned && <Over pinned {...overProps} />}
      </main>
      {port && !focus && <nav className="ip-tabs">{navBtns()}</nav>}
      {focus && <EstopButton on={est} present={!!arm.present} floating onPress={() => void estop()} />}
      {nb && (
        <Suspense fallback={null}>
          <NotebookFull key={`${nb.notebookId ?? ""}/${nb.pageId ?? ""}/${nb.subject ?? ""}`} {...nb} onClose={closeNotebook}
            onBoards={() => { closeNotebook(); studyHandoff("boards"); nav("study"); }} />
        </Suspense>
      )}
      {!pinned && <Over pinned={false} {...overProps} />}
      {!pinned && !ov.open && !nb && !focus && <div className="ip-handle" role="button" aria-label="Pull Cyph in" onClick={() => openCyph()} />}
      {!pinned && !ov.open && !nb && page !== "study" && (
        <button className="ip-fab" aria-label="Open Cyph" onClick={() => openCyph()}>
          <CyphCanvas fill={0.85} max={6} live={false} />
          {unread && <i className="ip-unread" />}
        </button>
      )}
      {prefs.pendebug && <PenDebug />}
      <div className={"ip-toast" + (toastText ? " on" : "")} role="status">{toastText || lastToast}</div>
    </div>
  );
}

/** First run on this iPad: paste the link another device made (Settings → Pair a new device). */
export function IPadPair({ onPaired }: { onPaired: () => void }) {
  const [link, setLink] = useState("");
  const [name, setName] = useState("My iPad");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const pair = async () => {
    setBusy(true);
    setErr("");
    try { await ipc.pair(link.trim(), name.trim() || "My iPad"); onPaired(); } catch (e) { setErr((e as ApiError).detail ?? String(e)); } finally { setBusy(false); }
  };
  const paste = async () => {
    try { const t = await navigator.clipboard.readText(); if (t) setLink(t.trim()); } catch { setErr("Could not read the clipboard. Long-press the box and paste."); }
  };
  return (
    <div className="ip" style={{ alignItems: "center", justifyContent: "center" }}>
      <div className="ip-grid ip-rise" style={{ gridTemplateColumns: "auto 420px", gap: 40, alignItems: "center", padding: 30 }}>
        <div className="ip-face" style={{ width: 240, height: 240 }}><CyphCanvas fill={0.9} max={14} live={false} /></div>
        <div className="ip-card ip-col" style={{ gap: 14 }}>
          <div className="ip-lbl"><b>●</b> First run</div>
          <h2 className="ip-serif" style={{ fontSize: 44, lineHeight: 1 }}>Hi. I'm <i style={{ color: "var(--ne)" }}>Cyph</i>.</h2>
          <p className="ip-small">Paste the pairing link from your PC or phone (Settings → Pair a new device).</p>
          <textarea className="ip-in" rows={3} value={link} onChange={(e) => setLink(e.target.value)} placeholder="cyph://pair?host=…  or the code" spellCheck={false} />
          <div className="ip-row2"><button className="ip-chip" onClick={() => void paste()}>Paste</button><span className="ip-sp" /></div>
          <input className="ip-in" value={name} onChange={(e) => setName(e.target.value)} aria-label="device name" />
          <button className="ip-chip go lg" disabled={busy || !link.trim()} onClick={() => void pair()}>{busy ? "Pairing…" : "Pair this iPad"}</button>
          {err && <div className="ip-err">{err}</div>}
          <p className="ip-small">The link is a key. It is used once and never saved.</p>
        </div>
      </div>
    </div>
  );
}

export { setIPadPrefs };
