import { describe, expect, it } from "vitest";
import { cardBox, pathBox, readLine, selBox } from "./inkCard";
import type { InkStroke } from "./types";

describe("inkCard helpers", () => {
  it("computes clamped selBox and empty null", () => {
    const strokes: InkStroke[] = [
      { c: "#1f2a44", w: 3, pts: [[100, 100], [300, 120]] },
      { c: "#1f2a44", w: 3, pts: [[120, 200], [250, 210]] },
    ];
    expect(selBox(strokes, new Set([0, 1]))).toEqual([84, 84, 316, 226]);
    expect(selBox(strokes, new Set())).toBeNull();
    expect(selBox([{ c: "#1f2a44", w: 3, pts: [[5, 5], [995, 1410]] }], new Set([0]))).toEqual([0, 0, 1000, 1414]);
  });

  it("computes clamped pathBox and cardBox", () => {
    expect(pathBox([[10, 20], [200, 30], [150, 300]])).toEqual([10, 20, 200, 300]);
    expect(pathBox([[10, 20], [200, 30]])).toBeNull();
    expect(pathBox([[-5, -10], [1200, 30], [150, 1500]])).toEqual([0, 0, 1000, 1414]);

    const loop = [[10, 20], [200, 30], [150, 300]];
    expect(cardBox([], new Set(), loop, true)).toEqual([10, 20, 200, 300]);
    expect(cardBox([], new Set(), loop, false)).toBeNull();
  });

  it("formats readLine by confidence", () => {
    expect(readLine("lattiec", 0.5)).toBe('Did you write "lattiec"?');
    expect(readLine("lattice", 0.9)).toBe('I read "lattice".');
  });
});
