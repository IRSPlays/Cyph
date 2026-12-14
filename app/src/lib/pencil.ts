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

/* ---------- keeping the Pencil's stroke when a palm lands (Safari) ----------
   iPadOS hands a stroke to its own gestures (Scribble, scrolling, text selection) unless the touch events are cancelled,
   then fires pointercancel and the stroke is cut. React's touch listeners are passive, so preventDefault there does
   nothing: the guard is a native { passive: false } listener (useStylusGuard) built on these rules. */

/** Cancel these touches so Safari does nothing with them: whenever the Pencil is on the glass, palm included. */
export function blockTouches(touches: ArrayLike<{ touchType?: string }>): boolean {
  return Array.from(touches).some((t) => t.touchType === "stylus");
}

/** A second touch landing (a pinch, or a palm's second contact) drops the stroke in progress only if a finger drew it. */
export function touchEndsStroke(activeType: string | null): boolean {
  return activeType === "touch";
}

/** Two contacts only start zooming once their spread changes by more than `slop` px: a resting palm never zooms. */
export function pinchBegan(start: FingerPair, cur: FingerPair, slop = 24, pan = 30): boolean {
  const d = (p: FingerPair) => Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
  const mid = (p: FingerPair) => [(p.x1 + p.x2) / 2, (p.y1 + p.y2) / 2];
  const [ax, ay] = mid(start), [bx, by] = mid(cur);
  return Math.abs(d(cur) - d(start)) > slop || Math.hypot(bx - ax, by - ay) > pan;   // spread to zoom, or move together to pan
}

/** The Pencil pointers on the glass. A lift Safari never reported (the app sent to the background mid-stroke) is
 *  forgotten as soon as a touch arrives with no Pencil among the touches, so a lost lift never blocks scrolling for good. */
export class PenSet {
  private ids = new Set<number>();
  down(id: number, type: string) { if (type === "pen") this.ids.add(id); }
  up(id: number) { this.ids.delete(id); }
  touches(list: ArrayLike<{ touchType?: string }>) { if (!blockTouches(list)) this.ids.clear(); }
  clear() { this.ids.clear(); }
  on() { return this.ids.size > 0; }
}

/** Pencil diagnostics (Settings → Pencil diagnostics): the last 40 cancels and dropped strokes, to see what Safari did. */
export interface PenEvent { t: number; kind: string; type: string; note?: string }
const penLogBuf: PenEvent[] = [];
const penSubs = new Set<() => void>();
export function logPen(e: Omit<PenEvent, "t">): void {
  penLogBuf.push({ t: Date.now(), ...e });
  if (penLogBuf.length > 40) penLogBuf.splice(0, penLogBuf.length - 40);
  penSubs.forEach((s) => s());
}
export const penEvents = (): PenEvent[] => penLogBuf.slice();
export const onPenLog = (l: () => void) => (penSubs.add(l), () => void penSubs.delete(l));

/** Once a Pencil has touched this iPad, palm rejection is on from the first touch of every page (kept across visits). */
const SAW_KEY = "cyph_saw_pencil";
export function sawPencil(): boolean {
  try { return localStorage.getItem(SAW_KEY) === "1"; } catch { return false; }
}
export function markPencil(): void {
  try { if (!sawPencil()) localStorage.setItem(SAW_KEY, "1"); } catch { /* private mode: this visit only */ }
}
