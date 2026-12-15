/** Pure helpers for the v3 study UI, shared by PC, phone and iPad. No React, no window. */
import type { Alarm } from "./native";
import type { Budget, MissionStep, Nudge, StudyNow } from "./types";

const WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const count = (n: number) => (n <= 10 ? WORDS[n] : String(n));

/** What Today's hero says. cta null means there is nothing to start, and empty says what to do instead. */
export function missionCopy(n: StudyNow): { title: string; why: string; cta: string | null; empty: string | null } {
  if (n.state === "empty") return { title: "Nothing to study yet", why: n.headline, cta: null, empty: "Add one page of notes and I'll build tonight's plan." };
  if (n.state === "idle") return { title: "All clear tonight", why: n.headline, cta: null, empty: "Nothing is due and nothing is weak. Add notes when you have new ones." };
  const k = n.steps.length;
  const title = `${count(k)} thing${k === 1 ? "" : "s"}, ${n.minutes} minute${n.minutes === 1 ? "" : "s"}`;
  const why = n.headline || n.steps[0]?.sub || "";
  if (n.state === "open") return { title, why, cta: "Carry on", empty: null };
  if (n.state === "done") return { title: "Done for today", why, cta: k ? "Do a bit more" : null, empty: null };
  return { title, why, cta: `Start · ${n.minutes} min`, empty: null };
}

/** Where a released drag on a draft card goes: far enough or fast enough to the right keeps it, to the left bins it. */
export function swipe(dx: number, vx: number, width: number): "keep" | "bin" | "back" {
  const far = Math.abs(dx) > 0.35 * width;
  const fast = Math.abs(vx) > 0.6;
  if (!far && !fast) return "back";
  const dir = fast && !far ? vx : dx;
  return dir > 0 ? "keep" : "bin";
}

/** Days until a card comes back, short: "<1d", "6d", "3w", "2mo", "1y". */
export function fmtInterval(days: number): string {
  if (days < 1) return "today";
  if (days < 14) return `${Math.round(days)}d`;
  if (days < 60) return `${Math.round(days / 7)}w`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${Math.round(days / 365)}y`;
}

/** On the phone, steps that need the desk are shown as "Then, tonight". */
/** What the phone's START asks the server for: always the mission as a session (so the daily new-card cap, "Only 10 min" and
 *  "done" all hold), or more once today's is done. It never opens the raw due deck. */
type MatchTopic = { id: string; name: string; code?: string | null };
/** Same rule as the server's is_syllabus: a code that is not empty, not Unfiled and not one of his own ("u."). */
const isSyllabus = (code?: string | null) => !!code && code !== "unfiled" && !code.startsWith("u.");
/** What an old topic can be matched onto: the subject's syllabus topics, upper then lower sec (marked), never itself. The server
 *  refuses anything else with 422, so free-text, own and Unfiled topics are never offered. */
export const matchOptions = (sub: { upper?: MatchTopic[]; lower?: MatchTopic[] } | undefined, selfId: string): { id: string; name: string }[] => [
  ...(sub?.upper ?? []).filter((t) => isSyllabus(t.code) && t.id !== selfId).map((t) => ({ id: t.id, name: t.name })),
  ...(sub?.lower ?? []).filter((t) => isSyllabus(t.code) && t.id !== selfId).map((t) => ({ id: t.id, name: `${t.name} (lower sec)` })),
];

export const phoneStartKind = (state: StudyNow["state"]): "" | "more" => (state === "done" ? "more" : "");

/** On the phone, steps that need another device (the desk, or the iPad for handwriting) are shown as "Then, tonight". */
export function phoneNowAndLater(steps: MissionStep[]): { now: MissionStep[]; later: MissionStep[] } {
  return { now: steps.filter((s) => s.device === "any"), later: steps.filter((s) => s.device !== "any") };
}

/** Today's notes as a mission step, shown before the session's steps (it is not one of them): null when there are no pages
 *  today, or nothing is waiting to be checked and no gaps are left to write in. */
export function notesStep(n: StudyNow["notes"] | undefined): MissionStep | null {
  if (!n || n.pages === 0 || (n.unchecked === 0 && n.gaps === 0)) return null;
  const label = n.subjects.length === 1 ? `Check today's ${n.subjects[0]} notes` : "Check today's notes";
  const sub = n.gaps ? `${n.gaps} gap${n.gaps === 1 ? "" : "s"} to write in` : "Cyph reads them after school";
  return { kind: "notes", label, sub, min: 5, count: n.pages, device: "ipad" };
}

/** Plan reminders plus study nudges, as one list for the phone's scheduler: once per key, soonest first, at most 40. */
export function mergeAlarms(plan: Alarm[], study: Nudge[]): Alarm[] {
  const all = [...plan, ...study.map((n): Alarm => ({ key: n.key, at: new Date(n.at).getTime(), kind: "nudge", title: n.title, text: n.text, mood: "curious" }))];
  const seen = new Set<string>();
  return all.filter((a) => Number.isFinite(a.at) && !seen.has(a.key) && seen.add(a.key)).sort((a, b) => a.at - b.at).slice(0, 40);
}

/** A card he got wrong comes back five cards later, or last when fewer are left. `i` is the card he just answered. */
export function comeBack<T>(deck: T[], i: number): T[] {
  const at = Math.min(deck.length, i + 6);
  return [...deck.slice(0, at), deck[i], ...deck.slice(at)];
}

/** The end of a phone deck. A card that came back counts once. */
export function deckDone(deck: string[], missed: string[]): string {
  const n = new Set(deck).size;
  return n ? `Done for today. You knew ${n - new Set(missed).size} of ${n} card${n === 1 ? "" : "s"} first try.` : "No cards left today. The next ones come tomorrow.";
}

/** Today's cards under the mission on the PC and iPad: what is done, what is left, and what waits for another day. */
export const budgetLine = (b: Budget): string => {
  if (b.today_left === undefined) return oldBudgetLine(b);
  const done = b.today_done ?? 0;
  if (!b.today_left) return done ? `Cards done for today: ${done}` : "No cards today";
  return `Cards today: ${done} done, ${b.today_left} to go${b.new_left ? ` (${b.new_left} new)` : ""}, about ${b.minutes_left} min${b.later ? `. ${b.later} more wait for another day` : ""}`;
};

/** A server from before the daily list sends only these. */
const oldBudgetLine = (b: Budget): string =>
  `New cards today: ${b.new_today} / ${b.new_limit} · reviews ~${b.review_minutes} min · ${b.due} waiting${b.overdue ? `, ${b.overdue} overdue` : ""}`;

/** Receipt line for a Flow PDF import: pages sit in a notebook, ready for the Pencil or circle-to-card. */
export const flowLine = (pages: number): string =>
  pages === 1 ? "1 page in your notebook" : `${pages} pages in your notebook`;

/** Status toast when deleting a source: Flow notebooks stay behind when the import itself is removed. */
export const undoLine = (kept?: boolean): string =>
  kept ? "Removed the import. Your notebook stays." : "Removed it.";
