import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StuckCard } from "../lib/types";
import { StuckView } from "./StuckCards";

const card = (p: Partial<StuckCard> = {}): StuckCard => ({ id: "c1", front: "What is $x^2$?", back: "x squared", topic: "Indices", image_id: null, explain: "", simpler: null, ...p });
const show = (cards: StuckCard[]) => renderToStaticMarkup(<StuckView cards={cards} busy={null} onHelp={() => {}} onSettle={() => {}} />);

describe("cards that keep slipping", () => {
  it("says they stopped repeating, and offers help before anything else", () => {
    const html = show([card()]);
    expect(html).toContain("1 card keeps slipping");
    expect(html).toContain("Help me with it");
    expect(html).not.toContain("Use the simpler card");
  });
  it("shows the explanation and the simpler card, and lets him choose", () => {
    const html = show([card({ explain: "Think of a square.", simpler: { front: "Square of 3?", back: "9" } })]);
    for (const t of ["Think of a square.", "Square of 3?", "Use the simpler card", "Keep my card"]) expect(html).toContain(t);
    expect(html).not.toContain("Help me with it");
  });
  it("is not there when nothing is stuck", () => { expect(show([])).toBe(""); });
});
