/* More: the rest of Cyph, one tap away (memory, the arm, widgets, settings), plus what he's waiting on you for.
   Settings: when he speaks first, notifications and reminders on this phone, his voice, and who may talk to him. */
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useArm } from "../lib/armStore";
import { useBrain } from "../lib/brain";
import { useClock } from "../lib/clock";
import { fmtMin, toMin } from "../lib/dates";
import { offPublic, usePublicAddress, pairHost, via } from "../lib/address";
import { ipc } from "../lib/ipc";
import { native, notifyNow } from "../lib/native";
import { setPrefs, usePrefs } from "../lib/prefs";
import { devicesRes, memoryFiles, planRange, proposalsRes, settingsRes } from "../lib/resources";
import { useResource } from "../lib/store";
import { useSync } from "../lib/sync";
import type { DeviceRow, ProactiveSettings, Settings as Conn } from "../lib/types";
import { useVoice, voice } from "../lib/voiceStore";
import { startCall, canCall } from "./Call";
import { openChat } from "./Chat";
import { Bar, errText, Head, I, push, say, Seg, Tog } from "./kit";

export const WIDGET_NAMES = ["Widget4x2", "Widget2x2", "Widget2x1", "WidgetFace", "WidgetBoop", "WidgetSnack", "WidgetBall", "WidgetCoin", "WidgetNap", "WidgetExcuse", "WidgetBusy", "WidgetBattery"];

export function More() {
  const props = useResource(proposalsRes());
  const files = useResource(memoryFiles());
  const arm = useArm();
  const brain = useBrain();
  const sync = useSync();
  const p = usePrefs();
  const muted = p.mutedUntil > Date.now();
  const placed = native?.widgetCount ? WIDGET_NAMES.reduce((n, w) => n + (native!.widgetCount!(w) || 0), 0) : null;
  const used = (files.data ?? []).reduce((n, f) => n + f.used, 0);
  const capT = (files.data ?? []).reduce((n, f) => n + f.cap, 0);
  const s = arm.state;
  const np = props.data?.length ?? 0;
  const alertsOk = native?.notifyState() === "granted";
  return (
    <>
      <Head small={sync.connected ? `Online · ${brain.label || "…"}` : "Offline, retrying"}>More <i>Cyph</i></Head>
      <div className="bd">
        {np > 0 && (
          <button className="card prop" style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12 }} onClick={() => push({ k: "memory" })}>
            <span className="tagm">HE WANTS TO REMEMBER · {np}</span>
            <p style={{ margin: "6px 0 4px", fontSize: 13.5 }}>{props.data![0].text}</p>
            <span className="small">Tap to keep or drop {np > 1 ? "them" : "it"}</span>
          </button>
        )}
        <div className="card list">
          <button className="it" onClick={() => push({ k: "memory" })}><div className="ic" style={{ ["--c" as string]: "var(--am)" }}><I k="memory" s={18} /></div><div><b>Memory</b><small>{files.data ? `${Math.round((used / Math.max(1, capT)) * 100)}% full · edit or remove anything` : "What he knows about you"}</small></div>{np > 0 && <span className="pchip on" style={{ height: 24 }}>{np}</span>}<span className="chev"><I k="chev" s={18} /></span></button>
          <button className="it" onClick={() => push({ k: "arm" })}><div className="ic" style={{ ["--c" as string]: arm.present ? (s.estop ? "var(--red)" : "var(--ne)") : "var(--dim)" }}><I k="arm" s={18} /></div><div><b>Arm</b><small>{!arm.present ? "Not connected" : s.estop ? "E-stop on" : s.brain?.state === "running" ? `Working: ${s.brain.goal ?? ""}` : `${s.mode ?? "idle"} · ${s.mood ?? "resting"}`}</small></div><span className="chev"><I k="chev" s={18} /></span></button>
          <button className="it" onClick={() => push({ k: "widgets" })}><div className="ic" style={{ ["--c" as string]: "var(--bl)" }}><I k="widgets" s={18} /></div><div><b>Widgets</b><small>{placed === null ? "Home-screen widgets" : `${placed} on your home screen`}</small></div><span className="chev"><I k="chev" s={18} /></span></button>
          <button className="it" onClick={() => push({ k: "alerts" })}><div className="ic" style={{ ["--c" as string]: alertsOk ? "var(--ne)" : "var(--red)" }}><I k="bell" s={18} /></div><div><b>Notifications</b><small>{!native ? "Android only" : alertsOk ? "On · see every reminder that will ring" : "Off: reminders cannot ring"}</small></div><span className="chev"><I k="chev" s={18} /></span></button>
          <button className="it" onClick={() => push({ k: "settings" })}><div className="ic" style={{ ["--c" as string]: "var(--tx)" }}><I k="settings" s={18} /></div><div><b>Settings</b><small>When he speaks, alerts, voice, devices</small></div><span className="chev"><I k="chev" s={18} /></span></button>
        </div>

        <div className="plbl">Talk</div>
        <div className="card list">
          <button className="it" onClick={() => openChat()}><div className="ic"><I k="ask" s={18} /></div><div><b>Chat</b><small>Type, send photos, or talk</small></div><span className="chev"><I k="chev" s={18} /></span></button>
          {canCall && <button className="it" onClick={startCall}><div className="ic"><I k="call" s={18} /></div><div><b>Call him</b><small>Realtime voice through your PC</small></div><span className="chev"><I k="chev" s={18} /></span></button>}
          <div className="it"><div className="ic" style={{ ["--c" as string]: "var(--vi, #b89cff)" }}><I k="moon" s={18} /></div><div><b>Quiet for an hour</b><small>{muted ? `He naps until ${new Date(p.mutedUntil).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "His face naps in the app"}</small></div><Tog on={muted} label="Quiet for an hour" onClick={() => setPrefs({ mutedUntil: muted ? 0 : Date.now() + 3600_000 })} /></div>
        </div>

        <div className="plbl">Brain</div>
        <div className="card" style={{ fontSize: 13 }}>
          <b style={{ fontWeight: 500 }}>{brain.label || "…"}</b>
          <p className="small" style={{ marginTop: 4 }}>{brain.title}</p>
        </div>
      </div>
    </>
  );
}

export function Settings({ onUnpaired }: { onUnpaired: () => void }) {
  const [tab, setTab] = useState<"speak" | "phone" | "voice" | "devices">("speak");
  return (
    <>
      <Bar title="Settings" />
      <div className="bd">
        <Seg items={[["speak", "He speaks"], ["phone", "Phone"], ["voice", "Voice"], ["devices", "Devices"]]} value={tab} onChange={setTab} />
        {tab === "speak" && <Schedule />}
        {tab === "phone" && <PhonePart />}
        {tab === "voice" && <VoicePart />}
        {tab === "devices" && <Devices onUnpaired={onUnpaired} />}
      </div>
    </>
  );
}

/* ---------- when he talks first (the server's proactive settings) */
function Schedule() {
  const { date } = useClock(60_000);
  const st = useResource(settingsRes());
  const plan = useResource(planRange(date, 1));
  const [local, setLocal] = useState<Partial<ProactiveSettings>>({});
  const cfg = st.data ? ({ ...st.data, ...local } as ProactiveSettings) : null;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = (patch: Partial<ProactiveSettings>, now = false) => {
    setLocal((l) => ({ ...l, ...patch }));
    clearTimeout(timer.current);
    const go = async () => { try { await api.saveSettings(patch); setLocal({}); void st.refresh(); } catch (e) { say(errText(e)); setLocal({}); } };
    if (now) void go(); else timer.current = setTimeout(go, 500);
  };
  if (!cfg) return <p className="small">{st.error || "Loading…"}</p>;
  const hrs = (t: string) => toMin(t) / 60;
  const events = (plan.data ?? []).filter((e) => e.date === date && e.time && e.status !== "skipped");
  const quiet = (m: number) => { const [q0, q1] = cfg.quiet.map(toMin); return q0 <= q1 ? m >= q0 && m < q1 : m >= q0 || m < q1; };
  const when = [toMin(cfg.morning_brief), ...events.map((e) => toMin(e.time!) - cfg.heads_up_min), toMin(cfg.evening_nudge)].filter((m) => m >= 0 && !quiet(m)).sort((a, b) => a - b);
  const row = (title: string, sub: string, right: React.ReactNode) => <div className="it"><div><b>{title}</b>{sub && <small>{sub}</small>}</div>{right}</div>;
  const time = (v: string, set: (v: string) => void, label: string) => <input className="inp" type="time" aria-label={label} style={{ width: 112, minHeight: 40, padding: "6px 10px" }} value={v} onChange={(e) => e.target.value && set(e.target.value)} />;
  return (
    <>
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="small" style={{ marginBottom: 6 }}>Today he'd speak first at</div>
        <div className="pchips" style={{ margin: 0, padding: 0, flexWrap: "wrap" }}>{cfg.enabled && when.length ? when.map((m, i) => <span key={i} className="pchip" style={{ height: 28 }}>{fmtMin(m)}</span>) : <span className="small">{cfg.enabled ? "nothing left today" : "never (switched off)"}</span>}</div>
      </div>
      <div className="card list">
        {row("He speaks first", "Master switch. He never chatters at random.", <Tog on={cfg.enabled} label="He speaks first" onClick={() => save({ enabled: !cfg.enabled }, true)} />)}
        {row("Morning brief", `${cfg.morning_brief} · an hour later on weekends`, <input type="range" aria-label="Morning brief time" style={{ width: 120 }} min={5} max={11} step={0.5} value={hrs(cfg.morning_brief)} onChange={(e) => save({ morning_brief: fmtMin(Number(e.target.value) * 60) })} />)}
        {row("Evening look-ahead", `${cfg.evening_nudge} · tests and deadlines in 3 days`, <input type="range" aria-label="Evening look-ahead time" style={{ width: 120 }} min={17} max={23} step={0.5} value={hrs(cfg.evening_nudge)} onChange={(e) => save({ evening_nudge: fmtMin(Number(e.target.value) * 60) })} />)}
      </div>
      <div className="plbl">Heads-up before a block</div>
      <Seg items={[["5", "5 min"], ["15", "15"], ["30", "30"], ["60", "60"]]} value={String(cfg.heads_up_min) as "5"} onChange={(v) => save({ heads_up_min: Number(v) }, true)} />
      <div className="plbl">Stop after this many unanswered</div>
      <Seg items={[["1", "1"], ["2", "2"], ["3", "3"], ["5", "5"]]} value={String(cfg.max_unanswered) as "1"} onChange={(v) => save({ max_unanswered: Number(v) }, true)} />
      <div className="card list">
        {row("Quiet hours", "Nothing at all", <div style={{ display: "flex", gap: 6 }}>{time(cfg.quiet[0], (v) => save({ quiet: [v, cfg.quiet[1]] }, true), "Quiet from")}{time(cfg.quiet[1], (v) => save({ quiet: [cfg.quiet[0], v] }, true), "Quiet until")}</div>)}
        {row("School hours", "Weekdays: only heads-ups", <div style={{ display: "flex", gap: 6 }}>{time(cfg.school[0], (v) => save({ school: [v, cfg.school[1]] }, true), "School from")}{time(cfg.school[1], (v) => save({ school: [cfg.school[0], v] }, true), "School until")}</div>)}
      </div>
      <p className="small" style={{ margin: "10px 4px" }}>Singapore time. Telegram follows these too.</p>
    </>
  );
}

/* ---------- this phone: notifications, replies when closed, Xiaomi's autostart */
function PhonePart() {
  const [state, setState] = useState(() => native?.notifyState() ?? "denied");
  const [listen, setListen] = useState(() => native?.listenState() ?? false);
  const [mic, setMic] = useState(() => native?.micState() ?? "");
  const p = usePrefs();
  useEffect(() => {
    const t = setInterval(() => { setState(native?.notifyState() ?? "denied"); setMic(native?.micState() ?? ""); }, 1500);
    return () => clearInterval(t);
  }, []);
  if (!native) return <div className="empty"><span className="pserif">Android only</span>Notifications, reminders and the mic live in the Android app. This is the web version.</div>;
  const ok = state === "granted";
  return (
    <>
      <div className="card list">
        <div className="it"><div className="ic" style={{ ["--c" as string]: ok ? "var(--ne)" : "var(--red)" }}><I k="bell" s={18} /></div><div><b>Notifications</b><small>{ok ? "Allowed. Reminders ring 10 min before plan items." : "Not allowed: reminders cannot ring."}</small></div>{ok ? <span className="small">On</span> : <button className="pbtn sm go" onClick={() => native!.askNotify()}>Allow</button>}</div>
        <div className="it"><div className="ic"><I k="ask" s={18} /></div><div><b>Replies when closed</b><small>He tells you when he answers after you left, and you can reply from the notification</small></div><Tog on={listen} label="Replies when closed" onClick={() => { native!.setListen(!listen); setListen(!listen); }} /></div>
        {mic && <div className="it"><div className="ic" style={{ ["--c" as string]: mic === "granted" ? "var(--ne)" : "var(--am)" }}><I k="mic" s={18} /></div><div><b>Microphone</b><small>{mic === "granted" ? "Allowed for Talk and calls" : "Needed for Talk and calls"}</small></div>{mic === "granted" ? <span className="small">On</span> : <button className="pbtn sm go" onClick={() => native!.askMic()}>Allow</button>}</div>}
        <div className="it"><div className="ic" style={{ ["--c" as string]: "var(--dim)" }}><I k="moon" s={18} /></div><div><b>Idle life</b><small>He sniffs, yawns and stretches when you're quiet</small></div><Tog on={p.idleLife} label="Idle life" onClick={() => setPrefs({ idleLife: !p.idleLife })} /></div>
      </div>
      <div className="plbl">Fixes</div>
      <div className="card list">
        <button className="it" onClick={() => native!.openServiceChannel()}><div><b>Hide the "listening" line</b><small>Android shows it while replies-when-closed works. Hiding it changes nothing else.</small></div><span className="chev"><I k="chev" s={18} /></span></button>
        <button className="it" onClick={() => native!.openAutostart()}><div><b>Autostart (Xiaomi)</b><small>HyperOS blocks alarms unless Cyph may start itself. Allow it, and set battery to "No restrictions".</small></div><span className="chev"><I k="chev" s={18} /></span></button>
        <button className="it" onClick={() => { notifyNow("nudge", "Planner ends in 10 min", "Want me to hold the next one?", "smug", "test:nudge"); say(ok ? "Sent a test. Check your shade." : "Allow notifications first."); }}><div><b>Send a test reminder</b><small>To check it actually rings</small></div><span className="chev"><I k="chev" s={18} /></span></button>
      </div>
    </>
  );
}

/* ---------- his voice: the PC's voice settings. The phone's Talk uses the server's voice, which reads the same choice. */
function VoicePart() {
  const { available, v, label } = useVoice();
  const cfg = v.cfg;
  if (!available || !cfg) return <div className="empty"><span className="pserif">Voice is off</span>{label === "OFFLINE" ? "Your PC is not connected." : "It runs inside the PC agent. Start Cyph on the PC to change how he sounds."}<br /><br />Talk on this phone still works if the server has a voice key.</div>;
  return (
    <>
      <div className="card list">
        <div className="it"><div><b>His voice</b><small>Cartesia Sonic</small></div>
          <select className="inp" style={{ width: 150, minHeight: 40, padding: "6px 10px" }} aria-label="His voice" value={cfg.voice} onChange={(e) => void voice.cfg({ voice: e.target.value })}>{(v.voices ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div className="it"><div><b>Volume on the PC</b><small>{Math.round(cfg.volume * 100)}%</small></div><input type="range" aria-label="Volume" style={{ width: 130 }} min={0} max={100} value={Math.round(cfg.volume * 100)} onChange={(e) => void voice.cfg({ volume: Number(e.target.value) / 100 })} /></div>
      </div>
      <div className="plbl">Speed</div>
      <Seg items={[["0.85", "Slower"], ["1", "Normal"], ["1.15", "Faster"], ["1.3", "Fast"]]} value={String(cfg.speed) as "1"} onChange={(n) => void voice.cfg({ speed: Number(n) })} />
      <button className="pbtn wide" onClick={() => void voice.test()}><I k="speaker" s={16} />Hear it on the PC</button>
      <p className="small" style={{ margin: "10px 4px" }}>Status: {label}. Hearing {v.stt ?? "—"}, speaking {v.tts ?? "—"}{v.err ? ` · ${v.err}` : ""}.</p>
    </>
  );
}

/* ---------- who can talk to him, pairing, and forgetting this phone */
const ago = (t: number | null) => {
  if (!t) return "never seen";
  const s = Math.max(0, Date.now() / 1000 - t);
  return s < 90 ? "online now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
function Devices({ onUnpaired }: { onUnpaired: () => void }) {
  const devices = useResource(devicesRes());
  const sync = useSync();
  const [conn, setConn] = useState<Conn | null>(null);
  const [armed, setArmed] = useState("");
  useEffect(() => { void ipc.getSettings().then(setConn); }, []);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(""), 3000); return () => clearTimeout(t); }, [armed]);
  const twice = (k: string, f: () => void) => (armed === k ? (setArmed(""), f()) : setArmed(k));
  const meId = conn?.device_id || sync.deviceId;
  const pub = usePublicAddress();
  const rows = [...(devices.data ?? [])].sort((a, b) => Number(a.revoked) - Number(b.revoked) || a.created - b.created);
  const revoke = async (d: DeviceRow) => { try { await api.revoke(d.id); say("Revoked. Its key stops working on its next message."); void devices.refresh(); } catch (e) { say(errText(e)); } };
  const forget = async () => { try { await ipc.unpair(); onUnpaired(); } catch (e) { say(errText(e)); } };
  return (
    <>
      <div className="plbl">Who can talk to him · {rows.filter((r) => !r.revoked).length} active</div>
      <div className="card list">
        {rows.map((d) => {
          const me = d.id === meId;
          return (
            <div key={d.id} className="it" style={{ opacity: d.revoked ? 0.45 : 1 }}>
              <div className="ic" style={{ ["--c" as string]: d.kind === "telegram" ? "var(--am)" : "var(--ne)", fontWeight: 600 }}>{d.name[0]?.toUpperCase()}</div>
              <div><b>{d.name}</b><small>{d.kind} · {d.revoked ? "revoked" : me ? "this phone" : ago(d.last_seen)}</small></div>
              {!d.revoked && !me && <button className={"pbtn sm" + (armed === d.id ? " bad" : "")} onClick={() => twice(d.id, () => void revoke(d))}>{armed === d.id ? "Sure?" : "Revoke"}</button>}
            </div>
          );
        })}
        {!devices.ready && <div className="it"><span className="small">Loading…</span></div>}
      </div>
      <PairBox conn={conn} />
      <div className="plbl">This phone</div>
      <div className="card list">
        <div className="it"><div><b>Server</b><small>{conn?.using || conn?.host || "…"} · {sync.connected ? "synced" : "offline, retrying"}{via(conn) ? ` · ${via(conn)}` : ""}{offPublic(conn, pub) ? " · home Wi-Fi only" : ""}</small></div>{offPublic(conn, pub) && <button className="pbtn sm go" onClick={async () => { try { await ipc.setHost(pub); location.reload(); } catch (e) { say(errText(e)); } }}>Use internet</button>}</div>
        <div className="it"><div><b>Forget this phone</b><small>Coming back needs a new code from another device</small></div><button className={"pbtn sm bad"} onClick={() => twice("forget", () => void forget())}>{armed === "forget" ? "Sure?" : "Forget"}</button></div>
      </div>
    </>
  );
}

function PairBox({ conn }: { conn: Conn | null }) {
  const [code, setCode] = useState<string | null>(null);
  const [until, setUntil] = useState(0);
  const [shown, setShown] = useState(false);
  const [left, setLeft] = useState(0);
  useEffect(() => { const t = setInterval(() => setLeft(Math.max(0, Math.round((until - Date.now()) / 1000))), 500); return () => clearInterval(t); }, [until]);
  useEffect(() => { if (code && until && Date.now() > until) setCode(null); }, [left, code, until]);
  const make = async () => { try { const r = await api.pairCode(); setCode(r.code); setUntil(Date.now() + r.expires_in * 1000); setShown(false); say("New code. The old one is dead. Telegram was told."); } catch (e) { say(errText(e)); } };
  const pub = usePublicAddress();
  const link = code && conn ? `cyph://pair?host=${pairHost(conn, pub)}&fp=${conn.fp}&code=${code}` : "";
  return (
    <>
      <div className="plbl">Pair a new device</div>
      <div className="card" style={{ textAlign: "center" }}>
        <div className="small">{code ? `valid for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "no code yet"}</div>
        <div style={{ font: "500 26px 'DM Mono'", letterSpacing: ".12em", margin: "10px 0 12px", filter: shown ? "none" : "blur(7px)", userSelect: shown ? "text" : "none" }}>{code ?? "········"}</div>
        <div className="two">
          <button className="pbtn go" onClick={() => void make()}>{code ? "New code" : "Make a code"}</button>
          <button className="pbtn" disabled={!code} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
        </div>
        <button className="pbtn wide" style={{ marginTop: 8 }} disabled={!code} onClick={async () => { try { await navigator.clipboard.writeText(link); say("Link copied."); } catch { say("Could not reach the clipboard."); } }}>Copy pairing link</button>
        <p className="small" style={{ marginTop: 10 }}>Treat it like a key: anyone with the link can pair until it expires.</p>
      </div>
    </>
  );
}
