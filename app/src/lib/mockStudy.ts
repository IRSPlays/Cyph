/** The Study half of the in-memory mock server: same routes and shapes as cyph/core/study_api.py, with canned "model"

 *  answers, so Study can be built and clicked through in a plain browser. */
import { createMockSession } from "./mockSession";
import { writeLine } from "./mockInk";
import { inkBoxes } from "./notesCheck";
import { mockCyph } from "./mockLesson";
import { mockDissect, mockMistakeLesson, mockPatterns } from "./mockMistakes";
import { createMockTutor } from "./mockTutor";
import type { BoardItem, CheckLine, InkStroke, Look, LookAsk, NotesPage, PageCheck, PictureFix, StudyCard } from "./types";

type Rec = Record<string, unknown>;
const NOT_HANDLED = Symbol("not handled");
export { NOT_HANDLED };

const SUBJECTS: [string, string][] = [["Math", "#d9984a"], ["Chemistry", "#2f9d8f"], ["Physics", "#5dff7a"], ["Amath", "#f08a73"], ["English", "#b79df0"], ["SS", "#e0c36a"], ["Geog", "#7fb4e8"]];
const plus = (day: string, n: number) => { const d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fail = (status: number, detail: string) => Promise.reject({ status, detail });
let n = 0;
const id = (p: string) => `${p}${(++n).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function schedule(c: { interval: number; ease: number; reps: number; lapses: number }, grade: number, on: string) {
  let { interval, ease, reps, lapses } = c;
  if (grade === 0) { reps = 0; lapses++; ease = Math.max(1.3, ease - 0.2); interval = 0; }
  else if (grade === 1) { ease = Math.max(1.3, ease - 0.15); interval = reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2)); reps++; }
  else { interval = reps === 0 ? 1 : reps === 1 ? 3 : Math.max(1, Math.round(interval * ease)); ease = Math.min(3, ease + 0.05); reps++; }
  return { interval, ease: Math.round(ease * 1000) / 1000, reps, lapses, due: plus(on, interval) };
}

/** The mockup's ionic bonding page (devices.html screen 3), as the server's check view: 8 points, six lines read (line 4
 *  unsure), points 6 and 8 missing with their slides. Each line is written in mock ink (lib/mockInk) on every ruled line
 *  (RULE = 68 page units) from y 136, and its box is that ink's bounds, as the model would report it. */
const mockInk: InkStroke[] = [];
const mockLine = (n: number, text: string, p: Partial<CheckLine> = {}): CheckLine => {
  const w = writeLine(text, 96, 136 + (n - 1) * 68, n === 1 ? 25 : 22);
  mockInk.push(...w.strokes);
  return { n, text, box: w.box, conf: 0.92, mark: "ok", guess: "", fix: "", point: null, ...p };
};
/** The topic's eight points, in order, as the server's cached list has them (slide is where the teacher covers it). */
const MOCK_POINTS: { i: number; point: string; slide: number | null }[] = [
  { i: 1, point: "dot and cross diagram", slide: 12 }, { i: 2, point: "ions form by transferring electrons", slide: 10 },
  { i: 3, point: "opposite charges attract", slide: 11 }, { i: 4, point: "high melting point", slide: 13 },
  { i: 5, point: "metal plus non-metal", slide: 9 }, { i: 6, point: "conducts when molten or dissolved", slide: 14 },
  { i: 7, point: "giant lattice", slide: 11 }, { i: 8, point: "brittle", slide: 15 },
];

/** Marks the way the server does: a point is solid only when an ok line points at it, missing when no line does at all
 *  (a point on an unsure line is neither, until he confirms the line). Solid and missing come out in point order. */
type Point = { i: number; point: string; slide: number | null };
export function recount(v: PageCheck, points: Point[] = MOCK_POINTS): PageCheck {
  const okAt = new Set(v.lines.filter((l) => l.mark === "ok" && l.point != null).map((l) => l.point));
  const anyAt = new Set(v.lines.filter((l) => l.mark !== "none" && l.point != null).map((l) => l.point));
  const solid = points.filter((p) => okAt.has(p.i)).map((p) => ({ i: p.i, point: p.point }));
  const missing = points.filter((p) => !anyAt.has(p.i)).map((p) => ({ i: p.i, point: p.point, slide: p.slide }));
  return { ...v, solid, missing, covered: solid.length, total: points.length };
}

export const mockupPage: PageCheck = recount({
  page_id: "mockup", state: "done", topic_id: "", topic: "Ionic bonding", kind: "notes", changed: false, error: "",
  lines: [
    mockLine(1, "Ionic bonding: metal + non-metal", { point: 5 }),
    mockLine(2, "metal gives electrons to a non-metal", { point: 2 }),
    mockLine(3, "this makes positive and negative ions", { point: 3 }),
    mockLine(4, "giant lattiec of ions", { mark: "unsure", conf: 0.41, guess: "lattice", point: 7 }),
    mockLine(5, "high melting point (strong forces)", { point: 4 }),
    mockLine(6, "dot and cross diagram", { point: 1 }),
  ],
  missing: [], solid: [], covered: 0, total: 8, cards: 2, subject: "Chemistry", short: "Chem",
});
/** A blurt's sample points: the ionic bonding eight for that topic, else a small generic set named after the topic, so a
 *  lesson on the gaps never lists another topic's points. */
export function blurtPoints(topic: string): Point[] {
  if (topic.toLowerCase() === "ionic bonding") return MOCK_POINTS;
  const n = topic.toLowerCase();
  return [`what ${n} means`, `the key formula for ${n}`, `a worked example of ${n}`, `${n} in a diagram`, `the units in ${n}`, `a common mistake with ${n}`]
    .map((point, k) => ({ i: k + 1, point, slide: 3 + k }));
}
/** His ink in horizontal bands (strokes whose heights overlap or nearly touch), top to bottom: one read line each. */
function bands(strokes: InkStroke[]): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const b of inkBoxes(strokes).sort((a, z) => a[1] - z[1])) {
    const cur = out[out.length - 1];
    if (cur && b[1] <= cur[3] + 8) { cur[0] = Math.min(cur[0], b[0]); cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.max(cur[3], b[3]); }
    else out.push([...b]);
  }
  return out.map(([x0, y0, x1, y1]) => [Math.floor(x0 - 4), Math.floor(y0 - 4), Math.ceil(x1 + 4), Math.ceil(y1 + 4)]);
}
/** A blurt page marked the way the model would read it: one line per band of his real ink, so every mark sits beside it.
 *  All but the last band are solid points; the last (when there are two or more) is wrong, with its fix. */
export function mockupBlurt(strokes: InkStroke[], topic: string): PageCheck {
  const points = blurtPoints(topic);
  const ionic = points === MOCK_POINTS;
  const ok = ionic ? [5, 2, 1, 3, 7] : [1, 2, 3, 4];
  const reads = ionic ? ["metal + non-metal", "metal gives electrons to a non-metal", "dot and cross diagram", "opposite charges attract", "giant lattice of ions"] : points.map((p) => p.point);
  const wrong = ionic ? { point: 6, text: "conducts when solid", fix: "only when molten or dissolved" } : { point: 5, text: "units don't matter", fix: "always give the units" };
  const bs = bands(strokes);
  const lines: CheckLine[] = bs.map((box, k) => {
    const base = { n: k + 1, box, conf: 0.9, guess: "", fix: "" };
    if (bs.length >= 2 && k === bs.length - 1) return { ...base, text: wrong.text, mark: "wrong", fix: wrong.fix, point: wrong.point };
    if (k < ok.length) return { ...base, text: reads[ionic ? k : ok[k] - 1], mark: "ok", point: ok[k] };
    return { ...base, text: "", mark: "none", point: null };
  });
  const v = recount({ ...mockupPage, kind: "blurt", lines, cards: 0 }, points);
  return { ...v, cards: v.missing.length + lines.filter((l) => l.mark === "wrong").length };
}
/** The ink of mockupPage, stroke for stroke. */
export const mockupInk: InkStroke[] = mockInk;

/** Quiet-in-class preview switch: open the app with `?quiet` in the address (or run `localStorage.mockQuiet = "1"` and
 *  reload) and the mock reports quiet: true, so the "Quiet in class" chip shows. Remove either to turn it off. */
const mockQuiet = (): boolean => {
  try { return /[?&]quiet\b/.test(globalThis.location?.search ?? "") || globalThis.localStorage?.getItem("mockQuiet") === "1"; } catch { return false; }
};

/** The server writes page times in local time, without a zone. */
const localIso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);

export function createMockStudy(changed: (what: string) => void, today: () => string) {
  const subjects = SUBJECTS.map(([name, color], i) => ({ id: `s${i}`, name, color }));
  const sub = (ref?: string | null) => (ref ? subjects.find((s) => s.id === ref || s.name.toLowerCase() === ref.toLowerCase()) : undefined);
  const topics: { id: string; subject_id: string; name: string; why?: string; code?: string }[] = [];
  const topicOf = (sid: string, name?: string | null) => {
    if (!name) return null;
    let t = topics.find((x) => x.subject_id === sid && x.name.toLowerCase() === name.toLowerCase());
    if (!t) topics.push((t = { id: id("t"), subject_id: sid, name, code: `${sid}.${name.toLowerCase().replace(/\W+/g, "-")}` }));   // a syllabus code, so pickers offer it
    return t.id;
  };
  const topicName = (tid: string | null) => topics.find((t) => t.id === tid)?.name ?? null;
  /** A notebook's or board's topic: that subject's topic id, else a name (made if new); none without a subject. */
  const shelfTopic = (sid: string | null, ref: unknown) => {
    const r = String(ref ?? "").trim();
    if (!r || !sid) return "";
    return topics.find((x) => x.id === r && x.subject_id === sid)?.id ?? topicOf(sid, r) ?? "";
  };
  /** PATCH a notebook or board: only what is given changes; a blank name is refused. */
  const shelfEdit = (row: Rec, body: Rec): string | null => {
    if (body.subject == null && body.title == null && body.topic == null) return "nothing to change: give a subject, a name or a topic";
    if (body.title !== undefined && !String(body.title).trim()) return "a name cannot be blank";
    const sj = body.subject ? sub(body.subject as string) : undefined;
    if (body.subject && !sj) return "no such subject";
    const was = row.subject_id;
    if (sj) row.subject_id = sj.id;
    if (body.title !== undefined) row.title = String(body.title).split(/\s+/).filter(Boolean).join(" ").slice(0, 80);
    if (body.topic !== undefined && body.topic !== null) row.topic_id = shelfTopic(row.subject_id as string, body.topic);
    else if (row.subject_id !== was) row.topic_id = "";
    row.updated = new Date().toISOString();
    return null;
  };
  const chem = "s1";
  const notes: Rec[] = [];
  const addNote = (subject_id: string, title: string, body: string, topic: string | null, kind = "typed", source_id: string | null = null) => {
    const t = new Date().toISOString().slice(0, 19);
    const row = { id: id("n"), subject_id, source_id, topic_id: topicOf(subject_id, topic), title, body, kind, created: t, updated: t };
    notes.unshift(row);
    return row;
  };
  const view = (r: Rec) => ({ ...r, topic: topicName(r.topic_id as string | null) });
  const cards: StudyCard[] = [];
  const addCard = (subject_id: string, front: string, back: string, state: StudyCard["state"], topic: string | null, note_id: string | null = null): StudyCard => {
    const c = { id: id("c"), subject_id, topic_id: topicOf(subject_id, topic), topic, note_id, front, back, image_id: null, state, due: today(), interval: 0, ease: 2.5, reps: 0, lapses: 0 } as StudyCard;
    cards.unshift(c);
    return c;
  };
  const sources: Rec[] = [];
  const outputs: Record<string, Rec> = {};
  const attempts: Rec[] = [];
  const questions: Record<string, Rec> = {};
  const tests: Rec[] = [];
  const reviews: { card: string; grade: number; at: string }[] = [];
  const notebooks: Rec[] = [];
  const pages: Record<string, { id: string; notebook_id: string; idx: number; background: string; strokes: InkStroke[]; kind: "notes" | "blurt"; topic_id: string; updated?: string }> = {};
  const mockRoots: { topic_id: string; name: string; skill: string; from: string; level: "lower" | "upper" }[] = [
    { topic_id: "t-alg", name: "Algebraic manipulation and formulae", skill: "signs", from: "Physics", level: "lower" },
  ];
  const mockRootChecks = [
    { mistake_id: "m-mock", skill: "signs", name: "Signs when expanding and dividing", subject: "Math", topic_id: "t-alg",
      topic: "Algebraic manipulation and formulae", level: "lower" as const, state: "asked" as const,
      ask: "Expand −3(x − 4). What is the constant term?", from_topic: "Kinematics" },
  ];
  const checks: Record<string, PageCheck> = {};
  const pointsOf: Record<string, Point[]> = {};       // a blurt page's sample points (notes pages use the ionic eight)
  let seeded = false;
  const boards: { id: string; subject_id: string | null; title: string; updated: string; items: BoardItem[] }[] = [];
  const looks: Record<string, { now: Look; end: Partial<Look> }> = {};
  const tutor = createMockTutor(id, () => changed("study"), (r) => sub(r), () => notes[0] as { id: string; title: string } | undefined);

  // a little seed so the pages are not empty
  const seed = addNote(chem, "The mole", "A **mole** is $6.02\\times10^{23}$ particles.\n\nMolar mass is the mass of one mole, in $\\text{g mol}^{-1}$.\n\nFor water: $\\ce{H2O}$, $M_r = 18$.", "Mole concept");
  addCard(chem, "How many particles in one mole?", "$6.02\\times10^{23}$ (Avogadro's constant)", "approved", "Mole concept", seed.id as string);
  addCard(chem, "Unit of molar mass?", "$\\text{g mol}^{-1}$", "approved", "Mole concept", seed.id as string);
  addCard(chem, "Mass of 2 mol of $\\ce{H2O}$?", "36 g", "draft", "Mole concept", seed.id as string);
  addCard("s0", "Gradient of $y=3x+2$?", "3", "approved", "Linear graphs");
  // picture check: one card cut from a slide, with its new drawing-only picture waiting
  const picCard = addCard(chem, "In the diagram on page 4, what is the apparatus used to collect a gas over water?", "Gas jar over a beehive shelf", "approved", "Mole concept", seed.id as string);
  picCard.image_id = "img-old";
  const picFixes: PictureFix[] = [{ id: "x1", card_id: picCard.id, image_id: "img-new", old_image_id: "img-old", verdict: "keep", why: "the apparatus",
    front: "What is the apparatus in the diagram used to collect a gas over water?", back: picCard.back, old_front: picCard.front, old_back: picCard.back,
    problems: [], rewrote: false, status: "waiting", subject: "Chemistry", created: "" }];
  // six drafts waiting for his swipe, from slides he filed earlier (plan A drafts)
  const slides = { id: "rslides", subject_id: chem, title: "Chem L4 slides", kind: "pdf", file_id: null, status: "ready", error: "", created: today() + "T15:10:00", reviewed: 1 };
  for (const [f, k] of [["What is an ionic bond?", "The electrostatic attraction between oppositely charged ions."], ["Which electrons move when sodium bonds with chlorine?", "Sodium's one outer electron moves to chlorine."],
    ["Why do ionic compounds have high melting points?", "Strong attraction between ions in a giant lattice takes a lot of energy to overcome."], ["When does an ionic compound conduct electricity?", "When molten or dissolved, because the ions can move."],
    ["Charge on a magnesium ion?", "$\\ce{Mg^2+}$"], ["Formula of sodium chloride?", "$\\ce{NaCl}$"]] as const)
    (addCard(chem, f, k, "draft", "Ionic bonding") as unknown as Rec).source_id = slides.id;
  // one batch the model put on Unfiled, and one old free-text topic with a syllabus match
  const unfiled: { subject_id: string; name: string; count: number }[] = [{ subject_id: chem, name: "Electrolysis basics", count: 3 }];
  topicOf(chem, "Ionic bonding"); topicOf(chem, "Electrolysis");
  const freeTopic = topicOf(chem, "moles stuff")!;
  topics.find((t) => t.id === freeTopic)!.code = "u.moles-stuff";   // his own free-text topic: never offered as a syllabus topic
  const matches: { id: string; name: string; subject_id: string; code: string; suggest: { id: string; name: string } | null }[] = [{ id: freeTopic, name: "moles stuff", subject_id: chem, code: "", suggest: { id: topicOf(chem, "Mole concept")!, name: "Mole concept" } }];
  const levels: Record<string, "lower" | "upper"> = {};

  /** Days until the card is back for each rating, like the server's FSRS preview (rough, for the mock). */
  const preview = (c: StudyCard) => { const base = Math.max(1, c.interval); return { "1": 0, "2": Math.max(1, Math.round(base * 1.2)), "3": c.reps ? Math.round(base * c.ease) : 1, "4": c.reps ? Math.round(base * c.ease * 1.3) : 4 }; };
  const due = (subject?: string) => cards.filter((c) => c.state === "approved" && c.due <= today() && (!subject || c.subject_id === subject));
  const stats = (subject?: string) => {
    const mine = cards.filter((c) => !subject || c.subject_id === subject);
    const rv = reviews.filter((r) => !subject || cards.find((c) => c.id === r.card)?.subject_id === subject);
    const days = new Set(rv.map((r) => r.at));
    let streak = 0;
    for (let d = today(); days.has(d); d = plus(d, -1)) streak++;
    return { approved: mine.filter((c) => c.state === "approved").length, drafts: mine.filter((c) => c.state === "draft").length, suspended: mine.filter((c) => c.state === "suspended").length, due: due(subject).length, reviewed_today: rv.filter((r) => r.at === today()).length, streak, retention: rv.length ? rv.filter((r) => r.grade >= 1).length / rv.length : null, reviews_30d: rv.length };
  };
  const weak = (subject?: string) =>
    topics.filter((t) => !subject || t.subject_id === subject).map((t) => {
      const a = attempts.filter((x) => x.topic_id === t.id);
      const mx = a.reduce((s, x) => s + (x.max as number), 0);
      return { id: t.id, subject_id: t.subject_id, name: t.name, weakness: mx ? 1 - a.reduce((s, x) => s + (x.score as number), 0) / mx : 0 };
    }).filter((w) => w.weakness > 0.15).sort((a, b) => b.weakness - a.weakness);

  const HINTS = ["So the question is asking you to find what happens to the quantity in the middle step. It tests the mole concept.", "Think about which formula links mass, moles and molar mass.", "First step: write $n = m / M_r$ and substitute the numbers you are given.", "Worked solution: $n = 36/18 = 2\\text{ mol}$. So the mass of 2 mol of water is $2\\times18 = 36\\text{ g}$."];

  sources.push(slides);
  const engine = createMockSession({ subjects, topics, topicOf, cards, addCard: (s, f, bk, st, t) => addCard(s, f, bk, st, t), addNote, notes, sources, attempts, tests, reviews, review: (c, g) => { Object.assign(c, schedule(c, g, today()), { reps: c.reps + 0 }); reviews.push({ card: c.id, grade: g, at: today() }); }, changed, today, id });

  return async function handle(method: string, route: string, qs: URLSearchParams, b: Rec): Promise<unknown> {
    if (!route.startsWith("/study/")) return NOT_HANDLED;
    const mine = await engine(method, route, qs, b);
    if (mine !== undefined) {
      if (route === "/study/now" && mine && typeof mine === "object") {
        const vs = Object.values(checks);
        (mine as Rec).notes = { quiet: mockQuiet(), unchecked: Object.values(pages).filter((p) => !checks[p.id]).length, gaps: vs.reduce((a, v) => a + v.missing.length, 0), pages: vs.length, subjects: [...new Set(vs.map((v) => v.short).filter(Boolean))] };
        (mine as Rec).roots = mockRoots;
        (mine as Rec).root_checks = mockRootChecks;
      }
      return mine;
    }
    let m: RegExpMatchArray | null;
    const subject = qs.get("subject") ?? undefined;
    const sid = subject ? sub(subject)?.id : undefined;
    if (subject && !sid) return fail(404, "no such subject");
    if (route === "/study/today") {
      const ups = (tests as { date: string }[]).filter((t) => t.date >= today());
      return { subjects: subjects.map((s) => ({ ...s, due: due(s.id).length, drafts: cards.filter((c) => c.subject_id === s.id && c.state === "draft").length, approved: cards.filter((c) => c.subject_id === s.id && c.state === "approved").length })), stats: stats(), weak: weak().slice(0, 5), tests: ups.slice(0, 5) };
    }
    if (route === "/study/subjects") {
      if (method === "POST") {
        const name = String(b.name ?? "").trim();
        if (!name) return fail(422, "a subject needs a name");
        if (sub(name)) return fail(409, "that subject exists");
        const s = { id: id("s"), name, color: String(b.color ?? "#d9984a") };
        subjects.push(s);
        changed("study");
        return s;
      }
      return { subjects };
    }
    if (route === "/study/sources" && method === "POST") {
      const s = sub(String(b.subject));
      if (!s) return fail(404, "no such subject");
      const mime = String(b.mime);
      if (!["application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain"].includes(mime)) return fail(422, "PDF, picture (PNG/JPEG/WebP) or text only");
      const src = { id: id("r"), subject_id: s.id, title: String(b.title || "Untitled source"), kind: mime === "application/pdf" ? "pdf" : mime === "text/plain" ? "text" : "photo", file_id: id("f"), status: "processing", error: "", created: new Date().toISOString() };
      sources.unshift(src);
      setTimeout(() => {
        const body = b.text ? String(b.text) : "Cleaned up from your upload.\n\nKey idea: $v = u + at$.\n\nUnits: $\\text{m s}^{-1}$.";
        const note = addNote(s.id, src.title as string, body, "Imported", "import", src.id);
        outputs[src.id] = { clean_notes: body, summary: "A short summary of what you uploaded.", key_terms: JSON.stringify([{ term: "velocity", definition: "speed in a direction" }]), study_guide: "Read it once, then do three questions.", likely_questions: JSON.stringify(["State the equation for $v$."]) };
        src.status = "ready";
        void note;
        changed("study");
      }, 600);
      changed("study");
      return src;
    }
    if (route === "/study/sources") return { sources: sources.filter((s) => !sid || s.subject_id === sid) };
    if ((m = route.match(/^\/study\/sources\/([^/]+)\/page\/(\d+)$/)) && method === "GET") {
      if (!sources.find((s) => s.id === m![1])) return fail(404, "no such source");
      return { mime: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" };
    }
    if ((m = route.match(/^\/study\/sources\/([^/]+)$/))) {
      const i = sources.findIndex((s) => s.id === m![1]);
      if (i < 0) return fail(404, "no such source");
      if (method === "DELETE") { const kept = !!(sources[i] as Rec).flow; sources.splice(i, 1); changed("study"); return { ok: true, ...(kept ? { kept_notebook: true } : {}) }; }
      return { ...sources[i], outputs: outputs[m[1]] ?? {} };
    }
    if ((m = route.match(/^\/study\/sources\/([^/]+)\/retry$/))) { const s = sources.find((x) => x.id === m![1]); if (!s) return fail(404, "no such source"); s.status = "ready"; s.error = ""; changed("study"); return s; }
    const tutored = tutor.handle(method, route, b, fail);
    if (tutored !== undefined) return tutored;
    if (route.startsWith("/study/files/") && tutor.file(route.split("/")[3])) return tutor.file(route.split("/")[3]);
    if (route.startsWith("/study/files/")) return { mime: "application/pdf", data: "JVBERi0xLjQK" };
    if (route === "/study/notes" && method === "GET") {
      const text = (qs.get("q") ?? "").toLowerCase();
      return { notes: notes.filter((r) => (!sid || r.subject_id === sid) && (!text || `${r.title} ${r.body}`.toLowerCase().includes(text))).map((r) => ({ ...view(r), preview: String(r.body).slice(0, 160) })) };
    }
    if (route === "/study/notes" && method === "POST") {
      const s = sub(String(b.subject));
      if (!s) return fail(404, "no such subject");
      if (!String(b.body ?? "").trim()) return fail(422, "a note needs some text");
      const r = addNote(s.id, String(b.title || "Untitled"), String(b.body), (b.topic as string) || null);
      changed("study");
      return view(r);
    }
    if ((m = route.match(/^\/study\/notes\/([^/]+)$/))) {
      const i = notes.findIndex((r) => r.id === m![1]);
      if (i < 0) return fail(404, "no such note");
      if (method === "DELETE") { notes.splice(i, 1); changed("study"); return { ok: true }; }
      if (method === "PATCH") {
        const r = notes[i];
        if (b.title !== undefined) r.title = String(b.title);
        if (b.body !== undefined && String(b.body).trim()) r.body = String(b.body);
        if (b.topic !== undefined) r.topic_id = topicOf(r.subject_id as string, b.topic as string);
        r.updated = new Date().toISOString().slice(0, 19);
        changed("study");
      }
      return view(notes[i]);
    }
    if (route === "/study/search") {
      const w = (qs.get("q") ?? "").toLowerCase().split(/\W+/).filter((x) => x.length > 2);
      const hits = notes.filter((r) => !sid || r.subject_id === sid).map((r) => ({ note_id: r.id, title: r.title, text: String(r.body), score: w.filter((x) => String(r.body).toLowerCase().includes(x)).length / (w.length || 1) })).filter((h) => h.score > 0).sort((a, c) => c.score - a.score);
      return { results: hits.slice(0, 5) };
    }
    if (route === "/study/topics" && method === "GET") {
      return { topics: topics.filter((t) => !sid || t.subject_id === sid).map((t) => ({ ...t, cards: cards.filter((c) => c.topic_id === t.id && c.state === "approved").length, notes: notes.filter((r) => r.topic_id === t.id).length, weakness: weak().find((w) => w.id === t.id)?.weakness ?? 0 })), weak: weak(sid) };
    }
    if ((m = route.match(/^\/study\/topics\/([^/]+)$/))) {
      const t = topics.find((x) => x.id === m![1]);
      if (!t) return fail(404, "no such topic");
      const into = (b.merge_into as string) ?? topics.find((x) => x.id !== t.id && x.subject_id === t.subject_id && x.name.toLowerCase() === String(b.name ?? "").toLowerCase())?.id;
      if (into) {
        for (const l of [cards, notes, attempts] as { topic_id: unknown }[][]) l.forEach((r) => { if (r.topic_id === t.id) r.topic_id = into; });
        topics.splice(topics.indexOf(t), 1);
      } else if (String(b.name ?? "").trim()) t.name = String(b.name).trim();
      else return fail(422, "a topic needs a name");
      changed("study");
      return { ok: true };
    }
    if (route === "/study/stuck" && method === "GET") return { cards: [] };
    if (route === "/study/merges" && method === "GET") return { merges: [] };
    if (route === "/study/chapters" && method === "GET") return { chapters: [] };
    if (route === "/study/merges/run" && method === "POST") return { merged: 0, asked: 0 };
    if (/^\/study\/merges\/[^/]+\/undo$/.test(route) && method === "POST") return { ok: true };
    if (route === "/study/cards" && method === "GET") return { cards: cards.filter((c) => (!sid || c.subject_id === sid) && (!qs.get("state") || c.state === qs.get("state"))).map((c) => ({ ...c, topic: topicName(c.topic_id) })) };
    if (route === "/study/cards/draft") {
      const note = notes.find((r) => r.id === b.note_id);
      const s = note ? (note.subject_id as string) : sub(String(b.subject))?.id;
      if (!s) return fail(422, "give a note or some text");
      const topic = note ? topicName(note.topic_id as string) : null;
      const out = [addCard(s, "What is the key idea of this note?", String(note?.title ?? b.text ?? "").slice(0, 120) || "See the note", "draft", topic, (note?.id as string) ?? null), addCard(s, "State one fact from this note.", String(note?.body ?? b.text ?? "").slice(0, 120), "draft", topic, (note?.id as string) ?? null)];
      changed("study");
      return { cards: out };
    }
    if (route === "/study/cards" && method === "POST") {
      const s = sub(String(b.subject));
      if (!s) return fail(404, "no such subject");
      if (!String(b.front ?? "").trim() || !String(b.back ?? "").trim()) return fail(422, "a card needs a front and a back");
      const c = addCard(s.id, String(b.front), String(b.back), (b.state as StudyCard["state"]) ?? "approved", (b.topic as string) ?? null);
      changed("study");
      return c;
    }
    if (route === "/study/cards/approve-all" && method === "POST") {
      const s = b.subject ? sub(String(b.subject)) : undefined;
      const src = b.source_id ? String(b.source_id) : undefined;
      let approved = 0;
      for (const c of cards) {
        if (c.state !== "draft") continue;
        if (s && c.subject_id !== s.id) continue;
        if (src && (c as unknown as Rec).source_id !== src) continue;
        c.state = "approved"; c.due = today(); approved++;
      }
      changed("study");
      return { approved };
    }
    if ((m = route.match(/^\/study\/cards\/([^/]+)(?:\/(approve|review|image))?$/))) {
      const i = cards.findIndex((c) => c.id === m![1]);
      if (i < 0) return fail(404, "no such card");
      if (method === "DELETE") { cards.splice(i, 1); changed("study"); return { ok: true }; }
      const c = cards[i];
      if (m[2] === "approve") c.state = "approved";
      else if (m[2] === "image") { c.image_id = id("img"); }
      else if (m[2] === "review") {
        const r = b.rating !== undefined ? Number(b.rating) : Number(b.grade) + 1;
        if (![1, 2, 3, 4].includes(r)) return fail(422, "rating must be 1 to 4");
        const g = Math.min(2, r - 1);
        if (c.state !== "approved") return fail(409, "only approved cards can be reviewed");
        Object.assign(c, schedule(c, g, today()));
        reviews.push({ card: c.id, grade: g, at: today() });
      } else {
        for (const k of ["front", "back", "state"] as const) if (b[k] !== undefined && String(b[k]).trim()) (c as unknown as Rec)[k] = String(b[k]);
        if (b.image_id !== undefined) c.image_id = String(b.image_id).trim() || null;
        if (b.topic !== undefined) { c.topic_id = topicOf(c.subject_id, b.topic as string); c.topic = (b.topic as string) || null; }
      }
      changed("study");
      return { ...c, topic: topicName(c.topic_id) };
    }
    if (route === "/study/picture-check" || route === "/study/picture-check/run") {
      const waiting = picFixes.filter((f) => f.status === "waiting");
      return { fixes: waiting, waiting: waiting.length, left: 0, running: false, made: 0 };
    }
    if ((m = route.match(/^\/study\/picture-check\/([^/]+)$/)) && method === "POST") {
      const f = picFixes.find((x) => x.id === m![1]);
      if (!f) return fail(404, "no such picture check");
      if (f.status !== "waiting") return fail(409, "that picture check is already done");
      const c = cards.find((x) => x.id === f.card_id);
      const a = String(b?.action ?? "");
      if (a === "use" && c) { c.image_id = f.image_id; c.front = f.front; c.back = f.back; f.status = "used"; }
      else if (a === "keep") f.status = "kept";
      else if (a === "bin" && c) { c.state = "suspended"; f.status = "binned"; }
      else if (a === "retry") f.status = "waiting";
      else return fail(422, "action must be use, keep, bin or retry");
      changed("study");
      return f;
    }
    if (route === "/study/due") return { cards: due(sid).slice(0, Number(qs.get("limit") ?? 30)).map((c) => ({ ...c, topic: topicName(c.topic_id), next: preview(c) })) };
    if (route === "/study/drafts") { const rows = cards.filter((c) => c.state === "draft" && (!sid || c.subject_id === sid)).reverse().map((c) => ({ ...c, topic: topicName(c.topic_id), source_title: (sources.find((s) => s.id === (c as unknown as Rec).source_id)?.title as string) ?? "Cyph" })); return { cards: rows, count: rows.length }; }
    if ((m = route.match(/^\/study\/cards\/([^/]+)\/triage$/)) && method === "POST") {
      const i = cards.findIndex((c) => c.id === m![1]);
      if (i < 0) return fail(404, "no such card");
      if (b.action === "bin") { cards.splice(i, 1); changed("study"); return { ok: true, binned: m[1] }; }
      if (b.action !== "keep") return fail(422, "action must be keep or bin");
      const c = cards[i];
      for (const k of ["front", "back"] as const) if (typeof b[k] === "string" && (b[k] as string).trim()) c[k] = b[k] as string;
      if (typeof b.topic === "string" && b.topic.trim()) { c.topic_id = topicOf(c.subject_id, b.topic); c.topic = b.topic; }
      c.state = "approved"; c.due = today();
      changed("study");
      return { ...c, topic: topicName(c.topic_id) };
    }
    if (route === "/study/syllabus/unfiled") {
      if (method !== "POST") return { unfiled: unfiled.filter((u) => !sid || u.subject_id === sid) };
      const s = sub(String(b.subject ?? "")); const i = unfiled.findIndex((u) => u.subject_id === s?.id && u.name.toLowerCase() === String(b.name ?? "").toLowerCase());
      if (!s || i < 0) return fail(404, "nothing on Unfiled by that name");
      const t = topics.find((x) => x.id === b.topic || (x.subject_id === s.id && x.name.toLowerCase() === String(b.topic).toLowerCase()));
      if (!t || t.subject_id !== s.id) return fail(422, "file them under a topic of the same subject");
      const moved = unfiled.splice(i, 1)[0].count; changed("study"); return { moved };
    }
    if (route === "/study/syllabus/matches") return { matches };
    if ((m = route.match(/^\/study\/topics\/([^/]+)\/(map|level)$/)) && method === "POST") {
      const t = topics.find((x) => x.id === m![1]);
      if (!t) return fail(404, "no such topic");
      if (m[2] === "level") { if (b.level !== "lower" && b.level !== "upper") return fail(422, "level is lower or upper"); levels[t.id] = b.level; (t as Rec).level = b.level; changed("study"); return { ...t, level: b.level }; }
      const to = topics.find((x) => x.id === b.to);
      if (!to || to.subject_id !== t.subject_id) return fail(422, "map it to a topic of the same subject");
      for (const c of cards) if (c.topic_id === t.id) { c.topic_id = to.id; c.topic = to.name; }
      for (const r of notes) if (r.topic_id === t.id) r.topic_id = to.id;
      topics.splice(topics.indexOf(t), 1);
      matches.splice(matches.findIndex((x) => x.id === t.id), 1);
      changed("study");
      return to;
    }
    if (route === "/study/nudges") {
      const now = (await engine("GET", "/study/now", new URLSearchParams("device=desk"), {})) as { state: string; minutes: number; steps: { label: string }[] };
      if (now.state === "empty" || now.state === "idle") return { nudges: [] };
      const at = (d: string, hm: string) => `${d}T${hm}:00+08:00`;
      return { nudges: [0, 1].flatMap((i) => { const d = plus(today(), i); return [{ key: `study:${d}:usual`, at: at(d, "20:30"), kind: "nudge", title: "Mission ready", text: `${now.minutes} min: ${now.steps[0]?.label ?? "cards"}` },
        { key: `study:${d}:late`, at: at(d, "21:30"), kind: "nudge", title: "Still time", text: `${now.minutes} min, then you're free` }]; }) };
    }
    if (route === "/study/stats") return stats(sid);
    if (route === "/study/cyph") return mockCyph(String(b.message ?? ""));
    if (route === "/study/method/flag") return { saved: true, count: 1 };
    if (route === "/study/method") {
      if (!String(b.question ?? "").trim()) return fail(422, "which question?");
      const all = (await import("../ipad/study/method/examples.json")).default as { id: string; lesson: unknown }[];
      const s = String(b.subject ?? "").toLowerCase();
      const want = /add|a-?math/.test(s) ? "amath.stationary" : /math/.test(s) ? "math.cross" : /phys/.test(s) ? "physics.forces" : /chem/.test(s) ? "chem.mole" : /eng/.test(s) ? "english.impression" : "hum.inference";
      const ex = all.find((e) => e.id === want)!;
      return { recipe: ex.id, say: "Watch the pen. I'll do it the way your notes do.", lesson: ex.lesson, chips: ["Why does it work?", "Give me one to try"], subject: s || null };
    }
    if (route === "/study/cyph/cards") { changed("study"); return { saved: Array.isArray(b.cards) ? b.cards.length : 0 }; }
    if (route === "/study/tutor") {
      const step = Math.max(0, Math.min(3, Number(b.step ?? 0)));
      const hit = notes[0];
      return { step, stage: ["restate", "nudge", "first_step", "solution"][step], text: HINTS[step], last: step === 3, cites: hit ? [{ n: 1, note_id: hit.id, title: hit.title }] : [] };
    }
    if (route === "/study/practice") {
      const s = sub(String(b.subject));
      if (!s) return fail(404, "no such subject");
      const q = { id: id("q"), subject_id: s.id, kind: String(b.kind ?? "structured"), question: `(a) Define the mole. [1]\n(b) Calculate the mass of 2 mol of $\\ce{H2O}$. [3]`, marks: 4, topic: (b.topic as string) || weak(s.id)[0]?.name || "Mole concept" };
      questions[q.id] = q;
      return q;
    }
    if ((m = route.match(/^\/study\/practice\/([^/]+)\/answer$/))) {
      const q = questions[m[1]];
      if (!q) return fail(404, "that question has expired; ask for a new one");
      const answer = String(b.answer ?? "").trim();
      if (!answer) return fail(422, "write an answer first");
      const score = /36/.test(answer) ? 4 : /mole|mol/i.test(answer) ? 2 : 1;
      attempts.unshift({ id: id("a"), subject_id: q.subject_id, topic_id: topicOf(q.subject_id as string, q.topic as string), topic: q.topic, kind: q.kind, prompt: q.question, score, max: q.marks, feedback: score === 4 ? "Full marks." : "Check the units and the working.", at: new Date().toISOString() });
      delete questions[m[1]];
      changed("study");
      return { score, marks: q.marks, feedback: attempts[0].feedback, next: "Try one on molar mass." };
    }
    if (route === "/study/papers/mark") {
      const s = sub(String(b.subject));
      if (!s) return fail(404, "no such subject");
      const marks = Number(b.marks ?? 4);
      const score = Math.min(marks, String(b.answer ?? "").length > 3 ? marks - 1 : 0);
      attempts.unshift({ id: id("a"), subject_id: s.id, topic_id: topicOf(s.id, (b.topic as string) || "Papers"), topic: b.topic || "Papers", kind: "paper", prompt: b.question, score, max: marks, feedback: "Marked against " + (b.scheme ? "your scheme." : "the usual scheme."), at: new Date().toISOString() });
      changed("study");
      return { score, marks, feedback: attempts[0].feedback, next: "Redo the part you lost marks on." };
    }
    if (route === "/study/attempts") return { attempts: attempts.filter((a) => !sid || a.subject_id === sid) };
    if (route === "/study/tests" && method === "GET") return { tests };
    if (route === "/study/tests" && method === "POST") {
      const s = sub(String(b.subject));
      if (!s) return fail(404, "no such subject");
      const blocks = [7, 3, 1].map((k) => ({ id: id("e"), date: plus(String(b.date), -k) })).filter((x) => x.date >= today());
      const t = { id: id("x"), subject_id: s.id, title: String(b.title), date: String(b.date), plan_event_id: null, topics: (b.topics as string[]) ?? [], blocks };
      tests.push(t);
      changed("study");
      changed("plan");
      return { test: t, blocks };
    }
    if ((m = route.match(/^\/study\/tests\/([^/]+)$/)) && method === "DELETE") { const i = tests.findIndex((t) => t.id === m![1]); if (i < 0) return fail(404, "no such test"); tests.splice(i, 1); changed("study"); return { ok: true }; }
    const nbView = (nb: Rec) => ({ ...nb, topic_id: nb.topic_id ?? "", topic: topicName((nb.topic_id as string) || null) ?? "", pages: Object.values(pages).filter((p) => p.notebook_id === nb.id).sort((a, c) => a.idx - c.idx).map((p) => ({ id: p.id, idx: p.idx, background: p.background })) });
    const newPage = (nid: string, background = "lined", kind: "notes" | "blurt" = "notes", topic_id = "") => {
      if (!["lined", "grid", "blank", "dots"].includes(background)) throw { status: 422, detail: "background: lined, grid, dots or blank" };
      const idx = Math.max(0, ...Object.values(pages).filter((p) => p.notebook_id === nid).map((p) => p.idx)) + 1;
      const pid = id("p");
      return (pages[pid] = { id: pid, notebook_id: nid, idx, background, strokes: [], kind, topic_id });
    };
    // ---- notes check: any page with ink checks to the mockup's ionic bonding page
    const checkView = (pid: string): PageCheck => checks[pid] ?? { ...mockupPage, page_id: pid, state: "unchecked", lines: [], missing: [], solid: [], covered: 0, total: 0, cards: 0, topic: "", topic_id: "", subject: "", short: "" };
    const summary = (v: PageCheck) => ({ state: v.state, topic: v.topic, covered: v.covered, total: v.total, gaps: v.missing.length, unsure: v.lines.filter((l) => l.mark === "unsure").length, changed: v.changed });
    const nbSubject = (nid: string) => notebooks.find((x) => x.id === nid)?.subject_id as string | null | undefined;
    const runCheck = (pid: string): PageCheck => {
      const p = pages[pid];
      const cur = checks[pid];
      if (cur?.state === "done" && !cur.changed) return cur;
      if (!p.strokes.length) return (checks[pid] = { ...checkView(pid), state: "empty" });
      const sid = nbSubject(p.notebook_id);
      if (!sid) return (checks[pid] = { ...checkView(pid), state: "needs_subject" });
      const tid = p.topic_id || topicOf(sid, "Ionic bonding") || "";
      if (p.kind === "blurt") {
        const name = topicName(tid) ?? "";
        pointsOf[pid] = blurtPoints(name);
        return (checks[pid] = { ...mockupBlurt(p.strokes, name), page_id: pid, topic_id: tid, topic: name, subject: sub(sid)?.name ?? "", short: sub(sid)?.name ?? "" });
      }
      return (checks[pid] = { ...mockupPage, lines: mockupPage.lines.map((l) => ({ ...l })), page_id: pid, topic_id: tid, kind: p.kind, subject: sub(sid)?.name ?? "", short: sub(sid)?.name === "Chemistry" ? "Chem" : sub(sid)?.name ?? "" });
    };
    if (!seeded) {
      seeded = true;
      const nb = { id: id("b"), subject_id: chem, title: "Chem notes", updated: new Date().toISOString() };
      notebooks.push(nb);
      const pg = newPage(nb.id);
      pages[pg.id].strokes = mockupInk.map((st) => ({ ...st, pts: st.pts.map((q) => [...q]) }));
      runCheck(pg.id);
      // a second page today, not checked yet, and a Physics page from earlier in the week
      const pg2 = newPage(nb.id);
      pages[pg2.id].strokes = ["ions are charged particles", "sodium chloride"].flatMap((t, i) => writeLine(t, 96, 136 + i * 68).strokes);
      const ph = { id: id("b"), subject_id: "s2", title: "Kinematics", updated: new Date(Date.now() - 3 * 864e5).toISOString() };
      notebooks.push(ph);
      const pg3 = newPage(ph.id);
      pages[pg3.id].strokes = ["speed is distance over time", "velocity has a direction"].flatMap((t, i) => writeLine(t, 96, 136 + i * 68).strokes);
      pages[pg3.id].updated = localIso(new Date(ph.updated));
    }
    if ((m = route.match(/^\/study\/sources\/([^/]+)\/file$/)) && method === "POST") {
      const s = sources.find((x) => x.id === m![1]) as Rec | undefined;
      if (!s) return fail(404, "no such source");
      const sj = sub(String(b.subject));
      if (!sj) return fail(404, "no such subject");
      const mode = String(b.mode || (b.flow ? "flow" : "notes"));
      s.subject_id = sj.id;
      s.flow = mode === "flow";
      s.status = "ready";
      if (mode === "flow") {
        const nb = { id: id("b"), subject_id: sj.id, title: String(s.title || "Flow notes"), updated: new Date().toISOString() };
        notebooks.unshift(nb);
        newPage(nb.id, "blank");
        s.receipt = { summary: "Flow pages ready to ink.", drafts: 0, questions: 0, topic: "", missing: [], notebook: { id: nb.id, pages: 1 } };
      } else if (mode === "board") {
        const bd = { id: id("d"), subject_id: sj.id, title: String(s.title || "Freeform board"), updated: new Date().toISOString(), items: [] as BoardItem[] };
        boards.unshift(bd);
        s.receipt = { summary: "Imported 1 page onto a Freeform board.", drafts: 0, questions: 0, topic: "", missing: [], board: { id: bd.id, title: bd.title, pages: 1, skipped: 0 } };
      } else if (mode === "exam") {
        s.receipt = { summary: "Logged 2 weak spots from your graded paper.", drafts: 1, questions: 2, topic: "", missing: [], exam: { score: 28, max: 40, mistakes: 2, weak_topics: ["Mole concept"] } };
      }
      changed("study");
      return s;
    }
    if (route === "/study/notebooks" && method === "GET") return { notebooks: notebooks.map(nbView) };
    if (route === "/study/notebooks" && method === "POST") { const sj = sub(b.subject as string)?.id ?? null; const nb = { id: id("b"), subject_id: sj, title: String(b.title || "Notebook"), updated: new Date().toISOString(), topic_id: shelfTopic(sj, b.topic) }; notebooks.unshift(nb); newPage(nb.id); changed("study"); return nbView(nb); }
    if ((m = route.match(/^\/study\/notebooks\/([^/]+)$/))) { const nb = notebooks.find((x) => x.id === m![1]); if (!nb) return fail(404, "no such notebook"); if (method === "PATCH") { if (b.subject && !sub(b.subject as string)) return fail(404, "no such subject"); const bad = shelfEdit(nb, b); if (bad) return fail(422, bad); for (const k of Object.keys(checks)) if (pages[k]?.notebook_id === nb.id && checks[k].state === "needs_subject") delete checks[k]; changed("study"); return nbView(nb); } if (method === "DELETE") { notebooks.splice(notebooks.indexOf(nb), 1); for (const k of Object.keys(pages)) if (pages[k].notebook_id === nb.id) delete pages[k]; changed("study"); return { ok: true }; } return nbView(nb); }
    if ((m = route.match(/^\/study\/notebooks\/([^/]+)\/pages$/))) { if (!notebooks.find((x) => x.id === m![1])) return fail(404, "no such notebook"); try { const p = newPage(m[1], b.background as string); changed("study"); return p; } catch (e) { return Promise.reject(e); } }
    if ((m = route.match(/^\/study\/notebooks\/([^/]+)\/pdf\/data$/))) return { mime: "application/pdf", data: "JVBERi0xLjQK" };
    if ((m = route.match(/^\/study\/pages\/([^/]+)$/))) {
      const p = pages[m[1]];
      if (!p) return fail(404, "no such page");
      if (method === "DELETE") { if (Object.values(pages).filter((x) => x.notebook_id === p.notebook_id).length <= 1) return fail(409, "a notebook keeps at least one page"); delete pages[m[1]]; changed("study"); return { ok: true }; }
      if (method === "PUT") {
        p.strokes = ((b.strokes as InkStroke[]) ?? []).filter((s) => s.pts?.length); if (b.background) p.background = String(b.background);
        if (checks[p.id]?.state === "done") checks[p.id] = { ...checks[p.id], changed: true };   // like the server: stale until checked again
        changed("study");
      }
      return p;
    }
    if (route === "/study/mistakes" && method === "GET") {
      const pats = mockPatterns(localIso(new Date()).slice(0, 10));
      const s = qs.get("subject"); const name = s ? sub(s)?.name ?? s : "";
      return { patterns: name ? pats.filter((p) => p.subjects.includes(name)) : pats };
    }
    const mm = route.match(/^\/study\/mistakes\/([^/]+)\/(confirm|fix|lesson|root)$/);
    if (mm && mm[2] === "root") {
      const base = { skill: "signs", name: "Signs when expanding and dividing", subject: "Math", topic_id: "t-alg",
        topic: "Algebraic manipulation and formulae", level: "lower" as const, from_topic: "Kinematics" };
      if (method === "GET") return { root: { ...base, state: "asked", ask: "Expand −3(x − 4). What is the constant term?" } };
      if (b.skip) {
        const idx = mockRootChecks.findIndex((r) => r.mistake_id === mm[1]);
        if (idx >= 0) mockRootChecks.splice(idx, 1);
        changed("study");
        return { root: null };
      }
      const txt = String(b.text ?? "").trim();
      const nums = txt.replace(/−/g, "-").match(/-?\d+(?:\.\d+)?/g) ?? [];
      if (!txt || nums.length !== 1 || Number.isNaN(Number(txt.replace(/−/g, "-")))) return fail(422, "Just the number, please.");
      const ok = Number(nums[0]) === 12;
      const idx = mockRootChecks.findIndex((r) => r.mistake_id === mm[1]);
      if (idx >= 0) mockRootChecks.splice(idx, 1);
      if (!ok && !mockRoots.length) mockRoots.push({ topic_id: "t-alg", name: "Algebraic manipulation and formulae", skill: "signs", from: "Physics", level: "lower" });
      changed("study");
      return { root: { ...base, state: ok ? "cleared" : "confirmed", ask: null } };
    }
    if (mm && method === "POST") {
      if (mm[2] === "lesson") return mockMistakeLesson();
      const d = mockDissect("x^2 - 5x + 6 = 0\n(x+2)(x+3) = 0\nx = -2 or x = -3", 1);
      const right = (s: unknown) => String(s ?? "").replace(/\s/g, "") === "(x-2)(x-3)=0";
      if (mm[2] === "confirm") {       // No + his reading: re-dissected from it (server: Dissect.confirm), dropped if it holds up
        if (b.ok || !right(b.text)) return { dissect: { ...d, state: "confirmed", confirm: null, lines: d.lines.map((l) => (l.n === d.line && !b.ok ? { ...l, text: String(b.text) } : l)) } };
        return { dissect: null, say: "Then your working holds up. If the mark looks wrong, tap I THINK I'M RIGHT." };
      }
      const ok = right(b.text);
      changed("study");
      return { ok, say: ok ? `That's the step. Line ${d.line} is fixed.` : `Not yet: ${d.why}`,
        dissect: { ...d, state: ok ? "fixed" : d.state, lines: d.lines.map((l) => (ok && l.n === d.line ? { ...l, fix: String(b.text) } : l)) } };
    }
    if (route === "/study/checks" && method === "GET") {
      const rows: NotesPage[] = Object.values(pages).map((p) => {
        const nb = notebooks.find((x) => x.id === p.notebook_id)!;
        const s = sub(nb.subject_id as string | null);
        return { page_id: p.id, notebook_id: p.notebook_id, notebook: String(nb.title), subject_id: s?.id ?? null, subject: s?.name ?? "", short: s?.name === "Chemistry" ? "Chem" : s?.name ?? "", idx: p.idx, kind: p.kind, updated: p.updated ?? localIso(new Date(String(nb.updated))), check: checks[p.id] ? summary(checks[p.id]) : null };
      });
      return { quiet: mockQuiet(), pages: rows };
    }
    if ((m = route.match(/^\/study\/checks\/([^/]+)$/))) {
      if (!pages[m[1]]) return fail(404, "no such page");
      if (method === "PATCH") {
        const p = pages[m[1]]; const tid = String(b.topic_id ?? "");
        const t = topics.find((x) => x.id === tid);
        if (!t) return fail(404, "no such topic");
        p.topic_id = tid; delete checks[p.id]; const v = runCheck(p.id); v.topic_id = tid; v.topic = t.name; changed("study"); return v;
      }
      return checkView(m[1]);
    }
    if ((m = route.match(/^\/study\/pages\/([^/]+)\/check$/)) && method === "POST") { if (!pages[m[1]]) return fail(404, "no such page"); const v = runCheck(m[1]); changed("study"); return v; }
    if ((m = route.match(/^\/study\/pages\/([^/]+)\/card$/)) && method === "POST") {
      const p = pages[m[1]];
      if (!p) return fail(404, "no such page");
      const nb = notebooks.find((x) => x.id === p.notebook_id);
      const card = addCard(String(nb?.subject_id || chem), "What is sodium chloride?", "An ionic lattice of Na+ and Cl- ions.", "draft", null);
      changed("study");
      return { card, read: "Sodium chloride is an ionic lattice", conf: 0.92 };
    }
    if ((m = route.match(/^\/study\/checks\/([^/]+)\/confirm$/)) && method === "POST") {
      const v = checks[m[1]]; if (!v) return fail(404, "no such check");
      const l = v.lines.find((x) => x.n === Number(b.n)); if (!l) return fail(404, "no such line");
      l.text = String(b.text ?? l.text); l.mark = "ok"; l.guess = ""; l.conf = 1; const nv = (checks[m[1]] = recount(v, pointsOf[m[1]])); changed("study"); return nv;
    }
    if (route === "/study/blurts" && method === "POST") {
      const t = topics.find((x) => x.id === b.topic_id);
      if (!t) return fail(404, "no such topic");
      // like the server: one "Blurts" notebook per subject, a new blank page in it per blurt
      let nb = notebooks.find((x) => x.subject_id === t.subject_id && x.title === "Blurts");
      if (!nb) notebooks.unshift((nb = { id: id("b"), subject_id: t.subject_id, title: "Blurts", updated: new Date().toISOString() }));
      nb.updated = new Date().toISOString();
      const page = newPage(String(nb.id), "blank", "blurt", t.id);
      changed("study");
      return { page, notebook_id: nb.id };
    }
    const bdView = (bd: Rec) => ({ ...bd, topic_id: bd.topic_id ?? "", topic: topicName((bd.topic_id as string) || null) ?? "" });
    if (route === "/study/boards" && method === "GET") return { boards: boards.map(({ items, ...r }) => ({ ...bdView(r), items: (items as unknown[]).length })) };
    if (route === "/study/boards" && method === "POST") { const sj = sub(b.subject as string)?.id ?? null; const bd = { id: id("d"), subject_id: sj, title: String(b.title || "Board"), updated: new Date().toISOString(), items: [], topic_id: shelfTopic(sj, b.topic) }; boards.unshift(bd); changed("study"); return bdView(bd); }
    if ((m = route.match(/^\/study\/boards\/([^/]+)$/))) { const i = boards.findIndex((x) => x.id === m![1]); if (i < 0) return fail(404, "no such board"); if (method === "DELETE") { boards.splice(i, 1); changed("study"); return { ok: true }; } if (method === "PATCH") { const bad = shelfEdit(boards[i], b); if (bad) return fail(422, bad); changed("study"); } return bdView(boards[i]); }
    if ((m = route.match(/^\/study\/boards\/([^/]+)\/ask$/)) && method === "POST") {
      const bd = boards.find((x) => x.id === m![1]);
      if (!bd) return fail(404, "no such board");
      let sticky: BoardItem | null = null;
      if (b.add_sticky) {
        sticky = { id: id("i"), kind: "sticky", x: 120, y: 120, w: 200, h: 140, data: { text: "Check ion charges and state symbols.", color: "#c9f2c4", from: "cyph" } };
        bd.items.push(sticky);
      }
      changed("study");
      return { reply: "Your board looks well structured. Double-check the ion charges.", sticky };
    }
    if ((m = route.match(/^\/study\/boards\/([^/]+)\/(look|picture)$/)) && method === "POST") {
      const bd = boards.find((x) => x.id === m![1]), ids = (b.ids as string[]) ?? [];
      if (!bd) return fail(404, "no such board");
      const seen = bd.items.filter((x) => x.data?.from !== "cyph" && (!ids.length || ids.includes(x.id)));
      if (!seen.length) return fail(422, "There's nothing there for me to read yet.");
      if (m[2] === "picture") return { mime: "image/gif", data: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" };
      const box = (i: BoardItem) => ({ x: i.x, y: i.y, w: i.w, h: i.h }), ask = b.ask as LookAsk, half = Math.ceil(seen.length / 2);
      const part = (l: BoardItem[]) => { const x = Math.min(...l.map((i) => i.x)), y = Math.min(...l.map((i) => i.y)); return { x, y, w: Math.max(...l.map((i) => i.x + i.w)) - x, h: Math.max(...l.map((i) => i.y + i.h)) - y, state: "now" as const }; };
      const l: Look = { id: id("k"), board: bd.id as string, ask, state: "run", error: "", note: "", finds: [], again: 0, unsure: 0, reply: "", parts: (ids.length || half === seen.length ? [seen] : [seen.slice(0, half), seen.slice(half)]).map(part) };
      const end: Partial<Look> = ask === "check"
        ? { reply: "One thing is off.", finds: [{ note: "It sits below the axis, so $y$ is negative: $$y=-1$$", of: [seen[0].id], ...box(seen[0]) }] }
        : { reply: ask === "next" ? "Add one worked example next." : "It is the height of the curve, so it can go below zero.", note: ask === "explain" ? "sin 270\u00b0 = \u22121" : "" };
      looks[l.id] = { now: l, end };
      return l;
    }
    if ((m = route.match(/^\/study\/looks\/([^/]+?)(\/stop)?$/))) {
      const k = looks[m[1]];
      if (!k) return fail(404, "That look is gone. Ask me again.");
      if (k.now.state === "run") k.now = m[2] ? { ...k.now, state: "stopped" } : { ...k.now, ...k.end, state: "done", parts: k.now.parts.map((p) => ({ ...p, state: "done" as const })) };
      return k.now;
    }
    if ((m = route.match(/^\/study\/boards\/([^/]+)\/items\/batch$/)) && method === "POST") {
      const bd = boards.find((x) => x.id === m![1]);
      if (!bd) return fail(404, "no such board");
      const dels = (b.deletes as string[]) ?? [];
      bd.items = bd.items.filter((x) => !dels.includes(x.id));
      const ups = (b.upserts as Rec[]) ?? [];
      for (const u of ups) {
        const it = { id: (u.id as string) || id("i"), kind: u.kind, x: Number(u.x ?? 0), y: Number(u.y ?? 0), w: Number(u.w ?? 0), h: Number(u.h ?? 0), data: (u.data as Rec) ?? {} } as BoardItem;
        const idx = bd.items.findIndex((x) => x.id === it.id);
        if (idx >= 0) bd.items[idx] = it; else bd.items.push(it);
      }
      bd.updated = new Date().toISOString();
      changed("study");
      return { ...(b.light ? {} : { board: bd }), upserted: ups.length, deleted: dels.length };
    }
    if ((m = route.match(/^\/study\/boards\/([^/]+)\/text$/)) && method === "POST") {
      const bd = boards.find((x) => x.id === m![1]), ids = (b.ids as string[]) ?? [];
      if (!bd) return fail(404, "no such board");
      return bd.items.some((x) => ids.includes(x.id) && x.kind === "stroke") ? { text: "tan 60° = √3" } : fail(422, "There's no handwriting in that circle.");
    }
    if (route === "/study/presence") return method === "POST" ? { ok: true } : { devices: [] };
    if (route.startsWith("/study/live-ink")) return method === "POST" ? { seq: 1 } : { packets: [] };
    if (route === "/study/pen/recent") return { items: [] };
    if (route === "/study/pen/graph" && method === "POST") return { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#10150e"/></svg>' };
    if (route === "/study/pen/recognise" && method === "POST") return { text: "y = x^2", latex: "y = x^2", graph: "x**2", svg: "" };
    if (route === "/study/exams/start" && method === "POST") {
      const sj = sub(String(b.subject));
      return { id: id("ex"), subject: sj?.name ?? "Chemistry", minutes: Number(b.minutes ?? 45), total_marks: 2, questions: [{ id: "q1", ref: "Q1", topic: "Mole concept", text: "Calculate moles in 36 g of H2O.", marks: 2 }] };
    }
    if ((m = route.match(/^\/study\/exams\/([^/]+)\/submit$/)) && method === "POST") {
      return { id: m[1], score: 2, max: 2, items: [{ id: "q1", ref: "Q1", score: 2, max: 2, yours: "2 mol", key: "2 mol" }] };
    }
    if (route === "/study/coverage") {
      return { covered: 2, total: topics.length, pct: Math.round((2 / Math.max(1, topics.length)) * 100), topics: topics.slice(0, 8).map((t, i) => ({ id: t.id, name: t.name, level: "upper", cards: i < 2 ? 4 : 0, notes: i < 2 ? 1 : 0, questions: i < 2 ? 2 : 0, mastery: i < 2 ? 78 : null, covered: i < 2 })) };
    }
    if (route === "/study/real-marks") {
      if (method === "POST") return { id: id("a"), subject: String(b.subject), title: String(b.title), score: Number(b.score), max: Number(b.max) };
      return { avg_pct: 78, marks: [{ id: "a1", subject: "Chemistry", topic: "Mole concept", title: "WA2", score: 31, max: 40, at: today() }] };
    }
    if (route === "/study/listen") {
      if (method === "POST") {
        return { id: id("rt"), subject: String(b.subject), topic: "", title: "Quick Audio Briefing", chapters: [{ title: "Core Concept", script: "A mole is 6.02 times ten to the twenty-three particles." }, { title: "Exam Trap", script: "Always convert grams to moles using molar mass first." }], created: today() };
      }
      return { runthroughs: [] };
    }
    if ((m = route.match(/^\/study\/boards\/([^/]+)\/items(?:\/([^/]+))?$/))) {
      const bd = boards.find((x) => x.id === m![1]);
      if (!bd) return fail(404, "no such board");
      if (method === "DELETE") { bd.items = bd.items.filter((x) => x.id !== m![2]); changed("study"); return { ok: true }; }
      if (!["stroke", "text", "sticky", "shape", "connector", "image", "pdf_page", "link"].includes(String(b.kind))) return fail(422, "bad item kind");
      const it = { id: (b.id as string) || id("i"), kind: b.kind, x: Number(b.x ?? 0), y: Number(b.y ?? 0), w: Number(b.w ?? 0), h: Number(b.h ?? 0), data: (b.data as Rec) ?? {} } as BoardItem;
      const i = bd.items.findIndex((x) => x.id === it.id);
      if (i >= 0) bd.items[i] = it; else bd.items.push(it);
      bd.updated = new Date().toISOString();
      changed("study");
      return it;
    }
    return fail(404, `mock server has no ${method} ${route}`);
  };
}
