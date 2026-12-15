import { describe, expect, it } from "vitest";
import {addPics, draftOf, flat, rowState, sentDraft, setDraft, stepLine, threadGroups} from "./tutor";
import type { TutorThread } from "./types";

const t = (id: string, subject: string, o: Partial<TutorThread> = {}): TutorThread => ({ id, subject_id: subject || null, subject, title: id, created: "", updated: "", state: "done", solved: false, ...o });

describe("what Cyph is doing, in words", () => {
  it("says it in the present while he does it, and in the past after", () => {
    expect(stepLine({ k: "read", state: "now" }, true)).toBe("Reading your photo");
    expect(stepLine({ k: "read", state: "done" }, true)).toBe("Read your photo");
    expect(stepLine({ k: "read", state: "done" }, false)).toBe("Read your question");
    expect(stepLine({ k: "solve", state: "now" }, true)).toBe("Solving it myself first");
    expect(stepLine({ k: "solve", state: "done" }, true)).toBe("Solved it myself first");
  });
  it("counts his lines, and never claims to check lines he didn't write", () => {
    expect(stepLine({ k: "check", state: "now", n: 3 }, true)).toBe("Checking your 3 lines");
    expect(stepLine({ k: "check", state: "now", n: 1 }, true)).toBe("Checking your line");
    expect(stepLine({ k: "check", state: "now", n: 0 }, true)).toBe("Working out how to explain it");
    expect(stepLine({ k: "again", state: "now", n: 2 }, true)).toBe("Looking at line 2 again");
  });
});

describe("the list of chats", () => {
  it("groups them by subject, the newest subject first, no subject last", () => {
    const g = threadGroups([t("a", ""), t("b", "Chemistry"), t("c", "Amath"), t("d", "Chemistry")]);
    expect(g.map((x) => [x.name, x.items.map((i) => i.id)])).toEqual([["Chemistry", ["b", "d"]], ["Amath", ["c"]], ["No subject", ["a"]]]);
  });
  it("says where each one stands", () => {
    expect(rowState(t("a", "", { state: "run" }))).toBe("Working on it");
    expect(rowState(t("a", "", { state: "error" }))).toBe("Try again");
    expect(rowState(t("a", "", { solved: true }))).toBe("Solved");
    expect(rowState(t("a", ""))).toBe("Carry on");
  });
});

it("keeps a line of his working on one line, even when Cyph wrote it as display maths", () => {
  expect(flat("$$5x - 4 = x^2$$")).toBe("$5x - 4 = x^2$");
  expect(flat("mol = 0.05")).toBe("mol = 0.05");
});

describe("what he has not sent yet", () => {
  const p = (data: string) => ({ mime: "image/jpeg", data, url: "" });
  it("only what was sent goes: words and photos added while it was sending stay", () => {
    setDraft("s", { text: "stuck", pics: [p("1")] });
    const was = draftOf("s");
    addPics("s", [p("2")]); setDraft("s", { text: "stuck on line 2" });
    sentDraft("s", was);
    expect(draftOf("s")).toMatchObject({ text: "stuck on line 2", pics: [p("2")] });
    sentDraft("s", draftOf("s"));
    expect(draftOf("s")).toMatchObject({ text: "", pics: [] });
  });
  it("keeps his Pencil working per chat, and says when a photo did not fit", () => {
    const ink = [{ id: "a" }] as never;
    setDraft("k", { ink, pics: [p("1"), p("2"), p("3"), p("4")] });
    expect(addPics("k", [p("5")])).toBe(false);
    expect(draftOf("k").ink).toBe(ink);
    sentDraft("k", draftOf("k"));
    expect(draftOf("k").ink).toBe(ink);
    expect(addPics("k", [p("5")])).toBe(true);
  });
});
