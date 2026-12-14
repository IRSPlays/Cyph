import { describe, expect, it } from "vitest";
import { QUIET, TIME_UP, blurtClock, blurtLine, checkLine, nbMode, leaveCheck, padReplies, coverageLine, eyebrow, firstPage, fixWord, layoutMarks, markBox, newGaps, placeMark, replyAction, rowLabel, shelf } from "./notesCheck";
import { MARGIN_X, PAGE_H, PAGE_W } from "./ink";
import { createMockStudy, mockupPage, recount } from "./mockStudy";
import type { CheckLine, CheckSummary, NotesPage, PageCheck } from "./types";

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

describe("placeMark", () => {
  type B = [number, number, number, number];
  const hits = (r: { x: number; y: number }, w: number, h: number, boxes: B[]) =>
    boxes.some(([a, b, c, d]) => r.x < c && r.x + w > a && r.y < d && r.y + h > b);
  const rows = (n: number, x1: number, gap: number, h = 50): B[] => Array.from({ length: n }, (_, i) => [96, 120 + i * (h + gap), x1, 120 + i * (h + gap) + h] as B);
  it("sits right of a short line", () => {
    const boxes = rows(3, 450, 18);
    const r = placeMark(boxes[1], 260, 30, boxes);
    expect(r.x).toBeGreaterThanOrEqual(450);
    expect(hits(r, 260, 30, boxes)).toBe(false);
  });
  it("never lands on ink when every line runs the full width", () => {
    for (const gap of [40, 18, 0, -6]) {
      const boxes = rows(6, 985, gap);
      for (const k of [0, 2, 5]) {
        const r = placeMark(boxes[k], 260, 30, boxes);
        expect(hits(r, 260, 30, boxes)).toBe(false);
        expect(r.x).toBeGreaterThanOrEqual(MARGIN_X);
        expect(r.x + 260).toBeLessThanOrEqual(PAGE_W);
        expect(r.y + 30).toBeLessThanOrEqual(PAGE_H);
      }
    }
  });
  it("uses the space above a full-width line when there is room", () => {
    const boxes = rows(4, 985, 40);
    const r = placeMark(boxes[2], 260, 30, boxes);
    expect(r.y + 30).toBeLessThanOrEqual(boxes[2][1]);
    expect(r.y).toBeGreaterThanOrEqual(boxes[1][3]);
  });
  it("keeps off other marks too", () => {
    const boxes = rows(2, 985, 0);
    const gapBox: B = [78, boxes[1][3] + 4, 950, boxes[1][3] + 100];
    const r = placeMark(boxes[1], 260, 30, [...boxes, gapBox]);
    expect(hits(r, 260, 30, [...boxes, gapBox])).toBe(false);
  });
});

describe("checkLine emphasis", () => {
  it("pc marks the skipped points hot and the guess bold, inside the same text", () => {
    const r = checkLine(mockupPage, "pc");
    expect(r.hot).toEqual(["conducts when molten or dissolved", "brittle"]);
    expect(r.bold).toEqual(["lattice"]);
    for (const s of [...r.hot!, ...r.bold!]) expect(r.lines.join(" ")).toContain(s);
  });
  it("ipad bolds the guess only", () => {
    const r = checkLine(mockupPage, "ipad");
    expect(r.hot ?? []).toEqual([]);
    expect(r.bold).toEqual(["lattice"]);
  });
  it("nothing to stress with no gaps", () => {
    const r = checkLine(mk({ missing: [], covered: 8 }), "pc");
    expect(r.hot ?? []).toEqual([]);
    expect(r.bold ?? []).toEqual([]);
  });
});

describe("markBox", () => {
  it("sizes a mark from its css font, with the px floor taking over on a small page", () => {
    // 1000px page: 1.9cqw = 19px = 19 page units; 400px page: the 10px floor is 25 page units
    const big = markBox(21, 1000, 1.9, 10), small = markBox(21, 400, 1.9, 10);
    expect(small.w).toBeGreaterThan(big.w);
    expect(small.h).toBeGreaterThan(big.h);
    expect(big.h).toBeCloseTo(19 * 1.4 + 12, 0);
    expect(small.h).toBeCloseTo(25 * 1.4 + 12, 0);
  });
  it("is the cqw size when there is no width yet", () => {
    expect(markBox(10, 0, 2, 10)).toEqual(markBox(10, PAGE_W, 2, 10));
  });
});

describe("the mock files a notebook under a subject", () => {
  it("needs_subject, then PATCH the subject, then the check runs", async () => {
    const h = createMockStudy(() => {}, () => "2026-12-14");
    const q = new URLSearchParams();
    await h("GET", "/study/checks", q, {});
    const nb = (await h("POST", "/study/notebooks", q, { title: "Loose" })) as { id: string; pages: { id: string }[] };
    const pid = nb.pages[0].id;
    await h("PUT", `/study/pages/${pid}`, q, { strokes: [{ c: "#e8e4d8", w: 3, pts: [[100, 100], [200, 110]] }] });
    expect(((await h("POST", `/study/pages/${pid}/check`, q, {})) as PageCheck).state).toBe("needs_subject");
    await expect(h("PATCH", `/study/notebooks/${nb.id}`, q, { subject: "Latin" })).rejects.toMatchObject({ status: 404 });
    await h("PATCH", `/study/notebooks/${nb.id}`, q, { subject: "Chemistry" });
    expect(((await h("POST", `/study/pages/${pid}/check`, q, {})) as PageCheck).state).toBe("done");
  });
});

describe("nbMode", () => {
  const sum = (state: CheckSummary["state"]): CheckSummary => ({ state, topic: "Ionic bonding", covered: 5, total: 8, gaps: 2, unsure: 1, changed: false });
  it("shows the marks of a checked page, in class too", () => {
    expect(nbMode(sum("done"), false)).toBe("marks");
    expect(nbMode(sum("done"), true)).toBe("marks");
  });
  it("is quiet in class for a page not checked yet", () => {
    expect(nbMode(null, true)).toBe("quiet");
    for (const s of ["unchecked", "failed", "empty", "needs_subject", "needs_topic"] as const) expect(nbMode(sum(s), true)).toBe("quiet");
  });
  it("says it is reading while a check is queued or running, in class or not", () => {
    for (const q of [false, true]) {
      expect(nbMode(sum("queued"), q)).toBe("reading");
      expect(nbMode(sum("reading"), q)).toBe("reading");
    }
  });
  it("is plain after school when there are no marks to show", () => {
    expect(nbMode(null, false)).toBe("plain");
    for (const s of ["unchecked", "failed", "empty", "needs_subject", "needs_topic"] as const) expect(nbMode(sum(s), false)).toBe("plain");
  });
});

describe("padReplies", () => {
  it("gives every notebook line at least 2 replies, padding with dismissals", () => {
    expect(padReplies([])).toEqual(["Okay", "Not now"]);
    expect(padReplies(["Test me"])).toEqual(["Test me", "Not now"]);
    expect(padReplies(["Not now"])).toEqual(["Not now", "Okay"]);
  });
  it("leaves 2 or 3 replies alone and caps at 3", () => {
    expect(padReplies(["A", "B"])).toEqual(["A", "B"]);
    expect(padReplies(["A", "B", "C", "D"])).toEqual(["A", "B", "C"]);
  });
});

describe("leaveCheck", () => {
  it("checks a page he wrote on, after school only", () => {
    expect(leaveCheck("a", new Set(["a"]), { id: "a", quiet: false, changed: false })).toBe(true);
    expect(leaveCheck("a", new Set(["a"]), { id: "a", quiet: true, changed: false })).toBe(false);
  });
  it("checks a page that changed since its check", () => {
    expect(leaveCheck("a", new Set(), { id: "a", quiet: false, changed: true })).toBe(true);
  });
  it("never reads the next page's state for the page being left", () => {
    expect(leaveCheck("a", new Set(), { id: "b", quiet: false, changed: true })).toBe(false);
    expect(leaveCheck("a", new Set(), { id: "a", quiet: false, changed: false })).toBe(false);
  });
});

describe("blurtLine", () => {
  const blurt = (wrong: number) => mk({ kind: "blurt", lines: [
    ...mockupPage.lines.filter((l) => l.mark === "ok"),
    ...Array.from({ length: wrong }, (_, k) => line(10 + k, 900 + k * 70, 940 + k * 70, { mark: "wrong", fix: "only when molten" })),
  ] });
  it("says how much came from memory and how many were wrong", () => {
    expect(blurtLine(blurt(1)).text).toBe("You got 5 of 8 from memory. 1 wrong, fixed beside your writing.");
  });
  it("leaves out the second sentence when nothing is wrong", () => {
    expect(blurtLine(blurt(0)).text).toBe("You got 5 of 8 from memory.");
  });
  it("offers exactly the three replies", () => {
    expect(blurtLine(blurt(1)).replies).toEqual(["Sort the cards", "Explain the gaps", "Blurt again"]);
    expect(blurtLine(blurt(0)).replies).toEqual(["Sort the cards", "Explain the gaps", "Blurt again"]);
  });
});

describe("blurtClock", () => {
  it("counts down in minutes and seconds", () => {
    expect(blurtClock(300)).toBe("5:00");
    expect(blurtClock(61)).toBe("1:01");
    expect(blurtClock(9)).toBe("0:09");
  });
  it("never cuts him off: at zero it asks him to finish", () => {
    expect(blurtClock(0)).toBe(TIME_UP);
    expect(blurtClock(-30)).toBe(TIME_UP);
    expect(TIME_UP).toBe("Time. Finish your line, then press Done.");
  });
});

describe("the mock's blurt page", () => {
  it("comes back with wrong, missing and solid points", async () => {
    const h = createMockStudy(() => {}, () => "2026-12-14");
    const q = new URLSearchParams();
    const lib = (await h("GET", "/study/library", q, {})) as { subjects: { topics: { id: string; name: string }[] }[] };
    const t = lib.subjects.flatMap((s) => s.topics)[0];
    const r = (await h("POST", "/study/blurts", q, { topic_id: t.id })) as { page: { id: string; kind: string } };
    expect(r.page.kind).toBe("blurt");
    const v = (await h("POST", `/study/pages/${r.page.id}/check`, q, {})) as PageCheck;
    expect(v.state).toBe("done");
    expect(v.kind).toBe("blurt");
    expect(v.topic).toBe(t.name);
    expect(v.lines.filter((l) => l.mark === "wrong").map((l) => l.fix)).toEqual(["only when molten or dissolved"]);
    expect(v.missing.length).toBeGreaterThan(0);
    expect(blurtLine(v).text).toBe("You got 5 of 8 from memory. 1 wrong, fixed beside your writing.");
  });
});
