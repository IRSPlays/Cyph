import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionBoard } from "./QuestionBoard";
import { QuestionPick } from "./QuestionPick";

const board = (done: boolean) => renderToStaticMarkup(
  <QuestionBoard items={[]} setItems={() => {}} title="Chemistry · Titration · 4 marks" done={done} ask={{ question: "Find the mass" }} onBack={() => {}} onType={() => {}}>
    <p>THE QUESTION PANEL</p>
  </QuestionBoard>,
);

describe("the question board", () => {
  it("is the board with the question on the right, and Cyph one tap away", () => {
    const html = board(false);
    expect(html).toContain("THE QUESTION PANEL");
    expect(html).toContain("Ask Cyph about this question");
    expect(html).toContain("‹ Question");
    expect(html).toContain("Type it instead");
    expect(html).toContain('aria-label="pens"');
  });
  it("once marked, keeps the working as it was: no pens, no switching to typing", () => {
    const html = board(true);
    expect(html).not.toContain("Type it instead");
    expect(html).not.toContain('aria-label="pens"');
    expect(html).not.toContain("‹ Question");
  });
});

describe("write it out, or type it", () => {
  it("shows the question big with the two ways to answer", () => {
    const html = renderToStaticMarkup(<QuestionPick text="Find the mass of hydrogen made." marks={4} onPick={() => {}} />);
    expect(html).toContain("Find the mass of hydrogen made.");
    expect(html).toContain("Write it out");
    expect(html).toContain("Type it");
  });
});
