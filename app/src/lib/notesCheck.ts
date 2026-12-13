/** Notes check helpers, free of the DOM so they can be tested: where Cyph's marks sit on a page, and what he says about it. */
import { PAGE_H } from "./ink";
import type { CheckMissing, NotesPage, PageCheck } from "./types";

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

export type ReplyAction = "confirm" | "test" | "explain" | "queue" | "pick";
/** What one of Cyph's notes-check reply labels does, so every device maps them the same way. */
export function replyAction(label: string): ReplyAction | null {
  if (/^Yes, \S/.test(label)) return "confirm";
  if (/^Questions on the \d+ gaps?$/.test(label) || label === "Test me") return "test";
  if (label === "Explain the gaps" || label === "Explain the gaps to me") return "explain";
  if (label === "Try again") return "queue";
  if (label === "Pick the topic" || label === "Pick the subject") return "pick";
  return null;
}

function edits(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** The line as he meant it: the run of words closest to Cyph's guess is swapped for the guess. start/end are where that run
 *  sat in the original text (-1 when nothing is close enough, and then the text is kept). */
export function fixWord(text: string, guess: string): { text: string; start: number; end: number } {
  const g = guess.trim();
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ s: m.index ?? 0, e: (m.index ?? 0) + m[0].length }));
  const k = g ? g.split(/\s+/).length : 0;
  let best: { s: number; e: number; d: number } | null = null;
  for (let i = 0; k && i + k <= words.length; i++) {
    const s = words[i].s, e = words[i + k - 1].e;
    const d = edits(text.slice(s, e).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ""), g.toLowerCase());
    if (!best || d < best.d) best = { s, e, d };
  }
  if (!best || best.d > Math.max(2, Math.floor(g.length / 2))) return { text, start: -1, end: -1 };
  return { text: text.slice(0, best.s) + g + text.slice(best.e), start: best.s, end: best.e };
}

// ---- the PC's page list. `today` is the local date, YYYY-MM-DD; a page's day is the first 10 characters of `updated`
// (the server writes local time).
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayOf = (p: NotesPage) => p.updated.slice(0, 10);
const weekday = (day: string, style: "short" | "long") => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: style });
};
const gapsOf = (p: NotesPage) => (p.check?.state === "done" ? p.check.gaps : 0);

/** Today's pages, then the rest of the week, each newest first. */
export function shelf(pages: NotesPage[], today: string): { today: NotesPage[]; week: NotesPage[] } {
  const sorted = [...pages].sort((a, b) => b.updated.localeCompare(a.updated) || a.idx - b.idx);
  return { today: sorted.filter((p) => dayOf(p) === today), week: sorted.filter((p) => dayOf(p) !== today) };
}

/** The page My notes opens on: today's first page with gaps, else the newest. */
export function firstPage(pages: NotesPage[], today: string): string | null {
  const s = shelf(pages, today);
  return (s.today.find((p) => gapsOf(p) > 0) ?? s.today[0] ?? s.week[0])?.page_id ?? null;
}

/** The rail badge: how many of today's pages have gaps. */
export const newGaps = (pages: NotesPage[], today: string) => pages.filter((p) => dayOf(p) === today && gapsOf(p) > 0).length;

/** One row of the list: the topic (or the notebook until it is checked), where it is from, and its gaps. */
export function rowLabel(p: NotesPage, today: string): { name: string; sub: string; gaps: string } {
  const short = p.short || p.subject || "No subject";
  const k = gapsOf(p);
  return { name: p.check?.topic || p.notebook, sub: dayOf(p) === today ? `${short}, page ${p.idx}` : `${short}, ${weekday(dayOf(p), "short")}`, gaps: k ? `${k} gap${k === 1 ? "" : "s"}` : "" };
}

/** The line over the headline: `{Subject}, today in school` or `{Subject}, {weekday}`. */
export function eyebrow(p: NotesPage | null, today: string): string {
  if (!p) return "From your iPad notebooks";
  const s = p.subject || p.notebook;
  return dayOf(p) === today ? `${s}, today in school` : `${s}, ${weekday(dayOf(p), "long")}`;
}
