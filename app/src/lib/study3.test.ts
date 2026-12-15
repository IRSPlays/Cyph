import { describe, expect, it, vi } from "vitest";
import { budgetLine, comeBack, deckDone, fmtInterval, mergeAlarms, missionCopy, matchOptions, notesStep, phoneNowAndLater, phoneStartKind, swipe } from "./study3";
import type { MissionStep, Nudge, StudyNow } from "./types";
import type { Alarm } from "./native";

const s = (p: Partial<MissionStep> = {}): MissionStep => ({ kind: "cards", label: "Cards", sub: "", min: 5, count: 4, device: "any", ...p });
const mk = (p: Partial<StudyNow> = {}): StudyNow => ({
  state: "ready", kind: "normal", minutes: 0, headline: "", steps: [], session: null, session_device: null, weak: [], test: null,
  debrief: { done: false, open: false, result: null }, inbox: { today: 0, reading: 0, titles: [] }, homework: [],
  goal: { done: 0, target: 20, met: false }, streak: { days: 0, frozen: [], today_met: false },
  budget: { new_today: 0, new_limit: 20, new_left: 20, due: 0, overdue: 0, review_minutes: 0 }, flags: [], minutes_default: 35, notes: { quiet: false, unchecked: 0, gaps: 0, pages: 0, subjects: [] }, ...p,
});

describe("missionCopy", () => {
  it("mission copy", () => {
    const c = missionCopy(mk({ minutes: 35, steps: [s(), s(), s()] }));
    expect(c.title).toBe("Three things, 35 minutes");
    expect(c.cta).toBe("Start · 35 min");
    expect(c.empty).toBeNull();
  });
  it("one thing reads singular", () => { expect(missionCopy(mk({ minutes: 4, steps: [s()] })).title).toBe("One thing, 4 minutes"); });
  it("mission copy for empty and idle", () => {
    const e = missionCopy(mk({ state: "empty" }));
    expect(e.cta).toBeNull();
    expect(e.empty).toMatch(/notes/);
    const i = missionCopy(mk({ state: "idle" }));
    expect(i.cta).toBeNull();
    expect(i.empty).toBeTruthy();
  });
  it("an open session offers to carry on", () => { expect(missionCopy(mk({ state: "open", minutes: 20, steps: [s()] })).cta).toBe("Carry on"); });
});

describe("swipe", () => {
  it("swipe thresholds", () => {
    expect(swipe(150, 0, 400)).toBe("keep");
    expect(swipe(-150, 0, 400)).toBe("bin");
    expect(swipe(-20, -0.9, 400)).toBe("bin");
    expect(swipe(20, 0.9, 400)).toBe("keep");
    expect(swipe(40, 0.1, 400)).toBe("back");
  });
});

describe("fmtInterval", () => {
  it("intervals", () => { expect([0, 1, 6, 21, 60, 400].map(fmtInterval)).toEqual(["today", "1d", "6d", "3w", "2mo", "1y"]); });
});

describe("matchOptions", () => {
  const t = (id: string, code: string, level?: string) => ({ id, name: id.toUpperCase(), code, level });
  it("offers syllabus topics from both levels, lower sec marked, never free-text, own or Unfiled ones", () => {
    const sub = { upper: [t("mole", "chem.mole"), t("mine", "u.mine"), t("old", ""), t("unf", "unfiled")], lower: [t("atoms", "chem.l.atoms", "lower")] };
    expect(matchOptions(sub, "old")).toEqual([{ id: "mole", name: "MOLE" }, { id: "atoms", name: "ATOMS (lower sec)" }]);
    expect(matchOptions(undefined, "old")).toEqual([]);
  });
});

describe("phoneStartKind", () => {
  // START always runs the mission as a session, so the daily new-card cap, "Only 10 min" and "done" all hold;
  // it never opens the raw due deck (every due card, new ones included, up to 100)
  it("starts the mission, carries on an open one, and asks for more once it is done", () => {
    expect(phoneStartKind("ready")).toBe("");
    expect(phoneStartKind("open")).toBe("");
    expect(phoneStartKind("done")).toBe("more");
  });
});

describe("phoneNowAndLater", () => {
  it("phone now and later", () => {
    const r = phoneNowAndLater([s({ device: "any" }), s({ device: "desk", label: "Paragraph" })]);
    expect(r.now).toHaveLength(1);
    expect(r.later).toHaveLength(1);
    expect(r.later[0].label).toBe("Paragraph");
  });
});

describe("notesStep", () => {
  const n = (p: Partial<StudyNow["notes"]> = {}): StudyNow["notes"] => ({ quiet: false, unchecked: 0, gaps: 0, pages: 1, subjects: ["Chem"], ...p });
  it("is null with no pages, or nothing unchecked and no gaps", () => {
    expect(notesStep(n({ pages: 0, unchecked: 2, gaps: 3 }))).toBeNull();
    expect(notesStep(n({ unchecked: 0, gaps: 0 }))).toBeNull();
    expect(notesStep(undefined)).toBeNull();
  });
  it("names the one subject and counts the gaps", () => {
    expect(notesStep(n({ gaps: 2 }))).toEqual({ kind: "notes", label: "Check today's Chem notes", sub: "2 gaps to write in", min: 5, count: 1, device: "ipad" });
    expect(notesStep(n({ gaps: 1 }))?.sub).toBe("1 gap to write in");
  });
  it("says Cyph reads them after school when nothing is checked yet, and is generic for several subjects", () => {
    const st = notesStep(n({ unchecked: 2, pages: 2, subjects: ["Chem", "Phys"] }));
    expect(st?.label).toBe("Check today's notes");
    expect(st?.sub).toBe("Cyph reads them after school");
    expect(st?.device).toBe("ipad");
  });
  it("stays in the phone's later list", () => {
    const st = notesStep(n({ gaps: 2 }))!;
    const r = phoneNowAndLater([s({ device: "any" }), st, s({ device: "desk", label: "Paragraph" })]);
    expect(r.now.map((x) => x.kind)).toEqual(["cards"]);
    expect(r.later.map((x) => x.kind)).toEqual(["notes", "cards"]);
  });
});

describe("mergeAlarms", () => {
  const a = (key: string, at: number): Alarm => ({ key, at, kind: "reminder", title: key, text: "", mood: "rest" });
  const n = (key: string, at: string): Nudge => ({ key, at, kind: "nudge", title: "Mission ready", text: "35 min: cards" });
  it("merges alarms", () => {
    const later = new Date("2026-12-13T21:00:00+08:00").getTime();
    const out = mergeAlarms([a("ev:1", later), a("ev:2", later - 3600_000)], [n("study:2026-12-13:usual", "2026-12-13T20:30:00+08:00"), n("study:2026-12-13:usual", "2026-12-13T20:30:00+08:00")]);
    expect(out.map((x) => x.key)).toEqual(["ev:2", "study:2026-12-13:usual", "ev:1"]);
    expect(out[1].at).toBe(new Date("2026-12-13T20:30:00+08:00").getTime());
    expect(out[1].kind).toBe("nudge");
  });
  it("caps at 40", () => {
    const many = Array.from({ length: 50 }, (_, i) => a(`ev:${i}`, 1000 + i));
    expect(mergeAlarms(many, [])).toHaveLength(40);
  });
});

describe("flowLine and undoLine", () => {
  it("formats Flow notebook page counts and delete toast copy", async () => {
    const { flowLine, undoLine } = await import("./study3");
    expect(flowLine(1)).toBe("1 page in your notebook");
    expect(flowLine(4)).toBe("4 pages in your notebook");
    expect(undoLine(true)).toBe("Removed the import. Your notebook stays.");
    expect(undoLine(false)).toBe("Removed it.");
  });
});

describe("nudges reach the phone", () => {
  it("pushes study nudges with plan alarms", async () => {
    const schedule = vi.fn();
    vi.stubGlobal("window", { CyphNative: { schedule } });
    vi.resetModules();
    const { pushAlarms } = await import("./native");
    const later = new Date(Date.now() + 86_400_000);
    const day = later.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
    const ev = { id: "e1", title: "Chem tuition", date: day, time: "19:00", kind: "event", status: "planned", minutes: 60 } as never;
    const nudge: Nudge = { key: "study:usual:x", at: new Date(Date.now() + 3 * 3600_000).toISOString(), kind: "nudge", title: "Mission ready", text: "Three things, 35 minutes" };
    pushAlarms([ev], [nudge]);
    const sent: Alarm[] = JSON.parse(schedule.mock.calls[0][0]);
    expect(sent.map((a) => a.title)).toEqual(["Mission ready", "Chem tuition"]);
    expect(sent[0].kind).toBe("nudge");
    vi.unstubAllGlobals();
  });
});

describe("budgetLine", () => {
  it("says the card budget with the whole backlog, and leaves overdue out when there is none", () => {
    const b = { new_today: 8, new_limit: 20, new_left: 12, due: 34, overdue: 6, review_minutes: 9 };       // a server from before the daily list
    expect(budgetLine(b)).toBe("New cards today: 8 / 20 · reviews ~9 min · 34 waiting, 6 overdue");
    expect(budgetLine({ ...b, overdue: 0 })).toBe("New cards today: 8 / 20 · reviews ~9 min · 34 waiting");
  });
  it("says what is left of today's list, how many are new, and when it is finished", () => {
    const b = { new_today: 8, new_limit: 25, new_left: 17, due: 34, overdue: 6, review_minutes: 13, today_left: 40, today_done: 12, minutes_left: 15, later: 0 };
    expect(budgetLine(b)).toBe("Cards today: 12 done, 40 to go (17 new), about 15 min");
    expect(budgetLine({ ...b, later: 9 })).toBe("Cards today: 12 done, 40 to go (17 new), about 15 min. 9 more wait for another day");
    expect(budgetLine({ ...b, today_left: 0, new_left: 0 })).toBe("Cards done for today: 12");
    expect(budgetLine({ ...b, today_left: 0, today_done: 0, new_left: 0 })).toBe("No cards today");
  });
});

describe("deckDone", () => {
  it("counts cards, not showings: one missed twice is one card", () => {
    expect(deckDone(["a", "b", "c", "a", "a"], ["a", "a"])).toBe("Done for today. You knew 2 of 3 cards first try.");
    expect(deckDone(["a"], [])).toBe("Done for today. You knew 1 of 1 card first try.");
    expect(deckDone([], [])).toBe("No cards left today. The next ones come tomorrow.");
  });
});

describe("comeBack", () => {
  it("puts a wrong card five cards later, or last when fewer are left", () => {
    expect(comeBack(["a", "b", "c", "d", "e", "f", "g", "h"], 0).join("")).toBe("abcdefagh");
    expect(comeBack(["a", "b", "c"], 1).join("")).toBe("abcb");
    expect(comeBack(["a"], 0).join("")).toBe("aa");
  });
});
