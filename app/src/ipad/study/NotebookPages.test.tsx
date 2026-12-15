import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MARGIN_X, PAGE_H, RULE } from "../../lib/ink";
import { BookPaper, PagesButton, PagesDrawer } from "./NotebookPages";

const pages = [{ id: "a", idx: 0 }, { id: "b", idx: 1 }] as never;

describe("the exercise book's paper", () => {
  it("rules its blue lines exactly where every other device rules them", () => {
    const html = renderToStaticMarkup(<BookPaper bg="lined" />);
    expect(html).toContain(`M0 ${RULE}H1000`);
    expect((html.match(/M0 \d+H1000|(?<=[0-9])M0 \d+H1000/g) ?? []).length).toBe(Math.floor((PAGE_H - 1) / RULE));
    expect(html).toContain(`M${MARGIN_X} 0V${PAGE_H}`);
    expect(html).toContain("Topic");
    expect(html).toContain("Date");
  });
  it("leaves a PDF page and blank paper alone", () => expect(renderToStaticMarkup(<BookPaper bg="blank" />)).toBe(""));
  it("draws grid and dotted paper without the margin", () => {
    for (const bg of ["grid", "dots"]) expect(renderToStaticMarkup(<BookPaper bg={bg} />)).not.toContain("Topic");
  });
});

describe("the page list", () => {
  it("is one small button until he opens it", () => {
    expect(renderToStaticMarkup(<PagesButton n={4} of={12} open={false} onToggle={() => {}} />)).toContain("p4 of 12");
    expect(renderToStaticMarkup(<PagesDrawer pages={pages} cur="b" open={false} onPick={() => {}} onAdd={() => {}} onClose={() => {}} />)).toBe("");
  });
  it("lists every page with this one marked, and a new page at the end", () => {
    const html = renderToStaticMarkup(<PagesDrawer pages={pages} cur="b" open onPick={() => {}} onAdd={() => {}} onClose={() => {}} />);
    expect(html).toContain('aria-label="page 1"');
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="page 2"/);
    expect(html).toContain("New page");
  });
});
