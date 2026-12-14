import { beforeEach, describe, expect, it, vi } from "vitest";
import { PALM_GUARD_MS, flushBoardQueue, getPencilOnly, isEraserEnd, pendingBoardItems, pinchTransform, pinchZoom, queueBoardItem, setPencilOnly, shouldIgnoreTouch, zoomScroll, ZOOM } from "./pencil";
import type { BoardItem } from "./types";

describe("pencil no-lift helpers", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });

  it("persists pencilOnly preference", () => {
    expect(getPencilOnly()).toBe(false);
    setPencilOnly(true);
    expect(getPencilOnly()).toBe(true);
    setPencilOnly(false);
    expect(getPencilOnly()).toBe(false);
  });

  it("enforces 150ms post-pen palm guard and pencilOnly touch suppression", () => {
    expect(shouldIgnoreTouch(1000, 1050, "pen", true)).toBe(false);
    expect(shouldIgnoreTouch(1000, 1050, "touch", false)).toBe(true);
    expect(shouldIgnoreTouch(1000, 1000 + PALM_GUARD_MS + 10, "touch", false)).toBe(false);
    expect(shouldIgnoreTouch(1000, 2000, "touch", true)).toBe(true);
  });

  it("computes 2-finger pinch-zoom and pan camera transform", () => {
    const cam = pinchTransform({ x1: 0, y1: 0, x2: 100, y2: 0 }, { x1: 20, y1: 10, x2: 220, y2: 10 }, { x: 0, y: 0, scale: 1 });
    expect(cam.scale).toBeCloseTo(2);
    expect(cam.x).toBeCloseTo(20);
    expect(cam.y).toBeCloseTo(10);
  });

  it("queues and flushes offline board items", async () => {
    const it: BoardItem = { id: "i1", kind: "sticky", x: 10, y: 20, w: 180, h: 120, data: { text: "Bonding" } };
    queueBoardItem("b1", it);
    expect(pendingBoardItems("b1")).toHaveLength(1);
    const send = vi.fn().mockResolvedValue({});
    const n = await flushBoardQueue("b1", send);
    expect(n).toBe(1);
    expect(send).toHaveBeenCalledWith(it);
    expect(pendingBoardItems("b1")).toHaveLength(0);
  });
});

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
