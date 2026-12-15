import { describe, expect, it } from "vitest";
import { canvasScale, fitZoom, flingSpeed, pageBeside, pinchView, snapZoom, turnOf } from "./bookView";

const pair = (cx: number, cy: number, d: number) => ({ x1: cx - d / 2, y1: cy, x2: cx + d / 2, y2: cy });
const at = { x: 12, y: 60 };                                  // the book's top-left when the fingers landed

describe("zooming the whole notebook", () => {
  it("keeps the point of the book under the fingers as it scales", () => {
    const v = pinchView(pair(212, 260, 100), pair(212, 260, 150), 1, at, { min: 0.5, max: 2.5 });
    expect(v.k).toBeCloseTo(1.5);
    expect(at.x + v.x + (212 - at.x) * v.k).toBeCloseTo(212);
    expect(at.y + v.y + (260 - at.y) * v.k).toBeCloseTo(260);
  });
  it("moves the book with the fingers when they only slide", () => {
    expect(pinchView(pair(200, 200, 100), pair(240, 190, 100), 1, at, { min: 0.5, max: 2.5 })).toEqual({ k: 1, x: 40, y: -10 });
  });
  it("stops at the whole book and at the closest zoom", () => {
    expect(pinchView(pair(200, 200, 100), pair(200, 200, 10), 1, at, { min: 0.5, max: 2.5 }).k).toBeCloseTo(0.5);
    expect(pinchView(pair(200, 200, 100), pair(200, 200, 900), 2, at, { min: 0.5, max: 2.5 }).k).toBeCloseTo(1.25);
  });
  it("lets him pinch out until the whole book shows, never further than full width when it already fits", () => {
    expect(fitZoom({ w: 1084, h: 740 }, { w: 1084, h: 1480 })).toBeCloseTo(0.5);
    expect(fitZoom({ w: 700, h: 1200 }, { w: 700, h: 990 })).toBe(1);
    expect(fitZoom({ w: 700, h: 1200 }, { w: 0, h: 0 })).toBe(1);             // not laid out yet
  });
});

describe("where a pinch ends", () => {
  it("leaves the zoom alone after a two-finger scroll that barely spread", () => expect(snapZoom(1.6, 1.03)).toBe(1.6));
  it("clicks into full width when he lands close to it", () => expect(snapZoom(0.6, 1.6)).toBe(1));
  it("keeps any other zoom he chose", () => expect(snapZoom(1, 1.4)).toBeCloseTo(1.4));
});

describe("sharp ink at any zoom", () => {
  it("draws at the screen's own pixels", () => expect(canvasScale(1000, 2)).toBe(2));
  it("stays under the iPad's canvas limit", () => {
    const s = canvasScale(2600, 2);
    expect(s * 1000 * s * 1414).toBeLessThanOrEqual(12_000_001);
  });
  it("keeps a usable canvas before the page is laid out", () => expect(canvasScale(0, 2)).toBe(1));
});

describe("turning the page", () => {
  it("turns forward on a swipe left and back on a swipe right", () => {
    expect(turnOf({ x: -300, y: 10 }, 0, 1, 1180)).toBe(1);
    expect(turnOf({ x: 300, y: 10 }, 0, 1, 1180)).toBe(-1);
  });
  it("turns on a short quick flick, not on a short slow drag", () => {
    expect(turnOf({ x: -70, y: 5 }, -0.9, 1, 1180)).toBe(1);
    expect(turnOf({ x: -70, y: 5 }, -0.1, 1, 1180)).toBe(0);
    expect(turnOf({ x: -70, y: 5 }, 0.9, 1, 1180)).toBe(0);                  // flicked back: he changed his mind
  });
  it("never turns while scrolling down or zooming", () => {
    expect(turnOf({ x: -300, y: 400 }, -1, 1, 1180)).toBe(0);
    expect(turnOf({ x: -300, y: 0 }, -1, 1.4, 1180)).toBe(0);
  });
  it("finds the page beside this one, and none past the ends", () => {
    expect(pageBeside(["a", "b"], "a", 1)).toBe("b");
    expect(pageBeside(["a", "b"], "b", 1)).toBeNull();
    expect(pageBeside(["a", "b"], "a", -1)).toBeNull();
    expect(pageBeside(["a", "b"], "zz", 1)).toBeNull();
  });
  it("reads the finger's speed from its last moments only", () => {
    expect(flingSpeed([{ t: 0, v: 0 }, { t: 900, v: 10 }, { t: 950, v: 60 }], 950)).toBeCloseTo(1);
    expect(flingSpeed([{ t: 0, v: 0 }, { t: 50, v: 60 }], 400)).toBe(0);      // he held still before lifting
    expect(flingSpeed([], 10)).toBe(0);
  });
});
