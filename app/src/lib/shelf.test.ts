import { describe, expect, it } from "vitest";
import { ago, railCollapsed, shelfGroups, tabDir } from "./shelf";

const S = [{ id: "s1", name: "Chemistry", color: "#d9984a" }, { id: "s2", name: "Physics", color: "#5b9fb8" }];
const nb = (id: string, subject_id: string | null, topic: string, updated: string, topic_id = topic ? "t-" + topic : "") => ({ id, subject_id, topic, topic_id, title: id, updated });

describe("the shelf groups notebooks by subject, then topic", () => {
  const items = [
    nb("a", "s1", "Mole concept", "2026-12-10T10:00:00+08:00"),
    nb("b", "s1", "Ionic bonding", "2026-12-12T10:00:00+08:00"),
    nb("c", "s1", "Mole concept", "2026-12-14T10:00:00+08:00"),
    nb("d", "s1", "", "2026-12-13T10:00:00+08:00"),
    nb("e", null, "", "2026-12-01T10:00:00+08:00"),
  ];
  it("keeps the subjects' order, topics A to Z, no topic last, newest first inside a topic", () => {
    const g = shelfGroups(items, S);
    expect(g.map((x) => x.subject?.name ?? null)).toEqual(["Chemistry", null]);   // Physics has none, so it is left out
    expect(g[0].topics.map((t) => t.name)).toEqual(["Ionic bonding", "Mole concept", ""]);
    expect(g[0].topics[1].items.map((i) => i.id)).toEqual(["c", "a"]);
    expect(g[0].count).toBe(4);
  });
  it("shows one subject when one is picked", () => {
    expect(shelfGroups(items, S, "s2")).toEqual([]);
    expect(shelfGroups(items, S, "s1").map((x) => x.subject?.id)).toEqual(["s1"]);
  });
});

describe("when it was last written in", () => {
  const now = new Date("2026-12-14T20:00:00+08:00");
  it("reads like a person says it", () => {
    expect(ago("2026-12-14T19:59:40+08:00", now)).toBe("just now");
    expect(ago("2026-12-14T19:35:00+08:00", now)).toBe("25 min ago");
    expect(ago("2026-12-14T15:00:00+08:00", now)).toBe("5 h ago");
    expect(ago("2026-12-13T09:00:00+08:00", now)).toBe("yesterday");
    expect(ago("2026-12-10T09:00:00+08:00", now)).toBe("4 days ago");
    expect(ago("2026-11-02T09:00:00+08:00", now)).toBe("2 Nov");
    expect(ago("", now)).toBe("");
  });
});

describe("the study tabs slide the way you moved", () => {
  const order = ["today", "notes", "notebooks", "questions"];
  it("slides from the right going forward, from the left going back", () => {
    expect(tabDir("today", "questions", order)).toBe("fwd");
    expect(tabDir("questions", "notes", order)).toBe("back");
    expect(tabDir("notes", "notes", order)).toBe("none");
    expect(tabDir("cards", "notes", order)).toBe("none");               // a tool, not a place: just fade
  });
});

describe("the left bar", () => {
  it("folds itself away while you answer questions, until you open it", () => {
    expect(railCollapsed({ rail: false, focus: true, peek: false })).toBe(true);
    expect(railCollapsed({ rail: false, focus: true, peek: true })).toBe(false);
    expect(railCollapsed({ rail: true, focus: false, peek: false })).toBe(true);
    expect(railCollapsed({ rail: false, focus: false, peek: true })).toBe(false);
  });
});
