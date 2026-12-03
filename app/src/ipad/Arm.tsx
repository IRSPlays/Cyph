import { useEffect, useRef, useState } from "react";
import { armCommand, useArm, useArmCam, watchArmCamera } from "../lib/armStore";
import { toast } from "../lib/toast";
import type { ArmCommand } from "../lib/types";
import { Seg, Toggle } from "./kit";

const JN = ["base", "shoulder", "elbow", "wrist", "pivot", "grabber"];
const JC = ["#2f9d8f", "#5b9fb8", "#8be37a", "#5dff7a", "#f3ecb2", "#f08a73"];
const time = (t: number) => new Date(t * 1000).toLocaleTimeString("en-GB");

export function Arm() {
  const arm = useArm();
  const cam = useArmCam();
  const s = arm.state;
  const on = arm.present;
  const est = !!s.estop;
  const J = on && s.joints?.length === 6 ? s.joints : [135, 135, 135, 135, 135, 135];
  const [drag, setDrag] = useState<Record<number, number>>({});
  const sendT = useRef<Record<number, number>>({});
  const [goal, setGoal] = useState("");
  const logEl = useRef<HTMLDivElement>(null);
  useEffect(() => (on ? watchArmCamera() : undefined), [on]);
  useEffect(() => { logEl.current?.scrollTo({ top: logEl.current.scrollHeight }); }, [arm.log.length]);

  const send = async (c: ArmCommand, quiet = false) => { const err = await armCommand(c); if (err && !quiet) toast(err); return !err; };
  const joint = (i: number, a: number) => {
    setDrag((d) => ({ ...d, [i]: a }));
    const now = Date.now();
    if (now - (sendT.current[i] ?? 0) < 90) return;            // a drag is many events: ~11 commands a second is plenty
    sendT.current[i] = now;
    void send({ cmd: "joint", index: i, angle: a }, true);
  };
  const release = (i: number, a: number) => { sendT.current[i] = Date.now(); void send({ cmd: "joint", index: i, angle: a }).then(() => setDrag((d) => Object.fromEntries(Object.entries(d).filter(([k]) => +k !== i)))); };

  const sc = s.cam;
  const hasCam = !!sc && sc.state !== "off";
  const live = !!cam.frame && Date.now() - cam.frame.at < 2500;
  const p = sc?.person;
  const br = s.brain;
  const busy = br?.state === "running";
  const canTask = on && !est && !s.noarm && !!s.brain && sc?.state === "live";
  const canTrack = on && !!s.camera;
  const off = !on || est;
  const run = async () => { const g = goal.trim(); if (g.length < 3 || busy || !canTask) return; if (await send({ cmd: "task", goal: g })) setGoal(""); };
  const exps = s.expressions ?? [];

  return (
    <div className="ip-page">
      <div className="ip-hd">
        <div><p>VectorM · {on ? (s.arm_ok === false ? "reconnecting…" : s.real ? "connected" : "simulated") : "not connected"}</p><h2>The <i>arm</i></h2></div>
        <div className="ip-sp" />
        <button className={"ip-chip" + (est ? " am" : " co")} disabled={!on} onClick={() => void send({ cmd: "estop", on: !est }).then((ok) => ok && toast(est ? "Released." : "E-STOP. Everything stopped."))}>{est ? "Release" : "E-stop"}</button>
      </div>

      {!on && (
        <div className="ip-card ip-rise" style={{ marginBottom: 16 }}>
          <div className="ip-lbl">○ Not connected</div>
          <p className="ip-say" style={{ marginBottom: 8 }}>The arm is optional. He is the same Cyph with or without it.</p>
          <p className="ip-small">Plug the VectorM into your PC and start Cyph there: it starts the arm agent by itself once the agent is paired (arm_pair.ps1). If it does not light up, the reason is in arm_agent.log.</p>
        </div>
      )}

      <div className="ip-arm ip-rise">
        <div className="ip-col" style={{ gap: 16 }}>
          <div className="ip-cam" style={{ aspectRatio: sc?.w && sc?.h ? `${sc.w} / ${sc.h}` : "4 / 3" }}>
            {live && <img src={cam.frame?.url} alt="Live view from the arm's camera" draggable={false} />}
            {!live && <div className="ip-nosig">{!on ? "—" : cam.error ? `RELAY FAILED: ${cam.error}` : !hasCam ? "NO CAMERA ON THE AGENT" : sc?.state === "error" ? "CAMERA ERROR" : sc?.state === "opening" ? "CAMERA STARTING…" : "NO SIGNAL"}</div>}
            {live && p && <div className="ip-box" style={{ left: `${((p.x + 1) / 2) * 100}%`, top: `${((p.y + 1) / 2) * 100}%` }}><span>{s.tracking ? "following" : "you"}{sc?.dist_cm ? ` · ${sc.dist_cm} cm` : ""}</span></div>}
            <div className={"ip-rec" + (live ? " on" : "")}><i />{live ? "LIVE" : "OFF"} · {hasCam ? `${sc?.w ?? "?"}×${sc?.h ?? "?"}` : "no camera"}</div>
            {live && <div className="ip-hud">{cam.fps.toFixed(1)} fps · {cam.frame?.age_ms ?? 0} ms</div>}
          </div>

          <div className={"ip-card"} style={{ opacity: on ? 1 : 0.5 }}>
            <div className="ip-lbl">Joints <span className="ip-sp" /><span className="ip-small" style={{ letterSpacing: 0, textTransform: "none" }}>drag to move · limits 15°–255°</span></div>
            {JN.map((n, i) => {
              const v = drag[i] ?? J[i];
              const cp = s.ctrl?.pos?.[i];
              return (
                <div className="ip-joint" key={n}>
                  <span style={{ color: JC[i] }}>{i + 1} {n}{(s.held ?? []).includes(n) ? " ●" : ""}</span>
                  <input type="range" min={15} max={i === 0 ? 225 : 255} step={0.5} value={v} disabled={off} aria-label={`${n} angle`} style={{ accentColor: JC[i] }}
                    onChange={(e) => joint(i, +e.target.value)} onPointerUp={(e) => release(i, +(e.target as HTMLInputElement).value)} onTouchEnd={(e) => release(i, +(e.target as HTMLInputElement).value)} />
                  <b style={{ fontWeight: 500, textAlign: "right" }}>{on ? `${v.toFixed(0)}°` : "—"}{cp !== undefined && on ? <small className="ip-small" style={{ display: "block" }}>ctrl {cp.toFixed(0)}°</small> : null}</b>
                </div>
              );
            })}
            <div className="ip-row2" style={{ marginTop: 10, gap: 6 }}>
              <span className="ip-small">Gripper</span>
              <button className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "gripper", action: "open" })}>Open</button>
              <button className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "gripper", action: "close", force: "gentle" })}>Gentle</button>
              <button className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "gripper", action: "close", force: "firm" })}>Firm</button>
              <button className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "gripper", action: "close", force: "max" })}>Max</button>
            </div>
          </div>
        </div>

        <div className="ip-col" style={{ gap: 16 }}>
          <div className="ip-card">
            <div className="ip-lbl"><b>●</b> Task<span className="ip-sp" /><span className="ip-small" style={{ letterSpacing: 0, textTransform: "none" }}>Gemini Robotics-ER</span></div>
            {br && br.state !== "idle" ? <>
              <div className="ip-say" style={{ fontSize: 26, marginBottom: 12 }}>"{br.goal}"</div>
              <div className="ip-steps ip-rows">
                <div><i>✓</i> looking through the camera</div>
                <div style={{ color: busy ? undefined : "var(--dim)" }}><i style={{ color: busy ? "var(--am)" : undefined }}>{busy ? "●" : "✓"}</i> {br.last || (busy ? "working it out…" : "finished")}</div>
                <div className="ip-small" style={{ border: 0 }}><i style={{ color: "var(--dim)" }}>○</i> {br.calls ?? 0} moves · {Math.round(br.secs ?? 0)} s{!busy && br.msg ? ` · ${br.msg}` : ""}</div>
              </div>
              <div className="ip-row2" style={{ marginTop: 12 }}>{busy ? <button className="ip-chip co" onClick={() => void send({ cmd: "task_stop" })}>Stop task</button> : <span className={"ip-tag"} style={{ "--c": br.state === "done" ? "var(--ne)" : "var(--co)" } as React.CSSProperties}>{br.state}</span>}</div>
            </> : <p className="ip-small" style={{ marginBottom: 10 }}>{!on ? "Needs the arm." : s.noarm ? "No arm plugged in." : !s.brain ? "This agent runs without tasks." : sc?.state !== "live" ? "Needs the camera live: it works by looking." : "Tell it what to do. While it runs, the camera picture goes to Google once a second. E-STOP ends it at once."}</p>}
            {!busy && <div className="ip-compose" style={{ marginTop: 10 }}>
              <textarea rows={1} value={goal} maxLength={300} placeholder="pick up the red pen" disabled={!canTask} onChange={(e) => setGoal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void run(); } }} />
              <button className="ip-chip go sm" style={{ alignSelf: "center" }} disabled={!canTask || goal.trim().length < 3} onClick={() => void run()}>Run</button>
            </div>}
          </div>

          <div className="ip-big">
            <button disabled={off} onClick={() => void send({ cmd: "recenter" })}>Home pose</button>
            <button disabled={off} onClick={() => void send({ cmd: "gesture", name: "wag" })}>Wag</button>
            <button disabled={off} onClick={() => void send({ cmd: "wake" })}>Hey Cyph</button>
            <button disabled={!on} onClick={() => void send({ cmd: busy ? "task_stop" : "stop" })}>{busy ? "Stop task" : "Stop"}</button>
          </div>

          <div className="ip-card">
            <div className="ip-row2" style={{ alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <div className="ip-lbl">Gestures</div>
                <div className="ip-row2" style={{ gap: 6 }}>
                  {(["nod", "shake", "chomp", "flap", "wag"] as const).map((g) => <button key={g} className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "gesture", name: g })}>{g}</button>)}
                  <button className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "pet" })}>pet</button>
                  <button className="ip-chip sm" disabled={off} onClick={() => void send({ cmd: "demo" })}>demo tour</button>
                </div>
              </div>
              <div className="ip-pad" role="group" aria-label="Look">
                <span /><button disabled={off} aria-label="look up" onClick={() => void send({ cmd: "look", dir: "up" })}>▲</button><span />
                <button disabled={off} aria-label="look left" onClick={() => void send({ cmd: "look", dir: "left" })}>◀</button>
                <button disabled={off} aria-label="look ahead" onClick={() => void send({ cmd: "look", dir: "center" })}>●</button>
                <button disabled={off} aria-label="look right" onClick={() => void send({ cmd: "look", dir: "right" })}>▶</button>
                <span /><button disabled={off} aria-label="look down" onClick={() => void send({ cmd: "look", dir: "down" })}>▼</button><span />
              </div>
            </div>
            <div className="ip-row" style={{ padding: "14px 0 4px", border: 0 }}>
              <div>Follow me<small>{canTrack ? (p ? "It sees you." : "Camera live. Nobody in view.") : "Needs the camera on the arm."}</small></div>
              <Toggle on={!!s.tracking} disabled={!canTrack} label="follow me" onClick={() => void send({ cmd: "track", on: !s.tracking })} />
            </div>
            <div className="ip-row2" style={{ marginTop: 8 }}>
              <span className="ip-small">Mode</span><span className="ip-sp" />
              {on && !est ? <Seg items={[["calm", "Calm"], ["alive", "Alive"], ["manual", "Manual"]]} value={(s.mode ?? "alive") as "calm" | "alive" | "manual"} onChange={(m) => void send({ cmd: "mode", mode: m })} /> : <span className="ip-small">{est ? "E-STOP" : "—"}</span>}
            </div>
          </div>

          <div className="ip-card">
            <div className="ip-lbl">Expressions<b>{exps.length || ""}</b></div>
            <div className="ip-exps">
              {exps.map((e) => <button key={e.name} className={"ip-chip sm" + (s.mood === e.name ? " on" : "")} disabled={off} onClick={() => void send({ cmd: "express", name: e.name })}>{e.name}<small className="ip-small">{e.passive ? "◦" : `${e.secs}s`}</small></button>)}
              {!exps.length && <span className="ip-small">{on ? "Waiting for the agent's list…" : "They appear when the arm is connected."}</span>}
            </div>
          </div>

          <div className="ip-card">
            <div className="ip-lbl">Telemetry</div>
            <div className="ip-kv"><span>link</span><b className={on ? "ok" : "bad"}>{on ? `${s.backend ?? "arm"} · ${arm.agent}` : "not connected"}</b></div>
            <div className="ip-kv"><span>mood</span><b>{on ? s.mood ?? "—" : "—"}</b></div>
            <div className="ip-kv"><span>state rate</span><b>{on ? `${arm.hz.toFixed(1)} /s` : "—"}</b></div>
            <div className="ip-kv"><span>agent ↔ server</span><b>{on && s.rtt_ms !== undefined ? `${Math.round(s.rtt_ms)} ms` : "—"}</b></div>
            <div className="ip-kv"><span>motion loop</span><b>{on && s.fps ? `${Math.round(s.fps)} fps` : "—"}</b></div>
            <div className="ip-kv"><span>dropouts</span><b className={s.resets ? "bad" : ""}>{on ? s.resets ?? 0 : "—"}</b></div>
            <div className="ip-kv"><span>torque</span><b className={on && (s.ctrl?.torque ?? !est) ? "ok" : "bad"}>{on ? ((s.ctrl?.torque ?? !est) ? "on" : "off") : "—"}</b></div>
            <div className="ip-kv"><span>camera</span><b>{on ? (hasCam ? `${sc?.state}${sc?.fps ? ` · ${Math.round(sc.fps)} fps` : ""}` : "none") : "—"}</b></div>
            <div className="ip-lbl" style={{ margin: "14px 0 6px" }}>Events</div>
            <div className="ip-evlog" ref={logEl}>
              {arm.log.map((e, i) => <div key={i} className={e.level}><span>{time(e.t)}</span>{e.text}</div>)}
              {!arm.log.length && <span className="ip-small">Nothing yet.</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
