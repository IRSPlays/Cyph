/* The iPad notebook, full screen in the light paper style (docs/mockups/study3/devices.html screens 2 and 3): a white
   ruled sheet, page thumbnails beside it, the vertical pen palette on the right edge and a green handle that pulls Cyph in.
   After school a checked page carries Cyph's marks and he floats in on the right with what he found; in class he stays
   quiet behind one dark chip. Writing on the page is Ink.tsx's usePage, unchanged: pen, eraser, lasso, undo, saving. */
import "./notebook.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { MARGIN_X, PAGE_H, PAGE_W, RULE } from "../../lib/ink";
import { QUIET, checkLine, fixWord, leaveCheck, nbMode, padReplies, replyAction } from "../../lib/notesCheck";
import { studyChecks, studyLibrary, studyNotebooks, studyToday } from "../../lib/resources";
import { go } from "../../lib/route";
import { invalidate, useResource } from "../../lib/store";
import { matchOptions } from "../../lib/study3";
import { toast } from "../../lib/toast";
import type { PageCheck, StudyNotebook, StudyPage } from "../../lib/types";
import { checkNow, confirmLine, useCheck } from "../../lib/useNotesCheck";
import { CheckMarks } from "../../study3/CheckMarks";
import { CyphCanvas } from "../../ui/CyphCanvas";
import { closeCyph, errText, openCyph, studyHandoff, useOver } from "../kit";
import { setOverStudy, type StudyLine } from "../Over";
import { Tools, usePage } from "./Ink";
import { DEVICE } from "./Session";

/** The notebook to open: the one asked for, else the newest of the subject, else the newest of all. */
function pickNotebook(nbs: StudyNotebook[], id?: string, subject?: string): StudyNotebook | undefined {
  const byId = id ? nbs.find((n) => n.id === id) : undefined;
  if (byId) return byId;
  const newest = [...nbs].sort((a, b) => b.updated.localeCompare(a.updated));
  return (subject ? newest.find((n) => n.subject_id === subject) : undefined) ?? newest[0];
}

const PAPER = { "--rule": `${(RULE / PAGE_H) * 100}%`, "--margin": `${(MARGIN_X / PAGE_W) * 100}%`, "--col": `${(RULE / PAGE_W) * 100}%` } as React.CSSProperties;
const NOT_NOW = (label = "Not now") => ({ label, onPick: () => closeCyph() });
type Reply = StudyLine["replies"][number];
/** 2 or 3 replies on every line: the padding ones ("Okay", "Not now") just dismiss him. */
const padded = (rs: Reply[]): Reply[] => padReplies(rs.map((r) => r.label)).map((label, i) => rs[i] ?? NOT_NOW(label));

export function NotebookFull({ notebookId, pageId, subject, onClose, onBoards }: {
  notebookId?: string; pageId?: string; subject?: string; onClose: () => void; onBoards: () => void;
}) {
  const list = useResource(studyNotebooks());
  const today = useResource(studyToday());
  const checks = useResource(studyChecks());
  const ov = useOver();
  const nb = pickNotebook(list.data ?? [], notebookId, subject);
  const [pid, setPid] = useState<string | null>(pageId ?? null);
  const cur = nb ? (nb.pages.find((p) => p.id === pid) ?? nb.pages[nb.pages.length - 1]) : undefined;
  const n = cur && nb ? nb.pages.indexOf(cur) + 1 : 0;
  const [page, setPage] = useState<StudyPage | null>(null);
  const [said, setSaid] = useState<StudyLine | null>(null);
  const check = useCheck(cur?.id ?? null);
  const c = check.data && check.data.page_id === cur?.id ? check.data : null;
  const row = checks.data?.pages.find((p) => p.page_id === cur?.id);
  const quiet = !!checks.data?.quiet;
  const mode = nbMode(c ?? row?.check ?? null, quiet);
  const subjName = today.data?.subjects.find((s) => s.id === nb?.subject_id)?.name || row?.subject || "";
  const topic = c?.topic || row?.check?.topic || "";

  useEffect(() => {
    setPage(null);
    setSaid(null);
    const id = cur?.id;
    if (!id) return;
    let live = true;
    api.studyPage(id).then((p) => live && setPage(p)).catch((e) => toast(errText(e)));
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
  const onSaved = useCallback(() => { if (cur?.id) dirty.current.add(cur.id); }, [cur?.id]);

  // a check running: look again every few seconds until it lands
  useEffect(() => {
    if (mode !== "reading") return;
    const t = setInterval(() => void check.refresh(), 4000);
    return () => clearInterval(t);
  }, [mode, cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cyph floats in by himself once per page and state after school, when there is something to say; never in class
  useEffect(() => { closeCyph(); return () => closeCyph(); }, []);
  const opened = useRef("");
  useEffect(() => {
    if (quiet || !cur || !c) return;
    const want = mode === "marks" || c.state === "needs_topic" || c.state === "needs_subject" || c.state === "failed";
    const key = `${cur.id}:${c.state}`;
    if (want && opened.current !== key) { opened.current = key; openCyph(); }
  }, [quiet, cur?.id, c?.state, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPage = async () => {
    if (!nb) return;
    try { const p = await api.studyAddPage(nb.id, page?.background ?? "lined"); setPid(p.id); void list.refresh(); } catch (e) { toast(errText(e)); }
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
  }, [cur?.id, said, mode, c, page?.strokes.length, subjName]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => line && { ...line, replies: padded(line.replies) }, [line]);
  const latest = useRef(shown);
  latest.current = shown;
  const key = shown ? `${shown.mood}|${shown.status}|${shown.text}|${shown.replies.map((r) => r.label).join(",")}` : "";
  useEffect(() => {
    const l = latest.current;
    setOverStudy(l && { ...l, replies: l.replies.map((r, i) => ({ label: r.label, onPick: () => latest.current?.replies[i]?.onPick() })) }, "notebook");
  }, [key]);
  useEffect(() => () => setOverStudy(null, "notebook"), []);

  const info = mode === "marks" && !c?.changed ? "checked by Cyph" : cur ? `${topic || nb?.title || "Notes"}, page ${n}` : "";
  return (
    <div className="nbf" role="dialog" aria-label="Notebook" style={PAPER}>
      <header className="nbf-bar">
        <button className="nbf-back" onClick={onClose}>‹ Study</button>
        <span className="nbf-nm">{subjName || nb?.title || "Notebook"}{info && <small>{info}</small>}</span>
        <div className="nbf-seg" role="tablist" aria-label="Notebook or boards">
          <button role="tab" aria-selected="true" className="on">Notebook</button>
          <button role="tab" aria-selected="false" onClick={onBoards}>Boards</button>
        </div>
      </header>

      {!nb && (list.ready ? <MakeNotebook subject={subject} onMade={() => { void list.refresh(); setPid(null); }} /> : <div className="nbf-empty"><span className="ip-spin" /></div>)}
      {nb && cur && (page && page.id === cur.id
        ? <Sheet key={page.id} page={page} n={n} onSaved={onSaved} check={mode === "marks" ? c : null} hidePal={ov.open} />
        : <div className="nbf-scroll"><div className="nbf-pagebox nbf-loading"><span className="ip-spin" /></div></div>)}
      {nb && !cur && <div className="nbf-empty"><button className="nbf-btn go" onClick={() => void addPage()}>Add the first page</button></div>}

      {nb && (
        <nav className={"nbf-thumbs" + (ov.open ? " away" : "")} aria-label="Pages" aria-hidden={ov.open}>
          {nb.pages.map((p, i) => (
            <button key={p.id} className={p.id === cur?.id ? "on" : ""} aria-current={p.id === cur?.id ? "page" : undefined} aria-label={`page ${i + 1}`} onClick={() => setPid(p.id)}>p{i + 1}</button>
          ))}
          <button className="add" aria-label="new page" onClick={() => void addPage()}>+</button>
        </nav>
      )}

      {!quiet && c && (c.state === "needs_topic" || c.state === "needs_subject") && nb && <Pick c={c} nb={nb} />}

      <button className="nbf-handle" aria-label={ov.open ? "Push Cyph away" : "Pull Cyph in"} onClick={() => (ov.open ? closeCyph() : openCyph())}><i /></button>
      {mode === "quiet" && !ov.open && <Chip mood="rest" text={QUIET} />}
      {mode === "reading" && !ov.open && <Chip mood="think" text="Reading your page…" />}
    </div>
  );
}

/** The page he writes on, with Cyph's marks over it when the check is done, and the pen palette. */
function Sheet({ page, n, onSaved, check, hidePal }: { page: StudyPage; n: number; onSaved: () => void; check: PageCheck | null; hidePal: boolean }) {
  const pg = usePage({ page, onSaved, n });
  return (
    <>
      <div className="nbf-scroll ip-paper">
        <div className="nbf-pagebox">
          {pg.node}
          {check && <CheckMarks check={check} onConfirm={(ln, text) => void confirmLine(page.id, ln, text)} />}
        </div>
      </div>
      {pg.saved !== "saved" && <span className="nbf-save" role="status">{pg.saved === "saving" ? "saving…" : "on this iPad, sends when back online"}</span>}
      <div className={"nbf-pal" + (hidePal ? " away" : "")}><Tools k={pg.k} layout="pill" /></div>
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
