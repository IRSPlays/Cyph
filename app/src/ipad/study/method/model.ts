/** Show me the method: the lesson the server sends (cyph/core/method.py cleans it) and the pure parts of playing it.
 *  Nothing here touches the page, so every lesson the recipes hold is tested in model.test.ts. */
import katex from "katex";

export interface Spot { on: string; part: string }
export type Pen =
  | { do: "write"; id: string; math: boolean; text: string; tag?: string }
  | { do: "mark"; on: string; part: string; style: "circle" | "underline" | "box"; colour: number; note?: string }
  | { do: "dim"; on: string; part: string; note?: string }
  | { do: "link"; from: Spot; to: Spot; colour: number }
  | { do: "show"; fig: string };
export interface MethodStep { name: string; say: string; pen: Pen[] }
export interface MethodFigure { kind: string; title: string; parts: string[]; [k: string]: unknown }
export interface MethodLesson { steps: MethodStep[]; figure: MethodFigure | null; answer: { text: string; math: boolean } | null }
export interface MethodReply { recipe: string; say: string; lesson: MethodLesson | null; chips: string[]; subject: string | null }

/** How long each pen action takes while he watches (ms). */
export const ACT: Record<Pen["do"], number> = { write: 1300, mark: 900, link: 800, dim: 400, show: 900 };

/** The page id of one piece of one line: the same piece always gets the same id. */
export const pid = (on: string, part: string) => "p-" + on + "-" + [...part].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);

/** Every piece of line `id` the pen will touch in the whole lesson, so each is wrapped once, before anything is drawn. */
export function partsOf(lesson: MethodLesson, id: string): string[] {
  const out: string[] = [];
  for (const s of lesson.steps) for (const p of s.pen) {
    if ((p.do === "mark" || p.do === "dim") && p.on === id) out.push(p.part);
    if (p.do === "link") { if (p.from.on === id) out.push(p.from.part); if (p.to.on === id) out.push(p.to.part); }
  }
  return [...new Set(out)];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const onlyIds = (ctx: { command?: string }) => ctx.command === "\\htmlId";

/** One written line as HTML, each touched piece wrapped: \htmlId in maths, a span in words. A piece that would break the maths is
 *  dropped, never the line. Pieces are swapped for placeholders longest first, so one wrap is never found inside another. */
export function lineHtml(lesson: MethodLesson, w: Extract<Pen, { do: "write" }>): string {
  let src = w.text;
  const slots: string[] = [];
  for (const part of partsOf(lesson, w.id).sort((a, b) => b.length - a.length).slice(0, 200)) {
    const i = src.indexOf(part);
    if (i < 0) continue;
    src = src.slice(0, i) + String.fromCharCode(0xe000 + slots.length) + src.slice(i + part.length);     // a private-use character: never in a piece
    slots.push(part);
  }
  const fill = (s: string, wrap: (p: string, before: string) => string) => s.replace(/[\ue000-\ue0ff]/g, (c, at: number) => wrap(slots[c.charCodeAt(0) - 0xe000], s[at - 1] ?? ""));
  if (w.math) {
    const wrap = (p: string, before: string) => { const t = `\\htmlId{${pid(w.id, p)}}{${p}}`; return before === "_" || before === "^" ? `{${t}}` : t; };   // a power or subscript needs its own group
    try { return katex.renderToString(fill(src, wrap), { trust: onlyIds, strict: false, throwOnError: true }); }
    catch { return katex.renderToString(w.text, { throwOnError: false, strict: false }); }
  }
  return fill(esc(src), (p) => `<span class="pt" id="${pid(w.id, p)}">${esc(p)}</span>`);
}

/** When each pen action of a step starts, and how long the step lasts (long enough for Cyph to finish saying it). */
export function plan(step: MethodStep): { at: number; pen: Pen }[] {
  let t = 250;
  return step.pen.map((pen) => { const at = t; t += ACT[pen.do] ?? 600; return { at, pen }; });
}
export function stepLength(step: MethodStep): number {
  const end = 250 + step.pen.reduce((t, p) => t + (ACT[p.do] ?? 600), 0);
  return Math.max(end + 900, 1000 + step.say.length * 60);
}
