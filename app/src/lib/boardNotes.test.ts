import { describe, expect, it } from "vitest";
import { camOn, leaderOf, leaders, noteFor, noteSize, placeNote } from "./boardNotes";
import { boundsOf } from "./boardInk";
import type { BoardItem } from "./types";

const ink = (id: string, x: number, y: number, w = 100, h = 30): BoardItem => ({ id, kind: "stroke", x, y, w, h, data: { pts: [[0, 0], [w, 0], [w, h], [0, h]], c: "#1d2a6b", w: 3, k: "pen" } });
const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("where Cyph puts a note", () => {
  it("beside the writing when there is room", () => {
    const at = placeNote([ink("a", 0, 0)], { x: 0, y: 0, w: 100, h: 30 }, "Short.");
    expect(at.x).toBeGreaterThan(100);
    expect(at.x).toBeLessThan(180);
    expect(hits(at, { x: 0, y: 0, w: 100, h: 30 })).toBe(false);
  });
  it("never on his writing, pictures or another note, and as near as it can", () => {
    const items = [ink("a", 0, 0), ink("r", 130, -20, 500, 60), { id: "n", kind: "sticky", x: 0, y: 60, w: 400, h: 100, data: {} } as BoardItem];
    const at = placeNote(items, { x: 0, y: 0, w: 100, h: 30 }, "It should be −1, because sine is the height.");
    for (const i of items) expect(hits(at, boundsOf([i])!)).toBe(false);
    expect(Math.hypot(Math.max(0, at.x - 100, -at.x - at.w), Math.max(0, at.y - 30, -at.y - at.h))).toBeLessThan(260);
  });
  it("goes inside a big empty frame: only the line itself is in the way", () => {
    const at = placeNote([ink("frame", -1000, -1000, 2000, 2000), ink("a", 0, 0)], { x: 0, y: 0, w: 100, h: 30 }, "Short.");
    expect(at.x).toBeLessThan(180);
  });
  it("still lands somewhere on a board with no room at all", () => {
    const wall = Array.from({ length: 900 }, (_, i) => ink("w" + i, (i % 30) * 100 - 1500, Math.floor(i / 30) * 100 - 1500, 90, 90));
    expect(placeNote(wall, { x: 0, y: 0, w: 100, h: 30 }, "x")).toMatchObject({ h: noteSize("x").h });
  });
  it("is only as wide as its words, and maths is not counted by its code", () => {
    expect(noteSize("Short.").w).toBeLessThan(200);
    expect(noteSize("word ".repeat(30)).w).toBe(300);
    expect(noteSize("$\\dfrac{\\sqrt{3}}{2}$").w).toBeLessThan(220);
    expect(noteSize("x", true).h).toBeGreaterThan(noteSize("x").h + 40);      // room for Fixed, next
  });
  it("uses the size the screen measured when there is one", () => {
    expect(noteFor([ink("a", 0, 0)], ["a"], "Fix it.", "n", { find: true, size: { w: 222, h: 111 } })!.after).toMatchObject({ w: 222, h: 111, data: { find: true } });
  });
  it("is as tall as its words", () => {
    expect(noteSize("word ".repeat(30)).h).toBeGreaterThan(noteSize("word").h + 80);
  });
});

describe("the note itself", () => {
  const items = [ink("a", 0, 0), ink("b", 120, 0)];
  it("remembers what it is about, so its line follows the ink and goes when the ink goes", () => {
    const c = noteFor(items, ["a", "b", "gone"], "Fix it.", "n1")!;
    expect(c.before).toBeNull();
    expect(c.after).toMatchObject({ id: "n1", kind: "sticky", data: { text: "Fix it.", from: "cyph", of: ["a", "b"], color: "#d9f3d6" } });
    const board = [...items, c.after!];
    expect(leaders(board)).toHaveLength(1);
    const moved = board.map((i) => (i.kind === "stroke" ? { ...i, x: i.x - 500 } : i));
    expect(leaders(moved)[0].to[0]).toBeLessThan(leaders(board)[0].to[0]);
    expect(leaders([c.after!])).toEqual([]);
  });
  it("is nothing when the writing has been rubbed out since", () => expect(noteFor(items, ["gone"], "x", "n")).toBeNull());
  it("replaces his earlier note on the same writing instead of adding another, and leaves it where he moved it", () => {
    const first = { ...noteFor(items, ["a"], "Old.", "n1")!.after!, x: 900, y: 900 };
    const c = noteFor([...items, first], ["a", "b"], "New.", "n2")!;
    expect(c.before).toBe(first);
    expect(c.after).toMatchObject({ id: "n1", x: 900, y: 900, data: { text: "New." } });
  });
  it("a mistake never takes over an explanation he kept, nor the other way round", () => {
    const kept = noteFor(items, ["a"], "Why it works.", "n1")!.after!;
    expect(noteFor([...items, kept], ["a"], "Fix.", "n2", { find: true })).toMatchObject({ before: null, after: { id: "n2", data: { find: true } } });
    const bad = noteFor(items, ["a"], "Fix.", "n1", { find: true })!.after!;
    expect(noteFor([...items, bad], ["a"], "Why.", "n2")!.before).toBeNull();
    expect(noteFor([...items, bad], ["a"], "Fix this.", "n2", { find: true })!.before).toBe(bad);
  });
  it("keeps a short list even for a big circle", () => {
    const many = Array.from({ length: 300 }, (_, i) => ink("s" + i, i * 10, i));
    const c = noteFor(many, many.map((i) => i.id), "x", "n")!;
    const of = c.after!.data.of as string[];
    expect(of.length).toBeLessThanOrEqual(40);
    expect(boundsOf(many.filter((i) => of.includes(i.id)))).toEqual(boundsOf(many));
  });
  it("the line runs between the nearest edges", () => {
    expect(leaderOf({ x: 200, y: 0, w: 100, h: 50 }, { x: 0, y: 0, w: 100, h: 50 })).toEqual({ from: [200, 25], to: [100, 25] });
  });
});

it("the view that shows a place leaves room for his strip and the palette", () => {
  const c = camOn({ x: 5000, y: 3000, w: 600, h: 200 }, 1180, 820);
  expect(c.scale).toBeLessThanOrEqual(1.1);
  expect(5000 * c.scale + c.x).toBeGreaterThan(0);
  expect(5600 * c.scale + c.x).toBeLessThan(1180 - 90);
  expect(3000 * c.scale + c.y).toBeGreaterThan(136);
  expect(camOn({ x: 0, y: 0, w: 9000, h: 100 }, 500, 820).scale).toBeGreaterThan(0);
});
