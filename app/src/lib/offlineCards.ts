/** Offline card deck cache and review queue for Phone study mode. */
import type { DueCard } from "./types";

const CACHE_KEY = "cyph_cards_cache:";
const QUEUE_KEY = "cyph_cards_reviews";

export interface QueuedReview {
  cardId: string;
  rating: 1 | 2 | 3 | 4;
  at: number;
}

export function cacheDueCards(subject: string | undefined, cards: DueCard[]): void {
  try {
    localStorage.setItem(CACHE_KEY + (subject ?? "all"), JSON.stringify(cards));
  } catch {
    /* ignore */
  }
}

export function cachedDueCards(subject?: string): DueCard[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY + (subject ?? "all"));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function queueCardReview(cardId: string, rating: 1 | 2 | 3 | 4): void {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const list: QueuedReview[] = raw ? JSON.parse(raw) : [];
    list.push({ cardId, rating, at: Date.now() });
    localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function pendingCardReviews(): QueuedReview[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function flushCardReviews(send: (cardId: string, rating: 1 | 2 | 3 | 4) => Promise<unknown>): Promise<number> {
  const list = pendingCardReviews();
  if (!list.length) return 0;
  const rest: QueuedReview[] = [];
  let sent = 0;
  for (let i = 0; i < list.length; i++) {
    try {
      await send(list[i].cardId, list[i].rating);
      sent++;
    } catch {
      rest.push(...list.slice(i));
      break;
    }
  }
  try {
    if (rest.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(rest));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    /* ignore */
  }
  return sent;
}
