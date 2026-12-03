/* Plan: a week strip on top (swipe it or use the arrows), the chosen day as a timeline you tick off, its notes for Cyph,
   and a quick-add line. Tap anything to edit it in a sheet; Agenda shows the next two weeks in one list. */
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { say as tell } from "../lib/chatStore";
import { useClock } from "../lib/clock";
import { clashes, lengthOf } from "../lib/conflicts";
import { DOW_SHORT, MONTHS, addDays, dayNum, dow, fmtMin, isoWeek, mondayOf, monthName, toMin } from "../lib/dates";
import { KIND_COLOR } from "../lib/day";
import { KINDS, parseQuickAdd } from "../lib/quickadd";
import { dayNote, planRange } from "../lib/resources";
import { useResource } from "../lib/store";
import type { EventInput, PlanEvent } from "../lib/types";
import { errText, Failed, Head, I, say, Seg, Sheet } from "./kit";

type Draft = Partial<PlanEvent> & { isNew?: boolean };
type St = "planned" | "done" | "skipped";
const kc = (k: string) => KIND_COLOR[k] ?? "#5dff7a";
const isSeries = (e: Partial<PlanEvent>) => !!e.repeat && e.repeat !== "none";
const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

export function Plan() {
  const { date: today, minutes } = useClock(30_000);
  const [view, setView] = useState<"day" | "agenda">("day");
  const [sel, setSel] = useState(today);
  const [editing, setEditing] = useState<Draft | null>(null);
  const week = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(sel), i));
  const wk = useResource(planRange(week[0], 7));
  const ag = useResource(planRange(today, 14));
  const res = view === "day" ? wk : ag;
  const refresh = () => { void wk.refresh(); void ag.refresh(); };

  const byDay = new Map<string, PlanEvent[]>();
  for (const e of res.data ?? []) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  const sortT = (l: PlanEvent[]) => [...l].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  const dayEvents = sortT(byDay.get(sel) ?? []);
  const cl = clashes(dayEvents.filter((e) => e.status !== "skipped"));

  const save = async (e: Draft) => {
    const body: EventInput = { title: String(e.title ?? "").trim(), date: e.date ?? sel, time: e.time || null, duration_min: e.duration_min ?? null, kind: e.kind ?? "block", notes: e.notes ?? "", project: e.project ?? "" };
    if (e.isNew && isSeries(e)) body.repeat = e.repeat;
    if (!body.title) return say("Give it a title first.");
    try {
      // an occurrence of a repeating item carries that day's date: sending it would move the whole series
      const r = e.isNew || !e.id ? await api.planAdd(body) : await api.planEdit(e.id, isSeries(e) ? (({ date: _d, ...rest }) => rest)(body) : body);
      say(r.conflicts.length ? `Saved. Clashes with ${r.conflicts.map((c) => c.title).join(", ")}.` : "Saved.");
      setEditing(null);
      if (body.date !== sel && !isSeries(e)) setSel(body.date);
      refresh();
    } catch (err) { say(errText(err)); }
  };
  const status = async (e: PlanEvent, s: St) => {
    try {
      await api.planStatus(e.id, s);
      setEditing(null);
      say(s === "done" ? "Done. Nice." : s === "skipped" ? "Skipped." : "Back on the plan.", "Undo", () => void api.planStatus(e.id, e.status as St).then(refresh));
      refresh();
    } catch (err) { say(errText(err)); }
  };
  const remove = async (e: PlanEvent) => {
    try {
      await api.planRemove(e.id);
      setEditing(null);
      // a single item can be put back; a series cannot (the server deletes every occurrence)
      if (isSeries(e)) say("Removed the series.");
      else say("Removed.", "Undo", () => void api.planAdd({ title: e.title, date: e.date, time: e.time, duration_min: e.duration_min, kind: e.kind, notes: e.notes, project: e.project }).then(refresh));
      refresh();
    } catch (err) { say(errText(err)); }
  };
  const fresh = (date = sel): Draft => ({ isNew: true, date, kind: "block", duration_min: 60, time: fmtMin(Math.min(22 * 60, date === today ? Math.ceil((minutes + 1) / 60) * 60 : 16 * 60)) });

  // swipe the week strip
  const sx = useRef<number | null>(null);
  const swipe = { onTouchStart: (e: React.TouchEvent) => { sx.current = e.touches[0].clientX; },
    onTouchEnd: (e: React.TouchEvent) => { if (sx.current === null) return; const dx = e.changedTouches[0].clientX - sx.current; sx.current = null; if (Math.abs(dx) > 50) setSel(addDays(sel, dx < 0 ? 7 : -7)); } };

  const clashLine = [...new Set([...cl.values()].flat())];
  return (
    <>
      <Head small={`Week ${isoWeek(sel)} · ${monthName(week[6])} ${week[6].slice(0, 4)}`}
        right={<>
          {sel !== today && <button className="pchip" onClick={() => setSel(today)}>Today</button>}
          <button className="ib" aria-label="New item" onClick={() => setEditing(fresh())}><I k="plus" /></button>
        </>}>
        {view === "agenda" ? <>Next <i>two weeks</i></> : sel === today ? <>Your <i>day</i></> : <>{cap(DOW_SHORT[dow(sel)])} <i>{dayNum(sel)}</i></>}
      </Head>
      <div className="bd">
        <Seg items={[["day", "Day"], ["agenda", "Agenda"]]} value={view} onChange={setView} />
        {view === "day" && <>
          <div style={{ display: "flex", gap: 4, alignItems: "center" }} {...swipe}>
            <button className="ib" style={{ width: 28 }} aria-label="Previous week" onClick={() => setSel(addDays(sel, -7))}><I k="back" s={16} /></button>
            <div className="days" style={{ flex: 1, margin: 0 }}>
              {week.map((d) => (
                <button key={d} className={(d === sel ? "on " : "") + (d === today ? "td" : "")} aria-label={`${DOW_SHORT[dow(d)]} ${dayNum(d)}`} aria-pressed={d === sel} onClick={() => setSel(d)}>
                  {DOW_SHORT[dow(d)].slice(0, 2)}<b>{dayNum(d)}</b>
                  {(byDay.get(d) ?? []).some((e) => e.status !== "skipped") && <i />}
                </button>
              ))}
            </div>
            <button className="ib" style={{ width: 28 }} aria-label="Next week" onClick={() => setSel(addDays(sel, 7))}><I k="chev" s={16} /></button>
          </div>
          <div style={{ height: 12 }} />
          <Failed error={res.data ? "" : res.error} retry={() => void res.refresh()} />
          {clashLine.length > 0 && (
            <div className="card" style={{ borderColor: "var(--am)", display: "flex", gap: 10, alignItems: "center", padding: "10px 12px", marginBottom: 10 }}>
              <span style={{ flex: 1, fontSize: 12.5 }}>⚠ {clashLine.join(" and ")} overlap.</span>
              <button className="pbtn sm" onClick={() => void tell(`On ${sel} ${clashLine.join(" and ")} overlap. Can you sort it out?`).then((ok) => ok && say("Asked Cyph to fix it."))}>Ask Cyph</button>
            </div>
          )}
          <DayList events={dayEvents} today={sel === today} minutes={minutes} clash={cl} onOpen={setEditing} onStatus={status} />
          {res.ready && !dayEvents.length && <div className="empty" style={{ padding: 24 }}><span className="pserif">Nothing yet</span>Add a block, or tell Cyph how the day should go.</div>}
          <QuickAdd today={today} sel={sel} onDone={(d) => { setSel(d); refresh(); }} />
          {sel === today && <TellCyph />}
          <DayNote date={sel} />
        </>}
        {view === "agenda" && <>
          <Failed error={res.data ? "" : res.error} retry={() => void res.refresh()} />
          {Array.from({ length: 14 }, (_, i) => addDays(today, i)).filter((d) => (byDay.get(d) ?? []).some((e) => e.status !== "skipped")).map((d) => (
            <div key={d}>
              <div className="plbl">{d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : `${cap(DOW_SHORT[dow(d)])} ${dayNum(d)} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}`}
                <button onClick={() => { setSel(d); setView("day"); }}>Open day</button></div>
              <DayList events={sortT((byDay.get(d) ?? []).filter((e) => e.status !== "skipped"))} today={false} minutes={0} clash={clashes(byDay.get(d) ?? [])} onOpen={setEditing} onStatus={status} />
            </div>
          ))}
          {res.ready && !(res.data ?? []).some((e) => e.status !== "skipped") && <div className="empty">Nothing in the next two weeks.</div>}
        </>}
      </div>
      <Editor e={editing} onChange={setEditing} onSave={save} onRemove={remove} onStatus={status} />
    </>
  );
}

function DayList({ events, today, minutes, clash, onOpen, onStatus }: { events: PlanEvent[]; today: boolean; minutes: number; clash: Map<string, string[]>; onOpen: (e: PlanEvent) => void; onStatus: (e: PlanEvent, s: St) => void }) {
  if (!events.length) return null;
  const out: React.ReactNode[] = [];
  let nowShown = !today;
  const nowl = () => <div key="now" className="nowl2"><span>{fmtMin(minutes)}</span></div>;
  events.forEach((e, i) => {
    const s = e.time ? toMin(e.time) : -1;
    const end = s + Math.max(15, lengthOf(e));
    if (!nowShown && e.time && s > minutes) { out.push(nowl()); nowShown = true; }
    const cur = today && e.time && s <= minutes && minutes < end && e.status !== "done";
    out.push(
      <div key={e.id} className={"tev" + (cur ? " now" : "") + (e.status === "done" ? " done" : "") + (clash.has(e.id) ? " clash" : "")} role="button" tabIndex={0}
        style={{ ["--c" as string]: kc(e.kind), opacity: e.status === "skipped" ? 0.45 : 1, animationDelay: `${0.06 + i * 0.04}s` }} onClick={() => onOpen(e)}>
        <time>{e.time ?? "all day"}</time>
        <div>
          <b>{e.title}</b>
          <small>{e.time && lengthOf(e) ? `until ${fmtMin(end)}` : e.kind}{e.project ? ` · ${e.project}` : ""}{isSeries(e) ? ` · ${e.repeat}` : ""}{e.status === "skipped" ? " · skipped" : ""}{clash.has(e.id) ? " · clash" : ""}</small>
        </div>
        <button className={"tick" + (e.status === "done" ? " on" : "")} aria-label={e.status === "done" ? `Mark ${e.title} not done` : `Mark ${e.title} done`} onClick={(ev) => { ev.stopPropagation(); onStatus(e, e.status === "done" ? "planned" : "done"); }}><I k="check" s={15} /></button>
      </div>,
    );
  });
  if (!nowShown) out.push(nowl());
  return <div className="card" style={{ padding: "14px 12px 10px 14px" }}><div className="tl">{out}</div></div>;
}

function QuickAdd({ today, sel, onDone }: { today: string; sel: string; onDone: (d: string) => void }) {
  const [text, setText] = useState("");
  const preview = text.trim().length > 2 ? parseQuickAdd(text, today, sel) : [];
  const commit = async () => {
    if (!preview.length) return;
    try {
      const clash: string[] = [];
      const ids: string[] = [];
      for (const e of preview) { const r = await api.planAdd(e); clash.push(...r.conflicts.map((c) => c.title)); ids.push(r.event.id); }
      say(clash.length ? `Added. Clashes with ${[...new Set(clash)].join(", ")}.` : `Added ${preview.length}.`, "Undo", () => void Promise.all(ids.map((id) => api.planRemove(id))).then(() => onDone(preview[0].date)));
      setText("");
      onDone(preview[0].date);
    } catch (err) { say(errText(err)); }
  };
  return (
    <>
      <div className="qadd" style={{ marginTop: 14 }}>
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void commit()} placeholder="parade prep fri 3pm, then maths" aria-label="Quick add" enterKeyHint="done" />
        <button className="pbtn sm go" disabled={!preview.length} onClick={() => void commit()}>{preview.length > 1 ? `Add ${preview.length}` : "Add"}</button>
      </div>
      {preview.length > 0 && <div className="prev">{preview.map((p, i) => <span key={i} className="tagp">{p.date.slice(5)} {p.time ?? "all day"}{p.time && p.duration_min ? `–${fmtMin(toMin(p.time) + p.duration_min)}` : ""} · {p.title}</span>)}</div>}
    </>
  );
}

function TellCyph() {
  const [want, setWant] = useState("");
  const go = (t: string) => { void tell(`Today I want to: ${t}`).then((ok) => ok && say("Told Cyph. He'll plan it.")); setWant(""); };
  return (
    <>
      <div className="plbl">Tell Cyph how today should go</div>
      <div className="pchips" style={{ marginBottom: 8 }}>{["Finish the build", "Homework first", "Just rest", "Plan next week"].map((c) => <button key={c} className="pchip" onClick={() => go(c)}>{c}</button>)}</div>
      <div className="qadd">
        <input value={want} onChange={(e) => setWant(e.target.value)} onKeyDown={(e) => e.key === "Enter" && want.trim() && go(want)} placeholder="what do you want out of today?" aria-label="Tell Cyph what you want today" enterKeyHint="send" />
        <button className="pbtn sm" disabled={!want.trim()} onClick={() => go(want)}>Tell</button>
      </div>
    </>
  );
}

function DayNote({ date }: { date: string }) {
  const note = useResource(dayNote(date));
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setDraft(null), [date]);
  const edit = (t: string) => {
    setDraft(t);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => { try { await api.setNote(date, t); setDraft(null); void note.refresh(); } catch (err) { say(errText(err)); } }, 700);
  };
  return (
    <>
      <div className="plbl">Notes for the day<span style={{ letterSpacing: 0, textTransform: "none" }}>{draft !== null ? "saving…" : "Cyph reads these"}</span></div>
      <textarea className="inp daynote" value={draft ?? note.data ?? ""} onChange={(e) => edit(e.target.value)} placeholder="what do you want out of this day?" aria-label="Notes for the day" />
    </>
  );
}

function Editor({ e, onChange, onSave, onRemove, onStatus }: { e: Draft | null; onChange: (e: Draft | null) => void; onSave: (e: Draft) => Promise<void>; onRemove: (e: PlanEvent) => Promise<void>; onStatus: (e: PlanEvent, s: St) => Promise<void> }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const last = useRef<Draft | null>(null);
  if (e) last.current = e;
  const d = e ?? last.current ?? {};
  useEffect(() => setArmed(false), [e?.id, e?.isNew]);
  const set = (p: Partial<PlanEvent>) => onChange({ ...d, ...p });
  const full = d as PlanEvent;
  const end = d.time && d.duration_min ? fmtMin(toMin(d.time) + d.duration_min) : "";
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } finally { setBusy(false); } };
  return (
    <Sheet open={!!e} onClose={() => onChange(null)} title={d.isNew ? "New" : "Edit"}>
      {isSeries(d) && !d.isNew && <p className="small" style={{ marginTop: -6, marginBottom: 10 }}>Repeats {d.repeat}. Changes apply to every one.</p>}
      <label className="f"><span>Title</span><input className="inp" value={d.title ?? ""} placeholder="What is it?" onChange={(x) => set({ title: x.target.value })} /></label>
      <div className="two">
        <label className="f"><span>Day</span><input className="inp" type="date" value={d.date ?? ""} disabled={isSeries(d) && !d.isNew} onChange={(x) => set({ date: x.target.value })} /></label>
        <label className="f"><span>Start</span><input className="inp" type="time" value={d.time ?? ""} onChange={(x) => set({ time: x.target.value || null })} /></label>
      </div>
      <div className="f"><span>Length{end ? ` · until ${end}` : ""}</span>
        <div className="kinds">{[15, 30, 45, 60, 90, 120].map((m) => <button key={m} className={d.duration_min === m ? "on" : ""} style={{ ["--c" as string]: "var(--ne)" }} onClick={() => set({ duration_min: m })}>{m < 60 ? `${m}m` : `${m / 60}h`}</button>)}</div>
      </div>
      <div className="f"><span>Kind</span><div className="kinds">{KINDS.map((k) => <button key={k} className={(d.kind ?? "block") === k ? "on" : ""} style={{ ["--c" as string]: kc(k) }} onClick={() => set({ kind: k })}><i />{k}</button>)}</div></div>
      {d.isNew && <div className="f"><span>Repeat</span><div className="kinds">{[["none", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]].map(([k, n]) => <button key={k} className={(d.repeat ?? "none") === k ? "on" : ""} style={{ ["--c" as string]: "var(--bl)" }} onClick={() => set({ repeat: k })}>{n}</button>)}</div></div>}
      <label className="f"><span>Project</span><input className="inp" placeholder="optional" value={d.project ?? ""} onChange={(x) => set({ project: x.target.value })} /></label>
      <label className="f"><span>Notes</span><textarea className="inp" style={{ minHeight: 70 }} placeholder="optional" value={d.notes ?? ""} onChange={(x) => set({ notes: x.target.value })} /></label>
      {!d.isNew && (
        <div className="two" style={{ marginBottom: 10 }}>
          <button className="pbtn" disabled={busy} onClick={() => void run(() => onStatus(full, full.status === "done" ? "planned" : "done"))}><I k="check" s={16} />{full.status === "done" ? "Not done" : "Done"}</button>
          <button className="pbtn" disabled={busy} onClick={() => void run(() => onStatus(full, full.status === "skipped" ? "planned" : "skipped"))}>{full.status === "skipped" ? "Unskip" : "Skip"}</button>
        </div>
      )}
      <div className="two">
        {d.isNew ? <button className="pbtn" onClick={() => onChange(null)}>Cancel</button>
          : <button className="pbtn bad" disabled={busy} onClick={() => (armed ? void run(() => onRemove(full)) : setArmed(true))}><I k="trash" s={16} />{armed ? (isSeries(d) ? "Delete all?" : "Sure?") : "Delete"}</button>}
        <button className="pbtn go" disabled={busy || !String(d.title ?? "").trim()} onClick={() => void run(() => onSave(d))}>Save</button>
      </div>
    </Sheet>
  );
}
