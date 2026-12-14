import "./study3.css";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { fixClosesField, ringBox } from "../lib/mistakes";
import type { Dissect } from "../lib/types";
import { Rich } from "../ui/Rich";
import { RootBox } from "./RootBox";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

/** His working on cream paper with the first wrong line ringed red and the right step beside it (spec 6.2). Below: the
 *  "did I read that right?" row for a picture answer, the mistake tag, and the pattern it belongs to across subjects. */
export function Dissection({ d, image, fixLine, onChange, onFixDone }: {
  d: Dissect; image?: string; fixLine: boolean; onChange: (d: Dissect | null, say?: string) => void; onFixDone: () => void;
}) {
  const [fix, setFix] = useState(d.his);
  const [reading, setReading] = useState<string | null>(null);     // non-null: he said "No, fix it" and is correcting the reading
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const fixed = d.state === "fixed";
  useEffect(() => { if (fixLine && !fixed) input.current?.focus(); }, [fixLine, fixed]);
  useEffect(() => setFix(d.his), [d.mistake, d.his]);

  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(""); try { await f(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  const sendFix = () => run(async () => { const r = await api.studyFixLine(d.mistake, fix.trim()); onChange(r.dissect, r.say); if (fixClosesField(r)) onFixDone(); });
  const confirm = (ok: boolean, text = "") => run(async () => { const r = await api.studyConfirmLine(d.mistake, ok, text); setReading(null); onChange(r.dissect, r.say); });

  const ring = image ? ringBox(d, d.line) : null;
  const rows = d.lines.length ? d.lines : [{ n: d.line, text: d.his, ok: false, box: null }];
  const fixField = (
    <input ref={input} className="s3-dfix" value={fix} disabled={busy} aria-label={`Fix line ${d.line}`}
      onChange={(e) => setFix(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && fix.trim() && !busy) { e.preventDefault(); void sendFix(); } }} />
  );
  return (
    <div className="s3-dissect">
      {ring && image ? (
        <div className="s3-dpic">
          <img src={image} alt="Your working" />
          <i className={"s3-dring" + (fixed ? " s3-dok" : "")} style={{ top: `${ring.top}%`, left: `${ring.left}%`, height: `${ring.height}%`, width: `${ring.width}%` }} />
          {!fixed && d.right && <span className="s3-dright" style={{ top: `${ring.top + ring.height}%`, left: `${ring.left}%` }}><Rich inline text={d.right} /></span>}
          {fixLine && !fixed && <div className="s3-drow s3-dpicfix"><span className="s3-dn">{d.line}</span>{fixField}</div>}
        </div>
      ) : (
        <ol className="s3-paper" aria-label="Your working">
          {rows.map((l) => {
            const bad = l.n === d.line;
            return (
              <li key={l.n} className={bad ? (fixed ? "s3-dfixed" : "s3-dbad") : ""}>
                <span className="s3-dn">{l.n}</span>
                {bad && fixLine && !fixed ? fixField : (
                  <span className="s3-dtext"><Rich inline text={bad && fixed ? (l.fix || d.right || l.text) : l.text} /></span>
                )}
                {bad && !fixed && !fixLine && d.right && <span className="s3-dright"><Rich inline text={d.right} /></span>}
                <b className="s3-dmark" aria-label={bad ? (fixed ? "fixed" : "wrong") : l.ok ? "right" : ""}>{bad ? (fixed ? "✓" : "✗") : l.ok ? "✓" : ""}</b>
              </li>
            );
          })}
        </ol>
      )}
      {d.confirm && d.state === "open" && (
        reading === null ? (
          <div className="s3-drow">
            <span>I read line {d.line} as "<Rich inline text={d.confirm.text} />"</span>
            <button className="s3-btn" disabled={busy} onClick={() => void confirm(true)}>Yes</button>
            <button className="s3-btn" disabled={busy} onClick={() => setReading(d.confirm!.text)}>No, fix it</button>
          </div>
        ) : (
          <div className="s3-drow">
            <input className="s3-dfix" value={reading} autoFocus disabled={busy} aria-label={`What line ${d.line} says`} onChange={(e) => setReading(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && reading.trim() && !busy) { e.preventDefault(); void confirm(false, reading.trim()); } }} />
            <button className="s3-btn s3-main" disabled={busy || !reading.trim()} onClick={() => void confirm(false, reading.trim())}>Check it</button>
          </div>
        )
      )}
      {fixLine && !fixed && <p className="s3-dim">Write line {d.line} again and press Enter.</p>}
      <div className="s3-drow">
        <span className="s3-dtag">{d.label || d.etype}{d.pattern.week ? ` · ${d.pattern.week} this week` : ""}</span>
      </div>
      {d.pattern.name && (
        <div className="s3-dsame">
          <span>Same slip as: <b>{d.pattern.name}</b></span>
          <span className="s3-row">{d.pattern.subjects.map((s) => <span key={s} className="s3-chip">{s}</span>)}</span>
        </div>
      )}
      {d.root && <RootBox root={d.root} mid={d.mistake} onChange={(root) => onChange({ ...d, root })} />}
      {err && <p className="s3-fail">{err}</p>}
    </div>
  );
}
