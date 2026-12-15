/** What changed on a board and is not on the server yet. Changes wait a moment so a drag, an eraser sweep or a lasso goes as
 *  one request; each stays in localStorage under its own key until the server has it, so closing the app or losing the network
 *  loses nothing and a long queue costs no more to add to. */
import type { BoardItem } from "./types";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type Send = (puts: BoardItem[], dels: string[]) => Promise<unknown>;
const KEY = "cyph_board_i:", OLD = "cyph_board_q:";          // OLD: one list per board, from before
const SOON = 250, AGAIN = 8000, MOST = 500, PATIENCE = 60000;

const keys = (s: Store) => Array.from({ length: s.length }, (_, i) => s.key(i) ?? "");
/** Boards with something this iPad never managed to send. */
export function waitingBoards(s: Store): string[] {
  return [...new Set(keys(s).flatMap((k) => (k.startsWith(KEY) ? [k.slice(KEY.length).split(":")[0]] : k.startsWith(OLD) ? [k.slice(OLD.length)] : [])))];
}
const statusOf = (e: unknown) => (e as { status?: number } | null)?.status ?? 0;
/** The server said no to the thing itself, rather than being away, busy or not knowing this device. */
const isNo = (e: unknown) => { const st = statusOf(e); return st >= 400 && st < 500 && ![401, 403, 408, 429].includes(st); };

export class BoardOutbox {
  private puts = new Map<string, BoardItem>();
  private dels = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private warned = false;
  private going: Promise<boolean> | null = null;

  constructor(private bid: string, private send: Send, private store: Store, private refused: (e: unknown) => void = () => {}, private full: () => void = () => {}) {
    try {
      for (const it of JSON.parse(store.getItem(OLD + bid) ?? "[]") as BoardItem[]) this.puts.set(it.id, it);
      const mine = KEY + bid + ":";
      for (const k of keys(store)) if (k.startsWith(mine)) {
        const it = JSON.parse(store.getItem(k) ?? "null") as BoardItem | null, id = k.slice(mine.length);
        if (it) { this.puts.set(id, it); this.dels.delete(id); } else { this.dels.add(id); this.puts.delete(id); }
      }
    } catch { /* a broken queue is an empty one */ }
  }

  waiting(): number { return this.puts.size + this.dels.size; }

  change(puts: BoardItem[], dels: string[]): void {
    for (const it of puts) { this.puts.set(it.id, it); this.dels.delete(it.id); }
    for (const id of dels) { this.puts.delete(id); this.dels.add(id); }
    this.keep([...puts.map((i) => i.id), ...dels]);
    this.later(SOON);
  }

  /** The server's copy with what is still waiting laid over it. */
  over(items: BoardItem[]): BoardItem[] {
    const m = new Map(items.filter((i) => !this.dels.has(i.id)).map((i) => [i.id, i]));
    for (const it of this.puts.values()) m.set(it.id, it);
    return [...m.values()];
  }

  /** Sends everything now. True once nothing is waiting. */
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    return (this.going ??= this.run().finally(() => { this.going = null; }));
  }

  private async run(): Promise<boolean> {
    while (this.waiting()) {
      const puts = [...this.puts.values()].slice(0, MOST), dels = [...this.dels].slice(0, MOST);
      try {
        await this.post(puts, dels);
        this.sent(puts, dels);
      } catch (e) {
        if (!isNo(e)) { this.later(AGAIN); return false; }
        if (statusOf(e) === 404 || puts.length + dels.length === 1) { this.sent(puts, dels); this.refused(e); continue; }
        await this.oneByOne(puts, dels);
      }
    }
    return true;
  }

  /** The server turned a batch down whole: find the thing it will not take, and keep the rest. */
  private async oneByOne(puts: BoardItem[], dels: string[]) {
    let bad: unknown = null;
    for (const [p, d] of [...puts.map((x) => [[x], []] as [BoardItem[], string[]]), ...(dels.length ? [[[], dels] as [BoardItem[], string[]]] : [])]) {
      try { await this.post(p, d); } catch (e) { if (!isNo(e)) break; bad = e; }
      this.sent(p, d);
    }
    if (bad) this.refused(bad);
  }

  /** Forget what arrived, unless it changed again while it was on its way. */
  private sent(puts: BoardItem[], dels: string[]) {
    for (const it of puts) if (this.puts.get(it.id) === it) this.puts.delete(it.id);
    for (const id of dels) this.dels.delete(id);
    this.keep([...puts.map((i) => i.id), ...dels]);
  }

  private later(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.flush(), ms); }

  /** Sends, but never waits for ever: a request that hangs counts as the server being away. */
  private post(puts: BoardItem[], dels: string[]): Promise<unknown> {
    let t: ReturnType<typeof setTimeout>;
    return Promise.race([this.send(puts, dels), new Promise((_, no) => { t = setTimeout(() => no(new Error("no answer")), PATIENCE); })]).finally(() => clearTimeout(t));
  }

  /** Writes these ids as they now stand: waiting to be saved, waiting to be deleted ("null"), or nothing to do. */
  private keep(ids: string[]) {
    let failed = false;
    for (const id of new Set(ids)) {
      const k = KEY + this.bid + ":" + id, it = this.puts.get(id);
      try {
        if (it) this.store.setItem(k, JSON.stringify(it)); else if (this.dels.has(id)) this.store.setItem(k, "null"); else this.store.removeItem(k);
      } catch { failed = true; this.store.removeItem(k); }       // better nothing than an old version coming back
    }
    try {
      if (this.store.getItem(OLD + this.bid) !== null) {          // the old list moves over once, item by item
        this.store.removeItem(OLD + this.bid);
        this.keep([...this.puts.keys()]);
      }
    } catch { /* it is all in memory too */ }
    if (failed && !this.warned) this.full();
    this.warned = failed || (this.warned && this.waiting() > 0);
  }
}
