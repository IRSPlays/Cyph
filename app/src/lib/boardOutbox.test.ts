import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardOutbox } from "./boardOutbox";
import type { BoardItem } from "./types";

const it_ = (id: string, x = 0): BoardItem => ({ id, kind: "stroke", x, y: 0, w: 1, h: 1, data: { pts: [[0, 0]] } });
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const wait = (ms = 400) => vi.advanceTimersByTimeAsync(ms);

describe("the board's outbox", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("sends a burst of changes as one request, latest version only", async () => {
    const send = vi.fn(async () => {}), o = new BoardOutbox("b", send, store());
    o.change([it_("a", 1), it_("c")], []);
    o.change([it_("a", 2)], []);
    o.change([], ["c"]);
    await wait();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([it_("a", 2)], ["c"]);
    expect(o.waiting()).toBe(0);
  });
  it("splits a very big change so no request is huge", async () => {
    const send = vi.fn(async (_p: BoardItem[], _d: string[]) => {}), o = new BoardOutbox("b", send, store());
    o.change(Array.from({ length: 1300 }, (_, i) => it_("s" + i)), []);
    await wait();
    expect(send.mock.calls.length).toBeGreaterThan(1);
    expect(send.mock.calls.flatMap((c) => c[0]).length).toBe(1300);
  });
  it("keeps what could not be sent through a restart, deletes too, and lays it over the server's copy", async () => {
    const s = store(), o = new BoardOutbox("b", async () => { throw new Error("offline"); }, s);
    o.change([it_("a", 9)], ["gone"]);
    await wait();
    const again = new BoardOutbox("b", async () => {}, s);
    expect(again.over([it_("a", 1), it_("gone"), it_("z")]).map((i) => [i.id, i.x])).toEqual([["a", 9], ["z", 0]]);
    expect(await again.flush()).toBe(true);
    expect(new BoardOutbox("b", async () => {}, s).waiting()).toBe(0);
  });
  it("does not lose a change made while the last one is being sent", async () => {
    let done = () => {};
    const send = vi.fn((_p: BoardItem[], _d: string[]) => new Promise<void>((r) => { done = r; })), o = new BoardOutbox("b", send, store());
    o.change([it_("a", 1)], []);
    await wait();
    o.change([it_("a", 2)], []);
    done(); await wait(); done(); await wait();
    expect(send.mock.calls.map((c) => c[0][0].x)).toEqual([1, 2]);
    expect(o.waiting()).toBe(0);
  });
  it("drops only the thing the server refuses, and says so", async () => {
    const bad = vi.fn(), send = vi.fn(async (p: BoardItem[]) => { if (p.some((i) => i.id === "bad")) throw { status: 422 }; });
    const o = new BoardOutbox("b", send, store(), bad);
    o.change([it_("a"), it_("bad"), it_("c")], []);
    await wait();
    expect(o.waiting()).toBe(0);
    expect(bad).toHaveBeenCalledTimes(1);
  });
  it("tries again by itself after a failure", async () => {
    let up = false;
    const send = vi.fn(async () => { if (!up) throw new Error("offline"); }), o = new BoardOutbox("b", send, store());
    o.change([it_("a")], []);
    await wait();
    expect(o.waiting()).toBe(1);
    up = true;
    await wait(20000);
    expect(o.waiting()).toBe(0);
  });
});
