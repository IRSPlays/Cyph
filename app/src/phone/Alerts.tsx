/* Notifications: whether they can ring at all, every plan reminder this phone has set (the same list the Android side
   schedules), and the switches and fixes that decide whether they arrive on a Xiaomi. */
import { useEffect, useState } from "react";
import { useClock } from "../lib/clock";
import { addDays } from "../lib/dates";
import { allAlarms, native, notifyNow, pushAlarms } from "../lib/native";
import { planRange, studyNudges } from "../lib/resources";
import { useResource } from "../lib/store";
import { Bar, Failed, I, push, say, Tog } from "./kit";

const dayOf = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
const hm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Singapore" });

export function Alerts() {
  const clock = useClock();
  const plan = useResource(planRange(clock.date, 3));
  const nudges = useResource(studyNudges());
  const [state, setState] = useState(() => native?.notifyState() ?? "denied");
  const [listen, setListen] = useState(() => native?.listenState() ?? false);
  useEffect(() => {
    const t = setInterval(() => setState(native?.notifyState() ?? "denied"), 1500);
    return () => clearInterval(t);
  }, []);
  const ok = state === "granted";
  const alarms = plan.data ? allAlarms(plan.data, nudges.data ?? []) : [];
  const label = (d: string) => (d === clock.date ? "Today" : d === addDays(clock.date, 1) ? "Tomorrow" : new Date(d + "T00:00:00+08:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }));
  let lastDay = "";

  if (!native) return <><Bar title="Notifications" /><div className="bd"><div className="empty"><span className="pserif">Android only</span>Reminders and notifications come from the Android app. This is the web version.</div></div></>;
  return (
    <>
      <Bar title="Notifications" sub={ok ? `${alarms.length} reminder${alarms.length === 1 ? "" : "s"} set` : "Off"} />
      <div className="bd">
        {!ok && (
          <div className="card" style={{ borderColor: "var(--red)", marginBottom: 12 }}>
            <p style={{ fontSize: 14, marginBottom: 4 }}>Notifications are off.</p>
            <p className="small" style={{ marginBottom: 10 }}>Nothing below can ring until you allow them. If Android won't ask again, allow them in the app's settings.</p>
            <button className="pbtn go wide" onClick={() => native!.askNotify()}><I k="bell" s={16} />Allow notifications</button>
          </div>
        )}

        <div className="card list">
          <div className="it"><div className="ic"><I k="ask" s={18} /></div><div><b>His replies when the app is closed</b><small>Reply right from the notification</small></div><Tog on={listen} disabled={!ok} label="Replies when the app is closed" onClick={() => { native!.setListen(!listen); setListen(!listen); }} /></div>
          <button className="it" disabled={!ok} onClick={() => { notifyNow("nudge", "Planner ends in 10 min", "Want me to hold the next one?", "smug", "test:nudge"); say("Sent. Check your notification shade."); }}><div className="ic" style={{ ["--c" as string]: "var(--am)" }}><I k="bell" s={18} /></div><div><b>Send a test</b><small>To check one actually arrives</small></div><span className="chev"><I k="chev" s={18} /></span></button>
        </div>

        <div className="plbl">Reminders set on this phone<button onClick={() => void (async () => { await nudges.refresh(); if (plan.data) { pushAlarms(plan.data, nudges.data ?? []); say("Reminders set again."); } })()}>Set again</button></div>
        <Failed error={plan.data ? "" : plan.error} retry={() => void plan.refresh()} />
        <div className="card list">
          {alarms.map((a) => {
            const d = dayOf(a.at);
            const head = d !== lastDay ? (lastDay = d, <div key={"h" + d} className="it" style={{ minHeight: 0, padding: "10px 14px 4px" }}><small style={{ letterSpacing: ".12em", textTransform: "uppercase" }}>{label(d)}</small></div>) : null;
            return [head, (
              <div key={a.key} className="it">
                <div className="ic" style={{ ["--c" as string]: a.kind === "nudge" ? "var(--am)" : "var(--ne)", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>{hm(a.at)}</div>
                <div><b>{a.title}</b><small>{a.text}</small></div>
              </div>
            )];
          })}
          {plan.ready && !alarms.length && <div className="empty" style={{ padding: 22 }}>Nothing with a time in the next three days.</div>}
        </div>
        <p className="small" style={{ margin: "10px 4px" }}>Ten minutes before anything with a time, and a nudge ten minutes before a long block ends when something follows it. Change times on the Plan tab; this list follows. Study nudges come from Cyph: "Mission ready" at your usual time, and a later one if the day's study is still open.</p>

        <div className="plbl">Also from Cyph</div>
        <div className="card list">
          <div className="it"><div><b>When he speaks first</b><small>Morning brief, heads-ups, evening look-ahead. They land in chat, and notify you when replies-when-closed is on.</small></div><button className="pbtn sm" onClick={() => push({ k: "settings" })}>Change</button></div>
          <div className="it"><div><b>Arm jobs</b><small>When a task finishes or fails while the app is open</small></div></div>
          <div className="it"><div><b>Lost the home link</b><small>Once per drop, after 90 seconds offline</small></div></div>
        </div>

        <div className="plbl">If they never arrive (Xiaomi)</div>
        <div className="card list">
          <button className="it" onClick={() => native!.openAutostart()}><div><b>Allow autostart</b><small>HyperOS kills alarms otherwise. Then set battery to "No restrictions".</small></div><span className="chev"><I k="chev" s={18} /></span></button>
          <button className="it" onClick={() => native!.openServiceChannel()}><div><b>Hide the "listening" line</b><small>Shown while replies-when-closed runs. Hiding it changes nothing else.</small></div><span className="chev"><I k="chev" s={18} /></span></button>
        </div>
      </div>
    </>
  );
}
