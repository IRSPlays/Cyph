import { describe, expect, it } from "vitest";
import { rootLine, rootTag, showLower } from "./skillmap";
import type { RootTrace, RootView } from "./types";

const BASE: RootView = {
  skill: "signs",
  name: "Signs when expanding and dividing",
  subject: "Math",
  topic_id: "t-alg",
  topic: "Algebraic manipulation and formulae",
  level: "lower",
  state: "asked",
  ask: "Expand −3(x − 4). What is the constant term?",
  from_topic: "Kinematics",
};

describe("skillmap helpers", () => {
  it("formats rootLine for asked, confirmed, and cleared states", () => {
    expect(rootLine(BASE)).toBe("Before I blame Kinematics for this: is it your Signs when expanding and dividing (Math)? Quick one.");
    expect(rootLine({ ...BASE, state: "confirmed", ask: null })).toBe("It starts in Math: Signs when expanding and dividing. It's in your next mission.");
    expect(rootLine({ ...BASE, state: "cleared", ask: null })).toBe("Your Signs when expanding and dividing is fine, so this one is about Kinematics.");
  });

  it("formats rootTag and showLower", () => {
    const trace: RootTrace = { topic_id: "t-alg", name: "Algebra", skill: "signs", from: "Physics", level: "lower" };
    expect(rootTag(trace)).toBe("root of your Physics slips");
    expect(showLower("t-alg", [], [trace])).toBe(true);
    expect(showLower("t-other", ["t-other"], [trace])).toBe(true);
    expect(showLower("t-other", [], [trace])).toBe(false);
  });
});
