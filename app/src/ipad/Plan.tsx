import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { say } from "../lib/chatStore";
import { useClock } from "../lib/clock";
import { clashes, lengthOf } from "../lib/conflicts";
import { DOW_SHORT, MONTHS, addDays, addMonths, dayNum, dow, fmtMin, isoWeek, mondayOf, monthName, monthStart, toMin } from "../lib/dates";
import { KIND_COLOR } from "../lib/day";
import { KINDS, parseQuickAdd } from "../lib/quickadd";
import { dayNote, planRange } from "../lib/resources";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { EventInput, PlanEvent } from "../lib/types";
import { errText, Icon, Seg, Sheet, transition, useTwice } from "./kit";

type View = "day" | "week" | "month" | "agenda";
type Draft = Partial<PlanEvent> & { isNew?: boolean };
const H0 = 6, H1 = 24, PX = 56;                // the grid runs 06:00 to midnight, 56 px an hour
const SNAP = 15;
const kc = (k: string) => KIND_COLOR[k] ?? "#5dff7a";
const isSeries = (e: Partial<PlanEvent>) => !!e.repeat && e.repeat !== "none";

export function Plan() {
  const { date: today, minutes } = useClock(30_000);
  const [view, setView] = useState<View>("week");
  const [sel, setSel] = useState(today);
  const [mini, setMini] = useState(monthStart(today));
  const [editing, setEditing] = useState<Draft | null>(null);
  useEffect(() => setMini(monthStart(sel)), [sel]);

  const week = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(sel), i));
  const days = view === "day" ? [sel] : week;
  const gridStart = mondayOf(monthStart(sel));
  const range = view === "month" ? { s: gridStart, n: 42 } : view === "agenda" ? { s: today, n: 14 } : { s: days[0], n: days.length };
  const main = useResource(planRange(range.s, range.n));
  const selRes = useResource(planRange(sel, 1));
  const miniRes = useResource(planRange(mondayOf(mini), 42));
  const evs = new Map<string, PlanEvent[]>();
  for (const e of main.data ?? []) evs.set(e.date, [...(evs.get(e.date) ?? []), e]);
  const selEvents = (selRes.data ?? []).filter((e) => e.date === sel).sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  const refresh = () => { void main.refresh(); void selRes.refresh(); void miniRes.refresh(); };

  const save = async (e: Draft) => {
    const body: EventInput = { title: String(e.title ?? "").trim(), date: e.date ?? sel, time: e.time || null, duration_min: e.duration_min ?? null, kind: e.kind ?? "block", notes: e.notes ?? "", project: e.project ?? "" };
    if (e.isNew && e.repeat && e.repeat !== "none") body.repeat = e.repeat;
    if (!body.title) return toast("Give it a title first.");
    try {
      // an occurrence of a repeating item carries that day's date: sending it would move the whole series' start
      const res = e.isNew || !e.id ? await api.planAdd(body) : await api.planEdit(e.id, isSeries(e) ? (({ date: _d, ...rest }) => rest)(body) : body);
      toast(res.conflicts.length ? `Saved. Clashes with ${res.conflicts.map((c) => c.title).join(", ")}.` : "Saved.");
      setEditing(null);
      refresh();
    } catch (err) { toast(errText(err)); }
  };
  const status = async (e: PlanEvent, s: "planned" | "done" | "skipped") => { try { await api.planStatus(e.id, s); setEditing(null); refresh(); } catch (err) { toast(errText(err)); } };
  const remove = async (e: PlanEvent) => { try { await api.planRemove(e.id); setEditing(null); toast("Removed."); refresh(); } catch (err) { toast(errText(err)); } };
  const move = async (e: PlanEvent, date: string, time: string) => {
    try {
      const patch: Partial<EventInput> = isSeries(e) ? { time } : { date, time };
      const res = await api.planEdit(e.id, patch);
      toast(res.conflicts.length ? `Moved to ${time}. Clashes with ${res.conflicts.map((c) => c.title).join(", ")}.` : `Moved to ${time}${!isSeries(e) && date !== e.date ? ` on ${DOW_SHORT[dow(date)].toLowerCase()} ${dayNum(date)}` : ""}.`);
      refresh();
    } catch (err) { toast(errText(err)); refresh(); }
  };

  const step = (n: number) => transition(() => setSel(view === "month" ? addMonths(sel, n) : addDays(sel, n * (view === "day" ? 1 : 7))));
  const title = view === "month" ? <>{monthName(sel)} <i>{sel.slice(0, 4)}</i></>
    : view === "day" ? <>{DOW_SHORT[dow(sel)].charAt(0) + DOW_SHORT[dow(sel)].slice(1).toLowerCase()} {dayNum(sel)} <i>{monthName(sel)}</i></>
    : view === "agenda" ? <>Next <i>two weeks</i></>
    : <>{dayNum(week[0])} – {dayNum(week[6])} <i>{monthName(week[6])}</i></>;
  const clashDay = days.find((d) => clashes(evs.get(d) ?? []).size);

  return (
    <div className="ip-page">
      <div className="ip-hd">
        <div><p>Week {isoWeek(sel)} · {sel === today ? "today" : sel < today ? "past" : "ahead"}</p><h2>{title}</h2></div>
        <div className="ip-sp" />
        <div className="ip-row2" style={{ gap: 6 }}>
          <button className="ip-round" aria-label="back" onClick={() => step(-1)}><Icon k="back" size={16} /></button>
          <button className="ip-chip sm" onClick={() => transition(() => setSel(today))}>Today</button>
          <button className="ip-round" aria-label="forward" onClick={() => step(1)}><Icon k="chev" size={16} /></button>
        </div>
        <Seg items={[["day", "Day"], ["week", "Week"], ["month", "Month"], ["agenda", "Agenda"]]} value={view} onChange={(v) => transition(() => setView(v))} />
        <button className="ip-chip go" onClick={() => setEditing({ isNew: true, date: sel, kind: "block", time: fmtMin(Math.min(22 * 60, Math.ceil((minutes + 1) / 60) * 60)), duration_min: 60 })}>+ New</button>
      </div>

      {clashDay && (
        <div className="ip-card ip-clash ip-row2" style={{ marginBottom: 14, padding: "12px 16px" }}>
          <span>⚠ Clash on {DOW_SHORT[dow(clashDay)].toLowerCase()} {dayNum(clashDay)}: {[...new Set([...clashes(evs.get(clashDay) ?? []).values()].flat())].join(", ")}</span>
          <span className="ip-sp" />
          <button className="ip-chip am sm" onClick={() => void say(`I have a clash on ${clashDay}: ${[...clashes(evs.get(clashDay) ?? []).values()].flat().join(" and ")} overlap. Can you sort it out?`).then((ok) => ok && toast("Asked Cyph to fix it."))}>Ask Cyph to fix</button>
        </div>
      )}

      <div className="ip-plan">
        <div className="ip-card" style={{ padding: view === "agenda" ? 20 : "12px 12px 0", position: "relative", minWidth: 0 }}>
          {(view === "week" || view === "day") && <Grid days={days} evs={evs} today={today} minutes={minutes} sel={sel} onDay={setSel} onOpen={setEditing} onMove={move}
            onNew={(d, t) => setEditing({ isNew: true, date: d, time: t, kind: "block", duration_min: 60 })} />}
          {view === "month" && <Month start={gridStart} sel={sel} today={today} evs={evs} onPick={(d) => setSel(d)} onOpen={(d) => transition(() => { setSel(d); setView("day"); })} />}
          {view === "agenda" && <Agenda start={today} evs={evs} today={today} onOpen={setEditing} onStatus={status} />}
        </div>
        <div className="ip-col ip-rise" style={{ gap: 14 }}>
          <div className="ip-card" style={{ padding: 14 }}>
            <div className="ip-row2" style={{ marginBottom: 8 }}>
              <b className="ip-serif" style={{ fontSize: 20 }}>{monthName(mini)} {mini.slice(0, 4)}</b><span className="ip-sp" />
              <button className="ip-round" style={{ width: 30, height: 30 }} aria-label="previous month" onClick={() => setMini(addMonths(mini, -1))}><Icon k="back" size={14} /></button>
              <button className="ip-round" style={{ width: 30, height: 30 }} aria-label="next month" onClick={() => setMini(addMonths(mini, 1))}><Icon k="chev" size={14} /></button>
            </div>
            <div className="ip-mini">
              {DOW_SHORT.map((d) => <span key={d}>{d[0]}</span>)}
              {Array.from({ length: 42 }, (_, i) => addDays(mondayOf(mini), i)).map((d) => (
                <button key={d} className={(d.slice(0, 7) !== mini.slice(0, 7) ? "out " : "") + (d === today ? "tod " : "") + (d === sel ? "sel " : "") + ((miniRes.data ?? []).some((e) => e.date === d && e.status !== "skipped") ? "has" : "")} onClick={() => transition(() => setSel(d))}>{dayNum(d)}</button>
              ))}
            </div>
          </div>
          <DayPanel date={sel} today={today} events={selEvents} onOpen={setEditing} onStatus={status} onNew={() => setEditing({ isNew: true, date: sel, kind: "block", time: "16:00", duration_min: 60 })} />
          <QuickAdd today={today} sel={sel} onDone={(d) => { setSel(d); refresh(); }} />
        </div>
      </div>

      {editing && <Editor e={editing} onChange={setEditing} onSave={save} onRemove={remove} onStatus={status} />}
    </div>
  );
}

/* ---------- the week / day grid: drag a block to move it, tap empty space to add one */
function Grid({ days, evs, today, minutes, sel, onDay, onOpen, onMove, onNew }: {
  days: string[]; evs: Map<string, PlanEvent[]>; today: string; minutes: number; sel: string;
  onDay: (d: string) => void; onOpen: (e: PlanEvent) => void; onMove: (e: PlanEvent, date: string, time: string) => void; onNew: (d: string, t: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; dmin: number; dday: number } | null>(null);
  const st = useRef<{ e: PlanEvent; x: number; y: number; moved: boolean; colW: number; pid: number } | null>(null);
  useEffect(() => {                                  // open on the morning, or on now when today is in view
    const at = days.includes(today) ? Math.max(H0 * 60, minutes - 90) : 8 * 60;
    scroller.current?.scrollTo({ top: ((at - H0 * 60) / 60) * PX });
  }, [days.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = days.length;
  const tpl = `54px repeat(${n},minmax(0,1fr))`;

  const down = (ev: React.PointerEvent, e: PlanEvent) => {
    ev.stopPropagation();
    const colW = (cols.current?.querySelector(".ip-col") as HTMLElement | null)?.offsetWidth ?? 100;
    st.current = { e, x: ev.clientX, y: ev.clientY, moved: false, colW, pid: ev.pointerId };
    (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
  };
  const moveP = (ev: React.PointerEvent) => {
    const s = st.current;
    if (!s || s.pid !== ev.pointerId) return;
    const dx = ev.clientX - s.x, dy = ev.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) < 8) return;
    s.moved = true;
    const dmin = Math.round(((dy / PX) * 60) / SNAP) * SNAP;
    const dday = n > 1 && !isSeries(s.e) ? Math.round(dx / s.colW) : 0;
    setDrag({ id: s.e.id, dmin, dday });
  };
  const up = (ev: React.PointerEvent) => {
    const s = st.current;
    st.current = null;
    if (!s || s.pid !== ev.pointerId) return;
    if (!s.moved) { onOpen(s.e); setDrag(null); return; }
    const d = drag;
    setDrag(null);
    if (!d || (!d.dmin && !d.dday)) return;
    const start = Math.max(0, Math.min(23 * 60 + 45, toMin(s.e.time!) + d.dmin));
    const i = Math.max(0, Math.min(n - 1, days.indexOf(s.e.date) + d.dday));
    void onMove(s.e, days[i], fmtMin(start));
  };
  const tapCol = (ev: React.MouseEvent, d: string) => {
    if ((ev.target as Element).closest(".ip-blk")) return;
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const m = H0 * 60 + Math.floor(((ev.clientY - r.top) / PX) * 60 / 30) * 30;
    onDay(d);
    onNew(d, fmtMin(Math.min(23 * 60, m)));
  };

  return (
    <div className="ip-week">
      <div style={{ display: "grid", gridTemplateColumns: tpl }}>
        <div className="ip-dh" />
        {days.map((d) => (
          <div key={d} role="button" tabIndex={0} className={"ip-dh" + (d === today ? " tod" : "") + (d === sel ? " sel" : "")} onClick={() => onDay(d)}>
            {DOW_SHORT[dow(d)]}<b>{dayNum(d)}</b>
            <div className="ip-allday">{(evs.get(d) ?? []).filter((e) => !e.time && e.status !== "skipped").map((e) => <button key={e.id} style={{ "--c": kc(e.kind) } as React.CSSProperties} onClick={(x) => { x.stopPropagation(); onOpen(e); }}>{e.title}</button>)}</div>
          </div>
        ))}
      </div>
      <div className="ip-wscroll" ref={scroller}>
        <div ref={cols} style={{ display: "grid", gridTemplateColumns: tpl, height: (H1 - H0) * PX, position: "relative" }}>
          <div className="ip-hrs" style={{ position: "relative" }}>{Array.from({ length: H1 - H0 }, (_, i) => <div key={i} style={{ height: PX }}>{String(H0 + i).padStart(2, "0")}:00</div>)}</div>
          {Array.from({ length: H1 - H0 }, (_, i) => <div key={"l" + i} className="ip-hline" style={{ top: i * PX, left: 54 }} />)}
          {days.map((d, di) => {
            const list = (evs.get(d) ?? []).filter((e) => e.time && e.status !== "skipped");
            const cl = clashes(list);
            // side by side when they overlap: each block gets a lane
            const lanes: { e: PlanEvent; lane: number; of: number }[] = [];
            const sorted = [...list].sort((a, b) => toMin(a.time!) - toMin(b.time!));
            const ends: number[] = [];
            for (const e of sorted) {
              const s = toMin(e.time!);
              let lane = ends.findIndex((end) => end <= s);
              if (lane < 0) lane = ends.length;
              ends[lane] = s + Math.max(15, lengthOf(e));
              lanes.push({ e, lane, of: 0 });
            }
            for (const l of lanes) l.of = Math.max(...lanes.filter((o) => toMin(o.e.time!) < toMin(l.e.time!) + Math.max(15, lengthOf(l.e)) && toMin(l.e.time!) < toMin(o.e.time!) + Math.max(15, lengthOf(o.e))).map((o) => o.lane)) + 1;
            return (
              <div key={d} className="ip-col" onClick={(ev) => tapCol(ev, d)}>
                {lanes.map(({ e, lane, of }, j) => {
                  const dr = drag?.id === e.id ? drag : null;
                  const top = ((toMin(e.time!) - H0 * 60 + (dr?.dmin ?? 0)) / 60) * PX;
                  const h = Math.max(22, (Math.max(15, lengthOf(e)) / 60) * PX - 4);
                  const w = 100 / of;
                  return (
                    <div key={e.id} role="button" tabIndex={0}
                      className={"ip-blk" + (dr ? " drag" : "") + (e.status === "done" ? " done" : "") + (cl.has(e.id) ? " clash" : "")}
                      style={{ "--c": kc(e.kind), top: top + 2, height: h, left: `calc(${lane * w}% + 4px)`, right: "auto", width: `calc(${w}% - 8px)`, transform: dr?.dday ? `translateX(calc(${dr.dday * 100}% * ${of} + ${dr.dday * 8 * of}px)) scale(1.06) rotate(-1.5deg)` : undefined, animationDelay: `${0.1 + di * 0.04 + j * 0.03}s` } as React.CSSProperties}
                      onPointerDown={(ev) => down(ev, e)} onPointerMove={moveP} onPointerUp={up} onPointerCancel={() => { st.current = null; setDrag(null); }}
                      onKeyDown={(ev) => ev.key === "Enter" && onOpen(e)}>
                      <b>{e.title}</b>{dr ? fmtMin(Math.max(0, toMin(e.time!) + dr.dmin)) : e.time}{h > 44 && e.project ? ` · ${e.project}` : ""}
                    </div>
                  );
                })}
                {d === today && minutes >= H0 * 60 && <div className="ip-nowl" style={{ top: ((minutes - H0 * 60) / 60) * PX }} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Month({ start, sel, today, evs, onPick, onOpen }: { start: string; sel: string; today: string; evs: Map<string, PlanEvent[]>; onPick: (d: string) => void; onOpen: (d: string) => void }) {
  const last = useRef({ d: "", t: 0 });
  return (
    <div className="ip-month" style={{ paddingBottom: 12 }}>
      {DOW_SHORT.map((d) => <div key={d} className="ip-mh">{d}</div>)}
      {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map((d, i) => {
        const list = (evs.get(d) ?? []).filter((e) => e.status !== "skipped");
        return (
          <button key={d} className={"ip-mc" + (d.slice(0, 7) !== sel.slice(0, 7) ? " out" : "") + (d === today ? " tod" : "") + (d === sel ? " sel" : "")} style={{ animationDelay: `${i * 0.008}s` }}
            onClick={() => { const now = Date.now(); if (last.current.d === d && now - last.current.t < 400) onOpen(d); else onPick(d); last.current = { d, t: now }; }}>
            <b>{dayNum(d)}</b>
            {list.slice(0, 3).map((e) => <i key={e.id} style={{ "--c": kc(e.kind) } as React.CSSProperties}>{e.time ? e.time + " " : ""}{e.title}</i>)}
            {list.length > 3 && <small className="ip-small">+{list.length - 3} more</small>}
          </button>
        );
      })}
      <p className="ip-small" style={{ gridColumn: "1/-1" }}>Tap a day to see it on the right. Double-tap to open it.</p>
    </div>
  );
}

function Agenda({ start, evs, today, onOpen, onStatus }: { start: string; evs: Map<string, PlanEvent[]>; today: string; onOpen: (e: PlanEvent) => void; onStatus: (e: PlanEvent, s: "planned" | "done" | "skipped") => void }) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(start, i)).filter((d) => (evs.get(d) ?? []).some((e) => e.status !== "skipped"));
  return (
    <div className="ip-agenda">
      {days.map((d) => (
        <div key={d}>
          <h4>{d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : `${DOW_SHORT[dow(d)].charAt(0) + DOW_SHORT[dow(d)].slice(1).toLowerCase()} ${dayNum(d)}`}<small>{MONTHS[Number(d.slice(5, 7)) - 1]}</small></h4>
          <div className="ip-tl ip-rows">
            {(evs.get(d) ?? []).filter((e) => e.status !== "skipped").sort((a, b) => (a.time ?? "").localeCompare(b.time ?? "")).map((e) => (
              <div key={e.id} className={"ip-ev" + (e.status === "done" ? " done" : "")} style={{ "--c": kc(e.kind) } as React.CSSProperties}>
                <time>{e.time ?? "all day"}</time>
                <button style={{ textAlign: "left", minWidth: 0 }} onClick={() => onOpen(e)}><b>{e.title}</b><small>{e.kind}{e.time ? ` · ${lengthOf(e)} min` : ""}{e.project ? ` · ${e.project}` : ""}</small></button>
                <button className={"ip-tick" + (e.status === "done" ? " on" : "")} aria-label="done" onClick={() => onStatus(e, e.status === "done" ? "planned" : "done")}>{e.status === "done" ? "✓" : ""}</button>
              </div>
            ))}
          </div>
        </div>
      ))}
      {!days.length && <div className="ip-empty">Nothing in the next two weeks.</div>}
    </div>
  );
}

/* ---------- the selected day: its items, the ritual, and notes Cyph reads */
function DayPanel({ date, today, events, onOpen, onStatus, onNew }: { date: string; today: string; events: PlanEvent[]; onOpen: (e: PlanEvent) => void; onStatus: (e: PlanEvent, s: "planned" | "done" | "skipped") => void; onNew: () => void }) {
  const note = useResource(dayNote(date));
  const [draft, setDraft] = useState<string | null>(null);
  const [want, setWant] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setDraft(null), [date]);
  const edit = (t: string) => {
    setDraft(t);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try { await api.setNote(date, t); setDraft(null); void note.refresh(); } catch (err) { toast(errText(err)); }
    }, 700);
  };
  const tell = (t: string) => { void say(`Today I want to: ${t}`).then((ok) => ok && toast("Told Cyph. He'll plan it.")); setWant(""); };
  const cl = clashes(events);
  return (
    <div className="ip-card" style={{ padding: 16 }}>
      <div className="ip-lbl">{date === today ? "Today" : `${DOW_SHORT[dow(date)].toLowerCase()} ${dayNum(date)}`}<b>{events.length} item{events.length === 1 ? "" : "s"}</b><span className="ip-sp" /><button className="ip-chip sm" onClick={onNew}>+ New</button></div>
      <div className="ip-list ip-rows">
        {events.map((e) => (
          <div key={e.id} className="ip-li" style={{ padding: "8px 2px" }}>
            <button className={"ip-tick" + (e.status === "done" ? " on" : "")} style={{ width: 26, height: 26, flex: "none" }} aria-label="done" onClick={() => onStatus(e, e.status === "done" ? "planned" : "done")}>{e.status === "done" ? "✓" : ""}</button>
            <button style={{ flex: 1, textAlign: "left", minWidth: 0 }} onClick={() => onOpen(e)}>
              <span style={{ textDecoration: e.status === "done" ? "line-through" : undefined, color: e.status === "skipped" ? "var(--dim)" : undefined }}>{e.title}</span>
              <small>{e.time ? `${e.time}–${fmtMin(toMin(e.time) + lengthOf(e))}` : "all day"} · {e.kind}{e.status === "skipped" ? " · skipped" : ""}{isSeries(e) ? ` · ${e.repeat}` : ""}</small>
            </button>
            {cl.has(e.id) ? <span className="ip-tag" style={{ "--c": "var(--co)" } as React.CSSProperties} title={`Clashes with ${cl.get(e.id)?.join(", ")}`}>clash</span> : <i style={{ width: 8, height: 8, borderRadius: 9, background: kc(e.kind), flex: "none" }} />}
          </div>
        ))}
        {!events.length && <p className="ip-small" style={{ padding: "6px 0" }}>Nothing planned. Tell Cyph what you want to do.</p>}
      </div>
      {date === today && (
        <div style={{ marginTop: 12 }}>
          <p className="ip-say" style={{ fontSize: 19, marginBottom: 8 }}>What do you want to do today?</p>
          <div className="ip-row2" style={{ gap: 6, marginBottom: 8 }}>{["Finish the build", "Physics worksheet", "Just rest", "Plan next week"].map((c) => <button key={c} className="ip-chip sm" onClick={() => tell(c)}>{c}</button>)}</div>
          <div className="ip-compose"><textarea rows={1} value={want} onChange={(e) => setWant(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (want.trim()) tell(want); } }} placeholder="tell Cyph how today should go" />
            <button className="ip-round go" disabled={!want.trim()} aria-label="tell Cyph" onClick={() => tell(want)}><Icon k="send" size={16} /></button></div>
        </div>
      )}
      <div className="ip-lbl" style={{ margin: "14px 0 4px" }}>Notes for the day<span className="ip-sp" /><span className="ip-small" style={{ letterSpacing: 0, textTransform: "none" }}>{draft !== null ? "saving…" : "Cyph reads these"}</span></div>
      <textarea className="ip-note" value={draft ?? note.data ?? ""} onChange={(e) => edit(e.target.value)} placeholder="what do you want out of this day?" />
    </div>
  );
}

function QuickAdd({ today, sel, onDone }: { today: string; sel: string; onDone: (d: string) => void }) {
  const [text, setText] = useState("");
  const preview = text.trim().length > 3 ? parseQuickAdd(text, today, sel) : [];
  const commit = async () => {
    if (!preview.length) return;
    try {
      const clash: string[] = [];
      for (const e of preview) clash.push(...(await api.planAdd(e)).conflicts.map((c) => c.title));
      toast(clash.length ? `Added. Clashes with ${[...new Set(clash)].join(", ")}.` : `Added ${preview.length} block${preview.length > 1 ? "s" : ""}.`);
      setText("");
      onDone(preview[0].date);
    } catch (err) { toast(errText(err)); }
  };
  return (
    <div className="ip-card" style={{ padding: 14 }}>
      <div className="ip-qa" style={{ border: 0, padding: 0 }}>
        <Icon k="plus" size={16} />
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void commit()} placeholder="friday afternoon: parade prep, then maths" />
        {preview.length > 0 && <button className="ip-chip go sm" onClick={() => void commit()}>Add {preview.length}</button>}
      </div>
      {preview.length > 0 && <div className="ip-prev">{preview.map((p, i) => <span key={i} className="ip-tag" style={{ "--c": "var(--ne)" } as React.CSSProperties}>{p.date.slice(5)} {p.time}–{fmtMin(toMin(p.time as string) + (p.duration_min ?? 60))} · {p.title}</span>)}</div>}
    </div>
  );
}

/* ---------- the floating edit sheet */
function Editor({ e, onChange, onSave, onRemove, onStatus }: { e: Draft; onChange: (e: Draft | null) => void; onSave: (e: Draft) => Promise<void>; onRemove: (e: PlanEvent) => Promise<void>; onStatus: (e: PlanEvent, s: "planned" | "done" | "skipped") => Promise<void> }) {
  const set = (p: Partial<PlanEvent>) => onChange({ ...e, ...p });
  const full = e as PlanEvent;
  const [armed, twice] = useTwice();
  const end = e.time && e.duration_min ? fmtMin(toMin(e.time) + e.duration_min) : "";
  return (
    <Sheet onClose={() => onChange(null)}>
      <div className="ip-lbl"><b>●</b> {e.isNew ? "New" : "Edit"}{isSeries(e) && !e.isNew ? <span className="ip-small" style={{ letterSpacing: 0, textTransform: "none" }}>· repeats {e.repeat}, edits change every one</span> : null}</div>
      <input className="ip-in ip-serif" style={{ fontSize: 26, border: 0, background: "none", padding: "0 0 8px", boxShadow: "none" }} placeholder="Title" value={e.title ?? ""} onChange={(x) => set({ title: x.target.value })} autoFocus={e.isNew} />
      <div className="ip-fld"><span>Day</span><input className="ip-in" type="date" value={e.date ?? ""} disabled={isSeries(e) && !e.isNew} onChange={(x) => set({ date: x.target.value })} /></div>
      <div className="ip-fld"><span>Start</span><input className="ip-in" type="time" value={e.time ?? ""} onChange={(x) => set({ time: x.target.value || null })} /></div>
      <div className="ip-fld"><span>Length</span>
        <div className="ip-kinds">{[15, 30, 45, 60, 90, 120].map((m) => <button key={m} className={"ip-chip sm" + (e.duration_min === m ? " on" : "")} onClick={() => set({ duration_min: m })}>{m < 60 ? `${m}m` : `${m / 60}h`}</button>)}</div>
      </div>
      {end && <div className="ip-small" style={{ textAlign: "right", paddingTop: 4 }}>until {end}</div>}
      <div className="ip-fld"><span>Kind</span><div className="ip-kinds">{KINDS.map((k) => <button key={k} className={"ip-chip sm" + ((e.kind ?? "block") === k ? " on" : "")} style={{ "--c": kc(k) } as React.CSSProperties} onClick={() => set({ kind: k })}>{k}</button>)}</div></div>
      {e.isNew && <div className="ip-fld"><span>Repeat</span><div className="ip-kinds">{[["none", "never"], ["daily", "daily"], ["weekly", "weekly"]].map(([k, n]) => <button key={k} className={"ip-chip sm" + ((e.repeat ?? "none") === k ? " on" : "")} onClick={() => set({ repeat: k })}>{n}</button>)}</div></div>}
      <div className="ip-fld"><span>Project</span><input className="ip-in" placeholder="optional" value={e.project ?? ""} onChange={(x) => set({ project: x.target.value })} /></div>
      <textarea className="ip-in" style={{ marginTop: 10, minHeight: 64 }} placeholder="Notes" value={e.notes ?? ""} onChange={(x) => set({ notes: x.target.value })} />
      {!e.isNew && (
        <div className="ip-row2" style={{ marginTop: 12, gap: 6 }}>
          <button className="ip-chip sm" onClick={() => void onStatus(full, full.status === "done" ? "planned" : "done")}>{full.status === "done" ? "Undo done" : "Mark done"}</button>
          <button className="ip-chip sm" onClick={() => void onStatus(full, full.status === "skipped" ? "planned" : "skipped")}>{full.status === "skipped" ? "Unskip" : "Skip"}</button>
        </div>
      )}
      <div className="ip-row2" style={{ marginTop: 14 }}>
        {!e.isNew && <button className={"ip-chip" + (armed === "del" ? " co" : "")} onClick={() => twice("del", () => void onRemove(full))}>{armed === "del" ? "Sure? Tap again" : "Delete"}</button>}
        <span className="ip-sp" />
        <button className="ip-chip" onClick={() => onChange(null)}>Cancel</button>
        <button className="ip-chip go" onClick={() => void onSave(e)}>Save</button>
      </div>
    </Sheet>
  );
}
