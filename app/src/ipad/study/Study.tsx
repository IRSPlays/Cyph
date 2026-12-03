/* Study on the iPad. Daily: Now (and the session), Debrief, Inbox, Library. Tools: Notes, Cards, Ask Cyph, Tutor,
   Practice, Notebook, Board. Subjects filter the tools. Everything is the same server, data and session as the PC. */
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { studyNow, studyToday } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { SessionView } from "../../lib/types";
import { errText, Sheet } from "../kit";
import { Board, Notebooks } from "./Ink";
import { AskCyph } from "./Lesson";
import { Cards, Inbox, Library, Notes, Practice, Side, Tutor } from "./Parts";
import { Debrief, DEVICE, NowPane, Runner } from "./Session";
import "katex/dist/katex.min.css";

type Tab = "now" | "debrief" | "inbox" | "library" | "notes" | "cards" | "ask" | "tutor" | "practice" | "notebook" | "board";
const DAILY: [Tab, string][] = [["now", "Now"], ["debrief", "Debrief"], ["inbox", "Inbox"], ["library", "Library"]];
const TOOLS: [Tab, string][] = [["notes", "Notes"], ["cards", "Cards"], ["ask", "Ask Cyph"], ["tutor", "Tutor"], ["practice", "Practice"], ["notebook", "Notebook"], ["board", "Board"]];
const TITLE: Partial<Record<Tab, [string, string]>> = { notes: ["Your", "notes"], cards: ["Your", "cards"], ask: ["Ask", "Cyph"], tutor: ["Step by", "step"], practice: ["Exam", "practice"], notebook: ["Your", "notebook"], board: ["The", "board"] };
const ALL = [...DAILY, ...TOOLS].map(([k]) => k);
const SUBJECTED: Tab[] = ["notes", "cards", "ask", "tutor", "practice", "notebook", "board"];
const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function firstTab(): Tab {
  try {
    const t = sessionStorage.getItem("ip.study.tab");
    sessionStorage.removeItem("ip.study.tab");
    if (t && (ALL as string[]).includes(t)) return t as Tab;
    const last = localStorage.getItem("cyph.ipad.studytab");
    if (last && (ALL as string[]).includes(last)) return last as Tab;
  } catch { /* private mode */ }
  return "now";
}

export function Study() {
  const today = useResource(studyToday());
  const now = useResource(studyNow(DEVICE));
  const [tab, setTabRaw] = useState<Tab>(firstTab);
  const [subj, setSubj] = useState<string | undefined>(undefined);
  const [sess, setSess] = useState<SessionView | null>(null);
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const setTab = (t: Tab) => { setTabRaw(t); try { localStorage.setItem("cyph.ipad.studytab", t); } catch { /* private mode */ } };
  useEffect(() => {                                      // the Pencil was put down on another page
    const k = () => { const t = sessionStorage.getItem("ip.study.tab"); if (t) { sessionStorage.removeItem("ip.study.tab"); if ((ALL as string[]).includes(t)) setTab(t as Tab); } };
    addEventListener("focus", k);
    return () => removeEventListener("focus", k);
  }, []);
  useEffect(() => {                                      // portrait: the strip scrolls, so keep the open tab in view
    document.querySelector(".ip-stabs .on")?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [tab]);
  const subjects = today.data?.subjects ?? [];
  const cur = subjects.find((s) => s.id === subj);

  const start = async (kind = "", t?: string) => { try { setSess(await api.studyStart(DEVICE, kind, t)); setTab("now"); } catch (e) { toast(errText(e)); } };
  const resume = async (id: string) => { try { setSess(await api.studySession(id)); setTab("now"); } catch (e) { toast(errText(e)); } };
  const go = (to: "debrief" | "inbox" | "library", t?: string) => { if (to === "library") setTopic(t); setTab(to); };
  const leave = () => { setSess(null); void now.refresh(); void today.refresh(); };

  const d = now.data;
  const head = (() => {
    if (tab === "now" && sess) return { p: "Session", h: <>Let's <i>go</i></> };
    if (tab === "now") {
      const m = d?.minutes ?? 0;
      const t = d?.state === "ready" && m ? <>{cap(m <= 20 ? NUM[m] : String(m))} <i>minutes</i></> : d?.state === "done" ? <>That is <i>today</i></> : d?.state === "open" ? <>Pick it back <i>up</i></> : d?.state === "empty" ? <>Nothing <i>yet</i></> : <>All <i>clear</i></>;
      return { p: new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }), h: t };
    }
    if (tab === "debrief") return { p: "Debrief", h: <>Okay, <i>spill</i></> };
    if (tab === "inbox") return { p: "Inbox", h: <>Filed <i>today</i></> };
    if (tab === "library") return { p: "Library", h: <>What Cyph <i>knows</i></> };
    const [a, b] = TITLE[tab] ?? ["", ""];
    return { p: cur ? `${cur.name}${cur.due ? ` · ${cur.due} due` : ""}` : "All subjects", h: <>{a} <i>{b}</i></> };
  })();

  const body = (() => {
    switch (tab) {
      case "now": return sess ? <Runner view={sess} onView={setSess} onExit={leave} onMore={() => void start("more")} go={go} /> : <NowPane start={(k, t) => void start(k, t)} resume={(id) => void resume(id)} go={go} />;
      case "debrief": return <Debrief done={() => setTab("now")} />;
      case "inbox": return <Inbox subjects={subjects} />;
      case "library": return <Library open={topic} setOpen={setTopic} start={(k, t) => void start(k, t)} subject={subj} />;
      case "notes": return <Notes subject={subj} subjects={subjects} openId={note} setOpenId={setNote} />;
      case "cards": return <div className="ip-sgrid"><Cards subject={subj} today={today.data} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "ask": return <div className="ip-sgrid"><AskCyph key={subj ?? "all"} subject={cur?.name} title={cur ? `Ask Cyph · ${cur.name}` : "Ask Cyph"} suggest={[...(today.data?.weak ?? []).filter((w) => !subj || w.subject_id === subj).slice(0, 2).map((w) => `Show me ${w.name}`), "How do I remember what I just learned?"]} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "tutor": return <div className="ip-sgrid"><Tutor subject={subj} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "practice": return <div className="ip-sgrid"><Practice subject={subj} subjects={subjects} setSubject={setSubj} /><Side today={today.data} subject={subj} refresh={() => void today.refresh()} /></div>;
      case "notebook": return <Notebooks key={subj ?? "all"} subject={subj} />;
      case "board": return <Board key={subj ?? "all"} subject={subj} />;
    }
  })();

  return (
    <div className="ip-page fill ip-study">
      <div className="ip-hd" style={{ marginBottom: 16 }}>
        <div><p>{head.p}</p><h2>{head.h}</h2></div>
        <span className="ip-sp" />
        {sess && tab !== "now" && <button className="ip-chip go" onClick={() => setTab("now")}>Back to the session</button>}
        {today.data && <span className="ip-small" style={{ paddingBottom: 8 }}>{today.data.stats.due} due · {today.data.stats.streak}-day streak</span>}
      </div>
      <div className="ip-stabs" role="tablist">
        {DAILY.map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{n}{k === "now" && sess ? " ●" : ""}</button>)}
        <i />
        {TOOLS.map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{n}{k === "cards" && today.data?.stats.due ? ` ${today.data.stats.due}` : ""}</button>)}
      </div>
      {SUBJECTED.includes(tab) && (
        <div className="ip-subs">
          <button className={subj === undefined ? "on" : ""} onClick={() => setSubj(undefined)}><i style={{ "--c": "var(--cr)" } as React.CSSProperties} />All{today.data?.stats.due ? ` · ${today.data.stats.due}` : ""}</button>
          {subjects.map((s) => <button key={s.id} className={s.id === subj ? "on" : ""} style={{ "--c": s.color } as React.CSSProperties} onClick={() => setSubj(s.id)}><i />{s.name}{s.due ? ` · ${s.due}` : ""}</button>)}
          <button onClick={() => setAdding(true)}>+ Subject</button>
        </div>
      )}
      <div className="ip-sbody" key={tab}>{body}</div>
      {adding && <AddSubject onClose={() => setAdding(false)} onMade={(id) => { setAdding(false); void today.refresh(); setSubj(id); }} />}
    </div>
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
