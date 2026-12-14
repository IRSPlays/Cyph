import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mockDissect } from "../lib/mockMistakes";
import type { Dissect } from "../lib/types";
import { Dissection } from "./Dissection";

const inked = (): Dissect => {
  const d = { ...mockDissect("x^2 - 5x + 6 = 0\n(x+2)(x+3) = 0", 1), state: "open" as const };
  d.lines = d.lines.map((l) => ({ ...l, box: [100, 200 + l.n * 80, 700, 260 + l.n * 80] as [number, number, number, number] }));
  return d;
};

describe("Fix line N on an inked answer (the iPad's main way of answering)", () => {
  it("shows a field to write the line again, under his picture", () => {
    const html = renderToStaticMarkup(<Dissection d={inked()} image="data:image/jpeg;base64,AA" fixLine onChange={() => {}} onFixDone={() => {}} />);
    expect(html).toContain("s3-dpic");                         // still his picture, ringed
    expect(html).toContain('aria-label="Fix line 2"');
  });
  it("has no field until he asks to fix", () => {
    const html = renderToStaticMarkup(<Dissection d={inked()} image="data:image/jpeg;base64,AA" fixLine={false} onChange={() => {}} onFixDone={() => {}} />);
    expect(html).not.toContain('aria-label="Fix line 2"');
  });
});

const typed = (): Dissect => mockDissect("x^2 - 5x + 6 = 0\n(x+2)(x+3) = 0", 1);

describe("a fixed or code-moved line (review M2)", () => {
  it("shows the line he wrote to fix it, not a blank right step", () => {
    const d = { ...typed(), state: "fixed" as const, right: "" };
    d.lines = d.lines.map((l) => (l.n === 2 ? { ...l, fix: "(x-2)(x-3) = 0" } : l));
    const html = renderToStaticMarkup(<Dissection d={d} fixLine={false} onChange={() => {}} onFixDone={() => {}} />);
    expect(html).toContain("(x-2)(x-3) = 0");
  });
  it("has no empty right-step bubble when the right step is unknown", () => {
    const html = renderToStaticMarkup(<Dissection d={{ ...typed(), right: "" }} fixLine={false} onChange={() => {}} onFixDone={() => {}} />);
    expect(html).not.toContain("s3-dright");
  });
});
