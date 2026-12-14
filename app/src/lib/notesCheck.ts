/** Notes check helpers, free of the DOM so they can be tested: where Cyph's marks sit on a page, and what he says about it. */
import { MARGIN_X, PAGE_H, PAGE_W } from "./ink";
import { matchOptions } from "./study3";
import type { CheckMissing, CheckState, CheckSummary, InkStroke, NotesPage, PageCheck, StudyNotebook } from "./types";

export const QUIET = "Quiet in class. I'll check after school.";

const GAP_H = 84;
const GAP_SPACE = 12;

/** A check that finished but could read nothing on the page: never praise, never a "0 of 8". */
export const unreadable = (c: Pick<PageCheck, "state" | "lines" | "missing">) => c.state === "done" && c.lines.length === 0 && c.missing.length === 0;
const UNREADABLE = "I couldn't make out any of this page. Write a bit bigger, or check it again.";
const UNREADABLE_BLURT = { text: "I couldn't make out any of that page. Write a bit bigger, then press Done again.", mood: "confused", replies: ["Try again", "Not now"] };

export const coverageLine = (c: PageCheck): string =>
  c.state === "done" && c.total > 0 && !unreadable(c) ? `Covered ${c.covered} of ${c.total} syllabus points` : "";

export interface Layout {
  ticks: { y: number; kind: "ok" | "unsure" | "wrong"; n: number }[];
  gaps: { i: number; y: number; h: number; text: string }[];
  overflow: CheckMissing[];
  /** Where each line's mark (a wrong line's fix, an unsure line's "did you mean" chip) sits; only when sizes are given. */
  marks: { n: number; x: number; y: number; w: number; h: number }[];
}

/** Each stroke's bounds in page units, padded by half its width (what the marks must keep off). */
export const inkBoxes = (strokes: InkStroke[]): [number, number, number, number][] => strokes.filter((st) => st.pts.length).map((st) => {
  const xs = st.pts.map((p) => p[0]), ys = st.pts.map((p) => p[1]), h = (st.w ?? 0) / 2;
  return [Math.min(...xs) - h, Math.min(...ys) - h, Math.max(...xs) + h, Math.max(...ys) + h];
});

/** Ticks sit at each line's vertical centre in the left margin; missing points become boxes stacked under the lowest line,
 *  and under any of his ink (`ink`, from inkBoxes) that no line covers, so a box never lands on his writing. */
export function layoutMarks(c: PageCheck, pageH = PAGE_H, ink: [number, number, number, number][] = [],
  size?: (l: PageCheck["lines"][number]) => { w: number; h: number } | null): Layout {
  const ticks: Layout["ticks"] = [];
  for (const l of c.lines) if (l.mark !== "none") ticks.push({ y: (l.box[1] + l.box[3]) / 2, kind: l.mark, n: l.n });
  // the marks go first, beside their own lines: a wrong line's fix is measured from its ring's edge, and its own ring is
  // left out of what it must avoid (every other line, ring, bit of ink and earlier mark stays in). The gap boxes then
  // start under all of it, so a fix under the last line never gets pushed below them.
  const marks: Layout["marks"] = [];
  const rings = new Map(c.lines.filter((l) => l.mark === "wrong").map((l) => { const r = ringBox(l.box); return [l.n, [r.x, r.y, r.x + r.w, r.y + r.h] as Box]; }));
  let low = 0;
  for (const r of rings.values()) low = Math.max(low, r[3]);
  if (size) {
    const avoid: Box[] = [...c.lines.map((l) => l.box), ...ink];
    for (const l of c.lines) {
      const sz = (l.mark === "wrong" && l.fix) || (l.mark === "unsure" && l.guess) ? size(l) : null;
      if (!sz) continue;
      const own = rings.get(l.n);
      const others = [...rings].filter(([n]) => n !== l.n).map(([, r]) => r);
      const at = placeMark(own ?? l.box, sz.w, sz.h, [...avoid, ...others], PAGE_W, pageH);
      marks.push({ n: l.n, x: at.x, y: at.y, w: sz.w, h: sz.h });
      avoid.push([at.x, at.y, at.x + sz.w, at.y + sz.h]);           // two marks never land on each other either
      low = Math.max(low, at.y + sz.h);
    }
  }
  const gaps: Layout["gaps"] = [];
  const overflow: CheckMissing[] = [];
  let y = Math.max(0, ...c.lines.map((l) => l.box[3]), ...ink.map((b) => b[3]), low) + 20;
  c.missing.forEach((m, k) => {
    if (y + GAP_H > pageH - 40) { overflow.push(m); return; }
    const text = `Missing: ${m.point}${m.slide == null ? "" : ` (Slide ${m.slide})`}.${k === 0 ? " Write it in here." : ""}`;
    gaps.push({ i: m.i, y, h: GAP_H, text });
    y += GAP_H + GAP_SPACE;
  });
  return { ticks, gaps, overflow, marks };
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** What Cyph says about a checked page. `mood` is the name of an existing Cyph mood. */
/** `hot` (the skipped points) and `bold` (the guess) are substrings of `lines` to stress, as in v3-notes. */
export function checkLine(c: PageCheck, device: "ipad" | "pc" | "phone"): { lines: string[]; mood: string; replies: string[]; hot?: string[]; bold?: string[] } {
  if (c.state === "needs_topic") return { lines: ["I can't tell which topic this page is. Pick it and I'll check."], mood: "curious", replies: ["Pick the topic"] };
  if (c.state === "needs_subject") return { lines: ["Which subject is this notebook?"], mood: "curious", replies: ["Pick the subject"] };
  if (c.state === "failed") return { lines: ["I couldn't read that page just now."], mood: "confused", replies: ["Try again"] };
  if (c.state === "reading" || c.state === "queued") return { lines: ["Reading your page…"], mood: "think", replies: [] };
  if (c.state !== "done" || c.total <= 0) return { lines: [], mood: "rest", replies: [] };
  if (unreadable(c)) return { lines: [UNREADABLE], mood: "confused", replies: ["Try again", "Not now"] };

  const k = c.missing.length;
  if (k === 0) return { lines: [`All ${c.total} points are in your notes. Nice.`], mood: "proud", replies: ["Test me"] };

  const u = c.lines.find((l) => l.mark === "unsure" && l.guess);
  const s = k === 1 ? "" : "s";
  if (device === "phone") return { lines: [`Your ${c.short} notes skipped ${k} thing${s}.`], mood: "curious", replies: [] };
  if (device === "ipad") {
    const lines = [`${c.covered} of ${c.total} covered, nice. Write the ${k} red box${k === 1 ? "" : "es"} in your own words, since that's how you remember them.`];
    if (u) lines.push(`Line ${u.n}: did you mean "${u.guess}"? Then I'll test you.`);
    return { lines, mood: "curious", replies: [...(u ? [`Yes, ${u.guess}`] : []), "Test me", "Explain the gaps"], bold: u ? [u.guess] : [] };
  }
  let t = c.solid.length ? `${cap(c.solid[0].point)} is solid. But you skipped ` : "You skipped ";
  t += c.missing.map((m) => m.point).join(" and ") + ".";
  if (c.missing.every((m) => m.slide != null)) t += k === 2 ? " Both are on your teacher's slides." : k > 2 ? " They're on your teacher's slides." : " It's on your teacher's slides.";
  if (u) t += ` Also, line ${u.n}: did you write "${u.guess}"?`;
  return { lines: [t], mood: "curious", replies: [...(u ? [`Yes, ${u.guess}`] : []), `Questions on the ${k} gap${s}`, "Explain the gaps to me"],
    hot: c.missing.map((m) => m.point), bold: u ? [u.guess] : [] };
}

/** What the iPad notebook shows over a page: "reading" while its check is queued or running, "marks" once it is done (in
 *  class too: a page already checked keeps its marks), "quiet" in class for a page not checked yet (only the quiet chip),
 *  and "plain" otherwise. */
export function nbMode(check: Pick<CheckSummary, "state"> | null, quiet: boolean): "quiet" | "marks" | "plain" | "reading" {
  const s = check?.state;
  if (s === "queued" || s === "reading") return "reading";
  if (s === "done") return "marks";
  return quiet ? "quiet" : "plain";
}

export type ReplyAction = "confirm" | "test" | "explain" | "queue" | "pick" | "fix" | "hint";
/** What one of Cyph's notes-check reply labels does, so every device maps them the same way. */
export function replyAction(label: string): ReplyAction | null {
  if (/^Yes, \S/.test(label)) return "confirm";
  if (/^Questions on the \d+ gaps?$/.test(label) || label === "Test me") return "test";
  if (label === "Explain the gaps" || label === "Explain the gaps to me") return "explain";
  if (label === "Try again") return "queue";
  if (label === "Pick the topic" || label === "Pick the subject") return "pick";
  if (/^Fix line \d+$/.test(label)) return "fix";          // a dissected answer (lib/mistakes.ts replyLabel)
  if (label === "Hint") return "hint";
  if (label === "Explain it") return "explain";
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

type Box = [number, number, number, number];
const overlaps = (x: number, y: number, w: number, h: number, b: Box) => x < b[2] && x + w > b[0] && y < b[3] && y + h > b[1];

/** Where a w×h mark (a "did you mean" chip, a "fix") goes for the line `at`, in page units (top-left). It never covers a
 *  line's ink or another mark (`avoid`, which should hold every line box and gap box): right of the line if it fits, else in
 *  the space above it, else below it, else at the page's right edge, else the first free strip further down the page. */
export function placeMark(at: Box, w: number, h: number, avoid: Box[], pageW = PAGE_W, pageH = PAGE_H): { x: number; y: number } {
  const cy = (at[1] + at[3]) / 2;
  const fitX = (x: number) => Math.max(MARGIN_X + 8, Math.min(x, pageW - w - 8));
  const free = (x: number, y: number) => x >= MARGIN_X && x + w <= pageW && y >= 0 && y + h <= pageH && !avoid.some((b) => overlaps(x, y, w, h, b));
  const tries: [number, number][] = [[at[2] + 16, cy - h / 2], [fitX(at[0]), at[1] - h - 4], [fitX(at[0]), at[3] + 4], [pageW - w - 8, cy - h / 2]];
  for (const [x, y] of tries) if (free(x, y)) return { x, y };
  for (let y = at[3] + 4; y + h <= pageH; y += 6) if (free(fitX(at[0]), y)) return { x: fitX(at[0]), y };
  for (let y = at[1] - h - 4; y >= 0; y -= 6) if (free(fitX(at[0]), y)) return { x: fitX(at[0]), y };
  return { x: fitX(at[0]), y: pageH - h - 4 };
}

/** The size, in page units, of a one-line mark of `chars` monospace characters whose CSS font is `max(floorPx, cqw)` on a page
 *  drawn `pxW` CSS pixels wide (0 = not measured yet). Padding and border are included (about 6 page units each way). */
export function markBox(chars: number, pxW: number, cqw: number, floorPx: number): { w: number; h: number } {
  const px = pxW > 0 ? pxW : PAGE_W;
  const font = (Math.max(floorPx, (cqw / 100) * px) * PAGE_W) / px;
  return { w: chars * 0.62 * font + 2 * cqw * 10 + 6, h: font * 1.4 + 12 };
}

/** The fonts of the "did you mean" chip and the fix, as their CSS `max(floor px, cqw)`. */
export const CHIP = { cqw: 1.9, floor: 10 }, FIX = { cqw: 4, floor: 13 };
/** The one layout of a checked page drawn `px` CSS pixels wide over his ink: the page's ticks, marks and gap boxes and the
 *  "Also missing" list all come from it, so every missing point shows exactly once. */
export function checkLayout(c: PageCheck, px: number, ink: Box[] = []): Layout {
  return layoutMarks(c, PAGE_H, ink, (l) => l.mark === "wrong" ? markBox(l.fix.length, px, FIX.cqw, FIX.floor)
    : markBox(`did you mean ${l.guess}?`.length, px, CHIP.cqw, CHIP.floor));
}

/** Every line Cyph says in the notebook offers 2 or 3 replies: a shorter list is padded with ones that just dismiss him. */
export function padReplies(labels: string[]): string[] {
  if (!labels.length) return ["Okay", "Not now"];
  if (labels.length === 1) return [labels[0], labels[0] === "Not now" ? "Okay" : "Not now"];
  return labels.slice(0, 3);
}

/** Leaving page `id`: check it after school if he wrote on it or it changed since its check. `snap` is the state last
 *  seen for a page; it only counts when it is this page's (never the page he is moving to). */
export function leaveCheck(id: string, dirty: Set<string>, snap: { id: string; quiet: boolean; changed: boolean }): boolean {
  if (snap.quiet) return false;
  return dirty.has(id) || (snap.id === id && snap.changed);
}

// ---- blurting: he writes everything he remembers about a topic on a blank page, and the same check marks it

export const BLURT_REPLIES = ["Sort the cards", "Explain the gaps", "Blurt again"];
/** What Cyph says about a marked blurt page: how much came from memory, and how many lines were wrong (fixed beside them). */
export function blurtLine(c: PageCheck): { text: string; mood: string; replies: string[] } {
  if (unreadable(c)) return { ...UNREADABLE_BLURT, replies: [...UNREADABLE_BLURT.replies] };
  const wrong = c.lines.filter((l) => l.mark === "wrong").length;
  let text = `You got ${c.solid.length} of ${c.total} from memory.`;
  if (wrong) text += ` ${wrong} wrong, fixed beside your writing.`;
  const mood = c.total && c.solid.length / c.total >= 0.75 && !wrong ? "proud" : "curious";
  return { text, mood, replies: [...BLURT_REPLIES] };
}

/** The blurt timer never ends the session: at zero it asks him to finish his line. */
export const TIME_UP = "Time. Finish your line, then press Done.";
/** Seconds left as m:ss, or TIME_UP once it runs out. */
export function blurtClock(left: number): string {
  if (left <= 0) return TIME_UP;
  const s = Math.ceil(left);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** What Cyph says on a blurt page whose check did not mark it; null when blurtLine (or "Reading your page…") covers it. */
export function blurtSays(state: CheckState, inked = false, read = -1): { text: string; mood: string; replies: string[] } | null {
  if (state === "done" && read === 0) return { ...UNREADABLE_BLURT, replies: [...UNREADABLE_BLURT.replies] };
  if (state === "failed") return { text: "I couldn't read that page.", mood: "confused", replies: ["Try again", "Not now"] };
  if (state === "empty" && !inked) return { text: "Nothing on the page yet.", mood: "curious", replies: ["Keep writing", "Not now"] };
  return null;
}

/** The notebook to open: the one asked for, else the newest of the subject, else the newest of all. With no id the
 *  "Blurts" notebook is skipped: blurt pages open only on purpose. */
export function pickNotebook(nbs: StudyNotebook[], id?: string, subject?: string): StudyNotebook | undefined {
  const byId = id ? nbs.find((n) => n.id === id) : undefined;
  if (byId) return byId;
  const newest = nbs.filter((n) => n.title !== "Blurts").sort((a, b) => b.updated.localeCompare(a.updated));
  return (subject ? newest.find((n) => n.subject_id === subject) : undefined) ?? newest[0];
}

type PickSub = { id: string; upper?: { id: string; name: string; code?: string | null }[]; lower?: { id: string; name: string; code?: string | null }[] };
/** The start sheet's first subject and topic: a preset topic counts only if it is on a subject's syllabus (then that is the
 *  subject); else no topic, on the given subject if it has syllabus topics, else the first that does. */
export function blurtPick(subs: PickSub[], subject?: string, topic?: string): { sid: string; tid: string } {
  const withTopics = subs.filter((s) => matchOptions(s, "").length);
  const home = topic ? withTopics.find((s) => matchOptions(s, "").some((o) => o.id === topic)) : undefined;
  if (home) return { sid: home.id, tid: topic! };
  return { sid: (withTopics.find((s) => s.id === subject) ?? withTopics[0])?.id ?? "", tid: "" };
}

/** The red ring round a wrong line, in page units: a rounded rectangle (corner radius r) that holds the whole line box,
 *  corners included, so a slanted stroke never pokes through it, and that stays right of the margin where the ticks sit.
 *  Where the margin leaves little room on the left, the ring grows taller instead so the corners still fit. */
export function ringBox(b: [number, number, number, number]): { x: number; y: number; w: number; h: number; r: number } {
  const r = 12;
  const left = Math.max(0, Math.min(r, b[0] - MARGIN_X));
  const q = Math.max(6, r - Math.sqrt(r * r - (r - left) * (r - left)));
  return { x: b[0] - left, y: b[1] - q, w: b[2] - b[0] + left + r, h: b[3] - b[1] + 2 * q, r };
}
