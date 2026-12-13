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
  if (days < 1) return "<1d";
  if (days < 14) return `${Math.round(days)}d`;
  if (days < 60) return `${Math.round(days / 7)}w`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${Math.round(days / 365)}y`;
}

/** On the phone, steps that need the desk are shown as "Then, tonight". */
export function phoneNowAndLater(steps: MissionStep[]): { now: MissionStep[]; later: MissionStep[] } {
  return { now: steps.filter((s) => s.device !== "desk"), later: steps.filter((s) => s.device === "desk") };
}

/** Plan reminders plus study nudges, as one list for the phone's scheduler: once per key, soonest first, at most 40. */
export function mergeAlarms(plan: Alarm[], study: Nudge[]): Alarm[] {
  const all = [...plan, ...study.map((n): Alarm => ({ key: n.key, at: new Date(n.at).getTime(), kind: "nudge", title: n.title, text: n.text, mood: "curious" }))];
  const seen = new Set<string>();
  return all.filter((a) => Number.isFinite(a.at) && !seen.has(a.key) && seen.add(a.key)).sort((a, b) => a.at - b.at).slice(0, 40);
}

/** The card budget under Today on the PC and iPad: today's new cards against the cap, review time, and the whole backlog. */
export const budgetLine = (b: Budget): string =>
  `New cards today: ${b.new_today} / ${b.new_limit} · reviews ~${b.review_minutes} min · ${b.due} waiting${b.overdue ? `, ${b.overdue} overdue` : ""}`;
