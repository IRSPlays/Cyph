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

/** The notebook's zoom range: a little out to see the whole page, up to 3x to write small. */
export const ZOOM = { min: 0.75, max: 3 };

/** A Pencil's eraser end (the barrel flipped, or the Pencil Pro squeeze mapped to erase): buttons 32, only on a pen. */
export function isEraserEnd(e: { pointerType: string; buttons: number }): boolean {
  return e.pointerType === "pen" && e.buttons === 32;
}

/** The notebook zoom after a two-finger pinch moved from `prev` to `curr`. */
export function pinchZoom(prev: FingerPair, curr: FingerPair, zoom: number): number {
  const pd = Math.hypot(prev.x2 - prev.x1, prev.y2 - prev.y1) || 1;
  const cd = Math.hypot(curr.x2 - curr.x1, curr.y2 - curr.y1) || 1;
  return Math.max(ZOOM.min, Math.min(ZOOM.max, zoom * (cd / pd)));
}

/** Where to scroll the notebook so the page point under the fingers' old midpoint `m0` (at `prev.zoom`) sits under their
 *  new midpoint `m1` at `zoom`. `pad` is the scroller's padding before the page; points are relative to the scroller. */
export function zoomScroll(prev: { zoom: number; left: number; top: number }, zoom: number, pad: { x: number; y: number },
  m0: { x: number; y: number }, m1: { x: number; y: number }): { left: number; top: number } {
  const px = (m0.x + prev.left - pad.x) / prev.zoom;
  const py = (m0.y + prev.top - pad.y) / prev.zoom;
  return { left: Math.max(0, pad.x + px * zoom - m1.x), top: Math.max(0, pad.y + py * zoom - m1.y) };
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
