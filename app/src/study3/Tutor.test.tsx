import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TutorBody, TutorTurn } from "../lib/types";
import { Answer, Paper, ThreadList, Waiting } from "./Tutor";

const body: TutorBody = { question: "Solve $\\sin\\theta=-0.5$", solution: "", answer: "210", verdict: "Line 2 is in the wrong quadrant.", lines: [{ t: "$\\alpha=30$", mark: "ok" }, { t: "$\\theta=150$", mark: "wrong" }, { t: "x", mark: "stuck" }],
  why_title: "Where sine is negative", why: "It is positive there.", step: "Add it to 180.", done: false, cite: null };
const turn = (o: Partial<TutorTurn> = {}): TutorTurn => ({ id: "v1", who: "cyph", want: "", text: "", pics: [], body, steps: [], state: "done", error: "", created: "", ...o });
const html = (e: React.ReactElement) => renderToStaticMarkup(e);
const noop = () => {};

describe("his working on paper", () => {
  it("marks each line, with words for a screen reader", () => {
    const h = html(<Paper body={body} />);
    expect(h).toContain("tt-l ok"); expect(h).toContain("tt-l wrong"); expect(h).toContain("tt-l stuck");
    expect(h).toContain('aria-label="right"'); expect(h).toContain('aria-label="this is where it goes wrong"');
  });
});

describe("the answer", () => {
  it("has the verdict, the reason and one next step", () => {
    const h = html(<Answer turn={turn()} last showSol={false} onOpenNote={noop} />);
    for (const s of ["wrong quadrant", "Where sine is negative", "Your next step", "Add it to 180"]) expect(h).toContain(s);
    expect(h).not.toContain("From your notes");
    expect(h).not.toContain("Full solution");
  });
  it("shows the notes box only when a note was used, and opens that note", () => {
    const h = html(<Answer turn={turn({ body: { ...body, cite: { note_id: "n1", title: "Trigonometry", quote: "only sin is positive" } } })} last showSol={false} onOpenNote={noop} />);
    expect(h).toContain("From your notes: Trigonometry"); expect(h).toContain("only sin is positive"); expect(h).toContain("Open");
  });
  it("shows the full solution when he asked for it, or that it is being worked out", () => {
    expect(html(<Answer turn={turn({ body: { ...body, solution: "So it is 210." } })} last showSol onOpenNote={noop} />)).toContain("So it is 210.");
    expect(html(<Answer turn={turn({ state: "run" })} last showSol onOpenNote={noop} />)).toContain("Working out the full solution");
  });
  it("leaves out headings that have nothing under them", () => {
    const h = html(<Answer turn={turn({ body: { ...body, lines: [], why: "", why_title: "", step: "", verdict: "Send the question too." } })} last showSol={false} onOpenNote={noop} />);
    expect(h).not.toContain("<h4"); expect(h).not.toContain("tt-paper");
  });
});

it("shows only what he is really doing, and that the page can be left", () => {
  const h = html(<Waiting turn={turn({ state: "run", steps: [{ k: "read", state: "done" }, { k: "solve", state: "now" }] })} photo device="phone" />);
  expect(h).toContain("Read your photo"); expect(h).toContain("Solving it myself first");
  expect(h).not.toContain("Checking");
  expect(h).toContain("opens on your iPad too");
  expect(html(<Waiting turn={turn({ state: "run" })} photo={false} device="ipad" />)).toContain("opens on your phone too");
});

it("lists the chats under their subject", () => {
  const h = html(<ThreadList threads={[{ id: "a", subject_id: "s", subject: "Amath", title: "Fractions", created: "", updated: "", state: "done", solved: true }]} subjects={[]} cur="a" onOpen={noop} />);
  expect(h).toContain("Amath"); expect(h).toContain("Fractions"); expect(h).toContain("Solved"); expect(h).toContain('aria-current="true"');
});
