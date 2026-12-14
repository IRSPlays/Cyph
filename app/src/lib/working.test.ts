import { describe, expect, it } from "vitest";
import type { BoardItem } from "./types";
import { firstPick, workBounds, workScale, workText } from "./working";

const stroke = (x: number, y: number, pts: number[][]): BoardItem => ({ id: "s" + x + y, kind: "stroke", x, y, w: 0, h: 0, data: { pts, c: "#e8e4d8", w: 3 } });
const note = (x: number, y: number, text: string): BoardItem => ({ id: "t" + x, kind: "text", x, y, w: 200, h: 60, data: { text } });

describe("the working sent for marking", () => {
  it("is cropped to what he wrote, with a margin, wherever on the board it is", () => {
    const b = workBounds([stroke(1000, 2000, [[0, 0], [300, 40]]), stroke(1000, 2100, [[0, 0], [100, 100]])], 20);
    expect(b).toEqual({ x: 980, y: 1980, w: 340, h: 240 });
  });
  it("includes typed boxes and stickies", () => {
    const b = workBounds([stroke(0, 0, [[0, 0], [10, 10]]), note(500, 500, "n = 0.2")], 0);
    expect(b).toEqual({ x: 0, y: 0, w: 700, h: 560 });
  });
  it("is nothing when the board is empty or only has empty boxes", () => {
    expect(workBounds([])).toBeNull();
    expect(workBounds([note(0, 0, "  ")])).toBeNull();
  });
  it("is scaled down to fit the marker, never blown up past twice", () => {
    expect(workScale({ x: 0, y: 0, w: 4000, h: 1000 }, 2000)).toBe(0.5);
    expect(workScale({ x: 0, y: 0, w: 300, h: 100 }, 2000)).toBe(2);
    expect(workScale({ x: 0, y: 0, w: 1500, h: 600 }, 2000)).toBeCloseTo(1.333, 2);
  });
  it("hands typed lines over as text, top to bottom", () => {
    expect(workText([note(0, 300, "so 0.30 g"), note(0, 100, "n(H2) = 0.15"), stroke(0, 0, [[0, 0]])])).toBe("n(H2) = 0.15\nso 0.30 g");
  });
});

describe("write it out or type it", () => {
  it("asks the first time, then opens the way he picked last", () => {
    expect(firstPick(undefined)).toBe("ask");
    expect(firstPick(true)).toBe("board");
    expect(firstPick(false)).toBe("type");
  });
});

describe("what is sent for marking", () => {
  it("puts the board first, so four photos never push it out", async () => {
    const { answerImages } = await import("./working");
    const p = (n: number) => ({ mime: "image/jpeg", data: "p" + n });
    const got = answerImages([p(1), p(2), p(3), p(4)], "BOARD");
    expect(got.images[0].data).toBe("BOARD");
    expect(got.images).toHaveLength(4);
    expect(got.work).toBe(0);
    expect(answerImages([p(1)], null)).toEqual({ images: [p(1)] });
  });
});
