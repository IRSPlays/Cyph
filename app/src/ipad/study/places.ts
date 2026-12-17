/* Study on the iPad: every page has its own tab, in the order he asked for (2026-12-15), and the tools sit under "More tools".
   The phone's four places are the phone's only. Also: when answering a question takes the whole screen. */
export type View = "today" | "debrief" | "tutor" | "ask" | "notes" | "cyphnotes" | "notebooks" | "boards" | "pages" | "library" | "inbox" | "questions" | "weak" | "cards" | "papers" | "notebook";

export const PLACES: [View, string][] = [
  ["today", "Today"], ["tutor", "Tutor"], ["questions", "Questions"], ["weak", "Weak spots"],
  ["notes", "My notes"], ["cyphnotes", "Cyph's notes"], ["notebooks", "Notebooks"], ["boards", "Boards"],
];
export const TOOLS: [View, string][] = [
  ["cards", "Cards"], ["papers", "Past papers"], ["pages", "All notes"], ["library", "Library"], ["inbox", "Inbox"], ["debrief", "Debrief"], ["ask", "Ask Cyph"],
];
export const isTool = (v: View) => TOOLS.some(([k]) => k === v);
/** Every page in the order you would swipe through them. */
export const ORDER: string[] = [...PLACES, ...TOOLS].map(([k]) => k);

// what pages were called in older versions
const OLD: Record<string, View> = { now: "today", board: "boards", practice: "papers" };
export const asView = (t: string | null): View | null => (t ? OLD[t] ?? (ORDER.includes(t) || t === "notebook" ? (t as View) : null) : null);

/** While a session is open on the Questions page, everything but the question is hidden: sidebar, tabs, Cyph's line. */
export const questionFocus = (view: string, state: string | undefined) => view === "questions" && state === "open";

/** The small line above a Study heading: his subject, or "Study"; nothing when no subject is picked (his ask, 18 Dec 2026). */
export const eyebrow = (subjected: boolean, subject: string | undefined): string => (subjected ? subject ?? "" : "Study");
