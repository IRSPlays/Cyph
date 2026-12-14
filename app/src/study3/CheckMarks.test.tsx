import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { checkLayout } from "../lib/notesCheck";
import { mockupPage } from "../lib/mockStudy";
import type { CheckLine, PageCheck } from "../lib/types";
import { CheckMarks, CoverageRow } from "./CheckMarks";

const line = (n: number, y0: number, y1: number, p: Partial<CheckLine> = {}): CheckLine =>
  ({ n, text: "x", box: [100, y0, 600, y1], conf: 0.9, mark: "ok", guess: "", fix: "", point: null, ...p });

describe("one layout feeds the page boxes and 'Also missing'", () => {
  // a near-full page: read lines to y 1000, and unread ink lower down that pushes the gap boxes to y ~1170
  const c: PageCheck = {
    ...mockupPage,
    lines: [line(1, 900, 950), line(2, 960, 1000, { mark: "wrong", fix: "only when molten" })],
    missing: ["pointalpha", "pointbravo", "pointcharlie", "pointdelta"].map((point, k) => ({ i: k + 1, point, slide: k + 2 })),
  };
  const ink: [number, number, number, number][] = [[100, 1100, 700, 1150]];
  const lay = checkLayout(c, 800, ink);
  const html = renderToStaticMarkup(<><CheckMarks check={c} layout={lay} onConfirm={() => {}} /><CoverageRow check={c} layout={lay} /></>);
  it("spills some points off the page (the case that matters)", () => {
    expect(lay.overflow.length).toBeGreaterThan(0);
    expect(lay.gaps.length).toBeGreaterThan(0);
  });
  it("shows every missing point exactly once, as a box or in the list", () => {
    for (const m of c.missing) expect(html.split(m.point).length - 1, m.point).toBe(1);
  });
});
