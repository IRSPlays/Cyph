import { describe, expect, it } from "vitest";
import examples from "./examples.json";
import { buildFigure, KINDS } from "./figures";
import type { MethodFigure, MethodLesson } from "./model";

const withFigure = (examples as { id: string; lesson: MethodLesson }[]).filter((e) => e.lesson.figure);

describe("the figures code draws", () => {
  it("draws all 21 kinds, and the examples use every one", () => {
    expect(KINDS.length).toBe(21);
    expect(new Set(withFigure.map((e) => e.lesson.figure!.kind))).toEqual(new Set(KINDS));
  });

  it.each(withFigure.map((e) => [e.id, e.lesson.figure!] as const))("%s: every part the pen can show is on the figure", (_, fig) => {
    const g = buildFigure(fig);
    expect(g.getAttribute("viewBox")).toBeTruthy();
    for (const p of fig.parts) expect(g.querySelector(`[data-part="${p}"]`), p).not.toBeNull();
  });

  it("starts with every part hidden, so the pen can bring each one in", () => {
    const g = buildFigure(withFigure.find((e) => e.lesson.figure!.kind === "forces")!.lesson.figure!);
    const parts = [...g.querySelectorAll("[data-part]")];
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every((p) => p.classList.contains("fp") && !p.classList.contains("on"))).toBe(true);
  });

  it("keeps Ember's own drawing free of scripts, links and page ids", () => {
    const fig: MethodFigure = { kind: "drawing", title: "t", parts: ["a"],
      svg: '<svg viewBox="0 0 10 10"><circle id="a" cx="5" cy="5" r="4" onload="x()"/><script>bad()</script><a href="http://x"><text x="1" y="9">hi &amp; bye</text></a><rect fill="url(#x)"/></svg>' };
    const g = buildFigure(fig);
    expect(g.getAttribute("viewBox")).toBe("0 0 10 10");
    const c = g.querySelector('[data-part="a"]');
    expect(c?.tag).toBe("circle");                                  // ids become data-part, so they can't clash with the page
    expect(c?.attrs.id).toBeUndefined();
    const all = JSON.stringify(g);
    expect(all).not.toMatch(/script|href|onload|bad\(|url\(/i);
    expect(all).toContain("hi & bye");
  });

  it("draws nothing for a kind it doesn't know, rather than breaking the lesson", () => {
    expect(buildFigure({ kind: "hologram", title: "", parts: [] }).kids).toEqual([]);
  });
});
