/** Undo and redo for a board. Every change is the item before and after (null = not there); one gesture (a drag, an
 *  eraser sweep, typing in a note) carries one key, and changes under the same key as the last step join that step. */
import type { BoardItem } from "./types";

export interface Change { before: BoardItem | null; after: BoardItem | null }
interface Step { changes: Change[]; key?: string }
export interface History { past: Step[]; future: Step[] }
export type Op = { put: BoardItem } | { del: string };

export const EMPTY: History = { past: [], future: [] };
const LIMIT = 100;
const idOf = (c: Change) => (c.before ?? c.after)!.id;

export function record(h: History, changes: Change[], key?: string): History {
  const last = h.past[h.past.length - 1];
  if (key && last?.key === key) {
    const merged = [...last.changes];
    for (const c of changes) {
      const i = merged.findIndex((m) => idOf(m) === idOf(c));
      if (i >= 0) merged[i] = { before: merged[i].before, after: c.after };
      else merged.push(c);
    }
    return { past: [...h.past.slice(0, -1), { changes: merged, key }], future: [] };
  }
  return { past: [...h.past, { changes, key }].slice(-LIMIT), future: [] };
}

const toward = (c: Change, side: "before" | "after"): Op => {
  const it = c[side];
  return it ? { put: it } : { del: idOf(c) };
};

export function undo(h: History): { history: History; apply: Op[] } {
  const step = h.past[h.past.length - 1];
  if (!step) return { history: h, apply: [] };
  return { history: { past: h.past.slice(0, -1), future: [...h.future, step] }, apply: [...step.changes].reverse().map((c) => toward(c, "before")) };
}

export function redo(h: History): { history: History; apply: Op[] } {
  const step = h.future[h.future.length - 1];
  if (!step) return { history: h, apply: [] };
  return { history: { past: [...h.past, step], future: h.future.slice(0, -1) }, apply: step.changes.map((c) => toward(c, "after")) };
}
