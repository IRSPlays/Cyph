import { describe, expect, it } from "vitest";
import { QUIET, checkLine, coverageLine, eyebrow, firstPage, fixWord, layoutMarks, newGaps, replyAction, rowLabel, shelf } from "./notesCheck";
import { createMockStudy, mockupPage, recount } from "./mockStudy";
import type { CheckLine, NotesPage, PageCheck } from "./types";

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

describe("replyAction", () => {
  it("maps Cyph's reply labels to what they do", () => {
    expect(replyAction("Yes, lattice")).toBe("confirm");
    expect(replyAction("Yes, giant lattice")).toBe("confirm");
    expect(replyAction("Questions on the 2 gaps")).toBe("test");
    expect(replyAction("Questions on the 1 gap")).toBe("test");
    expect(replyAction("Test me")).toBe("test");
    expect(replyAction("Explain the gaps")).toBe("explain");
    expect(replyAction("Explain the gaps to me")).toBe("explain");
    expect(replyAction("Try again")).toBe("queue");
    expect(replyAction("Pick the topic")).toBe("pick");
    expect(replyAction("Pick the subject")).toBe("pick");
  });
  it("anything else is null", () => {
    for (const l of ["", "Yes", "Sort cards", "Questions on the gaps please", "test me", "Retry"]) expect(replyAction(l)).toBeNull();
  });
});

describe("fixWord", () => {
  it("swaps the word closest to the guess and says where it was", () => {
    expect(fixWord("giant lattiec of ions", "lattice")).toEqual({ text: "giant lattice of ions", start: 6, end: 13 });
    expect(fixWord("high meltng point", "melting")).toEqual({ text: "high melting point", start: 5, end: 11 });
  });
  it("matches a guess of more than one word", () => {
    expect(fixWord("dot and cros diagrm here", "cross diagram")).toEqual({ text: "dot and cross diagram here", start: 8, end: 19 });
  });
  it("keeps the text when nothing is close", () => {
    expect(fixWord("abc", "zzzzzzz")).toEqual({ text: "abc", start: -1, end: -1 });
    expect(fixWord("abc", "")).toEqual({ text: "abc", start: -1, end: -1 });
  });
});

describe("the PC page list", () => {
  const pg = (id: string, updated: string, gaps: number | null, p: Partial<NotesPage> = {}): NotesPage => ({
    page_id: id, notebook_id: "b", notebook: "Chem notes", subject_id: "s1", subject: "Chemistry", short: "Chem", idx: 1, kind: "notes", updated,
    check: gaps == null ? null : { state: "done", topic: "Ionic bonding", covered: 6, total: 8, gaps, unsure: 0, changed: false }, ...p });
  const pages = [pg("old", "2026-12-09T20:00:00", 1), pg("a", "2026-12-14T10:00:00", 0, { idx: 2 }), pg("b", "2026-12-14T11:00:00", 2), pg("c", "2026-12-14T09:00:00", null)];
  it("splits today from the week, newest first", () => {
    const s = shelf(pages, "2026-12-14");
    expect(s.today.map((p) => p.page_id)).toEqual(["b", "a", "c"]);
    expect(s.week.map((p) => p.page_id)).toEqual(["old"]);
  });
  it("opens on today's first page with gaps, else the newest", () => {
    expect(firstPage(pages, "2026-12-14")).toBe("b");
    expect(firstPage([pages[1], pages[0]], "2026-12-14")).toBe("a");
    expect(firstPage([], "2026-12-14")).toBeNull();
  });
  it("counts today's pages with gaps for the rail badge", () => {
    expect(newGaps(pages, "2026-12-14")).toBe(1);
    expect(newGaps(pages, "2026-12-15")).toBe(0);
  });
  it("labels a row by page today and by weekday before", () => {
    expect(rowLabel(pages[2], "2026-12-14")).toEqual({ name: "Ionic bonding", sub: "Chem, page 1", gaps: "2 gaps" });
    expect(rowLabel(pages[0], "2026-12-14")).toEqual({ name: "Ionic bonding", sub: "Chem, Wed", gaps: "1 gap" });
    expect(rowLabel(pages[3], "2026-12-14")).toEqual({ name: "Chem notes", sub: "Chem, page 1", gaps: "" });
    expect(rowLabel(pg("n", "2026-12-14T08:00:00", null, { subject: "", short: "" }), "2026-12-14").sub).toBe("No subject, page 1");
  });
  it("heads the page with its subject and when", () => {
    expect(eyebrow(pages[2], "2026-12-14")).toBe("Chemistry, today in school");
    expect(eyebrow(pages[0], "2026-12-14")).toBe("Chemistry, Wednesday");
    expect(eyebrow(null, "2026-12-14")).toBe("From your iPad notebooks");
  });
});
