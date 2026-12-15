/** Cyph on the board, from his small face: what he offers, the look he is taking, the answer, and the notes he puts down.
 *  No DOM here: the view draws `state`, and everything he touches comes in through Deps. A look runs on the server and takes
 *  a while, so nothing here blocks writing, each mistake gets its note the moment it is sure, and an answer that gets written
 *  over waits behind his face. A mistake's note goes when he says it is fixed, deletes it, or has rewritten that part. */
import type { Change } from "./boardHistory";
import { boundsOf, type Box } from "./boardInk";
import { isFind, noteFor } from "./boardNotes";
import type { BoardItem, Look, LookAsk, LookPart } from "./types";

export interface Act { label: string; run: () => void | Promise<void>; go?: boolean }
export interface Card { text: string; acts: Act[]; note?: string }
export interface CyphState {
  mode: "idle" | "choose" | "ask" | "look" | "notes" | "answer";
  status: string;                  // what he is doing while he looks, or how much there is to look at
  acts: Act[];                     // the buttons his face stretches into
  card: Card | null;
  waiting: boolean;                // an answer is behind his face
  parts: LookPart[];               // what he is reading, to show on the board
  mood: string;
}
export interface Deps {
  items: () => BoardItem[];
  picked: () => Set<string>;
  newId: () => string;
  step: (changes: Change[]) => void;                       // one undo step
  put: (puts: BoardItem[], dels: string[]) => void;        // on the board, but not in his undo: that is for his own ink
  later: (ms: number, run: () => void) => () => void;      // a timer, and how to call it off
  measure?: (text: string, find: boolean) => { w: number; h: number } | undefined;      // how big the screen draws a note
  flush: () => Promise<boolean>;                           // what he drew is on the server (false: no internet)
  start: (ids: string[], ask: LookAsk, question: string) => Promise<Look>;
  poll: (id: string) => Promise<Look>;
  stop: (id: string) => Promise<unknown>;
  fly: (to: Box | null) => void;                           // null: the whole board
  chat: (ids: string[], said: string) => void;
  unpick: () => void;
  wait: (ms: number) => Promise<void>;
  say?: (e: unknown) => string;                            // an error in words
}

const CALM: CyphState = { mode: "idle", status: "", acts: [], card: null, waiting: false, parts: [], mood: "rest" };
const REWRITTEN_MS = 8000, RUBBED_MS = 60_000;                    // a note outlives the last pen stroke on its part by this much
const things = (n: number) => `${n} thing${n === 1 ? "" : "s"}`;
const same = (a: BoardItem, b: BoardItem) => a.data === b.data || JSON.stringify(a.data) === JSON.stringify(b.data);
const inside = (i: BoardItem, b: Box, pad: number) => { const x = i.x + i.w / 2, y = i.y + i.h / 2; return x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad; };
interface Fixing { box: Box; gone: Set<string>; added: Set<string>; off?: () => void }
const EVERY_MS = 1500, TRIES = 12, OFFLINE_TRIES = 1200;          // the server keeps an answer for half an hour

export class BoardCyph {
  state = CALM;
  private subs = new Set<() => void>();
  private tucked: Card | "notes" | null = null;
  private placed = new Set<string>();                      // what this look has already put down, so one he deletes stays deleted
  private missed = new Set<string>();                      // and what he had changed before it could be put down
  private fixing = new Map<string, Fixing>();              // notes whose writing he is changing
  private turn = 0;                                        // a look that is not the latest has nothing to say
  private job: string | null = null;
  private before = new Map<string, BoardItem>();           // the board as it was when he began to read
  constructor(private d: Deps) {}

  on = (f: () => void) => { this.subs.add(f); return () => void this.subs.delete(f); };
  private set(s: Partial<CyphState>) { this.state = { ...this.state, ...s }; this.subs.forEach((f) => f()); }

  // ---- his face
  tap = () => {
    const m = this.state.mode;
    if (m === "look") return;
    if (m === "choose" || m === "ask") return this.rest();
    if (m === "answer" || m === "notes") return this.penDown();
    const circled = this.d.picked().size > 0, left = this.finds().length;
    if (this.tucked === "notes" && !circled && left) return this.notes();
    if (this.tucked && this.tucked !== "notes" && !circled) return this.show(this.tucked);
    const chat: Act = { label: "Open chat", run: () => this.chat() };
    this.set({ mode: "choose", card: null, acts: circled
      ? [{ label: "Check this", run: () => this.look("check"), go: true }, { label: "Explain this", run: () => this.look("explain") }, { label: "Ask…", run: () => this.set({ mode: "ask", acts: [] }) }, chat]
      : [{ label: "Check my board", run: () => this.look("check"), go: true }, { label: "What's next?", run: () => this.look("next") }, ...(left ? [{ label: `${left} note${left === 1 ? "" : "s"} left`, run: () => this.notes() }] : []), chat] });
  };
  /** He went back to writing: choices close, an answer is kept for later, a look goes on. */
  penDown = () => {
    if (this.state.mode === "answer") { this.tucked = this.state.card; this.set({ mode: "idle", card: null, waiting: true }); }
    else if (this.state.mode === "notes") { this.tucked = "notes"; this.set({ ...CALM, waiting: true }); }
    else if (this.state.mode === "choose" || this.state.mode === "ask") this.rest();
  };
  private rest() { this.set({ ...CALM, waiting: !!this.tucked }); }
  private done = () => { this.tucked = null; this.d.unpick(); this.set(CALM); };
  private show(card: Card, mood = this.state.mood) { this.tucked = null; this.set({ ...CALM, mode: "answer", card, mood }); }
  private chat(ids = [...this.d.picked()], said = "") { this.tucked = null; this.set(CALM); this.d.chat(ids, said); }

  /** The board is closing, or another one is opening. */
  leave = () => { this.halt(); this.fixing.forEach((f) => f.off?.()); this.fixing.clear(); this.tucked = null; this.set(CALM); };
  private halt() { this.turn++; if (this.job) void this.d.stop(this.job).catch(() => {}); this.job = null; }

  // ---- looking
  look = async (ask: LookAsk, question = "") => {
    question = question.trim();
    if (ask === "own" && !question) return;
    const ids = ask === "next" ? [] : [...this.d.picked()];
    if (!this.d.items().length) return this.show({ text: "There's nothing on this board yet. Draw something first.", acts: [this.gotIt()] }, "confused");
    this.halt();
    const turn = this.turn, whole = !ids.length;
    this.tucked = null;
    this.placed.clear();
    this.missed.clear();
    this.before = new Map(this.d.items().map((i) => [i.id, i]));
    if (whole && ask === "check") this.d.fly(null);        // now, so a pen going down can stop it
    this.set({ ...CALM, mode: "look", mood: "think", status: whole ? "Looking at your board" : "Looking at what you circled", acts: [{ label: "Stop", run: () => { this.halt(); if (this.placed.size && this.finds().length) this.notes(); else this.rest(); } }] });
    try {
      if (!(await this.d.flush())) { if (turn === this.turn) this.fail("I need the internet to look at your board. What you drew is safe on this iPad."); return; }
      if (turn !== this.turn) return;
      let l = await this.d.start(ids, ask, question);
      if (turn !== this.turn) { void this.d.stop(l.id).catch(() => {}); return; }
      this.job = l.id;
      for (let missed = 0, off = false; l.state === "run";) {
        this.progress(l);
        if (off) this.set({ status: "Waiting for the internet" });
        off = false;
        await this.d.wait(EVERY_MS);
        if (turn !== this.turn) return;
        try { l = await this.d.poll(l.id); missed = 0; }
        catch (e) {
          const s = (e as { status?: number })?.status;
          if (s === 404 || ++missed >= (s === 0 ? OFFLINE_TRIES : TRIES)) throw e;
          if (s === 0 && missed > 1 && turn === this.turn) { off = true; }
        }
        if (turn !== this.turn) return;
      }
      this.job = null;
      if (l.state === "error") this.fail(l.error);
      else if (l.state === "stopped") this.rest();
      else this.answer(l, ids);
    } catch (e) {
      if (turn !== this.turn) return;
      this.job = null;
      this.fail(this.d.say?.(e) ?? (e as Error).message);
    }
  };
  private progress(l: Look) {
    if (l.ask !== "check") return this.set({ parts: l.parts });
    this.place(l);
    const read = l.parts.filter((p) => p.state === "done" || p.state === "lost").length, n = l.finds.length;
    this.set({ parts: l.parts, ...(l.parts.length > 1 ? { status: `Read ${read} of ${l.parts.length} parts${n ? `, ${things(n)} found` : ""}` } : l.again ? { status: `Double-checking ${things(l.again)}` } : {}) });
  }
  private gotIt = (): Act => ({ label: "Got it", run: this.done, go: true });
  private fail(text: string) { this.show({ text, acts: [this.gotIt()] }, "confused"); }

  private answer(l: Look, ids: string[]) {
    const more: Act = { label: "Open chat", run: () => this.chat(ids, l.reply) };
    if (l.ask !== "check") {
      const plain: Card = { text: l.reply, acts: [more, this.gotIt()] };
      const put: Act = { label: "Put it on the board", run: () => {
        const c = noteFor(this.d.items(), ids, l.note, this.d.newId());
        if (c) this.d.step([c]);
        this.show(c ? plain : { ...plain, text: "What you circled isn't there any more, so I have nowhere to put it." });
      } };
      return this.show(l.ask === "explain" && l.note && ids.length ? { ...plain, acts: [put, ...plain.acts] } : plain, "happy");
    }
    const left = this.place(l), gone = l.finds.length - left;
    if (!l.finds.length) return this.show({ text: l.reply, acts: [more, this.gotIt()] }, "happy");
    if (!left) return this.show({ text: `${l.reply} But you've changed that bit since, so I left it.`, acts: [more, this.gotIt()] }, "confused");
    this.d.unpick();                                       // the notes are what matters now, not the circle
    const n = this.finds().length;
    if (!n) return this.rest();                            // he has dealt with them all already
    if (!gone && !l.unsure && !l.parts.some((p) => p.state === "lost")) return this.notes();
    this.show({ text: gone ? `${l.reply} You changed ${gone === 1 ? "one" : gone} of them while I was reading.` : l.reply, acts: [...this.noteActs(n), { label: "Got it", run: () => this.notes() }] }, "happy");
  }

  // ---- the notes on his mistakes
  /** Puts down the ones that are new since last time, and says how many of them all had somewhere to go. */
  private place(l: Look): number {
    let now = this.d.items();
    const puts: BoardItem[] = [];
    for (const f of l.finds) {
      const key = f.of.join();
      if (this.placed.has(key) || this.missed.has(key)) continue;
      const size = this.d.measure?.(f.note, true), c = this.changed(f) ? null : noteFor(now, f.of, f.note, this.d.newId(), { find: true, size });
      if (!c?.after) { this.missed.add(key); continue; }
      this.placed.add(key);
      puts.push(c.after);
      now = [...now.filter((i) => i.id !== c.after!.id), c.after];
    }
    if (puts.length) this.d.put(puts, []);
    return this.placed.size;
  }
  private finds() { return this.d.items().filter(isFind).sort((a, b) => Math.round(a.y / 900) - Math.round(b.y / 900) || a.x - b.x); }
  private noteActs(n: number): Act[] {
    return [{ label: "Show me", run: () => { const f = this.finds()[0]; if (f) this.flyTo(f); this.notes(); }, go: true }, { label: n > 1 ? "Clear all" : "Clear it", run: () => { this.d.put([], this.finds().map((i) => i.id)); this.done(); } }];
  }
  private notes(n = this.finds().length) {
    this.tucked = null;
    if (n) this.set({ ...CALM, mode: "notes", mood: "happy", status: `${things(n)} to look at`, acts: this.noteActs(n) });
    else this.set(CALM);
  }
  private flyTo(note: BoardItem) {
    const want = new Set([note.id, ...(note.data.of as string[])]), box = boundsOf(this.d.items().filter((i) => want.has(i.id)));
    if (box) this.d.fly(box);
  }
  /** "Fixed, next": this one goes, and the view moves to the one after it. */
  fixed = (id: string) => {
    const all = this.finds(), at = all.findIndex((i) => i.id === id), next = all[at + 1] ?? all[0];
    this.d.put([], [id]);
    if (next && next.id !== id) { this.flyTo(next); if (this.state.mode !== "look") this.notes(all.length - 1); }
  };
  remove = (id: string) => this.d.put([], [id]);
  /** Notes from before whose writing has been rubbed out since: there is nothing left to point at. */
  sweep = () => {
    const there = new Set(this.d.items().map((i) => i.id)), old = this.finds().filter((n) => !(n.data.of as string[]).every((o) => there.has(o)));
    if (old.length) this.d.put([], old.map((n) => n.id));
  };
  /** Told of every change before it happens: a note whose writing was redone clears itself once he has left that part alone. */
  touch = (puts: BoardItem[], dels: string[]) => {
    const items = this.d.items(), notes = items.filter(isFind), dead = new Set(dels), at = new Map(puts.map((p) => [p.id, p]));
    if (!notes.length && !puts.some(isFind)) return;
    const there = new Map(items.map((i) => [i.id, i]));
    for (const n of notes) {
      let f = this.fixing.get(n.id);
      if (dead.has(n.id)) { f?.off?.(); this.fixing.delete(n.id); continue; }
      const of = n.data.of as string[], box = f?.box ?? boundsOf(of.flatMap((o) => there.get(o) ?? []));
      if (!box) continue;
      const gone = of.filter((o) => dead.has(o) && there.has(o)), back = of.filter((o) => f?.gone.has(o) && at.has(o)), undone = dels.filter((o) => f?.added.has(o));
      const pad = f?.gone.size || gone.length ? 40 : 10;
      // a worksheet or a photo is one big thing: writing an answer on it is not redoing what the note is about
      const own = of.every((o) => (there.get(o)?.kind ?? "stroke") === "stroke");
      const fresh = puts.filter((p) => (own || of.includes(p.id)) && p.data?.from !== "cyph" && !f?.gone.has(p.id) && (there.has(p.id) ? of.includes(p.id) && !same(p, there.get(p.id)!) : !of.includes(p.id) && inside(p, box, pad)));
      if (!gone.length && !back.length && !undone.length && !fresh.length) continue;
      f ??= { box, gone: new Set(), added: new Set() };
      for (const o of gone) f.gone.add(o);
      for (const o of back) f.gone.delete(o);
      for (const p of fresh) f.added.add(p.id);
      for (const o of undone) f.added.delete(o);
      f.off?.();
      if (!f.gone.size && !f.added.size) { this.fixing.delete(n.id); continue; }
      this.fixing.set(n.id, f);
      f.off = this.d.later(f.added.size ? REWRITTEN_MS : RUBBED_MS, () => { this.fixing.delete(n.id); this.remove(n.id); });
    }
    // how many are left, for the strip or the dot on his face
    const left = notes.filter((n) => !dead.has(n.id)).length + puts.filter((p) => isFind(p) && !there.has(p.id)).length;
    if (this.state.mode === "notes") this.notes(left);
    else if (this.tucked === "notes" && !left) { this.tucked = null; this.set({ waiting: false }); }
  };
  /** He worked on this bit while it was being read, so what was found may be fixed already. Moving it is not a change. */
  private changed(f: Look["finds"][number]): boolean {
    const now = new Map(this.d.items().map((i) => [i.id, i])), of = new Set(f.of);
    if (f.of.some((id) => { const a = this.before.get(id), b = now.get(id); return !b || (a && a.data !== b.data && JSON.stringify(a.data) !== JSON.stringify(b.data)); })) return true;
    return [...now.values()].some((i) => {
      const x = i.x + i.w / 2, y = i.y + i.h / 2;
      return !this.before.has(i.id) && !of.has(i.id) && i.data?.from !== "cyph" && x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h;
    });
  }
}
