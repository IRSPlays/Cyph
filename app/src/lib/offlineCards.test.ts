import { beforeEach, describe, expect, it, vi } from "vitest";
import { cacheDueCards, cachedDueCards, flushCardReviews, pendingCardReviews, queueCardReview } from "./offlineCards";
import type { DueCard } from "./types";

describe("offlineCards", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });

  it("caches due cards per subject and reads them back offline", () => {
    const c = { id: "c1", front: "Q", back: "A" } as DueCard;
    cacheDueCards("chem", [c]);
    expect(cachedDueCards("chem")).toEqual([c]);
    expect(cachedDueCards("phys")).toEqual([]);
  });

  it("queues offline card reviews and flushes them in order on reconnect", async () => {
    queueCardReview("c1", 3);
    queueCardReview("c2", 1);
    expect(pendingCardReviews()).toHaveLength(2);
    const send = vi.fn().mockResolvedValue({});
    const n = await flushCardReviews(send);
    expect(n).toBe(2);
    expect(send).toHaveBeenNthCalledWith(1, "c1", 3);
    expect(send).toHaveBeenNthCalledWith(2, "c2", 1);
    expect(pendingCardReviews()).toHaveLength(0);
  });
});
