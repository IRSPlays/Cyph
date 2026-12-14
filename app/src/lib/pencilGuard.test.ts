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

describe("two fingers that move together", () => {
  it("pan the board even when their spread stays the same", async () => {
    const { pinchBegan } = await import("./pencil");
    const a = { x1: 100, y1: 100, x2: 300, y2: 100 };
    expect(pinchBegan(a, { x1: 100, y1: 150, x2: 300, y2: 150 })).toBe(true);
    expect(pinchBegan(a, { x1: 104, y1: 106, x2: 304, y2: 106 })).toBe(false);   // a resting palm's jitter
  });
});

describe("which Pencil pointers are on the glass", () => {
  it("forgets a Pencil whose lift was never heard once a touch arrives without it", async () => {
    const { PenSet } = await import("./pencil");
    const s = new PenSet();
    s.down(7, "pen");
    s.down(8, "touch");
    expect(s.on()).toBe(true);
    s.touches([{ touchType: "direct" }]);            // a finger alone on the glass: no Pencil is down, whatever we missed
    expect(s.on()).toBe(false);
    s.down(9, "pen");
    s.touches([{ touchType: "stylus" }, { touchType: "direct" }]);
    expect(s.on()).toBe(true);
    s.up(9);
    expect(s.on()).toBe(false);
    s.down(10, "pen");
    s.clear();
    expect(s.on()).toBe(false);
  });
});
