import { describe, expect, it } from "vitest";
import { QUIET, checkLine, coverageLine, layoutMarks } from "./notesCheck";
import { createMockStudy, mockupPage, recount } from "./mockStudy";
import type { CheckLine, PageCheck } from "./types";

const line = (n: number, y0: number, y1: number, p: Partial<CheckLine> = {}): CheckLine =>
  ({ n, text: "x", box: [100, y0, 600, y1], conf: 0.9, mark: "ok", guess: "", fix: "", point: null, ...p });
const mk = (p: Partial<PageCheck> = {}): PageCheck => ({ ...mockupPage, ...p });

describe("coverageLine", () => {
  it("says covered n of m", () => { expect(coverageLine(mockupPage)).toBe("Covered 5 of 8 syllabus points"); });
  it("is empty unless done with points", () => {
    expect(coverageLine(mk({ state: "failed" }))).toBe("");
    expect(coverageLine(mk({ total: 0 }))).toBe("");
  });
  it("has the quiet chip", () => { expect(QUIET).toBe("Quiet in class. I'll check after school."); });
});

describe("a confirmed page", () => {
  const confirmed = recount({ ...mockupPage, lines: mockupPage.lines.map((l) => (l.n === 4 ? { ...l, mark: "ok" as const, guess: "" } : l)) });
  it("counts the confirmed line", () => {
    expect(coverageLine(confirmed)).toBe("Covered 6 of 8 syllabus points");
    expect(confirmed.missing.map((m) => m.i)).toEqual([6, 8]);
    expect(checkLine(confirmed, "ipad").lines).toEqual(["6 of 8 covered, nice. Write the 2 red boxes in your own words, since that's how you remember them."]);
  });
  it("derives solid in point order from ok lines only", () => {
    expect(mockupPage.solid.map((p) => p.i)).toEqual([1, 2, 3, 4, 5]);
    expect(mockupPage.missing.map((p) => p.i)).toEqual([6, 8]);
  });
  it("the mock's confirm recounts 5 to 6", async () => {
    const h = createMockStudy(() => {}, () => "2026-12-14");
    const q = new URLSearchParams();
    const list = (await h("GET", "/study/checks", q, {})) as { pages: { page_id: string }[] };
    const pid = list.pages[0].page_id;
    const before = (await h("GET", `/study/checks/${pid}`, q, {})) as PageCheck;
    expect(before.covered).toBe(5);
    const after = (await h("POST", `/study/checks/${pid}/confirm`, q, { n: 4, text: "giant lattice of ions" })) as PageCheck;
    expect(after.covered).toBe(6);
    expect(after.solid.map((p) => p.i)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(after.missing.map((p) => p.i)).toEqual([6, 8]);
    expect(after.lines[3].mark).toBe("ok");
  });
});

describe("layoutMarks", () => {
  const base = mk({ lines: [line(1, 100, 200), line(2, 500, 600, { mark: "unsure" }), line(3, 300, 360, { mark: "none" })],
    missing: [{ i: 1, point: "alpha", slide: 3 }, { i: 2, point: "beta", slide: null }] });
  it("puts a tick at each marked line's centre, skipping unmarked", () => {
    expect(layoutMarks(base).ticks).toEqual([{ y: 150, kind: "ok", n: 1 }, { y: 550, kind: "unsure", n: 2 }]);
  });
  it("stacks gaps below the lowest line", () => {
    const g = layoutMarks(base).gaps;
    expect(g.map((x) => [x.y, x.h])).toEqual([[620, 84], [716, 84]]);
  });
  it("leaves out the slide part when null and only the first says write it in", () => {
    const g = layoutMarks(base).gaps;
    expect(g[0].text).toBe("Missing: alpha (Slide 3). Write it in here.");
    expect(g[1].text).toBe("Missing: beta.");
  });
  it("sends gaps past the page bottom to overflow", () => {
    const r = layoutMarks(base, 780);
    expect(r.gaps).toHaveLength(1);
    expect(r.overflow).toEqual([{ i: 2, point: "beta", slide: null }]);
  });
});

describe("checkLine", () => {
  it("ipad", () => {
    const r = checkLine(mockupPage, "ipad");
    expect(r.lines).toEqual([
      "5 of 8 covered, nice. Write the 2 red boxes in your own words, since that's how you remember them.",
      'Line 4: did you mean "lattice"? Then I\'ll test you.',
    ]);
    expect(r.replies).toEqual(["Yes, lattice", "Test me", "Explain the gaps"]);
  });
  it("pc", () => {
    const r = checkLine(mockupPage, "pc");
    expect(r.lines).toEqual(['Dot and cross diagram is solid. But you skipped conducts when molten or dissolved and brittle. Both are on your teacher\'s slides. Also, line 4: did you write "lattice"?']);
    expect(r.replies).toEqual(["Yes, lattice", "Questions on the 2 gaps", "Explain the gaps to me"]);
  });
  it("phone uses the short subject", () => {
    const r = checkLine(mockupPage, "phone");
    expect(r.lines).toEqual(["Your Chem notes skipped 2 things."]);
    expect(r.replies).toEqual([]);
  });
  it("pc with no solid point starts at You skipped", () => {
    const r = checkLine(mk({ solid: [], lines: [], missing: [{ i: 1, point: "a", slide: 2 }] }), "pc");
    expect(r.lines).toEqual(["You skipped a. It's on your teacher's slides."]);
    expect(r.replies).toEqual(["Questions on the 1 gap", "Explain the gaps to me"]);
  });
  it("pc says nothing about slides when one has none", () => {
    const r = checkLine(mk({ lines: [], missing: [{ i: 1, point: "a", slide: 2 }, { i: 2, point: "b", slide: null }] }), "pc");
    expect(r.lines[0]).toBe("Dot and cross diagram is solid. But you skipped a and b.");
  });
  it("no gaps", () => {
    for (const d of ["ipad", "pc", "phone"] as const) {
      const r = checkLine(mk({ missing: [], covered: 8 }), d);
      expect(r.lines).toEqual(["All 8 points are in your notes. Nice."]);
      expect(r.replies).toEqual(["Test me"]);
    }
  });
  it("the stopped states", () => {
    expect(checkLine(mk({ state: "needs_topic" }), "pc")).toMatchObject({ lines: ["I can't tell which topic this page is. Pick it and I'll check."], replies: ["Pick the topic"] });
    expect(checkLine(mk({ state: "needs_subject" }), "pc")).toMatchObject({ lines: ["Which subject is this notebook?"], replies: ["Pick the subject"] });
    expect(checkLine(mk({ state: "failed" }), "pc")).toMatchObject({ lines: ["I couldn't read that page just now."], replies: ["Try again"] });
    for (const state of ["reading", "queued"] as const) expect(checkLine(mk({ state }), "pc")).toMatchObject({ lines: ["Reading your page…"], replies: [] });
  });
});
