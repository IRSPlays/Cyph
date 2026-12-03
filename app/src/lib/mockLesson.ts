import type { CyphReply, Lesson } from "./lesson";

/** The browser mock's lesson: the same shape the server builds for (1 + 2x)^4 (cyph/core/lessons.py), so the player can be
 *  developed and tested without a server. */
export const MOCK_LESSON: Lesson = {
  title: "Binomial expansion in one minute",
  hook: "Expanding $(1 + 2x)^{4}$ by hand is 3 multiplications. There is a shortcut, and it is the same every time.",
  topic: "Binomial expansion",
  made_by: "code",
  scenes: [
    { type: "callout", tone: "idea", say: "Three things to remember, and the rest is arithmetic.", text: "1. The coefficients come from Pascal's triangle.   2. The first term's power goes DOWN.   3. The second term's power goes UP." },
    { type: "pascal", rows: 6, highlight: 4, say: "Build Pascal's triangle: every number is the two above it added. Row 4 is the one we need: 1, 4, 6, 4, 1." },
    {
      type: "build", title: "The pattern of powers", result: "(a+b)^{4}",
      parts: [
        { tex: "{\\color{#5dff7a}1}\\,a^{4}", tag: "term 1" }, { tex: "{\\color{#5dff7a}4}\\,a^{3}\\,b^{1}", tag: "term 2" }, { tex: "{\\color{#5dff7a}6}\\,a^{2}\\,b^{2}", tag: "term 3" },
        { tex: "{\\color{#5dff7a}4}\\,a^{1}\\,b^{3}", tag: "term 4" }, { tex: "{\\color{#5dff7a}1}\\,b^{4}", tag: "term 5" },
      ],
      say: "Look at the powers: a goes 4, 3, ... 0 while b goes 0, 1, ... 4. They always add up to 4.",
    },
    {
      type: "expand", title: "Worked example: (1 + 2x)^{4}", say: "Write the pattern first, then simplify one term at a time. Do not try to do it in your head.",
      lines: [
        { tex: "(1 + 2x)^{4}", note: "what we want" },
        { tex: "= 1\\cdot (1)^{4} + 4\\cdot (1)^{3}\\cdot (2x)^{1} + 6\\cdot (1)^{2}\\cdot (2x)^{2} + 4\\cdot (1)^{1}\\cdot (2x)^{3} + 1\\cdot (1)^{0}\\cdot (2x)^{4}", note: "Pascal's numbers in front, the powers in the pattern" },
        { tex: "= 1 + 4\\cdot 2x + 6\\cdot 4x^{2} + 4\\cdot 8x^{3} + 16x^{4}", note: "Pascal's number times the powers of the numbers: one term at a time" },
        { tex: "= 1 + 8x + 24x^{2} + 32x^{3} + 16x^{4}", note: "ascending powers of x: done" },
      ],
    },
    {
      type: "table", title: "One term at a time", head: ["k", "Pascal", "1^(n−k)", "2^k", "term"], focus: 2,
      rows: [["0", "1", "1", "1", "1"], ["1", "4", "1", "2", "8x"], ["2", "6", "1", "4", "24x^2"], ["3", "4", "1", "8", "32x^3"], ["4", "1", "1", "16", "16x^4"]],
      say: "If a question only wants the x^2 term, you do not need the rest: it is 6 x 1 x 4 = 24.",
    },
    { type: "callout", tone: "warn", say: "These three slips cost the most marks.", text: "Power the WHOLE bracket: (2x)^3 is 8x^3, not 2x^3.   A minus in the bracket makes the signs alternate.   The powers of the two terms must add to n." },
    { type: "callout", tone: "mnemonic", say: "Say it out loud once and it sticks.", text: "Pascal Picks the numbers. First goes Down, second goes Up. Add to n." },
  ],
  memory: {
    mnemonic: "Pascal picks the numbers. First goes Down, second goes Up, powers Add to n.",
    tips: ["Draw the triangle down to row n every time. It takes ten seconds and cannot be forgotten.", "Write the pattern with letters first, then put the numbers in.", "A minus in the bracket: signs go + - + - ."],
  },
  cards: [
    { front: "Row 5 of Pascal's triangle?", back: "1  5  10  10  5  1" },
    { front: "In the expansion of (a + b)^n, what happens to the powers of a and b?", back: "a's power goes DOWN from n to 0, b's goes UP from 0 to n, and the two always add to n." },
    { front: "(1 - 2x)^3 in ascending powers?", back: "$1 - 6x + 12x^2 - 8x^3$" },
  ],
  check: { ask: "In $(1 + 2x)^{4}$, what is the coefficient of $x^{2}$?", options: ["12", "24", "25", "30"], answer: 1, why: "Pascal 6 x 1^2 x (2)^2 = 24." },
};

export function mockCyph(message: string): CyphReply {
  const visual = /binomial|pascal|show|explain|remember|why|how/i.test(message);
  return visual
    ? { say: "Okay, watch this. About a minute, and then I will test you.", lesson: MOCK_LESSON, chips: ["Test me on it", "Why does it work?", "Save it as cards"], subject: null }
    : { say: "Ask me anything about it. I can also show it, if you say show me.", lesson: null, chips: ["Show me", "Explain it simply"], subject: null };
}
