# Study v3 Phase 2, plan 3: Circle-to-card, Flow PDF import, the skill map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three things.
- On the iPad he lassoes a line of his handwriting and Cyph proposes a draft card from it.
- A Flow PDF export goes in as notebook pages, with his handwriting as the page picture, and Cyph reads it for notes and
  draft cards.
- A small hand-made skill map links Math and A-Math skills to the Physics, Chem and A-Math topics that use them. When a
  dissected mistake looks like it comes from one of those earlier skills, Cyph asks **one quick question** on that skill
  before he blames it. A confirmed root goes into the next mission, shows under Weak spots (lower sec included), and opens
  the mistake lesson with "you need X first".

**Architecture:**
- `cyph/core/skillmap.json` holds the curated skills: home topic code, the topic codes that use the skill, match words,
  and 3 number-answer check questions each. `cyph/core/skillmap.py` has pure helpers plus `SkillMap`, owned by `Engine`
  as `self.skills`.
- Plan 2's `Dissector` calls `SkillMap.trace(mid)` once a mistake counts, and puts `SkillMap.view(mid)` into its view as
  `root`.
- Root checks are marked **in code** (`answers.check`, number keys). The model only picks between skills that the code
  has already matched, and only when two or more match.
- `cyph/core/flow_import.py` renders a PDF's pages with pypdfium2, behind a lock and with page and pixel caps. It runs
  inside the existing inbox: `file_source(..., flow=True)`, then `_process`.
- Pages gain `image_id`. `render_page` draws it under the ink, so the notes check (plan 1) and the notebook PDF see it.
- `cyph/core/ink_card.py` (`InkCards`, owned by `StudyService` as `self.inkcards`) crops the rendered page to the lasso
  box and asks for one card.

**Tech Stack:** Python 3 / FastAPI / SQLite / Pillow / pypdfium2 (new in requirements; `session.page_png` already
imports it) / Gemini via `svc.ai.generate` and `generate_light`; React + TypeScript + Vite, vitest; unittest + FastAPI
TestClient.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md`. Sections used:
- §5 Phase 2 items 6 ("Circle-to-card + Flow PDF import into the same notebook") and 7 ("Skill map: Math/A-Math ->
  Physics/Chem links, root cause checked with one question").
- 3.3 last line (circle-to-card) and 3.11 last bullet (Flow import).
- 3.4 "Cross-subject root cause".
- 3.6 Skill map. It is used by dissection root cause, the planner ("fix the root first") and lessons ("you need X
  first, 2 minutes").
- 3.1 (the AI only picks; lower sec never dropped) and 3.2 (only marked work moves mastery).
- 6.1 (the dissect verdict's "cross-subject root-cause box") and 6.2 (Weak spots: "Lower sec topics stay hidden unless
  a mistake traces back to one"; My notes "+ Add slides, PDF or a Flow export").
- 7 (secrets, fakes).

**Phase 2 split, checked against §5:**
- Plan 1 covers items 1-2.
- Plan 2 covers 3-5. It defers the root cause and its one-question check to this plan, and stores a free-text `skill` on
  every mistake.
- This plan covers 6-7 and that deferral.
- No §5 Phase 2 item is left out.

**Rulings on spec gaps** (controller rulings in `.superpowers/sdd/plan2-review/plan3-rulings.md` are binding):
- Circle-to-card is iPad only (spec 3.3 says "on the iPad"). The PC has no pen.
- The skill map starts with exactly 8 skills (3.6 "start hand-curated and small"). Math → A-Math links are allowed
  (3.6 "grows later"), and so are same-subject roots on a different topic.
- No standalone skill-map screen. The map shows through the root-cause box, Weak spots, Today and the lesson.
- Imported Flow pages are checked only when he asks, and they stay out of My notes' recent list until he writes on one.
  This keeps a 60-page import from flooding the list or starting 60 model calls.
- One notebook per import. That still fits "one notebook system" (3.11): the pages are ordinary notebook pages, not a
  second store.
- Root checks answered with more than one value ("2 or 3") are a 422, the same as non-numbers.
- An unanswered root check shows on Today under "Coming up after" (6.1: "a skill-map prerequisite check").

**Runs after plans 1 and 2.** It uses their names and never redefines them:
- Plan 1: `NotesCheck` (`run`, `_run`, `pages`, `view`, `UNSURE`, `SHORT`), `render_page`, `PageCanvas`, `CheckMarks`,
  `NotebookFull`, `usePage`, `Tools`, `replyAction`, and the `ConfirmIn` / `CheckTopicIn` / `BlurtIn` models.
- Plan 2:
  - `Dissector` (`run`, `view`, `confirm`) and `Mistakes.lesson`;
  - the `mistakes` table and `COUNTED`;
  - `Engine.dissect` and `Engine.mistakes`;
  - the `LineConfirmIn` / `LineFixIn` / `MistakeLessonIn` models;
  - the TS `Dissect` type, `Dissection.tsx` and `MistakeLesson.tsx`;
  - the test helpers `DissectAI`, `DissectBase` and `typed_mistake()` in `tests/test_core_dissect.py`.
- If either plan has not landed, stop and report it.

**Mockups:**
- No approved mockup shows circle-to-card, the Flow import flow, or the skill map. Spec 6.1 lists them as "Not mocked
  yet", and nothing in the v3, d-, b- or p2- shots covers them. So:
  - Circle-to-card uses the light iPad notebook style of `shots/d-ipad-check.png`: white card, Cyph's green, the plan 1
    mark colours.
  - The Flow import is a checkbox and a receipt line in the existing inbox card. Its entry point is the dashed
    `+ Add slides, PDF or a Flow export` button in `pc.html` My notes / `shots/v3-notes.png`, which plan 1 already
    built.
  - The root-cause box sits in plan 2's `Dissection` card, in its paper style (6.1 names the box). The lower-sec rule
    comes from `pc.html` Weak spots, line 281.
- `board.html` / `shots/p2-b-pc.png` say "Third sign slip this week, so I'm adding a card for it", and p2-c says "Make it
  a card". Both are Pen to PC (phase 3) and are **not** built here.
- Do **not** build from `v3-ipad-*`, `v3-phones.png`, `devices-v1.html`, `index.html` or `pc-rejected*`.

## Global Constraints

- The AI never creates a topic or a skill. Every skill and link lives in `skillmap.json`, and the model may only return
  an id that code has already put in front of it (3.1). An id outside that list, a broken reply, or a failed call means
  **no root**. A model failure is never read as an answer.
- No blame without the one question (3.4). A root stays a guess (`asked`) until he answers its check. Only a wrong
  answer makes it `confirmed`. A right answer makes it `cleared`. Skip makes it `skipped` and blames nothing.
- Root check answers are marked in code by `answers.check` against a number key. Text that does not parse, or that holds more
  than one number (a hedge), is a 422 and changes nothing.
- A root check answer is a marked attempt of kind `quick` on the root topic (3.2). Nothing else in this plan writes
  attempts.
- A confirmed root calls `Engine.flag_topic(root_topic_id, f"root of a {subject} mistake")`, so the next mission takes
  it first (3.6 "fix the root first", using the existing flag path).
- Cards from circle-to-card and Flow imports are **drafts**, never approved (3.3).
- Show the reading (Goodnotes rule, 3.16): circle-to-card returns what Cyph read. Below `UNSURE` (0.6) Cyph asks
  `Did you write "{read}"?`.
- Untrusted text (handwriting reads, PDF contents, his answers) never reaches `eval` or sympy. The root check uses only
  `answers.check` number parsing.
- PDF bounds:
  - `MAX_FILE` (25 MB, already enforced in `put_file`);
  - `MAX_FLOW_PAGES = 60` pages imported, the rest reported;
  - each page rendered to fit inside `RENDER_W × RENDER_H = 1500 × 2121` px whatever its page size;
  - `MAX_READ_PAGES = 20` page pictures sent to the model;
  - all pypdfium2 calls (open, render, `to_pil().convert("RGB")`, bitmap/page/doc close) under one module lock
    `PDFIUM_LOCK`, because pdfium is not thread-safe and the pool has two workers. JPEG encoding happens outside the
    lock, on the converted copy;
  - pypdfium2 pinned to an exact version in `requirements-server.txt` (Task 5 says how to check it);
  - page pictures sent to the model are downscaled copies, 1000 px on the long side, JPEG quality 80;
  - a password-protected PDF fails with exactly `That PDF has a password. Export it from Flow again without one.`;
  - a file pdfium cannot open fails with `That file isn't a PDF I can open.`;
  - 0 pages fails with `That PDF has no pages.`, and no page drawn fails with `None of that PDF's pages would draw.`.
    Every failure comes before a notebook is made.
- A page picture is fitted inside `1000 × 1414` keeping its aspect, top-aligned and centred horizontally on white
  paper. It is never cropped or split (ruling). The client draws the same box (`object-fit: contain;
  object-position: top center`), so the server's render and the iPad agree.
- Page coordinates are plan 1's `PAGE_W = 1000`, `PAGE_H = 1414`.
- Every Cyph message ends with 2 or 3 reply buttons (3.17). The exception is the root box, which has its own input,
  `Check` and `Skip`.
- Secrets: no keys in logs, source or tests. Tests use fake AIs only (7). Never print `.env`, the `settings.json` token,
  `vertex-sa.json` or ssh keys. Exceptions are logged by type only, never with page text or his answers.

**Tests**
- No test class inherits test methods. Shared setup lives on base classes that have no `test_` methods.
- No placeholder bodies. Fakes return canned replies, but every assertion checks what **our code** did with them:
  state, rows, ids chosen, calls made or not made.

**Git**
- Commit as `git -c user.name=IRSPlays -c user.email=haziq@asirive.com commit`, with no co-author line.
- Stage files by name.
- Never stage `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`,
  `tests/test_voice_host.py`, or unrelated hunks of `cyph/core/app.py`.

**Checks**
- Python test command (the repo's `pytest tests` does not collect):
  `python -m pytest tests/test_core_*.py -q -p no:cacheprovider -k "not (KNOWN-K)"`. KNOWN-K is the list in
  `.superpowers/sdd/2026-12-13-study-engine/progress.md` line 69, minus `test_the_whole_loop_over_http`.
- Front-end checks: `npx vitest run`, `npx tsc --noEmit`, `npm run build`, all from `app/`.

## Review Focus

1. The root pick fails: the model call raises, the reply is broken JSON, or the id is outside the matched list. The
   mistake, its dissect view and its pattern are unchanged, `root` is `None`, and no flag or attempt is written.
   (Task 2)
2. He answers the root check with something that is not one number ("idk", "2 or 3"), answers twice, or answers
   after Skip. Those get a 422 and the state stays `asked`. The second answer and an answer after Skip get a 409.
   No duplicate attempt or flag. (Task 3)
3. A Flow PDF that is locked, corrupt, 0 pages, more than 60 pages, has one giant or very tall page, or has no page
   that will draw.
   - Locked, corrupt, empty and none-drawn fail with the exact message and create no notebook.
   - Over 60 imports 60 and says how many were left out.
   - Giant and tall pages render inside 1500 × 2121, and draw whole (not cropped) on the 1000 × 1414 page.
   - Two imports at once never run pdfium together, and `page_png` waits on the same lock. (Tasks 5 and 6)
4. Retry and Undo of a Flow import.
   - Retry reuses the notebook it already made, never makes a second one.
   - Undo removes the notebook and its page pictures **unless** he has written on one of its pages. Then the notebook
     stays and the inbox says "Kept the notebook, you wrote on it." (Tasks 6 and 10)
   - Moving the import to another subject moves its notebook too.
   - A 60-page import stays out of My notes' recent list and starts no automatic check until he writes on a page.
5. A lasso on a Flow page (picture, no strokes), over empty paper, on a notebook with no subject, or the same circle
   twice. A Flow page still offers Make a card from the lasso's own box (Tasks 8 and 11).
   - Empty paper or no subject: 422 and no model call.
   - A reply with an empty back: 502 and no card.
   - The same front from the same page: the existing draft comes back, with no new row. (Task 7)

---

### Task 1: The skill map data and its pure helpers

**Files:**
- Create: `cyph/core/skillmap.json`, `cyph/core/skillmap.py` (module functions only in this task)
- Test: `tests/test_core_skillmap.py` (new)

**Interfaces:**
- Produces in `skillmap.json`, exactly the eight skills below. `topic` is the skill's home syllabus code, `used_by`
  lists the syllabus codes that use it, `words` are lowercase substrings matched against plan 2's free-text `skill`, and
  each `checks` item is `{"text", "answer": number}`.

| id | name | topic | words | used_by | checks (text → answer) |
|---|---|---|---|---|---|
| `rearranging` | Rearranging formulae | `math.l.algebraic-manipulation-and-formulae` | `rearrang`, `subject of`, `change the subject`, `make the subject`, `transpos`, `isolat` | `physics.u.kinematics`, `physics.u.dynamics`, `physics.u.turning-effect-of-forces`, `physics.u.pressure`, `physics.u.energy-work-and-power`, `physics.u.thermal-properties-of-matter`, `physics.u.general-wave-properties`, `physics.u.current-of-electricity`, `physics.u.d-c-circuits`, `physics.u.practical-electricity`, `chemistry.u.chemical-calculations-mole-concept`, `amath.u.linear-law` | `v = u + at. Find a when v = 20, u = 5 and t = 3.` → 5; `P = F / A. Find A when P = 50 and F = 200.` → 4; `E = ½mv². Find v when E = 100 and m = 8 (v > 0).` → 5 |
| `signs` | Signs when expanding and dividing | `math.l.algebraic-manipulation-and-formulae` | `expand`, `bracket`, `dividing through`, `divide through`, `divide every term`, `negative sign`, `minus sign` | `amath.u.quadratic-functions-and-equations`, `amath.u.polynomials-and-partial-fractions`, `amath.u.binomial-expansion`, `amath.u.differentiation-and-its-applications`, `amath.u.kinematics`, `physics.u.kinematics` | `Expand −3(x − 4). What is the constant term?` → 12; `Expand (x − 5)(x + 2). What is the coefficient of x?` → -3; `Divide 6t² − 18t + 12 = 0 through by 6. What is the constant term?` → 2 |
| `ratio` | Ratio and proportion | `math.l.ratio-and-proportion` | `ratio`, `proportion` | `chemistry.u.chemical-calculations-mole-concept`, `chemistry.u.acids-bases-and-salts`, `chemistry.u.electrolysis` | `Share 45 in the ratio 2 : 7. What is the smaller part?` → 10; `2 mol of A react with 3 mol of B. How many mol of B react with 0.4 mol of A?` → 0.6; `x : 12 = 5 : 4. Find x.` → 15 |
| `gradient` | Gradient of a line | `math.u.coordinate-geometry` | `gradient`, `slope` | `physics.u.kinematics`, `amath.u.linear-law`, `amath.u.kinematics`, `chemistry.u.rate-of-reactions` | `Find the gradient of the line through (1, 3) and (5, 11).` → 2; `A line passes through (0, 8) and (4, 0). Find its gradient.` → -2; `y = 6 − 3x. What is the gradient?` → -3 |
| `differentiation` | Differentiation | `amath.u.differentiation-and-its-applications` | `differentiat`, `derivative`, `dy/dx`, `ds/dt`, `dv/dt`, `rate of change` | `amath.u.kinematics`, `physics.u.kinematics` | `y = 4x³. Find dy/dx when x = 2.` → 48; `s = 2t³ − 9t² + 12t. Find ds/dt when t = 0.` → 12; `y = x² − 6x. Find x where dy/dx = 0.` → 3 |
| `indices` | Indices and standard form | `math.u.indices-and-standard-form` | `standard form`, `indices`, `index law`, `power of 10`, `powers of ten` | `physics.u.physical-quantities-units-and-measurement`, `physics.u.general-wave-properties`, `physics.u.electromagnetic-spectrum`, `chemistry.u.chemical-calculations-mole-concept`, `amath.u.exponential-and-logarithmic-functions` | `0.00045 = 4.5 × 10ⁿ. Find n.` → -4; `(3 × 10⁴) × (2 × 10³) = 6 × 10ⁿ. Find n.` → 7; `Find 2⁵ ÷ 2².` → 8 |
| `percentage` | Percentage | `math.l.percentage` | `percent`, `%`, `efficiency`, `yield`, `purity` | `chemistry.u.chemical-calculations-mole-concept`, `physics.u.energy-work-and-power` | `What is 18 as a percentage of 72?` → 25; `A machine wastes 30 J of every 120 J put in. What is its efficiency in %?` → 75; `Expected 40 g, got 34 g. What is the percentage yield?` → 85 |
| `quadratics` | Solving quadratics | `math.u.quadratic-equations-and-functions` | `quadratic`, `factoris`, `roots`, `completing the square` | `amath.u.quadratic-functions-and-equations`, `amath.u.kinematics`, `amath.u.differentiation-and-its-applications`, `physics.u.kinematics` | `x² − 7x + 10 = 0. What is the larger root?` → 5; `t² − 3t + 2 = 0. What is the sum of the roots?` → 3; `x² = 2x + 15. What is the negative root?` → -3 |

- Produces in `skillmap.py`:
  - `load() -> list[dict]`: the skills as above. It reads the file once and returns a fresh copy each call. A broken
    file gives `[]` and a log line, never a crash. An entry with fewer than 3 checks, a non-number answer, or no
    `topic` is dropped.
  - `candidates(code: str) -> list[dict]`: the skills whose `used_by` holds `code` and whose `topic != code`.
    - Ruling: a same-subject root on a different topic counts, because A-Math kinematics really does rest on
      differentiation.
    - An empty code or `unfiled` gives `[]`.
  - `matching(text: str, skills: list[dict]) -> list[dict]`: the skills any of whose `words` occur in
    `text.lower()`, in file order.
  - `ROOT_STATES = ("", "asked", "confirmed", "cleared", "skipped")`.

- [ ] **Step 1: Write the failing tests** in `class TestSkillData(unittest.TestCase)`:

```python
def test_every_code_is_a_real_syllabus_topic(self):
    codes = {t["code"] for rows in syllabus.load().values() for t in rows}
    for s in skillmap.load():
        self.assertIn(s["topic"], codes, s["id"])
        self.assertTrue(set(s["used_by"]) <= codes, s["id"])

def test_eight_skills_three_number_checks_each(self):
    sk = skillmap.load()
    self.assertEqual([s["id"] for s in sk], ["rearranging", "signs", "ratio", "gradient", "differentiation", "indices", "percentage", "quadratics"])
    for s in sk:
        self.assertEqual(len(s["checks"]), 3)
        for c in s["checks"]:
            ok, _ = answers.check(str(c["answer"]), answers.key_from({"kind": "number", "values": [c["answer"]]}))
            self.assertIs(ok, True, c["text"])          # every key is markable by the same code that marks him

def test_candidates_cross_into_physics_kinematics(self):
    self.assertEqual([s["id"] for s in skillmap.candidates("physics.u.kinematics")],
                     ["rearranging", "signs", "gradient", "differentiation", "quadratics"])
    self.assertEqual(skillmap.candidates(""), [])
    self.assertEqual(skillmap.candidates("unfiled"), [])

def test_a_skill_is_never_its_own_topics_root(self):
    raw = {"skills": [{**GOOD_ENTRY, "id": "a", "topic": "math.u.inequalities", "used_by": ["math.u.inequalities", "physics.u.pressure"]}]}
    with patch.object(skillmap, "_raw", return_value=json.dumps(raw)):
        self.assertEqual(skillmap.candidates("math.u.inequalities"), [])
        self.assertEqual([s["id"] for s in skillmap.candidates("physics.u.pressure")], ["a"])

def test_bad_entries_are_dropped(self):
    raw = {"skills": [{**GOOD_ENTRY, "id": "two", "checks": GOOD_ENTRY["checks"][:2]},
                      {**GOOD_ENTRY, "id": "word", "checks": [*GOOD_ENTRY["checks"][:2], {"text": "q", "answer": "five"}]},
                      {**GOOD_ENTRY, "id": "home", "topic": ""},
                      {**GOOD_ENTRY, "id": "ok"}]}
    with patch.object(skillmap, "_raw", return_value=json.dumps(raw)):
        self.assertEqual([s["id"] for s in skillmap.load()], ["ok"])

def test_matching_uses_his_skill_words(self):
    c = skillmap.candidates("physics.u.kinematics")
    self.assertEqual([s["id"] for s in skillmap.matching("dividing through by 6", c)], ["signs"])
    self.assertEqual([s["id"] for s in skillmap.matching("rearranging the quadratic", c)], ["rearranging", "quadratics"])
    self.assertEqual(skillmap.matching("reading the graph axes", c), [])

def test_a_broken_file_is_an_empty_map(self):
    with patch.object(skillmap, "_raw", return_value="{not json"):
        self.assertEqual(skillmap.load(), [])
```

  - `_raw()` is the cached file read, the same pattern as `syllabus._load`. `load()` parses `_raw()` on every call, so
    patching `_raw` is enough. Clear `_raw`'s cache in `tearDown`.
  - `GOOD_ENTRY` is a module constant in the test file: id `ok`, topic `math.l.percentage`, used_by
    `["physics.u.pressure"]`, words `["percent"]`, and three checks with number answers.
  - The file's shape is `{"skills": [entry, ...]}`.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_skillmap.py -q -p no:cacheprovider`. Expected: FAIL
  (`No module named 'cyph.core.skillmap'`).
- [ ] **Step 3: Implement** the JSON and the helpers.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `study: the hand-made skill map (Math and A-Math into Physics, Chem and A-Math)`. Stage
  `cyph/core/skillmap.json`, `cyph/core/skillmap.py`, `tests/test_core_skillmap.py`.

---

### Task 2: Tracing a mistake to its root

**Files:**
- Modify: `cyph/core/skillmap.py` (class `SkillMap`)
- Modify: `cyph/core/study.py`. `StudyStore.__init__`'s column list gains `("mistakes", "root", "TEXT DEFAULT ''")`,
  `("mistakes", "root_state", "TEXT DEFAULT ''")`, `("mistakes", "root_q", "INTEGER DEFAULT -1")` and
  `("mistakes", "root_at", "TEXT DEFAULT ''")`.
- Modify: `cyph/core/session.py`. `Engine.__init__` sets `self.skills = SkillMap(self)` after `self.dissect` and
  `self.mistakes`.
- Modify: `cyph/core/dissect.py` (plan 2):
  - `Dissector.run` calls `self.eng.skills.trace(mid)` after the row is saved, when its state is `confirmed` (typed
    working).
  - `Dissector.confirm` calls it after the row becomes `confirmed` (both the Yes path and the re-dissected path).
  - `Dissector.view` adds `"root": self.eng.skills.view(mid)`.
- Test: `tests/test_core_skillmap.py`

**Interfaces:**
- Consumes:
  - Task 1;
  - plan 2's `mistakes` row (`subject_id`, `topic_id`, `etype`, `skill`, `state`, `question`, `his`, `right`, `why`)
    and `COUNTED`;
  - `generate_light(ai, system, prompt)` and `parse_json` (`study.py`);
  - `syllabus.subject_key`.
- Produces:
  - `ROOT_ASK = "Which earlier skill broke"`, the fakes' marker.
  - `NO_ROOT_TYPES = ("units", "sigfigs", "misread", "command")`.
  - `SkillMap.topic_for(code: str) -> tuple[str, str] | None`, returning `(subject_id, topic_id)`. The subject is the
    one whose `subject_key(name)` equals the code's prefix before the first `.`. The topic is the seeded row
    `SELECT id FROM topics WHERE subject_id=? AND code=?`. `None` if either is missing. Nothing is created.
  - `SkillMap.trace(mid: str) -> str | None`, returning the root skill id it set. It **never raises**: any exception is
    logged by type and returns `None` with the row untouched. Rules, in order:
    1. The row must exist, have `state` in `COUNTED`, and have `root_state == ""`. Otherwise return the current
       `root` or `None` (idempotent, at most one trace per mistake).
    2. `etype in NO_ROOT_TYPES` → `None`.
    3. `code` = the `topics.code` of the row's `topic_id`, and `cands = candidates(code)`. Empty → `None`.
    4. `hit = matching(row["skill"], cands)`.
       - 0 matches → `None`, with no model call. Ruling: nothing in his slip points earlier, so it is the topic's own
         skill. Every miss is logged at info on logger `cyph.study` as
         `skill map: no match for %r in %s` (his phrase cut to 80 characters, then the topic code), so the word lists
         can grow from real misses.
       - 1 match → that skill.
       - 2 or more → one `generate_light` call. The prompt starts `ROOT_ASK` and gives the question (≤ 600 chars),
         his step, the right step, `why`, his `skill` phrase, and the matched skills as `id: name`. Reply
         `{"skill": id or ""}`. Anything other than one of the matched ids, a broken reply, or an exception → `None`.
    5. The skill's home topic must resolve through `topic_for`, else `None`.
    6. Reuse: the latest other mistake with the same `root` and `root_state` in (`confirmed`, `cleared`) whose
       `root_at` is within 7 days. If there is one, copy its `root_state` and `root_at` (no new question) and return
       the id.
    7. Otherwise set `root = id`, `root_state = "asked"`, and `root_q = (number of mistakes that ever had this root
       and a root_q >= 0) % 3`, so the three checks rotate.
  - `SkillMap.view(mid: str) -> dict | None`. It is `None` when `root` is empty or `root_state` is `skipped`.
    Otherwise:

```text
{"skill": id, "name": skill name, "subject": home subject name, "topic_id": home topic id, "topic": home topic name,
 "level": "lower" | "upper", "state": "asked" | "confirmed" | "cleared",
 "ask": checks[root_q]["text"] if state == "asked" else None,          # the answer is never sent to a client
 "from_topic": the mistake's topic name}
```

**Test fixtures:**
- `class SkillAI(DissectAI)` in the test file. It keeps `root` (a dict or a raw string, or an `Exception` instance to
  raise) and its counter `roots`, answering prompts that contain `ROOT_ASK`. It checks the marker **before**
  delegating, and implements `generate_light` as the same dispatch.
- `class SkillBase(DissectBase)`, with no `test_` methods. Its `setUp` swaps in `SkillAI` the way `DissectBase` swaps in
  `DissectAI` (override `setUp` fully). Helpers:
  - `code_topic(code)` returns the seeded topic id for a code.
  - `mistake(code, skill, etype="sign", state="confirmed", days_ago=0, root="", root_state="", root_at="")` inserts a
    `mistakes` row with **named columns**: the subject from the code's prefix, `topic_id = code_topic(code)`, a fresh
    pattern row, `his="t² − 3t − 2 = 0"`, `right="t² − 3t + 2 = 0"`, `why="+12 ÷ 6 is +2"`, and
    `question="A particle moves so that s = 2t³ − 9t² + 12t…"`. It also inserts a `questions` row (same subject and
    topic) and an `attempts` row of kind `full` on it, and sets the mistake's `question_id` and `attempt_id` to them, so the row
    looks like one plan 2 made and `Mistakes.lesson` can load it. It returns the id.
- Double calls: `Dissector.run` and `Dissector.confirm` can both reach `trace` for the same row (typed working that is
  then re-confirmed). Rule 1 below makes the second call a no-op. `test_trace_twice_asks_once` pins it.

- [ ] **Step 1: Write the failing tests** in `class TestTrace(SkillBase)`:

```python
def test_one_matching_skill_is_asked_without_a_model_call(self):
    mid = self.mistake("physics.u.kinematics", "dividing through by 6")
    self.assertEqual(self.eng.skills.trace(mid), "signs")
    v = self.eng.skills.view(mid)
    self.assertEqual((v["state"], v["subject"], v["level"]), ("asked", "Math", "lower"))
    self.assertEqual(v["ask"], "Expand −3(x − 4). What is the constant term?")
    self.assertNotIn("answer", v)
    self.assertEqual(self.ai.roots, 0)

def test_two_matches_let_the_model_pick_only_between_them(self):
    mid = self.mistake("physics.u.kinematics", "rearranging the quadratic")
    self.ai.root = {"skill": "quadratics"}
    self.assertEqual(self.eng.skills.trace(mid), "quadratics")
    self.assertIn("rearranging: Rearranging formulae", self.ai.calls[-1])
    self.assertNotIn("gradient", self.ai.calls[-1])           # unmatched skills are never offered

def test_a_model_failure_or_an_outside_id_is_no_root(self):
    for bad in ("not json", {"skill": "gradient"}, {"skill": ""}, RuntimeError("down")):
        mid = self.mistake("physics.u.kinematics", "rearranging the quadratic"); self.ai.root = bad
        self.assertIsNone(self.eng.skills.trace(mid))
        row = self.store.one("SELECT root, root_state FROM mistakes WHERE id=?", (mid,))
        self.assertEqual((row["root"], row["root_state"]), ("", ""))
    self.assertEqual(self.eng.flags(), [])

def test_no_root_for_its_own_topic_units_open_rows_or_no_words(self):
    cases = [self.mistake("math.u.quadratic-equations-and-functions", "factorising"),
             self.mistake("physics.u.kinematics", "dividing through by 6", etype="units"),
             self.mistake("physics.u.kinematics", "dividing through by 6", state="open"),
             self.mistake("physics.u.kinematics", "reading the graph axes")]
    self.assertEqual([self.eng.skills.trace(m) for m in cases], [None] * 4)
    self.assertEqual(self.ai.roots, 0)

def test_a_recent_verdict_is_reused_not_asked_again(self):
    old = self.mistake("physics.u.kinematics", "dividing through", root="signs", root_state="confirmed", root_at=now_iso())
    mid = self.mistake("amath.u.kinematics", "expanding brackets")
    self.eng.skills.trace(mid)
    self.assertEqual(self.eng.skills.view(mid)["state"], "confirmed")

def test_trace_twice_asks_once(self):
    mid = self.mistake("physics.u.kinematics", "rearranging the quadratic"); self.ai.root = {"skill": "quadratics"}
    self.eng.skills.trace(mid); self.eng.skills.trace(mid)
    self.assertEqual(self.ai.roots, 1)
    self.assertEqual(self.store.one("SELECT root_q FROM mistakes WHERE id=?", (mid,))["root_q"], 0)

def test_a_miss_is_logged_with_phrase_and_topic(self):
    mid = self.mistake("physics.u.kinematics", "reading the graph axes")
    with self.assertLogs("cyph.study", level="INFO") as log:
        self.eng.skills.trace(mid)
    self.assertTrue(any("'reading the graph axes'" in m and "physics.u.kinematics" in m for m in log.output))

def test_checks_rotate(self):
    a = self.mistake("physics.u.kinematics", "dividing through"); self.eng.skills.trace(a)
    b = self.mistake("amath.u.kinematics", "dividing through"); self.eng.skills.trace(b)
    self.assertNotEqual(self.eng.skills.view(a)["ask"], self.eng.skills.view(b)["ask"])

def test_a_typed_dissection_carries_its_root(self):
    # plan 2's typed sign-slip, re-filed under Physics kinematics before marking
    self.ai.dissect = {**SIGN, "skill": "dividing through by 6"}
    d = self.typed_mistake_in("physics.u.kinematics")["dissect"]
    self.assertEqual(d["root"]["skill"], "signs")
```

  `typed_mistake_in(code)` on `SkillBase` is plan 2's `typed_mistake()` with the question's `topic_id` set to
  `code_topic(code)` first. Copy the body of `typed_mistake` and change only the topic.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_skillmap.py -q -p no:cacheprovider`. Expected: FAIL
  (`'Engine' object has no attribute 'skills'`).
- [ ] **Step 3: Implement** the columns, `SkillMap.__init__(self, eng)`, `topic_for`, `trace`, `view`, and the three
  plan 2 hooks.
- [ ] **Step 4: Run** `tests/test_core_skillmap.py`, `tests/test_core_dissect.py` and `tests/test_core_mistakes.py`.
  Expected: PASS. Plan 2's tests still pass because the `root` key is `None` for their mistakes.
- [ ] **Step 5: Commit** `study: trace a mistake to an earlier skill, asked about before it is blamed`.

---

### Task 3: The one quick question, and what a confirmed root changes

**Files:**
- Modify: `cyph/core/skillmap.py`
- Modify: `cyph/core/mistakes.py` (plan 2's `Mistakes.lesson`)
- Modify: `cyph/core/session.py` (`now()` gains `roots` and `root_checks`)
- Test: `tests/test_core_skillmap.py`

**Interfaces:**
- Consumes: Task 2; `answers.check`, `answers.key_from`; `StudyStore.add_attempt`; `Engine.flag_topic`.
- Produces:
  - `ROOT_REASON = "root of a {subject} mistake"`, formatted with the **mistake's** subject name.
  - `SkillMap.answer(mid: str, text: str) -> dict` returns `{"root": view}`:
    - The state must be `asked`, else `StudyError("that check is already answered", 409)`. An unknown `mid` gives
      `StudyError("no such mistake", 404)`.
    - Hedged answers first: `t = text.strip()[:60]`. If `re.findall(r"-?\d+(?:\.\d+)?", t.replace("−", "-"))` finds
      more than one number ("2 or 3", "12, maybe -12") → `StudyError("Just the number, please.", 422)`. Ruling: a
      hedge is not an answer, so it must not be marked right because one of its values matches.
    - `ok, _ = answers.check(t, key_from({"kind": "number", "values": [answer]}))`. `ok is None` → the same 422 with
      nothing written.
    - Write one attempt: `add_attempt(home_subject_id, home_topic_name, "quick", check text, t, 1 if ok else 0, 1, "", "")`,
      which gives `add_attempt` the topic **name** as it expects. Then
      `UPDATE attempts SET topic_id=? WHERE id=?` to the home topic id, because a name lookup could land on a
      same-named free-text topic and the attempt must land on exactly that syllabus topic.
    - Wrong → `root_state = "confirmed"` and `flag_topic(home_topic_id, ROOT_REASON.format(subject=mistake subject))`.
      Right → `cleared`. Either way `root_at = now_iso()`, then `svc.changed("study")`.
  - `SkillMap.skip(mid: str) -> dict`: from `asked` only (else 409), sets `skipped`. Returns `{"root": None}`.
  - `SkillMap.traced(days: int = 56) -> list[dict]`. One item per root topic that has a `confirmed` mistake with
    `root_at` within `days`, newest first: `{"topic_id", "name", "skill", "from": mistake subject name, "level"}`.
  - `SkillMap.pending(limit: int = 3) -> list[dict]`: the mistakes whose `root_state` is `asked`, newest first, as
    `{"mistake_id", **view}`. `view` already hides the answer.
  - `Engine.now()` gains `"roots": self.skills.traced()` and `"root_checks": self.skills.pending()`. Ruling: an
    unanswered check is not lost when he closes the dissection. It waits on Today under "Coming up after" (spec 6.1).
  - `Mistakes.lesson(mid, fresh)`: when `SkillMap.view(mid)` is `confirmed`, insert this scene right after the two
    code-built personal scenes:
    `{"type": "callout", "tone": "idea", "say": f"You need {name} first. Two minutes on that, then back to this.", "text": <same>, "action": {"label": "Two minutes on " + name, "kind": "topic", "id": root topic_id}}`.
    The Explainer ignores keys it does not know, so `action` is read by `MistakeLesson` (Task 9), which turns it into a
    button that calls the caller's `start("topic", id)`. The result gains `"root": view or None`. The cache (model
    part only) is unchanged.

- [ ] **Step 1: Write the failing tests** in `class TestAnswer(SkillBase)`. `setUp` makes
  `self.mid = self.mistake("physics.u.kinematics", "dividing through by 6")` and traces it, so the check asked is
  `Expand −3(x − 4)…` (answer 12).

```python
def test_a_wrong_answer_confirms_flags_and_records_marked_work(self):
    v = self.eng.skills.answer(self.mid, "-12")["root"]
    self.assertEqual(v["state"], "confirmed")
    home = self.code_topic("math.l.algebraic-manipulation-and-formulae")
    self.assertEqual([(f["topic_id"], f["reason"]) for f in self.eng.flags()], [(home, "root of a Physics mistake")])
    a = self.store.one("SELECT kind, score, max, topic_id FROM attempts WHERE kind='quick'")
    self.assertEqual((a["kind"], a["score"], a["max"], a["topic_id"]), ("quick", 0, 1, home))

def test_a_right_answer_clears_and_blames_nothing(self):
    self.assertEqual(self.eng.skills.answer(self.mid, "12")["root"]["state"], "cleared")
    self.assertEqual(self.eng.flags(), [])
    self.assertEqual(self.eng.skills.traced(), [])

def test_not_one_number_changes_nothing(self):
    for junk in ("idk", "", "2 or 3 maybe", "12 or -12", "12, 13"):     # a hedge holding the right answer is still 422
        with self.assertRaises(StudyError) as e: self.eng.skills.answer(self.mid, junk)
        self.assertEqual(e.exception.code, 422)
    self.assertEqual(self.eng.skills.view(self.mid)["state"], "asked")
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM attempts WHERE kind='quick'")["n"], 0)

def test_answering_twice_or_after_skip_is_409(self):
    self.eng.skills.answer(self.mid, "12")
    with self.assertRaises(StudyError) as e: self.eng.skills.answer(self.mid, "-12")
    self.assertEqual(e.exception.code, 409)
    other = self.mistake("chemistry.u.chemical-calculations-mole-concept", "mole ratio"); self.eng.skills.trace(other)
    self.assertIsNone(self.eng.skills.skip(other)["root"])
    with self.assertRaises(StudyError) as e: self.eng.skills.answer(other, "0.6")
    self.assertEqual(e.exception.code, 409)
    self.assertIsNone(self.eng.skills.view(other))

def test_unanswered_checks_wait_on_today(self):
    rc = self.eng.now("desk")["root_checks"]
    self.assertEqual([(r["mistake_id"], r["state"], r["ask"]) for r in rc],
                     [(self.mid, "asked", "Expand −3(x − 4). What is the constant term?")])
    self.assertNotIn("answer", rc[0])
    self.eng.skills.answer(self.mid, "12")
    self.assertEqual(self.eng.now("desk")["root_checks"], [])

def test_a_confirmed_lower_sec_root_is_traced_for_weak_spots(self):
    self.eng.skills.answer(self.mid, "-12")
    t = self.eng.skills.traced()
    self.assertEqual([(x["skill"], x["from"], x["level"]) for x in t], [("signs", "Physics", "lower")])
    self.assertEqual(self.eng.now("desk")["roots"], t)

def test_the_lesson_says_you_need_the_root_first(self):
    self.eng.skills.answer(self.mid, "-12"); self.ai.mlesson = LESSON
    L = self.eng.mistakes.lesson(self.mid)
    self.assertEqual(L["scenes"][2]["text"], "You need Signs when expanding and dividing first. Two minutes on that, then back to this.")
    self.assertEqual(L["scenes"][2]["action"], {"label": "Two minutes on Signs when expanding and dividing", "kind": "topic",
                                                "id": self.code_topic("math.l.algebraic-manipulation-and-formulae")})
    self.assertEqual(L["root"]["skill"], "signs")
```

  Import `LESSON` from `tests.test_core_mistakes` (plan 2's module constant). If plan 2 defined it inside a class,
  move it to module level there in this task.
- [ ] **Step 2: Run** the file. Expected: FAIL (`no attribute 'answer'`).
- [ ] **Step 3: Implement** `answer`, `skip`, `traced`, `pending`, the two `now()` fields and the lesson scene.
- [ ] **Step 4: Run** `tests/test_core_skillmap.py`, `tests/test_core_mistakes.py` and `tests/test_core_mission.py`.
  Expected: PASS.
- [ ] **Step 5: Commit** `study: one quick question settles the root; a confirmed root goes in the mission and the lesson`.

---

### Task 4: Root check routes

**Files:**
- Modify: `cyph/core/study_api.py`
- Test: `tests/test_core_skillmap.py` (`class TestRootApi(SkillBase)`, building the TestClient and device pairing the
  way `TestApi` in `tests/test_core_study.py` does, with a `tearDown` that closes the client)

**Interfaces:**
- Produces. Both routes sit behind `auth` and `guard`, and call `changed("study")`:
  - `POST /study/mistakes/{mid}/root` with body `RootAnswerIn {text: str = "", skip: bool = False}`. It calls
    `SkillMap.skip` when `skip`, else `SkillMap.answer`.
  - `GET /study/mistakes/{mid}/root` returns `{"root": SkillMap.view(mid)}`. An unknown mid gives 404.
- [ ] **Step 1: Write the failing tests:**
  - `test_answer_over_http`: trace a mistake, `POST {"text": "-12"}` → 200 with `root.state == "confirmed"`.
  - `test_not_a_number_is_422_over_http`: `{"text": "idk"}` → 422.
  - `test_skip_over_http`: `{"skip": true}` → 200 with `root` null.
  - `test_root_needs_a_token`: no header → 401.
- [ ] **Step 2: Run** the file. Expected: FAIL (404 on the route).
- [ ] **Step 3: Implement** the model and routes.
- [ ] **Step 4: Run** the full Python command. Expected: all pass except KNOWN-K.
- [ ] **Step 5: Commit** `study: routes for the root-cause check`.

---

### Task 5: Rendering a PDF's pages, safely

**Files:**
- Create: `cyph/core/flow_import.py`
- Modify: `requirements-server.txt` (add `pypdfium2==4.30.0`, an exact pin)
- Modify: `cyph/core/session.py` (`page_png` works under `PDFIUM_LOCK` and closes what it opens)
- Test: `tests/test_core_flow.py` (new). There is no fixture file: the locked and empty PDFs are built by hand at run
  time (ruling). No `pypdf` and no `qpdf`.

**Imports:**
- `flow_import.py` imports `pypdfium2 as pdfium` and `pypdfium2.raw as pdfium_c` at module top, and `StudyError`
  from `.study`.
- `study.py` imports `FlowImport` (Task 6) **inside** `StudyService.__init__`, so there is no import cycle.
- `session.py` imports `PDFIUM_LOCK` from `.flow_import` inside `page_png`, next to its existing lazy
  `import pypdfium2`.

**Interfaces:**
- Produces:
  - Constants:
    - `MAX_FLOW_PAGES = 60`, `MAX_READ_PAGES = 20`, `RENDER_W, RENDER_H = 1500, 2121`, `MODEL_SIDE = 1000`;
    - `PDFIUM_LOCK = threading.Lock()`, a plain `Lock` so a test can hold it.
  - Messages:
    - `LOCKED = "That PDF has a password. Export it from Flow again without one."`;
    - `UNREADABLE = "That file isn't a PDF I can open."`;
    - `EMPTY = "That PDF has no pages."`;
    - `NONE_DRAWN = "None of that PDF's pages would draw."`.
  - `_draw(doc, i) -> PIL.Image`. It is called only while `PDFIUM_LOCK` is held.
    - `page = doc[i]`; `w, h = page.get_size()`. `w <= 0` or `h <= 0` raises `ValueError`.
    - `bm = page.render(scale=min(RENDER_W / w, RENDER_H / h))`.
    - `img = bm.to_pil().convert("RGB")`. `convert` makes a copy that does not share pdfium's buffer.
    - `bm.close()` and `page.close()` in `finally`, so both close inside the lock.
  - `pdf_pages(data: bytes, limit: int = MAX_FLOW_PAGES) -> dict` returns
    `{"pages": [jpeg bytes], "total": int, "failed": [1-based PDF page numbers]}`:
    - `data[:5] != b"%PDF-"` → `StudyError(UNREADABLE)`, before pdfium is touched.
    - Everything from here to the closed document runs inside one `with PDFIUM_LOCK:`.
    - Open: `pdfium.PdfDocument(data)`.
      - A `pdfium.PdfiumError` whose `err_code == pdfium_c.FPDF_ERR_PASSWORD` → `StudyError(LOCKED)`.
      - Any other open error → `StudyError(UNREADABLE)`.
    - `try:` … `finally: doc.close()`.
      - 0 pages → `StudyError(EMPTY)`.
      - For `i` in `range(min(total, limit))`: `_draw(doc, i)`. An exception adds `i + 1` to `failed`, and the loop
        goes on.
      - No page drawn at all → `StudyError(NONE_DRAWN)`. This is raised here, so it always comes before any notebook
        exists (Task 6).
    - Outside the lock: each image is saved as JPEG quality 82.
    - Ruling on scanned PDFs: rendering never depends on a text layer, so a scanned or Flow (image-only) PDF takes the
      same path. No text extraction is needed.
  - `for_model(jpeg: bytes) -> bytes`: a copy scaled so its longer side is at most `MODEL_SIDE`, saved as JPEG
    quality 80. The stored page keeps the full 1500 px. Only what goes to the model is smaller.
  - `page_png`:
    - `with PDFIUM_LOCK:` around the open, the page render, `to_pil().convert("RGB")` and the closes;
    - `doc.close()` in a `finally` inside the lock;
    - page and bitmap closed after the copy;
    - PNG encoding happens outside the lock.
    - Its contract is unchanged: `None` when the page cannot be drawn.

**Test helpers** (module level in `tests/test_core_flow.py`, shared with Tasks 6 and 7). The file imports `io`, `os`,
`threading`, `time`, `ThreadPoolExecutor`, `patch`, `Image`/`ImageDraw`, `pypdfium2 as pdfium`, the module
`cyph.core.flow_import` (as `flow_import`) and its names, `page_png` from `cyph.core.session`, and `StudyError`.

```python
def pdf_of(n, size=(300, 420), resolution=72):
    """An image-only PDF (like a Flow export): n white pages, each with a black bar across the top tenth."""
    w, h = size
    pages = []
    for _ in range(n):
        im = Image.new("RGB", size, "white")
        ImageDraw.Draw(im).rectangle((0, 0, w, h // 10), fill="black")
        pages.append(im)
    buf = io.BytesIO()
    pages[0].save(buf, "PDF", save_all=True, append_images=pages[1:], resolution=resolution)
    return buf.getvalue()

def raw_pdf(objs, trailer=b""):
    """A minimal PDF written by hand: numbered objects, a correct xref table, and extra trailer keys."""
    out, offs = bytearray(b"%PDF-1.4\n"), []
    for i, body in enumerate(objs, 1):
        offs.append(len(out)); out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root 1 0 R " % (len(objs) + 1) + trailer + b">>\nstartxref\n%d\n%%%%EOF\n" % x
    return bytes(out)

CATALOG = b"<< /Type /Catalog /Pages 2 0 R >>"
ONE_PAGE = [CATALOG, b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>", b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"]

def locked_pdf():
    """Standard security handler with random /O and /U: no password, the empty one included, opens it."""
    hx = lambda n: os.urandom(n).hex().encode()
    enc = b"<< /Filter /Standard /V 1 /R 2 /O <" + hx(32) + b"> /U <" + hx(32) + b"> /P -4 >>"
    return raw_pdf(ONE_PAGE + [enc], b"/Encrypt 4 0 R /ID [<" + hx(16) + b"> <" + hx(16) + b">] ")

def empty_pdf():
    return raw_pdf([CATALOG, b"<< /Type /Pages /Kids [] /Count 0 >>"])

def fail_on(k, real):
    """A _draw that raises for 0-based page k and draws the rest."""
    def draw(doc, i):
        if i == k:
            raise RuntimeError("bad page")
        return real(doc, i)
    return draw
```

- [ ] **Step 1: Pin and check the library.**
  - Run `pip install pypdfium2==4.30.0`, then `pip show pypdfium2`. Expected: `Version: 4.30.0`.
  - Run `python -c "import pypdfium2 as p, pypdfium2.raw as c; e = p.PdfiumError('x', err_code=c.FPDF_ERR_PASSWORD); print(e.err_code)"`.
    Expected: `4`. This proves `PdfiumError` carries `err_code` in the pinned version.
  - If that raises `TypeError`, the pin lacks `err_code`. Then `pdf_pages` reads `pdfium_c.FPDF_GetLastError()` inside
    the lock, right after the failed open, and compares that with `FPDF_ERR_PASSWORD`. Say which way was used in the
    commit message. `test_locked_empty_and_junk_fail_with_his_words` covers both.
- [ ] **Step 2: Write the failing tests** in `class TestPdfPages(unittest.TestCase)`:

```python
def test_an_image_only_pdf_renders_every_page(self):
    got = pdf_pages(pdf_of(3))
    self.assertEqual((len(got["pages"]), got["total"], got["failed"]), (3, 3, []))
    im = Image.open(io.BytesIO(got["pages"][0]))
    self.assertEqual((im.format, im.size), ("JPEG", (1500, 2100)))     # 300x420 pt at scale min(5, 5.05)
    self.assertLess(sum(im.getpixel((750, 100))), 100)                 # the bar is there: it really drew

def test_more_pages_than_the_cap_are_counted_not_rendered(self):
    got = pdf_pages(pdf_of(62, size=(40, 56)))
    self.assertEqual((len(got["pages"]), got["total"]), (60, 62))

def test_giant_and_tall_pages_are_scaled_into_bounds(self):
    for size, res in (((3000, 200), 10), ((300, 4000), 72)):
        im = Image.open(io.BytesIO(pdf_pages(pdf_of(1, size=size, resolution=res))["pages"][0]))
        self.assertLessEqual(im.size[0], RENDER_W); self.assertLessEqual(im.size[1], RENDER_H)

def test_locked_empty_and_junk_fail_with_his_words(self):
    for data, msg in ((locked_pdf(), LOCKED), (empty_pdf(), EMPTY), (b"hello", UNREADABLE), (b"%PDF-1.4 truncated", UNREADABLE)):
        with self.assertRaises(StudyError) as e: pdf_pages(data)
        self.assertEqual(str(e.exception), msg)

def test_a_page_that_will_not_draw_is_listed_and_none_drawn_is_an_error(self):
    with patch.object(flow_import, "_draw", fail_on(1, flow_import._draw)):
        self.assertEqual(pdf_pages(pdf_of(3))["failed"], [2])
    with patch.object(flow_import, "_draw", side_effect=RuntimeError("bad")):
        with self.assertRaises(StudyError) as e: pdf_pages(pdf_of(2))
    self.assertEqual(str(e.exception), NONE_DRAWN)

def test_pdfium_work_never_overlaps(self):
    live, peak, real = [0], [0], flow_import._draw
    def spy(doc, i):
        live[0] += 1; peak[0] = max(peak[0], live[0]); time.sleep(0.02)
        try: return real(doc, i)
        finally: live[0] -= 1
    with patch.object(flow_import, "_draw", spy), ThreadPoolExecutor(2) as ex:
        a, b = ex.submit(pdf_pages, pdf_of(3)), ex.submit(pdf_pages, pdf_of(3))
        self.assertEqual((len(a.result()["pages"]), len(b.result()["pages"])), (3, 3))
    self.assertEqual(peak[0], 1)

def test_page_png_waits_for_the_same_lock(self):
    done = threading.Event()
    t = threading.Thread(target=lambda: (page_png("application/pdf", pdf_of(1), 1), done.set()))
    with PDFIUM_LOCK:
        t.start()
        self.assertFalse(done.wait(0.3))           # blocked while the import holds pdfium
    self.assertTrue(done.wait(5)); t.join()

def test_the_model_copy_is_small(self):
    page = pdf_pages(pdf_of(1))["pages"][0]
    self.assertEqual(max(Image.open(io.BytesIO(for_model(page))).size), MODEL_SIDE)
```

  - The two lock tests must fail without the lock. In Step 4, delete the `with PDFIUM_LOCK:` line in `pdf_pages`
    (and separately in `page_png`), run each test, see it fail (peak 2, `done` set early), then restore the line.
  - pdfium is expected to open the `/Count 0` file and report 0 pages. If the pinned version refuses to open it
    instead, the result is `UNREADABLE`. Then change only that row of the test to `UNREADABLE`, and say so in the
    commit message. Either way the file never makes a notebook.
- [ ] **Step 3: Run** `python -m pytest tests/test_core_flow.py -q -p no:cacheprovider`. Expected: FAIL
  (`No module named 'cyph.core.flow_import'`).
- [ ] **Step 4: Implement** `flow_import.py`, the requirement line and `page_png`. Do the lock-removal check above.
- [ ] **Step 5: Run** `tests/test_core_flow.py` and `tests/test_core_inbox.py`. Expected: PASS.
- [ ] **Step 6: Commit** `study: render PDF pages with page, size, password and thread limits`. Stage
  `cyph/core/flow_import.py`, `cyph/core/session.py`, `requirements-server.txt`, `tests/test_core_flow.py`.

---

### Task 6: A Flow export becomes notebook pages, and Cyph reads it

**Files:**
- Modify: `cyph/core/study.py`:
  - `("pages", "image_id", "TEXT DEFAULT ''")` in the column list;
  - `add_page(..., image_id="")`;
  - `page()` returns `image_id` (`p.get("image_id") or ""`);
  - `notebook()` page rows include `image_id`;
  - `render_page(page: dict, image: bytes | None = None)`;
  - new `StudyStore.page_image(page: dict) -> bytes | None`;
  - `notebook_pdf` passes the picture;
  - `file_source(sid, subject_ref, topic_id=None, flow=False)`;
  - a `flow` branch in `_process`;
  - `_receipt` gains `notebook`;
  - `remove_source` and `move_source` handle flow sources.
- Modify: `cyph/core/flow_import.py` (`FlowImport` helper, owned by `StudyService` as `self.flow`)
- Modify: `cyph/core/notes_check.py` (plan 1):
  - `_read` (line 234) renders `render_page(page, store.page_image(page))`;
  - `_run` treats a page with an `image_id` as not empty;
  - `pages()` leaves out pages that have an `image_id` and no strokes.
- Modify: `cyph/core/study_api.py`:
  - `FileIn.flow: bool = False`, passed through;
  - `DELETE /study/sources/{rid}` returns `{"ok": True, "kept_notebook": bool}`.
- Test: `tests/test_core_flow.py`

**Interfaces:**
- Consumes: Task 5; the existing inbox (`import_source`, `file_source`, `_process`, `_receipt`, `retry`,
  `StudyStore.remove_source`, `StudyStore.move_source`, `put_file`, `get_file`); `NotesCheck`.
- Produces:
  - `StudyStore.page_image(page) -> bytes | None`. It returns `get_file(page["image_id"])[1]` when `image_id` is set
    and the file exists, and `None` otherwise. It never raises.
  - `render_page(page, image=None)`:
    - With `image`: open it and convert to RGB. Scale by `s = min(1000 / w, 1414 / h)`, keeping the aspect. Paste it
      at `((1000 - nw) // 2, 0)`, top-aligned and centred, after the background and before the strokes.
    - Ruling: never crop or split. A tall page gets white paper at the sides. Bytes that do not open draw no picture
      and do not raise.
    - Every caller passes `store.page_image(page)`:
      - `notes_check.py:234` `_read`;
      - `study.py:1815` `notebook_pdf`, as
        `imgs = [render_page(pg, self.store.page_image(pg)) for pg in (self.store.page(p["id"]) for p in nb["pages"])]`;
      - Task 7's crop.
  - `file_source(..., flow=True)` on a source whose file is not `application/pdf` →
    `StudyError("Only a PDF can go in as notebook pages.")`, before the status changes. Otherwise it sets
    `sources.kind = "flow"` in the same `UPDATE` that sets the subject.
  - `FlowImport.pages_for(sid: str) -> dict` returns `{"notebook_id", "images": [file ids], "pdf_pages": [ints], "total", "failed"}`:
    - **Idempotent**. If `source_outputs.flow` holds a notebook id that still exists, it returns the stored value
      with no rendering. That is how `retry` reuses the notebook.
    - Otherwise:
      1. Call `pdf_pages(original)`. Any `StudyError` propagates, so no notebook exists yet.
      2. `put_file` each JPEG as `"{title} p{n}.jpg"`, `image/jpeg`.
      3. Make the notebook `{source title}` in the source's subject. The first page from `add_notebook` gets the first
         picture with `UPDATE pages SET image_id=?, background='blank'`. The rest come from
         `add_page(nid, "blank", image_id=fid)`.
      4. Store the value as JSON in `source_outputs` kind `flow`. `pdf_pages` is the PDF page number of each picture,
         which skips the failed ones.
    - Ruling: one notebook per import (spec 3.11 "one notebook system": these are ordinary notebook pages).
  - `_process` for kind `flow`:
    - `parts` = `for_model(jpeg)` of the first `MAX_READ_PAGES` pictures as `{"mime": "image/jpeg", "data": ...}`,
      and `text = ""`.
    - The prompt gets
      `"\n\nThese are pictures of his handwritten notebook pages (a Flow export), in order, PDF pages {list}."`, where
      `{list}` is `pdf_pages` joined by `, `.
    - Page-number drift, stated: when a page failed to draw, notebook page *k* is no longer PDF page *k*. The prompt
      names the real PDF page numbers, so a question's `page` (used by `save_questions` → `page_png` on the original
      PDF) still points at the right PDF page. The receipt's `missing` names the failed PDF page numbers.
    - `missing` output lists:
      - `"Pages {MAX_READ_PAGES+1}-{n} are in your notebook but I didn't read them."` when more pages were imported
        than read;
      - `"{total - MAX_FLOW_PAGES} pages after page 60 were left out."` when it was capped;
      - `"Page {k} couldn't be drawn."` for each failed PDF page.
    - Errors take the existing failed-source path. A `StudyError` from `pdf_pages` (`LOCKED`, `EMPTY`,
      `NONE_DRAWN`…) becomes the source's `error`. No notebook is created, because rendering happens before
      `add_notebook`.
  - `_receipt` for flow adds `"notebook": {"id", "title", "pages": len(images), "skipped": total - len(images)}`, or
    `None` for other kinds.
  - `StudyStore.remove_source(sid)` now returns `{"kept_notebook": bool}` (`False` for non-flow sources). For a flow
    source:
    - If no page of its notebook has strokes, it removes the notebook, its pages, their `page_checks` and the page
      picture files.
    - Otherwise it keeps the notebook and its pictures, and returns `True`.
  - `StudyStore.move_source(sid, subject_id)` for a flow source also runs `UPDATE notebooks SET subject_id=?` on its
    notebook. It deletes that notebook's `page_checks` rows, because their topics belong to the old subject.
  - Plan 1 rulings, extended:
    - An imported page is read when he asks (`Check it now` → `queue`). `_run` treats `image_id` as ink.
    - `pages()` adds `AND (p.image_id = '' OR p.strokes != '[]')` to its query. An imported page he has not written on
      is in neither the recent list nor the auto-queue, so a 60-page import neither floods My notes nor starts 60 model
      calls. Writing on it brings it back, as a page he changed.

**Test fixtures:**
- `class FlowAI(CheckAI)` (plan 1's, from `tests.test_core_notes_check`), so the notes-check prompts are still
  answered. For a prompt containing `Flow export` it records `self.flow_parts = list(parts)` and
  `self.flow_prompt = prompt`, and returns valid
  import JSON with no `title` (so the source keeps its own),
  `topic: "Chemical bonding and structure"`, `clean_notes` and 2 cards. Everything else is delegated.
- `class TestFlow(Base)` (from `tests.test_core_study`). Its `setUp` is fully overridden:
  `super().setUp(); self.ai = FlowAI(); self.svc.ai = self.ai`. `Base` already sets `self.chem` and uses
  `background=False`, so `_process` and `queue` run inline.
- `file_flow(self, data, title="Bonding (Flow)")` imports, files with `flow=True`, and returns the source row.
- `first_page(self, s)` returns the first page id of `self.svc._receipt(s)["notebook"]["id"]`.
- `INK` is imported from `tests.test_core_notes_check`. `PNG_BYTES` is a local 1×1 PNG.

- [ ] **Step 1: Write the failing tests:**

```python
def test_a_flow_pdf_becomes_pages_with_pictures_and_drafts(self):
    s = self.file_flow(pdf_of(3))
    r = self.svc._receipt(s)
    self.assertEqual((s["status"], r["notebook"]["pages"], r["drafts"]), ("ready", 3, 2))
    pages = self.store.notebook(r["notebook"]["id"])["pages"]
    self.assertTrue(all(p["image_id"] for p in pages))
    self.assertEqual([p["mime"] for p in self.ai.flow_parts], ["image/jpeg"] * 3)
    self.assertLessEqual(max(Image.open(io.BytesIO(self.ai.flow_parts[0]["data"])).size), 1000)
    self.assertEqual(self.store.cards(state="approved"), [])                 # nothing skips his swipe

def test_render_page_draws_the_picture_it_is_given(self):
    pg = self.store.page(self.first_page(self.file_flow(pdf_of(1))))
    self.assertLess(sum(render_page(pg, self.store.page_image(pg)).getpixel((150, 40))), 200)   # the bar, y 0..140
    self.assertGreater(sum(render_page(pg).getpixel((150, 40))), 600)        # no bytes, no picture

def test_a_tall_page_fits_whole_and_centred(self):
    pg = self.store.page(self.first_page(self.file_flow(pdf_of(1, size=(300, 1200)))))
    im = render_page(pg, self.store.page_image(pg))                         # 1414 tall → ~353 wide, x ≈ 323..676
    self.assertLess(sum(im.getpixel((500, 60))), 200)                        # bar, in the middle
    self.assertGreater(sum(im.getpixel((100, 60))), 600)                     # white paper at the side, not stretched

def test_the_notebook_pdf_and_the_check_get_the_picture(self):
    pid = self.first_page(self.file_flow(pdf_of(1)))
    self.assertEqual(self.svc.checks.queue(pid)["state"], "done")           # asked for: read, even with no ink
    sent = Image.open(io.BytesIO(self.ai.read_parts[-1][0]["data"]))
    self.assertLess(sum(sent.convert("RGB").getpixel((150, 40))), 200)
    out = pdf_pages(self.svc.notebook_pdf(self.store.page(pid)["notebook_id"]))      # 1000x1414 px at 100 dpi
    first = Image.open(io.BytesIO(out["pages"][0]))                                    # drawn back at 1500x2121
    self.assertLess(sum(first.getpixel((300, 80))), 200)                               # page (144, 38): the bar

def test_imported_pages_wait_out_of_the_list_until_he_writes(self):
    pid = self.first_page(self.file_flow(pdf_of(2)))
    with patch.object(NotesCheck, "in_class", return_value=False), patch.object(NotesCheck, "_idle", return_value=True):
        self.assertEqual(self.svc.checks.pages()["pages"], [])
        self.assertEqual(self.ai.read_prompts, [])
        self.store.save_page(pid, INK)
        self.assertEqual([p["id"] for p in self.svc.checks.pages()["pages"]], [pid])

def test_only_a_pdf_can_be_flow(self):
    src = self.svc.import_source(None, "photo", "image/png", PNG_BYTES)
    with self.assertRaises(StudyError): self.svc.file_source(src["id"], self.chem, flow=True)
    self.assertEqual(self.store.source(src["id"])["status"], "waiting")

def test_bad_pdfs_fail_and_make_no_notebook(self):
    for data, msg in ((locked_pdf(), LOCKED), (empty_pdf(), EMPTY)):
        s = self.file_flow(data)
        self.assertEqual((s["status"], s["error"]), ("failed", msg))
    with patch.object(flow_import, "_draw", side_effect=RuntimeError("bad")):
        s = self.file_flow(pdf_of(2))                                       # every page fails: no notebook
    self.assertEqual((s["status"], s["error"]), ("failed", NONE_DRAWN))
    self.assertEqual(self.store.notebooks(), [])

def test_over_the_read_and_page_caps_are_said(self):
    r = self.svc._receipt(self.file_flow(pdf_of(62, size=(40, 56))))
    self.assertEqual((r["notebook"]["pages"], r["notebook"]["skipped"]), (60, 2))
    self.assertIn("Pages 21-60 are in your notebook but I didn't read them.", r["missing"])
    self.assertIn("2 pages after page 60 were left out.", r["missing"])
    self.assertEqual(len(self.ai.flow_parts), 20)

def test_a_failed_page_keeps_pdf_numbers_straight(self):
    with patch.object(flow_import, "_draw", fail_on(1, flow_import._draw)):
        r = self.svc._receipt(self.file_flow(pdf_of(3)))
    self.assertIn("Page 2 couldn't be drawn.", r["missing"])
    self.assertIn("PDF pages 1, 3.", self.ai.flow_prompt)
    self.assertEqual(r["notebook"]["pages"], 2)

def test_retry_reuses_the_notebook(self):
    s = self.file_flow(pdf_of(2)); self.svc.retry(s["id"])
    self.assertEqual(len(self.store.notebooks()), 1)

def test_undo_keeps_a_notebook_he_wrote_in(self):
    a = self.file_flow(pdf_of(1), "A"); b = self.file_flow(pdf_of(1), "B")
    self.store.save_page(self.first_page(b), INK)
    self.assertFalse(self.store.remove_source(a["id"])["kept_notebook"])
    self.assertTrue(self.store.remove_source(b["id"])["kept_notebook"])
    self.assertEqual([n["title"] for n in self.store.notebooks()], ["B"])

def test_moving_the_import_moves_its_notebook(self):
    s = self.file_flow(pdf_of(1)); phys = self.store.subject("Physics")["id"]
    self.store.move_source(s["id"], phys)
    self.assertEqual(self.store.notebook(self.svc._receipt(self.store.source(s["id"]))["notebook"]["id"])["subject_id"], phys)
```

  - The notebook is named from the source title before the model is called, so `A` and `B` hold either way.
  - The notebook PDF pixel: `notebook_pdf` saves 1000×1414 px at 100 dpi, a 720×1018 pt page. `pdf_pages` draws that
    back at scale `min(1500/720, 2121/1018) ≈ 2.08`, so `(300, 80)` is page `(144, 38)`, inside the bar.
- [ ] **Step 2: Run** `tests/test_core_flow.py`. Expected: FAIL (`file_source() got an unexpected keyword argument 'flow'`).
- [ ] **Step 3: Implement** everything listed under Produces, plus `FileIn.flow` and the DELETE reply.
- [ ] **Step 4: Run** `tests/test_core_flow.py`, `tests/test_core_inbox.py`, `tests/test_core_notes_check.py` and
  `tests/test_core_study.py`. Expected: PASS. Plan 1's `test_render_page_is_page_sized_and_draws_ink` still passes,
  because `image` defaults to `None`.
- [ ] **Step 5: Commit** `study: a Flow export goes in as notebook pages and is read for notes and draft cards`.

---

### Task 7: Circle-to-card on the server

**Files:**
- Create: `cyph/core/ink_card.py` (class `InkCards`)
- Modify: `cyph/core/study.py` (`StudyService.__init__` sets `self.inkcards = InkCards(self)`, imported locally like
  `FlowImport`)
- Modify: `cyph/core/study_api.py`:
  - `InkCardIn {box: conlist(confloat(allow_inf_nan=False), min_length=4, max_length=4)}`;
  - `POST /study/pages/{pid}/card`.
- Test: `tests/test_core_ink_card.py` (new):
  - `class InkBase(Base)` with no `test_` methods, whose `setUp` is fully overridden to swap in `InkAI`;
  - `InkAI(FakeAI)` answers `CARD_ASK` from `self.card` (a dict, a raw string, or an `Exception` to raise), records
    `self.card_parts`, and counts `self.cards_asked`.

**Interfaces:**
- Consumes: `render_page(page, image)`, `StudyStore.page`, `StudyStore.page_image`, `add_card`, `NotesCheck.view`
  (for the page's topic and read lines), `UNSURE`.
- Produces:
  - `CARD_ASK = "Make one flashcard from this circled handwriting"`, and `PAGE_W, PAGE_H = 1000, 1414`.
  - `InkCards.propose(page_id: str, box: list) -> dict` returns `{"card": card row, "read": str, "conf": float}`:
    1. `box` must be 4 finite numbers (`math.isfinite`, `bool` refused), else `StudyError("Circle a bit more of it.")`.
       The route's `conlist` already refuses these over HTTP with a 422. This check covers direct callers. Clamp to
       the page, then sort so `x0 < x1` and `y0 < y1`. Narrower or shorter than 20 → the same error.
    2. If no stroke has a point inside the box and the page has no `image_id`, raise
       `StudyError("Nothing written there.")`. A page **with** a picture (Flow) skips this check.
    3. A notebook with no subject → `StudyError("Which subject is this notebook?")`.
    4. Crop `render_page(page, store.page_image(page))` to the box padded by 24 and clamped. Scale it so the longer
       side is at most 1000, and encode it as PNG.
    5. One `generate` call. The prompt starts `CARD_ASK` and gives the subject, the topic name (the page's `topic_id`,
       else the check's topic), and up to 20 of the check's read line texts as context when its state is `done`. Reply
       `{"read", "conf": 0-1, "front", "back"}`.
    6. The call raises, the reply is broken, or `front`/`back` is empty after strip →
       `StudyError("I couldn't make a card from that. Try circling the whole line.", 502)`. No card.
    7. `source_id = "ink:" + page_id`. If a card with that source and the same `front` (case-insensitive, stripped)
       exists, return it unchanged. Otherwise `add_card(subject_id, front, back, "draft", topic name or None, None, source_id=...)`,
       then `UPDATE cards SET topic_id=?` to the exact topic id when one is known. `conf` is clamped to 0..1.
    8. `svc.changed("study")`.
  - Route: `POST /study/pages/{pid}/card` → `propose`.
- [ ] **Step 1: Write the failing tests** in `class TestInkCard(InkBase)`. `setUp` (after `InkBase.setUp`) makes a
  Chem page with one stroke across `(100..400, 100)`. `GOOD` is a module constant reply.

```python
def test_a_circle_becomes_one_draft_with_its_reading(self):
    self.ai.card = {"read": "giant lattice of ions", "conf": 0.9, "front": "What structure does NaCl have?", "back": "A giant ionic lattice"}
    got = self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
    self.assertEqual((got["card"]["state"], got["read"]), ("draft", "giant lattice of ions"))
    self.assertEqual(got["card"]["source_id"], "ink:" + self.pid)

def test_the_crop_not_the_page_is_sent(self):
    self.ai.card = GOOD
    self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
    im = Image.open(io.BytesIO(self.ai.card_parts[-1]["data"]))
    self.assertEqual(im.size, (388, 108))                   # (420-80+48) x (130-70+48)

def test_empty_paper_and_tiny_or_bad_boxes_make_no_call(self):
    for box in ([600, 600, 900, 900], [100, 100, 110, 110], [0, 0, "x", 5], [1, 2, 3], [0, 0, float("nan"), 5], [0, 0, float("inf"), 9]):
        with self.assertRaises(StudyError): self.svc.inkcards.propose(self.pid, box)
    self.assertEqual(self.ai.cards_asked, 0)

def test_a_flow_page_has_no_strokes_but_still_makes_a_card(self):
    nb = self.store.add_notebook(self.chem, "Flow"); pid = nb["pages"][0]["id"]
    fid = self.store.put_file("p1.jpg", "image/jpeg", pdf_pages(pdf_of(1))["pages"][0])
    self.store.run("UPDATE pages SET image_id=? WHERE id=?", (fid, pid)); self.ai.card = GOOD
    self.svc.inkcards.propose(pid, [0, 0, 600, 140])
    crop = Image.open(io.BytesIO(self.ai.card_parts[-1]["data"])).convert("RGB")
    self.assertLess(sum(crop.getpixel((100, 60))), 200)      # his picture, not blank paper

def test_no_subject_asks_for_one(self):
    nb = self.store.add_notebook(None, "Loose"); pid = nb["pages"][0]["id"]; self.store.save_page(pid, INK)
    with self.assertRaises(StudyError) as e: self.svc.inkcards.propose(pid, [80, 70, 420, 130])
    self.assertEqual(str(e.exception), "Which subject is this notebook?")

def test_a_bad_reply_is_502_and_no_card(self):
    for bad in ("not json", {**GOOD, "back": "  "}, RuntimeError("down")):
        self.ai.card = bad
        with self.assertRaises(StudyError) as e: self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
        self.assertEqual(e.exception.code, 502)
    self.assertEqual(self.store.stats()["drafts"], 0)

def test_the_same_circle_twice_is_one_card(self):
    self.ai.card = GOOD
    a = self.svc.inkcards.propose(self.pid, [80, 70, 420, 130]); b = self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
    self.assertEqual(a["card"]["id"], b["card"]["id"])

def test_over_http(self):
    self.ai.card = GOOD
    r = self.client.post(f"/study/pages/{self.pid}/card", json={"box": [80, 70, 420, 130]}, headers=self.h)
    self.assertEqual(r.status_code, 200)
    self.assertEqual(self.client.post(f"/study/pages/{self.pid}/card", json={"box": [1, 2, 3]}, headers=self.h).status_code, 422)
    self.assertEqual(self.client.post(f"/study/pages/{self.pid}/card", json={"box": [80, 70, 420, 130]}).status_code, 401)
```

  - The client in `test_over_http` is built in that test the way `TestApi` builds one, and closed in a `finally`.
  - `INK` comes from `tests.test_core_notes_check`. `pdf_of` and `pdf_pages` come from `tests.test_core_flow` and
    `cyph.core.flow_import`.
  - In the Flow test, the crop is padded and clamped to `(0, 0, 624, 164)`. That is under 1000, so it is not scaled.
    Its pixel `(100, 60)` is page `(100, 60)`, inside the 0..140 bar.
- [ ] **Step 2: Run** `tests/test_core_ink_card.py`. Expected: FAIL (`No module named 'cyph.core.ink_card'`).
- [ ] **Step 3: Implement** `InkCards`, the hook, the model and the route.
- [ ] **Step 4: Run** the full Python command. Expected: all pass except KNOWN-K.
- [ ] **Step 5: Commit** `study: circle a line of handwriting and Cyph proposes a draft card`.

---

### Task 8: Client types, API, helpers and the mock

**Files:**
- Modify: `app/src/lib/types.ts`:
  - `RootView` and `RootTrace`, mirroring `SkillMap.view` and `traced()` field for field;
  - `RootCheck = RootView & { mistake_id: string }`;
  - plan 2's `Dissect` gains `root?: RootView | null`;
  - `StudyNow` gains `roots: RootTrace[]` and `root_checks: RootCheck[]`;
  - `StudyPage` and notebook page rows gain `image_id: string`;
  - `InboxReceipt.notebook?: { id: string; title: string; pages: number; skipped: number } | null`;
  - plan 2's lesson scene type gains `action?: { label: string; kind: "topic"; id: string }`.
- Modify: `app/src/lib/api.ts`, `app/src/lib/resources.ts`, `app/src/lib/mockStudy.ts`, `app/src/lib/mockSession.ts`
- Create: `app/src/lib/skillmap.ts` + `skillmap.test.ts`, `app/src/lib/inkCard.ts` + `inkCard.test.ts`
- Modify: `app/src/lib/study3.ts` + `study3.test.ts` (`flowLine`, `undoLine`)

**Interfaces:**
- Produces:
  - `api.studyRootAnswer(mid: string, text: string)` and `api.studyRootSkip(mid: string)`, both
    `Promise<{ root: RootView | null }>`.
  - `api.studyInkCard(pid: string, box: number[]): Promise<{ card: StudyCard; read: string; conf: number }>`.
  - `api.sourceFile(id, subject, topic?, flow = false)`, which sends `flow`.
  - `api.sourceDelete` and `api.studyDeleteSource` (the same route, `api.ts` lines 79 and 154) are typed
    `Promise<{ ok: boolean; kept_notebook?: boolean }>`.
  - `pageImage(fid)` resource: a data URL from `api.studyFile(fid)`, with no change topic (a page picture never
    changes).
  - `lib/skillmap.ts`:
    - `rootLine(r: RootView): string`:
      - asked → `Before I blame {from_topic} for this: is it your {name} ({subject})? Quick one.`
      - confirmed → `It starts in {subject}: {name}. It's in your next mission.`
      - cleared → `Your {name} is fine, so this one is about {from_topic}.`
    - `rootTag(t: RootTrace): string` → `root of your {from} slips`.
    - `showLower(topicId: string, flagged: string[], roots: RootTrace[]): boolean`.
  - `lib/inkCard.ts`:
    - `selBox(strokes: InkStroke[], sel: Set<number>, pad = 16): [number, number, number, number] | null`: the
      bounding box of the selected strokes' points plus `pad`, clamped to `PAGE_W × PAGE_H`. `null` when `sel` is
      empty.
    - `pathBox(path: number[][], pad = 0): [number, number, number, number] | null`: the same for a lasso path.
      `null` for fewer than 3 points. This is the B3 fix: a Flow page has no strokes to select, so its box comes
      from the circle itself.
    - `cardBox(strokes, sel, loop: number[][] | null, hasImage: boolean)`: `selBox` when `sel` is not empty, else
      `pathBox(loop)` when `hasImage`, else `null`.
    - `readLine(read: string, conf: number): string` → `Did you write "{read}"?` below 0.6, else `I read "{read}".`
  - `lib/study3.ts`, next to the other inbox wording:
    - `flowLine(n: { pages: number; skipped: number; title: string }): string` →
      `Added {pages} page{s} to {title}.` plus ` {skipped} more were left out.` when skipped > 0;
    - `undoLine(r: { kept_notebook?: boolean }): string` → `Kept the notebook, you wrote on it.` when true, else
      `Removed.`.
  - Mock, consistent with the server (B2):
    - the dissect canned in `mockSession` gains an `asked` root (signs, Math, lower; ask `Expand −3(x − 4)…`);
    - `mockStudy` answers `POST /study/mistakes/{mid}/root`:
      - `skip` → `{root: null}`;
      - text with no number, or more than one number → 422 `Just the number, please.`;
      - exactly `12` → `cleared`;
      - any other single number (`-12`, `7`) → `confirmed`, the same as the server's "wrong confirms".
    - It also answers `/study/pages/{pid}/card` (a canned draft with `conf` 0.5 and read `lattiec`), a flow receipt
      `{pages: 12, skipped: 0}`, and `DELETE /study/sources/{id}` with `kept_notebook: true` for the flow source;
    - `now.roots` carries one lower-sec trace, and `now.root_checks` one asked check.
- [ ] **Step 1: Write the failing tests:**
  - `rootLine` gives the three exact strings for asked, confirmed and cleared views.
  - `showLower` is true for a flagged id, true for a root id, and false otherwise.
  - `selBox` of two strokes `[[100,100],[300,120]]` and `[[120,200],[250,210]]` with both selected is
    `[84, 84, 316, 226]`. The box clamps at 0 and 1000/1414. An empty selection is `null`.
  - `pathBox([[10,20],[200,30],[150,300]])` is `[10, 20, 200, 300]`. Two points give `null`. A path past the page
    clamps.
  - `cardBox` with an empty selection gives `pathBox(loop)` when `hasImage`, and `null` when not.
  - `readLine("lattiec", 0.5)` → `Did you write "lattiec"?`, and `readLine("lattice", 0.9)` → `I read "lattice".`.
  - `flowLine({pages: 1, skipped: 0, title: "Bonding"})` → `Added 1 page to Bonding.`, and the skipped form.
  - `undoLine({kept_notebook: true})` and `undoLine({})`.
- [ ] **Step 2: Run** `npx vitest run src/lib/skillmap.test.ts src/lib/inkCard.test.ts src/lib/study3.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the types, API, resource, helpers and mock.
- [ ] **Step 4: Run** vitest and tsc. Expected: PASS.
- [ ] **Step 5: Commit** `study app: types, api and helpers for root checks, Flow pages and circle-to-card`.

---

### Task 9: The root-cause box, Weak spots, Today and the lesson

**Files:**
- Modify: `app/src/study3/Dissection.tsx` (plan 2), `app/src/study3/WeakSpots.tsx`, `app/src/study3/MistakeLesson.tsx`
  (plan 2), `app/src/study3/study3.css`
- Create: `app/src/study3/RootBox.tsx` (the box, shared by Dissection and Today)
- Modify: `app/src/pages/study/Today.tsx` (PC "Coming up after")
- Modify: every caller of `<WeakSpots>`. Today they are:
  - `app/src/pages/study/StudyPC.tsx:201` (passes `flagged`);
  - `app/src/pages/study/Questions.tsx:21`;
  - `app/src/ipad/study/Study.tsx:155`;
  - `app/src/phone/Study.tsx:140`.
  Re-run `grep -rn "<WeakSpots" app/src` and re-read each caller before editing, because plans 1 and 2 changed them.
- Modify: every caller of `<MistakeLesson>` (plan 2: `Dissection`'s explain reply, the iPad sheet, and the patterns
  list). Find them with `grep -rn "<MistakeLesson" app/src`.

**Interfaces:**
- Consumes: Task 8.
- Produces:
  - `<RootBox root mid onChange />`. It is drawn on the paper card, with a `1px dashed` border in the subject colour
    and a small `{subject} · lower sec` or `{subject}` tag.
    - asked: `rootLine`, the check text in serif, one input (`inputMode="decimal"`, placeholder `Just the number`),
      `Check` and `Skip`. A 422 shows the server message under the input and keeps the text. Success calls
      `onChange(res.root)`.
    - confirmed / cleared: `rootLine` only.
  - `Dissection` shows `<RootBox>` under plan 2's `Same slip as:` box when `d.root` is set, with
    `onChange={(root) => onChange({ ...d, root })}`.
  - The PC Cyph column keeps plan 2's `say` and replies. Ruling: the root box carries its own controls, so the reply
    buttons stay 3.
  - `Today` (PC) gains a `Coming up after` label under the budget line when `now.root_checks` is not empty (spec
    6.1: "a skill-map prerequisite check"). It holds one `<RootBox>` per check, at most 3, and it refreshes `now` on
    change. The iPad and phone Today places show the same list in their existing card style. Ruling: these are the
    only new Today rows. Lesson-from-a-mistake and drafts in "Coming up after" are out of scope here.
  - `WeakSpots({ onPractise, flagged, roots })`: lower-sec topics show when `showLower(...)` is true. A root topic's
    row adds `<small>{rootTag(t)}</small>` under its name, as `pc.html` line 281 says ("Lower sec topics stay hidden
    unless a mistake traces back to one").
    - `roots` comes from `now.roots`.
    - Callers without `now` in scope (`Questions.tsx:21`) read it from the `studyNow` resource they already have, or
      pass `[]`. Re-read the file to see which.
  - `MistakeLesson({ mid, onClose, onFix, onPractise })` gains `onPractise?: (topicId: string) => void`. When the
    lesson has a scene with `action`, a button with `action.label` shows under the Explainer. It calls
    `onPractise(action.id)` and then `onClose()`.
    - Every caller passes its `start("topic", id)`: the iPad's from `ipad/study/Study.tsx`, the phone's from
      `phone/Study.tsx`, and the PC's from `StudyPC.tsx`.
    - With no `onPractise`, the button is hidden.
- [ ] **Step 1: Verify** vitest, tsc and build. This task adds no new pure logic; Task 8's helpers carry it.
- [ ] **Step 2: Check** the PC preview with the mock:
  - A wrong answer shows the root box asking `Expand −3(x − 4)…`.
  - `idk` shows `Just the number, please.` and keeps the text. `2 or 3` does the same.
  - `-12` turns the box into `It starts in Math: Signs when expanding and dividing…`. (`7` would do the same: a wrong
    number confirms the root.)
  - Weak spots then shows the lower-sec topic with `root of your Physics slips`.
  - `Explain it` shows the "You need … first" scene third, with the `Two minutes on …` button, which starts the topic.
  - Today shows the mock's asked check under `Coming up after`. Answering it there removes it.
  - Phone at 375×812: Weak spots shows the same row. Reset the viewport.
- [ ] **Step 3: Commit** `study: the root-cause box on the mistake and on Today, and lower sec roots under Weak spots`.

---

### Task 10: Page pictures in the notebook, and the Flow choice in the inbox

**Files:**
- Modify: `app/src/study3/PageCanvas.tsx`, `app/src/ipad/study/NotebookFull.tsx` (plan 1), `app/src/ipad/study/Ink.tsx`
  (`usePage` draws under a picture), `app/src/study3/InboxCard.tsx`, `app/src/study3/study3.css`

**Interfaces:**
- Consumes: `pageImage`, `api.sourceFile(..., flow)`, `api.sourceDelete`, `flowLine`, `undoLine`.
- Produces:
  - `PageCanvas` gains `imageId?: string`. With it, an `<img>` from `pageImage(imageId)` fills the page box under the
    ink with `object-fit: contain; object-position: top center`, and the ruling is hidden. The canvas stays
    transparent. This is the same fit as the server's `render_page`, so a circle's box means the same thing on both.
  - `NotebookFull` and the `usePage` sheet do the same for `page.image_id`. The canvas is cleared to transparent, not
    painted over the picture, and the cream/white fill moves to the sheet element. Pen, lasso and the plan 1 marks work
    as before.
  - `InboxCard`, for a waiting PDF: one checkbox above "Read it", labelled
    `Handwritten notes (Flow export): add as notebook pages`, default off. It is sent as `flow` with the subject.
  - The ready receipt, when `receipt.notebook` is set, shows `flowLine(receipt.notebook)` and `Open notebook`:
    - iPad: opens `NotebookFull` on its first page;
    - PC: selects My notes with that notebook's first page;
    - phone: the line only, since handwriting is not done on the phone (6.2).
  - The receipt's existing `missing` list already shows the read, cap and failed-page lines.
  - Undo: the inbox's existing undo/delete reads the reply and toasts `undoLine(reply)`. The rule: "Kept the
    notebook, you wrote on it." when `kept_notebook` is true.
- [ ] **Step 1: Verify** vitest, tsc and build.
- [ ] **Step 2: Check** the iPad preview (1180×820) with the mock:
  - Add a PDF, tick the checkbox, pick Chem, read it. The receipt says `Added 12 pages to …`.
  - `Open notebook` shows the picture under a fresh stroke.
  - PC My notes shows the same page with the picture.
  - Undo on that import toasts `Kept the notebook, you wrote on it.`.
  - Reset the viewport.
- [ ] **Step 3: Commit** `study: Flow pages show their handwriting under the ink; the inbox asks if a PDF is a Flow export`.

---

### Task 11: Circle-to-card on the iPad

Ruling: iPad only (spec 3.3, "on the iPad"). The PC has no pen and no lasso.

**Files:**
- Create: `app/src/ipad/study/InkCard.tsx`
- Modify: `app/src/ipad/study/Ink.tsx` (`useInk` keeps the last closed lasso path), `app/src/ipad/study/NotebookFull.tsx`,
  `app/src/ipad/study/notebook.css`

**Interfaces:**
- Consumes: `cardBox`, `readLine`, `api.studyInkCard`, `api.studyTriage`, and the ink state from plan 1's `usePage`
  (`k.strokes`, `k.sel`, `k.pick`).
- Produces:
  - `useInk` gains `loop: number[][] | null`. In `up` for the lasso tool (`Ink.tsx` lines 175-177), it is set to a
    copy of `lasso.current` when that has more than 2 points, before `lasso.current = []`. It is cleared by `pick`, by
    a new lasso `down`, and after a card is made.
    - While the tool is `lasso` and `sel` is empty, `paint` gets `loop` as its `lasso` argument, so the circle stays
      visible on a picture page.
  - In `NotebookFull`, `box = cardBox(k.strokes, k.sel, k.loop, !!page.image_id)`. When `box` is set, a green pill
    `Make a card` sits next to the existing `Delete {n}` (the `Tools` `extra` slot; `Delete` still needs a
    selection).
    - It calls `api.studyInkCard(page.id, box)`. While waiting it reads `Reading your circle…`.
    - Errors show the server message as a toast.
    - So on a Flow page, a lasso around his photographed handwriting offers `Make a card` even though no stroke was
      selected (B3).
  - `<InkCard got onDone />`: a white card floating at the right edge, in the light style of `d-ipad-check`:
    - Cyph's face and `readLine(got.read, got.conf)`. When `conf` < 0.6 the read word gets plan 1's amber highlight.
    - Front and back as editable fields, prefilled.
    - Buttons `Keep` (`studyTriage(id, "keep", {front, back})`) and `Bin` (`studyTriage(id, "bin")`).
    - Closing without a choice leaves it as a draft, and says `It's in your drafts.`.
  - The selection and `loop` clear after a card is made.
  - Optional (spec 3.17, the dark panel): when the iPad Cyph panel is open, the same `readLine` also goes in as a Cyph
    message. Skip this if the panel has no message hook. The floating card is the required surface.
- [ ] **Step 1: Verify** vitest, tsc and build.
- [ ] **Step 2: Check** the iPad preview with the mock:
  - Lasso a stroke and tap `Make a card`. The card shows `Did you write "lattiec"?` with the amber word.
  - `Keep` sends the edited front.
  - On the Flow page from Task 10, lasso part of the picture (no strokes). `Make a card` shows, and the request's box
    matches the circle.
  - A lasso over empty paper on a plain page shows no pill.
  - Reset the viewport.
- [ ] **Step 3: Commit** `study iPad: lasso a line, or part of a Flow page, and make it a card`.

---

## Closing checks

- [ ] Run the full Python command from Global Constraints. Expected: all pass except the KNOWN-K deselected ones.
- [ ] From `app/`, run `npx vitest run`, `npx tsc --noEmit` and `npm run build`. Expected: all pass.
- [ ] Run `pip show pypdfium2` in the server's Python. Expected: `4.30.0`. Installing it on hazserver from
  `requirements-server.txt` is part of the deploy, which is a separate request.
- [ ] Optional real-model smoke tests, run by hand only if the user agrees (they spend Gemini quota):
  - import one real Flow export of 2-3 pages;
  - circle one line on the iPad, on an ink page and on a Flow page;
  - make one Physics kinematics mistake with a sign slip.
  - Expected: the pages show his ink; the card reads his line; the root box asks a Math check. If something is off,
    note it for the device evening. Do not tune prompts blind.
- [ ] Deploying and rebuilding the PC app and APK are separate requests. This plan ends at a green branch.
