/** Apple Pencil "no-lift" helpers: Pencil-only mode, 150ms post-pen palm guard, 2-finger pinch/pan, offline board queue. */
import type { BoardItem } from "./types";

export const PALM_GUARD_MS = 150;
const PENCIL_KEY = "cyph_pencil_only";
const BOARD_Q_PREFIX = "cyph_board_q:";

export function getPencilOnly(): boolean {
  try {
    return localStorage.getItem(PENCIL_KEY) === "1";
  } catch {
    return false;
  }
}

export function setPencilOnly(on: boolean): void {
  try {
    localStorage.setItem(PENCIL_KEY, on ? "1" : "0");
  } catch {
    /* ignore storage errors */
  }
}

/** True when a touch event should be ignored for drawing (either Pencil-only is on, or within 150ms of lifting the pen). */
export function shouldIgnoreTouch(lastPenUpMs: number, nowMs: number, pointerType: string, pencilOnly: boolean): boolean {
  if (pointerType !== "touch") return false;
  if (pencilOnly) return true;
  return lastPenUpMs > 0 && nowMs - lastPenUpMs < PALM_GUARD_MS;
}

export interface Cam { x: number; y: number; scale: number }
export interface FingerPair { x1: number; y1: number; x2: number; y2: number }

export function pinchTransform(prev: FingerPair, curr: FingerPair, cam: Cam): Cam {
  const pmx = (prev.x1 + prev.x2) / 2;
  const pmy = (prev.y1 + prev.y2) / 2;
  const cmx = (curr.x1 + curr.x2) / 2;
  const cmy = (curr.y1 + curr.y2) / 2;
  const pd = Math.hypot(prev.x2 - prev.x1, prev.y2 - prev.y1) || 1;
  const cd = Math.hypot(curr.x2 - curr.x1, curr.y2 - curr.y1) || 1;
  const nextScale = Math.max(0.25, Math.min(4, cam.scale * (cd / pd)));
  const wx = (pmx - cam.x) / cam.scale;
  const wy = (pmy - cam.y) / cam.scale;
  return {
    scale: nextScale,
    x: cmx - wx * nextScale,
    y: cmy - wy * nextScale,
  };
}

export function queueBoardItem(boardId: string, item: BoardItem): void {
  try {
    const raw = localStorage.getItem(BOARD_Q_PREFIX + boardId);
    const list: BoardItem[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) list[idx] = item;
    else list.push(item);
    localStorage.setItem(BOARD_Q_PREFIX + boardId, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function pendingBoardItems(boardId: string): BoardItem[] {
  try {
    const raw = localStorage.getItem(BOARD_Q_PREFIX + boardId);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function dequeueBoardItem(boardId: string, itemId: string): void {
  try {
    const list = pendingBoardItems(boardId).filter((x) => x.id !== itemId);
    if (list.length) localStorage.setItem(BOARD_Q_PREFIX + boardId, JSON.stringify(list));
    else localStorage.removeItem(BOARD_Q_PREFIX + boardId);
  } catch {
    /* ignore */
  }
}

export async function flushBoardQueue(boardId: string, send: (it: BoardItem) => Promise<unknown>): Promise<number> {
  const list = pendingBoardItems(boardId);
  let sent = 0;
  for (const it of list) {
    try {
      await send(it);
      dequeueBoardItem(boardId, it.id);
      sent++;
    } catch {
      break;
    }
  }
  return sent;
}
