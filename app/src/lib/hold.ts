/** Hold to straighten: keep the Pencil still at the end of a line, a box or an oval and it becomes a clean one. */
import { segDist2, shapePoints } from "./ink";

export type Clean = { kind: "line" | "rect" | "ellipse"; pts: number[][] };

export function straighten(pts: number[][]): Clean | null {
  if (pts.length < 2) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), w = x1 - x0, h = y1 - y0, d = Math.hypot(w, h);
  if (d < 16) return null;
  const a = pts[0], b = pts[pts.length - 1], gap = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (gap > d * 0.8) {
    if (pts.some((p) => segDist2(p[0], p[1], a[0], a[1], b[0], b[1]) > (gap * 0.07 + 3) ** 2)) return null;
    const flat = Math.abs(b[1] - a[1]) < gap * 0.05, up = Math.abs(b[0] - a[0]) < gap * 0.05;      // within 3 degrees of level
    return { kind: "line", pts: [a, [up ? a[0] : b[0], flat ? a[1] : b[1]]] };
  }
  if (gap > d * 0.25 || Math.min(w, h) < 12) return null;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2, ry = h / 2, r = Math.min(rx, ry);
  const off = (f: (p: number[]) => number) => pts.reduce((s, p) => s + f(p), 0) / pts.length / r;
  const box = off((p) => Math.min(p[0] - x0, x1 - p[0], p[1] - y0, y1 - p[1]));
  const oval = off((p) => Math.abs(Math.hypot((p[0] - cx) / rx, (p[1] - cy) / ry) - 1) * r);
  if (Math.min(box, oval) > 0.13) return null;
  if (oval <= box) return { kind: "ellipse", pts: shapePoints("ellipse", [x0, y0], [x1, y1]) };
  return { kind: "rect", pts: shapePoints("rect", [x0, y0], [x1, y1]).flatMap((p) => [p, p]) };     // doubled: the pen's smoothing keeps the corners
}

const STILL_MS = 500, TREMBLE = 5;
/** Calls back once the Pencil has stayed within a tremble of one spot for half a second (screen pixels). */
export class Hold {
  private t: ReturnType<typeof setTimeout> | undefined;
  private x = 0; private y = 0; private go: (() => void) | null = null;
  start(x: number, y: number, go: () => void) { this.go = go; this.arm(x, y); }
  move(x: number, y: number) { if (this.go && Math.hypot(x - this.x, y - this.y) > TREMBLE) this.arm(x, y); }
  stop() { clearTimeout(this.t); this.go = null; }
  private arm(x: number, y: number) {
    this.x = x; this.y = y;
    clearTimeout(this.t);
    this.t = setTimeout(() => { const g = this.go; this.go = null; g?.(); }, STILL_MS);
  }
}
