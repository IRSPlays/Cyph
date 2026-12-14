import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { QUIET, checkLayout, eyebrow, inkBoxes, localDay, rowLabel, shelf } from "../../lib/notesCheck";
import { inboxCurrent, studyChecks, studyDrafts, studyLibrary, studyMatches, studyPageRes } from "../../lib/resources";
import { matchOptions } from "../../lib/study3";
import { invalidate, resource, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { NotesPage, PageCheck, StudyPage } from "../../lib/types";
import { checkNow, confirmLine, useCheck } from "../../lib/useNotesCheck";
import { CheckMarks, CoverageRow } from "../../study3/CheckMarks";
import { InboxCard } from "../../study3/InboxCard";
import { PageCanvas } from "../../study3/PageCanvas";
import { TopicMatches } from "../../study3/TopicMatches";
import { Triage } from "../../study3/Triage";
import { Unfiled } from "../../study3/Unfiled";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);
const NO_PAGE = resource<StudyPage | null>("study:page:none", [], async () => null);
/** The selected page's ink; with no page, an empty resource so the hook runs the same every render. */
const usePage = (pid: string | null) => useResource<StudyPage | null>(pid ? studyPageRes(pid) : NO_PAGE);

/** My notes: his notebook pages with Cyph's marks (laid out as docs/mockups/study3/pc.html, v3-notes), then the drafts to
 *  sort, what needs a topic and old topics to match. `page` is the selected page (StudyPC owns it, so Cyph's column can
 *  talk about it). `sorting` opens the draft deck full width (from Cyph's "Sort cards" or the debrief receipt). */
export function MyNotes({ sorting, onSort, page, onPage, onOpenBoard }: { sorting: boolean; onSort: (on: boolean) => void; page: string | null; onPage: (pid: string) => void; onOpenBoard?: (boardId: string) => void }) {
  const drafts = useResource(studyDrafts());
  const matches = useResource(studyMatches());
  const checks = useResource(studyChecks());
  const inbox = useResource(inboxCurrent());
  const [adding, setAdding] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const addRef = useRef<HTMLElement>(null);
  const n = drafts.data?.length ?? 0;
  const today = localDay();
  const pages = checks.data?.pages ?? [];
  const sel = pages.find((p) => p.page_id === page) ?? null;
  const { today: todays, week } = shelf(pages, today);
  const busyInbox = inbox.data?.current?.status === "waiting" || inbox.data?.current?.status === "processing";

  useEffect(() => { if (adding) addRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [adding]);

  if (sorting) return (
    <>
      <div className="pc-hd"><p>Keep the good ones, bin the rest</p><h2>Sort your <i>cards</i></h2></div>
      <Triage onDone={() => onSort(false)} />
    </>
  );
  const row = (p: NotesPage) => {
    const r = rowLabel(p, today);
    return (
      <button key={p.page_id} className={"s3-np" + (p.page_id === page ? " on" : "")} aria-current={p.page_id === page ? "true" : undefined} onClick={() => onPage(p.page_id)}>
        <i aria-hidden="true" /><span>{r.name}<small>{r.sub}</small></span>{r.gaps && <u>{r.gaps}</u>}
      </button>
    );
  };
  return (
    <>
      <div className="pc-hd"><p>{eyebrow(sel, today)}</p><h2>Your notes, <i>checked</i></h2></div>
      <div className="s3-notes">
        <nav className="s3-shelf" aria-label="Pages">
          {checks.error && !checks.data && <div className="s3-fail">Could not load your pages. <button className="s3-btn" onClick={() => void checks.refresh()}>Retry</button></div>}
          {todays.length > 0 && <h4>Today, from iPad</h4>}
          {todays.map(row)}
          {week.length > 0 && <h4>This week</h4>}
          {week.map(row)}
          {checks.data && !pages.length && <p className="s3-dim s3-shelf-empty">Pages you write on the iPad this week show up here, checked by Cyph.</p>}
          <button className="s3-add" aria-expanded={adding} onClick={() => setAdding((a) => !a)}>+ Import (Notes · Exam paper · Freeform board)</button>
        </nav>
        {sel ? <PageView key={sel.page_id} p={sel} quiet={!!checks.data?.quiet} /> : <div className="s3-wide s3-wide-empty">{checks.data ? <p className="s3-empty">No page picked yet. Write one on the iPad and it shows up here.</p> : <p className="s3-dim">Loading your pages…</p>}</div>}
      </div>
      {(adding || busyInbox) && (
        <section className="pc-sec" ref={addRef}>
          <h3>Import Station</h3>
          <InboxCard showCyph={false} onOpenBoard={onOpenBoard} />
        </section>
      )}
      <section className="pc-sec">
        <h3>Drafts</h3>
        {drafts.error && !drafts.data ? <div className="s3-fail">Could not load your drafts. <button className="s3-btn" onClick={() => void drafts.refresh()}>Retry</button></div>
          : n ? <div className="s3-row">
              <p>{n} card{n === 1 ? "" : "s"} Cyph drafted are waiting for you.</p>
              <button className="s3-go" disabled={accepting} onClick={async () => {
                setAccepting(true);
                try { const r = await api.studyApproveAll(); invalidate("study"); toast(`Accepted ${r.approved} card${r.approved === 1 ? "" : "s"}.`); }
                catch (e) { toast(errText(e)); } finally { setAccepting(false); }
              }}>{accepting ? "Accepting…" : `Accept all ${n} card${n === 1 ? "" : "s"}`}</button>
              <button className="s3-btn s3-main" onClick={() => onSort(true)}>Sort the {n} card{n === 1 ? "" : "s"}</button>
            </div>
          : <p className="s3-dim">No drafts waiting.</p>}
      </section>
      <section className="pc-sec"><h3>Needs a topic</h3><Unfiled /></section>
      {(matches.data?.length ?? 0) > 0 && <section className="pc-sec"><h3>Match old topics</h3><TopicMatches /></section>}
    </>
  );
}

/** The wide column: what state the check is in (when it is not simply done), the page with Cyph's marks, and coverage. */
function PageView({ p, quiet }: { p: NotesPage; quiet: boolean }) {
  const check = useCheck(p.page_id);
  const ink = usePage(p.page_id);
  const sheet = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const fit = () => setW(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const c = check.data;
  // one layout for the page's boxes and the "Also missing" list, over his ink as it was checked, so no point is lost
  const strokes = ink.data?.strokes;
  const lay = useMemo(() => (c ? checkLayout(c, w, c.changed ? [] : inkBoxes(strokes ?? [])) : null), [c, w, strokes]);
  return (
    <div className="s3-wide">
      {check.error && !c ? <div className="s3-fail">Could not load Cyph's check. <button className="s3-btn" onClick={() => void check.refresh()}>Retry</button></div>
        : c && <CheckState key={c.state} c={c} p={p} quiet={quiet} />}
      <div className="s3-sheet" ref={sheet}>
        {w > 0 && (
          <div className="s3-pagebox">
            <PageCanvas strokes={ink.data?.strokes ?? []} background={ink.data?.background ?? "lined"} width={w} />
            {c && lay && <CheckMarks check={c} layout={lay} onConfirm={(n, text) => void confirmLine(p.page_id, n, text)} />}
          </div>
        )}
        {ink.error && !ink.data && <div className="s3-fail s3-sheetfail">Could not load this page. <button className="s3-btn" onClick={() => void ink.refresh()}>Retry</button></div>}
      </div>
      {c && lay && <CoverageRow check={c} layout={lay} />}
    </div>
  );
}

/** The line above the page for every state but a plain done check. */
function CheckState({ c, p, quiet }: { c: PageCheck; p: NotesPage; quiet: boolean }) {
  const lib = useResource(studyLibrary());
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const run = (f: () => Promise<unknown>) => async () => { setBusy(true); try { await f(); } finally { setBusy(false); } };
  const pid = p.page_id;
  switch (c.state) {
    case "done":
      return c.changed ? <div className="s3-cstate"><p>You've written more since Cyph checked this page.</p><button className="s3-btn" disabled={busy} onClick={run(() => checkNow(pid))}>Check it again</button></div> : null;
    case "queued":
    case "reading":
      return <div className="s3-cstate" role="status"><span className="s3-spin" aria-hidden="true" /><p>Reading your page…</p></div>;
    case "needs_topic": {
      const opts = matchOptions((lib.data ?? []).find((s) => s.id === p.subject_id), "");
      return (
        <div className="s3-cstate s3-checkpick">
          <p>Which {p.subject || "subject"} topic is this page? Cyph checks it against that topic's points.</p>
          <label className="s3-pick">Topic
            <select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Pick the topic</option>
              {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <button className="s3-btn s3-main" disabled={!topic || busy} onClick={run(async () => {
            try { await api.studyCheckTopic(pid, topic); invalidate("study"); } catch (e) { toast(errText(e)); }
          })}>Check it</button>
        </div>
      );
    }
    case "needs_subject":
      return (
        <div className="s3-cstate s3-checkpick">
          <p>Which subject is {p.notebook || "this notebook"}? Cyph files the notebook there and checks the page.</p>
          <label className="s3-pick">Subject
            <select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Pick the subject</option>
              {(lib.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <button className="s3-btn s3-main" disabled={!topic || busy} onClick={run(async () => {
            try { await api.studyNotebookSubject(p.notebook_id, topic); await checkNow(pid); } catch (e) { toast(errText(e)); }
          })}>Check it</button>
        </div>
      );
    case "failed":
      return <div className="s3-cstate s3-cfail"><p>{c.error || "Cyph couldn't read this page."}</p><button className="s3-btn" disabled={busy} onClick={run(() => checkNow(pid))}>Try again</button></div>;
    case "empty":
      return <div className="s3-cstate"><p>Nothing written on this page yet.</p></div>;
    default:
      return (
        <div className="s3-cstate">
          <p>{quiet ? QUIET : "Cyph hasn't checked this page yet."}</p>
          <button className="s3-btn s3-main" disabled={busy} onClick={run(() => checkNow(pid))}>Check it now</button>
        </div>
      );
  }
}
