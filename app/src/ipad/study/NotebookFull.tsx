/* The iPad notebook, full screen: a school exercise book on a desk (docs/mockups/study3/notes-notebook-options.html,
   notebook 1) as wide as the iPad, the pen palette on the right edge and the page list in a drawer on the left. The book
   zooms, scrolls and turns as one object (useBook.ts); the pill bottom left switches between full width and the whole book.
   After school a checked page carries Cyph's marks and he floats in on the right with what he found; in class he stays
   quiet behind one dark chip. Writing on the page is Ink.tsx's usePage, unchanged: pen, eraser, lasso, undo, saving.
   A blurt page (kind "blurt") is the same sheet with a timer and Done in the top bar; its marks come with the "What you
   left out" sheet (Blurt.tsx) in place of Cyph's floating panel. */
import "./notebook.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { PAGE_H, PAGE_W } from "../../lib/ink";
import { QUIET, blurtClock, blurtSays, checkLine, fixWord, inkBoxes, leaveCheck, nbMode, padReplies, pickNotebook, replyAction } from "../../lib/notesCheck";
import { studyChecks, studyLibrary, studyNotebooks, studyToday } from "../../lib/resources";
import { go } from "../../lib/route";
import { invalidate, useResource } from "../../lib/store";
import { matchOptions } from "../../lib/study3";
import { getPencilOnly, setPencilOnly } from "../../lib/pencil";
import { pageBeside } from "../../lib/bookView";
import { cardBox } from "../../lib/inkCard";
import { toast } from "../../lib/toast";
import type { PageCheck, StudyCard, StudyNotebook, StudyPage } from "../../lib/types";
import { checkNow, confirmLine, useCheck } from "../../lib/useNotesCheck";
import { CheckMarks } from "../../study3/CheckMarks";
import { CyphCanvas } from "../../ui/CyphCanvas";
import { CyphButton } from "./CyphButton";
import { askHandoff, closeCyph, errText, openCyph, openNotebook, studyHandoff, useIPadPrefs, useOver } from "../kit";
import { setOverStudy, type StudyLine } from "../Over";
import { BlurtResult, BlurtStart, explainPrompt } from "./Blurt";
import { Tools, usePage } from "./Ink";
import { ZoomPill } from "./BoardParts";
import { InkCard } from "./InkCard";
import { DEVICE } from "./Session";
import { BookPaper, PagesButton, PagesDrawer } from "./NotebookPages";
import { useBook } from "./useBook";
import { RulerOn } from "./RulerOn";
import { useStylusGuard } from "./useStylusGuard";

const NOT_NOW = (label = "Not now") => ({ label, onPick: () => closeCyph() });
type Reply = StudyLine["replies"][number];
/** 2 or 3 replies on every line: the padding ones ("Okay", "Not now") just dismiss him. */
const padded = (rs: Reply[]): Reply[] => padReplies(rs.map((r) => r.label)).map((label, i) => rs[i] ?? NOT_NOW(label));

export function NotebookFull({ notebookId, pageId, subject, timer, onClose, onBoards }: {
  notebookId?: string; pageId?: string; subject?: string; timer?: number | null; onClose: () => void; onBoards: () => void;
}) {
  const list = useResource(studyNotebooks());
  const today = useResource(studyToday());
  const checks = useResource(studyChecks());
  const ov = useOver();
  const [pid, setPid] = useState<string | null>(pageId ?? null);
  // a notebook or page just made (a blurt, "+") may not be in the list yet: look again once before falling back to another
  const [looked, setLooked] = useState<string | null>(null);
  const want = `${notebookId ?? ""}/${pid ?? ""}`;
  const byId = notebookId ? list.data?.find((x) => x.id === notebookId) : undefined;
  const waiting = !!list.data && looked !== want &&
    ((!!notebookId && !byId) || (!!pid && !(list.data.find((x) => x.id === (notebookId ?? x.id) && x.pages.some((p) => p.id === pid)))));
  useEffect(() => { if (waiting) void list.refresh().finally(() => setLooked(want)); }, [waiting, want]); // eslint-disable-line react-hooks/exhaustive-deps
  const nb = waiting ? undefined : pickNotebook(list.data ?? [], notebookId, subject);
  const cur = nb ? (nb.pages.find((p) => p.id === pid) ?? nb.pages[nb.pages.length - 1]) : undefined;
  const n = cur && nb ? nb.pages.indexOf(cur) + 1 : 0;
  const [page, setPage] = useState<StudyPage | null>(null);
  const [said, setSaid] = useState<StudyLine | null>(null);
  const [pencilOnly, setPO] = useState(() => getPencilOnly());
  const [zoom, setZoom] = useState(1);                  // 1 = the book fills the width; kept across pages
  const [pagesOpen, setPagesOpen] = useState(false);
  const [enter, setEnter] = useState(0);                // which side the next page slides in from (1 right, -1 left, 0 none)
  const toggleZoom = useRef<(() => void) | null>(null);
  const togglePencil = () => { const next = !pencilOnly; setPO(next); setPencilOnly(next); toast(next ? "Pencil only: one finger scrolls, and swipes to turn the page." : "Touch + Pencil can draw. Swipe with two fingers to turn the page."); };
  const check = useCheck(cur?.id ?? null);
  const c = check.data && check.data.page_id === cur?.id ? check.data : null;
  const row = checks.data?.pages.find((p) => p.page_id === cur?.id);
  const quiet = !!checks.data?.quiet;
  const mode = nbMode(c ?? row?.check ?? null, quiet);
  const subj = today.data?.subjects.find((s) => s.id === nb?.subject_id);
  const subjName = subj?.name || row?.subject || "";
  const topic = c?.topic || row?.check?.topic || "";
  const lib = useResource(studyLibrary());

  // ---- blurt mode: a blank page from memory, a timer that never cuts him off, Done, then "What you left out"
  // from the page, or before it loads from its check or its row, so the quiet chip, thumbnails and Cyph never flicker
  const blurt = !!cur && ((!!page && page.id === cur.id && page.kind === "blurt") || c?.kind === "blurt" || row?.kind === "blurt");
  const blurtTopic = useMemo(() => {
    const tid = page?.topic_id || c?.topic_id;
    for (const s of lib.data ?? []) { const t = [...s.topics, ...(s.upper ?? []), ...(s.lower ?? [])].find((x) => x.id === tid); if (t) return t.name; }
    return c?.topic || "";
  }, [lib.data, page?.topic_id, c?.topic_id, c?.topic]);
  const marked = blurt && c?.state === "done" && !c.changed && c.lines.length > 0;   // nothing read is not a mark: Done and Try again stay
  const [finishing, setFinishing] = useState(false);
  const [resOpen, setResOpen] = useState(false);
  const [again, setAgain] = useState(false);
  const flush = useRef<(() => Promise<boolean>) | null>(null);
  const endAt = useRef<number | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const timing = blurt && !!timer && !marked && c?.state !== "done";
  useEffect(() => {
    if (!timing) return;
    if (endAt.current == null) endAt.current = Date.now() + timer! * 60000;
    const tick = () => setLeft((endAt.current! - Date.now()) / 1000);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [timing]); // eslint-disable-line react-hooks/exhaustive-deps
  // the sheet belongs to one page; it slides in by itself once when that page's marks land
  useEffect(() => { setResOpen(false); setAgain(false); }, [cur?.id]);
  // and again on every new marking (Done after more writing): it re-arms whenever the page is not marked
  const shownRes = useRef("");
  useEffect(() => {
    if (!cur) return;
    if (!marked) { if (shownRes.current === cur.id) shownRes.current = ""; return; }
    if (shownRes.current === cur.id) return;
    shownRes.current = cur.id;
    closeCyph();
    setResOpen(true);
  }, [marked, cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = useRef(false);                           // a second tap lands before the state does
  const finish = async () => {
    if (!cur || busy.current) return;
    busy.current = true;
    setFinishing(true);
    try {
      if (flush.current && !(await flush.current())) { toast("Your page hasn't reached Cyph yet. Press Done again once you're back online."); return; }
      dirty.current.delete(cur.id);
      await api.studyCheckPage(cur.id);                  // he asked, so it runs at once, in class too
      invalidate("study");
      await check.refresh();
    } catch (e) { toast(errText(e)); } finally { busy.current = false; setFinishing(false); }
  };
  const toStudy = (hand: () => void) => { hand(); onClose(); go("study"); };
  const sortCards = () => toStudy(() => studyHandoff("sort"));
  const lesson = () => c && toStudy(() => askHandoff(explainPrompt(blurtTopic || c.topic, c), nb?.subject_id));

  // turning: the next page is asked for as this one slides away, so it is there when the slide ends
  const ahead = useRef<{ id: string; page: Promise<StudyPage> } | null>(null);
  const turn = (step: -1 | 1) => {
    const to = nb && cur && !blurt ? pageBeside(nb.pages.map((p) => p.id), cur.id, step) : null;
    return to ? () => { setEnter(step); setPid(to); } : null;
  };
  useEffect(() => {
    setPage(null);
    setSaid(null);
    const id = cur?.id;
    if (!id) return;
    let live = true;
    const coming = ahead.current?.id === id ? ahead.current.page : api.studyPage(id);
    ahead.current = null;
    coming.then((p) => live && setPage(p)).catch((e) => toast(errText(e)));
    return () => { live = false; };
  }, [cur?.id]);

  // leaving a page he wrote on (or that changed since its check) asks for a check after school; in class nothing is queued
  const dirty = useRef(new Set<string>());
  // the last state seen, written after commit (never during render): on a switch A→B every cleanup runs before B's effects,
  // so A's cleanup still sees A's snapshot, and leaveCheck ignores a snapshot that is not A's
  const state = useRef({ id: "", quiet, changed: false });
  useEffect(() => { state.current = { id: cur?.id ?? "", quiet, changed: !!c?.changed }; });
  useEffect(() => {
    const id = cur?.id;
    return () => {
      if (!id) return;
      const ask = leaveCheck(id, dirty.current, state.current);
      dirty.current.delete(id);
      if (!ask) return;
      // the page's last save goes out as it unmounts; give it a moment to land before the check reads the page
      setTimeout(() => void checkNow(id), 900);
    };
  }, [cur?.id]);
  const [wrote, setWrote] = useState("");               // a page he has written on since it was opened (an "empty" check is stale)
  const onSaved = useCallback(() => { if (cur?.id) { dirty.current.add(cur.id); setWrote(cur.id); } }, [cur?.id]);

  // a check running: look again every few seconds until it lands
  useEffect(() => {
    if (mode !== "reading") return;
    const t = setInterval(() => void check.refresh(), 4000);
    return () => clearInterval(t);
  }, [mode, cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cyph starts closed, small in the top-right corner. He never opens by himself on a page: when he has something
  // to say, a dot shows on him. Only a blurt he pressed Done on opens him, to say it could not be marked.
  const [ruler, setRuler] = useState(false);
  useEffect(() => { closeCyph(); return () => closeCyph(); }, []);
  const opened = useRef("");
  const cyphWaits = !!cur && !!c && !blurt && !quiet && (mode === "marks" || c.state === "needs_topic" || c.state === "needs_subject" || c.state === "failed");
  useEffect(() => {
    if (!cur || !c || !blurt) return;
    const key = `${cur.id}:${c.state}`;
    if ((c.state === "failed" || c.state === "empty") && opened.current !== key) { opened.current = key; openCyph(); }
  }, [cur?.id, c?.state, blurt]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPage = async () => {
    if (!nb) return;
    try { const p = await api.studyAddPage(nb.id, page?.background ?? "lined"); setPagesOpen(false); setEnter(1); setPid(p.id); void list.refresh(); } catch (e) { toast(errText(e)); }
  };
  const testMe = async (topicId: string) => {
    if (!topicId) return void toast("This page has no topic yet.");
    try { const v = await api.studyStart(DEVICE, "topic", topicId); studyHandoff("questions", v.id); onClose(); go("study"); } catch (e) { toast(errText(e)); }
  };
  const explain = async (pc: PageCheck) => {
    setSaid({ text: "Let me think…", mood: "think", replies: [], status: "thinking it through" });
    try {
      const r = await api.studyCyph({ message: `Explain these to me: ${pc.missing.map((m) => m.point).join("; ")}`, subject: pc.subject || subjName || undefined });
      setSaid({ text: r.say, mood: "happy", replies: [{ label: "Test me", onPick: () => void testMe(pc.topic_id) }, NOT_NOW("Thanks")], status: "explaining the gaps" });
    } catch (e) { setSaid({ text: errText(e), mood: "confused", replies: [{ label: "Try again", onPick: () => void explain(pc) }, NOT_NOW()] }); }
  };

  // what Cyph says beside this page (the real Over panel shows it)
  const line = useMemo((): StudyLine | null => {
    if (!cur) return null;
    if (said) return said;
    if (blurt) {
      if (finishing || mode === "reading") return { text: "Reading your page…", mood: "think", status: "reading your page", replies: [] };
      const says = c ? blurtSays(c.state, wrote === cur?.id || !!page?.strokes.length, c.lines.length) : null;
      if (says) {
        const act: Record<string, () => void> = { "Try again": () => { closeCyph(); void finish(); }, "Keep writing": () => closeCyph() };
        return { text: says.text, mood: says.mood, status: c?.state === "failed" ? "couldn't read it" : "waiting for your writing", replies: says.replies.map((label) => act[label] ? { label, onPick: act[label] } : NOT_NOW(label)) };
      }
      if (marked) return { text: "I put what you left out in the sheet on the right.", mood: "curious", status: "marked your blurt", replies: [{ label: "Show me", onPick: () => { closeCyph(); setResOpen(true); } }] };
      return { text: `Write everything you remember about ${blurtTopic || "this topic"}. No notes, no slides. Press Done when you run dry.`, mood: "curious", status: "blurting", replies: [{ label: "Done", onPick: () => { closeCyph(); void finish(); } }, NOT_NOW("Keep writing")] };
    }
    if (mode === "quiet") return { text: QUIET, mood: "rest", status: "quiet in class", replies: [{ label: "Check it now", onPick: () => void checkNow(cur.id) }, NOT_NOW("Okay")] };
    if (c && c.state !== "unchecked" && c.state !== "empty") {
      const l = checkLine(c, "ipad");
      if (l.lines.length) {
        const u = c.lines.find((x) => x.mark === "unsure" && x.guess);
        const act = (label: string) => {
          switch (replyAction(label)) {
            case "confirm": return () => { if (u) void confirmLine(c.page_id, u.n, fixWord(u.text, u.guess).text); };
            case "test": return () => void testMe(c.topic_id);
            case "explain": return () => void explain(c);
            case "queue": return () => void checkNow(c.page_id);
            case "pick": return () => document.querySelector<HTMLElement>(".nbf-pick select")?.focus();
            default: return () => {};
          }
        };
        const replies = l.replies.map((label) => ({ label, onPick: act(label) }));
        const red = l.lines[0].match(/\d+ red box(es)?/)?.[0];
        return { text: l.lines.join("\n\n"), lines: l.lines, mood: l.mood, replies, bold: l.bold, hot: red ? [red] : [],
          status: c.state === "done" ? "checked your page" : c.state === "reading" || c.state === "queued" ? "reading your page" : "needs you" };
      }
    }
    if (c?.state === "empty" || (page && !page.strokes.length)) return { text: "Write your notes on this page. When you're done, I'll check them against your topic.", mood: "happy", replies: [{ label: "New page", onPick: () => void addPage() }, NOT_NOW("Okay")] };
    return { text: "Done writing? I'll check this page against your topic's points.", mood: "curious", replies: [{ label: "Check it now", onPick: () => void checkNow(cur.id) }, NOT_NOW("Not yet")] };
  }, [cur?.id, said, mode, c, page?.strokes.length, subjName, blurt, finishing, marked, blurtTopic, wrote]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => line && { ...line, replies: padded(line.replies) }, [line]);
  const latest = useRef(shown);
  latest.current = shown;
  const key = shown ? `${shown.mood}|${shown.status}|${shown.text}|${shown.replies.map((r) => r.label).join(",")}` : "";
  useEffect(() => {
    const l = latest.current;
    setOverStudy(l && { ...l, replies: l.replies.map((r, i) => ({ label: r.label, onPick: () => latest.current?.replies[i]?.onPick() })) }, "notebook");
  }, [key]);
  useEffect(() => () => setOverStudy(null, "notebook"), []);

  const info = blurt ? `Blurt: ${blurtTopic || "a topic"}` : mode === "marks" && !c?.changed ? "checked by Cyph" : cur ? `${topic || nb?.title || "Notes"}, page ${n}` : "";
  const reading = blurt ? finishing || mode === "reading" : mode === "reading";
  const pushed = ov.open || (blurt && resOpen);
  return (
    <div className="nbf bkf" role="dialog" aria-label="Notebook" style={{ "--z": zoom, "--subj": subj?.color ?? "#1f8a3a" } as React.CSSProperties}>
      <header className="nbf-bar">
        <button className="nbf-back" onClick={onClose}>‹ Study</button>
        <span className="nbf-nm">{subjName || nb?.title || "Notebook"}{info && <small>{info}</small>}</span>
        {nb && cur && !blurt && <PagesButton n={n} of={nb.pages.length} open={pagesOpen} onToggle={() => setPagesOpen(!pagesOpen)} />}
        <div className="nbf-seg" role="tablist" aria-label="Notebook or boards">
          <button role="tab" aria-selected="true" className="on">Notebook</button>
          <button role="tab" aria-selected="false" onClick={onBoards}>Boards</button>
        </div>
        <div className="nbf-right">
        <button className={"nbf-btn" + (pencilOnly ? " go" : "")} aria-pressed={pencilOnly} onClick={togglePencil} title="Apple Pencil only mode">
          {pencilOnly ? "Pencil only" : "Touch + Pencil"}
        </button>
        {blurt && (
          <div className="nbf-blz">
            {timing && left != null && <span className={"nbf-timer" + (left <= 0 ? " up" : "")} role="timer" aria-live={left <= 0 ? "polite" : "off"}>{blurtClock(left)}</span>}
            {marked
              ? !resOpen && <button className="nbf-btn" onClick={() => { closeCyph(); setResOpen(true); }}>What you left out</button>
              : <button className="nbf-btn go" disabled={reading} onClick={() => void finish()}>Done</button>}
          </div>
        )}
        {!marked && <CyphButton open={ov.open} waiting={cyphWaits} onToggle={openCyph} />}
        </div>
      </header>

      {!nb && (list.ready && !waiting ? <MakeNotebook subject={subject} onMade={() => { void list.refresh(); setPid(null); }} /> : <div className="nbf-empty"><span className="ip-spin" /></div>)}
      {nb && cur && (page && page.id === cur.id
        ? <Sheet key={page.id} page={page} n={n} onSaved={onSaved} check={mode === "marks" ? c : null} hidePal={pushed} flush={flush} zoom={zoom} onZoom={setZoom} turn={turn} enter={enter} toggle={toggleZoom} ruler={{ on: ruler, toggle: () => setRuler(!ruler) }} />
        : <div className="nbf-empty nbf-late"><span className="ip-spin" /></div>)}
      {ruler && cur && <RulerOn />}
      {nb && !cur && <div className="nbf-empty"><button className="nbf-btn go" onClick={() => void addPage()}>Add the first page</button></div>}

      {nb && !blurt && <PagesDrawer pages={nb.pages} cur={cur?.id} open={pagesOpen} onPick={(id) => { setPagesOpen(false); setEnter(0); setPid(id); }} onAdd={() => void addPage()} onClose={() => setPagesOpen(false)} />}

      {nb && cur && <ZoomPill zoom={zoom} onReset={() => toggleZoom.current?.()} />}
      {!quiet && c && (c.state === "needs_topic" || c.state === "needs_subject") && nb && <Pick c={c} nb={nb} />}

      {marked && c && (
        <BlurtResult check={c} topic={blurtTopic || c.topic} open={resOpen} onClose={() => setResOpen(false)}
          onSort={sortCards} onExplain={lesson} onAgain={() => { setResOpen(false); setAgain(true); }} />
      )}
      {marked && <button className="nbf-handle" aria-label={resOpen ? "Push the sheet away" : "Pull in what you left out"} onClick={() => setResOpen(!resOpen)}><i /></button>}
      {mode === "quiet" && !blurt && !ov.open && <Chip mood="rest" text={QUIET} />}
      {reading && !ov.open && <Chip mood="think" text="Reading your page…" />}
      {again && c && (
        <BlurtStart subject={nb?.subject_id ?? undefined} topic={c.topic_id || page?.topic_id} onClose={() => setAgain(false)}
          onGo={(p, b, m) => { setAgain(false); openNotebook({ notebookId: b, pageId: p, timer: m }); }} />
      )}
    </div>
  );
}

/** The page he writes on, with Cyph's marks over it when the check is done, and the pen palette. */
function Sheet({ page, n, onSaved, check, hidePal, flush, zoom, onZoom, turn, enter, toggle, ruler }: {
  page: StudyPage; n: number; onSaved: () => void; check: PageCheck | null; hidePal: boolean; flush?: React.RefObject<(() => Promise<boolean>) | null>;
  zoom: number; onZoom: (z: number) => void; turn: (step: -1 | 1) => (() => void) | null; enter: number; toggle: React.RefObject<(() => void) | null>;
  ruler: { on: boolean; toggle: () => void };
}) {
  const pg = usePage({ page, onSaved, n, paper: (bg) => <BookPaper bg={bg} /> });
  const { palm } = useIPadPrefs();
  const scroll = useRef<HTMLDivElement>(null);
  const book = useRef<HTMLDivElement>(null);
  const flip = useBook(scroll, book, { zoom, onZoom, palm, turn });
  useEffect(() => { toggle.current = flip; });
  useStylusGuard(scroll);
  const [making, setMaking] = useState(false);
  const [inkCard, setInkCard] = useState<{ card: StudyCard; read: string; conf: number } | null>(null);
  useEffect(() => { if (flush) flush.current = pg.flush; });
  useEffect(() => { setInkCard(null); }, [page.id]);
  const box = cardBox(pg.strokes, pg.k.sel, pg.k.loop, !!page.image_id);
  const makeCard = async () => {
    if (!box || making) return;
    setMaking(true);
    try {
      await pg.flush();
      const res = await api.studyInkCard(page.id, box);
      pg.k.clearLoop();
      setInkCard(res);
    } catch (e) { toast(errText(e)); } finally { setMaking(false); }
  };
  // the marks keep off his ink as it was checked; once he writes again (changed) a gap box may sit under new writing on purpose
  // frozen per marking, so a box does not jump while his new writing is still saving
  const marking = check ? `${check.page_id}:${check.state}:${check.changed}:${check.lines.length}` : "";
  const ink = useMemo(() => (check && !check.changed ? inkBoxes(pg.strokes) : []), [marking]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div ref={scroll} className="nbf-scroll ip-paper" data-book="1" style={{ "--z": zoom } as React.CSSProperties}>
        <div ref={book} className={"nbf-book" + (enter > 0 ? " from-r" : enter < 0 ? " from-l" : "")}>
          <span className="nbf-spine" aria-hidden="true" />
          <div className="nbf-pagebox">
            {pg.node}
            {check && <CheckMarks check={check} ink={ink} onConfirm={(ln, text) => void confirmLine(page.id, ln, text)} />}
            {box && !inkCard && (
              <button className="nbf-mkcard" disabled={making} onClick={() => void makeCard()} style={{ left: `${((box[0] + box[2]) / 2 / PAGE_W) * 100}%`, top: `${(box[3] / PAGE_H) * 100}%` }}>
                {making ? "Reading…" : "Make a card"}
              </button>
            )}
          </div>
        </div>
      </div>
      {inkCard && <InkCard card={inkCard.card} read={inkCard.read} conf={inkCard.conf} onDone={() => setInkCard(null)} />}
      {pg.saved !== "saved" && <span className="nbf-save" role="status">{pg.saved === "saving" ? "saving…" : "on this iPad, sends when back online"}</span>}
      <div className={"nbf-pal" + (hidePal ? " away" : "")}><Tools k={pg.k} layout="pill" ruler={ruler} /></div>
    </>
  );
}

/** The dark chip bottom right: Cyph's resting face and one line (in class, or while he reads the page). */
function Chip({ mood, text }: { mood: string; text: string }) {
  return (
    <div className="nbf-quiet" role="status">
      <span className="nbf-qface"><CyphCanvas fill={1} max={4} live={false} onEngine={(e) => e?.setMood(mood, 8)} /></span>
      {text}
    </div>
  );
}

/** He picks the topic (or the notebook's subject) when Cyph can't tell; nothing guesses. */
function Pick({ c, nb }: { c: PageCheck; nb: StudyNotebook }) {
  const lib = useResource(studyLibrary());
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const topic = c.state === "needs_topic";
  const opts = topic ? matchOptions((lib.data ?? []).find((s) => s.id === nb.subject_id), "") : (lib.data ?? []).map((s) => ({ id: s.id, name: s.name }));
  const submit = async () => {
    setBusy(true);
    try {
      if (topic) { await api.studyCheckTopic(c.page_id, v); invalidate("study"); }
      else { await api.studyNotebookSubject(nb.id, v); await checkNow(c.page_id); }
    } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="nbf-pick">
      <p>{topic ? "Which topic is this page? I check it against that topic's points." : `Which subject is ${nb.title}? I'll file the notebook there and check the page.`}</p>
      <select value={v} onChange={(e) => setV(e.target.value)} aria-label={topic ? "topic" : "subject"}>
        <option value="">{topic ? "Pick the topic" : "Pick the subject"}</option>
        {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <button className="nbf-btn go" disabled={!v || busy} onClick={() => void submit()}>Check it</button>
    </div>
  );
}

function MakeNotebook({ subject, onMade }: { subject?: string; onMade: () => void }) {
  const [name, setName] = useState("");
  const make = async () => { try { await api.studyAddNotebook(name.trim(), subject); onMade(); } catch (e) { toast(errText(e)); } };
  return (
    <div className="nbf-empty">
      <div className="nbf-make">
        <h3>No notebooks yet</h3>
        <p>Make one, then write with the Apple Pencil. Pages save themselves, even offline.</p>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Chem notes" aria-label="notebook name" onKeyDown={(e) => e.key === "Enter" && name.trim() && void make()} />
        <button className="nbf-btn go" disabled={!name.trim()} onClick={() => void make()}>Make it</button>
      </div>
    </div>
  );
}
