import { describe, expect, it } from "vitest";
import examples from "./examples.json";
import { lineHtml, partsOf, pid, plan, stepLength, type MethodLesson, type Pen } from "./model";

const lessons = (examples as { id: string; lesson: MethodLesson }[]).filter((e) => e.lesson.steps.length);
const writes = (l: MethodLesson) => l.steps.flatMap((s) => s.pen).filter((p): p is Extract<Pen, { do: "write" }> => p.do === "write");

describe("the board model", () => {
  it("has every recipe's worked example to play", () => {
    expect(lessons.length).toBe(56);
  });

  it.each(lessons.map((e) => [e.id, e.lesson] as const))("%s: every piece the pen touches is wrapped on its line", (_, lesson) => {
    for (const w of writes(lesson)) {
      const html = lineHtml(lesson, w);
      for (const part of partsOf(lesson, w.id)) expect(html, `${w.id}: ${part}`).toContain(`id="${pid(w.id, part)}"`);
    }
  });

  it("gives the same piece the same id, and different pieces different ids", () => {
    expect(pid("a", "3000")).toBe(pid("a", "3000"));
    expect(pid("a", "3000")).not.toBe(pid("a", "600"));
    expect(pid("a", "x")).not.toBe(pid("b", "x"));
  });

  it("never lets a line run maths other than ids, and still shows a line whose mark would break it", () => {
    const l: MethodLesson = { steps: [{ name: "s", say: "s", pen: [{ do: "write", id: "a", math: true, text: "\\href{x}{y} + \\frac{1}{2}" }, { do: "mark", on: "a", part: "{1}{2", style: "box", colour: 1 }] }], figure: null, answer: null };
    const html = lineHtml(l, l.steps[0].pen[0] as Extract<Pen, { do: "write" }>);
    expect(html).not.toContain("href=");
    expect(html).toContain("katex");
  });

  it("can mark a power or a subscript on its own", () => {
    const l: MethodLesson = { steps: [{ name: "s", say: "s", pen: [{ do: "write", id: "y", math: true, text: "(2x - 5)^4 + \\log_3 x" },
      { do: "mark", on: "y", part: "4", style: "circle", colour: 2 }, { do: "mark", on: "y", part: "3", style: "circle", colour: 1 }] }], figure: null, answer: null };
    const html = lineHtml(l, l.steps[0].pen[0] as Extract<Pen, { do: "write" }>);
    expect(html).toContain(`id="${pid("y", "4")}"`);
    expect(html).toContain(`id="${pid("y", "3")}"`);
  });

  it("never finds a short piece inside the place a longer one was taken from", () => {
    for (const math of [true, false]) {
      const l: MethodLesson = { steps: [{ name: "s", say: "s", pen: [{ do: "write", id: "a", math, text: "ab = 0" },
        { do: "mark", on: "a", part: "ab", style: "box", colour: 1 }, { do: "mark", on: "a", part: "0", style: "box", colour: 2 }] }], figure: null, answer: null };
      const html = lineHtml(l, l.steps[0].pen[0] as Extract<Pen, { do: "write" }>);
      expect(html).toContain(`id="${pid("a", "ab")}"`);
      expect(html).toContain(`id="${pid("a", "0")}"`);
    }
  });

  it("escapes words so a line can't add HTML", () => {
    const l: MethodLesson = { steps: [{ name: "s", say: "s", pen: [{ do: "write", id: "a", math: false, text: "<b>hi</b> & bye" }, { do: "mark", on: "a", part: "bye", style: "underline", colour: 2 }] }], figure: null, answer: null };
    expect(lineHtml(l, l.steps[0].pen[0] as Extract<Pen, { do: "write" }>)).toBe(`&lt;b&gt;hi&lt;/b&gt; &amp; <span class="pt" id="${pid("a", "bye")}">bye</span>`);
  });

  it("plays a step's pen in order and waits for Cyph to finish talking", () => {
    const s = { name: "s", say: "x".repeat(200), pen: [{ do: "write", id: "a", math: false, text: "t" }, { do: "show", fig: "f" }] as Pen[] };
    expect(plan(s).map((p) => p.at)).toEqual([250, 1550]);
    expect(stepLength(s)).toBe(1000 + 200 * 60);
  });
});
