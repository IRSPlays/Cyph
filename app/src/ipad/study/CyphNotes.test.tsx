import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChapterCards, ChapterIndex, ChapterView, keepPolling } from "./CyphNotes";

const ch = (topic: string, subject = "Chemistry", ready = true) => ({ topic_id: topic, topic, subject_id: "c", subject, color: "#5dff7a", sources: 2, edited: false, ready, updated: ready ? "2026-12-15T10:00:00+08:00" : null, first: ready ? "Oxidation is loss of electrons." : "" });

describe("Cyph's notes", () => {
  it("lists chapters under their subject, with how many imports each is written from", () => {
    const html = renderToStaticMarkup(<ChapterCards chapters={[ch("Redox"), ch("Forces", "Physics", false)]} onOpen={() => {}} />);
    expect(html.indexOf("Chemistry")).toBeLessThan(html.indexOf("Redox"));
    expect(html).toContain("2 imports");
    expect(html).toContain("Oxidation is loss of electrons.");
    expect(html).toContain("not written yet");
  });
  it("marks the subject with a dot by its name, never a bar down each card", () => {
    const html = renderToStaticMarkup(<ChapterCards chapters={[ch("Redox"), ch("Acids")]} onOpen={() => {}} />);
    expect((html.match(/<i /g) ?? []).length).toBe(1);
  });
  it("keeps the chapter list beside the guide, with the open chapter marked", () => {
    const html = renderToStaticMarkup(<ChapterIndex chapters={[ch("Redox"), ch("Forces", "Physics")]} open="Forces" onOpen={() => {}} />);
    expect(html).toMatch(/aria-current="page"[^>]*>Forces/);
    expect((html.match(/aria-current/g) ?? []).length).toBe(1);
  });
  it("says what to do when nothing has been imported", () => {
    expect(renderToStaticMarkup(<ChapterCards chapters={[]} onOpen={() => {}} />)).toContain("Import a PDF or slides");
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
  it("shows a chapter waiting its turn as queued, and one being written as writing (his ask, 18 Dec 2026)", () => {
    const html = renderToStaticMarkup(<ChapterCards chapters={[{ ...ch("Redox"), state: "writing" }, { ...ch("Salts", "Chemistry", false), state: "queued" }, ch("Forces", "Physics")]} onOpen={() => {}} />);
    expect(html).toContain('class="chn-state queued">Queued<');
    expect(html).toContain('class="chn-state writing">Writing…<');
    expect(html.match(/chn-state/g)?.length).toBe(2);
    expect(html).not.toContain("not written yet");
  });
  it("says a queued chapter is coming and keeps checking on it", () => {
    const html = renderToStaticMarkup(<ChapterView note={{ topic_id: "t", topic: "Salts", state: "queued", body: "", edited: false, sources: ["L1"], updated: null }} onSave={async () => {}} onAsk={() => {}} onBack={() => {}} />);
    expect(html).toContain("Queued. Cyph writes this after the chapters before it.");
    expect(keepPolling("queued")).toBe(true);
  });
});
