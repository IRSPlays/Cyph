import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MergedView } from "./Merged";

const m = (id: string) => ({ id, at: "2026-12-15T00:05:00+08:00", kept: { id: "c1", front: "What is $x^2$?", back: "x squared" }, gone: { front: "Define x squared", back: "x times x" } });

describe("cards merged in the night", () => {
  it("says how many, shows both sides of each merge, and offers an undo for each", () => {
    const html = renderToStaticMarkup(<MergedView merges={[m("a"), m("b")]} onUndo={() => {}} />);
    expect(html).toContain("Cyph merged 2 pairs of cards");
    expect(html).toContain("Define x squared");
    expect(html).toContain("katex");                        // maths in a merged card is drawn, not shown as $...$
    expect(html.match(/>Undo</g)?.length).toBe(2);
  });
  it("shows nothing when nothing merged", () => {
    expect(renderToStaticMarkup(<MergedView merges={[]} onUndo={() => {}} />)).toBe("");
  });
});
