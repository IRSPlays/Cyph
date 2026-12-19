/* Study on the iPad: the same four places as the phone (Today, Tutor, Notes, Practice), each with its pages as a second row
   (places.ts), as a pill strip that slides the page the way you moved. Cyph can stay pinned beside the page saying what to
   do next, and the Pencil still opens the notebook. Everything is the same server, data and session as the PC and the phone. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { firstPage, localDay, rowLabel, shelf } from "../../lib/notesCheck";
import { pictureCheck, studyChecks, studyDrafts, studyNow, studyToday } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { tabDir } from "../../lib/shelf";
import { budgetLine, missionCopy } from "../../lib/study3";
import { toast } from "../../lib/toast";
import type { NotesPage, SessionView } from "../../lib/types";
import { CyphSays } from "../../study3/CyphSays";
import { InboxCard } from "../../study3/InboxCard";
import { MissionPath } from "../../study3/MissionPath";
import { TopicMatches } from "../../study3/TopicMatches";
import { Triage } from "../../study3/Triage";
import { PictureCheck } from "../../study3/PictureCheck";
import { Unfiled } from "../../study3/Unfiled";
import { Mistakes } from "../../study3/Mistakes";
import { RootBox } from "../../study3/RootBox";
import { WeakSpots } from "../../study3/WeakSpots";
import { errText, openNotebook, setStudyFocus, Sheet, useIPadPrefs, usePortrait } from "../kit";
import { setOverStudy, type StudyLine } from "../Over";
import { Notebooks } from "./Ink";
import { BoardFull } from "./BoardFull";
import { Shelf } from "./Shelf";
import { BlurtStart } from "./Blurt";
import { AskCyph } from "./Lesson";
import { Cards, Inbox, Library, Notes, Practice, Side } from "./Parts";
import { Debrief, DEVICE, Runner } from "./Session";
import "katex/dist/katex.min.css";
import "./notebook.css";
import { CyphNotes } from "./CyphNotes";
import { TutorCard } from "../../study3/Tutor";
import { asView, eyebrow, isTool, ORDER, PLACES, questionFocus, TOOLS, type View } from "./places";
import { AddWorking, TutorPad } from "./TutorPad";

const TITLE: Record<View, [string, string]> = {
  today: ["", ""], notes: ["Your", "notes"], cyphnotes: ["Cyph's", "notes"], notebooks: ["Your", "notebooks"], questions: ["Your", "questions"], weak: ["Where you're", "weak"], boards: ["Your", "boards"],
  debrief: ["Okay,", "spill"], inbox: ["Filed", "today"], library: ["What Cyph", "knows"], pages: ["Your", "pages"], cards: ["Your", "cards"],
  ask: ["Ask", "Cyph"], tutor: ["", ""], papers: ["Past", "papers"], notebook: ["Your", "notebook"],
};
const SUBJECTED: View[] = ["cyphnotes", "notebooks", "boards", "pages", "cards", "ask", "papers", "notebook"];
const DOWN = "I can't reach Cyph's server right now. Check that it's switched on, then press Retry.";
/** Handoffs that are more than a place (the blurt sheet's "Sort the cards" and "Explain the gaps"): Study takes them once
 *  it is mounted, so they stay in sessionStorage for it. */
const SPECIAL = ["sort", "ask"];
function firstView(): View {
  try {
    if (SPECIAL.includes(sessionStorage.getItem("ip.study.tab") ?? "")) return "today";
    const t = asView(sessionStorage.getItem("ip.study.tab"));
    sessionStorage.removeItem("ip.study.tab");
    if (t) return t;
    const v = asView(localStorage.getItem("cyph.ipad.studytab")) ?? "today";
    return v === "notebook" ? "notes" : v;              // the notebook is full screen now, not a place to come back to
  } catch { return "today"; }
}
/** What Ask Cyph should be asked at once (a blurt's lesson), taken once. */
function takeAsk(): { seed: string; subject: string | null } | null {
  try { const s = sessionStorage.getItem("ip.study.ask"); sessionStorage.removeItem("ip.study.ask"); return s ? JSON.parse(s) : null; } catch { return null; }
}
/** A session another screen started for Study to show (the notebook's "Test me"), taken once. */
function takeSession(): string | null {
  try { const s = sessionStorage.getItem("ip.study.sess"); sessionStorage.removeItem("ip.study.sess"); return s; } catch { return null; }
}

export function Study() {
  const today = useResource(studyToday());
  const [minutes, setMinutes] = useState<number | undefined>(undefined);
  const now = useResource(studyNow(DEVICE, minutes));
  const drafts = useResource(studyDrafts());
  const week = useResource(studyChecks());
  const [boardId, setBoardId] = useState<string | undefined>();
  // Today's notes step: open the notebook on today's first page with gaps (else the newest), full screen
  const openTodaysNotes = () => {
    const pid = firstPage(week.data?.pages ?? [], localDay());
    const p = week.data?.pages.find((x) => x.page_id === pid);
    openNotebook(p ? { notebookId: p.notebook_id, pageId: p.page_id } : undefined);
  };
  const prefs = useIPadPrefs();
  const port = usePortrait();
  const pinned = prefs.studyPin && !port;
  const first = useRef<View | null>(null);
  if (first.current == null) first.current = firstView();
  const [view, setViewRaw] = useState<View>(first.current === "notebook" ? "notes" : first.current);
  const [chat, setChat] = useState<string | null>(null);      // the Tutor chat that is open; null: a new question
  const [tools, setTools] = useState(false);            // the "More tools" row; it is always open while one of them is
  const [subj, setSubj] = useState<string | undefined>(undefined);
  const [sess, setSess] = useState<SessionView | null>(null);
  const [starting, setStarting] = useState(false);
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const [sorting, setSorting] = useState(false);
  const [picCheck, setPicCheck] = useState(false);
  const pics = useResource(pictureCheck());
  const [blurt, setBlurt] = useState<{ topic?: string } | null>(null);
  const [askSeed, setAskSeed] = useState<string | undefined>(undefined);
  const setView = (v: View) => { setSorting(false); if (v !== "ask") setAskSeed(undefined); if (v !== "boards") setBoardId(undefined); setViewRaw(v); try { localStorage.setItem("cyph.ipad.studytab", v); } catch { /* private mode */ } };
  useEffect(() => {                                      // another screen asked for a place (the notebook's Boards or Test me)
    const openSess = (id: string | null) => { if (id) void api.studySession(id).then((v) => { setSess(v); setView("questions"); }).catch((e) => toast(errText(e))); };
    const k = () => {
      const raw = sessionStorage.getItem("ip.study.tab") ?? "";
      if (raw === "sort") { sessionStorage.removeItem("ip.study.tab"); setView("notes"); setSorting(true); }
      else if (raw === "ask") {
        sessionStorage.removeItem("ip.study.tab");
        const a = takeAsk();
        if (a) { setSubj(a.subject ?? undefined); setAskSeed(a.seed); }
        setViewRaw("ask");
      }
      const t = asView(raw);
      if (t) { sessionStorage.removeItem("ip.study.tab"); if (t === "notebook") openNotebook(); else setView(t); }
      openSess(takeSession());
    };
    if (first.current === "notebook") openNotebook();
    k();
    addEventListener("focus", k);
    addEventListener("ip-study", k);
    return () => { removeEventListener("focus", k); removeEventListener("ip-study", k); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                                      // portrait: the strip scrolls, so keep the open place in view
    document.querySelector(".ip-stabs .on")?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [view]);
  const focus = questionFocus(view, sess?.state);
  useEffect(() => { setStudyFocus(focus); }, [focus]);   // answering: the question gets the whole screen
  useEffect(() => () => setStudyFocus(false), []);
  // the page slides in from the side you moved towards (a tool just fades)
  const was = useRef(view);
  const dir = useRef<"fwd" | "back" | "none">("none");
  if (was.current !== view) { dir.current = tabDir(was.current, view, ORDER); was.current = view; }
  // the green pill glides to the open place instead of jumping
  const strip = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ x: number; w: number; on: boolean } | null>(null);
  useLayoutEffect(() => {
    const on = strip.current?.querySelector<HTMLElement>("button.on");
    setInd((p) => (on ? { x: on.offsetLeft, w: on.offsetWidth, on: !!p } : null));
  }, [view, sess]);
  const subjects = today.data?.subjects ?? [];
  const cur = subjects.find((s) => s.id === subj);
  const d = now.data;
  const down = !!now.error;
  const nDrafts = drafts.data?.length ?? 0;

  const start = async (kind = "", t?: string, pattern?: string) => {
    if (starting) return;
    setStarting(true);
    try {
      setSess(d?.state === "open" && d.session && !kind && !t ? await api.studySession(d.session) : await api.studyStart(DEVICE, kind, t, kind ? undefined : minutes, pattern));
      setView("questions");
      invalidate("study");
    } catch (e) { toast(errText(e)); } finally { setStarting(false); }
  };
  const go = (to: "debrief" | "inbox" | "library", t?: string) => { if (to === "library") setTopic(t); setView(to); };
  const openTutor = (id: string | null) => { setChat(id); setView("tutor"); };
  const toolRow = tools || isTool(view);
  const leave = () => { setSess(null); invalidate("study"); };
  const retry = () => { void now.refresh(); invalidate("study"); };

  // what Cyph says beside the page, per place
  const line: StudyLine = (() => {
    if (down) return { text: DOWN, mood: "confused", replies: [{ label: "Retry", onPick: retry }] };
    if (!d) return { text: "One sec, looking at today.", mood: "think", replies: [] };
    if (view === "today") {
      if (d.state === "open") return { text: "You're partway through. Pick it up where you left off.", mood: "curious", replies: [{ label: "Carry on", onPick: () => void start() }] };
      if (d.state === "done") return { text: "That's today done. Go rest, or do a bit more.", mood: "proud", replies: [{ label: "A bit more", onPick: () => void start("more") }, { label: "Tell you about school", onPick: () => go("debrief") }] };
      if (d.state === "empty") return { text: "Nothing to study yet. Write one page of notes and I'll build tonight's plan.", mood: "curious", replies: [{ label: "Add notes", onPick: () => setView("notes") }] };
      const r: StudyLine["replies"] = [{ label: "Start", onPick: () => void start() }];
      if (d.state === "ready" && d.minutes > 10) r.push({ label: "Only 10 min", onPick: () => setMinutes(10) });
      if (!d.debrief.done) r.push({ label: "Tell you about school", onPick: () => go("debrief") });
      return { text: d.headline || missionCopy(d).why, mood: "happy", replies: r };
    }
    if (view === "notes") {
      if (d.inbox.reading) return { text: `I'm still reading ${d.inbox.reading}. I'll tell you what's missing.`, mood: "think", replies: [] };
      if (nDrafts) return { text: `${nDrafts} draft card${nDrafts === 1 ? "" : "s"} from your notes. Keep the good ones.`, mood: "curious", replies: [{ label: `Sort the ${nDrafts}`, onPick: () => setSorting(true) }] };
      return { text: "Take a photo of your page or drop a file. I'll check it against the syllabus.", mood: "curious", replies: [] };
    }
    if (view === "questions") return sess
      ? { text: "", mood: "think", replies: [] }                 // he is answering: nothing beside the question
      : { text: "Start today's questions, or pick a topic from Weak spots.", mood: "curious", replies: [{ label: "Start", onPick: () => void start() }, { label: "Weak spots", onPick: () => setView("weak") }] };
    if (view === "weak") {
      const w = d.weak[0];
      return w ? { text: `${w.name} is your weakest right now.`, mood: "curious", replies: [{ label: "Practise it", onPick: () => void start("topic", w.id) }] } : { text: "Nothing is weak yet. Answer some questions and I'll find the gaps.", mood: "happy", replies: [] };
    }
    if (view === "boards") return boardId
      ? { text: "Draw it out with me. What's on the board shows on the PC too.", mood: "excited", replies: [] }
      : { text: "Pick a board, or start one for a topic you want to map out.", mood: "curious", replies: [] };
    if (view === "notebooks") return { text: "Every notebook you've got, by subject and topic. Tap one to write in it.", mood: "curious", replies: [] };
    return { text: "", mood: "rest", replies: [] };
  })();
  // Over gets the line when its words change; its chips call through to this render's handlers, never a stale one
  const latest = useRef(line);
  latest.current = line;
  const key = `${line.mood}|${line.text}|${line.replies.map((r) => r.label).join(",")}`;
  useEffect(() => {
    setOverStudy({ ...line, replies: line.replies.map((r, i) => ({ label: r.label, onPick: () => latest.current.replies[i]?.onPick() })) });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setOverStudy(null), []);

  const head = (() => {
    if (view === "today") {
      const t = d ? missionCopy(d).title : "Study";
      const [a, b] = t.includes(", ") ? t.split(/, (.*)/s) : [t, ""];
      return { p: new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" }), h: <>{a}{b && <>, <i>{b}</i></>}</> };
    }
    if (view === "tutor") return null;                    // the chat needs the height, and says itself what it is
    const [a, b] = TITLE[view];
    return { p: eyebrow(SUBJECTED.includes(view), cur?.name), h: <>{a} <i>{b}</i></> };
  })();

  const body = (() => {
    switch (view) {
      case "today": return d ? (
        <div className="ip-today2"><div>
        <TutorCard device="ipad" recent={4} onOpen={openTutor} extra={<AddWorking chat={null} />} />
        <div className="ip-s3today">
          <MissionPath now={d} device="desk" busy={starting} onStart={() => void start()} onResize={(m) => setMinutes(m)} onNotes={openTodaysNotes} />
          <p className="ip-small" style={{ marginTop: 12 }}>{budgetLine(d.budget)}</p>
          <button className="ip-chip" style={{ alignSelf: "flex-start" }} onClick={() => go("debrief")}>{d.debrief.done ? "Debrief done ✓" : "Tell Cyph about school"}</button>
          {(d.root_checks ?? []).slice(0, 3).length > 0 && (
            <section className="s3-coming" aria-label="Coming up after">
              <p className="s3-coming-h">Coming up after</p>
              {(d.root_checks ?? []).slice(0, 3).map((c) => <RootBox key={c.mistake_id} root={c} mid={c.mistake_id} onChange={() => invalidate("study")} />)}
            </section>
          )}
        </div>
        </div></div>
      ) : null;
      case "tutor": return <TutorPad id={chat} subjects={subjects} onOpen={setChat} onAsk={() => setView("ask")} onOpenNote={(id) => { setNote(id); setSubj(undefined); setView("pages"); }} />;
      case "notes": return picCheck
        ? <PictureCheck onDone={() => { setPicCheck(false); void pics.refresh(); }} />
        : sorting
        ? <Triage onDone={() => { setSorting(false); void drafts.refresh(); }} />
        : <div className="ip-col" style={{ gap: 14 }}>
            <NotebookPages onBlurt={() => setBlurt({})} onAll={() => setView("notebooks")} />
            <InboxCard showCyph={false} onOpenNotebook={(id) => openNotebook({ notebookId: id })} onOpenBoard={(id) => { setBoardId(id); setView("boards"); }} />
            {nDrafts > 0 && <button className="ip-chip go" style={{ alignSelf: "flex-start" }} onClick={() => setSorting(true)}>Sort the {nDrafts} draft card{nDrafts === 1 ? "" : "s"}</button>}
            {(pics.data?.waiting ?? 0) > 0 && <button className="ip-chip go" style={{ alignSelf: "flex-start" }} onClick={() => setPicCheck(true)}>Check {pics.data!.waiting} card picture{pics.data!.waiting === 1 ? "" : "s"}</button>}
            <h3 className="ip-lbl">Needs a topic</h3><Unfiled />
            <TopicMatches />
          </div>;
      case "questions": return sess
        ? <Runner view={sess} onView={setSess} onExit={leave} onPause={() => setView("today")} onMore={() => void start("more")} onPractise={(t) => void start("topic", t)} go={go} />
        : <div className="ip-card" style={{ maxWidth: 520 }}><p className="ip-small" style={{ marginBottom: 12 }}>Today's questions, solved by hand or typed, marked by Cyph point by point.</p><button className="ip-chip go" disabled={!d || d.state === "empty"} onClick={() => void start(d?.state === "done" ? "more" : "")}>{d?.state === "open" ? "Carry on" : d?.state === "done" ? "A bit more" : "Start"}</button></div>;
      case "weak": return <><WeakSpots onPractise={(t) => void start("topic", t)} onBlurt={(t) => setBlurt({ topic: t })} flagged={(d?.flags ?? []).map((f) => f.topic_id)} roots={d?.roots ?? []} /><Mistakes onDrill={(p) => void start("drill", undefined, p)} onPractise={(t) => void start("topic", t)} lessonClass="ip-sheet center ip-mlesson" /></>;
      case "cyphnotes": return <CyphNotes subject={subj} onAsk={(t) => { setViewRaw("ask"); setAskSeed(`Explain ${t} from my chapter notes`); }} />;
      case "notebooks": return <Shelf kind="notebook" subject={subj} subjects={subjects} onOpen={(id) => openNotebook({ notebookId: id })} />;
      case "boards": return boardId
        ? <BoardFull key={boardId} boardId={boardId} subject={subj} onClose={() => setBoardId(undefined)} onNotebook={() => openNotebook({ subject: subj })} />
        : <Shelf kind="board" subject={subj} subjects={subjects} onOpen={setBoardId} />;
      case "debrief": return <Debrief done={() => setView("today")} />;
      case "inbox": return <Inbox subjects={subjects} />;
      case "library": return <Library open={topic} setOpen={setTopic} start={(k, t) => void start(k, t)} subject={subj} />;
      case "pages": return <Notes subject={subj} subjects={subjects} openId={note} setOpenId={setNote} />;
      case "cards": return <div className="ip-sgrid"><Cards subject={subj} today={today.data} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "ask": return <div className="ip-sgrid"><AskCyph key={(subj ?? "all") + (askSeed ?? "")} seed={askSeed} subject={cur?.name} title={cur ? `Ask Cyph · ${cur.name}` : "Ask Cyph"} suggest={[...(today.data?.weak ?? []).filter((w) => !subj || w.subject_id === subj).slice(0, 2).map((w) => `Show me ${w.name}`), "How do I remember what I just learned?"]} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "papers": return <div className="ip-sgrid"><Practice subject={subj} subjects={subjects} setSubject={setSubj} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "notebook": return <Notebooks key={subj ?? "all"} subject={subj} />;
    }
  })();

  return (
    <div className="ip-page fill ip-study">
      {!focus && <>
      {(head || (sess && view !== "questions")) && <div className="ip-hd" style={{ marginBottom: 16 }}>
        {head && <div key={view} className="ip-shead">{head.p && <p>{head.p}</p>}<h2>{head.h}</h2></div>}
        <span className="ip-sp" />
        {sess && view !== "questions" && <button className="ip-chip go" onClick={() => setView("questions")}>Back to the session</button>}
      </div>}
      <div className="ip-stabs" role="tablist" aria-label="Study places" ref={strip}>
        {ind && <span className={"ip-stab-ind" + (ind.on ? " go" : "")} aria-hidden="true" style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} />}
        {PLACES.map(([k, n]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? "on" : ""} onClick={() => { setTools(false); setView(k); }}>{n}{k === "questions" && sess ? " ●" : ""}</button>)}
        <button role="tab" aria-selected={isTool(view)} aria-expanded={toolRow} className={isTool(view) ? "on" : ""} onClick={() => setTools(!tools)}>More tools{today.data?.stats.due ? ` ${today.data.stats.due}` : ""}</button>
      </div>
      {toolRow && (
        <div className="ip-subs ip-views" role="tablist" aria-label="More tools">
          {TOOLS.map(([k, n]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{n}{k === "cards" && today.data?.stats.due ? ` ${today.data.stats.due}` : ""}</button>)}
        </div>
      )}
      {SUBJECTED.includes(view) && (
        <div className="ip-subs">
          <button className={subj === undefined ? "on" : ""} onClick={() => setSubj(undefined)}><i style={{ "--c": "var(--cr)" } as React.CSSProperties} />All</button>
          {subjects.map((s) => <button key={s.id} className={s.id === subj ? "on" : ""} style={{ "--c": s.color } as React.CSSProperties} onClick={() => setSubj(s.id)}><i />{s.name}{s.due ? ` · ${s.due}` : ""}</button>)}
          <button onClick={() => setAdding(true)}>+ Subject</button>
        </div>
      )}
      {!pinned && line.text && <div style={{ marginBottom: 14 }}><CyphSays layout="panel" mood={line.mood} text={line.text} replies={line.replies} /></div>}
      </>}
      {down && <div className="s3-fail" style={{ marginBottom: 14 }}>Cyph's server could not be reached. <button className="s3-btn" onClick={retry}>Retry</button></div>}
      <div className={"ip-sbody in-" + dir.current} key={view + (sorting ? ":s" : "") + (picCheck ? ":p" : "")}>{body}</div>
      {blurt && <BlurtStart subject={subj} topic={blurt.topic} onClose={() => setBlurt(null)} onGo={(p, b, m) => { setBlurt(null); openNotebook({ notebookId: b, pageId: p, timer: m }); }} />}
      {adding && <AddSubject onClose={() => setAdding(false)} onMade={(id) => { setAdding(false); void today.refresh(); setSubj(id); }} />}
    </div>
  );
}

/** My notes: this week's notebook pages, today's first, each with its gaps; a page opens in the full-screen notebook. */
function NotebookPages({ onBlurt, onAll }: { onBlurt: () => void; onAll: () => void }) {
  const checks = useResource(studyChecks());
  const today = localDay();
  const { today: todays, week } = shelf(checks.data?.pages ?? [], today);
  const row = (p: NotesPage) => {
    const r = rowLabel(p, today);
    return (
      <button key={p.page_id} className="ip-nbrow" onClick={() => openNotebook({ notebookId: p.notebook_id, pageId: p.page_id })}>
        <i aria-hidden="true" /><span>{r.name}<small>{r.sub}</small></span>{r.gaps && <u>{r.gaps}</u>}
      </button>
    );
  };
  return (
    <section className="ip-card ip-nbpages" aria-label="Your notebook pages">
      <div className="ip-row2"><h3 className="ip-lbl">{todays.length ? "Today, from your notebook" : "Your notebook pages"}</h3><span className="ip-sp" /><button className="ip-chip sm" onClick={onBlurt}>Blurt a topic</button><button className="ip-chip sm" onClick={onAll}>All notebooks</button></div>
      {checks.error && !checks.data && <div className="ip-err">Could not load your pages. <button className="ip-chip sm" onClick={() => void checks.refresh()}>Try again</button></div>}
      {todays.map(row)}
      {week.length > 0 && <h4 className="ip-small">This week</h4>}
      {week.map(row)}
      {checks.data && !todays.length && !week.length && <p className="ip-small">Pages you write this week show up here, checked by Cyph after school.</p>}
    </section>
  );
}

const SWATCH = ["#5dff7a", "#d9984a", "#5b9fb8", "#f08a73", "#b79df0", "#2f9d8f", "#f3ecb2"];
function AddSubject({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(SWATCH[0]);
  const make = async () => { try { const s = await api.studyAddSubject(name.trim(), color); toast(`${s.name} added.`); onMade(s.id); } catch (e) { toast(errText(e)); } };
  return (
    <Sheet onClose={onClose} center>
      <h3>New subject</h3>
      <input className="ip-in" autoFocus placeholder="Chemistry" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && void make()} style={{ margin: "12px 0" }} />
      <div className="ip-row2">{SWATCH.map((c) => <button key={c} aria-label={"colour " + c} onClick={() => setColor(c)} style={{ width: 30, height: 30, borderRadius: "50%", background: c, boxShadow: c === color ? "0 0 0 3px var(--ol2),0 0 0 5px " + c : "none" }} />)}</div>
      <div className="ip-row2" style={{ justifyContent: "flex-end", marginTop: 16 }}><button className="ip-chip" onClick={onClose}>Cancel</button><button className="ip-chip go" disabled={!name.trim()} onClick={() => void make()}>Add</button></div>
    </Sheet>
  );
}
