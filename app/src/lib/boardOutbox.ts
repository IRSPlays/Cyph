/** What changed on a board and is not on the server yet. Changes wait a moment so a drag, an eraser sweep or a lasso goes as
 *  one request; they stay in localStorage until the server has them, so closing the app or losing the network loses nothing. */
import type { BoardItem } from "./types";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Send = (puts: BoardItem[], dels: string[]) => Promise<unknown>;
const PUTS = "cyph_board_q:", DELS = "cyph_board_del:";
const SOON = 250, AGAIN = 8000, MOST = 500;

export class BoardOutbox {
  private puts = new Map<string, BoardItem>();
  private dels = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private going: Promise<boolean> | null = null;

  constructor(private bid: string, private send: Send, private store: Store, private refused: (e: unknown) => void = () => {}) {
    try {
      for (const it of JSON.parse(store.getItem(PUTS + bid) ?? "[]") as BoardItem[]) this.puts.set(it.id, it);
      for (const id of JSON.parse(store.getItem(DELS + bid) ?? "[]") as string[]) this.dels.add(id);
    } catch { /* a broken queue is an empty one */ }
  }

  waiting(): number { return this.puts.size + this.dels.size; }

  change(puts: BoardItem[], dels: string[]): void {
    for (const it of puts) { this.puts.set(it.id, it); this.dels.delete(it.id); }
    for (const id of dels) { this.puts.delete(id); this.dels.add(id); }
    this.keep();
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
        await this.send(puts, dels);
        this.sent(puts, dels);
      } catch (e) {
        const st = (e as { status?: number } | null)?.status ?? 0;
        if (st < 400 || st >= 500 || st === 401 || st === 403 || st === 408 || st === 429) { this.later(AGAIN); return false; }
        if (st === 404 || puts.length + dels.length === 1) { this.sent(puts, dels); this.refused(e); continue; }
        await this.oneByOne(puts, dels);
      }
    }
    return true;
  }

  /** The server turned a batch down whole: find the thing it will not take, and keep the rest. */
  private async oneByOne(puts: BoardItem[], dels: string[]) {
    let bad: unknown = null;
    for (const [p, d] of [...puts.map((x) => [[x], []] as [BoardItem[], string[]]), ...(dels.length ? [[[], dels] as [BoardItem[], string[]]] : [])]) {
      try { await this.send(p, d); } catch (e) { if (!((e as { status?: number } | null)?.status)) return; bad = e; }
      this.sent(p, d);
    }
    if (bad) this.refused(bad);
  }

  /** Forget what arrived, unless it changed again while it was on its way. */
  private sent(puts: BoardItem[], dels: string[]) {
    for (const it of puts) if (this.puts.get(it.id) === it) this.puts.delete(it.id);
    for (const id of dels) this.dels.delete(id);
    this.keep();
  }

  private later(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.flush(), ms); }

  private keep() {
    try {
      if (this.puts.size) this.store.setItem(PUTS + this.bid, JSON.stringify([...this.puts.values()])); else this.store.removeItem(PUTS + this.bid);
      if (this.dels.size) this.store.setItem(DELS + this.bid, JSON.stringify([...this.dels])); else this.store.removeItem(DELS + this.bid);
    } catch { /* storage full: it is still in memory and still being sent */ }
  }
}
