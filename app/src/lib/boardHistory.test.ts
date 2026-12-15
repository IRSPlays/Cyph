import { describe, expect, it } from "vitest";
import { EMPTY, record, redo, undo } from "./boardHistory";
import type { BoardItem } from "./types";

const it0 = (id: string, x = 0): BoardItem => ({ id, kind: "sticky", x, y: 0, w: 100, h: 80, data: { text: "" } });

describe("board undo and redo", () => {
  it("undoes an add by deleting it, and redo puts it back", () => {
    const h = record(EMPTY, [{ before: null, after: it0("a") }]);
    const u = undo(h);
    expect(u.apply).toEqual([{ del: "a" }]);
    expect(redo(u.history).apply).toEqual([{ put: it0("a") }]);
  });
  it("leaves out what is no longer on the board: undoing a move must not bring back a note Cyph cleared", () => {
    const h = record(EMPTY, [{ before: it0("gone", 0), after: it0("gone", 50) }, { before: it0("a", 0), after: it0("a", 50) }]);
    const u = undo(h, new Set(["a"]));
    expect(u.apply).toEqual([{ put: it0("a", 0) }]);
    expect(redo(u.history, new Set(["a"])).apply).toEqual([{ put: it0("a", 50) }]);
    expect(undo(record(EMPTY, [{ before: it0("b"), after: null }]), new Set()).apply).toEqual([{ put: it0("b") }]);
  });
  it("undoes a move to where it was, and a delete by putting it back", () => {
    let h = record(EMPTY, [{ before: it0("a", 0), after: it0("a", 50) }]);
    h = record(h, [{ before: it0("b"), after: null }]);
    const u1 = undo(h);
    expect(u1.apply).toEqual([{ put: it0("b") }]);
    expect(undo(u1.history).apply).toEqual([{ put: it0("a", 0) }]);
  });
  it("a new change clears redo, and nothing to undo changes nothing", () => {
    const u = undo(record(EMPTY, [{ before: null, after: it0("a") }]));
    expect(record(u.history, [{ before: null, after: it0("c") }]).future).toEqual([]);
    expect(undo(EMPTY)).toEqual({ history: EMPTY, apply: [] });
  });
  it("one drag or one eraser sweep is one undo step", () => {
    let h = record(EMPTY, [{ before: it0("a", 0), after: it0("a", 10) }], "move:a:1");
    h = record(h, [{ before: it0("a", 10), after: it0("a", 40) }], "move:a:1");
    expect(h.past.length).toBe(1);
    expect(undo(h).apply).toEqual([{ put: it0("a", 0) }]);
    let e = record(EMPTY, [{ before: it0("a"), after: null }], "erase:7");
    e = record(e, [{ before: it0("b"), after: null }], "erase:7");
    expect(undo(e).apply).toEqual([{ put: it0("b") }, { put: it0("a") }]);
    expect(record(h, [{ before: it0("a", 40), after: it0("a", 90) }], "move:a:2").past.length).toBe(2);
  });
});
