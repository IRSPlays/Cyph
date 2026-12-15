/* The phone's own building blocks (mockups/phone.html). Data and logic come from ../lib, the same server and stores as the
   PC and the iPad; every piece of UI here is the phone's. */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { renderRich } from "../lib/rich";

export const errText = (e: unknown) => (e as { detail?: string })?.detail ?? (e as Error)?.message ?? "That did not work";

/* ---------- icons: one stroke set at 24px */
const P: Record<string, string> = {
  today: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  plan: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  study: '<path d="M4 19l4-1 11-11a2.1 2.1 0 0 0-3-3L5 15l-1 4z"/><path d="M14 6l3 3"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  memory: '<path d="M12 3a6 6 0 0 0-6 6c0 2 1 3.5 2 4.5V17h8v-3.5c1-1 2-2.5 2-4.5a6 6 0 0 0-6-6z"/><path d="M9 21h6"/>',
  arm: '<path d="M5 20h8M9 20v-5l6-6M15 9l3-3M13 4h4l3 3v4"/><circle cx="15" cy="9" r="1.6"/>',
  widgets: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="18" height="8" rx="2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micoff: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  call: '<path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/>',
  wave: '<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/>',
  speaker: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
  min: '<path d="M6 9l6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  dots: '<circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/>',
  edit: '<path d="M4 20l4-1 11-11a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/>',
  trash: '<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/>',
  cards: '<rect x="3" y="6" width="14" height="14" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v12"/>',
  practice: '<path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
  tutor: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M7 9v5c0 1.5 2.5 3 5 3s5-1.5 5-3V9"/>',
  notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  ink: '<path d="M3 21c3 0 4-2 6-2s3 2 6 2 4-2 6-2"/><path d="M14 4l5 5-8 8H6v-5z"/>',
  board: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21l4-4 4 4"/>',
  library: '<path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l4 1-3 14-4-1z"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 3h6l1-3h5"/>',
  ask: '<path d="M4 5h16v11H9l-5 4z"/><path d="M10 9a2 2 0 1 1 2 2v1M12 14h0"/>',
  debrief: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
  play: '<path d="M7 5v14l12-7z"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  moon: '<path d="M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z"/>',
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  hand: '<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V5.5a1.5 1.5 0 0 1 3 0V14c0 4-3 7-6 7s-4-1-6-4l-2-4a1.5 1.5 0 0 1 2.5-1.5L8 14"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
};
export function I({ k, s = 22 }: { k: string; s?: number }) {
  return <svg className="i" width={s} height={s} viewBox="0 0 24 24" aria-hidden dangerouslySetInnerHTML={{ __html: P[k] ?? "" }} />;
}

/* ---------- navigation: a stack of screens on top of the four tabs. Android's back button pops it. */
export type Tab = "today" | "plan" | "study" | "more";
export type Screen =
  | { k: Tab }
  | { k: "chat" }
  | { k: "memory" | "arm" | "widgets" | "settings" | "alerts" }
  | { k: "tool"; tool: string; subject?: string; note?: string }
  | { k: "tutor"; id?: string }
  | { k: "board"; id: string }
  | { k: "cards3"; subject?: string };
type Nav = { stack: Screen[]; dir: 1 | -1 };
const firstTab = (): Tab => {
  const k = location.hash.replace(/^#\/?/, "").split(/[?/]/)[0];
  return (["today", "plan", "study", "more"] as string[]).includes(k) ? (k as Tab) : k === "calendar" ? "plan" : "today";
};
let nav: Nav = { stack: [{ k: firstTab() }], dir: 1 };
const nsubs = new Set<() => void>();
const emit = () => nsubs.forEach((s) => s());
export const useNav = () => useSyncExternalStore((l) => (nsubs.add(l), () => void nsubs.delete(l)), () => nav);
export const top = () => nav.stack[nav.stack.length - 1];
export function tab(t: Tab) {
  nav = { stack: [{ k: t }], dir: 1 };
  history.replaceState(null, "", "#/" + t);
  emit();
}
export function push(s: Screen) {
  nav = { stack: [...nav.stack, s], dir: 1 };
  history.pushState({ d: nav.stack.length }, "");
  emit();
}
/** The same screen, showing something else: Back still goes where it did. */
export function swap(s: Screen) {
  nav = { stack: [...nav.stack.slice(0, -1), s], dir: 1 };
  emit();
}
export function back() {
  if (nav.stack.length > 1) history.back();
}
let sheets = 0;          // open sheets: Back closes the sheet, not the screen under it
let swallow = 0;         // history.back() calls made only to drop a closed sheet's entry
addEventListener("popstate", () => {
  if (swallow > 0) return void swallow--;
  if (sheets > 0) return;
  if (nav.stack.length <= 1) return;
  nav = { stack: nav.stack.slice(0, -1), dir: -1 };
  emit();
});

/* ---------- the snackbar: one line, maybe one action (Undo). Replaces the last one. */
type Snack = { id: number; text: string; act?: string; run?: () => void };
let snack: Snack | null = null;
let sid = 0;
let stimer: ReturnType<typeof setTimeout> | undefined;
const ssubs = new Set<() => void>();
export const useSnack = () => useSyncExternalStore((l) => (ssubs.add(l), () => void ssubs.delete(l)), () => snack);
export function say(text: string, act?: string, run?: () => void, ms = act ? 5000 : 2600) {
  snack = { id: ++sid, text, act, run };
  ssubs.forEach((s) => s());
  clearTimeout(stimer);
  stimer = setTimeout(() => { snack = null; ssubs.forEach((s) => s()); }, ms);
}
export const dropSnack = () => { clearTimeout(stimer); snack = null; ssubs.forEach((s) => s()); };

/* ---------- a bottom sheet. Tapping the scrim or Back closes it. */
export function Sheet({ open, onClose, children, title }: { open: boolean; onClose: () => void; children: ReactNode; title?: ReactNode }) {
  const [shown, setShown] = useState(open);
  useLayoutEffect(() => { if (open) setShown(true); }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    history.pushState({ sheet: 1 }, "");
    sheets++;
    let closedByBack = false;
    const f = () => { if (swallow > 0) return; closedByBack = true; onClose(); };
    addEventListener("popstate", f, { once: true });
    return () => {
      sheets--;
      removeEventListener("popstate", f);
      if (!closedByBack && history.state?.sheet) { swallow++; history.back(); }
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown && !open) return null;
  return (
    <>
      <div className={"scrim" + (open ? " on" : "")} onClick={onClose} />
      <div className={"sheet" + (open ? " on" : "")} role="dialog" aria-modal="true" onTransitionEnd={() => !open && setShown(false)}>
        {title && <h3>{title}</h3>}
        {children}
      </div>
    </>
  );
}

/* ---------- segmented control with a sliding thumb */
export function Seg<T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 3, width: 0 });
  useLayoutEffect(() => {
    const on = box.current?.querySelector<HTMLButtonElement>("button.on");
    if (on) setPos({ left: on.offsetLeft, width: on.offsetWidth });
  }, [value, items.length]);
  return (
    <div className="seg" ref={box} role="tablist">
      <span className="th" style={{ left: pos.left, width: pos.width }} />
      {items.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

export function Tog({ on, onClick, disabled, label }: { on: boolean; onClick: () => void; disabled?: boolean; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={"tog" + (on ? " on" : "")} onClick={onClick} />;
}

/** A sub-screen's top bar: back, a title, and whatever buttons go on the right. */
export function Bar({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="ab sm">
      <button className="ib" aria-label="Back" onClick={back}><I k="back" /></button>
      <h1>{sub && <small>{sub}</small>}{title}</h1>
      {children}
    </header>
  );
}

/** A tab's top bar: a small line, then a big serif title. */
export function Head({ small, children, right, backBtn }: { small: ReactNode; children: ReactNode; right?: ReactNode; backBtn?: boolean }) {
  return (
    <header className="ab">
      {backBtn && <button className="ib" style={{ alignSelf: "flex-start", marginTop: 2 }} aria-label="Back" onClick={back}><I k="back" /></button>}
      <h1><small>{small}</small>{children}</h1>
      {right}
    </header>
  );
}

/** A failed load must not look like an empty list. */
export function Failed({ error, retry }: { error: string; retry: () => void }) {
  if (!error) return null;
  return <div className="err">Could not load: {error}<button className="pbtn sm" onClick={retry}>Try again</button></div>;
}

export const partOfDay = (m: number) => (m < 5 * 60 ? "night" : m < 12 * 60 ? "morning" : m < 17 * 60 ? "afternoon" : m < 21 * 60 ? "evening" : "night");

/** Text with maths and chemistry (KaTeX). renderRich escapes everything outside the maths, so this is safe to inject. */
export function Rich({ text, inline = false }: { text: string; inline?: boolean }) {
  const html = useMemo(() => { const h = renderRich(text); return inline ? h.replace(/^<p>|<\/p>$/g, "") : h; }, [text, inline]);
  return inline ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <div dangerouslySetInnerHTML={{ __html: html }} />;
}
