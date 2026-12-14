import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChapterList, ChapterView, keepPolling } from "./CyphNotes";

const ch = (topic: string, subject = "Chemistry", ready = true) => ({ topic_id: topic, topic, subject_id: "c", subject, color: "#5dff7a", sources: 2, edited: false, ready, updated: ready ? "2026-12-15T10:00:00+08:00" : null });

describe("Cyph's notes", () => {
  it("lists chapters under their subject, with how many imports each is written from", () => {
    const html = renderToStaticMarkup(<ChapterList chapters={[ch("Redox"), ch("Forces", "Physics", false)]} onOpen={() => {}} />);
    expect(html.indexOf("Chemistry")).toBeLessThan(html.indexOf("Redox"));
    expect(html).toContain("from 2 imports");
    expect(html).toContain("not written yet");
  });
  it("says what to do when nothing has been imported", () => {
    expect(renderToStaticMarkup(<ChapterList chapters={[]} onOpen={() => {}} />)).toContain("Import a PDF or slides");
  });
  it("shows the chapter with maths drawn, an Edit and an Ask Cyph", () => {
    const html = renderToStaticMarkup(<ChapterView note={{ topic_id: "t", topic: "Redox", state: "ready", body: "# Redox\n\n$x^2$", edited: false, sources: ["L1", "L2"], updated: null }} onSave={async () => {}} onAsk={() => {}} onBack={() => {}} />);
    expect(html).toContain("katex");
    expect(html).toContain(">Edit<");
    expect(html).toContain(">Ask Cyph<");
    expect(html).toContain("Written from L1, L2");
  });
  it("just says the notes are loading while Cyph writes them", () => {
    const html = renderToStaticMarkup(<ChapterView note={{ topic_id: "t", topic: "Redox", state: "writing", body: "", edited: false, sources: ["L1"], updated: null }} onSave={async () => {}} onAsk={() => {}} onBack={() => {}} />);
    expect(html).toContain("Loading notes…");
    expect(html).not.toContain("Cyph is writing");
  });
  it("says when Cyph could not write it, why, and offers to try again", () => {
    const html = renderToStaticMarkup(<ChapterView note={{ topic_id: "t", topic: "Redox", state: "failed", error: "Today's free AI requests are used up.", body: "", edited: false, sources: ["L1"], updated: null }} onSave={async () => {}} onAsk={() => {}} onBack={() => {}} onRetry={() => {}} />);
    expect(html).toContain("Today&#x27;s free AI requests are used up.");
    expect(html).toContain(">Try again<");
    expect(html).not.toContain("Loading notes");
  });
  it("says there is nothing to write from yet", () => {
    const html = renderToStaticMarkup(<ChapterView note={{ topic_id: "t", topic: "Redox", state: "empty", body: "", edited: false, sources: [], updated: null }} onSave={async () => {}} onAsk={() => {}} onBack={() => {}} />);
    expect(html).toContain("Nothing imported for this chapter yet");
  });
  it("only asks the server again while Cyph is writing", () => {
    expect(keepPolling("writing")).toBe(true);
    expect((["ready", "failed", "empty"] as const).map((s) => keepPolling(s))).toEqual([false, false, false]);
  });
});
