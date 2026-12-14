import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useBrain } from "../lib/brain";
import { useClock } from "../lib/clock";
import { fmtMin, toMin } from "../lib/dates";
import { offPublic, usePublicAddress, pairHost } from "../lib/address";
import { ipc } from "../lib/ipc";
import { setPrefs, usePrefs } from "../lib/prefs";
import { liveStart, liveStop, useLive } from "../lib/realtime";
import { devicesRes, planRange, settingsRes } from "../lib/resources";
import { useResource } from "../lib/store";
import { useSync } from "../lib/sync";
import { toast } from "../lib/toast";
import type { DeviceRow, ProactiveSettings, Settings as Conn } from "../lib/types";
import { useVoice, voice } from "../lib/voiceStore";
import { errText, Seg, setIPadPrefs, Toggle, useIPadPrefs, useTwice } from "./kit";

type Tab = "general" | "schedule" | "voice" | "devices";
const KIND_COLOR: Record<string, string> = { app: "#5dff7a", telegram: "#d9984a", agent: "#6b7a5e" };
const ago = (t: number | null) => {
  if (!t) return "never seen";
  const s = Math.max(0, Date.now() / 1000 - t);
  return s < 90 ? "online now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
const fmtFp = (fp: string) => (fp.slice(0, 16).toUpperCase().match(/../g) ?? []).join(":") + " …";

export function Settings() {
  const [tab, setTab] = useState<Tab>("general");
  const [conn, setConn] = useState<Conn | null>(null);
  useEffect(() => { void ipc.getSettings().then(setConn); }, []);
  return (
    <div className="ip-page">
      <div className="ip-hd">
        <div><p>Cyph · {conn?.device_name ?? "this iPad"}</p><h2><i>Settings</i></h2></div>
        <div className="ip-sp" />
        <Seg items={[["general", "General"], ["schedule", "Schedule"], ["voice", "Voice"], ["devices", "Devices"]]} value={tab} onChange={setTab} />
      </div>
      <div className="ip-set ip-rise" key={tab}>
        {tab === "general" && <General />}
        {tab === "schedule" && <Schedule />}
        {tab === "voice" && <Voice />}
        {tab === "devices" && <Devices conn={conn} />}
      </div>
    </div>
  );
}

function General() {
  const brain = useBrain();
  const live = useLive();
  const v = useVoice();
  const ip = useIPadPrefs();
  const p = usePrefs();
  const muted = p.mutedUntil > Date.now();
  return (
    <>
      <div className="ip-grp"><h4>Brain</h4><div className="ip-card">
        <div className="ip-row"><div>Chat model<small>{brain.title}</small></div><span className="ip-val">{brain.label}</span></div>
        <div className="ip-row"><div>Realtime voice (Omni)<small>{v.available ? "Talk with no button. Runs on your PC." : "Needs your PC's voice running."}</small></div>
          <Toggle on={live.phase !== "off"} disabled={!v.available} label="realtime voice" onClick={() => (live.phase === "off" ? liveStart() : liveStop())} /></div>
      </div></div>
      <div className="ip-grp"><h4>iPad</h4><div className="ip-card">
        <div className="ip-row"><div>Pencil opens the notebook<small>Touch any page with the Apple Pencil to start writing</small></div><Toggle on={ip.pencilStudy} label="pencil opens notebook" onClick={() => setIPadPrefs({ pencilStudy: !ip.pencilStudy })} /></div>
        <div className="ip-row"><div>Palm rejection<small>Once you use the Pencil, fingers scroll the page instead of drawing</small></div><Toggle on={ip.palm} label="palm rejection" onClick={() => setIPadPrefs({ palm: !ip.palm })} /></div>
        <div className="ip-row"><div>Pencil diagnostics<small>Shows a small log of any stroke Safari cuts short, to find what goes wrong</small></div><Toggle on={ip.pendebug} label="pencil diagnostics" onClick={() => setIPadPrefs({ pendebug: !ip.pendebug })} /></div>
        <div className="ip-row"><div>Keep Cyph pinned in landscape<small>He sits beside every page instead of sliding over it</small></div><Toggle on={ip.pin} label="pin Cyph" onClick={() => setIPadPrefs({ pin: !ip.pin })} /></div>
        <div className="ip-row"><div>Reduce motion<small>Almost no animation</small></div><Toggle on={ip.calm} label="reduce motion" onClick={() => setIPadPrefs({ calm: !ip.calm })} /></div>
      </div></div>
      <div className="ip-grp"><h4>How he lives on screen</h4><div className="ip-card">
        <div className="ip-row"><div>Idle life<small>Sniffs, yawns and stretches when you're quiet</small></div><Toggle on={p.idleLife} label="idle life" onClick={() => setPrefs({ idleLife: !p.idleLife })} /></div>
        <div className="ip-row"><div>Calm after<small>Smaller, quieter moves when nothing happens</small></div>
          <input type="range" min={1} max={10} value={p.calmMinutes} onChange={(e) => setPrefs({ calmMinutes: Number(e.target.value) })} /><span className="ip-val">{p.calmMinutes} min</span></div>
        <div className="ip-row"><div>Quiet for an hour<small>{muted ? `Napping until ${new Date(p.mutedUntil).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "No bubbles, and he naps"}</small></div>
          <Toggle on={muted} label="quiet" onClick={() => setPrefs({ mutedUntil: muted ? 0 : Date.now() + 3600_000 })} /></div>
      </div></div>
    </>
  );
}

function TimeField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  return <input className="ip-in" type="time" style={{ width: 120 }} value={value} onChange={(e) => e.target.value && onCommit(e.target.value)} />;
}

function Schedule() {
  const { date, minutes } = useClock(60_000);
  const st = useResource(settingsRes());
  const plan = useResource(planRange(date, 1));
  const [local, setLocal] = useState<Partial<ProactiveSettings>>({});
  const cfg = st.data ? ({ ...st.data, ...local } as ProactiveSettings) : null;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = (patch: Partial<ProactiveSettings>, now = false) => {
    setLocal((l) => ({ ...l, ...patch }));
    clearTimeout(timer.current);
    const go = async () => { try { await api.saveSettings(patch); setLocal({}); void st.refresh(); } catch (e) { toast(errText(e)); setLocal({}); } };
    if (now) void go(); else timer.current = setTimeout(go, 500);
  };
  if (!cfg) return <p className="ip-small">{st.error || "Loading…"}</p>;
  const A = 6 * 60, B = 23 * 60, pos = (m: number) => `${((m - A) / (B - A)) * 100}%`;
  const events = (plan.data ?? []).filter((e) => e.date === date && e.time && e.status !== "skipped");
  const quiet = (m: number) => { const [q0, q1] = cfg.quiet.map(toMin); return q0 <= q1 ? m >= q0 && m < q1 : m >= q0 || m < q1; };
  const dots: number[] = [toMin(cfg.morning_brief), ...events.map((e) => toMin(e.time!) - cfg.heads_up_min), toMin(cfg.evening_nudge)];
  const hrs = (t: string) => toMin(t) / 60;
  return (
    <>
      <div className="ip-grp"><h4>Today, when he'd speak first</h4><div className="ip-card">
        <div className="ip-tlbar">
          {[6, 9, 12, 15, 18, 21].map((h) => <span key={h} className="h" style={{ left: pos(h * 60) }}>{String(h).padStart(2, "0")}</span>)}
          {events.map((e) => <span key={e.id} className="e" style={{ left: pos(toMin(e.time!)), width: `calc(${pos(toMin(e.time!) + (e.duration_min ?? 60))} - ${pos(toMin(e.time!))})` }} />)}
          {cfg.enabled && dots.filter((m) => m >= A && m <= B && !quiet(m)).map((m, i) => <span key={i} className="s" style={{ left: pos(m) }} />)}
          <span className="n" style={{ left: pos(Math.max(A, Math.min(B, minutes))) }} />
        </div>
        <p className="ip-small" style={{ margin: "-8px 18px 14px" }}>Amber dots are the moments he'd speak. Singapore time; Telegram follows this too.</p>
      </div></div>
      <div className="ip-grp"><h4>Cyph speaks first</h4><div className="ip-card">
        <div className="ip-row"><div>On<small>Master switch for everything below. He never chatters at random.</small></div><Toggle on={cfg.enabled} onClick={() => save({ enabled: !cfg.enabled }, true)} /></div>
        <div className="ip-row"><div>Morning brief<small>Today's plan, once. An hour later on weekends.</small></div>
          <input type="range" min={5} max={11} step={0.5} value={hrs(cfg.morning_brief)} onChange={(e) => save({ morning_brief: fmtMin(Number(e.target.value) * 60) })} /><span className="ip-val">{cfg.morning_brief}</span></div>
        <div className="ip-row"><div>Heads-up before a block</div><Seg items={[["5", "5"], ["15", "15"], ["30", "30"], ["60", "60 min"]]} value={String(cfg.heads_up_min) as "5"} onChange={(v) => save({ heads_up_min: Number(v) }, true)} /></div>
        <div className="ip-row"><div>Evening look-ahead<small>Tests and deadlines in the next three days</small></div>
          <input type="range" min={17} max={23} step={0.5} value={hrs(cfg.evening_nudge)} onChange={(e) => save({ evening_nudge: fmtMin(Number(e.target.value) * 60) })} /><span className="ip-val">{cfg.evening_nudge}</span></div>
        <div className="ip-row"><div>Quiet hours<small>Nothing at all</small></div><TimeField value={cfg.quiet[0]} onCommit={(v) => save({ quiet: [v, cfg.quiet[1]] }, true)} /><TimeField value={cfg.quiet[1]} onCommit={(v) => save({ quiet: [cfg.quiet[0], v] }, true)} /></div>
        <div className="ip-row"><div>School hours<small>Weekdays: only heads-ups</small></div><TimeField value={cfg.school[0]} onCommit={(v) => save({ school: [v, cfg.school[1]] }, true)} /><TimeField value={cfg.school[1]} onCommit={(v) => save({ school: [cfg.school[0], v] }, true)} /></div>
        <div className="ip-row"><div>Stop after unanswered<small>Optional ones pause until you write again</small></div><Seg items={[["1", "1"], ["2", "2"], ["3", "3"], ["5", "5"]]} value={String(cfg.max_unanswered) as "1"} onChange={(v) => save({ max_unanswered: Number(v) }, true)} /></div>
      </div></div>
    </>
  );
}

function Voice() {
  const { available, v, label } = useVoice();
  const cfg = v.cfg;
  if (!available || !cfg) return (
    <div className="ip-grp"><h4>Voice</h4><div className="ip-card"><div className="ip-row"><div>Voice is not running<small>{label === "OFFLINE" ? "Your PC is not connected." : "It runs inside the PC agent. Pair it once with arm_pair.ps1, then restart Cyph on the PC."}</small></div><span className="ip-val">{label}</span></div></div>
      <p>Talking to Cyph by voice uses your PC's microphone and speakers. The Talk button on this iPad tells the PC to listen.</p></div>
  );
  const pick = (cur: string, names: string[] | undefined, set: (n: string) => void) => (
    <select className="ip-in" style={{ maxWidth: 240 }} value={cur} onChange={(e) => set(e.target.value)}>
      <option value="">System default</option>
      {cur && !(names ?? []).includes(cur) && <option value={cur}>{cur}</option>}
      {(names ?? []).map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
  return (
    <>
      <div className="ip-grp"><h4>How he sounds</h4><div className="ip-card">
        <div className="ip-row"><div>His voice<small>Cartesia Sonic</small></div>
          <select className="ip-in" style={{ maxWidth: 200 }} value={cfg.voice} onChange={(e) => void voice.cfg({ voice: e.target.value })}>{(v.voices ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <button className="ip-chip sm" onClick={() => void voice.test()}>Hear it</button></div>
        <div className="ip-row"><div>Speed</div><Seg items={[["0.85", "Slower"], ["1", "Normal"], ["1.15", "Faster"], ["1.3", "Fast"]]} value={String(cfg.speed) as "1"} onChange={(n) => void voice.cfg({ speed: Number(n) })} /></div>
        <div className="ip-row"><div>Volume</div><input type="range" min={0} max={100} value={Math.round(cfg.volume * 100)} onChange={(e) => void voice.cfg({ volume: Number(e.target.value) / 100 })} /><span className="ip-val">{Math.round(cfg.volume * 100)}%</span></div>
      </div></div>
      <div className="ip-grp"><h4>On your PC</h4><div className="ip-card">
        <div className="ip-row"><div>Microphone<small>now: {v.mic || "—"}</small></div>{pick(cfg.mic, v.devices?.mics, (mic) => void voice.cfg({ mic }))}</div>
        <div className="ip-row"><div>Speaker<small>now: {v.speaker || "—"}</small></div>{pick(cfg.speaker, v.devices?.speakers, (speaker) => void voice.cfg({ speaker }))}</div>
        <div className="ip-row"><div>Status<small>hearing: {v.stt ?? "—"} · speaking: {v.tts ?? "—"}{v.err ? ` · ${v.err}` : ""}</small></div><span className="ip-val">{label}</span></div>
      </div></div>
    </>
  );
}

function Devices({ conn }: { conn: Conn | null }) {
  const devices = useResource(devicesRes());
  const sync = useSync();
  const [armed, twice] = useTwice();
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => { const t0 = performance.now(); api.devices().then(() => setMs(Math.round(performance.now() - t0))).catch(() => setMs(null)); }, []);
  const meId = conn?.device_id || sync.deviceId;
  const pub = usePublicAddress();
  const rows = [...(devices.data ?? [])].sort((a, b) => Number(a.revoked) - Number(b.revoked) || a.created - b.created);
  const revoke = async (d: DeviceRow) => { try { await api.revoke(d.id); toast("Revoked. Its key stops working on its next message."); void devices.refresh(); } catch (e) { toast(errText(e)); } };
  const copy = async (t: string, what: string) => { try { await navigator.clipboard.writeText(t); toast(`${what} copied.`); } catch { toast("Could not reach the clipboard."); } };
  return (
    <>
      <div className="ip-grp"><h4>Who can talk to him · {rows.filter((r) => !r.revoked).length} active</h4><div className="ip-card ip-rows">
        {rows.map((d) => {
          const me = d.id === meId;
          return (
            <div key={d.id} className="ip-row" style={{ opacity: d.revoked ? 0.45 : 1 }}>
              <span className="ip-dev" style={{ background: KIND_COLOR[d.kind] ?? "#6b7a5e" }}>{d.name[0]?.toUpperCase()}</span>
              <div>{d.name}<small>{d.kind} · paired {new Date(d.created * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {d.revoked ? "revoked" : me ? "this iPad" : ago(d.last_seen)}</small></div>
              {d.revoked ? <span className="ip-val">revoked</span> : me ? <span className="ip-tag" style={{ "--c": "var(--ne)" } as React.CSSProperties}>this device</span>
                : <button className={"ip-chip sm" + (armed === d.id ? " co" : "")} onClick={() => twice(d.id, () => void revoke(d))}>{armed === d.id ? "Sure?" : "Revoke"}</button>}
            </div>
          );
        })}
        {!devices.ready && <div className="ip-row"><span className="ip-small">Loading…</span></div>}
      </div></div>
      <div className="ip-grp"><h4>Connection</h4><div className="ip-card">
        <div className="ip-row"><div>Server<small>{conn?.host ?? "…"}</small></div><span className="ip-val">{sync.connected ? `synced${ms != null ? ` · ${ms} ms` : ""}` : "offline, retrying"}</span><button className="ip-chip sm" onClick={() => conn && void copy(conn.host, "Address")}>Copy</button>{offPublic(conn, pub) && <button className="ip-chip sm go" onClick={async () => { try { await ipc.setHost(pub); location.reload(); } catch (e) { toast(errText(e)); } }}>Use internet</button>}</div>
        <div className="ip-row"><div>Pinned certificate<small>{conn?.fp ? fmtFp(conn.fp) : "…"}</small></div><button className="ip-chip sm" onClick={() => conn && void copy(conn.fp, "Fingerprint")}>Copy</button></div>
        <div className="ip-row"><div>This device<small>{conn?.device_name ?? "…"} · forgetting needs a new code from another device to come back</small></div>
          <button className={"ip-chip sm" + (armed === "forget" ? " co" : "")} onClick={() => twice("forget", async () => { try { await ipc.unpair(); location.reload(); } catch (e) { toast(errText(e)); } })}>{armed === "forget" ? "Sure? Tap again" : "Forget"}</button></div>
      </div></div>
      <PairBox conn={conn} />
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
  const make = async () => {
    try { const r = await api.pairCode(); setCode(r.code); setUntil(Date.now() + r.expires_in * 1000); setShown(false); toast("New code. The old one is dead. Telegram was told."); } catch (e) { toast(errText(e)); }
  };
  const pub = usePublicAddress();
  const link = code && conn ? `cyph://pair?host=${pairHost(conn, pub)}&fp=${conn.fp}&code=${code}` : "";
  return (
    <div className="ip-grp"><h4>Pair a new device</h4><div className="ip-card" style={{ padding: 20, textAlign: "center" }}>
      <div className="ip-small">{code ? `valid for ${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}` : "no code yet"}</div>
      <div className={"ip-code" + (shown ? "" : " hid")}>{code ?? "· · · · · · · ·"}</div>
      <div className="ip-row2" style={{ justifyContent: "center" }}>
        <button className="ip-chip go" onClick={() => void make()}>{code ? "New code" : "Make a code"}</button>
        <button className="ip-chip" disabled={!code} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
        <button className="ip-chip" disabled={!code} onClick={async () => { try { await navigator.clipboard.writeText(link); toast("Link copied. It stays on your clipboard only."); } catch { toast("Could not reach the clipboard."); } }}>Copy link</button>
      </div>
      <p className="ip-small" style={{ marginTop: 12 }}>⚠ Treat it like a key: anyone with the link can pair until it expires. Telegram is told whenever a code is made.</p>
    </div></div>
  );
}
