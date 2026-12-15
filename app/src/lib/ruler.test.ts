import { describe, expect, it } from "vitest";
import { keepOn, angleShown, dragRuler, edgeAt, onEdge, onRuler, RULER_T, type Ruler } from "./ruler";

const flat: Ruler = { x: 500, y: 400, a: 0 };

describe("the ruler", () => {
  it("is picked up by a finger on it and nowhere else", () => {
    expect(onRuler(flat, 100, 400)).toBe(true);
    expect(onRuler(flat, 100, 400 + RULER_T / 2 + 5)).toBe(false);
    expect(onRuler({ ...flat, a: 90 }, 500, 20)).toBe(true);
  });
  it("draws along the nearer edge, from on it or just beside it", () => {
    expect(edgeAt(flat, 300, 400 - RULER_T / 2 - 10)).toBe(-1);
    expect(edgeAt(flat, 300, 400 + 5)).toBe(1);
    expect(edgeAt(flat, 300, 400 + RULER_T / 2 + 60)).toBe(0);
  });
  it("keeps a shaky stroke straight along the edge at any angle", () => {
    const top = onEdge(flat, -1, 320, 333, 2);
    expect(top[0]).toBeCloseTo(320);
    expect(top[1]).toBeCloseTo(400 - RULER_T / 2 - 2);
    const r = { ...flat, a: 30 }, a = onEdge(r, 1, 200, 300, 0), b = onEdge(r, 1, 700, 640, 0);
    expect((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI).toBeCloseTo(30);
  });
  it("slides with one finger", () => {
    expect(dragRuler(flat, [[100, 400]], [[130, 380]])).toEqual({ x: 530, y: 380, a: 0 });
  });
  it("turns with two fingers about the point between them", () => {
    const r = dragRuler(flat, [[400, 400], [600, 400]], [[400, 350], [600, 450]]);
    expect(r.a).toBeCloseTo(26.57, 1);
    expect(r.x).toBeCloseTo(500);
    expect(r.y).toBeCloseTo(400);
  });
  it("clicks at every 45 degrees, and pulls free again", () => {
    const turn = (deg: number) => { const t = (deg * Math.PI) / 180, c = Math.cos(t) * 100, s = Math.sin(t) * 100; return dragRuler(flat, [[400, 400], [600, 400]], [[500 - c, 400 - s], [500 + c, 400 + s]]).a; };
    expect(turn(43.5)).toBe(45);
    expect(turn(1.8)).toBe(0);
    expect(turn(40)).toBeCloseTo(40);
  });
  it("can't be pushed off the screen and lost", () => {
    expect(keepOn({ x: -400, y: 5000, a: 12 }, 1180, 820)).toEqual({ x: 0, y: 820, a: 12 });
  });
  it("shows the angle the way a protractor reads, 0 to 179", () => {
    expect(angleShown(0)).toBe(0);
    expect(angleShown(-45)).toBe(45);
    expect(angleShown(45)).toBe(135);
    expect(angleShown(180)).toBe(0);
    expect(angleShown(-0.3)).toBe(0);
  });
});
