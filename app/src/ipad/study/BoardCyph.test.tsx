import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CyphState } from "../../lib/boardCyph";
import { CyphPill, LookBoxes } from "./BoardCyph";
import { CyphNote } from "./CyphNote";

const st = (o: Partial<CyphState> = {}): CyphState => ({ mode: "idle", status: "", acts: [], card: null, waiting: false, parts: [], mood: "rest", ...o });
const pill = (s: CyphState, o = {}) => renderToStaticMarkup(<CyphPill state={s} circled={false} onTap={() => {}} onAsk={() => {}} onAskClose={() => {}} {...o} />);

describe("Cyph's small face on a board", () => {
  it("is only his face until it is tapped", () => {
    const h = pill(st());
    expect(h).toContain('aria-label="Cyph"');
    expect(h).not.toContain("bcy-acts");
    expect(h).not.toContain("nbf-cyph-dot");
  });
  it("has a dot when something is circled, or an answer is waiting", () => {
    expect(pill(st(), { circled: true })).toContain("nbf-cyph-dot");
    expect(pill(st({ waiting: true }))).toContain('aria-label="Cyph (he has an answer for you)"');
  });
  it("stretches into buttons, the main one marked", () => {
    const h = pill(st({ mode: "choose", acts: [{ label: "Check this", run: () => {}, go: true }, { label: "Open chat", run: () => {} }] }));
    expect(h).toContain('class="go">Check this<');
    expect(h).toContain(">Open chat<");
    expect(h).toContain('aria-expanded="true"');
  });
  it("says what he is doing to a screen reader too, with a Stop", () => {
    const h = pill(st({ mode: "look", status: "Read 1 of 6 parts", acts: [{ label: "Stop", run: () => {} }] }));
    expect(h).toContain('role="status"');
    expect(h).toContain("Read 1 of 6 parts");
    expect(h).toContain(">Stop<");
  });
  it("asks in a box, and offers the mic only where it works", () => {
    expect(pill(st({ mode: "ask" }))).toContain('placeholder="Ask about what you circled"');
    expect(pill(st({ mode: "ask" }))).not.toContain("bcy-mic");
    expect(pill(st({ mode: "ask" }), { mic: { on: false, busy: false, tap: () => {} } })).toContain("bcy-mic");
  });
  it("counts what is left to look at", () => {
    const h = pill(st({ mode: "notes", status: "2 things to look at", acts: [{ label: "Show me", run: () => {}, go: true }, { label: "Clear all", run: () => {} }] }));
    expect(h).toContain("2 things to look at");
    expect(h).toContain(">Clear all<");
    expect(h).toContain('aria-expanded="true"');
  });
  it("draws maths in his answer", () => {
    expect(pill(st({ mode: "answer", card: { text: "It is $x^2$.", acts: [] } }))).toContain("katex");
  });
  it("a note of his: words with maths, an X, and Fixed, next on a mistake only", () => {
    const n = (data: object) => renderToStaticMarkup(<CyphNote item={{ id: "n", kind: "sticky", x: 0, y: 0, w: 200, h: 80, data: { from: "cyph", of: ["a"], text: "It is $-1$.", ...data } }} onFixed={() => {}} onRemove={() => {}} />);
    expect(n({ find: true })).toContain("katex");
    expect(n({ find: true })).toContain('aria-label="Delete this note"');
    expect(n({ find: true })).toContain("Fixed, next");
    expect(n({})).not.toContain("Fixed, next");
  });
  it("drops the answer from his face", () => {
    const h = pill(st({ mode: "answer", card: { text: "One label is off.", note: "1 of 2", acts: [{ label: "Got it", run: () => {}, go: true }] } }));
    expect(h).toContain("One label is off.");
    expect(h).toContain("1 of 2");
    expect(h).toContain(">Got it<");
  });
  it("outlines what he is reading, and ticks what he has read", () => {
    const p = { x: 10, y: 10, w: 100, h: 50 };
    const h = renderToStaticMarkup(<LookBoxes parts={[{ ...p, state: "done" }, { ...p, state: "now" }, { ...p, state: "wait" }]} cam={{ x: 5, y: 0, scale: 2 }} />);
    expect(h).toContain('x="25"');
    expect((h.match(/<rect/g) ?? []).length).toBe(3);
    expect((h.match(/bcy-scan/g) ?? []).length).toBe(1);
    expect((h.match(/bcy-tick/g) ?? []).length).toBe(1);
    expect(renderToStaticMarkup(<LookBoxes parts={[]} cam={{ x: 0, y: 0, scale: 1 }} />)).toBe("");
  });
});
