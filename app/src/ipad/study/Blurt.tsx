/* Blurting on the iPad (spec 3.8): he picks a topic, writes everything he remembers on a blank page, and Cyph marks it the
   way he marks notes. No v3 mockup covers it, so both sheets are drawn in the light paper style of d-ipad-check: the start
   sheet over whatever is open, and "What you left out", which slides in from the right where Cyph's panel would float. */
import "./notebook.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../lib/api";
import { blurtLine, blurtPick } from "../../lib/notesCheck";
import { studyLibrary } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { matchOptions } from "../../lib/study3";
import { toast } from "../../lib/toast";
import type { PageCheck } from "../../lib/types";
import { CyphCanvas } from "../../ui/CyphCanvas";
import { errText } from "../kit";

const TIMERS: [number | null, string][] = [[null, "Off"], [5, "5 min"], [10, "10 min"]];

/** The start sheet: subject, topic (that subject's syllabus topics, upper sec first), a timer, and Start blurting. `topic`
 *  arrives chosen from a Weak spots row or "Blurt again". */
export function BlurtStart({ subject, topic, onGo, onClose }: {
  subject?: string; topic?: string; onGo: (pageId: string, notebookId: string, minutes: number | null) => void; onClose: () => void;
}) {
  const lib = useResource(studyLibrary());
  const subs = useMemo(() => (lib.data ?? []).filter((s) => matchOptions(s, "").length), [lib.data]);
  // a preset topic counts only if it is on the syllabus (blurtPick); the first pick waits for the library
  const [sid, setSid] = useState("");
  const [tid, setTid] = useState("");
  const [mins, setMins] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current || !lib.data) return;
    picked.current = true;
    const p = blurtPick(subs, subject, topic);
    setSid(p.sid); setTid(p.tid);
  }, [lib.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const opts = matchOptions(subs.find((s) => s.id === sid), "");
  const ready = opts.some((o) => o.id === tid);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);

  const go = async () => {
    if (!ready) return;
    setBusy(true);
    try { const r = await api.studyBlurt(tid); onGo(r.page.id, r.notebook_id, mins); }
    catch (e) { toast(errText(e)); setBusy(false); }
  };
  // on document.body, so no page's stacking or transform can hold it under the page (it is styled on its own)
  return createPortal(
    <div className="blz-scrim" onClick={onClose}>
      <div className="blz-start" role="dialog" aria-modal="true" aria-labelledby="blz-h" onClick={(e) => e.stopPropagation()}>
        <h3 id="blz-h">Blurt a topic</h3>
        <p>Write everything you remember on a blank page. No notes, no slides. I'll mark it like your notes.</p>
        {lib.error && !lib.data && <p className="blz-err">Could not load your topics. <button className="nbf-btn" onClick={() => void lib.refresh()}>Retry</button></p>}
        {!lib.data && !lib.error && <p className="blz-dim">Loading topics…</p>}
        {lib.data && !subs.length && <p className="blz-dim">No syllabus topics yet. Add a subject's syllabus first.</p>}
        {subs.length > 0 && (
          <>
            <label className="blz-f"><span>Subject</span>
              <select value={sid} onChange={(e) => { setSid(e.target.value); setTid(""); }}>{subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </label>
            <label className="blz-f"><span>Topic</span>
              <select value={tid} onChange={(e) => setTid(e.target.value)}>
                <option value="">Pick the topic</option>
                {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
            <div className="blz-f"><span id="blz-t">Timer</span>
              <div className="blz-seg" role="radiogroup" aria-labelledby="blz-t">
                {TIMERS.map(([m, l]) => <button key={l} role="radio" aria-checked={mins === m} className={mins === m ? "on" : ""} onClick={() => setMins(m)}>{l}</button>)}
              </div>
            </div>
          </>
        )}
        <div className="blz-acts">
          <button className="nbf-btn" onClick={onClose}>Cancel</button>
          <button className="nbf-btn go" disabled={!ready || busy} onClick={() => void go()}>{busy ? "Starting…" : "Start blurting"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** "What you left out": Cyph's line and its three replies, then Wrong (his line → the fix), Missing (point, slide) and
 *  Solid, then the draft cards from the gaps and a lesson on the topic. It takes the place of Cyph's floating panel. */
export function BlurtResult({ check, topic, open, onClose, onSort, onExplain, onAgain }: {
  check: PageCheck; topic: string; open: boolean; onClose: () => void; onSort: () => void; onExplain: () => void; onAgain: () => void;
}) {
  const l = blurtLine(check);
  const act = [onSort, onExplain, onAgain];
  const wrong = check.lines.filter((x) => x.mark === "wrong");
  const k = check.cards;
  return (
    <aside className={"blz-res" + (open ? " on" : "")} role="dialog" aria-label="What you left out" aria-hidden={!open} inert={!open}>
      <header>
        <div><h3>What you left out</h3><small>{topic ? `Blurt: ${topic}` : "Blurt"}</small></div>
        <button className="blz-x" aria-label="Close" onClick={onClose}>×</button>
      </header>
      <div className="blz-cy">
        <span className="blz-face"><CyphCanvas fill={1} max={4} live={false} onEngine={(e) => e?.setMood(l.mood, 8)} /></span>
        <div className="blz-says">
          <p className="blz-bub">{l.text}</p>
          <div className="blz-qr">{l.replies.map((r, i) => <button key={r} className={i === 0 ? "m1" : ""} onClick={act[i]}>{r}</button>)}</div>
        </div>
      </div>
      <div className="blz-groups">
        {wrong.length > 0 && (
          <section className="blz-g wrong"><h4>Wrong</h4>
            {wrong.map((w) => <p key={w.n}><s>{w.text}</s><span aria-hidden="true"> → </span><span className="sr">should be </span><b>{w.fix || "check your slides"}</b></p>)}
          </section>
        )}
        {check.missing.length > 0 && (
          <section className="blz-g missing"><h4>Missing</h4>
            {check.missing.map((m) => <p key={m.i}>{m.point}{m.slide != null && <small>Slide {m.slide}</small>}</p>)}
          </section>
        )}
        {check.solid.length > 0 && (
          <section className="blz-g solid"><h4>Solid</h4>
            {check.solid.map((s) => <p key={s.i}><i aria-hidden="true">✓</i>{s.point}</p>)}
          </section>
        )}
      </div>
      <div className="blz-acts col">
        {k > 0 && <button className="nbf-btn go" onClick={onSort}>{k} draft card{k === 1 ? "" : "s"} from gaps</button>}
        <button className="nbf-btn" onClick={onExplain}>Lesson on {topic || "this topic"}</button>
      </div>
    </aside>
  );
}

/** What Ask Cyph is asked for a blurt's lesson and "Explain the gaps". */
export const explainPrompt = (topic: string, c: PageCheck) => (c.missing.length ? `Explain ${topic}: ${c.missing.map((m) => m.point).join("; ")}` : `Explain ${topic}`);
