import { describe, expect, it } from "vitest";
import { isEraserEnd, pinchZoom, shouldIgnoreTouch, zoomScroll, ZOOM } from "./pencil";

describe("notebook zoom", () => {
  it("keeps the page point under the fingers when it zooms", () => {
    // page x 100 sits at screen x 170 (70 px left pad, not scrolled); at 2x it must still sit at 170
    const s = zoomScroll({ zoom: 1, left: 0, top: 0 }, 2, { x: 70, y: 70 }, { x: 170, y: 270 }, { x: 170, y: 270 });
    expect(s).toEqual({ left: 100, top: 200 });
    expect(70 + 100 * 2 - s.left).toBe(170);
  });
  it("follows the fingers when they move while pinching, and never scrolls past the start", () => {
    expect(zoomScroll({ zoom: 1, left: 0, top: 0 }, 1, { x: 70, y: 70 }, { x: 170, y: 170 }, { x: 190, y: 170 }).left).toBe(0);
    expect(zoomScroll({ zoom: 2, left: 300, top: 0 }, 2, { x: 70, y: 70 }, { x: 170, y: 170 }, { x: 120, y: 170 }).left).toBe(350);
  });
  it("scales by how far the fingers spread, inside 75% to 300%", () => {
    const pair = (d: number) => ({ x1: 0, y1: 0, x2: d, y2: 0 });
    expect(pinchZoom(pair(100), pair(150), 1)).toBe(1.5);
    expect(pinchZoom(pair(100), pair(1000), 1)).toBe(ZOOM.max);
    expect(pinchZoom(pair(100), pair(10), 1)).toBe(ZOOM.min);
  });
});

describe("the Apple Pencil engine", () => {
  it("knows the eraser end of a Pencil, and only a Pencil's", () => {
    expect(isEraserEnd({ pointerType: "pen", buttons: 32 })).toBe(true);
    expect(isEraserEnd({ pointerType: "pen", buttons: 1 })).toBe(false);
    expect(isEraserEnd({ pointerType: "touch", buttons: 32 })).toBe(false);
  });
  it("ignores a palm just after the Pencil lifts, and every finger in Pencil-only mode", () => {
    expect(shouldIgnoreTouch(1000, 1100, "touch", false)).toBe(true);
    expect(shouldIgnoreTouch(1000, 1300, "touch", false)).toBe(false);
    expect(shouldIgnoreTouch(0, 5, "touch", true)).toBe(true);
    expect(shouldIgnoreTouch(1000, 1001, "pen", true)).toBe(false);
  });
});
