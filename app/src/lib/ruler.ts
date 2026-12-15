/** The ruler, as in Freeform: a long straight edge lying on the screen. A finger slides it, two turn it, and the Pencil
 *  draws along whichever edge it is near. It lives in screen pixels, so zooming the page never moves it. */
export interface Ruler { x: number; y: number; a: number }        // its middle, and degrees clockwise from flat
export const RULER_T = 84;                                         // how deep it is
export const RULER_L = 3200;                                       // longer than any iPad, so it always crosses the screen
const BESIDE = 24;                                                 // the Pencil this close to an edge still uses it
const CLICK = 3;                                                   // degrees within which it clicks to 0, 45, 90...

const rad = (d: number) => (d * Math.PI) / 180;
/** Along the ruler and across it, from its middle. */
const local = (r: Ruler, x: number, y: number) => {
  const c = Math.cos(rad(r.a)), s = Math.sin(rad(r.a)), dx = x - r.x, dy = y - r.y;
  return [dx * c + dy * s, dy * c - dx * s];
};

export function onRuler(r: Ruler, x: number, y: number): boolean {
  const [u, v] = local(r, x, y);
  return Math.abs(u) <= RULER_L / 2 && Math.abs(v) <= RULER_T / 2;
}

/** The edge a stroke starting here follows: -1 the top, 1 the bottom, 0 neither. */
export function edgeAt(r: Ruler, x: number, y: number): -1 | 0 | 1 {
  const [u, v] = local(r, x, y);
  if (Math.abs(u) > RULER_L / 2 || Math.abs(v) > RULER_T / 2 + BESIDE) return 0;
  return v < 0 ? -1 : 1;
}

/** The point on that edge nearest to the Pencil; `gap` is half the line's width, so the ink lies beside the ruler. */
export function onEdge(r: Ruler, edge: -1 | 1, x: number, y: number, gap: number): [number, number] {
  const [u] = local(r, x, y), v = edge * (RULER_T / 2 + gap), c = Math.cos(rad(r.a)), s = Math.sin(rad(r.a));
  return [r.x + u * c - v * s, r.y + u * s + v * c];
}

/** Where the ruler is once the fingers that held it at `from` are at `to` (one finger slides, two also turn). */
export function dragRuler(r: Ruler, from: number[][], to: number[][]): Ruler {
  if (from.length < 2 || to.length < 2) return { ...r, x: r.x + to[0][0] - from[0][0], y: r.y + to[0][1] - from[0][1] };
  const ang = (p: number[][]) => (Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]) * 180) / Math.PI;
  const mid = (p: number[][]) => [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
  let d = ang(to) - ang(from);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  const near = Math.round((r.a + d) / 45) * 45;
  if (Math.abs(r.a + d - near) < CLICK) d = near - r.a;
  const m0 = mid(from), m1 = mid(to), c = Math.cos(rad(d)), s = Math.sin(rad(d)), dx = r.x - m0[0], dy = r.y - m0[1];
  return { x: m1[0] + dx * c - dy * s, y: m1[1] + dx * s + dy * c, a: r.a + d };
}

/** Degrees as a protractor reads them, anticlockwise from flat. */
export const angleShown = (a: number): number => ((Math.round(-a) % 180) + 180) % 180;

/** The ruler on the screen now, or null. The drawing surfaces read it when a stroke starts; only one can be out. */
let cur: Ruler | null = null;
export const rulerNow = () => cur;
export const setRulerNow = (r: Ruler | null) => { cur = r; };

/** Its middle stays on the screen, so it can always be picked up again. */
export const keepOn = (r: Ruler, w: number, h: number): Ruler => ({ ...r, x: Math.max(0, Math.min(w, r.x)), y: Math.max(0, Math.min(h, r.y)) });
