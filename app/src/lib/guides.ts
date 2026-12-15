/** Alignment guides: a dragged thing snaps when its edge or middle lines up with another's, and a line shows why. */
import type { Box } from "./boardInk";

export interface Guide { axis: "x" | "y"; at: number; from: number; to: number }

export function alignTo(b: Box, others: Box[], tol: number): { dx: number; dy: number; lines: Guide[] } {
  const out = { dx: 0, dy: 0, lines: [] as Guide[] };
  for (const axis of ["x", "y"] as const) {
    const span = axis === "x" ? "w" : "h", over = axis === "x" ? "y" : "x", deep = axis === "x" ? "h" : "w";
    const marks = (o: Box) => [o[axis], o[axis] + o[span] / 2, o[axis] + o[span]];
    let best: { d: number; at: number; o: Box } | null = null;
    for (const o of others) for (const at of marks(o)) for (const m of marks(b)) {
      const d = at - m;
      if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at, o };
    }
    if (!best) continue;
    out[axis === "x" ? "dx" : "dy"] = best.d;
    out.lines.push({ axis, at: best.at, from: Math.min(b[over], best.o[over]), to: Math.max(b[over] + b[deep], best.o[over] + best.o[deep]) });
  }
  return out;
}
