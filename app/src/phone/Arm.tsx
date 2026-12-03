/* The arm (VectorM), from the phone: the camera on top, then whatever you came to do. Tasks, quick moves and gestures
   sit on Do; joints and the gripper on Move; the numbers and the event log on Status. E-stop always stays at the bottom
   of the screen. */
import { useEffect, useRef, useState } from "react";
import { armCommand, useArm, useArmCam, watchArmCamera } from "../lib/armStore";
import type { ArmCommand } from "../lib/types";
import { Bar, I, say, Seg, Tog } from "./kit";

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
  const [tab, setTab] = useState<"do" | "move" | "status">("do");
  const [drag, setDrag] = useState<Record<number, number>>({});
  const sendT = useRef<Record<number, number>>({});
  const [goal, setGoal] = useState("");
  const logEl = useRef<HTMLDivElement>(null);
  useEffect(() => (on ? watchArmCamera() : undefined), [on]);
  useEffect(() => { logEl.current?.scrollTo({ top: logEl.current.scrollHeight }); }, [arm.log.length, tab]);

  const send = async (c: ArmCommand, quiet = false) => { const err = await armCommand(c); if (err && !quiet) say(err); return !err; };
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
  const btn = (label: string, c: ArmCommand, dis = off) => <button className="pbtn" disabled={dis} onClick={() => void send(c)}>{label}</button>;

  return (
    <>
      <Bar title="The arm" sub={`VectorM · ${on ? (s.arm_ok === false ? "reconnecting…" : s.real ? "connected" : "simulated") : "not connected"}`} />
      <div className="bd">
        {!on && (
          <div className="card" style={{ marginBottom: 12 }}>
            <p style={{ fontSize: 14, marginBottom: 6 }}>The arm is optional. He is the same Cyph with or without it.</p>
            <p className="small">Plug the VectorM into your PC and start Cyph there: it starts the arm agent by itself once paired (arm_pair.ps1). If it does not light up, the reason is in arm_agent.log.</p>
          </div>
        )}

        <div className="cam" style={{ aspectRatio: sc?.w && sc?.h ? `${sc.w} / ${sc.h}` : "4 / 3" }}>
          {live && <img src={cam.frame?.url} alt="Live view from the arm's camera" draggable={false} />}
          {!live && <div className="nosig">{!on ? "—" : cam.error ? `RELAY FAILED: ${cam.error}` : !hasCam ? "NO CAMERA ON THE AGENT" : sc?.state === "error" ? "CAMERA ERROR" : sc?.state === "opening" ? "CAMERA STARTING…" : "NO SIGNAL"}</div>}
          {live && p && <div className="box" style={{ left: `${((p.x + 1) / 2) * 100}%`, top: `${((p.y + 1) / 2) * 100}%` }}><span>{s.tracking ? "following" : "you"}{sc?.dist_cm ? ` · ${sc.dist_cm} cm` : ""}</span></div>}
          <div className="rec"><i style={{ background: live ? undefined : "var(--dim)" }} />{live ? `LIVE · ${cam.fps.toFixed(0)} fps` : "OFF"}</div>
        </div>

        <Seg items={[["do", "Do"], ["move", "Move"], ["status", "Status"]]} value={tab} onChange={setTab} />

        {tab === "do" && <>
          <div className="card" style={{ marginBottom: 12 }}>
            <div className="plbl" style={{ margin: "0 0 8px" }}>Task<span style={{ letterSpacing: 0, textTransform: "none" }}>Gemini Robotics-ER</span></div>
            {br && br.state !== "idle" ? <>
              <p className="pserif" style={{ fontSize: 22, marginBottom: 4 }}>"{br.goal}"</p>
              <div className="steps">
                <div className="d">looking through the camera</div>
                <div className={busy ? "a" : "d"}>{br.last || (busy ? "working it out…" : "finished")}</div>
                <div>{br.calls ?? 0} moves · {Math.round(br.secs ?? 0)} s{!busy && br.msg ? ` · ${br.msg}` : ""}</div>
              </div>
              {busy ? <button className="pbtn bad wide" style={{ marginTop: 10 }} onClick={() => void send({ cmd: "task_stop" })}>Stop task</button> : <p className="small" style={{ marginTop: 6, color: br.state === "done" ? "var(--ne)" : "var(--co)" }}>{br.state}</p>}
            </> : <p className="small" style={{ marginBottom: 8 }}>{!on ? "Needs the arm." : s.noarm ? "No arm plugged in." : !s.brain ? "This agent runs without tasks." : sc?.state !== "live" ? "Needs the camera live: it works by looking." : "Tell it what to do. While it runs, the camera picture goes to Google once a second."}</p>}
            {!busy && (
              <div className="qadd" style={{ marginTop: 8 }}>
                <input value={goal} maxLength={300} placeholder="pick up the red pen" disabled={!canTask} aria-label="Task for the arm" enterKeyHint="go" onChange={(e) => setGoal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void run()} />
                <button className="pbtn sm go" disabled={!canTask || goal.trim().length < 3} onClick={() => void run()}>Run</button>
              </div>
            )}
          </div>
          <div className="two" style={{ marginBottom: 12 }}>
            {btn("Home pose", { cmd: "recenter" })}
            {btn("Hey Cyph", { cmd: "wake" })}
            {btn("Pet", { cmd: "pet" })}
            {btn("Demo tour", { cmd: "demo" })}
          </div>
          <div className="plbl">Gestures</div>
          <div className="moods" style={{ marginBottom: 12 }}>{(["nod", "shake", "chomp", "flap", "wag"] as const).map((g) => <button key={g} className="pchip" disabled={off} onClick={() => void send({ cmd: "gesture", name: g })}>{g}</button>)}</div>
          <div className="plbl">Expressions</div>
          <div className="moods" style={{ marginBottom: 12 }}>
            {exps.map((e) => <button key={e.name} className={"pchip" + (s.mood === e.name ? " on" : "")} disabled={off} onClick={() => void send({ cmd: "express", name: e.name })}>{e.name}</button>)}
            {!exps.length && <span className="small">{on ? "Waiting for the agent's list…" : "They appear when the arm is connected."}</span>}
          </div>
          <div className="card list">
            <div className="it"><div><b>Follow me</b><small>{canTrack ? (p ? "It sees you." : "Camera live. Nobody in view.") : "Needs the camera on the arm."}</small></div><Tog on={!!s.tracking} disabled={!canTrack} label="Follow me" onClick={() => void send({ cmd: "track", on: !s.tracking })} /></div>
          </div>
        </>}

        {tab === "move" && <>
          <div className="plbl" style={{ marginTop: 0 }}>Mode</div>
          {on && !est ? <Seg items={[["calm", "Calm"], ["alive", "Alive"], ["manual", "Manual"]]} value={(s.mode ?? "alive") as "calm" | "alive" | "manual"} onChange={(m) => void send({ cmd: "mode", mode: m })} /> : <p className="small" style={{ marginBottom: 12 }}>{est ? "E-stop is on. Release it first." : "Not connected."}</p>}
          <div className="card" style={{ opacity: on ? 1 : 0.5, marginBottom: 12 }}>
            {JN.map((n, i) => {
              const v = drag[i] ?? J[i];
              return (
                <div className="jt" key={n}>
                  <div className="row" style={{ display: "flex", justifyContent: "space-between" }}><b style={{ color: JC[i] }}>{i + 1} {n}{(s.held ?? []).includes(n) ? " ●" : ""}</b><span>{on ? `${v.toFixed(0)}°` : "—"}</span></div>
                  <input type="range" style={{ width: "100%", accentColor: JC[i] }} min={15} max={i === 0 ? 225 : 255} step={0.5} value={v} disabled={off} aria-label={`${n} angle`}
                    onChange={(e) => joint(i, +e.target.value)} onPointerUp={(e) => release(i, +(e.target as HTMLInputElement).value)} onTouchEnd={(e) => release(i, +(e.target as HTMLInputElement).value)} />
                </div>
              );
            })}
            <p className="small">Drag to move. Limits 15°–255°.</p>
          </div>
          <div className="plbl">Gripper</div>
          <div className="two" style={{ marginBottom: 12 }}>
            {btn("Open", { cmd: "gripper", action: "open" })}
            {btn("Gentle", { cmd: "gripper", action: "close", force: "gentle" })}
            {btn("Firm", { cmd: "gripper", action: "close", force: "firm" })}
            {btn("Max", { cmd: "gripper", action: "close", force: "max" })}
          </div>
          <div className="plbl">Look</div>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 12 }}>
            <div className="pad" role="group" aria-label="Look">
              <span /><button disabled={off} aria-label="Look up" onClick={() => void send({ cmd: "look", dir: "up" })}>▲</button><span />
              <button disabled={off} aria-label="Look left" onClick={() => void send({ cmd: "look", dir: "left" })}>◀</button>
              <button disabled={off} aria-label="Look ahead" onClick={() => void send({ cmd: "look", dir: "center" })}>●</button>
              <button disabled={off} aria-label="Look right" onClick={() => void send({ cmd: "look", dir: "right" })}>▶</button>
              <span /><button disabled={off} aria-label="Look down" onClick={() => void send({ cmd: "look", dir: "down" })}>▼</button><span />
            </div>
          </div>
        </>}

        {tab === "status" && <>
          <div className="card" style={{ marginBottom: 12 }}>
            <div className="kv"><span>link</span><b className={on ? "ok" : "bad"}>{on ? `${s.backend ?? "arm"} · ${arm.agent}` : "not connected"}</b></div>
            <div className="kv"><span>mood</span><b>{on ? s.mood ?? "—" : "—"}</b></div>
            <div className="kv"><span>state rate</span><b>{on ? `${arm.hz.toFixed(1)} /s` : "—"}</b></div>
            <div className="kv"><span>agent ↔ server</span><b>{on && s.rtt_ms !== undefined ? `${Math.round(s.rtt_ms)} ms` : "—"}</b></div>
            <div className="kv"><span>motion loop</span><b>{on && s.fps ? `${Math.round(s.fps)} fps` : "—"}</b></div>
            <div className="kv"><span>dropouts</span><b className={s.resets ? "bad" : ""}>{on ? s.resets ?? 0 : "—"}</b></div>
            <div className="kv"><span>torque</span><b className={on && (s.ctrl?.torque ?? !est) ? "ok" : "bad"}>{on ? ((s.ctrl?.torque ?? !est) ? "on" : "off") : "—"}</b></div>
            <div className="kv"><span>camera</span><b>{on ? (hasCam ? `${sc?.state}${sc?.fps ? ` · ${Math.round(sc.fps)} fps` : ""}` : "none") : "—"}</b></div>
          </div>
          <div className="plbl">Events</div>
          <div className="card evlog" ref={logEl} style={{ marginBottom: 12 }}>
            {arm.log.map((e, i) => <div key={i} className={e.level}><span>{time(e.t)}</span>{e.text}</div>)}
            {!arm.log.length && <span className="small">Nothing yet.</span>}
          </div>
        </>}

        <button className={"estop" + (est ? " on" : "")} disabled={!on} onClick={() => void send({ cmd: "estop", on: !est }).then((ok) => ok && say(est ? "Released." : "E-STOP. Everything stopped."))}>
          <I k="stop" s={20} />{est ? "RELEASE E-STOP" : "E-STOP"}
        </button>
      </div>
    </>
  );
}
