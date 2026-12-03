import { useRef, useState } from "react";
import type { CyphEngine } from "../face/engine";
import { api } from "../lib/api";
import { parseMood } from "../lib/chat";
import { say, useChatState } from "../lib/chatStore";
import { dayLabel, useClock } from "../lib/clock";
import { DOW_LONG, MONTHS, dow, fmtMin, toMin } from "../lib/dates";
import { KIND_COLOR, formatLeft } from "../lib/day";
import { lengthOf } from "../lib/conflicts";
import { useNap } from "../lib/nap";
import { parseQuickAdd } from "../lib/quickadd";
import { planRange, studyNow, studyToday } from "../lib/resources";
import { go } from "../lib/route";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { PlanEvent } from "../lib/types";
import { CyphCanvas } from "../ui/CyphCanvas";
import { errText, Icon, openCyph } from "./kit";

const endOf = (e: PlanEvent) => toMin(e.time as string) + Math.max(15, lengthOf(e));
const partOfDay = (m: number) => (m < 5 * 60 ? "night" : m < 12 * 60 ? "morning" : m < 17 * 60 ? "afternoon" : m < 21 * 60 ? "evening" : "night");

export function Home() {
  const clock = useClock();
  const chat = useChatState();
  const plan = useResource(planRange(clock.date, 1));
  const today = useResource(studyToday());
  const now = useResource(studyNow("desk"));
  const [engine, setEngine] = useState<CyphEngine | null>(null);
  const napping = useNap(engine);
  const [qa, setQa] = useState("");
  const qaBox = useRef<HTMLInputElement>(null);

  const events = (plan.data ?? []).filter((e) => e.date === clock.date && e.status !== "skipped").sort((a, b) => (a.time ?? "00:00").localeCompare(b.time ?? "00:00"));
  const timed = events.filter((e) => e.time);
  const cur = timed.find((e) => toMin(e.time!) <= clock.minutes && clock.minutes < endOf(e) && e.status !== "done");
  const next = timed.find((e) => toMin(e.time!) > clock.minutes && e.status !== "done");

  // his last words today, if any: the hero says what he said
  const last = [...chat.messages].reverse().find((m) => m.role === "cyph" && !m.streaming);
  const lastBody = last ? parseMood(last.text).body.replace(/\s+/g, " ").trim() : "";
  const fresh = last?.t ? Date.now() / 1000 - last.t < 3 * 3600 : !!last;
  const quote = fresh && lastBody
    ? (lastBody.length > 170 ? lastBody.slice(0, 168).replace(/\s\S*$/, "") + "…" : lastBody)
    : cur ? `${cur.title} is on. ${formatLeft(endOf(cur) - clock.minutes)} left, then ${next ? next.title.toLowerCase() : "you're free"}.`
    : next ? `Next up: ${next.title}, in ${formatLeft(toMin(next.time!) - clock.minutes)}. Anything to sort before then?`
    : events.length ? "That's the plan done for today. Rest counts too." : "Nothing on the plan today. Want to build one together?";

  const refresh = () => void plan.refresh();
  const act = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toast(ok); refresh(); } catch (e) { toast(errText(e)); } };
  const push = (e: PlanEvent, min: number) => act(() => api.planEdit(e.id, { time: fmtMin(Math.min(23 * 60 + 45, toMin(e.time!) + min)) }), `Pushed ${min} min.`);
  const done = (e: PlanEvent) => act(() => api.planStatus(e.id, e.status === "done" ? "planned" : "done"), e.status === "done" ? "Back on the plan." : "Done. Nice.");

  const preview = qa.trim() ? parseQuickAdd(qa, clock.date) : [];
  const addQuick = async () => {
    if (!preview.length) return;
    try {
      let clash = 0;
      for (const p of preview) clash += (await api.planAdd(p)).conflicts.length;
      toast(`Added ${preview.length}${clash ? ` · ${clash} clash${clash > 1 ? "es" : ""}, see Plan` : ""}.`);
      setQa("");
      refresh();
    } catch (e) { toast(errText(e)); }
  };

  const st = today.data?.stats;
  const pct = st ? Math.round((st.reviewed_today / Math.max(1, st.reviewed_today + st.due)) * 100) : 0;
  const dueSubs = (today.data?.subjects ?? []).filter((s) => s.due > 0).sort((a, b) => b.due - a.due);
  const tests = (today.data?.tests ?? []).filter((t) => t.date >= clock.date).sort((a, b) => a.date.localeCompare(b.date));
  const hw = now.data?.homework ?? [];
  const dueRows = [
    ...dueSubs.slice(0, 3).map((s) => [s.name, `${s.due} card${s.due > 1 ? "s" : ""}`]),
    ...tests.slice(0, 2).map((t) => [t.title, t.date === clock.date ? "today" : dayLabel(t.date).toLowerCase()]),
    ...hw.slice(0, 2).map((h) => [h.title, `due ${h.due}`]),
  ].slice(0, 5);
  const [, mo, d] = clock.date.split("-").map(Number);

  return (
    <div className="ip-page">
      <div className="ip-hd">
        <div><p>{DOW_LONG[dow(clock.date)]} · {d} {MONTHS[mo - 1]}</p><h2>Good <i>{partOfDay(clock.minutes)}</i></h2></div>
        <div className="ip-sp" />
        <button className="ip-chip" onClick={() => qaBox.current?.focus()}>+ Quick add</button>
        <button className="ip-chip go" onClick={() => openCyph()}>Talk</button>
      </div>
      <div className="ip-grid ip-home ip-rise">
        <div className={"ip-card ip-hero" + (cur ? "" : " am")}>
          <div className="ip-face" onClick={() => engine?.poke()}>
            <CyphCanvas fill={0.92} max={14} onEngine={setEngine} />
            {napping && <span className="ip-mood">napping</span>}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="ip-lbl">
              {cur ? <><b>● NOW</b> {cur.time} – {fmtMin(endOf(cur))}</> : next ? <><b style={{ color: "var(--am)" }}>○ NEXT</b> {next.time} · {next.title}</> : <b style={{ color: "var(--dim)" }}>○ FREE</b>}
            </div>
            <q onClick={() => openCyph()}>{quote}</q>
            <div className="ip-row2">
              {cur ? <>
                <button className="ip-chip go" disabled={chat.busy} onClick={() => void say(`Starting focus on ${cur.title} until ${fmtMin(endOf(cur))}. Keep me on it.`).then((ok) => ok && toast("Told Cyph. Focus."))}>Start focus</button>
                <button className="ip-chip" onClick={() => void push(cur, 30)}>Push 30 min</button>
                <button className="ip-chip" onClick={() => void done(cur)}>Done</button>
              </> : next ? <>
                <button className="ip-chip go" onClick={() => void act(() => api.planEdit(next.id, { time: fmtMin(Math.ceil(clock.minutes / 5) * 5) }), "Starting it now.")}>Start now</button>
                <button className="ip-chip" onClick={() => void push(next, 30)}>Push 30 min</button>
                <button className="ip-chip" onClick={() => go("calendar")}>Open plan</button>
              </> : <>
                <button className="ip-chip go" onClick={() => openCyph("Plan the rest of today with me")}>Plan with Cyph</button>
                <button className="ip-chip" onClick={() => qaBox.current?.focus()}>Quick add</button>
              </>}
            </div>
          </div>
        </div>

        <button className="ip-card" style={{ textAlign: "left" }} onClick={() => go("study")}>
          <div className="ip-lbl">Study today<span className="ip-sp" />{st?.streak ? <b>{st.streak} day streak</b> : null}</div>
          <div className="ip-ring" style={{ "--p": pct } as React.CSSProperties}><div>{st ? `${pct}%` : "…"}<small>{st ? `${st.reviewed_today} done` : ""}</small></div></div>
          {dueRows.map(([a, b], i) => <div className="ip-due" key={i}><b>{a}</b><span>{b}</span></div>)}
          {st && !dueRows.length && <div className="ip-due"><b>Nothing due</b><span>nice</span></div>}
          {now.data?.headline && <p className="ip-small" style={{ marginTop: 10 }}>{now.data.headline}</p>}
        </button>

        <div className="ip-card" style={{ gridColumn: "1/-1" }}>
          <div className="ip-lbl">Today<span className="ip-sp" /><button className="ip-chip sm" onClick={() => go("calendar")}>Open plan</button></div>
          <div className="ip-tl ip-rows">
            {events.map((e) => {
              const isNow = e === cur;
              const past = e.status === "done";
              const c = KIND_COLOR[e.kind] ?? "#5dff7a";
              return (
                <div key={e.id} className={"ip-ev" + (isNow ? " now" : "") + (past ? " done" : "")} style={{ "--c": c } as React.CSSProperties}>
                  <time>{e.time ?? "all day"}</time>
                  <div style={{ minWidth: 0 }}><b>{e.title}</b><small>{e.time ? `until ${fmtMin(endOf(e))}` : e.kind}{e.project ? ` · ${e.project}` : ""}</small></div>
                  <span className="ip-row2" style={{ gap: 8, flexWrap: "nowrap" }}>
                    <span className="ip-tag">{isNow ? "now" : past ? "done" : e.kind}</span>
                    <button className={"ip-tick" + (past ? " on" : "")} aria-label={past ? "mark not done" : "mark done"} onClick={() => void done(e)}>{past ? "✓" : ""}</button>
                  </span>
                </div>
              );
            })}
            {plan.ready && !events.length && <div className="ip-empty" style={{ textAlign: "left" }}>Nothing planned today.</div>}
          </div>
        </div>

        <div style={{ gridColumn: "1/-1" }}>
          <div className="ip-qa">
            <Icon k="pen" size={16} />
            <input ref={qaBox} value={qa} onChange={(e) => setQa(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void addQuick()} placeholder="plan friday afternoon: robotics then rest" aria-label="quick add" />
            {preview.length > 0 ? <button className="ip-chip go sm" onClick={() => void addQuick()}>Add {preview.length}</button> : <kbd>⌘K</kbd>}
          </div>
          {preview.length > 0 && <div className="ip-prev">{preview.map((p, i) => <span key={i} className="ip-tag" style={{ "--c": "var(--ne)" } as React.CSSProperties}>{dayLabel(p.date).toLowerCase()} {p.time} · {p.title}</span>)}</div>}
        </div>
      </div>
    </div>
  );
}
