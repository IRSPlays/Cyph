/* A written answer on the question board: what part of the board is his working, how big a picture of it to send for
   marking, and any lines he typed in boxes. Pure, so the picture the marker sees is tested. */
import type { BoardItem } from "./types";

export interface Box { x: number; y: number; w: number; h: number }

const hasText = (it: BoardItem) => typeof it.data?.text === "string" && (it.data.text as string).trim() !== "";

/** The smallest box around everything he wrote or typed, plus a margin; null when there is nothing. */
export function workBounds(items: BoardItem[], pad = 40): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const it of items) {
    if (it.kind === "stroke") {
      for (const p of (it.data?.pts as number[][] | undefined) ?? []) take(it.x + p[0], it.y + p[1]);
    } else if ((it.kind === "text" || it.kind === "sticky" || it.kind === "shape") && (it.kind === "shape" || hasText(it))) {
      take(it.x, it.y); take(it.x + it.w, it.y + it.h);
    }
  }
  if (x0 === Infinity) return null;                                      // the margin also covers the pen's thickness
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

/** How much to scale the box so its long side fits `max` pixels; small writing is enlarged, at most twice. */
export function workScale(b: Box, max = 2000): number {
  return Math.min(2, max / Math.max(b.w, b.h, 1));
}

/** Lines he typed in boxes and stickies, top to bottom, so the marker gets them as text too. */
export function workText(items: BoardItem[]): string {
  return items.filter((it) => (it.kind === "text" || it.kind === "sticky") && hasText(it))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((it) => String(it.data.text).trim()).join("\n");
}

/** Write it out or type it: asked the first time, then the way he went last time. */
export function firstPick(lastWrote: boolean | undefined): "ask" | "board" | "type" {
  return lastWrote === undefined ? "ask" : lastWrote ? "board" : "type";
}

export interface Img { mime: string; data: string }
/** The pictures sent with a written answer: the board first (the server reads at most four), then his photos. */
export function answerImages(pics: Img[], board: string | null): { images: Img[]; work?: number } {
  if (!board) return { images: pics.slice(0, 4) };
  return { images: [{ mime: "image/jpeg", data: board }, ...pics].slice(0, 4), work: 0 };
}
