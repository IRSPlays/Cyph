import { beforeEach, describe, expect, it, vi } from "vitest";
import { PALM_GUARD_MS, flushBoardQueue, getPencilOnly, pendingBoardItems, pinchTransform, queueBoardItem, setPencilOnly, shouldIgnoreTouch } from "./pencil";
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
