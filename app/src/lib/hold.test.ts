import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hold, straighten } from "./hold";

const wob = (i: number) => Math.sin(i * 1.7) * 2;
const along = (a: number[], b: number[], n = 20) => Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (n - 1) + wob(i), a[1] + ((b[1] - a[1]) * i) / (n - 1) + wob(i + 3)]);

describe("hold to straighten", () => {
  it("makes a shaky line straight, and flat when it nearly is", () => {
    const s = straighten(along([0, 0], [300, 160]))!;
    expect(s.kind).toBe("line");
    expect(s.pts).toHaveLength(2);
    const f = straighten(along([0, 100], [300, 104]))!;
    expect(f.pts[0][1]).toBe(f.pts[1][1]);
  });
  it("makes a wobbly box a box with sharp corners", () => {
    const s = straighten([...along([0, 0], [200, 0]), ...along([200, 0], [200, 120]), ...along([200, 120], [0, 120]), ...along([0, 120], [3, 4])])!;
    expect(s.kind).toBe("rect");
    const b = s.pts[0];
    expect(s.pts.filter((p) => p[0] === b[0] && p[1] === b[1]).length).toBeGreaterThanOrEqual(2);       // closed
  });
  it("makes a wobbly ring an oval", () => {
    const ring = Array.from({ length: 50 }, (_, i) => [100 + 80 * Math.cos((i / 48) * 6.283) + wob(i), 100 + 50 * Math.sin((i / 48) * 6.283) + wob(i + 1)]);
    expect(straighten(ring)!.kind).toBe("ellipse");
  });
  it("leaves writing alone", () => {
    const s = Array.from({ length: 60 }, (_, i) => [i * 3, 40 * Math.sin(i / 4)]);
    expect(straighten(s)).toBeNull();
    expect(straighten([[0, 0], [2, 1]])).toBeNull();
  });
});

describe("knowing the Pencil is being held still", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  it("fires after half a second still, not while moving, not after lifting", () => {
    const go = vi.fn(), h = new Hold();
    h.start(0, 0, go);
    for (let i = 1; i < 8; i++) { vi.advanceTimersByTime(200); h.move(i * 20, 0); }
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200); h.move(141, 1); vi.advanceTimersByTime(350);          // a tremble is still
    expect(go).toHaveBeenCalledTimes(1);
    h.start(0, 0, go); h.stop(); vi.advanceTimersByTime(900);
    expect(go).toHaveBeenCalledTimes(1);
  });
});
