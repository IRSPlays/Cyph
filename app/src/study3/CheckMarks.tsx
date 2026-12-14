import "./study3.css";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { MARGIN_X, PAGE_H, PAGE_W } from "../lib/ink";
import { coverageLine, fixWord, layoutMarks, markBox, placeMark, ringBox } from "../lib/notesCheck";
import type { CheckLine, PageCheck } from "../lib/types";

const X = (x: number) => `${(x / PAGE_W) * 100}%`;
const Y = (y: number) => `${(y / PAGE_H) * 100}%`;
/** Page units as a length that scales with the page's width (the page box is the size container). */
const U = (u: number) => `${(u / PAGE_W) * 100}cqw`;
const GLYPH = { ok: "✓", unsure: "?", wrong: "✗" } as const;
const SAYS = { ok: "read and counted", unsure: "not sure how this reads", wrong: "this looks wrong" } as const;
const GAP_X0 = MARGIN_X + 14, GAP_X1 = 950, GAP_SPACE = 12;
// the CSS fonts of the chip and the fix (study3.css): max(floor px, n cqw)
const CHIP = { cqw: 1.9, floor: 10 }, FIX = { cqw: 4, floor: 13 };

type Box = [number, number, number, number];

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
 *  (the highlight multiplies, so the ink stays as dark as he wrote it); the "did you mean" chip and the "fix" go where
 *  placeMark finds space no line or gap box takes; the missing points are red dashed boxes under the last line, stacked
 *  so a box that grows pushes the next one down. Tapping the chip confirms the line as the guess. Draws nothing unless
 *  the check is done. */
export function CheckMarks({ check, onConfirm, ink = [] }: {
  check: PageCheck; onConfirm: (n: number, text: string) => void;
  /** His strokes' bounds (inkBoxes), so no gap box or chip lands on ink that no read line covers. */
  ink?: Box[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setPx(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [check.state]);
  if (check.state !== "done") return null;

  const { ticks, gaps } = layoutMarks(check, PAGE_H, ink);
  const avoid: Box[] = [...check.lines.map((l) => l.box), ...ink,
    ...(gaps.length ? [[GAP_X0, gaps[0].y, GAP_X1, gaps[gaps.length - 1].y + gaps[gaps.length - 1].h] as Box] : [])];
  for (const l of check.lines) if (l.mark === "wrong") { const rg = ringBox(l.box); avoid.push([rg.x, rg.y, rg.x + rg.w, rg.y + rg.h]); }
  const place = (l: CheckLine, chars: number, f: { cqw: number; floor: number }) => {
    const b = markBox(chars, px, f.cqw, f.floor);
    const at = placeMark(l.box, b.w, b.h, avoid);
    avoid.push([at.x, at.y, at.x + b.w, at.y + b.h]);           // two marks never land on each other either
    return { left: X(at.x), top: Y(at.y) };
  };
  return (
    <div className="s3-marks" ref={ref} aria-label="Cyph's marks">
      {ticks.map((t) => (
        <span key={`t${t.n}`} className={`s3-mk s3-mk-${t.kind}`} style={{ top: Y(t.y), width: X(MARGIN_X) }} role="img" aria-label={`Line ${t.n}: ${SAYS[t.kind]}`}>{GLYPH[t.kind]}</span>
      ))}
      {check.lines.filter((l) => l.mark === "unsure").map((l) => {
        const s = unsureSpan(l);
        const [, y0, , y1] = l.box;
        return (
          <Fragment key={`u${l.n}`}>
            <span className="s3-unclear" style={{ left: X(s.x0), width: X(s.x1 - s.x0), top: Y(y0 + 2), height: Y(y1 - y0 - 4) }} />
            {l.guess && (
              <button className="s3-mean" aria-label={`Line ${l.n}, did you mean ${l.guess}? Press if yes`} style={place(l, `did you mean ${l.guess}?`.length, CHIP)}
                onClick={() => onConfirm(l.n, fixWord(l.text, l.guess).text)}>
                did you mean <b>{l.guess}</b>?
              </button>
            )}
          </Fragment>
        );
      })}
      {check.lines.filter((l) => l.mark === "wrong").map((l) => {
        const rg = ringBox(l.box);
        return (
          <Fragment key={`w${l.n}`}>
            <span className="s3-ring" style={{ left: X(rg.x), width: X(rg.w), top: Y(rg.y), height: Y(rg.h), borderRadius: U(rg.r) }} />
            {l.fix && <span className="s3-fix" style={place(l, l.fix.length, FIX)}>{l.fix}</span>}
          </Fragment>
        );
      })}
      {gaps.length > 0 && (
        <div className="s3-gaps" style={{ left: X(GAP_X0), width: X(GAP_X1 - GAP_X0), top: Y(gaps[0].y), gap: U(GAP_SPACE) }}>
          {gaps.map((g) => {
            const [lead, ...rest] = g.text.split(" ");
            return <div key={`g${g.i}`} className="s3-gapbox" style={{ minHeight: U(g.h) }}><b>{lead}</b> {rest.join(" ")}</div>;
          })}
        </div>
      )}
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
