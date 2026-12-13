import "./study3.css";
import { Fragment } from "react";
import { PAGE_H, PAGE_W } from "../lib/ink";
import { coverageLine, fixWord, layoutMarks } from "../lib/notesCheck";
import type { CheckLine, PageCheck } from "../lib/types";
import { MARGIN_X } from "./PageCanvas";

const X = (x: number) => `${(x / PAGE_W) * 100}%`;
const Y = (y: number) => `${(y / PAGE_H) * 100}%`;
const GLYPH = { ok: "✓", unsure: "?", wrong: "✗" } as const;
const SAYS = { ok: "read and counted", unsure: "not sure how this reads", wrong: "this looks wrong" } as const;
const GAP_X0 = MARGIN_X + 14, GAP_X1 = 950;

/** Where the unsure word sits inside a line's box, guessed from where it sits in the text (handwriting runs roughly even). */
function unsureSpan(l: CheckLine): { x0: number; x1: number } {
  const [x0, , x1] = l.box;
  const f = fixWord(l.text, l.guess);
  if (f.start < 0 || !l.text.length) return { x0, x1 };
  const per = (x1 - x0) / l.text.length;
  return { x0: Math.max(x0, x0 + f.start * per - 8), x1: Math.min(x1, x0 + f.end * per + 8) };
}

/** Cyph's marks on a checked page: an absolutely positioned layer over a page box of the same aspect (PAGE_W × PAGE_H).
 *  Ticks sit in the left margin; the unsure highlight and the wrong ring are drawn round the ink, never filled over it
 *  (the highlight multiplies, so the ink stays as dark as he wrote it); the missing points are red dashed boxes under the
 *  last line. Tapping "did you mean …?" confirms the line as the guess. Draws nothing unless the check is done. */
export function CheckMarks({ check, onConfirm }: { check: PageCheck; onConfirm: (n: number, text: string) => void }) {
  if (check.state !== "done") return null;
  const { ticks, gaps } = layoutMarks(check);
  const unsure = check.lines.filter((l) => l.mark === "unsure");
  const wrong = check.lines.filter((l) => l.mark === "wrong");
  return (
    <div className="s3-marks" aria-label="Cyph's marks">
      {ticks.map((t) => (
        <span key={`t${t.n}`} className={`s3-mk s3-mk-${t.kind}`} style={{ top: Y(t.y), width: X(MARGIN_X) }} role="img" aria-label={`Line ${t.n}: ${SAYS[t.kind]}`}>{GLYPH[t.kind]}</span>
      ))}
      {unsure.map((l) => {
        const s = unsureSpan(l);
        const [, y0, x1, y1] = l.box;
        const below = x1 > 700;
        return (
          <Fragment key={`u${l.n}`}>
            <span className="s3-unclear" style={{ left: X(s.x0), width: X(s.x1 - s.x0), top: Y(y0 + 2), height: Y(y1 - y0 - 4) }} />
            {l.guess && (
              <button className="s3-mean" aria-label={`Line ${l.n}, did you mean ${l.guess}? Press if yes`} style={below ? { left: X(l.box[0]), top: Y(y1 + 6) } : { left: X(x1 + 16), top: Y((y0 + y1) / 2), translate: "0 -50%" }}
                onClick={() => onConfirm(l.n, fixWord(l.text, l.guess).text)}>
                did you mean <b>{l.guess}</b>?
              </button>
            )}
          </Fragment>
        );
      })}
      {wrong.map((l) => {
        const [x0, y0, x1, y1] = l.box;
        return (
          <Fragment key={`w${l.n}`}>
            <span className="s3-ring" style={{ left: X(x0 - 12), width: X(x1 - x0 + 26), top: Y(y0 - 4), height: Y(y1 - y0 + 8) }} />
            {l.fix && <span className="s3-fix" style={{ left: X(Math.min(x1 + 30, PAGE_W - 220)), top: Y((y0 + y1) / 2) }}>{l.fix}</span>}
          </Fragment>
        );
      })}
      {gaps.map((g) => {
        const [lead, ...rest] = g.text.split(" ");
        return (
          <div key={`g${g.i}`} className="s3-gapbox" style={{ left: X(GAP_X0), width: X(GAP_X1 - GAP_X0), top: Y(g.y), minHeight: Y(g.h) }}>
            <b>{lead}</b> {rest.join(" ")}
          </div>
        );
      })}
    </div>
  );
}

/** The row under a checked page: `Covered n of m syllabus points`, an amber bar and the percent; missing points that did
 *  not fit on the page are listed under it. */
export function CoverageRow({ check }: { check: PageCheck }) {
  const line = coverageLine(check);
  if (!line) return null;
  const pct = Math.round((check.covered / check.total) * 100);
  const { overflow } = layoutMarks(check);
  return (
    <div className="s3-coverwrap">
      <div className="s3-cover">
        <span>{line}</span>
        <div className="s3-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Syllabus points covered"><i className="s3-midbar" style={{ width: `${pct}%` }} /></div>
        <span>{pct}%</span>
      </div>
      {overflow.length > 0 && <p className="s3-overflow">Also missing: {overflow.map((m) => `${m.point}${m.slide == null ? "" : ` (Slide ${m.slide})`}`).join("; ")}.</p>}
    </div>
  );
}
