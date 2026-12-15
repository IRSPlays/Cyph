/** The notebook as one object on the desk: how far it zooms, where it goes under two fingers, when a swipe turns the
 *  page, and how sharp its ink is drawn. No DOM, so it can be tested; useBook.ts applies it. */
import { PAGE_H, PAGE_W } from "./ink";
import { pinchZoom, type FingerPair } from "./pencil";

/** Zoom 1 is the book filling the screen's width. */
export const BOOK_MAX = 2.5;

/** The furthest out he can pinch: the whole book on screen (or full width, when that already shows all of it). */
export function fitZoom(view: { w: number; h: number }, book: { w: number; h: number }): number {
  if (!book.w || !book.h) return 1;
  return Math.max(0.25, Math.min(1, view.w / book.w, view.h / book.h));
}

/** How the book is moved and scaled (from its top-left corner, `at` when the fingers landed) so the spot he pinched stays
 *  under his fingers. `k` is relative to `zoom`, the zoom it is laid out at. */
export function pinchView(from: FingerPair, to: FingerPair, zoom: number, at: { x: number; y: number }, lim: { min: number; max: number }): { k: number; x: number; y: number } {
  const k = pinchZoom(from, to, zoom, lim) / zoom;
  const mid = (p: FingerPair) => [(p.x1 + p.x2) / 2, (p.y1 + p.y2) / 2];
  const [ax, ay] = mid(from), [bx, by] = mid(to);
  return { k, x: bx - at.x - (ax - at.x) * k, y: by - at.y - (ay - at.y) * k };
}

/** The zoom a pinch ends on: scrolling with two fingers does not change it, and near full width it clicks into place. */
export function snapZoom(zoom: number, k: number): number {
  if (Math.abs(k - 1) < 0.05) return zoom;
  return Math.abs(zoom * k - 1) < 0.05 ? 1 : zoom * k;
}

/** Canvas pixels per page unit: the screen's own pixels, under the iPad's limit on canvas memory. */
export function canvasScale(cssWidth: number, dpr: number, limit = 12_000_000): number {
  if (!cssWidth) return 1;
  return Math.min((cssWidth * dpr) / PAGE_W, Math.sqrt(limit / (PAGE_W * PAGE_H)));
}

/** Did this swipe turn the page? 1 next, -1 back, 0 stay. `v` is the sideways speed in px/ms, `k` how much it zoomed. */
export function turnOf(moved: { x: number; y: number }, v: number, k: number, width: number): -1 | 0 | 1 {
  const far = Math.abs(moved.x);
  if (Math.abs(k - 1) > 0.12 || far < Math.abs(moved.y) * 1.5) return 0;
  const flicked = Math.abs(v) > 0.5 && far > 40;
  if (flicked && Math.sign(v) !== Math.sign(moved.x)) return 0;
  return flicked || far > width * 0.18 ? (moved.x < 0 ? 1 : -1) : 0;
}

export function pageBeside(ids: string[], cur: string, step: -1 | 1): string | null {
  const i = ids.indexOf(cur);
  return i < 0 ? null : ids[i + step] ?? null;
}

/** Speed (px/ms) over the finger's last 100 ms; 0 if it was resting when it lifted. */
export function flingSpeed(samples: { t: number; v: number }[], now: number): number {
  const s = samples.filter((p) => now - p.t <= 100);
  if (s.length < 2) return 0;
  const a = s[0], b = s[s.length - 1];
  return b.t > a.t ? (b.v - a.v) / (b.t - a.t) : 0;
}
