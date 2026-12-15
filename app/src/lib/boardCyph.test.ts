import { describe, expect, it } from "vitest";
import { BoardCyph, type Deps } from "./boardCyph";
import type { Change } from "./boardHistory";
import type { BoardItem, Look } from "./types";

const ink = (id: string, x: number): BoardItem => ({ id, kind: "stroke", x, y: 0, w: 50, h: 30, data: { pts: [[0, 0], [50, 30]], c: "#1d2a6b", w: 3, k: "pen" } });
const part = (state: "wait" | "now" | "done" | "lost" = "done") => ({ x: 0, y: 0, w: 50, h: 30, state });
const look = (o: Partial<Look> = {}): Look => ({ id: "k1", board: "b", ask: "check", state: "done", reply: "Fine.", note: "", error: "", finds: [], parts: [part()], again: 0, unsure: 0, ...o });
const find = (of: string[], note = "Fix.") => ({ note, of, x: 0, y: 0, w: 50, h: 30 });

function rig(answers: (Look | Error)[], o: Partial<Deps> = {}) {
  let items = [ink("a", 0), ink("b", 3000)], picked = new Set<string>(), n = 0;
  const log: string[] = [], steps: Change[][] = [], asked: unknown[][] = [], clocks: { ms: number; run: () => void; off: boolean }[] = [];
  const next = () => { const a = answers.length > 1 ? answers.shift()! : answers[0]; if (a instanceof Error) throw a; return a; };
  const d: Deps = {
    items: () => items, picked: () => picked, newId: () => "n" + ++n,
    step: (c) => { steps.push(c); const del = c.filter((x) => !x.after).map((x) => x.before!.id); const put = c.flatMap((x) => (x.after ? [x.after] : [])); items = [...items.filter((i) => !del.includes(i.id) && !put.some((p) => p.id === i.id)), ...put]; },
    put: (puts, dels) => { c.touch(puts, dels); items = [...items.filter((i) => !dels.includes(i.id) && !puts.some((p) => p.id === i.id)), ...puts]; },
    later: (ms, run) => { const k = { ms, run, off: false }; clocks.push(k); return () => { k.off = true; }; },
    flush: async () => true, start: async (...a) => { asked.push(a); return next(); }, poll: async () => next(), stop: async (id) => { log.push("stop " + id); },
    fly: (b) => { log.push(b ? "fly " + Math.round(b.x) : "fly all"); }, chat: (ids, said) => { log.push(`chat ${ids.join()} ${said}`); }, unpick: () => { picked = new Set(); }, wait: async () => {}, ...o,
  };
  const c = new BoardCyph(d), draw = (puts: BoardItem[], dels: string[] = []) => d.put(puts, dels);
  return { c, log, steps, asked, draw, clocks, ring: () => { for (const k of clocks.splice(0)) if (!k.off) k.run(); }, notes: () => items.filter((i) => i.kind === "sticky"), pick: (...ids: string[]) => { picked = new Set(ids); }, items: () => items, set: (i: BoardItem[]) => { items = i; },
    labels: () => (c.state.card?.acts ?? c.state.acts).map((a) => a.label), press: (l: string) => { const a = [...(c.state.card?.acts ?? []), ...c.state.acts].find((x) => x.label === l); if (!a) throw new Error("no button " + l); return a.run(); } };
}

describe("tapping his small face", () => {
  it("offers the board when nothing is circled, and what was circled when something is", () => {
    const r = rig([look()]);
    r.c.tap();
    expect(r.labels()).toEqual(["Check my board", "What's next?", "Open chat"]);
    r.c.tap();
    expect(r.labels()).toEqual([]);
    r.pick("a");
    r.c.tap();
    expect(r.labels()).toEqual(["Check this", "Explain this", "Ask…", "Open chat"]);
  });
  it("takes what was circled into the chat", () => {
    const r = rig([look()]);
    r.pick("a"); r.c.tap(); r.press("Open chat");
    expect(r.log).toEqual(["chat a "]);
    expect(r.c.state.mode).toBe("idle");
  });
});

describe("checking what was circled", () => {
  it("puts a note by the mistake, outside his undo, and can take it off again", async () => {
    const r = rig([look({ state: "run", parts: [part("now")] }), look({ reply: "One thing is off.", finds: [find(["a"])] })]);
    r.pick("a"); r.c.tap();
    await r.press("Check this");
    expect(r.asked[0]).toEqual([["a"], "check", ""]);
    expect(r.steps).toEqual([]);                                         // his own undo stays about his own ink
    expect(r.notes()).toHaveLength(1);
    expect(r.notes()[0].data).toMatchObject({ from: "cyph", find: true, text: "Fix." });
    expect(r.c.state).toMatchObject({ mode: "notes", status: "1 thing to look at", card: null });
    expect(r.labels()).toEqual(["Show me", "Clear it"]);
    await r.press("Clear it");
    expect(r.notes()).toEqual([]);
    expect(r.c.state.mode).toBe("idle");
  });
  it("puts nothing on the board when nothing is wrong", async () => {
    const r = rig([look()]);
    r.pick("a"); await r.c.look("check");
    expect(r.steps).toEqual([]);
    expect(r.labels()).toEqual(["Open chat", "Got it"]);
  });
  it("leaves alone a mistake he rubbed out while Cyph was reading, and says so", async () => {
    const r = rig([look({ reply: "One thing is off.", finds: [find(["a"])] })]);
    r.pick("a"); r.set([ink("b", 3000)]);
    await r.c.look("check");
    expect(r.steps).toEqual([]);
    expect(r.c.state.card?.text).toContain("changed");
  });
  it.each([
    ["rubbed out one stroke of it", (i: BoardItem[]) => i.filter((x) => x.id !== "a2")],
    ["changed its words", (i: BoardItem[]) => i.map((x) => (x.id === "a" ? { ...x, data: { ...x.data, text: "new" } } : x))],
    ["wrote on it", (i: BoardItem[]) => [...i, ink("new", 10)]],
  ])("leaves it alone when he %s while Cyph was reading", async (_, edit) => {
    const r = rig([look({ state: "run" }), look({ reply: "One thing is off.", finds: [find(["a", "a2"])] })], { wait: async () => r.set(edit(r.items())) });
    r.set([ink("a", 0), ink("a2", 20), ink("b", 3000)]);
    await r.c.look("check");
    expect(r.steps).toEqual([]);
    expect(r.c.state.card?.text).toContain("changed");
  });
  it("still notes it when he only moved it, or wrote somewhere else", async () => {
    const r = rig([look({ state: "run" }), look({ finds: [find(["a"])] })], { wait: async () => r.set([{ ...ink("a", 0), x: 400, data: { ...ink("a", 0).data } }, ink("b", 3000), ink("new", 2000)]) });
    await r.c.look("check");
    expect(r.notes()).toHaveLength(1);
  });
});

it("an explanation goes on the board only when he asks", async () => {
  const r = rig([look({ ask: "explain", reply: "It is a sine curve.", note: "sin 270° = −1" })]);
  r.pick("a"); await r.c.look("explain");
  expect(r.steps).toEqual([]);
  r.pick();
  expect(r.labels()).toEqual(["Put it on the board", "Open chat", "Got it"]);
  await r.press("Put it on the board");
  expect(r.items().find((i) => i.kind === "sticky")?.data.text).toBe("sin 270° = −1");
  expect(r.labels()).toEqual(["Open chat", "Got it"]);
});

it("his own question is sent with what he circled; an empty one is not", async () => {
  const r = rig([look({ ask: "own" })]);
  r.pick("a"); r.c.tap(); r.press("Ask…");
  expect(r.c.state.mode).toBe("ask");
  await r.c.look("own", "  ");
  expect(r.asked).toEqual([]);
  await r.c.look("own", "Why?");
  expect(r.asked[0]).toEqual([["a"], "own", "Why?"]);
});

describe("the whole board", () => {
  const two = look({ reply: "I read the whole board. Two things to look at.", parts: [part(), part()], finds: [find(["a"], "First."), find(["b"], "Second.")] });
  it("shows all of it, says which part he is on, then walks through what he found", async () => {
    const seen: string[] = [];
    const r = rig([look({ state: "run", parts: [part("now"), part("wait")] }), look({ state: "run", parts: [part("done"), part("now")] }), two]);
    r.c.on(() => seen.push(r.c.state.status));
    r.c.tap(); await r.press("Check my board");
    expect(r.asked[0]).toEqual([[], "check", ""]);
    expect(seen).toContain("Read 1 of 2 parts");
    expect(r.log[0]).toBe("fly all");
    expect(r.notes()).toHaveLength(2);
    expect(r.c.state.status).toBe("2 things to look at");
    expect(r.labels()).toEqual(["Show me", "Clear all"]);
    await r.press("Show me");
    expect(Math.abs(Number(r.log.at(-1)!.slice(4)))).toBeLessThan(50);       // the first one, with its note
    const [a, b] = r.notes();
    r.c.fixed(a.id);                                                     // "Fixed, next" on the first: it goes, and he is at the second
    expect(r.notes()).toEqual([b]);
    expect(Math.abs(Number(r.log.at(-1)!.slice(4)) - 3000)).toBeLessThan(50);
    expect(r.c.state.status).toBe("1 thing to look at");
    r.c.fixed(b.id);
    expect(r.notes()).toEqual([]);
    expect(r.c.state.mode).toBe("idle");
    expect(r.log.filter((l) => l.startsWith("fly"))).toHaveLength(3);
  });
  it("shows each mistake the moment it is sure, and goes on reading", async () => {
    const seen: [string, number][] = [];
    const one = look({ state: "run", parts: [part("done"), part("now")], finds: [find(["a"], "First.")] });
    const r = rig([look({ state: "run", parts: [part("now"), part("now")] }), one, two]);
    r.c.on(() => seen.push([r.c.state.status, r.notes().length]));
    await r.c.look("check");
    expect(seen).toContainEqual(["Read 1 of 2 parts, 1 thing found", 1]);
    expect(r.notes()).toHaveLength(2);                                   // the first one is not put down twice
  });
  it("says when he is checking one bit a second time", async () => {
    const seen: string[] = [];
    const r = rig([look({ state: "run", again: 1 }), look()]);
    r.c.on(() => seen.push(r.c.state.status));
    r.pick("a"); await r.c.look("check");
    expect(seen).toContain("Double-checking 1 thing");
  });
  it("never brings back a note he deleted while Cyph was still reading", async () => {
    const one = look({ state: "run", finds: [find(["a"], "First.")], parts: [part("done"), part("now")] });
    let n = 0;
    const r = rig([one, one, two], { wait: async () => { if (++n === 1) r.c.remove(r.notes()[0].id); } });
    await r.c.look("check");
    expect(r.notes().map((i) => i.data.text)).toEqual(["Second."]);
  });
  it("says so in words when there is something more to say than the notes", async () => {
    const r = rig([{ ...two, unsure: 1, reply: "I'm not sure about one more, so I left it alone." }]);
    await r.c.look("check");
    expect(r.c.state.card?.text).toContain("not sure");
    expect(r.labels()).toEqual(["Show me", "Clear all", "Got it"]);
  });
  it("zooms out at once, so it never starts under a pen that is already writing", () => {
    const r = rig([look()], { flush: () => new Promise(() => {}) });
    void r.c.look("check");
    expect(r.log).toEqual(["fly all"]);
  });
  it("does not move his view back when it ends: he may have gone on writing", async () => {
    const r = rig([look({ parts: [part(), part()] })]);
    await r.c.look("check");
    expect(r.log).toEqual(["fly all"]);
  });
});

describe("while he is reading", () => {
  it("writing does not stop him, and Stop does", async () => {
    let go!: () => void;
    const r = rig([look({ state: "run" })], { wait: () => new Promise<void>((ok) => { go = ok; }) });
    const p = r.c.look("check");
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    r.c.penDown();
    expect(r.c.state.mode).toBe("look");
    expect(r.labels()).toEqual(["Stop"]);
    await r.press("Stop");
    expect(r.c.state.mode).toBe("idle");
    expect(r.log).toContain("stop k1");
    go(); await p;
    expect(r.c.state.card).toBeNull();
  });
  it("an answer is never lost to the next pen stroke: it waits behind his face", async () => {
    const r = rig([look({ reply: "Worth reading." })]);
    await r.c.look("next");
    r.c.penDown();
    expect(r.c.state.card).toBeNull();
    expect(r.c.state.waiting).toBe(true);
    r.c.tap();
    expect(r.c.state.card?.text).toBe("Worth reading.");
    await r.press("Got it");
    expect(r.c.state.waiting).toBe(false);
    r.c.tap();
    expect(r.labels()[0]).toBe("Check my board");
  });
  it("leaving the board stops him and a late answer touches nothing", async () => {
    let go!: (l: Look) => void;
    const r = rig([look({ state: "run" })], { poll: () => new Promise<Look>((ok) => { go = ok; }) });
    const p = r.c.look("check");
    for (let i = 0; i < 6; i++) await Promise.resolve();
    r.c.leave();
    go(look({ finds: [find(["a"])] })); await p;
    expect(r.steps).toEqual([]);
    expect(r.log).toContain("stop k1");
  });
});

describe("when it goes wrong", () => {
  it("says so offline, before asking", async () => {
    const r = rig([look()], { flush: async () => false });
    await r.c.look("check");
    expect(r.asked).toEqual([]);
    expect(r.c.state.card?.text).toContain("internet");
  });
  it("shows the server's own words", async () => {
    const r = rig([look({ state: "error", error: "Today's free AI requests are used up." })]);
    await r.c.look("check");
    expect(r.c.state.card?.text).toBe("Today's free AI requests are used up.");
  });
  it("waits out a long time offline: the server still has the answer", async () => {
    const off = Object.assign(new Error("net"), { status: 0 }), seen: string[] = [];
    const r = rig([look({ state: "run" }), ...Array(60).fill(off), look({ reply: "Back." })]);
    r.c.on(() => seen.push(r.c.state.status));
    await r.c.look("check");
    expect(seen).toContain("Waiting for the internet");
    expect(r.c.state.card?.text).toBe("Back.");
  });
  it("rides out a dropped connection, but not forever", async () => {
    const r = rig([look({ state: "run" }), new Error("net"), new Error("net"), look({ reply: "Back." })]);
    await r.c.look("check");
    expect(r.c.state.card?.text).toBe("Back.");
    const s = rig([look({ state: "run" }), new Error("The server is off.")]);
    await s.c.look("check");
    expect(s.c.state.card?.text).toBe("The server is off.");
  });
});

describe("his notes, once they are on the board", () => {
  const noted = async () => { const r = rig([look({ finds: [find(["a"])] })]); r.pick("a"); await r.c.look("check"); return r; };
  it("the X takes one off and leaves him where he is", async () => {
    const r = await noted();
    const flew = r.log.length;
    r.c.remove(r.notes()[0].id);
    expect(r.notes()).toEqual([]);
    expect(r.c.state.mode).toBe("idle");
    expect(r.log.length).toBe(flew);
  });
  it("writing tucks the strip away, and his face brings it back", async () => {
    const r = await noted();
    r.c.penDown();
    expect(r.c.state).toMatchObject({ mode: "idle", waiting: true });
    r.c.tap();
    expect(r.c.state).toMatchObject({ mode: "notes", status: "1 thing to look at" });
  });
  it("a note clears itself a little after he has rewritten that part", async () => {
    const r = await noted();
    r.draw([], ["a"]);
    expect(r.notes()).toHaveLength(1);                                   // rubbed out, not rewritten yet: he may still need it
    r.draw([ink("a2", 4)]);
    expect(r.clocks.filter((k) => !k.off).at(-1)!.ms).toBeLessThanOrEqual(10_000);
    r.ring();
    expect(r.notes()).toEqual([]);
    expect(r.c.state).toMatchObject({ mode: "idle", waiting: false });
  });
  it("also when he only adds to what he wrote, and not when he writes somewhere else or moves it", async () => {
    const r = await noted();
    r.draw([ink("far", 900)]);
    r.draw([{ ...r.items().find((i) => i.id === "a")!, x: 5 }]);
    expect(r.clocks).toEqual([]);
    r.draw([ink("minus", 2)]);
    r.ring();
    expect(r.notes()).toEqual([]);
  });
  it("one about a worksheet or a photo stays when he writes his answer on it", async () => {
    const r = rig([look({ finds: [find(["pdf"])] })]);
    r.set([...r.items(), { id: "pdf", kind: "pdf_page", x: 0, y: 0, w: 800, h: 1100, data: {} } as BoardItem]);
    await r.c.look("check");
    expect(r.notes()).toHaveLength(1);
    r.draw([ink("answer", 300)]);
    expect(r.clocks).toEqual([]);
    r.ring();
    expect(r.notes()).toHaveLength(1);
  });
  it("waits while he is still writing there, and stays if he undoes it", async () => {
    const r = await noted();
    const was = r.items().find((i) => i.id === "a")!;
    r.draw([], ["a"]); r.draw([ink("a2", 4)]); r.draw([ink("a3", 8)]);
    expect(r.clocks.filter((k) => !k.off)).toHaveLength(1);
    r.draw([was], ["a2", "a3"]);
    r.ring();
    expect(r.notes()).toHaveLength(1);
  });
  it("one left from last time goes when its writing is gone", async () => {
    const r = await noted();
    r.set(r.items().filter((i) => i.id !== "a"));
    r.c.sweep();
    expect(r.notes()).toEqual([]);
  });
  it("offers the ones still on the board when he comes back to it", async () => {
    const r = await noted();
    r.c.leave(); r.c.tap();
    expect(r.labels()).toEqual(["Check my board", "What's next?", "1 note left", "Open chat"]);
    await r.press("1 note left");
    expect(r.c.state.mode).toBe("notes");
  });
});
