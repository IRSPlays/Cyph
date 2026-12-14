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
