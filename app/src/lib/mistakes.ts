/* The mistake notebook and question dissection, free of the DOM: reply buttons, the ring over the bad line, the trend
   spark and the one-line summary of a pattern. */
import type { DisputeOut, Dissect, MistakePattern, StepResult } from "./types";

export const ETYPE_LABEL: Record<string, string> = {
  concept: "Concept", method: "Wrong method", sign: "Sign slip", arithmetic: "Arithmetic", units: "Units", sigfigs: "Sig figs",
  misread: "Misread the question", command: "Command word",
};

export type DissectReply = "fix" | "hint" | "explain";

export const fixLabel = (d: Dissect) => `Fix line ${d.line}`;

/** The replies after a dissected answer (spec 6.2): Fix line N until it is fixed, then Hint and Explain it. */
export function dissectReplies(d: Dissect | null | undefined): DissectReply[] {
  if (!d) return [];
  return d.state === "fixed" ? ["hint", "explain"] : ["fix", "hint", "explain"];
}

/** Changes whenever the server gives a new verdict on the dissection, so anything Cyph said over it (a hint) gives way. */
export const dissectKey = (d: Dissect | null | undefined) => (d ? `${d.mistake}|${d.state}|${d.say}` : "");

export const replyLabel = (a: DissectReply, d: Dissect) => (a === "fix" ? fixLabel(d) : a === "hint" ? "Hint" : "Explain it");

/** Line n's box ([ymin, xmin, ymax, xmax] on 0-1000 of his answer picture) as percentages, or null with no box. */
export function ringBox(d: Dissect, n: number): { top: number; left: number; height: number; width: number } | null {
  const b = d.lines.find((l) => l.n === n)?.box;
  if (!b) return null;
  const [y0, x0, y1, x1] = b;
  return { top: y0 / 10, left: x0 / 10, height: (y1 - y0) / 10, width: (x1 - x0) / 10 };
}

/** The 8-week bars: heights scaled to the busiest week, coral while it is still happening, green as it fades. */
export function spark(p: MistakePattern): { h: number; color: string }[] {
  const top = Math.max(0, ...p.weeks);
  const color = p.trend === "still" ? "#f08a73" : "#5dff7a";
  return p.weeks.map((w) => ({ h: w > 0 && top > 0 ? Math.max(0.08, w / top) : 0, color }));
}

export const patternLine = (p: MistakePattern) =>
  `${p.count} times · last ${p.last} · ${p.trend === "still" ? "still happening" : "fading"}`;

/** His result after a dispute. Full marks means the server deleted the mistake it had found, so the dissection goes too:
 *  leaving it would offer Fix and Explain on a mistake that no longer exists (both 404). */
/** "Fix line N": the field closes only when the line is fixed, so after "Not yet" he can try again straight away. */
export const fixClosesField = (r: { ok: boolean }): boolean => r.ok;

export function afterDispute(res: StepResult, r: DisputeOut): StepResult {
  const won = r.score >= r.max;
  return { ...res, points: r.points.length ? r.points : res.points, score: r.score, max: r.max, headline: r.headline, ...(won ? { dissect: null } : {}) };
}
