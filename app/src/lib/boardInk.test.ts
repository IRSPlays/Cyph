import { describe, expect, it } from "vitest";
import { boardOf, boundsOf, sameInk, zoomAt, nextZoom, fitCam, gridStep, hitItem, lassoItems, moveBy, onScreen, recolour, textBoxFor } from "./boardInk";
import type { BoardItem } from "./types";

const stroke = (id: string, x: number, y: number, pts: number[][], w = 3): BoardItem => ({ id, kind: "stroke", x, y, w: 100, h: 40, data: { pts, c: "#000000", w, k: "pen" } });
const box = (id: string, x: number, y: number, w = 100, h = 100, kind: BoardItem["kind"] = "image"): BoardItem => ({ id, kind, x, y, w, h, data: {} });

describe("opening a board", () => {
  it("stays at 100% when everything is already on screen", () => {
    expect(fitCam([box("a", 0, 0)], 1180, 820)).toEqual({ x: 40, y: 90, scale: 1 });
    expect(fitCam([], 1180, 820).scale).toBe(1);
  });
  it("zooms out so a big imported board shows whole, under the bar and clear of the palette", () => {
    const c = fitCam([box("a", 0, 0, 8400, 5200)], 1180, 820);
    expect(c.scale).toBeLessThan(0.14);
    expect(c.x).toBeGreaterThan(0);
    expect(c.x + 8400 * c.scale).toBeLessThan(1180 - 80);
    expect(c.y).toBeGreaterThan(60);
    expect(c.y + 5200 * c.scale).toBeLessThan(820);
  });
  it("finds a board whose things are all far away", () => {
    const c = fitCam([box("a", 9000, 9000)], 1180, 820);
    expect(9000 * c.scale + c.x).toBeGreaterThan(0);
    expect(9100 * c.scale + c.x).toBeLessThan(1180);
  });
  it("the zoom pill goes between the whole board and 100%, about the middle of the screen", () => {
    const items = [box("a", 0, 0, 8400, 5200)], whole = fitCam(items, 1180, 820), near = nextZoom(whole, items, 1180, 820);
    expect(near.scale).toBe(1);
    expect((590 - near.x) / 1).toBeCloseTo((590 - whole.x) / whole.scale);
    expect(nextZoom(near, items, 1180, 820)).toEqual(whole);
    expect(nextZoom({ x: 3, y: 4, scale: 2 }, [], 1180, 820)).toEqual({ x: 40, y: 90, scale: 1 });
  });
  it("zooms about the middle, and far enough out for a big import", () => {
    const c = zoomAt({ x: 10, y: 20, scale: 1 }, 0.5, 1000, 600);
    expect(c).toEqual({ x: 255, y: 160, scale: 0.5 });
    expect(zoomAt({ x: 0, y: 0, scale: 0.06 }, 0.5, 1000, 600).scale).toBe(0.05);
  });
  it("opens the board the import made, not whichever changed last", () => {
    expect(boardOf({ board: JSON.stringify({ board_id: "b7" }) })).toBe("b7");
    expect(boardOf({})).toBeNull();
    expect(boardOf({ board: "{" })).toBeNull();
  });
  it("ink counts as unchanged while a picture is dragged", () => {
    const s = stroke("a", 0, 0, [[0, 0]]), was = sameInk([], [s, box("p", 0, 0)]);
    expect(sameInk(was, [s, box("p", 9, 0)])).toBe(was);
    expect(sameInk(was, [{ ...s, x: 4 }])).not.toBe(was);
  });
  it("keeps the dots apart however far out", () => {
    for (const s of [0.05, 0.13, 0.5, 1, 4]) { const g = gridStep(s); expect(g).toBeGreaterThanOrEqual(14); expect(g).toBeLessThan(110); }
    expect(gridStep(1)).toBe(24);
  });
});

describe("the lasso", () => {
  const loop = [[0, 0], [200, 0], [200, 200], [0, 200]];
  it("takes ink that is mostly inside and things whose middle is inside", () => {
    const items = [stroke("in", 10, 10, [[0, 0], [100, 40]]), stroke("cut", 190, 10, [[0, 0], [90, 0], [99, 0]]), stroke("out", 500, 10, [[0, 0], [9, 9]]), box("pic", 50, 50), box("far", 180, 180)];
    expect(lassoItems(items, loop)).toEqual(["in", "pic"]);
  });
  it("moves and recolours only what was chosen, and only ink changes colour", () => {
    const items = [stroke("a", 10, 10, [[0, 0]]), box("b", 0, 0), stroke("c", 5, 5, [[0, 0]])];
    expect(moveBy(items, new Set(["a", "b"]), 5, -3).map((i) => [i.id, i.x, i.y])).toEqual([["a", 15, 7], ["b", 5, -3]]);
    const red = recolour(items, new Set(["a", "b"]), "#f08a73");
    expect(red.map((i) => i.id)).toEqual(["a"]);
    expect(red[0].data.c).toBe("#f08a73");
    expect(items[0].data.c).toBe("#000000");
  });
  it("measures ink by its points and its thickness", () => {
    expect(boundsOf([stroke("a", 10, 10, [[0, 0], [50, 20]], 4), box("b", 100, 0, 10, 10)])).toEqual({ x: 8, y: 0, w: 102, h: 32 });
    expect(boundsOf([])).toBeNull();
  });
  it("puts the typed text where the ink was, about as big as the writing", () => {
    const ink = [stroke("a", 100, 100, [[0, 0], [300, 0]]), stroke("b", 100, 180, [[0, 0], [300, 20]])];
    const t = textBoxFor("t1", "sin x\ncos x", ink, "#3189f3");
    expect(t).toMatchObject({ id: "t1", kind: "text", data: { text: "sin x\ncos x" } });
    expect(Math.abs(t.x - 98)).toBeLessThan(12);
    expect(Number(t.data.size)).toBeGreaterThan(20);
    expect(Number(t.data.size)).toBeLessThan(50);
    expect(t.data.c).toBe("#3189f3");
  });
});

describe("touching ink", () => {
  it("hits a long straight stroke between its two points, topmost first", () => {
    const items = [stroke("under", 0, 0, [[0, 0], [1000, 0]]), stroke("over", 0, 2, [[0, 0], [1000, 0]])];
    expect(hitItem(items, 500, 1, 10)?.id).toBe("over");
    expect(hitItem(items, 500, 60, 10)).toBeUndefined();
  });
  it("prefers ink to the picture under it, since ink is drawn on top", () => {
    expect(hitItem([stroke("s", 0, 50, [[0, 0], [100, 0]]), box("p", 0, 0)], 50, 50, 5)?.id).toBe("s");
  });
  it("skips what is off the screen", () => {
    const view = { x: 0, y: 0, w: 100, h: 100 };
    expect(onScreen(stroke("a", 90, 90, [[0, 0], [50, 50]]), view)).toBe(true);
    expect(onScreen(stroke("a", 150, 90, [[0, 0], [50, 50]]), view)).toBe(false);
  });
});
