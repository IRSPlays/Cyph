import { describe, expect, it } from "vitest";
import { onStudyFocus, setStudyFocus, studyFocus } from "./kit";

describe("Study tells the app when he is answering questions", () => {
  it("is off until Study says so, and tells listeners only when it changes", () => {
    expect(studyFocus()).toBe(false);
    let calls = 0;
    const stop = onStudyFocus(() => calls++);
    setStudyFocus(true);
    setStudyFocus(true);
    expect([studyFocus(), calls]).toEqual([true, 1]);
    setStudyFocus(false);
    stop();
    setStudyFocus(true);
    expect(calls).toBe(2);
    setStudyFocus(false);
  });
});

describe("Cyph pinned beside the page", () => {
  it("unpins while a full-screen board or notebook is open, so it never covers their panels", async () => {
    const { cyphPinned } = await import("../lib/shelf");
    const base = { notebook: false, board: false, portrait: false, pin: true };
    expect(cyphPinned(base)).toBe(true);
    expect(cyphPinned({ ...base, board: true })).toBe(false);
    expect(cyphPinned({ ...base, notebook: true })).toBe(false);
    expect(cyphPinned({ ...base, portrait: true })).toBe(false);
  });
});

describe("answering a question hides everything else", () => {
  it("unpins Cyph while he answers, so the question has the whole screen", async () => {
    const { cyphPinned } = await import("../lib/shelf");
    expect(cyphPinned({ notebook: false, board: false, portrait: false, pin: true, focus: true })).toBe(false);
  });
  it("is on only while a session is open on the Questions tab", async () => {
    const { questionFocus } = await import("./study/places");
    expect(questionFocus("questions", "open")).toBe(true);
    expect(questionFocus("questions", "done")).toBe(false);          // the results screen keeps the tabs
    expect(questionFocus("questions", undefined)).toBe(false);
    expect(questionFocus("today", "open")).toBe(false);
  });
});

describe("the Study tabs", () => {
  it("are his own full row, not the phone's four, with the rest under More tools", async () => {
    const { PLACES, TOOLS } = await import("./study/places");
    expect(PLACES.map(([, n]) => n)).toEqual(["Today", "Tutor", "Questions", "Weak spots", "My notes", "Cyph's notes", "Notebooks", "Boards"]);
    expect(TOOLS.map(([, n]) => n)).toEqual(["Cards", "Past papers", "All notes", "Library", "Inbox", "Debrief", "Ask Cyph"]);
  });
  it("still understand where the app was left before the change", async () => {
    const { asView } = await import("./study/places");
    expect([asView("now"), asView("board"), asView("practice"), asView("pages"), asView("notes"), asView("tutor"), asView("nonsense"), asView(null)])
      .toEqual(["today", "boards", "papers", "pages", "notes", "tutor", null, null]);
  });
});

describe("the line above a Study heading", () => {
  it("names his subject, says Study, or is left out when no subject is picked", async () => {
    const { eyebrow } = await import("./study/places");
    expect([eyebrow(true, "Chemistry"), eyebrow(false, "Chemistry"), eyebrow(true, undefined)]).toEqual(["Chemistry", "Study", ""]);
  });
});
