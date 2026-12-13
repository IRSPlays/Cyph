/** Notes check helpers, free of the DOM so they can be tested: where Cyph's marks sit on a page, and what he says about it. */
import { PAGE_H } from "./ink";
import type { CheckMissing, PageCheck } from "./types";

export const QUIET = "Quiet in class. I'll check after school.";

const GAP_H = 84;
const GAP_SPACE = 12;

export const coverageLine = (c: PageCheck): string =>
  c.state === "done" && c.total > 0 ? `Covered ${c.covered} of ${c.total} syllabus points` : "";

export interface Layout {
  ticks: { y: number; kind: "ok" | "unsure" | "wrong"; n: number }[];
  gaps: { i: number; y: number; h: number; text: string }[];
  overflow: CheckMissing[];
}

/** Ticks sit at each line's vertical centre in the left margin; missing points become boxes stacked under the lowest line. */
export function layoutMarks(c: PageCheck, pageH = PAGE_H): Layout {
  const ticks: Layout["ticks"] = [];
  for (const l of c.lines) if (l.mark !== "none") ticks.push({ y: (l.box[1] + l.box[3]) / 2, kind: l.mark, n: l.n });
  const gaps: Layout["gaps"] = [];
  const overflow: CheckMissing[] = [];
  let y = Math.max(0, ...c.lines.map((l) => l.box[3])) + 20;
  c.missing.forEach((m, k) => {
    if (y + GAP_H > pageH - 40) { overflow.push(m); return; }
    const text = `Missing: ${m.point}${m.slide == null ? "" : ` (Slide ${m.slide})`}.${k === 0 ? " Write it in here." : ""}`;
    gaps.push({ i: m.i, y, h: GAP_H, text });
    y += GAP_H + GAP_SPACE;
  });
  return { ticks, gaps, overflow };
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** What Cyph says about a checked page. `mood` is the name of an existing Cyph mood. */
export function checkLine(c: PageCheck, device: "ipad" | "pc" | "phone"): { lines: string[]; mood: string; replies: string[] } {
  if (c.state === "needs_topic") return { lines: ["I can't tell which topic this page is. Pick it and I'll check."], mood: "curious", replies: ["Pick the topic"] };
  if (c.state === "needs_subject") return { lines: ["Which subject is this notebook?"], mood: "curious", replies: ["Pick the subject"] };
  if (c.state === "failed") return { lines: ["I couldn't read that page just now."], mood: "confused", replies: ["Try again"] };
  if (c.state === "reading" || c.state === "queued") return { lines: ["Reading your page…"], mood: "think", replies: [] };
  if (c.state !== "done" || c.total <= 0) return { lines: [], mood: "rest", replies: [] };

  const k = c.missing.length;
  if (k === 0) return { lines: [`All ${c.total} points are in your notes. Nice.`], mood: "proud", replies: ["Test me"] };

  const u = c.lines.find((l) => l.mark === "unsure" && l.guess);
  const s = k === 1 ? "" : "s";
  if (device === "phone") return { lines: [`Your ${c.short} notes skipped ${k} thing${s}.`], mood: "curious", replies: [] };
  if (device === "ipad") {
    const lines = [`${c.covered} of ${c.total} covered, nice. Write the ${k} red box${k === 1 ? "" : "es"} in your own words, since that's how you remember them.`];
    if (u) lines.push(`Line ${u.n}: did you mean "${u.guess}"? Then I'll test you.`);
    return { lines, mood: "curious", replies: [...(u ? [`Yes, ${u.guess}`] : []), "Test me", "Explain the gaps"] };
  }
  let t = c.solid.length ? `${cap(c.solid[0].point)} is solid. But you skipped ` : "You skipped ";
  t += c.missing.map((m) => m.point).join(" and ") + ".";
  if (c.missing.every((m) => m.slide != null)) t += k === 2 ? " Both are on your teacher's slides." : k > 2 ? " They're on your teacher's slides." : " It's on your teacher's slides.";
  if (u) t += ` Also, line ${u.n}: did you write "${u.guess}"?`;
  return { lines: [t], mood: "curious", replies: [...(u ? [`Yes, ${u.guess}`] : []), `Questions on the ${k} gap${s}`, "Explain the gaps to me"] };
}
