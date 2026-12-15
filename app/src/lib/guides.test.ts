import { describe, expect, it } from "vitest";
import { alignTo } from "./guides";

const b = (x: number, y: number, w = 100, h = 60) => ({ x, y, w, h });

describe("alignment guides", () => {
  it("snaps left edges together and draws the line between the two", () => {
    const g = alignTo(b(103, 300), [b(100, 0)], 6);
    expect([g.dx, g.dy]).toEqual([-3, 0]);
    expect(g.lines).toEqual([{ axis: "x", at: 100, from: 0, to: 360 }]);
  });
  it("snaps middles, both ways at once", () => {
    const g = alignTo(b(202, 104, 50, 50), [b(176, 100, 100, 60)], 6);
    expect([g.dx, g.dy]).toEqual([-1, 1]);
    expect(g.lines).toHaveLength(2);
  });
  it("leaves it alone when nothing is close", () => {
    expect(alignTo(b(400, 400), [b(0, 0)], 6)).toEqual({ dx: 0, dy: 0, lines: [] });
    expect(alignTo(b(400, 400), [], 6).lines).toEqual([]);
  });
});
