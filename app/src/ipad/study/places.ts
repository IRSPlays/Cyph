/* The Study tabs, in the order he asked for (2026-12-15), and when answering a question takes the whole screen. */
export type Place = "today" | "questions" | "weak" | "notes" | "cyphnotes" | "notebooks" | "boards";
export const PLACES: [Place, string][] = [
  ["today", "Today"], ["questions", "Questions"], ["weak", "Weak spots"],
  ["notes", "My notes"], ["cyphnotes", "Cyph's notes"], ["notebooks", "Notebooks"], ["boards", "Boards"],
];

/** While a session is open on the Questions tab, everything but the question is hidden: sidebar, tabs, Cyph's line. */
export const questionFocus = (view: string, state: string | undefined) => view === "questions" && state === "open";
