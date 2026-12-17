import { afterEach, describe, expect, it, vi } from "vitest";
import { brief, STUDY_LINE_MS } from "./brief";

afterEach(() => vi.useRealTimers());

describe("Cyph's line over a page", () => {
  it("shows for 15 seconds, then goes (his ask, 18 Dec 2026)", () => {
    vi.useFakeTimers();
    const seen: (string | null)[] = [];
    const b = brief((k) => seen.push(k));
    b.show("Pick a board");
    vi.advanceTimersByTime(STUDY_LINE_MS - 1); expect(seen).toEqual(["Pick a board"]);
    vi.advanceTimersByTime(1); expect(seen).toEqual(["Pick a board", null]);
    expect(STUDY_LINE_MS).toBe(15000);
  });
  it("a new line starts its own 15 seconds; the same line again does not bring it back", () => {
    vi.useFakeTimers();
    const seen: (string | null)[] = [];
    const b = brief((k) => seen.push(k));
    b.show("a"); vi.advanceTimersByTime(10000);
    b.show("b"); vi.advanceTimersByTime(10000); expect(seen).toEqual(["a", "b"]);
    vi.advanceTimersByTime(5000); expect(seen).toEqual(["a", "b", null]);
    b.show("b"); expect(seen).toEqual(["a", "b", null]);
    b.show(""); b.stop(); vi.advanceTimersByTime(20000); expect(seen.at(-1)).toBe(null);
  });
});
