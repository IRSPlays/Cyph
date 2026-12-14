/** The iPad shelf (Notebooks and Boards in Study): notebooks and boards grouped by subject, then by topic; plus the small
 *  rules the Study page's motion and left bar follow. Pure, so they are tested without a DOM. */

export interface ShelfItem { id: string; subject_id: string | null; topic_id?: string; topic?: string; title: string; updated: string }
export interface ShelfSubject { id: string; name: string; color: string }
export interface ShelfTopic<T> { id: string; name: string; items: T[] }
export interface ShelfGroup<T> { subject: ShelfSubject | null; topics: ShelfTopic<T>[]; count: number }

/** Subjects in their own order (no subject last), topics A to Z with "no topic yet" last, newest first in each topic. */
export function shelfGroups<T extends ShelfItem>(items: T[], subjects: ShelfSubject[], subject?: string): ShelfGroup<T>[] {
  const keep = items.filter((i) => !subject || i.subject_id === subject);
  const order: (ShelfSubject | null)[] = [...subjects, null];
  const out: ShelfGroup<T>[] = [];
  for (const s of order) {
    const mine = keep.filter((i) => (s ? i.subject_id === s.id : !i.subject_id || !subjects.some((x) => x.id === i.subject_id)));
    if (!mine.length) continue;
    const byTopic = new Map<string, ShelfTopic<T>>();
    for (const i of mine) {
      const k = i.topic_id || "";
      if (!byTopic.has(k)) byTopic.set(k, { id: k, name: k ? i.topic || "" : "", items: [] });
      byTopic.get(k)!.items.push(i);
    }
    const topics = [...byTopic.values()].sort((a, b) => (!a.id ? 1 : !b.id ? -1 : a.name.localeCompare(b.name)));
    for (const t of topics) t.items.sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    out.push({ subject: s, topics, count: mine.length });
  }
  return out;
}

const SG = "Asia/Singapore";
const dayOf = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: SG });

/** "just now", "25 min ago", "5 h ago", "yesterday", "4 days ago", then the date ("2 Nov"). */
export function ago(iso: string, now = new Date()): string {
  if (!iso) return "";
  const t = new Date(iso);
  if (isNaN(t.getTime())) return "";
  const mins = Math.floor((now.getTime() - t.getTime()) / 60000);
  if (mins < 1) return "just now";
  const days = Math.round((Date.parse(dayOf(now)) - Date.parse(dayOf(t))) / 86400000);
  if (days <= 0) return mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return t.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: SG });
}

/** Which way the Study page slides when you change place: forward from the right, back from the left, else a fade. */
export function tabDir(from: string, to: string, order: string[]): "fwd" | "back" | "none" {
  const a = order.indexOf(from), b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return "none";
  return b > a ? "fwd" : "back";
}

/** The iPad's left bar folds to icons: while you answer questions (unless you opened it), or when you chose so. */
export function railCollapsed(s: { rail: boolean; focus: boolean; peek: boolean }): boolean {
  return s.focus ? !s.peek : s.rail;
}

/** Cyph's panel docks beside the page only in landscape, with pinning on, and never under a full-screen notebook or board. */
export function cyphPinned(o: { notebook: boolean; board: boolean; portrait: boolean; pin: boolean; focus?: boolean }): boolean {
  return o.pin && !o.notebook && !o.board && !o.portrait && !o.focus;
}
