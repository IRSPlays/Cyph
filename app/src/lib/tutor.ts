/** The Tutor's small rules, shared by the phone and the iPad: what each step of his thinking is called, how the chats are
 *  listed, and what he has typed or photographed but not sent yet (kept while the app runs, so leaving a page loses nothing). */
import { useEffect, useSyncExternalStore } from "react";
import type { Pic } from "./types";
import { MAX_PICS } from "./pics";
import { tutorThread } from "./resources";
import { useResource } from "./store";
import type { BoardItem, TutorStep, TutorThread } from "./types";

export function stepLine(s: TutorStep, photo: boolean): string {
  const now = s.state === "now", what = photo ? "your photo" : "your question", n = s.n ?? 0;
  switch (s.k) {
    case "read": return `${now ? "Reading" : "Read"} ${what}`;
    case "solve": return `${now ? "Solving" : "Solved"} it myself first`;
    case "check": return n ? `${now ? "Checking" : "Checked"} your ${n === 1 ? "line" : `${n} lines`}` : `${now ? "Working" : "Worked"} out how to explain it`;
    case "again": return `${now ? "Looking" : "Looked"} at line ${n} again`;
  }
}

export interface ThreadGroup { name: string; items: TutorThread[] }
/** By subject, in the order the subjects were last used (the list comes newest first); chats with no subject go last. */
export function threadGroups(threads: TutorThread[]): ThreadGroup[] {
  const by = new Map<string, TutorThread[]>();
  for (const t of threads) by.set(t.subject, [...(by.get(t.subject) ?? []), t]);
  const none = by.get("");
  by.delete("");
  return [...[...by].map(([name, items]) => ({ name, items })), ...(none ? [{ name: "No subject", items: none }] : [])];
}

export const rowState = (t: TutorThread) => (t.state === "run" ? "Working on it" : t.state === "error" || t.state === "stopped" ? "Try again" : t.solved ? "Solved" : "Carry on");

/** Display maths as inline maths, so one line of working stays one line. */
export const flat = (s: string) => s.replace(/\$\$\s*([\s\S]+?)\s*\$\$/g, (_m, x: string) => `$${x}$`);

/* ---------- what he hasn't sent yet, per chat ("new" for a question not asked yet) */
export interface Draft { text: string; pics: Pic[]; /** what he is writing with the Pencil (iPad), until it is used */ ink?: BoardItem[] }
const NONE: Draft = { text: "", pics: [] };
const drafts = new Map<string, Draft>();
const subs = new Set<() => void>();
export const draftOf = (key: string) => drafts.get(key) ?? NONE;
export function setDraft(key: string, d: Partial<Draft>) {
  drafts.set(key, { ...draftOf(key), ...d });
  subs.forEach((f) => f());
}
/** False, and nothing added, when they don't all fit. */
export function addPics(key: string, pics: Pic[]): boolean {
  const all = [...draftOf(key).pics, ...pics];
  if (all.length > MAX_PICS) return false;
  setDraft(key, { pics: all });
  return true;
}
/** `was` has been sent: what he added while it was on its way stays. */
export function sentDraft(key: string, was: Draft) {
  const d = draftOf(key);
  setDraft(key, { text: d.text === was.text ? "" : d.text, pics: d.pics.filter((p) => !was.pics.includes(p)) });
}
export const useDraft = (key: string) => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => draftOf(key), () => draftOf(key));

const POLL_MS = 2000;
/** One chat, asked about again every two seconds while he is working on it. */
export function useTutorThread(id: string | null) {
  const r = tutorThread(id ?? "");
  const res = useResource(r), turns = res.data?.turns, run = turns?.[turns.length - 1]?.state === "run";
  useEffect(() => {
    if (!run) return;
    let dead = false, t: ReturnType<typeof setTimeout>;
    const next = () => { t = setTimeout(() => void r.refresh().then(() => { if (!dead) next(); }), POLL_MS); };
    next();
    return () => { dead = true; clearTimeout(t); };
  }, [run, r]);
  return { ...res, run };
}
