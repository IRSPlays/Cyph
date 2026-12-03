/* Today, in the iPad's composition drawn for a phone: he talks first in a glowing hero (his face framed and floating, one
   line about what is on, buttons that act on it), then study as a ring, the whole day as a timeline you can tick off, a
   quick-add line, and the arm. */
import { useEffect, useRef, useState } from "react";
import type { CyphEngine } from "../face/engine";
import { api } from "../lib/api";
import { useArm } from "../lib/armStore";
import { parseMood } from "../lib/chat";
import { say as tell, useChatState } from "../lib/chatStore";
import { dayLabel, useClock } from "../lib/clock";
import { lengthOf } from "../lib/conflicts";
import { DOW_LONG, MONTHS, dow, fmtMin, toMin } from "../lib/dates";
import { KIND_COLOR, formatLeft } from "../lib/day";
import { native } from "../lib/native";
import { useNap } from "../lib/nap";
import { parseQuickAdd } from "../lib/quickadd";
import { planRange, studyToday } from "../lib/resources";
import { useResource } from "../lib/store";
import type { PlanEvent } from "../lib/types";
import { CyphCanvas } from "../ui/CyphCanvas";
import { startCall } from "./Call";
import { openChat } from "./Chat";
import { errText, Failed, Head, I, partOfDay, push, say, tab } from "./kit";

const endOf = (e: PlanEvent) => toMin(e.time as string) + Math.max(15, lengthOf(e));

export function Today() {
  const clock = useClock();
  const chat = useChatState();
  const arm = useArm();
  const plan = useResource(planRange(clock.date, 1));
  const study = useResource(studyToday());
  const [engine, setEngine] = useState<CyphEngine | null>(null);
  const napping = useNap(engine);
  const [qa, setQa] = useState("");
  const qaBox = useRef<HTMLInputElement>(null);
  const [noteOk, setNoteOk] = useState(() => !native || native.notifyState() === "granted");
  useEffect(() => { if (noteOk) return; const t = setInterval(() => setNoteOk(native?.notifyState() === "granted"), 1500); return () => clearInterval(t); }, [noteOk]);

  const events = (plan.data ?? []).filter((e) => e.date === clock.date && e.status !== "skipped").sort((a, b) => (a.time ?? "00:00").localeCompare(b.time ?? "00:00"));
  const timed = events.filter((e) => e.time);
  const cur = timed.find((e) => toMin(e.time!) <= clock.minutes && clock.minutes < endOf(e) && e.status !== "done");
  const next = timed.find((e) => toMin(e.time!) > clock.minutes && e.status !== "done");

  const last = [...chat.messages].reverse().find((m) => m.role === "cyph" && !m.streaming);
  const lastBody = last ? parseMood(last.text).body.replace(/\s+/g, " ").trim() : "";
  const fresh = last?.t ? Date.now() / 1000 - last.t < 3 * 3600 : !!last;
  const line = fresh && lastBody ? lastBody
    : cur ? `${cur.title} is on. ${formatLeft(endOf(cur) - clock.minutes)} left, then ${next ? next.title.toLowerCase() : "you're free"}.`
    : next ? `Next up: ${next.title}, in ${formatLeft(toMin(next.time!) - clock.minutes)}. Anything to sort before then?`
    : events.length ? "That's the plan done for today. Rest counts too." : "Nothing on the plan today. Want to build one together?";

  const act = async (f: () => Promise<unknown>, ok: string, undo?: () => Promise<unknown>) => {
    try { await f(); say(ok, undo ? "Undo" : undefined, undo ? () => void undo().then(() => plan.refresh()).catch((e) => say(errText(e))) : undefined); void plan.refresh(); } catch (e) { say(errText(e)); }
  };
  const pushBy = (e: PlanEvent, min: number) => act(() => api.planEdit(e.id, { time: fmtMin(Math.min(23 * 60 + 45, toMin(e.time!) + min)) }), `Pushed ${min} min.`, () => api.planEdit(e.id, { time: e.time }));
  const done = (e: PlanEvent) => act(() => api.planStatus(e.id, e.status === "done" ? "planned" : "done"), e.status === "done" ? "Back on the plan." : "Done. Nice.", () => api.planStatus(e.id, e.status === "done" ? "done" : "planned"));

  const preview = qa.trim() ? parseQuickAdd(qa, clock.date) : [];
  const addQuick = async () => {
    if (!preview.length) return;
    try {
      let clash = 0;
      const ids: string[] = [];
      for (const p of preview) { const r = await api.planAdd(p); clash += r.conflicts.length; ids.push(r.event.id); }
      say(`Added ${preview.length}${clash ? ` · ${clash} clash${clash > 1 ? "es" : ""}` : ""}.`, "Undo", () => void Promise.all(ids.map((id) => api.planRemove(id))).then(() => plan.refresh()));
      setQa("");
      qaBox.current?.blur();
      void plan.refresh();
    } catch (e) { say(errText(e)); }
  };

  const st = study.data?.stats;
  const s = arm.state;
  const armWord = !arm.present ? "Not connected" : s.estop ? "E-STOP" : s.brain?.state === "running" ? `Working · ${s.brain.goal ?? ""}` : s.mode === "manual" ? "Manual" : (s.mood ?? "resting");
  const [, mo, d] = clock.date.split("-").map(Number);

  const pct = st ? Math.round((st.reviewed_today / Math.max(1, st.reviewed_today + st.due)) * 100) : 0;
  const dueRows: [string, string][] = [
    ...(study.data?.subjects ?? []).filter((x) => x.due > 0).sort((x, y) => y.due - x.due).slice(0, 3).map((x): [string, string] => [x.name, `${x.due} card${x.due > 1 ? "s" : ""}`]),
    ...(study.data?.tests ?? []).filter((t) => t.date >= clock.date).sort((x, y) => x.date.localeCompare(y.date)).slice(0, 2).map((t): [string, string] => [t.title, t.date === clock.date ? "today" : dayLabel(t.date).toLowerCase()]),
  ].slice(0, 4);
  const nowAt = events.findIndex((e) => e.time && toMin(e.time) > clock.minutes);

  return (
    <>
      <Head small={`${DOW_LONG[dow(clock.date)]} · ${d} ${MONTHS[mo - 1]}`} right={<button className="ib" aria-label="Call Cyph" onClick={startCall}><I k="call" s={20} /></button>}>
        Good <i>{partOfDay(clock.minutes)}</i>
      </Head>
      <div className="hdchips">
        <button className="pbtn sm go" onClick={() => openChat({ talk: true })}><I k="mic" s={15} />Talk</button>
        <button className="pbtn sm" onClick={() => openChat({ photo: true })}><I k="camera" s={15} />Snap it</button>
        <button className="pbtn sm" onClick={() => qaBox.current?.focus()}><I k="plus" s={15} />Quick add</button>
        <button className="pbtn sm" onClick={startCall}><I k="call" s={15} />Call</button>
      </div>
      <div className="bd">
        {!noteOk && (
          <div className="card" style={{ borderColor: "var(--am)", display: "flex", gap: 10, alignItems: "center", padding: "10px 12px" }}>
            <I k="bell" s={18} />
            <span style={{ flex: 1, fontSize: 12.5 }}>Notifications are off, so reminders can't ring.</span>
            <button className="pbtn sm go" onClick={() => native?.askNotify()}>Allow</button>
            <button className="ib" style={{ width: 36, height: 36 }} aria-label="Notification settings" onClick={() => push({ k: "alerts" })}><I k="chev" s={16} /></button>
          </div>
        )}

        <div className={"card hero2c" + (cur ? "" : " am")}>
          <div className="top2">
            <div className="pface" onClick={() => engine?.poke()} role="img" aria-label={napping ? "Cyph, napping. Tap to boop." : "Cyph. Tap to boop."}>
              <div className="face"><CyphCanvas fill={1} max={6} onEngine={setEngine} /></div>
              {napping && <span className="md">napping</span>}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="lbl2" style={{ marginBottom: 6 }}>
                {cur ? <b>● NOW</b> : next ? <b style={{ color: "var(--am)" }}>○ NEXT</b> : <b style={{ color: "var(--dim)" }}>○ FREE</b>}
              </div>
              {cur ? <><div className="pserif" style={{ fontSize: 24, lineHeight: 1.1 }}>{cur.title}</div><div className="small">{cur.time}–{fmtMin(endOf(cur))} · {formatLeft(endOf(cur) - clock.minutes)} left</div></>
                : next ? <><div className="pserif" style={{ fontSize: 24, lineHeight: 1.1 }}>{next.title}</div><div className="small">{next.time} · in {formatLeft(toMin(next.time!) - clock.minutes)}</div></>
                : <div className="small">Nothing on right now</div>}
              {cur && <div className="pbar" style={{ marginTop: 10 }}><i style={{ width: `${Math.round(((clock.minutes - toMin(cur.time!)) / Math.max(1, endOf(cur) - toMin(cur.time!))) * 100)}%` }} /></div>}
            </div>
          </div>
          <q onClick={() => openChat()}>{line}</q>
          <div className="row">
            {cur ? <>
              <button className="pbtn sm go" disabled={chat.busy || !chat.connected} onClick={() => void tell(`Starting focus on ${cur.title} until ${fmtMin(endOf(cur))}. Keep me on it.`).then((ok) => ok && say("Told Cyph. Focus."))}>Start focus</button>
              <button className="pbtn sm" onClick={() => void pushBy(cur, 30)}>Push 30</button>
              <button className="pbtn sm" onClick={() => void done(cur)}>Done</button>
            </> : next ? <>
              <button className="pbtn sm go" onClick={() => void act(() => api.planEdit(next.id, { time: fmtMin(Math.ceil(clock.minutes / 5) * 5) }), "Starting it now.", () => api.planEdit(next.id, { time: next.time }))}>Start now</button>
              <button className="pbtn sm" onClick={() => void pushBy(next, 30)}>Push 30</button>
            </> : <>
              <button className="pbtn sm go" onClick={() => openChat({ draft: "Plan the rest of today with me" })}>Plan with Cyph</button>
            </>}
            <button className="pbtn sm" onClick={() => openChat()}>Reply</button>
          </div>
        </div>

        <button className="card" style={{ display: "block", width: "100%", textAlign: "left" }} onClick={() => tab("study")}>
          <div className="lbl2">Study today<span className="sp" />{st?.streak ? <b>{st.streak} day streak</b> : null}</div>
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <div className="ring2" style={{ ["--p" as string]: pct }}><div>{st ? `${pct}%` : "…"}<small>{st ? `${st.reviewed_today} done` : ""}</small></div></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              {dueRows.map(([a, b], i) => <div className="due2" key={i} style={i ? undefined : { borderTop: 0 }}><b>{a}</b><span>{b}</span></div>)}
              {st && !dueRows.length && <div className="due2" style={{ borderTop: 0 }}><b>Nothing due</b><span>nice</span></div>}
              {st && <div className="small" style={{ marginTop: 6 }}>{st.due} card{st.due === 1 ? "" : "s"} due</div>}
            </div>
          </div>
        </button>

        <div className="card">
          <div className="lbl2">Today<span className="sp" /><button className="pbtn sm" onClick={() => tab("plan")}>Open plan</button></div>
          <Failed error={plan.data ? "" : plan.error} retry={() => void plan.refresh()} />
          <div className="tl">
            {events.map((e, i) => {
              const isNow = e === cur;
              const past = e.status === "done";
              const c = KIND_COLOR[e.kind] ?? "#5dff7a";
              return (
                <div key={e.id}>
                  {i === nowAt && <div className="nowl2"><span>{fmtMin(clock.minutes)}</span></div>}
                  <div className={"tev" + (isNow ? " now" : "") + (past ? " done" : "")} style={{ ["--c" as string]: c, animationDelay: `${0.12 + i * 0.04}s` }} onClick={() => tab("plan")}>
                    <time>{e.time ?? "all day"}</time>
                    <div><b>{e.title}</b><small>{e.time ? `until ${fmtMin(endOf(e))}` : e.kind}{e.project ? ` · ${e.project}` : ""}</small></div>
                    <button className={"tick" + (past ? " on" : "")} aria-label={past ? `Mark ${e.title} not done` : `Mark ${e.title} done`} onClick={(ev) => { ev.stopPropagation(); void done(e); }}><I k="check" s={15} /></button>
                  </div>
                </div>
              );
            })}
            {nowAt === -1 && events.length > 0 && <div className="nowl2"><span>{fmtMin(clock.minutes)}</span></div>}
            {plan.ready && !events.length && <div className="small" style={{ padding: "8px 0" }}>Nothing planned today.</div>}
          </div>
        </div>

        <div>
          <div className="qa2">
            <I k="edit" s={16} />
            <input ref={qaBox} value={qa} onChange={(e) => setQa(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void addQuick()} placeholder="robotics fri 3pm 2h" aria-label="Add to the plan" enterKeyHint="done" />
            <button className="pbtn sm go" disabled={!preview.length} onClick={() => void addQuick()}>{preview.length > 1 ? `Add ${preview.length}` : "Add"}</button>
          </div>
          {preview.length > 0 && <div className="prev">{preview.map((p, i) => <span key={i} className="tagp">{dayLabel(p.date).toLowerCase()} {p.time ?? ""} · {p.title}</span>)}</div>}
        </div>

        <div className="stat2" style={{ marginTop: 6 }}>
          <button className="card" onClick={() => push({ k: "arm" })}>
            <div className="lbl2" style={{ marginBottom: 8 }}>Arm</div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span className={"led" + (!arm.present ? " x" : s.estop ? " r" : "")} /><b style={{ fontWeight: 500 }}>{!arm.present ? "Off" : s.estop ? "Stopped" : "Live"}</b></div>
            <div className="small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 4 }}>{armWord}</div>
          </button>
          <button className="card" onClick={() => push({ k: "tool", tool: "cards" })}>
            <div className="lbl2" style={{ marginBottom: 8 }}>Cards due</div>
            <div className="big">{st ? st.due : "–"}</div>
            <div className="small">{st ? `${st.reviewed_today} done today` : "loading…"}</div>
          </button>
        </div>
      </div>
    </>
  );
}
