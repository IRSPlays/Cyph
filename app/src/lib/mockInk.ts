/** Mock-only "handwriting": a small single-stroke font so the mock's notebook pages carry real ink to draw and mark.
 *  Units: x-height 1, baseline at y 0, y grows downward (canvas). Only the letters the mock's pages use are drawn well;
 *  anything else becomes a short scribble. */
import type { InkStroke } from "./types";

type Pt = [number, number];
type Glyph = { w: number; s: Pt[][] };

/** Points round an ellipse from angle a0 to a1 (degrees, canvas angles: 0 right, 90 down). */
const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 14): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as Pt;
  });
const bowl = (cx: number) => arc(cx, -0.5, 0.38, 0.5, -10, -370, 18);

const G: Record<string, Glyph> = {
  a: { w: 1, s: [bowl(0.42), [[0.8, -1], [0.8, -0.05], [0.92, 0]]] },
  b: { w: 1, s: [[[0.12, -1.9], [0.12, 0]], arc(0.5, -0.5, 0.38, 0.5, 180, -180, 18)] },
  c: { w: 0.88, s: [arc(0.45, -0.5, 0.4, 0.5, -40, -320)] },
  d: { w: 1, s: [bowl(0.42), [[0.8, -1.9], [0.8, -0.05], [0.92, 0]]] },
  e: { w: 0.92, s: [[[0.08, -0.5], [0.84, -0.5], ...arc(0.45, -0.5, 0.39, 0.5, -10, -315)]] },
  f: { w: 0.62, s: [[...arc(0.55, -1.5, 0.25, 0.38, -20, -180, 8), [0.3, 0]], [[0.05, -1], [0.6, -1]]] },
  g: { w: 1, s: [bowl(0.42), [[0.8, -1], [0.8, 0.5], ...arc(0.45, 0.5, 0.35, 0.32, 0, 165, 8)]] },
  h: { w: 0.95, s: [[[0.1, -1.9], [0.1, 0]], [[0.1, -0.55], ...arc(0.45, -0.55, 0.35, 0.42, -180, 0, 10), [0.8, 0]]] },
  i: { w: 0.4, s: [[[0.2, -1], [0.2, 0]], [[0.2, -1.45]]] },
  k: { w: 0.82, s: [[[0.1, -1.9], [0.1, 0]], [[0.72, -1], [0.12, -0.42], [0.76, 0]]] },
  l: { w: 0.42, s: [[[0.2, -1.9], [0.2, -0.12], [0.34, 0]]] },
  m: { w: 1.35, s: [[[0.1, -1], [0.1, 0]], [[0.1, -0.6], ...arc(0.38, -0.6, 0.28, 0.4, -180, 0, 8), [0.66, 0]], [[0.66, -0.6], ...arc(0.94, -0.6, 0.28, 0.4, -180, 0, 8), [1.22, 0]]] },
  n: { w: 0.95, s: [[[0.1, -1], [0.1, 0]], [[0.1, -0.6], ...arc(0.45, -0.6, 0.35, 0.4, -180, 0, 10), [0.8, 0]]] },
  o: { w: 0.95, s: [arc(0.45, -0.5, 0.4, 0.5, -90, -450, 18)] },
  p: { w: 1, s: [[[0.12, -1], [0.12, 0.85]], arc(0.5, -0.5, 0.38, 0.5, 180, -180, 18)] },
  r: { w: 0.66, s: [[[0.1, -1], [0.1, 0]], [[0.1, -0.55], ...arc(0.42, -0.55, 0.32, 0.42, -180, -45, 8)]] },
  s: { w: 0.8, s: [[...arc(0.4, -0.75, 0.3, 0.25, -20, -270, 10), ...arc(0.4, -0.25, 0.32, 0.25, -90, 160, 10)]] },
  t: { w: 0.64, s: [[[0.3, -1.6], [0.3, -0.12], [0.52, 0]], [[0.05, -1], [0.6, -1]]] },
  u: { w: 0.95, s: [[[0.1, -1], ...arc(0.45, -0.4, 0.35, 0.4, 180, 0, 10), [0.8, -1], [0.8, 0]]] },
  v: { w: 0.8, s: [[[0.05, -1], [0.4, 0], [0.75, -1]]] },
  w: { w: 1.2, s: [[[0.05, -1], [0.3, 0], [0.58, -0.8], [0.86, 0], [1.12, -1]]] },
  y: { w: 0.85, s: [[[0.05, -1], [0.42, -0.05]], [[0.8, -1], [0.3, 0.9]]] },
  I: { w: 0.5, s: [[[0.25, -1.85], [0.25, 0]]] },
  ":": { w: 0.36, s: [[[0.16, -0.8]], [[0.16, -0.08]]] },
  "+": { w: 0.85, s: [[[0.1, -0.5], [0.72, -0.5]], [[0.41, -0.82], [0.41, -0.18]]] },
  "-": { w: 0.7, s: [[[0.1, -0.5], [0.58, -0.5]]] },
  ",": { w: 0.34, s: [[[0.18, -0.1], [0.08, 0.3]]] },
  "(": { w: 0.5, s: [arc(0.62, -0.55, 0.45, 1.25, -118, -242, 10)] },
  ")": { w: 0.5, s: [arc(-0.12, -0.55, 0.45, 1.25, -62, 62, 10)] },
};
const SPACE = 0.55;

/** A tiny deterministic wobble, so the strokes do not look typeset. */
const wob = (n: number) => Math.sin(n * 12.9898) * 0.5;

export interface Written { strokes: InkStroke[]; box: [number, number, number, number] }

/** One line of text written at (x, baseline) with an x-height of `size` page units. Box is the ink's bounds. */
export function writeLine(text: string, x: number, baseline: number, size = 22, color = "#e8e4d8", w = 3.4): Written {
  const strokes: InkStroke[] = [];
  let cx = x, k = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ch of text) {
    if (ch === " ") { cx += SPACE * size; continue; }
    const g = G[ch] ?? G[ch.toLowerCase()] ?? { w: 0.8, s: [[[0.1, -0.4], [0.4, -0.7], [0.7, -0.3]]] };
    const dy = wob(++k) * 0.06 * size;
    for (const s of g.s) {
      const pts = s.map(([px, py]) => {
        const X = cx + (px - py * 0.14) * size, Y = baseline + py * size + dy;     // a little slant
        x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
        return [Math.round(X * 10) / 10, Math.round(Y * 10) / 10];
      });
      strokes.push({ c: color, w, pts });
    }
    cx += (g.w + 0.12) * size;
  }
  if (!strokes.length) return { strokes, box: [x, baseline - size, x, baseline] };
  return { strokes, box: [Math.floor(x0 - 4), Math.floor(y0 - 4), Math.ceil(x1 + 4), Math.ceil(y1 + 4)] };
}
