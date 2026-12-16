import "../../study3/study3.css";
import "./study-pc.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { checkLine, firstPage, fixWord, localDay, newGaps, replyAction } from "../../lib/notesCheck";
import { dissectKey, dissectReplies, replyLabel } from "../../lib/mistakes";
import { devicesRes, inboxCurrent, studyChecks, studyDrafts, studyMistakes, studyNow } from "../../lib/resources";
import { goSmooth } from "../../lib/route";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { DebriefOut } from "../../lib/types";
import { CyphSays, setStudyVoice, useStudyVoice, type Reply } from "../../study3/CyphSays";
import { Listen } from "../../study3/Listen";
import { Mistakes } from "../../study3/Mistakes";
import { WeakSpots } from "../../study3/WeakSpots";
import { checkNow, confirmLine, useCheck } from "../../lib/useNotesCheck";
import { BoardPC } from "./BoardPC";
import { Coverage } from "./Coverage";
import { MyNotes } from "./MyNotes";
import { Papers } from "./Papers";
import { PenPC } from "./PenPC";
import { Questions, type Live } from "./Questions";
import { RealMarks } from "./RealMarks";
import { Today } from "./Today";

type Place = "today" | "notes" | "boards" | "pen" | "exams" | "listen" | "questions" | "weak";
interface Said { text: string; mood: string; replies?: Reply[]; hot?: string[]; bold?: string[] }
interface Talk { turns: DebriefOut["turns"]; ask: string; done: boolean; receipt: DebriefOut["receipt"] | null; cards: number; busy: boolean }

const DOWN = "I can't reach Cyph's server right now. Check that it's switched on, then press Retry.";
const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);
const ICONS: Record<Place, string> = {
  today: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z",
  notes: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  boards: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5zm4 4h4v4H7V9zm6 0h4v7h-4V9z",
  pen: "M12 19l7-7 3 3-7 7-3-3zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z",
  exams: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2M9 12h6M9 16h4",
  listen: "M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z",
  questions: "M12 18h.01M9.1 9a3 3 0 1 1 4.2 2.8c-.8.4-1.3 1.1-1.3 2v.7M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  weak: "M4 20V10M10 20V4M16 20v-7M22 20H2",
};
const NAMES: [Place, string][] = [["today", "Today"], ["notes", "My notes"], ["boards", "Boards"], ["pen", "Pen to PC"], ["exams", "Exams"], ["listen", "Listen"], ["questions", "Questions"], ["weak", "Weak spots"]];

/** The PC's Study: four places on the left, the place in the middle, and Cyph in the same column on every place. */
export function StudyPC() {
  const [place, setPlace] = useState<Place>("today");
  const [minutes, setMinutes] = useState<number | undefined>();
  const [sid, setSid] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [sorting, setSorting] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [talk, setTalk] = useState<Talk | null>(null);
  const voiceOn = useStudyVoice();
  const now = useResource(studyNow("desk", minutes));
  const mistakes = useResource(studyMistakes());
  const drafts = useResource(studyDrafts());
  const inbox = useResource(inboxCurrent());
  const devs = useResource(devicesRes());
  const checks = useResource(studyChecks());
  const [pageSel, setPage] = useState<string | null>(null);
  const [boardId, setBoardId] = useState<string | undefined>();
  const today = localDay();
  const notesPages = checks.data?.pages ?? [];
  const page = pageSel && notesPages.some((p) => p.page_id === pageSel) ? pageSel : firstPage(notesPages, today);
  const check = useCheck(page);

  const ipad = (devs.data ?? []).some((d) => d.kind === "ipad" && !d.revoked && d.last_seen != null && Date.now() / 1000 - d.last_seen < 120);
  const waiting = (drafts.data?.length ?? 0) + (inbox.data ? inbox.data.queued + (inbox.data.current?.status === "waiting" ? 1 : 0) : 0);
  // today's pages with gaps come first on the badge (pc.html "3 new"); otherwise what is waiting in drafts and the inbox
  const fresh = newGaps(notesPages, today);
  const badge = fresh ? `${fresh} new` : waiting ? String(waiting) : "";
  // /study/now is the heartbeat: when it fails, every place says so, even while older data stays on screen
  const down = !!now.error;

  // a session already open (maybe started on the phone) carries on here
  useEffect(() => { if (now.data?.state === "open" && now.data.session && !sid) setSid(now.data.session); }, [now.data, sid]);
  // what Cyph said last belongs to the place it was said on
  useEffect(() => setSaid(null), [place, page, live?.step?.q?.id, live?.step?.card?.id, !!live?.result, dissectKey(live?.result?.dissect)]);
  const onLive = useCallback((l: Live | null) => setLive(l), []);

  const go = (p: Place) => { setPlace(p); if (p !== "notes") setSorting(false); };
  const start = async (m?: number, kind?: string, topic?: string) => {
    if (starting) return;
    setStarting(true);
    try {
      if (!kind && now.data?.state === "open" && now.data.session) { setSid(now.data.session); go("questions"); return; }
      const v = await api.studyStart("desk", kind ?? (now.data?.state === "done" ? "more" : ""), topic, m ?? minutes);
      setSid(v.id); go("questions");
    } catch (e) { toast(errText(e)); } finally { setStarting(false); }
  };
  const drill = async (pid: string) => {
    try { const v = await api.studyStart("desk", "drill", undefined, undefined, pid); setSid(v.id); go("questions"); }
    catch (e) { setSaid({ text: errText(e), mood: "confused" }); }      // a failed drill leaves his open session as it was
  };
  const ask = async (message: string, extra: { question?: string; subject?: string } = {}) => {
    setSaid({ text: "Let me think…", mood: "think" });
    try { const r = await api.studyCyph({ message, ...extra }); setSaid({ text: r.say, mood: "happy" }); }
    catch (e) { setSaid({ text: now.error || /reach|server/i.test(errText(e)) ? DOWN : errText(e), mood: "confused" }); }
  };

  // the debrief runs inside the column: he tells Cyph about school, Cyph asks one thing back, then shows what he made of it
  const tell = async (text: string, finish = false) => {
    setTalk((t) => t && { ...t, busy: true, turns: text ? [...t.turns, { who: "you", text }] : t.turns });
    try {
      const r = await api.studyDebrief(text, finish);
      setTalk({ turns: r.turns, ask: r.ask, done: r.done, receipt: r.receipt ?? null, cards: r.cards, busy: false });
      if (r.done) invalidate("study");
    } catch (e) { setTalk((t) => t && { ...t, busy: false }); toast(errText(e)); }
  };

  const cyph = useMemo((): Said & { replies: Reply[] } => {
    if (down) return { text: DOWN, mood: "confused", replies: [{ label: "Retry", onPick: () => { void now.refresh(); invalidate("study"); } }] };
    if (talk) {
      if (talk.done) {
        const r = talk.receipt;
        const n = r?.drafts ?? talk.cards;
        const last = [...talk.turns].reverse().find((t) => t.who === "cyph")?.text ?? "";
        const bits = [n ? `I drafted ${n} card${n === 1 ? "" : "s"} from it.` : "Nothing new to add from that.", r?.flagged.length ? `I flagged ${r.flagged.join(", ")} to look at.` : "", r?.marks_changed ? `${r.marks_changed} topic mark${r.marks_changed === 1 ? "" : "s"} moved.` : ""];
        return { text: [last, ...bits].filter(Boolean).join("\n\n"), mood: "proud", replies: [
          ...(n ? [{ label: `Sort the ${n} card${n === 1 ? "" : "s"}`, onPick: () => { setTalk(null); setSorting(true); go("notes"); } }] : []),
          { label: "Back to today", onPick: () => setTalk(null) },
        ] };
      }
      const last = [...talk.turns].reverse().find((t) => t.who === "cyph")?.text;
      return { text: talk.busy ? "Listening…" : last || "Okay, spill. What did you do in school today? One thing is enough.", mood: talk.busy ? "think" : "curious",
        replies: talk.turns.length ? [{ label: "That's all for today", onPick: () => void tell("", true) }, { label: "Never mind", onPick: () => setTalk(null) }] : [{ label: "Never mind", onPick: () => setTalk(null) }] };
    }
    if (said) return { ...said, replies: said.replies ?? [] };
    const n = now.data;
    if (place === "today") {
      const text = !n ? "Getting tonight ready…"
        : n.state === "empty" ? "Add one page of notes and I'll build tonight's plan."
        : n.state === "done" ? "That's today done. Want a bit more, or tell me about school?"
        : n.state === "open" ? "You're partway through. Pick it up where you left off."
        : n.flags.length ? `${n.headline}\n\nHeads up: ${n.flags[0].name}, ${n.flags[0].reason}.` : n.headline || "Here's tonight. Press Start when you're ready.";
      return { text, mood: n?.state === "done" ? "proud" : "happy", replies: [
        { label: n?.state === "open" ? "Carry on" : "Start", onPick: () => void start() },
        { label: "Only 10 min", onPick: () => setMinutes(10) },
        ...(n?.debrief.done ? [] : [{ label: "Tell you about school", onPick: () => setTalk({ turns: [], ask: "", done: false, receipt: null, cards: 0, busy: false }) }]),
      ] };
    }
    if (place === "questions") {
      const st = live?.step;
      const q = st?.q;
      const text = !sid ? "Pick a topic and I'll give you 10 questions, weakest parts first."
        : st?.type === "card" ? "Say the answer in your head first, then check."
        : st?.result && q ? `${st.result.score ?? 0} out of ${st.result.max ?? q.marks}. ${st.result.headline ?? ""}`
        : q ? "Work it out by hand. Ask me for a hint if you're stuck; I won't give the answer away." : "Let's go.";
      const ctx = { question: q?.text ?? st?.card?.front, subject: q?.subject ?? st?.card?.subject };
      const d = st?.result?.dissect;
      const hint = () => void (async () => {
        if (!live) return;
        // over a dissection the hint keeps Fix line N and Explain it: the bubble is the only place they live (spec 3.17)
        const keep = d ? dissectReplies(d).filter((a) => a !== "hint").map((a) => ({ label: replyLabel(a, d), onPick: () => live.act?.(a) })) : undefined;
        try { const h = await api.studyHint(live.sid); setSaid({ text: h.hints.map((x, i) => `${i + 1}. ${x}`).join("\n") + (h.last ? "\n\nThat's every hint I have." : ""), mood: "think", replies: keep }); }
        catch (e) { setSaid({ text: errText(e), mood: "confused", replies: keep }); }
      })();
      if (live && d) return { text: d.say, mood: d.state === "fixed" ? "proud" : "think",
        replies: dissectReplies(d).map((a) => ({ label: replyLabel(a, d), onPick: () => (a === "hint" ? hint() : live.act?.(a)) })) };
      return { text, mood: st?.result ? ((st.result.score ?? 0) >= (st.result.max ?? 1) ? "proud" : "think") : "curious", replies: !live ? [] : [
        { label: "Hint", onPick: hint },
        { label: "Explain it", onPick: () => void ask("Explain how to do this question step by step, in simple words. Don't just give the final answer.", ctx) },
        { label: "Why this mark?", onPick: () => void ask(st?.result ? `I got ${st.result.score ?? 0} out of ${st.result.max ?? q?.marks ?? "?"}. Why did I lose marks, and what would get full marks?` : "What does a full-mark answer to this need?", ctx) },
      ] };
    }
    if (place === "notes" && !sorting && check.data) {
      const c = check.data;
      const said = checkLine(c, "pc");
      if (said.lines.length) {
        const u = c.lines.find((l) => l.mark === "unsure" && l.guess);
        const act = (label: string) => {
          switch (replyAction(label)) {
            case "confirm": return () => { if (u && page) void confirmLine(page, u.n, fixWord(u.text, u.guess).text); };
            case "test": return () => (c.topic_id ? void start(undefined, "topic", c.topic_id) : toast("This page has no topic yet."));
            case "explain": return () => void ask(`Explain these to me: ${c.missing.map((m) => m.point).join("; ")}`, { subject: c.subject });
            case "queue": return () => { if (page) void checkNow(page); };
            case "pick": return () => document.querySelector<HTMLElement>(".s3-checkpick select")?.focus();
            default: return () => {};
          }
        };
        return { text: said.lines.join("\n\n"), mood: said.mood, hot: said.hot, bold: said.bold, replies: said.replies.map((label) => ({ label, onPick: act(label) })) };
      }
    }
    if (place === "notes") {
      const c = inbox.data?.current;
      const text = c?.status === "waiting" ? `Next up is ${c.title}. Tell me which subject it's for and I'll read it.`
        : c?.status === "processing" ? `I'm reading ${c.title} now.`
        : drafts.data?.length ? `${drafts.data.length} draft cards are waiting. Keep the good ones, bin the rest.`
        : "Drop in slides, a PDF or a Flow export and I'll turn it into cards and questions.";
      return { text, mood: c?.status === "processing" ? "think" : "curious", replies: [
        { label: "Read the next file", onPick: () => { setSorting(false); document.querySelector<HTMLElement>(".s3-inbox .s3-go, .s3-drop .s3-go")?.focus(); } },
        { label: "Sort cards", onPick: () => setSorting(true) },
      ] };
    }
    const weakest = n?.weak[0];
    return { text: weakest ? `${weakest.name} is your weakest right now${weakest.score != null ? `, at ${Math.round(weakest.score)}%` : ""}.` : "Here's where you lose marks, by subject.", mood: "think", replies: [
      ...(weakest ? [{ label: "Practise the weakest", onPick: () => void start(undefined, "topic", weakest.id) }] : []),
      mistakes.data?.patterns.length
        ? { label: "Show what I got wrong", onPick: () => document.getElementById("s3-mistakes")?.scrollIntoView({ behavior: "smooth", block: "start" }) }
        : { label: "Why is this weak?", onPick: () => void ask(weakest ? `Why is ${weakest.name} my weakest topic? Use my recent answers.` : "Which topic am I weakest in, and why?", { subject: weakest?.subject }) },
    ] };
  }, [down, talk, said, place, now, live, sid, inbox.data, drafts.data, minutes, sorting, check.data, page, mistakes.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pc-study s3-root">
      <nav className="pc-rail" aria-label="Study">
        <button className="pc-back" onClick={() => goSmooth("home")}>← Home</button>
        <h1>CYPH<small>study</small></h1>
        {NAMES.map(([k, label]) => (
          <button key={k} className={"pc-nav" + (place === k ? " on" : "")} aria-current={place === k ? "page" : undefined} onClick={() => go(k)}>
            <i className="pc-pill" />
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[k]} /></svg>
            <span>{label}</span>
            {k === "notes" && badge && <b aria-label={fresh ? `${fresh} pages with gaps` : `${badge} waiting`}>{badge}</b>}
          </button>
        ))}
        <div className="pc-foot">
          <button type="button" className={"pc-voice-toggle" + (voiceOn ? " on" : "")} aria-pressed={voiceOn} onClick={() => setStudyVoice(!voiceOn)} title="Toggle Cyph speaking replies out loud">
            <span className="pc-voice-lbl"><i className="pc-voice-dot" aria-hidden="true" />Voice out</span>
            <em className={voiceOn ? "ne" : ""}>{voiceOn ? "On" : "Off"}</em>
          </button>
          {now.data && <div>streak<em>{now.data.streak.days} days</em></div>}
          {now.data?.test && <div>{now.data.test.title}<em className="am">{now.data.test.days} days</em></div>}
          <div>iPad<em className={ipad ? "ne" : ""}>{ipad ? "connected" : "not seen"}</em></div>
        </div>
      </nav>
      <main className="pc-main">
        <section className="pc-view" key={place + (sorting ? ":s" : "")}>
          {down && !(place === "questions" && sid) && <Down onRetry={() => { void now.refresh(); invalidate("study"); }} />}
          {place === "today" && (down && !now.data ? null
            : !now.data ? <p className="s3-dim">Getting tonight ready…</p>
            : <Today now={now.data} ipad={ipad} busy={starting} onStart={(m) => void start(m)} onResize={(m) => setMinutes(m)} onNotes={() => go("notes")} />)}
          {place === "notes" && <MyNotes sorting={sorting} onSort={setSorting} page={page} onPage={setPage} onOpenBoard={(id) => { setBoardId(id); go("boards"); }} />}
          {place === "boards" && <BoardPC initialBoardId={boardId} />}
          {place === "pen" && <PenPC />}
          {place === "exams" && <ExamsHub />}
          {place === "listen" && <Listen />}
          {place === "questions" && <Questions sid={sid} onLive={onLive} onPractise={(t) => void start(undefined, "topic", t)} onEnd={() => { setSid(null); setMinutes(undefined); invalidate("study"); go("today"); }} />}
          {place === "weak" && <><div className="pc-hd"><p>From your notes, your answers and your tests</p><h2>Where you're <i>weak</i></h2></div>
            <WeakSpots onPractise={(t) => void start(undefined, "topic", t)} flagged={(now.data?.flags ?? []).map((f) => f.topic_id)} roots={now.data?.roots ?? []} />
            <Mistakes onDrill={(p) => void drill(p)} onPractise={(t) => void start(undefined, "topic", t)} /></>}
        </section>
      </main>
      <CyphSays layout="column" mood={cyph.mood} text={cyph.text} replies={cyph.replies} hot={cyph.hot} bold={cyph.bold} speak={!down}
        onAsk={(t) => (talk && !talk.done ? void tell(t) : void ask(t, { question: live?.step?.q?.text, subject: live?.step?.q?.subject }))} />
    </div>
  );
}

function ExamsHub() {
  const [tab, setTab] = useState<"paper" | "coverage" | "marks">("paper");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="s3-chips">
        {([["paper", "Timed paper"], ["coverage", "Syllabus coverage"], ["marks", "Real marks"]] as const).map(([k, lbl]) => (
          <button key={k} className={"s3-chip" + (tab === k ? " s3-on" : "")} onClick={() => setTab(k)}>{lbl}</button>
        ))}
      </div>
      {tab === "paper" ? <Papers /> : tab === "coverage" ? <Coverage /> : <RealMarks />}
    </div>
  );
}

function Down({ onRetry }: { onRetry: () => void }) {
  return <div className="s3-fail">Cyph's server could not be reached. <button className="s3-btn" onClick={onRetry}>Retry</button></div>;
}
