/* Where everything in Study lives on the iPad: the same four places as the phone (docs/mockups/study3/tutor.html), each
   with its pages inside, and when answering a question takes the whole screen. */
export type Place = "today" | "tutor" | "notes" | "practice";
export type View = "today" | "debrief" | "tutor" | "ask" | "notes" | "cyphnotes" | "notebooks" | "boards" | "pages" | "library" | "inbox" | "questions" | "weak" | "cards" | "papers" | "notebook";

/** `views` are the pages a place shows as a second row; a place with one page has no second row. */
export const GROUPS: { k: Place; name: string; views: [View, string][] }[] = [
  { k: "today", name: "Today", views: [["today", "Today"]] },
  { k: "tutor", name: "Tutor", views: [["tutor", "Tutor"]] },
  { k: "notes", name: "Notes", views: [["notes", "My notes"], ["cyphnotes", "Cyph's notes"], ["notebooks", "Notebooks"], ["boards", "Boards"], ["pages", "All notes"], ["library", "Library"], ["inbox", "Inbox"]] },
  { k: "practice", name: "Practice", views: [["questions", "Questions"], ["weak", "Weak spots"], ["cards", "Cards"], ["papers", "Past papers"]] },
];
/** Every page in the order you would swipe through them. */
export const ORDER: string[] = GROUPS.flatMap((g) => g.views.map(([k]) => k));
/** Pages reached from inside a place, not from its row. */
const INSIDE: Record<string, Place> = { debrief: "today", ask: "tutor", notebook: "notes" };
export const placeOf = (v: View): Place => INSIDE[v] ?? GROUPS.find((g) => g.views.some(([k]) => k === v))?.k ?? "today";

// what pages were called before the four places
const OLD: Record<string, View> = { now: "today", board: "boards", practice: "papers" };
export const asView = (t: string | null): View | null => (t ? OLD[t] ?? (ORDER.includes(t) || t in INSIDE ? (t as View) : null) : null);

/** While a session is open on the Questions page, everything but the question is hidden: sidebar, tabs, Cyph's line. */
export const questionFocus = (view: string, state: string | undefined) => view === "questions" && state === "open";
