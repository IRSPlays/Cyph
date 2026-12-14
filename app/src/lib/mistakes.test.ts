import { describe, expect, it } from "vitest";
import { dissectReplies, fixLabel, patternLine, replyLabel, ringBox, spark } from "./mistakes";
import type { Dissect, MistakePattern } from "./types";

const d = (p: Partial<Dissect> = {}): Dissect => ({
  mistake: "m1", line: 2, lines: [{ n: 1, text: "x^2-5x+6=0", ok: true, box: [100, 50, 200, 900] }, { n: 2, text: "(x+2)(x+3)=0", ok: false, box: [250, 50, 350, 900] }],
  his: "(x+2)(x+3)=0", right: "(x-2)(x-3)=0", why: "-5x needs -2 and -3.", etype: "sign", label: "Sign slip", skill: "factorising",
  checked: "sympy", confirm: null, state: "confirmed", pattern: { id: "p1", name: "Sign slip", week: 3, subjects: ["Math"] }, say: "", ...p,
});
const pat = (p: Partial<MistakePattern> = {}): MistakePattern => ({
  id: "p1", name: "Sign slip", etype: "sign", label: "Sign slip", subjects: ["Math"], weeks: [0, 1, 0, 2, 1, 0, 1, 3], count: 8, recent: 4,
  last: "2026-12-13", trend: "still", example: { mistake: "m1", question: "Solve", his: "a", right: "b" }, drill: { state: "none", id: null }, ...p,
});

describe("dissection replies", () => {
  it("labels the fix by its line", () => { expect(fixLabel(d())).toBe("Fix line 2"); });
  it("offers fix, hint and explain until it is fixed", () => {
    expect(dissectReplies(d())).toEqual(["fix", "hint", "explain"]);
    expect(dissectReplies(d({ state: "fixed" }))).toEqual(["hint", "explain"]);
    expect(dissectReplies(null)).toEqual([]);
    expect(replyLabel("explain", d())).toBe("Explain it");
    expect(replyLabel("fix", d())).toBe("Fix line 2");
    expect(replyLabel("hint", d())).toBe("Hint");
  });
});

describe("ringBox", () => {
  it("turns a 0-1000 box into percentages", () => {
    expect(ringBox(d(), 2)).toEqual({ top: 25, left: 5, height: 10, width: 85 });
    expect(ringBox(d({ lines: [{ n: 2, text: "x", ok: false, box: null }] }), 2)).toBeNull();
  });
});

describe("spark and patternLine", () => {
  it("scales weeks to the largest, coral while still, green when fading", () => {
    const s = spark(pat());
    expect(s[7]).toEqual({ h: 1, color: "#f08a73" });
    expect(s[0].h).toBe(0);
    expect(s[1].h).toBeGreaterThanOrEqual(0.08);
    expect(spark(pat({ trend: "fading" }))[7].color).toBe("#5dff7a");
  });
  it("says how often and whether it is still happening", () => {
    expect(patternLine(pat())).toBe("8 times · last 2026-12-13 · still happening");
    expect(patternLine(pat({ trend: "fading" }))).toContain("fading");
  });
});
