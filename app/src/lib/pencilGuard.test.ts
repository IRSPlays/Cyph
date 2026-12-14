import { describe, expect, it } from "vitest";
import { blockTouches, logPen, penEvents, pinchBegan, touchEndsStroke } from "./pencil";

const T = (touchType: string) => ({ touchType });

describe("the Pencil keeps its stroke when a palm lands", () => {
  it("blocks every touch Safari would act on while the Pencil is on the glass (Scribble, scrolling, selection)", () => {
    expect(blockTouches([T("stylus")])).toBe(true);
    expect(blockTouches([T("direct"), T("stylus")])).toBe(true);      // palm + Pencil: the palm must not scroll
    expect(blockTouches([T("direct")])).toBe(false);                   // a finger alone still scrolls the page
    expect(blockTouches([])).toBe(false);
  });
  it("a second touch only drops a stroke a finger was drawing, never the Pencil's", () => {
    expect(touchEndsStroke("touch")).toBe(true);
    expect(touchEndsStroke("pen")).toBe(false);
    expect(touchEndsStroke(null)).toBe(false);
  });
  it("a resting palm (two contacts barely moving) never zooms; real fingers spreading do", () => {
    const start = { x1: 100, y1: 100, x2: 160, y2: 120 };
    expect(pinchBegan(start, { x1: 103, y1: 101, x2: 158, y2: 124 })).toBe(false);
    expect(pinchBegan(start, { x1: 80, y1: 95, x2: 200, y2: 130 })).toBe(true);
  });
});

describe("the Pencil diagnostics log", () => {
  it("keeps the last 40 events, newest last", () => {
    for (let i = 0; i < 45; i++) logPen({ kind: "cancel", type: "pen", note: String(i) });
    const got = penEvents();
    expect(got.length).toBe(40);
    expect(got[39].note).toBe("44");
    expect(typeof got[0].t).toBe("number");
  });
});

describe("this iPad remembers it has a Pencil", () => {
  it("turns palm rejection on from the first touch of every later page, not only after a stroke there", async () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const { markPencil, sawPencil } = await import("./pencil");
    expect(sawPencil()).toBe(false);
    markPencil();
    expect(sawPencil()).toBe(true);
  });
});
