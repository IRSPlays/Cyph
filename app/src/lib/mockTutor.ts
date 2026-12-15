/** The Tutor half of the mock server (cyph/core/tutor_api.py): each time the app asks how it is going, he gets one step
 *  further, so the waiting and the answer can both be clicked through in a plain browser. */
import type { TutorBody, TutorChat, TutorStep, TutorTurn } from "./types";

type Rec = Record<string, unknown>;
const BODY: TutorBody = {
  question: "Solve $\\dfrac{3}{x+1}+\\dfrac{2}{x-2}=1$", solution: "", answer: "$x=5.65$ or $x=0.354$", done: false,
  verdict: "Yes, it's meant to be a quadratic. All three of your lines are right.",
  lines: [{ t: "$3(x-2)+2(x+1)=(x+1)(x-2)$", mark: "ok" }, { t: "$3x-6+2x+2=x^2-x-2$", mark: "ok" }, { t: "$5x-4=x^2-x-2$", mark: "stuck" }],
  why_title: "Why it turns quadratic",
  why: "You multiplied both sides by $(x+1)(x-2)$. Those two brackets multiply to give an $x^2$, so you can't solve it like a normal linear equation.",
  step: "A quadratic needs $0$ on one side. Take away $5x$ and add $4$ on both sides:\n\n$$0=x^2-x-2-5x+4$$\n\nNow collect the like terms. What do you get?",
  cite: null,
};
const SOLUTION = "Bring everything to one side:\n\n$$x^2-6x+2=0$$\n\nIt doesn't factorise, so use the formula:\n\n$$x=\\frac{6\\pm\\sqrt{28}}{2}=3\\pm\\sqrt7$$";
const PLAN: TutorStep["k"][] = ["read", "solve", "check"];

export function createMockTutor(id: (p: string) => string, changed: () => void, subject: (ref?: string) => { id: string; name: string } | undefined, note: () => { id: string; title: string } | undefined) {
  const chats: TutorChat[] = [], files: Record<string, { mime: string; data: string }> = {};
  const now = () => new Date().toISOString();
  const begin = (c: TutorChat, b: Rec) => {
    const pics = ((b.images as { mime: string; data: string }[]) ?? []).map((p) => { const f = id("tf"); files[f] = p; return f; });
    const at = now(), t = { body: {}, error: "", created: at, steps: [] as TutorStep[] };
    c.turns.push({ ...t, id: id("v"), who: "me", want: String(b.want ?? ""), text: String(b.text ?? ""), pics, state: "done" },
      { ...t, id: id("v"), who: "cyph", want: String(b.want ?? ""), text: "", pics: [], state: "run", steps: [{ k: "read", state: "now" }] });
    c.updated = at;
    changed();
    return structuredClone(c);
  };
  const onward = (v: TutorTurn) => {
    if (v.body.verdict) { v.body = { ...v.body, solution: SOLUTION }; v.state = "done"; return; }
    const n = v.steps.length;
    v.steps = v.steps.map((s) => ({ ...s, state: "done" as const }));
    if (n < PLAN.length) { v.steps.push({ k: PLAN[n], state: "now", ...(PLAN[n] === "check" ? { n: BODY.lines.length } : {}) }); return; }
    const own = note();
    v.body = { ...BODY, cite: own ? { note_id: own.id, title: own.title, quote: "one side must be zero before you factorise" } : null };
    v.state = "done";
  };
  return {
    file: (fid: string) => files[fid],
    /** undefined: not a Tutor route */
    handle(method: string, route: string, b: Rec, fail: (status: number, detail: string) => unknown): unknown {
      const m = route.match(/^\/study\/tutor\/threads(?:\/([^/]+))?(?:\/(\w+))?$/);
      if (!m) return undefined;
      const [, tid, what] = m;
      if (!tid && method === "GET") return { threads: [...chats].sort((a, z) => z.updated.localeCompare(a.updated)).map(({ turns, ...c }) => { const l = turns[turns.length - 1]; return { ...c, state: l.state, solved: !!l.body.done }; }) };
      const said = String(b.text ?? "").trim() || ((b.images as unknown[]) ?? []).length || b.want;
      if (!tid) {
        if (!said) return fail(422, "Add a photo or type your question.");
        const s = subject(b.subject as string), at = now();
        const c: TutorChat = { id: id("tt"), subject_id: s?.id ?? null, subject: s?.name ?? "", title: String(b.text ?? "").slice(0, 40) || "Fractions equation", created: at, updated: at, turns: [] };
        chats.push(c);
        return begin(c, b);
      }
      const c = chats.find((x) => x.id === tid);
      if (!c) return fail(404, "That chat is gone.");
      const last = c.turns[c.turns.length - 1];
      if (method === "DELETE") { chats.splice(chats.indexOf(c), 1); changed(); return { ok: true }; }
      if (method === "PATCH") { const s = subject(b.subject as string); if (s) { c.subject_id = s.id; c.subject = s.name; } if (b.title) c.title = String(b.title); changed(); }
      else if (what === "say") { if (!said) return fail(422, "Add a photo or type something."); if (last.state === "run") return fail(409, "I'm still on your last message."); return begin(c, b); }
      else if (what === "stop") { if (last.state === "run") last.state = last.body.verdict ? "done" : "stopped"; }
      else if (what === "retry") { last.state = "run"; last.error = ""; last.steps = [{ k: "read", state: "now" }]; }
      else if (what === "solution") last.state = "run";
      else if (last.state === "run") { onward(last); if ((last.state as string) === "done") changed(); }
      return structuredClone(c);
    },
  };
}
