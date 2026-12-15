/** Cyph's notes on a board: where one fits without covering anything, the line from it to the writing it is about, and the
 *  view that shows both. A note remembers the ink it is about (`of`), so its line follows that ink and goes when it goes. */
import { boundsOf, onScreen, type Box } from "./boardInk";
import type { Change } from "./boardHistory";
import type { Cam } from "./pencil";
import type { BoardItem } from "./types";

export const NOTE_W = 300;
export const NOTE_GREEN = "#d9f3d6";
const GAP = 34, STEP = 20, FAR = 900;                        // board units: how near a note sits, and how far it may go
const LINE = 22, PER_LINE = 29, CHAR = 9, PAD = 34, TOP = 26, FIXED = 54;       // 15px DM Mono in a 300-wide note, and its Fixed, next button
const MOST_OF = 40;

/** One of Cyph's notes about his writing, and one of them that points at a mistake. */
export const isNote = (i: BoardItem) => i.data?.from === "cyph" && Array.isArray(i.data.of);
export const isFind = (i: BoardItem) => isNote(i) && !!i.data.find;
const ofs = (i: BoardItem) => (i.data?.from === "cyph" && Array.isArray(i.data.of) ? (i.data.of as string[]) : null);
const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const away = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));

/** About how big a note is with these words, for when the screen can't be asked. Maths counts by what it shows, not its code. */
export function noteSize(text: string, find = false): { w: number; h: number } {
  let lines = 0, most = 0, tall = 0;
  const shown = text.replace(/\$\$([^$]+)\$\$/g, (_, m) => { tall += 34; return `\n${m}\n`; }).replace(/\\[A-Za-z]+|[{}$\\]/g, " ").replace(/ +/g, " ").trim();
  for (const p of shown.split(/\n+/)) {
    let at = 0;
    lines++;
    for (const w of p.trim().split(" ")) { if (at && at + 1 + w.length > PER_LINE) { lines++; at = w.length; } else at += (at ? 1 : 0) + w.length; most = Math.max(most, at); }
  }
  return { w: Math.max(find ? 170 : 120, Math.min(NOTE_W, most * CHAR + PAD + 26)), h: TOP + lines * LINE + tall + (find ? FIXED : 0) };
}

/** The nearest free place to `target`, right of it first. Only real ink is in the way: the inside of a big frame is free. */
export function placeNote(items: BoardItem[], target: Box, text: string, size = noteSize(text)): Box {
  const { w, h } = size, around = { x: target.x - FAR - w, y: target.y - FAR - h, w: target.w + 2 * (FAR + w), h: target.h + 2 * (FAR + h) };
  const full = new Set<string>(), solid: Box[] = [];
  for (const it of items) {
    if (!onScreen(it, around)) continue;
    if (it.kind !== "stroke") { solid.push(boundsOf([it])!); continue; }
    const pts = (it.data.pts as number[][]) ?? [];
    pts.forEach((p, i) => {
      const q = pts[Math.max(0, i - 1)], n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / (STEP / 2)));
      for (let k = 0; k <= n; k++) full.add(`${Math.floor((it.x + q[0] + ((p[0] - q[0]) * k) / n) / STEP)},${Math.floor((it.y + q[1] + ((p[1] - q[1]) * k) / n) / STEP)}`);
    });
  }
  const free = (b: Box) => {
    const r = { x: b.x - 8, y: b.y - 8, w: b.w + 16, h: b.h + 16 };
    if (solid.some((s) => meet(r, s))) return false;
    for (let cx = Math.floor(r.x / STEP); cx <= Math.floor((r.x + r.w) / STEP); cx++) for (let cy = Math.floor(r.y / STEP); cy <= Math.floor((r.y + r.h) / STEP); cy++) if (full.has(cx + "," + cy)) return false;
    return true;
  };
  const right = { x: Math.round(target.x + target.w + GAP), y: Math.round(target.y + target.h / 2 - h / 2), w, h };
  const spots: { b: Box; cost: number }[] = [];
  for (let x = target.x - FAR - w; x <= target.x + target.w + FAR; x += STEP) for (let y = target.y - FAR - h; y <= target.y + target.h + FAR; y += STEP) {
    const b = { x: Math.round(x), y: Math.round(y), w, h }, d = away(b, target);
    if (d < GAP - 10 || d > FAR) continue;
    const off = Math.abs(b.y + h / 2 - target.y - target.h / 2) * 0.12, left = b.x < target.x ? 25 : 0;
    spots.push({ b, cost: d + off + left });
  }
  spots.sort((a, b) => a.cost - b.cost);
  return [{ b: right, cost: 0 }, ...spots].find((s) => free(s.b))?.b ?? right;
}

/** A note about these items, as a change for the board; null when they are all gone. Writing he already has a note on
 *  keeps that note (and its place), with the new words. */
export function noteFor(items: BoardItem[], ids: string[], text: string, id: string, o: { find?: boolean; size?: { w: number; h: number } } = {}): Change | null {
  const want = new Set(ids), about = items.filter((i) => want.has(i.id)), box = boundsOf(about);
  if (!box) return null;
  const of = ends(about), size = o.size ?? noteSize(text, o.find), kind = o.find ? { find: true } : {};
  const was = items.find((i) => isFind(i) === !!o.find && ofs(i)?.some((x) => want.has(x)));     // a mistake never takes over an explanation he kept
  if (was) return { before: was, after: { ...was, ...size, data: { ...was.data, find: undefined, ...kind, text, of, color: NOTE_GREEN } } };
  return { before: null, after: { id, kind: "sticky", ...placeNote(items, box, text, size), data: { text, color: NOTE_GREEN, from: "cyph", of, ...kind } } };
}

/** Enough of the items to keep their outline: all of them, or the four that reach furthest. */
function ends(about: BoardItem[]): string[] {
  if (about.length <= MOST_OF) return about.map((i) => i.id);
  const b = new Map(about.map((i) => [i, boundsOf([i])!]));
  const best = (f: (b: Box) => number) => about.reduce((a, i) => (f(b.get(i)!) < f(b.get(a)!) ? i : a)).id;
  return [...new Set([best((v) => v.x), best((v) => v.y), best((v) => -v.x - v.w), best((v) => -v.y - v.h)])];
}

export interface Leader { from: [number, number]; to: [number, number] }
/** The shortest line between the edges of a note and what it is about. */
export function leaderOf(note: Box, about: Box): Leader {
  const mid = (a: number, al: number, b: number, bl: number): [number, number] => {
    if (a > b + bl) return [a, b + bl];
    if (b > a + al) return [a + al, b];
    const m = (Math.max(a, b) + Math.min(a + al, b + bl)) / 2;
    return [m, m];
  };
  const [fx, tx] = mid(note.x, note.w, about.x, about.w), [fy, ty] = mid(note.y, note.h, about.y, about.h);
  return { from: [fx, fy], to: [tx, ty] };
}

export function leaders(items: BoardItem[]): (Leader & { id: string })[] {
  const notes = items.filter((i) => ofs(i)?.length);
  if (!notes.length) return [];
  const at = new Map(items.map((i) => [i.id, i]));
  return notes.flatMap((n) => {
    const box = boundsOf(ofs(n)!.flatMap((o) => at.get(o) ?? []));
    return box ? [{ id: n.id, ...leaderOf(n, box) }] : [];
  });
}

/** The view that shows this place, clear of the bar, Cyph's strip under it and the palette on the right. */
export function camOn(b: Box, w: number, h: number): Cam {
  const l = 24, t = 144, fw = Math.max(160, w - l - (w < 700 ? 24 : 110)), fh = Math.max(160, h - t - 70), m = 60;
  const scale = Math.max(0.05, Math.min(1.1, fw / (b.w + 2 * m), fh / (b.h + 2 * m)));
  return { scale, x: l + fw / 2 - (b.x + b.w / 2) * scale, y: t + fh / 2 - (b.y + b.h / 2) * scale };
}
