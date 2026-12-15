/* The small parts every iPad page is built from. Only data and logic come from ../lib (the same server, stores and API as
   the PC and the phone); every piece of UI here is the iPad's own. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import "katex/dist/katex.min.css";
import { renderRich } from "../lib/rich";
import type { Pic, Strength } from "../lib/types";

export const errText = (e: unknown) => (e as { detail?: string })?.detail ?? (e as Error)?.message ?? "That did not work";

/* ---------- icons (one stroke set, drawn for 24px) */
const PATHS: Record<string, string> = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  study: '<path d="M4 19l4-1 11-11a2.1 2.1 0 0 0-3-3L5 15l-1 4z"/><path d="M14 6l3 3"/>',
  memory: '<path d="M12 3a6 6 0 0 0-6 6c0 2 1 3.5 2 4.5V17h8v-3.5c1-1 2-2.5 2-4.5a6 6 0 0 0-6-6z"/><path d="M9 21h6"/>',
  arm: '<path d="M5 20h8M9 20v-5l6-6M15 9l3-3M13 4l4 0 3 3 0 4"/><circle cx="15" cy="9" r="1.6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z"/>',
  pen: '<path d="M4 20l4-1 11-11a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/>',
  hl: '<path d="M6 15l7-7 4 4-7 7H6z"/><path d="M4 21h8"/>',
  erase: '<path d="M8 20h12M5 15l8-8 6 6-6 6H9z"/>',
  lasso: '<path d="M12 5c-5 0-8 2-8 5s3 4 7 4 7-1 7-4-2-5-6-5z" stroke-dasharray="3 3"/><path d="M8 14c-1 2 0 4 2 5"/>',
  line: '<path d="M5 19L19 5"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  sticky: '<path d="M5 4h14v10l-6 6H5z"/><path d="M13 20v-6h6"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>',
  hand: '<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V5.5a1.5 1.5 0 0 1 3 0V14c0 4-3 7-6 7s-4-1-6-4l-2-4a1.5 1.5 0 0 1 2.5-1.5L8 14"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  photo: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  live: '<path d="M4 12h2l2-5 3 10 3-8 2 3h4"/>',
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  trash: '<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/>',
  pdf: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};
export function Icon({ k, size = 20 }: { k: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: PATHS[k] ?? "" }} />;
}

/* ---------- a segmented control whose green thumb slides to the choice */
export function Seg<T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const on = box.current?.querySelector<HTMLButtonElement>("button.on");
    if (on) setPos({ left: on.offsetLeft, width: on.offsetWidth });
  }, [value, items.length]);
  return (
    <div className="ip-seg" ref={box} role="tablist">
      <span className="ip-thumb" style={{ left: pos.left, width: pos.width }} />
      {items.map(([k, label]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{label}</button>)}
    </div>
  );
}

export function Toggle({ on, onClick, disabled, label }: { on: boolean; onClick: () => void; disabled?: boolean; label?: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={"ip-tg" + (on ? " on" : "")} onClick={onClick} />;
}

/** A floating sheet with a scrim. Tapping outside closes it. */
export function Sheet({ onClose, children, center = false }: { onClose: () => void; children: ReactNode; center?: boolean }) {
  return (
    <>
      <div className="ip-scrim" onClick={onClose} />
      <div className={"ip-sheet" + (center ? " center" : "")} role="dialog">{!center && <div className="ip-grab" />}{children}</div>
    </>
  );
}

/** Study text with maths and chemistry (KaTeX). renderRich escapes everything outside the maths, so this is safe to inject. */
export function Rich({ text, inline = false, className = "" }: { text: string; inline?: boolean; className?: string }) {
  const html = useMemo(() => {
    const h = renderRich(text);
    return inline ? h.replace(/^<p>|<\/p>$/g, "") : h;
  }, [text, inline]);
  const Tag = inline ? "span" : "div";
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** A failed load must not look like an empty list. */
export function Failed({ res }: { res: { error: string; data: unknown; refresh: () => Promise<void> } }) {
  if (!res.error || res.data) return null;
  return <div className="ip-err">Could not load: {res.error}<button className="ip-chip sm" onClick={() => void res.refresh()}>Try again</button></div>;
}

/** Destructive buttons ask twice: the first tap arms it for three seconds. */
export function useTwice(ms = 3000): [string, (key: string, act: () => void) => void] {
  const [armed, setArmed] = useState("");
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tap = (key: string, act: () => void) => {
    if (armed === key) { clearTimeout(t.current); setArmed(""); act(); return; }
    setArmed(key);
    clearTimeout(t.current);
    t.current = setTimeout(() => setArmed(""), ms);
  };
  return [armed, tap];
}

const WORD: Record<Strength, string> = { new: "not started", weak: "weak", okay: "okay", solid: "solid" };
export const Str = ({ s }: { s: Strength }) => <span className={"ip-str " + s}>{WORD[s]}</span>;

/** Changes the page with a View Transition where the browser has them (iPadOS 18+), else at once. */
export function transition(f: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (d.startViewTransition && !document.querySelector(".ip.calm")) d.startViewTransition(f);
  else f();
}

export const b64 = (f: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1]);
  r.onerror = () => no(new Error("Could not read that file."));
  r.readAsDataURL(f);
});

/* ---------- this iPad's own settings (not synced; the server keeps what must agree across devices) */
export interface IPadPrefs {
  /** keep Cyph docked beside the page in landscape instead of sliding over it */
  pin: boolean;
  /** Study keeps Cyph pinned beside the page unless he unpins him there */
  studyPin: boolean;
  /** the Apple Pencil touching any page opens the notebook */
  pencilStudy: boolean;
  /** almost no animation */
  calm: boolean;
  /** palm rejection: once a Pencil is used, fingers scroll instead of drawing */
  palm: boolean;
  /** the left bar folded to icons (landscape) */
  rail: boolean;
  /** show the Pencil diagnostics log in the corner */
  pendebug: boolean;
  /** a written question opens on a board (true) or for typing (false); not set until he first picks */
  qWrite?: boolean;
}
const KEY = "cyph.ipad";
const DEF: IPadPrefs = { pin: false, studyPin: true, pencilStudy: true, calm: false, palm: true, rail: false, pendebug: false };
let prefs: IPadPrefs = (() => { try { return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEF; } })();
const subs = new Set<() => void>();
export const useIPadPrefs = () => useSyncExternalStore((l) => (subs.add(l), () => void subs.delete(l)), () => prefs, () => prefs);
export function setIPadPrefs(p: Partial<IPadPrefs>) {
  prefs = { ...prefs, ...p };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode: in memory only */ }
  subs.forEach((s) => s());
}

/* ---------- Study answering questions: the left bar folds away while it is on, so the question gets the room */
let focus = false;
const fcsubs = new Set<() => void>();
export const studyFocus = () => focus;
export const onStudyFocus = (l: () => void) => (fcsubs.add(l), () => void fcsubs.delete(l));
export const useStudyFocus = () => useSyncExternalStore(onStudyFocus, studyFocus);
export function setStudyFocus(on: boolean) {
  if (focus === on) return;
  focus = on;
  fcsubs.forEach((s) => s());
}

/* ---------- the Cyph slide-over, openable from anywhere (a "+plan" chip, a quick ask, ⌘K) */
let over: { open: boolean; draft: string; pics: Pic[] } = { open: false, draft: "", pics: [] };
const osubs = new Set<() => void>();
export const useOver = () => useSyncExternalStore((l) => (osubs.add(l), () => void osubs.delete(l)), () => over);
/** `pics`: pictures to have ready in his message box (what was circled on a board). */
export const openCyph = (draft = "", pics: Pic[] = []) => { over = { open: true, draft, pics }; osubs.forEach((s) => s()); };
export const closeCyph = () => { over = { open: false, draft: "", pics: [] }; osubs.forEach((s) => s()); };

/* ---------- a full-screen board is open (Boards, or a question written out): Cyph unpins so he never covers its panel */
let boards = 0;
const bsubs = new Set<() => void>();
export const useFullBoard = () => useSyncExternalStore((l) => (bsubs.add(l), () => void bsubs.delete(l)), () => boards > 0, () => false);
/** Call from a full-screen board's effect; the returned function is its cleanup. */
export function holdFullBoard(): () => void {
  boards++;
  bsubs.forEach((s) => s());
  return () => { boards--; bsubs.forEach((s) => s()); };
}

/* ---------- the full-screen notebook, openable from anywhere (the Pencil, Study's My notes, the Notebook tool) */
/** `timer`: a blurt page opens with a countdown of that many minutes (none when null or missing). */
export interface NotebookAt { notebookId?: string; pageId?: string; subject?: string; timer?: number | null }
let nbAt: NotebookAt | null = null;
const nsubs = new Set<() => void>();
export const useNotebookAt = () => useSyncExternalStore((l) => (nsubs.add(l), () => void nsubs.delete(l)), () => nbAt);
export const openNotebook = (at: NotebookAt = {}) => { nbAt = { ...at }; nsubs.forEach((s) => s()); };
export const closeNotebook = () => { nbAt = null; nsubs.forEach((s) => s()); };
/** Ask Study to show a place (and, for "questions", a session just started). Study reads it when it mounts, or at once if
 *  it is already open. The caller switches to the Study page. */
export function studyHandoff(tab: string, session?: string) {
  try { sessionStorage.setItem("ip.study.tab", tab); if (session) sessionStorage.setItem("ip.study.sess", session); } catch { /* private mode */ }
  dispatchEvent(new Event("ip-study"));
}

/** Ask Study to open Ask Cyph on `subject` and send `seed` to him at once (a blurt's "Explain the gaps"). */
export function askHandoff(seed: string, subject?: string | null) {
  try { sessionStorage.setItem("ip.study.ask", JSON.stringify({ seed, subject: subject ?? null })); } catch { /* private mode */ }
  studyHandoff("ask");
}

/** Portrait: taller than wide. The side bar becomes a tab bar and Cyph cannot be pinned. */
export function usePortrait() {
  const q = () => innerHeight > innerWidth * 1.05;
  const [p, setP] = useState(q);
  useEffect(() => {
    const f = () => setP(q());
    addEventListener("resize", f);
    addEventListener("orientationchange", f);
    return () => { removeEventListener("resize", f); removeEventListener("orientationchange", f); };
  }, []);
  return p;
}
