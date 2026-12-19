import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PictureFix } from "../lib/types";
import { PictureCheckView } from "./PictureCheck";

const fix = (p: Partial<PictureFix> = {}): PictureFix => ({
  id: "x1", card_id: "c1", image_id: "fnew", old_image_id: "fold", verdict: "keep", why: "the calipers",
  front: "What are the inside jaws used to measure?", back: "Internal diameter", old_front: "In the diagram on page 15, what are the inside jaws used to measure?",
  old_back: "Internal diameter", problems: [], rewrote: false, status: "waiting", subject: "Physics", created: "", ...p,
});
const show = (f: PictureFix | null, left = 0, total = 1) => renderToStaticMarkup(<PictureCheckView fix={f} waiting={total} left={left} running={false} busy={false} onDecide={() => {}} onRun={() => {}} onDone={() => {}} pic={(id) => <i>pic:{id}</i>} />);

describe("picture check", () => {
  it("puts the picture now beside the new one and offers all four choices", () => {
    const html = show(fix());
    expect(html.indexOf("pic:fold")).toBeLessThan(html.indexOf("pic:fnew"));
    for (const t of ["Now", "New", "Use new", "Keep old", "Bin", "Try again", "What are the inside jaws used to measure?"]) expect(html).toContain(t);
  });
  it("shows the old question struck through only when the words changed", () => {
    expect(show(fix())).toContain("<s class");
    expect(show(fix())).toContain("In the diagram on page 15");
    expect(show(fix({ front: "In the diagram on page 15, what are the inside jaws used to measure?" }))).not.toContain("<s class");
  });
  it("marks a card that got a new question and a new answer", () => {
    const html = show(fix({ rewrote: true, front: "Which arrow is the driving force?", back: "The right arrow, 5000 N", old_back: "5000 N right, 1500 N left" }));
    expect(html).toContain("New question and answer");
    expect(html).toContain("The right arrow, 5000 N");
    expect(html).toContain("5000 N right, 1500 N left");
  });
  it("says plainly what still looks wrong", () => {
    expect(show(fix({ problems: ["A handwritten note gives the answer"] }))).toContain("A handwritten note gives the answer");
  });
  it("offers only keep or bin for a decorative photo", () => {
    const html = show(fix({ verdict: "bin", image_id: null, why: "a photo of a sprinter" }));
    expect(html).toContain("a photo of a sprinter");
    expect(html).not.toContain("Use new");
    expect(html).not.toContain("pic:null");
    expect(html).toContain("Bin");
    expect(html).toContain("Keep old");
  });
  it("when nothing waits, offers to check the cards not looked at yet", () => {
    const html = show(null, 12, 0);
    expect(html).toContain("12 picture cards");
    expect(html).toContain("Check them");
  });
});
