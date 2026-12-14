import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CyphButton } from "./CyphButton";

describe("Cyph waits in the corner of a notebook or board", () => {
  it("is a small button that opens him, with a dot when he has something to say", () => {
    const html = renderToStaticMarkup(<CyphButton open={false} waiting onToggle={() => {}} />);
    expect(html).toContain('aria-label="Open Cyph (he has something to say)"');
    expect(html).toContain("nbf-cyph-dot");
    expect(renderToStaticMarkup(<CyphButton open={false} onToggle={() => {}} />)).not.toContain("nbf-cyph-dot");
  });
  it("is hidden while his panel is open (the panel has its own close)", () => {
    expect(renderToStaticMarkup(<CyphButton open onToggle={() => {}} />)).toBe("");
  });
  it("opens him with an empty draft: the tap itself is never passed on as text", () => {
    const got: unknown[][] = [];
    const el = CyphButton({ open: false, onToggle: (...a: unknown[]) => { got.push(a); } }) as { props: { onClick: (e: unknown) => void } };
    el.props.onClick({ type: "click" });
    expect(got).toEqual([[]]);
  });
});
