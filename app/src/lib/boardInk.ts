/** Board geometry free of the DOM: fitting a board on the screen, what a lasso picks up, moving and recolouring it, and
 *  which thing a touch lands on. Ink is drawn above everything else, so it is found first. */
import { inside, segDist2 } from "./ink";
import type { Cam } from "./pencil";
import type { BoardItem } from "./types";

export interface Box { x: number; y: number; w: number; h: number }
export const MIN_ZOOM = 0.05;
const HOME: Cam = { x: 40, y: 90, scale: 1 };
const PAD = { l: 24, t: 84, r: 104, b: 64 };                  // the bar, the palette and the zoom pill

const ptsOf = (it: BoardItem) => (it.data?.pts as number[][] | undefined) ?? [];
const boxes = new WeakMap<object, number[]>();                // a stroke's reach from its corner; moving it keeps the same data
function reach(it: BoardItem): Box {
  if (it.kind !== "stroke") return { x: it.x, y: it.y, w: it.w || 0, h: it.h || 0 };
  let b = boxes.get(it.data);
  if (!b) {
    const r = Number(it.data.w ?? 3) / 2;
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ptsOf(it)) { b[0] = Math.min(b[0], x - r); b[1] = Math.min(b[1], y - r); b[2] = Math.max(b[2], x + r); b[3] = Math.max(b[3], y + r); }
    if (b[2] < b[0]) b = [0, 0, 0, 0];
    boxes.set(it.data, b);
  }
  return { x: it.x + b[0], y: it.y + b[1], w: b[2] - b[0], h: b[3] - b[1] };
}

export function boundsOf(items: BoardItem[]): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) { const b = reach(it); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return x1 < x0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The view a board opens with: 100% when all of it is on screen there, else zoomed and moved to show the whole board. */
export function fitCam(items: BoardItem[], w: number, h: number, home: Cam = HOME): Cam {
  const b = boundsOf(items);
  if (!b || (b.x * home.scale + home.x >= 0 && b.y * home.scale + home.y >= 0 && (b.x + b.w) * home.scale + home.x <= w && (b.y + b.h) * home.scale + home.y <= h)) return home;
  const fw = Math.max(120, w - PAD.l - PAD.r), fh = Math.max(120, h - PAD.t - PAD.b);
  const scale = Math.max(MIN_ZOOM, Math.min(home.scale, fw / Math.max(1, b.w), fh / Math.max(1, b.h)));
  return { scale, x: PAD.l + (fw - b.w * scale) / 2 - b.x * scale, y: PAD.t + (fh - b.h * scale) / 2 - b.y * scale };
}

/** Pixels between the paper's dots: 24 at 100%, doubling as you zoom out so they never run together. */
export function gridStep(scale: number): number {
  let s = 24 * scale;
  while (s < 14) s *= 2;
  return s;
}

export function onScreen(it: BoardItem, view: Box): boolean {
  const b = reach(it);
  return b.x <= view.x + view.w && b.x + b.w >= view.x && b.y <= view.y + view.h && b.y + b.h >= view.y;
}

export function lassoItems(items: BoardItem[], loop: number[][]): string[] {
  const xs = loop.map((p) => p[0]), ys = loop.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
  const view = { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
  return items.filter((it) => {
    if (!onScreen(it, view)) return false;
    if (it.kind !== "stroke") return inside(loop, it.x + (it.w || 0) / 2, it.y + (it.h || 0) / 2);
    const pts = ptsOf(it);
    // the middle of each piece counts too: a straight line has only its two ends
    const all = pts.flatMap((p, i) => (i ? [[(p[0] + pts[i - 1][0]) / 2, (p[1] + pts[i - 1][1]) / 2], p] : [p]));
    return all.length > 0 && all.filter((p) => inside(loop, it.x + p[0], it.y + p[1])).length * 2 > all.length;
  }).map((it) => it.id);
}

const r1 = (v: number) => Math.round(v * 10) / 10;
export const moveBy = (items: BoardItem[], ids: Set<string>, dx: number, dy: number) =>
  items.filter((i) => ids.has(i.id)).map((i) => ({ ...i, x: r1(i.x + dx), y: r1(i.y + dy) }));
export const recolour = (items: BoardItem[], ids: Set<string>, c: string) =>
  items.filter((i) => ids.has(i.id) && i.kind === "stroke").map((i) => ({ ...i, data: { ...i.data, c } }));

export function hitItem(items: BoardItem[], x: number, y: number, slop: number): BoardItem | undefined {
  const view = { x: x - slop, y: y - slop, w: slop * 2, h: slop * 2 };
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "stroke" || !onScreen(it, view)) continue;
    const pts = ptsOf(it), far = (slop + Number(it.data.w ?? 3) / 2) ** 2, px = x - it.x, py = y - it.y;
    for (let k = 0; k < pts.length; k++) { const a = pts[Math.max(0, k - 1)], b = pts[k]; if (segDist2(px, py, a[0], a[1], b[0], b[1]) <= far) return it; }
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "stroke" && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h) return it;
  }
  return undefined;
}

/** The text box that takes the place of circled handwriting: same corner, same colour, letters about as big. */
export function textBoxFor(id: string, text: string, from: BoardItem[], c: string): BoardItem {
  const b = boundsOf(from) ?? { x: 0, y: 0, w: 200, h: 40 };
  const lines = text.split("\n"), longest = Math.max(...lines.map((l) => l.length), 1);
  const size = Math.round(Math.max(14, Math.min(160, b.h / lines.length / 1.35)));
  return { id, kind: "text", x: Math.round(b.x), y: Math.round(b.y), w: Math.round(Math.max(b.w, longest * size * 0.62) + 24), h: Math.round(Math.max(b.h, lines.length * size * 1.35) + 12), data: { text, size, c } };
}

/** What the zoom pill does: from anywhere else to the whole board; from there to 100% about the middle of the screen. */
export function nextZoom(cam: Cam, items: BoardItem[], w: number, h: number): Cam {
  const whole = fitCam(items, w, h);
  const there = Math.abs(cam.scale - whole.scale) < 0.005 && Math.hypot(cam.x - whole.x, cam.y - whole.y) < 4;
  if (!there || whole.scale >= 1) return whole;
  return { scale: 1, x: w / 2 - (w / 2 - cam.x) / cam.scale, y: h / 2 - (h / 2 - cam.y) / cam.scale };
}

/** In or out by `by`, keeping the middle of the view where it is. */
export function zoomAt(cam: Cam, by: number, w: number, h: number): Cam {
  const scale = Math.max(MIN_ZOOM, Math.min(4, cam.scale * by)), k = scale / cam.scale;
  return { scale, x: w / 2 - (w / 2 - cam.x) * k, y: h / 2 - (h / 2 - cam.y) * k };
}

/** The board's ink, the same array as before when no stroke changed, so dragging a picture does not redraw it all. */
export function sameInk(was: BoardItem[], items: BoardItem[]): BoardItem[] {
  const now = items.filter((i) => i.kind === "stroke");
  return now.length === was.length && now.every((s, i) => s === was[i]) ? was : now;
}

/** The board an import made, from its source's outputs. */
export function boardOf(outputs: object | undefined): string | null {
  try { return (JSON.parse(String((outputs as { board?: string } | undefined)?.board ?? "null")) as { board_id?: string } | null)?.board_id ?? null; } catch { return null; }
}
