/* The mock's question dissection and mistake notebook (server: cyph/core/dissect.py and mistakes.py). Canned, so the
   previews show every state; the real checks run on the server. */
import type { Lesson } from "./lesson";
import type { Dissect, MistakePattern } from "./types";

export function mockDissect(answer: string, score: number, picture = false): Dissect {
  const lines = picture ? ["x^2-5x+6=0", "(x+2)(x+3)=0"] : answer.split("\n").filter((l) => l.trim());     // a picture: the lines as read
  const n = Math.min(2, Math.max(1, lines.length));
  const why = "-5x needs -2 and -3, not +2 and +3.";
  return {
    mistake: "m-mock", line: n, his: lines[n - 1] ?? "(x+2)(x+3) = 0", right: "(x-2)(x-3) = 0", why, etype: "sign", label: "Sign slip", skill: "factorising",
    lines: (lines.length ? lines : ["x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0"]).map((text, i) => ({ n: i + 1, text, ok: i + 1 < n ? true : i + 1 === n ? false : null, box: null })),
    checked: "sympy", confirm: picture ? { text: lines[n - 1], conf: 0.7 } : null, state: picture ? "open" : "confirmed", pattern: { id: "p-sign", name: "Sign slip", week: 3, subjects: ["Math", "Physics"] },
    say: `${score > 0 ? `So close! All right except **line ${n}**: ${why}` : `Here's where it went wrong: **line ${n}**. ${why}`} That's the sign slip again, 3rd time this week. Fix it and you get x = 2 or x = 3.`,
    root: {
      skill: "signs", name: "Signs when expanding and dividing", subject: "Math", topic_id: "t-alg",
      topic: "Algebraic manipulation and formulae", level: "lower", state: "asked",
      ask: "Expand −3(x − 4). What is the constant term?", from_topic: "Kinematics",
    },
  };
}

const pat = (p: Partial<MistakePattern> & Pick<MistakePattern, "id" | "name" | "etype" | "label">): MistakePattern => ({
  subjects: ["Math"], weeks: [0, 0, 0, 0, 0, 0, 0, 0], count: 0, recent: 0, last: "", trend: "fading",
  example: { mistake: "m-mock", question: "", his: "", right: "" }, drill: { state: "none", id: null }, ...p,
});

export function mockPatterns(today: string): MistakePattern[] {
  return [
    pat({ id: "p-sign", name: "Sign slip", etype: "sign", label: "Sign slip", subjects: ["Math", "Physics"], weeks: [0, 1, 0, 2, 1, 0, 1, 3], count: 8, recent: 4,
      last: today, trend: "still", example: { mistake: "m-mock", question: "Solve x^2 - 5x + 6 = 0.", his: "(x+2)(x+3) = 0", right: "(x-2)(x-3) = 0" } }),
    pat({ id: "p-units", name: "Units", etype: "units", label: "Units", subjects: ["Physics"], weeks: [2, 1, 1, 0, 0, 0, 0, 0], count: 4, recent: 0,
      last: "2026-10-30", trend: "fading", example: { mistake: "m-mock-2", question: "Find the speed of the trolley.", his: "v = 12", right: "v = 12 m/s" },
      drill: { state: "done", id: "d-mock" } }),
  ];
}

export const mockMistakeLesson = (): Lesson & { source: string } => ({
  title: "Sign slip", hook: "Two numbers that add to -5 are both negative.", made_by: "cyph", source: "Math notes, Quadratics p.2",
  scenes: [
    { type: "compare", say: "Here's what you wrote, next to what it should be.", left: { title: "What you wrote", items: ["(x+2)(x+3) = 0"] }, right: { title: "What it should be", items: ["(x-2)(x-3) = 0"] } },
    { type: "callout", tone: "warn", say: "-5x needs -2 and -3, not +2 and +3.", text: "-5x needs -2 and -3, not +2 and +3." },
    { type: "callout", tone: "idea", say: "You need Signs when expanding and dividing first. Two minutes on that, then back to this.", text: "You need Signs when expanding and dividing first. Two minutes on that, then back to this.",
      action: { label: "Two minutes on Signs when expanding and dividing", kind: "topic", id: "t-alg" } },
    { type: "callout", tone: "idea", say: "Find two numbers that multiply to +6 and add to -5.", text: "Multiply to c, add to b. Signs follow b." },
    { type: "expand", say: "Now check it by expanding.", lines: [{ tex: "(x-2)(x-3)", note: "your fixed line" }, { tex: "x^2 - 3x - 2x + 6", note: "expand" }, { tex: "x^2 - 5x + 6", note: "matches the question" }] },
  ],
  check: { ask: "Factorise x^2 - 7x + 12.", options: ["(x+3)(x+4)", "(x-3)(x-4)", "(x-3)(x+4)"], answer: 1, why: "Add to -7, multiply to +12: both negative." },
});
