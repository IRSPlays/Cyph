/* Study on the phone: the same four places as the iPad (Today, Tutor, Notes, Practice), with every tool inside the place it
   belongs to. The Tutor and a board open as their own pages. Cards are a phone-native deck you flip with your thumb. The
   deep tools (session runner, debrief, inbox, library, notes, practice, ask, notebook) are the iPad's study components,
   stacked into one column; they share its server calls and behave the same. */
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { pictureCheck, studyChecks, studyDrafts, studyDue, studyNow, studyToday } from "../lib/resources";
import { invalidate, useResource } from "../lib/store";
import { checkLine, localDay, QUIET, shelf } from "../lib/notesCheck";
import { comeBack, missionCopy, phoneNowAndLater, phoneStartKind } from "../lib/study3";
import { useCheck } from "../lib/useNotesCheck";
import type { NotesPage, SessionView, StudyCard, StudyToday } from "../lib/types";
import { CardImage } from "../study3/CardImage";
import { CyphSays, type Reply } from "../study3/CyphSays";
import { InboxCard } from "../study3/InboxCard";
import { MissionPath } from "../study3/MissionPath";
import { StuckCards } from "../study3/StuckCards";
import { Triage } from "../study3/Triage";
import { PictureCheck } from "../study3/PictureCheck";
import { Unfiled } from "../study3/Unfiled";
import { Mistakes } from "../study3/Mistakes";
import { RootBox } from "../study3/RootBox";
import { WeakSpots } from "../study3/WeakSpots";
import { Threads, TutorCard } from "../study3/Tutor";
import { Notebooks } from "../ipad/study/Ink";
import { Shelf } from "../ipad/study/Shelf";
import { AskCyph } from "../ipad/study/Lesson";
import { Cards as IpCards, Inbox, Library, Notes, Practice } from "../ipad/study/Parts";
import { Debrief, DEVICE, NowPane, Runner, setStudyDevice } from "../ipad/study/Session";
import { Bar, errText, Failed, Head, I, push, Rich, say, Sheet } from "./kit";
import "../ipad/ipad.css";
import "./study3.css";
import "katex/dist/katex.min.css";

setStudyDevice("phone");

type ToolK = "session" | "debrief" | "inbox" | "library" | "notes" | "cards" | "manage" | "ask" | "practice" | "notebook" | "board";
type ToolRow = [k: ToolK, name: string, icon: string, colour: string];
const NOTE_TOOLS: ToolRow[] = [
  ["notebook", "Notebook", "ink", "var(--cr)"], ["board", "Boards", "board", "var(--vi, #b79df0)"], ["notes", "All notes", "notes", "var(--cr)"],
  ["library", "Library", "library", "var(--bl)"], ["inbox", "Inbox", "inbox", "var(--am)"],
];
const PRACTICE_TOOLS: ToolRow[] = [["cards", "Cards", "cards", "var(--ne)"], ["manage", "All cards", "library", "var(--bl)"], ["practice", "Past papers", "practice", "var(--am)"]];
const NAME: Record<ToolK, string> = { session: "Session", debrief: "Debrief", inbox: "Inbox", library: "Library", notes: "Notes", cards: "Cards", manage: "All cards", ask: "Teach me a topic", practice: "Past papers", notebook: "Notebook", board: "Boards" };
const SUBJECTED: ToolK[] = ["notes", "cards", "manage", "ask", "practice", "notebook", "board", "library"];
const SWATCH = ["#5dff7a", "#d9984a", "#5b9fb8", "#f08a73", "#b79df0", "#2f9d8f", "#f3ecb2"];

/* the session that is open survives leaving the tool screen */
let openSession: SessionView | null = null;
let pendingTopic: string | undefined;

type Place = "today" | "tutor" | "notes" | "practice";
const PLACES: [Place, string][] = [["today", "Today"], ["tutor", "Tutor"], ["notes", "Notes"], ["practice", "Practice"]];
const DOWN = "I can't reach Cyph's server right now. Check that it's switched on, then try again.";
let lastPlace: Place = "today";

/** The Study tab: four places as a pill strip. Today starts with the Tutor, then tonight's study. */
export function Study() {
  const [place, setPlaceRaw] = useState<Place>(lastPlace);
  const setPlace = (p: Place) => { lastPlace = p; setPlaceRaw(p); };
  const [minutes, setMinutes] = useState<number | undefined>(undefined);
  const now = useResource(studyNow(DEVICE, minutes));
  const today = useResource(studyToday());
  const drafts = useResource(studyDrafts());
  const [sess, setSess] = useState<SessionView | null>(openSession);
  const [starting, setStarting] = useState(false);
  const [sorting, setSorting] = useState(false);
  const [picCheck, setPicCheck] = useState(false);
  const pics = useResource(pictureCheck());
  useEffect(() => { openSession = sess; }, [sess]);
  const subjects = today.data?.subjects ?? [];
  const tool = (k: ToolK, subject?: string) => push({ k: "tool", tool: k, subject });
  const openTutor = (id: string | null) => push({ k: "tutor", id: id ?? undefined });
  const d = now.data;
  const down = !!now.error;
  // today's checked pages with gaps (the Notes place's cards), and the first one's check for Cyph's line
  const checks = useResource(studyChecks(1));
  const quiet = !!(checks.data?.quiet ?? d?.notes?.quiet);
  const todayPages = shelf(checks.data?.pages ?? [], localDay()).today;
  const gapPages = todayPages.filter((p) => p.kind !== "blurt" && p.check?.state === "done" && p.check.gaps > 0);   // notes only: a blurt's gaps live on its own page
  const first = useCheck(gapPages[0]?.page_id ?? null).data;
  const nDrafts = drafts.data?.length ?? 0;
  const date = new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Singapore" });

  const start = async (kind = "", topic?: string, pattern?: string) => {
    if (starting) return;
    setStarting(true);
    try {
      setSess(d?.state === "open" && d.session && !kind && !topic ? await api.studySession(d.session) : await api.studyStart(DEVICE, kind, topic, kind ? undefined : minutes, pattern));
      setPlace("practice");
      invalidate("study");
    } catch (e) { say(errText(e)); } finally { setStarting(false); }
  };
  // START: cards that fit the phone open the card screen; anything else is a session in Questions
  const go = () => void start(phoneStartKind(d?.state ?? "ready"));
  const goTool = (to: "debrief" | "inbox" | "library", t?: string) => { if (to === "library") pendingTopic = t; push({ k: "tool", tool: to }); };

  const cyph = ((): { text: string; mood: string; replies: Reply[] } => {
    if (down) return { text: DOWN, mood: "confused", replies: [{ label: "Try again", onPick: () => { void now.refresh(); invalidate("study"); } }] };
    if (!d) return { text: "One sec, looking at today.", mood: "think", replies: [] };
    const split = phoneNowAndLater(d.steps);
    if (place === "today") {
      if (d.state === "open") return { text: "You're partway through. Pick it up where you left off.", mood: "curious", replies: [{ label: "Carry on", onPick: () => void start() }] };
      if (d.state === "done") return { text: "That's today done. Go rest, or do a bit more.", mood: "proud", replies: [{ label: "A bit more", onPick: () => void start("more") }] };
      if (d.state === "empty") return { text: "Nothing to study yet. Snap one page of notes and I'll build tonight's plan.", mood: "curious", replies: [{ label: "Add notes", onPick: () => setPlace("notes") }] };
      const n = split.now[0];
      const tail = split.later.length ? ` ${split.later.map((s) => s.label).join(" and ")} wait for the iPad tonight.` : "";
      return { text: n ? `On the bus? ${n.label} now.${tail}` : d.headline, mood: "happy", replies: [] };
    }
    if (place === "notes") {
      if (quiet && todayPages.length) return { text: QUIET, mood: "rest", replies: [] };
      if (first && first.state === "done" && first.missing.length) {
        const say1 = checkLine(first, "phone");
        return { text: say1.lines.join(" "), mood: say1.mood, replies: [
          { label: "Test me", onPick: () => void start("topic", first.topic_id) },
          ...(nDrafts ? [{ label: `Sort the ${nDrafts}`, onPick: () => setSorting(true) }] : []),
        ] };
      }
      if (d.inbox.reading) return { text: `I'm still reading ${d.inbox.reading}. I'll tell you what's missing.`, mood: "think", replies: [] };
      if (nDrafts) return { text: `${nDrafts} draft card${nDrafts === 1 ? "" : "s"} from your notes. Keep the good ones.`, mood: "curious", replies: [{ label: `Sort the ${nDrafts}`, onPick: () => setSorting(true) }] };
      return { text: "Snap a page or pick a file. I'll read it and check it against the syllabus.", mood: "curious", replies: [] };
    }
    if (sess) return { text: "One at a time. Write it like the exam wants it.", mood: "think", replies: [] };
    const w = d.weak[0];
    return w
      ? { text: `${w.name} is your weakest right now.`, mood: "curious", replies: [{ label: "Practise it", onPick: () => void start("topic", w.id) }] }
      : { text: "Nothing is weak yet. Answer some questions and I'll find the gaps.", mood: "happy", replies: [] };
  })();

  const title = place === "today" ? (d ? missionCopy(d).title.split(", ")[0] : "Study") : place === "notes" ? (gapPages.length && !quiet ? "Your gaps" : "Your notes") : place === "tutor" ? "Your questions" : "Practice";
  const [lead, tail] = title.includes(" ") ? title.split(/ (.*)/s) : [title, ""];

  return (
    <>
      <Head small={place === "today" ? date : "Study"}>{lead}{tail && <> <i>{tail}</i></>}</Head>
      <div className="bd">
        <div className="p3-pills" role="tablist" aria-label="Study places">
          {PLACES.map(([k, n]) => <button key={k} role="tab" aria-selected={place === k} className={place === k ? "on" : ""} onClick={() => { setSorting(false); setPlace(k); }}>{n}</button>)}
        </div>
        {place === "today" && <TutorCard device="phone" recent={1} onOpen={openTutor} />}
        {/* on an ordinary day the plan speaks for itself, and the Tutor card already has his face */}
        {(down || place === "notes" || place === "practice" || (place === "today" && d?.state !== "ready")) && <CyphSays layout="line" mood={cyph.mood} text={cyph.text} replies={cyph.replies} />}
        {down && <Failed error={now.error} retry={() => { void now.refresh(); invalidate("study"); }} />}

        {place === "today" && d && (
          <div className="p3-today">
            <MissionPath now={d} device="phone" busy={starting} onStart={go} onResize={(m) => setMinutes(m)} />
            {d.state !== "open" && d.session === null && d.debrief && (
              <button className="pbtn wide" style={{ marginTop: 12 }} onClick={() => goTool("debrief")}>{d.debrief.done ? "Debrief done ✓" : "Tell Cyph about school"}</button>
            )}
            {(d.root_checks ?? []).slice(0, 3).length > 0 && (
              <section className="s3-coming" aria-label="Coming up after">
                <p className="s3-coming-h">Coming up after</p>
                {(d.root_checks ?? []).slice(0, 3).map((c) => <RootBox key={c.mistake_id} root={c} mid={c.mistake_id} onChange={() => invalidate("study")} />)}
              </section>
            )}
          </div>
        )}

        {place === "tutor" && <>
          <TutorCard device="phone" recent={0} onOpen={openTutor} />
          <Threads subjects={subjects} onOpen={openTutor} />
          <button className="p3-more" onClick={() => tool("ask")}>Teach me a topic instead<I k="chev" s={16} /></button>
        </>}

        {place === "notes" && (picCheck
          ? <div className="p3-sort"><PictureCheck onDone={() => { setPicCheck(false); void pics.refresh(); }} /></div>
          : sorting
          ? <div className="p3-sort"><Triage onDone={() => { setSorting(false); void drafts.refresh(); }} /></div>
          : <div className="p3-notes">
              {quiet ? (todayPages.length > 0 && <p className="p3-quiet">{QUIET}</p>)
                : gapPages.map((p) => <PageGaps key={p.page_id} p={p} onTest={(topic) => void start("topic", topic)} />)}
              <InboxCard showCyph={false} />
              {nDrafts > 0 && <button className="pbtn go wide" onClick={() => setSorting(true)}>Sort the {nDrafts} draft card{nDrafts === 1 ? "" : "s"}</button>}
              {(pics.data?.waiting ?? 0) > 0 && <button className="pbtn go wide" onClick={() => setPicCheck(true)}>Check {pics.data!.waiting} card picture{pics.data!.waiting === 1 ? "" : "s"}</button>}
              <Tools rows={NOTE_TOOLS} onOpen={tool} />
              <div className="plbl">Needs a topic</div>
              <Unfiled />
              <Subjects subjects={subjects} onOpen={(id) => tool("notes", id)} />
            </div>)}

        {place === "practice" && (sess
          ? <div className="ip ph-emb"><Runner view={sess} onView={setSess} onExit={() => { setSess(null); openSession = null; invalidate("study"); }} onPause={() => { setSess(null); invalidate("study"); }} onMore={() => void start("more")} go={goTool} /></div>
          : <div className="card" style={{ textAlign: "center" }}>
              <p className="small" style={{ marginBottom: 10 }}>Today's questions, marked by Cyph point by point.</p>
              <button className="pbtn go wide" disabled={!d || d.state === "empty"} onClick={() => void start(d?.state === "done" ? "more" : "")}>{d?.state === "open" ? "Carry on" : d?.state === "done" ? "A bit more" : "Start"}</button>
            </div>)}

        {place === "practice" && !sess && <>
          <Tools rows={PRACTICE_TOOLS} due={today.data?.stats.due} onOpen={tool} />
          <div className="plbl">Weak spots</div>
          <WeakSpots onPractise={(t) => void start("topic", t)} flagged={(d?.flags ?? []).map((f) => f.topic_id)} roots={d?.roots ?? []} />
          <Mistakes onDrill={(p) => void start("drill", undefined, p)} onPractise={(t) => void start("topic", t)} />
          <Tests today={today.data} />
        </>}
      </div>
    </>
  );
}

/** One of today's checked pages with gaps, as d-phones phone 3: the page card, a dashed coral card per missing point, and
 *  TEST ME, which starts a session on the page's topic. ("Open board on iPad" is phase 3.) */
function PageGaps({ p, onTest }: { p: NotesPage; onTest: (topic: string) => void }) {
  const c = useCheck(p.page_id).data;
  if (!c || c.state !== "done" || !c.missing.length) return null;
  return (
    <div className="p3-gaps">
      <div className="p3-page">
        <i className="p3-thumb" aria-hidden />
        <div><b className="pserif">{c.topic}</b><small>{p.short || p.subject}, today in school</small><small>{c.covered} of {c.total} points covered</small></div>
      </div>
      {c.missing.map((m) => (
        <div key={m.i} className="p3-miss"><em>{m.slide != null ? `Missing, slide ${m.slide}` : "Missing"}</em><p>{m.point}</p></div>
      ))}
      <button className="s3-go p3-testme" disabled={!c.topic_id} onClick={() => onTest(c.topic_id)}>Test me</button>
    </div>
  );
}

function Tools({ rows, due, onOpen }: { rows: ToolRow[]; due?: number; onOpen: (k: ToolK) => void }) {
  return (
    <div className="tools" style={{ margin: "14px 0" }}>
      {rows.map(([k, n, ic, c]) => (
        <button key={k} style={{ ["--c" as string]: c }} onClick={() => onOpen(k)}><I k={ic} /><span><b>{n}</b><small>{k === "cards" && due ? `${due} due` : ""}</small></span></button>
      ))}
    </div>
  );
}

function Tests({ today: t }: { today?: StudyToday }) {
  const tests = (t?.tests ?? []).filter((x) => x.date >= new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
  if (!tests.length) return null;
  return (
    <>
      <div className="plbl">Tests coming</div>
      <div className="card list">{tests.map((x) => <div key={x.id} className="it"><div><b>{x.title}</b><small>{t?.subjects.find((s) => s.id === x.subject_id)?.name ?? ""} · {x.date}</small></div></div>)}</div>
    </>
  );
}

function Subjects({ subjects, onOpen }: { subjects: StudyToday["subjects"]; onOpen: (id: string) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="plbl">Subjects<button onClick={() => setAdding(true)}>+ Add</button></div>
      <div className="card list">
        {subjects.map((s) => (
          <button key={s.id} className="it" onClick={() => onOpen(s.id)}>
            <div className="ic" style={{ ["--c" as string]: s.color }}><i style={{ width: 10, height: 10, borderRadius: 9, background: s.color }} /></div>
            <div><b>{s.name}</b><small>{s.due} due · {s.approved} cards{s.drafts ? ` · ${s.drafts} drafts` : ""}</small></div>
            <span className="chev"><I k="chev" s={18} /></span>
          </button>
        ))}
      </div>
      <AddSubject open={adding} onClose={() => setAdding(false)} onMade={() => { setAdding(false); invalidate("study"); }} />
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
export function Tool({ tool, subject: initial, note: first }: { tool: string; subject?: string; note?: string }) {
  const k = tool as ToolK;
  const today = useResource(studyToday());
  const [subj, setSubj] = useState<string | undefined>(initial);
  const [sess, setSess] = useState<SessionView | null>(openSession);
  const [topic, setTopic] = useState<string | undefined>(() => { const t = pendingTopic; pendingTopic = undefined; return t; });
  const [note, setNote] = useState<string | undefined>(first);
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
      case "practice": return <Practice subject={subj} subjects={subjects} setSubject={setSubj} />;
      case "notebook": return <Notebooks key={subj ?? "all"} subject={subj} />;
      case "board": return <Shelf kind="board" subject={subj} subjects={subjects} onOpen={(id) => push({ k: "board", id })} />;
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
        {k === "cards" ? <><StuckCards /><Deck key={subj ?? "all"} subject={subj} /></> : <div className="ip ph-emb">{body}</div>}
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
      const r = await api.studyReview(c.id, (g + 1) as 1 | 2 | 3);
      if (r.stuck) say("That one keeps slipping, so I put it aside. Help is at the top of Cards.");
      else if (g === 0) setSnapshot(comeBack(cards, i));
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
        <span className="pserif">{n ? "Done for today" : "No cards left today"}</span>
        {n ? `${n} answered · ${done.good} good, ${done.hard} hard, ${done.again} again.` : "The next ones come tomorrow."}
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
          <div className="fa"><small>Question</small><CardImage imageId={c.image_id} /><div className="txt"><Rich text={c.front} /></div><em>tap to flip</em></div>
          <div className="fa bk"><small>Answer</small><div className="txt" style={{ fontSize: 20 }}><Rich text={c.back} /></div><em>how well did you know it?</em></div>
        </div>
      </div>
      {flip ? (
        <div className="grade">
          <button disabled={busy} onClick={() => void grade(0)}>Again<small>in a few cards</small></button>
          <button disabled={busy} onClick={() => void grade(1)}>Hard<small>a bit later</small></button>
          <button disabled={busy} onClick={() => void grade(2)}>Good<small>knew it</small></button>
        </div>
      ) : <button className="pbtn wide go" onClick={() => setFlip(true)}>Show answer</button>}
    </>
  );
}
