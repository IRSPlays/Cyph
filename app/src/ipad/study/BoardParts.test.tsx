import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { COLORS } from "../../lib/ink";
import { BoardPalette, LassoBar, ZoomPill } from "./BoardParts";

const noop = () => {};
const pal = (over = {}) => renderToStaticMarkup(
  <BoardPalette tool="pen" width={3} color={COLORS[0]} canUndo={false} canRedo selected={false}
    onTool={noop} onColor={noop} onUndo={noop} onRedo={noop} onDelete={noop} {...over} />);

describe("the board's pen palette is the notebook's", () => {
  it("is the same white vertical palette with pens, colours, eraser, undo and redo", () => {
    const html = pal();
    expect(html).toContain('class="nb-pal"');
    for (const name of ["Pen", "Marker", "Highlighter", "Eraser", "Lasso", "Select", "Sticky note", "Box", "Text", "undo", "redo"]) expect(html).toContain(`aria-label="${name}"`);
    expect(html.match(/class="nb-col/g)?.length).toBe(4);
  });
  it("shows which pen is on, and offers Delete only with something selected", () => {
    expect(pal()).toMatch(/aria-label="Pen" aria-pressed="true"/);
    expect(pal()).not.toContain("Delete");
    expect(pal({ tool: "select", selected: true })).toContain("Delete");
  });
});

describe("the ruler button", () => {
  it("is there only where there is a ruler, and shows when it is out", () => {
    expect(pal()).not.toContain("Ruler");
    expect(pal({ ruler: { on: true, toggle: noop } })).toMatch(/aria-label="Ruler"[^>]*aria-pressed="true"/);
  });
});

describe("what the lasso offers", () => {
  const bar = (over = {}) => renderToStaticMarkup(<LassoBar ink={3} reading={false} onColor={noop} onText={noop} onDelete={noop} {...over} />);
  it("recolours, turns into text and deletes handwriting", () => {
    for (const t of ["Turn into text", "Delete", "make it"]) expect(bar()).toContain(t);
  });
  it("offers only Delete when no ink was circled, and waits while Cyph reads", () => {
    expect(bar({ ink: 0 })).not.toContain("Turn into text");
    expect(bar({ ink: 0 })).toContain("Delete");
    expect(bar({ reading: true })).toMatch(/disabled=""[^>]*>Reading/);
  });
});

describe("the zoom pill", () => {
  it("shows the zoom and resets it", () => {
    expect(renderToStaticMarkup(<ZoomPill zoom={1.5} onReset={noop} />)).toContain("150%");
  });
});
