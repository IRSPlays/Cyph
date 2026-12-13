/* Study on the phone. The tab is a hub: today's session (the same one as the PC and iPad, marked "phone"), cards due,
   weak topics, tests coming, and every tool. Cards are a phone-native deck you flip with your thumb. The deep tools
   (session runner, debrief, inbox, library, notes, tutor, practice, ask, notebook, board) are the iPad's study
   components, stacked into one column; they share its server calls and behave the same. */
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { studyDue, studyNow, studyToday } from "../lib/resources";
import { useResource } from "../lib/store";
import type { SessionView, StudyCard } from "../lib/types";
import { Board, Notebooks } from "../ipad/study/Ink";
import { AskCyph } from "../ipad/study/Lesson";
import { Cards as IpCards, Inbox, Library, Notes, Practice, Tutor } from "../ipad/study/Parts";
import { Debrief, DEVICE, NowPane, Runner, setStudyDevice } from "../ipad/study/Session";
import { Bar, errText, Failed, Head, I, push, Rich, say, Sheet } from "./kit";
import "../ipad/ipad.css";
import "katex/dist/katex.min.css";

setStudyDevice("phone");

type ToolK = "session" | "debrief" | "inbox" | "library" | "notes" | "cards" | "manage" | "ask" | "tutor" | "practice" | "notebook" | "board";
const TOOLS: [ToolK, string, string, string][] = [
  ["cards", "Cards", "cards", "var(--ne)"], ["practice", "Practice", "practice", "var(--am)"], ["tutor", "Tutor", "tutor", "var(--bl)"],
  ["ask", "Ask Cyph", "ask", "var(--ne)"], ["notes", "Notes", "notes", "var(--cr)"], ["library", "Library", "library", "var(--bl)"],
  ["inbox", "Inbox", "inbox", "var(--am)"], ["notebook", "Notebook", "ink", "var(--cr)"], ["board", "Board", "board", "var(--vi, #b79df0)"],
];
const NAME: Record<ToolK, string> = { session: "Session", debrief: "Debrief", inbox: "Inbox", library: "Library", notes: "Notes", cards: "Cards", manage: "All cards", ask: "Ask Cyph", tutor: "Tutor", practice: "Practice", notebook: "Notebook", board: "Board" };
const SUBJECTED: ToolK[] = ["notes", "cards", "manage", "ask", "tutor", "practice", "notebook", "board", "library"];
const SWATCH = ["#5dff7a", "#d9984a", "#5b9fb8", "#f08a73", "#b79df0", "#2f9d8f", "#f3ecb2"];

/* the session that is open survives leaving the tool screen */
let openSession: SessionView | null = null;
let pendingTopic: string | undefined;

export function Study() {
  const today = useResource(studyToday());
  const now = useResource(studyNow(DEVICE));
  const [adding, setAdding] = useState(false);
  const t = today.data;
  const d = now.data;
  const subjects = t?.subjects ?? [];
  const tool = (k: ToolK, subject?: string) => push({ k: "tool", tool: k, subject });
  const start = async (kind = "") => { try { openSession = await api.studyStart(DEVICE, kind); tool("session"); } catch (e) { say(errText(e)); } };
  const resume = async (id: string) => { try { openSession = await api.studySession(id); tool("session"); } catch (e) { say(errText(e)); } };
  const tests = (t?.tests ?? []).filter((x) => x.date >= new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);

  return (
    <>
      <Head small={t ? `${t.stats.due} due · ${t.stats.streak}-day streak` : "Study"}>Study <i>today</i></Head>
      <div className="bd">
        <Failed error={now.data ? "" : now.error} retry={() => void now.refresh()} />
        <div className="card sess" style={{ marginBottom: 12 }}>
          <div className="small">{d?.state === "open" ? "Open session" : d?.state === "done" ? "Done for today" : d?.kind ? d.kind : "Today's session"}</div>
          <div className="big pserif" style={{ fontSize: 30 }}>{d?.state === "ready" && d.minutes ? `${d.minutes} minutes` : d?.state === "done" ? "That's today" : d?.state === "open" ? "Pick it back up" : d?.state === "empty" ? "Nothing yet" : now.ready ? "All clear" : "…"}</div>
          <p className="small" style={{ marginBottom: 10 }}>{d?.headline || (d?.state === "empty" ? "Add notes or a test and he'll build sessions from them." : "")}</p>
          {d?.steps?.length ? <div className="steps" style={{ marginBottom: 10 }}>{d.steps.slice(0, 4).map((s, i) => <div key={i}>{s.label} · {s.min} min</div>)}</div> : null}
          <div className="two">
            {d?.state === "open" && d.session
              ? <button className="pbtn go" onClick={() => void resume(d.session!)}>Continue{d.session_device && d.session_device !== DEVICE ? ` (${d.session_device === "desk" ? "iPad" : d.session_device})` : ""}</button>
              : <button className="pbtn go" disabled={d?.state === "empty"} onClick={() => void start(d?.state === "done" ? "more" : d?.kind ?? "")}>{d?.state === "done" ? "A bit more" : "Start"}</button>}
            <button className="pbtn" onClick={() => tool("debrief")}>{d?.debrief.done ? "Debrief ✓" : "Debrief"}</button>
          </div>
        </div>

        <div className="duo">
          <button className="card" onClick={() => tool("cards")}>
            <div className="small">Cards due</div>
            <div className="big">{t ? t.stats.due : "–"}</div>
            <div className="small">{t ? `${t.stats.reviewed_today} done today` : "loading…"}</div>
          </button>
          <button className="card" onClick={() => tool("inbox")}>
            <div className="small">Inbox</div>
            <div className="big">{d ? d.inbox.today : "–"}</div>
            <div className="small">{d ? (d.inbox.reading ? `${d.inbox.reading} still reading` : "filed today") : "loading…"}</div>
          </button>
        </div>

        <div className="plbl">Tools</div>
        <div className="tools">
          {TOOLS.map(([k, n, ic, c]) => (
            <button key={k} style={{ ["--c" as string]: c }} onClick={() => tool(k)}>
              <I k={ic} />
              <span><b>{n}</b><small>{k === "cards" && t?.stats.due ? `${t.stats.due} due` : k === "inbox" && d?.inbox.today ? `${d.inbox.today} today` : ""}</small></span>
            </button>
          ))}
        </div>

        {(d?.weak.length ?? 0) > 0 && <>
          <div className="plbl">Weak spots<button onClick={() => tool("library")}>Library</button></div>
          <div className="card list">
            {d!.weak.slice(0, 4).map((w) => (
              <button key={w.id} className="it" onClick={() => void start("weak")}>
                <div><b>{w.name}</b><small>{w.subject} · {w.label}{w.test ? ` · ${w.test}` : ""}</small></div>
                <span className="small">{w.score != null ? `${Math.round(w.score * 100)}%` : "new"}</span>
              </button>
            ))}
          </div>
        </>}

        {tests.length > 0 && <>
          <div className="plbl">Tests coming</div>
          <div className="card list">{tests.map((x) => <div key={x.id} className="it"><div><b>{x.title}</b><small>{subjects.find((s) => s.id === x.subject_id)?.name ?? ""} · {x.date}{x.blocks.length ? ` · ${x.blocks.length} revision blocks planned` : ""}</small></div></div>)}</div>
        </>}

        <div className="plbl">Subjects<button onClick={() => setAdding(true)}>+ Add</button></div>
        <div className="card list">
          {subjects.map((s) => (
            <button key={s.id} className="it" onClick={() => tool("cards", s.id)}>
              <div className="ic" style={{ ["--c" as string]: s.color }}><i style={{ width: 10, height: 10, borderRadius: 9, background: s.color }} /></div>
              <div><b>{s.name}</b><small>{s.due} due · {s.approved} cards{s.drafts ? ` · ${s.drafts} drafts` : ""}</small></div>
              <span className="chev"><I k="chev" s={18} /></span>
            </button>
          ))}
          {today.ready && !subjects.length && <div className="empty" style={{ padding: 20 }}>No subjects yet.</div>}
        </div>
      </div>
      <AddSubject open={adding} onClose={() => setAdding(false)} onMade={() => { setAdding(false); void today.refresh(); }} />
    </>
  );
}

function AddSubject({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: () => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(SWATCH[0]);
  const make = async () => { try { const s = await api.studyAddSubject(name.trim(), color); say(`${s.name} added.`); setName(""); onMade(); } catch (e) { say(errText(e)); } };
  return (
    <Sheet open={open} onClose={onClose} title="New subject">
      <input className="inp" placeholder="Chemistry" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && void make()} aria-label="Subject name" />
      <div style={{ display: "flex", gap: 10, margin: "14px 2px" }}>{SWATCH.map((c) => <button key={c} aria-label={"colour " + c} aria-pressed={c === color} onClick={() => setColor(c)} style={{ width: 34, height: 34, borderRadius: "50%", background: c, boxShadow: c === color ? "0 0 0 3px var(--pn),0 0 0 5px " + c : "none" }} />)}</div>
      <button className="pbtn go wide" disabled={!name.trim()} onClick={() => void make()}>Add</button>
    </Sheet>
  );
}

/* ---------- one tool, full screen */
export function Tool({ tool, subject: initial }: { tool: string; subject?: string }) {
  const k = tool as ToolK;
  const today = useResource(studyToday());
  const [subj, setSubj] = useState<string | undefined>(initial);
  const [sess, setSess] = useState<SessionView | null>(openSession);
  const [topic, setTopic] = useState<string | undefined>(() => { const t = pendingTopic; pendingTopic = undefined; return t; });
  const [note, setNote] = useState<string | undefined>(undefined);
  useEffect(() => { openSession = sess; }, [sess]);
  const subjects = today.data?.subjects ?? [];
  const cur = subjects.find((s) => s.id === subj);
  const go = (to: "debrief" | "inbox" | "library", t?: string) => { if (to === "library") pendingTopic = t; push({ k: "tool", tool: to }); };
  const start = async (kind = "", t?: string) => { try { setSess(await api.studyStart(DEVICE, kind, t)); if (k !== "session") push({ k: "tool", tool: "session" }); } catch (e) { say(errText(e)); } };

  const body = (() => {
    switch (k) {
      case "session": return sess
        ? <Runner view={sess} onView={setSess} onExit={() => { setSess(null); openSession = null; history.back(); }} onMore={() => void start("more")} go={go} />
        : <NowPane start={(kind, t) => void start(kind, t)} resume={(id) => void api.studySession(id).then(setSess).catch((e) => say(errText(e)))} go={go} />;
      case "debrief": return <Debrief done={() => history.back()} />;
      case "inbox": return <Inbox subjects={subjects} />;
      case "library": return <Library open={topic} setOpen={setTopic} start={(kind, t) => void start(kind, t)} subject={subj} />;
      case "notes": return <Notes subject={subj} subjects={subjects} openId={note} setOpenId={setNote} />;
      case "manage": return <IpCards subject={subj} today={today.data} />;
      case "ask": return <AskCyph key={subj ?? "all"} subject={cur?.name} title={cur ? `Ask Cyph · ${cur.name}` : "Ask Cyph"} suggest={[...(today.data?.weak ?? []).filter((w) => !subj || w.subject_id === subj).slice(0, 2).map((w) => `Show me ${w.name}`), "How do I remember what I just learned?"]} />;
      case "tutor": return <Tutor subject={subj} />;
      case "practice": return <Practice subject={subj} subjects={subjects} setSubject={setSubj} />;
      case "notebook": return <Notebooks key={subj ?? "all"} subject={subj} />;
      case "board": return <Board key={subj ?? "all"} subject={subj} />;
      default: return null;
    }
  })();

  return (
    <>
      <Bar title={NAME[k] ?? tool} sub={SUBJECTED.includes(k) ? (cur ? cur.name : "All subjects") : "Study"}>
        {k === "cards" && <button className="ib" aria-label="All cards and drafts" onClick={() => push({ k: "tool", tool: "manage", subject: subj })}><I k="dots" /></button>}
      </Bar>
      <div className="bd">
        {SUBJECTED.includes(k) && subjects.length > 0 && (
          <div className="pchips" style={{ marginBottom: 12 }}>
            <button className={"pchip" + (subj === undefined ? " on" : "")} onClick={() => setSubj(undefined)}>All</button>
            {subjects.map((s) => <button key={s.id} className={"pchip" + (s.id === subj ? " on" : "")} style={{ ["--c" as string]: s.color }} onClick={() => setSubj(s.id)}><i />{s.name}{k === "cards" && s.due ? ` · ${s.due}` : ""}</button>)}
          </div>
        )}
        {k === "cards" ? <Deck key={subj ?? "all"} subject={subj} /> : <div className="ip ph-emb">{body}</div>}
      </div>
    </>
  );
}

/* ---------- the phone's own review deck: tap to flip, then grade with your thumb */
function Deck({ subject }: { subject?: string }) {
  const due = useResource(studyDue(subject));
  const [i, setI] = useState(0);
  const [flip, setFlip] = useState(false);
  const [done, setDone] = useState<{ again: number; hard: number; good: number }>({ again: 0, hard: 0, good: 0 });
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<StudyCard[] | null>(null);
  // keep the deck steady while you review: the resource refreshes after every grade
  useEffect(() => { if (due.data && snapshot === null) setSnapshot(due.data); }, [due.data, snapshot]);
  const cards = snapshot ?? [];
  const c = cards[i];
  const grade = async (g: 0 | 1 | 2) => {
    if (!c || busy) return;
    setBusy(true);
    try {
      await api.studyReview(c.id, (g + 1) as 1 | 2 | 3);
      setDone((d) => ({ again: d.again + (g === 0 ? 1 : 0), hard: d.hard + (g === 1 ? 1 : 0), good: d.good + (g === 2 ? 1 : 0) }));
      setFlip(false);
      setI(i + 1);
    } catch (e) { say(errText(e)); } finally { setBusy(false); }
  };
  if (!snapshot) return due.error ? <Failed error={due.error} retry={() => void due.refresh()} /> : <div className="empty"><span className="spin" /></div>;
  if (!c) {
    const n = done.again + done.hard + done.good;
    return (
      <div className="empty">
        <span className="pserif">{n ? "Deck done" : "Nothing due"}</span>
        {n ? `${n} reviewed · ${done.good} good, ${done.hard} hard, ${done.again} again.` : "Come back later, or add cards from your notes."}
        <div className="two" style={{ marginTop: 16 }}>
          <button className="pbtn" onClick={() => { setSnapshot(null); setI(0); void due.refresh(); }}>Check again</button>
          <button className="pbtn" onClick={() => push({ k: "tool", tool: "manage", subject })}>All cards</button>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="small" style={{ display: "flex", justifyContent: "space-between", margin: "0 4px" }}><span>{i + 1} of {cards.length}</span><span>{c.topic ?? ""}</span></div>
      <div className="pbar" style={{ margin: "8px 0 4px" }}><i style={{ width: `${(i / cards.length) * 100}%` }} /></div>
      <div className={"fc3" + (flip ? " flip" : "")} role="button" tabIndex={0} aria-label={flip ? "Card answer. Tap to see the question." : "Card question. Tap to see the answer."} onClick={() => setFlip(!flip)}>
        <div className="in">
          <div className="fa"><small>Question</small><div className="txt"><Rich text={c.front} /></div><em>tap to flip</em></div>
          <div className="fa bk"><small>Answer</small><div className="txt" style={{ fontSize: 20 }}><Rich text={c.back} /></div><em>how well did you know it?</em></div>
        </div>
      </div>
      {flip ? (
        <div className="grade">
          <button disabled={busy} onClick={() => void grade(0)}>Again<small>see it soon</small></button>
          <button disabled={busy} onClick={() => void grade(1)}>Hard<small>a bit later</small></button>
          <button disabled={busy} onClick={() => void grade(2)}>Good<small>knew it</small></button>
        </div>
      ) : <button className="pbtn wide go" onClick={() => setFlip(true)}>Show answer</button>}
    </>
  );
}
