import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChapterList, ChapterView } from "./CyphNotes";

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
  it("tells him Cyph is still writing it", () => {
    const html = renderToStaticMarkup(<ChapterView note={{ topic_id: "t", topic: "Redox", state: "writing", body: "", edited: false, sources: ["L1"], updated: null }} onSave={async () => {}} onAsk={() => {}} onBack={() => {}} />);
    expect(html).toContain("Cyph is writing this chapter");
  });
});
