import type { InkStroke } from "./types";

const PAGE_W = 1000;
const PAGE_H = 1414;

const clampBox = (x0: number, y0: number, x1: number, y1: number): [number, number, number, number] => [
  Math.max(0, Math.min(PAGE_W, Math.round(x0))),
  Math.max(0, Math.min(PAGE_H, Math.round(y0))),
  Math.max(0, Math.min(PAGE_W, Math.round(x1))),
  Math.max(0, Math.min(PAGE_H, Math.round(y1))),
];

export function selBox(strokes: InkStroke[], sel: Set<number>, pad = 16): [number, number, number, number] | null {
  if (!sel.size) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of sel) {
    const s = strokes[i];
    if (!s) continue;
    for (const [x, y] of s.pts) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (!Number.isFinite(x0)) return null;
  return clampBox(x0 - pad, y0 - pad, x1 + pad, y1 + pad);
}

export function pathBox(path: number[][], pad = 0): [number, number, number, number] | null {
  if (path.length < 3) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of path) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return clampBox(x0 - pad, y0 - pad, x1 + pad, y1 + pad);
}

export function cardBox(strokes: InkStroke[], sel: Set<number>, loop: number[][] | null, hasImage: boolean): [number, number, number, number] | null {
  if (sel.size) return selBox(strokes, sel);
  if (hasImage && loop) return pathBox(loop);
  return null;
}

export function readLine(read: string, conf: number): string {
  return conf < 0.6 ? `Did you write "${read}"?` : `I read "${read}".`;
}
