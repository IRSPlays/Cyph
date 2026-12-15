/** Cyph on the board, from his small face: what he offers, the look he is taking, the answer, and the notes he puts down.
 *  No DOM here: the view draws `state`, and everything he touches comes in through Deps. A look runs on the server and takes
 *  a minute or more, so nothing here blocks writing, and an answer that gets written over waits behind his face. */
import type { Change } from "./boardHistory";
import { boundsOf, type Box } from "./boardInk";
import { noteFor } from "./boardNotes";
import type { BoardItem, Look, LookAsk, LookPart } from "./types";

export interface Act { label: string; run: () => void | Promise<void>; go?: boolean }
export interface Card { text: string; acts: Act[]; note?: string }
export interface CyphState {
  mode: "idle" | "choose" | "ask" | "look" | "answer";
  status: string;                  // what he is doing, while he looks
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
const EVERY_MS = 1500, TRIES = 12, OFFLINE_TRIES = 1200;          // the server keeps an answer for half an hour

export class BoardCyph {
  state = CALM;
  private subs = new Set<() => void>();
  private tucked: Card | null = null;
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
    if (m === "answer") return this.penDown();
    const circled = this.d.picked().size > 0;
    if (this.tucked && !circled) return this.show(this.tucked);
    const chat: Act = { label: "Open chat", run: () => this.chat() };
    this.set({ mode: "choose", card: null, acts: circled
      ? [{ label: "Check this", run: () => this.look("check"), go: true }, { label: "Explain this", run: () => this.look("explain") }, { label: "Ask…", run: () => this.set({ mode: "ask", acts: [] }) }, chat]
      : [{ label: "Check my board", run: () => this.look("check"), go: true }, { label: "What's next?", run: () => this.look("next") }, chat] });
  };
  /** He went back to writing: choices close, an answer is kept for later, a look goes on. */
  penDown = () => {
    if (this.state.mode === "answer") { this.tucked = this.state.card; this.set({ mode: "idle", card: null, waiting: true }); }
    else if (this.state.mode === "choose" || this.state.mode === "ask") this.rest();
  };
  private rest() { this.set({ ...CALM, waiting: !!this.tucked }); }
  private done = () => { this.tucked = null; this.d.unpick(); this.set(CALM); };
  private show(card: Card, mood = this.state.mood) { this.tucked = null; this.set({ ...CALM, mode: "answer", card, mood }); }
  private chat(ids = [...this.d.picked()], said = "") { this.tucked = null; this.set(CALM); this.d.chat(ids, said); }

  /** The board is closing, or another one is opening. */
  leave = () => { this.halt(); this.tucked = null; this.set(CALM); };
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
    this.before = new Map(this.d.items().map((i) => [i.id, i]));
    if (whole && ask === "check") this.d.fly(null);        // now, so a pen going down can stop it
    this.set({ ...CALM, mode: "look", mood: "think", status: whole ? "Looking at your board" : "Looking at what you circled", acts: [{ label: "Stop", run: () => { this.halt(); this.rest(); } }] });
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
    const read = l.parts.filter((p) => p.state === "done" || p.state === "lost").length;
    this.set({ parts: l.parts, ...(l.parts.length > 1 && l.ask === "check" ? { status: `Read ${read} of ${l.parts.length} parts` } : {}) });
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
    // his mistakes: one note each, all of them one undo step
    const put: { change: Change; note: string; of: string[] }[] = [];
    let now = this.d.items();
    for (const f of l.finds) {
      const change = this.changed(f) ? null : noteFor(now, f.of, f.note, this.d.newId());
      if (!change) continue;
      put.push({ change, note: f.note, of: f.of });
      now = [...now.filter((i) => i.id !== change.after!.id), change.after!];
    }
    if (put.length) this.d.step(put.map((p) => p.change));
    const gone = l.finds.length - put.length;
    const text = gone ? `${l.reply} ${put.length ? `You changed ${gone === 1 ? "one" : gone} of them while I was reading.` : "But you've changed that bit since, so I left it."}` : l.reply;
    if (!put.length) return this.show({ text, acts: [more, this.gotIt()] }, gone ? "confused" : "happy");
    const remove: Act = { label: put.length > 1 ? "Remove notes" : "Remove note", run: () => {
      const there = new Map(this.d.items().map((i) => [i.id, i]));
      const back = put.flatMap(({ change: c }) => { const cur = there.get(c.after!.id); return cur ? [{ before: cur, after: c.before }] : []; });
      if (back.length) this.d.step(back);
      this.done();
    } };
    if (ids.length) return this.show({ text, acts: [remove, more, this.gotIt()] }, "happy");
    this.show({ text, acts: [{ label: "Not now", run: this.done }, { label: "Show me", run: () => this.tour(put.map((p) => ({ note: p.note, ids: [...p.of, p.change.after!.id] })), 0), go: true }] }, "happy");
  }
  /** He worked on this bit while it was being read, so what was found may be fixed already. Moving it is not a change. */
  private changed(f: Look["finds"][number]): boolean {
    const now = new Map(this.d.items().map((i) => [i.id, i])), of = new Set(f.of);
    if (f.of.some((id) => { const a = this.before.get(id), b = now.get(id); return !b || (a && a.data !== b.data && JSON.stringify(a.data) !== JSON.stringify(b.data)); })) return true;
    return [...now.values()].some((i) => {
      const x = i.x + i.w / 2, y = i.y + i.h / 2;
      return !this.before.has(i.id) && !of.has(i.id) && i.data?.from !== "cyph" && x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h;
    });
  }
  /** Takes him to each mistake in turn. */
  private tour(stops: { note: string; ids: string[] }[], n: number) {
    const want = new Set(stops[n].ids), box = boundsOf(this.d.items().filter((i) => want.has(i.id)));
    if (box) this.d.fly(box);
    const last = n === stops.length - 1;
    this.show({ text: stops[n].note, note: `${n + 1} of ${stops.length}`, acts: [
      n ? { label: "Back", run: () => this.tour(stops, n - 1) } : { label: "Not now", run: this.done },
      last ? { label: "Done", run: this.done, go: true } : { label: "Next", run: () => this.tour(stops, n + 1), go: true }] }, "happy");
  }
}
