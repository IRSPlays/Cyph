/** A visual lesson: what Cyph plays instead of a wall of text. The server cleans every lesson (cyph/core/lessons.py), and the
 *  player below treats anything it does not know as a plain card, so a strange lesson is a plainer one, never a broken page. */

export type Mark = { x: number; y?: number; label: string };

export type Scene = { say: string; title?: string; action?: { label: string; kind: "topic"; id: string } } & (
  | { type: "callout"; tone: "tip" | "mnemonic" | "warn" | "idea"; text: string }
  | { type: "pascal"; rows: number; highlight: number | null }
  | { type: "build"; parts: { tex: string; tag: string }[]; result: string }
  | { type: "expand"; lines: { tex: string; note: string }[] }
  | { type: "table"; head: string[]; rows: string[][]; focus: number }
  | { type: "graph"; points: [number, number][]; marks: Mark[]; xlabel: string; ylabel: string }
  | { type: "numberline"; min: number; max: number; marks: Mark[]; shade?: [number, number] }
  | { type: "compare"; left: { title: string; items: string[] }; right: { title: string; items: string[] } }
  | { type: "flow"; nodes: string[]; loop: boolean }
);

export interface Lesson {
  title: string;
  hook: string;
  topic?: string;
  made_by: "code" | "cyph";
  scenes: Scene[];
  memory?: { mnemonic: string; tips: string[] };
  cards?: { front: string; back: string }[];
  check?: { ask: string; options: string[]; answer: number; why: string };
  /** The note or worksheet a mistake lesson was built from. */
  source?: string;
}

export interface CyphReply {
  say: string;
  lesson: Lesson | null;
  chips: string[];
  subject: string | null;
}

/** How long a scene stays up before the player moves on by itself: reading time for the narration, plus the time its own
 *  animation needs to play out. */
export function sceneMs(s: Scene): number {
  const read = 2200 + s.say.length * 48;
  const build =
    s.type === "pascal" ? 260 * s.rows + 800
    : s.type === "expand" ? 1100 * s.lines.length
    : s.type === "build" ? 520 * s.parts.length + 900
    : s.type === "table" ? 180 * s.rows.length + 900
    : s.type === "flow" ? 600 * s.nodes.length
    : s.type === "graph" ? 2600
    : 0;
  return Math.max(read, build + 1200);
}

export const tex = (t: string) => `$${t.replace(/\$/g, "")}$`;
