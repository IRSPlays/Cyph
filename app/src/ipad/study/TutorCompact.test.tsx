import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatMenuView, Composer } from "../../study3/Tutor";
import { TutorSide } from "./TutorPad";

const html = (e: React.ReactElement) => renderToStaticMarkup(e);
const noop = () => {};
const subjects = [{ id: "m", name: "Math", color: "#d9984a" }];

describe("the iPad tutor, less bulky (docs/mockups/study3/tutor-ipad-compact.html)", () => {
  it("has a small New button beside Your questions, and Teach me a topic as a link at the bottom", () => {
    const h = html(<TutorSide onNew={noop} onAsk={noop}><p>list</p></TutorSide>);
    expect(h).toMatch(/class="tt-sidehd"><h4>Your questions<\/h4><button class="tt-chip go"[^>]*>/);
    expect(h).toContain('class="tt-link"');
    expect(h).not.toContain('class="tt-btn go"');                 // no full-width New question bar
  });
  it("keeps Delete in the ⋯ menu on the iPad, still two taps; the phone keeps its button", () => {
    const pad = html(<ChatMenuView subjectId="m" subjects={subjects} onMove={noop} onDrop={noop} sure={false} compact />);
    expect(pad).toContain('aria-label="More for this question"');
    expect(pad).not.toContain("Delete");
    expect(html(<ChatMenuView subjectId="m" subjects={subjects} onMove={noop} onDrop={noop} sure={false} />)).toContain("Delete");
  });
  it("puts photo, mic, board and send inside the ask box on the iPad's Tutor page only", () => {
    expect(html(<Composer id="t1" device="ipad" inline placeholder="Ask about any of this" extra={<button className="tt-ib">b</button>} />))
      .toMatch(/class="tt-cmp inline">.*class="tt-box"><textarea.*class="tt-tools">.*b<\/button>.*aria-label="Send"/s);
    expect(html(<Composer id="t1" device="phone" placeholder="Ask" />)).toContain('class="tt-cmp"><textarea');
    expect(html(<Composer id={null} device="ipad" placeholder="Where are you stuck?" />)).toContain('class="tt-cmp"><textarea');   // Today's card is unchanged
  });
});
