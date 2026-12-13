# Study v3 Phase 2, plan 2: Question dissection, the mistake notebook, mistake-led lessons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When he gets a full-mode answer wrong, Cyph finds the first wrong line of his working and names the kind of
mistake. He confirms Cyph read that line right. Each mistake is saved and grouped into a cross-subject pattern with a
trend. A pattern that keeps coming back becomes a 3-question fix-it drill. "Explain it" plays a short lesson that starts
from his actual mistake.

**Architecture:**
- `cyph/core/dissect.py` has two parts:
  - code checks: sympy step equivalence, chemical equation atom balance, and the rolling 7-day pattern count;
  - a `Dissector`, which `Engine._mark_full` calls only when the code-checked answer is wrong, and never on a
    dispute re-mark.
- The model reads the lines (with vision when the working is a picture) and points at the first wrong step. Code
  overrides the model wherever it can prove the model wrong.
- `cyph/core/mistakes.py` (`Mistakes`) owns patterns, trends, fix-it drills and mistake-led lessons. Both classes are
  owned by `Engine`.
- On the client:
  - One shared `Dissection` component renders the verdict on PC Questions and in the iPad `Marked` card.
  - One shared `Mistakes` component sits under Weak spots on PC, iPad and phone.
  - Lessons play in the existing `Explainer`.

**Tech Stack:** Python 3 / FastAPI / SQLite / sympy (new server dependency) / Gemini via `svc.ai.generate`; React +
TypeScript + Vite, vitest; unittest + FastAPI TestClient.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md`. Sections used:
- 3.4 Question dissection
- 3.5 Mistake notebook
- 3.7 Mistake-led lessons
- 3.9 "1 fix-it drill" in the mission
- 3.17 Cyph on every page
- 6.1 dissect verdict and pattern cards
- 6.2 PC Questions and Weak spots, and "Explain it" means lessons
- 7 secrets and fakes

**Phase 2 split (spec §5), checked:**
- Plan 1 covers items 1 and 2: notes check plus notebook, and blurting.
- This plan covers items 3, 4 and 5.
- Plan 3 covers items 6 and 7: circle-to-card plus Flow PDF, and the skill map with the one-question root-cause check.
- No §5 Phase 2 item is outside all three plans.

**Deferred out of this plan, explicitly:**
- **Cross-subject skill-map root cause** and its "one quick question" (3.4). These go to plan 3, which owns the skill
  map. Every mistake stores a free-text `skill` so plan 3 can map it.
- **Humanities and English structure dissection** (3.4, spec lines 113-114: "Humanities and English: answer
  structure (point, evidence, explanation, link) instead of steps").
  - Writing subjects never reach AI marking today. `Engine._qview` sets `mode = "plan"` for them
    (`session.py:864`), and paragraphs are self-checked (`_a_paragraph`, "Self-checked against the list").
  - So there is no marked wrong answer to dissect.
  - Ruling: no `structure` type and no PEEL check here. It comes with whatever later plan makes writing AI-marked.

**Mockups (the latest approved ones only):**
- PC Questions: `docs/mockups/study3/pc.html`, place `v3-practice`. Build from it:
  - Cyph's line "So close! All right except **line 2**: … 3rd time this week. Fix it and you get t = 1 or 2."
  - The working on cream paper.
  - The bad line ringed red, with the right value in red beside it.
  - Three replies.
- PC Weak spots: `pc.html` Weak spots. Build from it:
  - The header "From your notes, your answers and your tests" / "Where you're *weak*".
  - The reply "Show what I got wrong".
- `board.html` and `shots/p2-*.png` (Pen to PC, Phase 3) give the tone of the dissect line only. Their pen and the
  "What Cyph did" panel are **not** built here.
- `devices.html`, `shots/d-ipad-today.png` and `shots/d-phones.png` set the light iPad and phone style. None of them
  shows a dissection.
- **No latest mockup covers the Mistakes pattern view, the fix-it drill, or the mistake-led lesson view.**
  - Mistakes is built from spec 6.1's text in the `pc.html` Weak spots card style.
  - The lesson plays in the existing `Explainer` (`app/src/ui/Explainer.tsx`).
- Do **not** build from `v3-ipad-*`, `v3-phones.png`, `devices-v1.html`, `index.html` or `pc-rejected*`.

## Global Constraints

**Which answers get dissected**
- The answer is checked in code first (`answers.check`, already in `_mark_full`). Only a wrong answer is dissected (3.4).
- "Wrong" means either:
  - the final point is `got: False`; or
  - with no final point, or on a show-that question, the score is below max and at least one point is `False`.
- Never dissect when any of these hold:
  - any point is `None` (unsure);
  - the answer was quick mode;
  - the score is full;
  - `_mark_full` was called with `recheck=True` (a dispute re-mark).
- Dissection never changes the score. The first answer stands. "Fix line N" records the fix but does not re-mark.

**What he sees**
- Only the flagged line's reading is shown for him to confirm or fix ("I read line N as … Yes / No, fix it").
- It is shown only when the working was a picture. Typed working is never asked about (3.4).
- Every Cyph message ends with 2 or 3 reply buttons (3.17).
- After a dissected answer the replies are, exactly, `Fix line N`, `Hint`, `Explain it` (spec 6.2: "Explain it" =
  lessons; "Hint" = the ladder). "Explain it" opens the mistake lesson.

**Error types and which check decides**
- Error types, code and label, exactly:
  `concept` Concept, `method` Wrong method, `sign` Sign slip, `arithmetic` Arithmetic, `units` Units, `sigfigs` Sig figs,
  `misread` Misread the question, `command` Command word.
- sympy decides step equivalence where it can parse both lines.
- Units and sig figs are decided by the existing `answers.check` rule.
- Chemical equation balance is decided by atom count.
- The model decides only what code cannot (3.4).
- Code never blames a line it has proved correct.

**Mistakes, patterns and drills**
- Every mistake holds: the question, his step, the right step, the error type, a skill phrase, the subject, the topic
  and the date (3.5).
- Only `confirmed` and `fixed` mistakes count anywhere: patterns, trends, drills and week counts. Typed mistakes are
  confirmed when saved. A picture mistake counts once he taps Yes or fixes the reading.
- "This week" is a rolling 7 days.
- Pattern card (3.5, 6.1):
  - a plain name;
  - subject tags;
  - 8 weekly counts, oldest first, each a rolling 7-day bucket ending today;
  - the total count;
  - the last date;
  - one wrong→right example;
  - a fix-it drill button.
- Spark colours: coral `#f08a73` while still happening, green `#5dff7a` when fading (`pc.html` `--co`, `--ne`).
- Trend: `fading` when the pattern has no counted mistake in the last 14 days, else `still`.
- A fix-it drill is 3 tiny questions (1 or 2 marks), each passed through `_verified`, plus at most 2 **draft** cards
  (3.3, 3.5).

**Lessons**
- Lesson order, exactly: what you did → why it is wrong → the idea → a picture or memory hook → a worked example →
  his turn → check (3.7).
- At most one analogy, and only when the model marks it `exact: true`.
- The lesson cites the note or worksheet it used.
- It is cached by `(topic_id, etype)`, and never cached without a topic.

**Shared rules**
- The AI never creates a syllabus topic (3.1).
- Self-report never moves mastery. Drill answers are marked like any other question.
- Picture boxes use plan 1's convention: `[ymin, xmin, ymax, xmax]` on a 0-1000 scale of the picture
  (`notes_check.py` line 260). Ring colour `#e2553f`.
- Secrets: no keys in logs, source or tests. Tests use fake AIs only (7). Never print `.env`, the `settings.json`
  token, `vertex-sa.json` or ssh keys.

**Git**
- Commit as `git -c user.name=IRSPlays -c user.email=haziq@asirive.com commit`, no co-author line.
- Stage files by name.
- Never stage `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`,
  `tests/test_voice_host.py`, or unrelated hunks of `cyph/core/app.py`.

**Checks**
- Python test command (the repo's `pytest tests` does not collect):
  `python -m pytest tests/test_core_*.py -q -p no:cacheprovider -k "not (KNOWN-K)"`.
  KNOWN-K is the list in `.superpowers/sdd/2026-12-13-study-engine/progress.md` line 69, minus
  `test_the_whole_loop_over_http`.
- Front-end checks: `npx vitest run`, `npx tsc --noEmit`, `npm run build`, all from `app/`.

**Merging with plan 1** (it may land first, so re-read each file before editing it)
- `MissionStep.kind` becomes `"cards" | "questions" | "homework" | "paragraph" | "retry" | "notes" | "drill"`.
- iPad reply chips go through plan 1 Task 8's `replyAction` (`app/src/lib/notesCheck.ts`).
- Re-read `StudyPC.tsx`, `ipad/study/Study.tsx` and `phone/Study.tsx` before editing, because plan 1 changes all three.

## Review Focus

1. A right answer, a full-marks show-that, an unsure (`None`) point, or a dispute re-mark: no dissect model call, no
   mistake row, and `dissect` is absent from the result. (Task 2)
2. The dissect call fails, returns broken JSON, or names a line outside the working: the marking result comes back
   unchanged with `dissect: null`, and no mistake or pattern is written. (Task 2)
3. A dispute on a picture answer: it re-marks from the read (or corrected) lines, not from `"(picture)"`. A won dispute
   deletes that attempt's mistake, and the pattern's counts drop on the next read. (Task 3)
4. He fixes the reading:
   - If the corrected working has no wrong step, the mistake is deleted and Cyph points to "I THINK I'M RIGHT".
   - If the model call fails, the result is a 502 and the row is kept. (Task 3)
5. The drill writer fails, or every question is binned: no session starts, **his open session stays open**, and the
   drill is not offered again that day. (Task 5)

---

### Task 1: Mistake storage and the code checks

**Files:**
- Create: `cyph/core/dissect.py` (constants and pure helpers only in this task)
- Modify: `cyph/core/study.py` (SCHEMA)
- Modify: `requirements-server.txt` (add `sympy`)
- Test: `tests/test_core_dissect.py` (new)

**Interfaces:**
- Produces these tables, all `CREATE TABLE IF NOT EXISTS` in SCHEMA so old databases get them:
  - `mistakes(id TEXT PRIMARY KEY, attempt_id TEXT, question_id TEXT, subject_id TEXT, topic_id TEXT, pattern_id TEXT, etype TEXT, skill TEXT, line INTEGER, his TEXT, right TEXT, why TEXT, question TEXT, lines TEXT, read TEXT, conf REAL, state TEXT, checked TEXT, at TEXT)`.
    - `state` is one of `open`, `confirmed`, `fixed`.
    - `lines` is a JSON list `[{"n","text","ok","box"}]`.
    - `checked` is one of `sympy`, `units`, `sigfigs`, `balance`, `model`.
    - Index `mistakes(pattern_id, at)`.
  - `patterns(id TEXT PRIMARY KEY, name TEXT, etype TEXT, created TEXT)`.
  - `drills(id TEXT PRIMARY KEY, pattern_id TEXT, questions TEXT, cards TEXT, created TEXT)`.
  - `mistake_lessons(topic_id TEXT, etype TEXT, body TEXT, created TEXT, PRIMARY KEY(topic_id, etype))`.
- Produces in `cyph/core/dissect.py`:
  - `ETYPES: dict[str, str]`: the eight codes and labels from Global Constraints, in that order.
  - `DEFAULT_NAMES: dict[str, str]`: the plain pattern name used when the model gives none (`sign` → `Sign slip`,
    `units` → `Units`, `sigfigs` → `Sig figs`, `arithmetic` → `Arithmetic slip`, …).
  - `COUNTED = ("confirmed", "fixed")`.
  - `split_lines(text: str) -> list[str]`: non-blank lines, stripped, at most 30.
  - `step_ok(prev: str, cur: str) -> bool | None` (see the rules below).
  - `first_break(lines: list[str]) -> int | None`: the 1-based number `n` of the first line where
    `step_ok(lines[n-2], lines[n-1]) is False`. `None` if no step is proven wrong.
  - `balanced(line: str) -> bool | None`:
    - Only for a line containing `->` or `→`; compare atom counts on both sides.
    - Handles coefficients and parenthesised groups such as `Ca(OH)2`.
    - Strips `(aq) (s) (l) (g)` before counting. Whether the state symbols themselves are right is left to the model.
    - `None` when there is no arrow or the line will not parse.
  - `ordinal(n: int) -> str`: `1st 2nd 3rd 4th … 11th 12th 13th 21st`.
  - `week_count(st, pattern_id: str, on: datetime | None = None) -> int`: mistakes in that pattern with state in
    `COUNTED` and `at` within the 7 days before `on`.

**Rules for `step_ok`:**
- Safety, because the text is untrusted:
  - After `answers._clean` and `^` → `**`, the text must match `^[0-9a-z+\-*/(). =,]*$` after lowercasing.
  - Every alphabetic run must be one letter, or one of `sqrt sin cos tan ln log pi or`.
  - The line is at most 80 characters.
  - If any of these fail, return `None`.
  - Parse with `parse_expr(..., local_dict={single letters: Symbol}, global_dict={sympy's own namespace with only Integer, Float, Rational, Symbol, sqrt, sin, cos, tan, log, pi}, transformations=standard_transformations + (implicit_multiplication_application,))`.
    The restricted global dict means `eval` sees no builtins.
- Bounded work:
  - Before `solve`, build `Poly(lhs - rhs)`. If it is not a polynomial in one symbol, or its degree is over 4, return
    `None`.
  - Never call `simplify` on a non-polynomial.
  - Wrap everything in `try/except Exception: return None`.
- Equations (contain `=`): compare solution sets `P` (prev) and `C` (cur) over the one free symbol. A line
  `x = a or x = b` is the set `{a, b}`.
  - `True` if `P == C`.
  - `False` if some element of `P` is not in `C`. This covers a lost solution and disjoint sets.
  - Otherwise `None`. `C` is a strict superset of `P` (extra roots, for example from squaring), which is not proof of a
    slip.
- Expressions (no `=`): `True` if `expand(a - b) == 0`, else `False`. `None` when either side is not polynomial.
- sympy is imported lazily inside `step_ok`.
  - The first call pays the import once (about 1 s on the server). That is accepted, because dissection already waits
    on a model call.
  - When sympy is missing, `step_ok` returns `None`.

- [ ] **Step 1: Write the failing tests** in `tests/test_core_dissect.py`, class `TestChecks(unittest.TestCase)`:

```python
def test_a_sign_slip_in_factorising_is_the_break(self):
    self.assertIs(step_ok("x^2 - 5x + 6 = 0", "(x-2)(x-3) = 0"), True)
    self.assertIs(step_ok("x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0"), False)
    self.assertEqual(first_break(["x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0", "x = -2 or x = -3"]), 2)

def test_dividing_through_keeps_the_equation(self):
    self.assertIs(step_ok("6t^2 - 18t + 12 = 0", "t^2 - 3t + 2 = 0"), True)
    self.assertIs(step_ok("6t^2 - 18t + 12 = 0", "t^2 - 3t - 2 = 0"), False)

def test_extra_roots_are_not_proof_of_a_slip(self):
    self.assertIsNone(step_ok("x = 2", "x^2 = 4"))          # squaring adds -2: superset
    self.assertIs(step_ok("x^2 = 4", "x = 2"), False)        # lost -2

def test_untrusted_or_heavy_text_is_not_judged(self):
    for bad in ("__import__('os')", "exec(1)", "x^9 - 1 = 0", "so the answer is", "a" * 81):
        self.assertIsNone(step_ok("x = 1", bad))
    self.assertIsNone(first_break(["moles of Mg = 4.8/24", "= 0.2 mol"]))

def test_atom_balance(self):
    self.assertIs(balanced("Mg + 2HCl -> MgCl2 + H2"), True)
    self.assertIs(balanced("Mg + HCl → MgCl2 + H2"), False)
    self.assertIs(balanced("Ca(OH)2 (aq) + 2HCl (aq) -> CaCl2 (aq) + 2H2O (l)"), True)
    self.assertIsNone(balanced("x = 2"))

def test_ordinals(self):
    self.assertEqual([ordinal(n) for n in (1, 2, 3, 4, 11, 12, 13, 21, 22)], ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"])

def test_new_tables_exist(self):
    with tempfile.TemporaryDirectory() as d:
        st = StudyStore(Path(d))
        names = {r[0] for r in st.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        st.close()
    self.assertTrue({"mistakes", "patterns", "drills", "mistake_lessons"} <= names)
```

- [ ] **Step 2: Run** `python -m pytest tests/test_core_dissect.py -q -p no:cacheprovider`. Expected: FAIL
  (`No module named 'cyph.core.dissect'`).
- [ ] **Step 3: Implement** the tables, the helpers, and `sympy` in `requirements-server.txt`. `week_count` is
  tested in Task 2.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `study: mistake tables and code step checks (sympy, atom balance)`. Stage:
  `cyph/core/dissect.py`, `cyph/core/study.py`, `requirements-server.txt`, `tests/test_core_dissect.py`.

---

### Task 2: Dissecting a wrong answer

**Files:**
- Modify: `cyph/core/dissect.py` (class `Dissector`)
- Modify: `cyph/core/session.py`:
  - `Engine.__init__` sets `self.dissect = Dissector(self)`.
  - `_mark_full` calls it.
- Test: `tests/test_core_dissect.py`

**Interfaces:**
- Consumes:
  - Task 1 helpers.
  - `Engine._mark_full(q, t, answer, images, hints, recheck=False)`.
  - `Engine._subj`, `Engine._figure_parts(q)`.
  - `parse_json`, `sysfor`.
- Produces:
  - `Dissector.PROMPT`, starting `"Find the first wrong step in his working."`. This is the fakes' marker.
  - `Dissector.run(q: dict, attempt_id: str, answer: str, images: list, marked: dict) -> dict | None`.
    - It never raises. `None` means nothing to show.
  - `Dissector.view(mid: str) -> dict | None`:

```text
{"mistake": id, "line": n, "lines": [{"n", "text", "ok": true|false|null, "box": [ymin, xmin, ymax, xmax] 0-1000 | null}],
 "his", "right", "why", "etype", "label": ETYPES[etype], "skill", "checked",
 "confirm": {"text": read, "conf": float} | null,     # picture working while state == "open"
 "state": "open" | "confirmed" | "fixed",
 "pattern": {"id", "name", "week": week_count + (1 if this row is still open else 0), "subjects": [names]},
 "say": Cyph's line}
```

  - `_mark_full` adds the `dissect` key (a view, or `None`) only when the answer is wrong and `recheck` is False. In
    every other case the key is absent.

**Which picture the boxes refer to:**
- The iPad sends his photos first and the ink pad JPEG last (`Session.tsx:259`).
- The prompt says the boxes are on the **last attached image**, his answer pad.
- With photos only (no ink), boxes are `null`, and the client shows text rows instead of a ring.

**The model call:**
- System: `sysfor(subject name)`.
- Parts: the figure parts plus `images`.
- The prompt gives: the question, the scheme, the known answer, his typed lines numbered (or "(in the attached
  picture)"), the marking's points, and up to 30 most recent patterns as `[{id, name, etype}]`.
- Reply JSON:
  `{"lines": [{"text", "conf": 0-1, "box": [ymin, xmin, ymax, xmax] 0-1000 of the last image}] (picture only), "line": n (0 if nothing is wrong), "his", "right", "why": one short sentence, "etype", "skill": 2-5 words, "pattern": an id from the list or "", "pattern_name": a plain 2-4 word name}`.

**Code rules, in this order.** Any failure returns `None`.
1. Lines: typed working is `split_lines(answer)` with `conf` 1 and `box` null. A picture uses the model's `lines`,
   and a box that is not 4 numbers in 0..1000 becomes null. An empty list means `None`.
2. The model's `line` must be an int within 1..len(lines), else `None`. This is checked before any code check.
3. `b = first_break(lines)`:
   - If `b` is set and `b < line`, then `line = b` and `checked = "sympy"`. Keep `his` and `right` only if the model
     gave them for line `b`. Otherwise `his = lines[b-1]`, `right = ""` and
     `why = f"Line {b} does not follow from line {b-1}."`. If the etype is not `sign` or `arithmetic`, it becomes
     `arithmetic`.
   - Else, if `line > 1` and `step_ok(lines[line-2], lines[line-1]) is True`, code has proved the flagged step right:
     - if `b` is set (so `b > line`), move to `line = b` with the code `why` and etype as above;
     - if `b is None`, return `None`, so no false blame. (A method or concept error on a step that is valid is out of
       reach of an equivalence check, and that is accepted.)
4. Only when `first_break(lines) is None`: if the final point was checked in code and its `why` starts with
   `"The unit"`, then etype is `units`, `line` is the last line and `checked = "units"`. If the `why` contains
   `"significant"`, the same with `sigfigs`.
   - For **typed** working this case makes no model call. `his` is the last line, `right` is `q["answer"]`, `why` is
     the final point's `why`, and `skill` is the label.
5. Chemistry (subject name `Chemistry`): if the earliest line where `balanced(...) is False` comes before `line`, that
   line wins, with etype `arithmetic` (a counting slip in balancing) and `checked = "balance"`.
6. An etype outside `ETYPES` becomes `concept`.
7. Pattern:
   - the model's id, if it is in the list;
   - else an existing pattern with the same etype and the same lowercased name;
   - else a new pattern named `pattern_name[:40]`, or `DEFAULT_NAMES[etype]`.
   - Units and sig figs with no model call use the most recent pattern of that etype, else a new one.
8. `ok` is `True` before the flagged line, `False` on it, and `None` after it.
9. Save the row first: `state` is `confirmed` for typed working and `open` for a picture. `read` and `conf` come from
   the flagged line.
10. For a picture, also write the read lines, joined with `\n`, into `attempts.answer` (it was `"(picture)"`), so a
    dispute re-marks real text (review B4).
11. Build the view (which computes `say` after the save, so the week count includes this mistake):
    - Score > 0: `So close! All right except **line {n}**: {why}`.
    - Score 0: `Here's where it went wrong: **line {n}**. {why}`.
    - Add ` That's the {name lowercased} again, {ordinal(week)} time this week.` when `week >= 2`.
    - Add ` Fix it and you get {q["answer"]}.` when score > 0, the flagged line is not the last line, and
      `q["answer"]` is at most 40 characters (the `v3-practice` tail).

**Test fixtures.** These go in `tests/test_core_dissect.py`. There are no `test_` methods on base classes, and no test
class inherits another test class.
- `class DissectAI(FakeAI)` (from `tests.test_core_session`). It keeps these fields:
  - `dissect` and its counter `dissects`, answering `"Find the first wrong step"`;
  - `judge` and its counter `judges`, answering `"Is his corrected line right"`;
  - `drill` and its counter `drills`, answering `"Write 3 tiny questions"`;
  - `mlesson` and its counter `lessons`, answering `"Teach from his mistake"`.
  - Each value is a dict (JSON-dumped) or a raw string. Everything else goes to `super().generate`.
  - Markers are checked **before** delegating, because `FakeAI` matches `"Teach "`.
- `class DissectBase(Base)` (`Base` from `tests.test_core_session`, which has no tests). Its `setUp`:
  - sets `self.ai = DissectAI()` before the service is built: override `setUp` fully, copying `Base.setUp` with
    `DissectAI`;
  - adds the Math quadratics topic exactly as `TestMaths.setUp` does.
- Helpers on `DissectBase`:
  - `ask(spec=QUAD, **extra)` and `mark(q, answer, marks, final)`, copied from `TestMaths`;
  - `typed_mistake()`, which marks `WRONG` with a sign-slip reply and returns the result;
  - `picture_mistake()`, which sets `ai.marks` to all-false and `ai.final`, then marks with one image part;
  - `seed(pattern_name, subject_id, days_ago, state="confirmed", on=None)`, which finds or creates the pattern by
    name, inserts a mistake row directly (dated `days_ago` before `on`, or before now), and returns the pattern id;
  - `self.physics = self.store.subject("Physics")["id"]`.
- Constants: `SIGN` (the sign-slip reply in the tests below), `PIC` (the picture reply in
  `test_picture_working_…`, with its two `lines`), `WRONG = "x^2 - 5x + 6 = 0\n(x+2)(x+3) = 0\nx = -2 or x = -3"`, `ALL_WRONG = [{"i": i, "got": False} for i in range(3)]`.

- [ ] **Step 1: Write the failing tests** in `class TestDissect(DissectBase)`:

```python
SIGN = {"line": 2, "his": "(x+2)(x+3) = 0", "right": "(x-2)(x-3) = 0", "why": "-5x needs -2 and -3.", "etype": "sign", "skill": "factorising", "pattern": "", "pattern_name": "Sign slip"}

def test_a_right_answer_is_not_dissected(self):
    r = self.mark(self.ask(), "(x-2)(x-3)=0\nx = 2 or x = 3", final="x = 2 or x = 3")
    self.assertNotIn("dissect", r); self.assertEqual(self.ai.dissects, 0)

def test_an_unsure_marking_is_not_dissected(self):
    r = self.mark(self.ask(), WRONG, marks=[{"i": 0, "got": None}, {"i": 1, "got": False}, {"i": 2, "got": False}])
    self.assertNotIn("dissect", r)

def test_a_dispute_remark_is_not_dissected(self):
    self.ai.dissect = SIGN; self.ai.marks, self.ai.final = ALL_WRONG, "x = -2 or x = -3"
    r = self.eng._mark_full(self.ask(), {"name": "Quadratics"}, WRONG, [], 0, recheck=True)
    self.assertNotIn("dissect", r); self.assertEqual(self.ai.dissects, 0)

def test_code_finds_an_earlier_break_than_the_model(self):
    self.ai.dissect = {**SIGN, "line": 3, "his": "x = -2 or x = -3", "etype": "concept"}
    d = self.mark(self.ask(), WRONG, marks=ALL_WRONG, final="x = -2 or x = -3")["dissect"]
    self.assertEqual((d["line"], d["checked"], d["etype"]), (2, "sympy", "arithmetic"))
    self.assertEqual([l["ok"] for l in d["lines"]], [True, False, None])
    self.assertIsNone(d["confirm"])
    self.assertTrue(d["say"].startswith("Here's where it went wrong: **line 2**."))

def test_a_step_code_proves_right_is_never_blamed(self):
    self.ai.dissect = {**SIGN, "line": 2}
    r = self.mark(self.ask(), "x^2 - 5x + 6 = 0\n(x-2)(x-3) = 0\nx = 2 or x = 4", marks=ALL_WRONG, final="x = 2 or x = 4")
    self.assertEqual((r["dissect"]["line"], r["dissect"]["checked"]), (3, "sympy"))     # moved to the proven break
    r = self.mark(self.ask(), "x^2 - 5x + 6 = 0\n(x-2)(x-3) = 0\nso x is 2 and 3 cm", marks=ALL_WRONG, final="2 and 3 cm")
    self.assertIsNone(r["dissect"])                                                     # nothing provable: no blame

def test_the_same_slip_three_times_says_third_this_week(self):
    self.ai.dissect = SIGN
    for _ in range(3):
        d = self.mark(self.ask(), WRONG, marks=[{"i": 0, "got": True}, {"i": 1, "got": False}, {"i": 2, "got": False}], final="x = -2 or x = -3")["dissect"]
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM patterns")["n"], 1)
    self.assertEqual(d["pattern"]["week"], 3)
    self.assertIn("That's the sign slip again, 3rd time this week.", d["say"])
    self.assertIn("Fix it and you get x = 2 or x = 3.", d["say"])

def test_a_wrong_unit_needs_no_model_call(self):
    q = self.ask({**QUAD, "text": "A side is 12 cm. State it.", "answer": "12 cm", "marks": 1,
                  "scheme": [{"point": "12 cm", "marks": 1, "type": "A", "final": True}],
                  "answers": {"kind": "number", "values": [12], "text": "12 cm", "unit": "cm"}})
    d = self.mark(q, "12 m", marks=[{"i": 0, "got": False}], final="12 m")["dissect"]
    self.assertEqual((d["etype"], d["checked"], self.ai.dissects), ("units", "units", 0))
    # the implementer confirms answers.check's unit wording starts with "The unit" for this spec; adjust the spec's unit key, not the rule

def test_picture_working_asks_about_the_flagged_line_and_keeps_the_text(self):
    self.ai.dissect = {**SIGN, "lines": [{"text": "x^2-5x+6=0", "conf": 0.95, "box": [100, 50, 200, 900]},
                                         {"text": "(x+2)(x+3)=0", "conf": 0.7, "box": [250, 50, 350, 900]}], "his": "(x+2)(x+3)=0"}
    d = self.picture_mistake()["dissect"]
    self.assertEqual(d["confirm"], {"text": "(x+2)(x+3)=0", "conf": 0.7}); self.assertEqual(d["state"], "open")
    self.assertEqual(d["lines"][1]["box"], [250, 50, 350, 900])
    a = self.store.one("SELECT answer FROM attempts WHERE id=(SELECT attempt_id FROM mistakes WHERE id=?)", (d["mistake"],))
    self.assertEqual(a["answer"], "x^2-5x+6=0\n(x+2)(x+3)=0")
    self.assertEqual(d["pattern"]["week"], 1)          # counted in the line he sees, not yet in patterns

def test_a_broken_reply_or_line_out_of_range_keeps_the_mark(self):
    for bad in ("not json", {**SIGN, "line": 9}, {**SIGN, "line": 0}):
        self.ai.dissect = bad
        r = self.mark(self.ask(), WRONG, marks=ALL_WRONG, final="x = -2 or x = -3")
        self.assertIsNone(r["dissect"]); self.assertEqual(r["score"], 0)
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistakes")["n"], 0)

def test_week_count_is_rolling_and_counts_only_confirmed(self):
    pid = self.seed("Sign slip", self.math, 2); self.seed("Sign slip", self.math, 6); self.seed("Sign slip", self.math, 8)
    self.seed("Sign slip", self.math, 1, state="open")
    self.assertEqual(week_count(self.store, pid), 2)
```

- [ ] **Step 2: Run** `python -m pytest tests/test_core_dissect.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** `Dissector`, `week_count`, and the `_mark_full` hook.
  - Call it after the attempt is saved, inside `try/except Exception`.
  - On failure, log the exception type only (never the prompt or his answer) and set `dissect` to `None`.
- [ ] **Step 4: Run** `tests/test_core_dissect.py` and `tests/test_core_session.py`. Expected: PASS.
- [ ] **Step 5: Commit** `study: dissect a wrong answer to its first wrong step`.

---

### Task 3: Confirm the reading, fix the line, and keep it honest after a dispute

**Files:**
- Modify: `cyph/core/dissect.py`
- Modify: `cyph/core/session.py`:
  - `dispute`;
  - `_stepview`, which refreshes a stored step result's `dissect` from `Dissector.view`.
- Test: `tests/test_core_dissect.py`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `Dissector.confirm(mid: str, ok: bool, text: str = "") -> dict`:
    - `ok=True`: the state becomes `confirmed`, and it returns `{"dissect": view}`.
    - `ok=False` needs `text` (1..200 characters), otherwise `StudyError(..., 400)`.
      - Replace line `n` with `text` and write the corrected lines into `attempts.answer`.
      - Then dissect again from the corrected **text** lines with no image, through the same Task 2 rules.
      - If the model call raises, or the reply is broken: `StudyError("I couldn't check that again, try in a bit.", 502)`.
        The row and the attempt text are kept.
      - If the reply is `"line": 0`, or rule 3 clears the flagged step: the mistake is deleted, and it returns
        `{"dissect": None, "say": "Then your working holds up. If the mark looks wrong, tap I THINK I'M RIGHT."}`.
      - Otherwise the same row is updated with state `confirmed`, and it returns `{"dissect": view}`.
  - `Dissector.fix(mid: str, text: str) -> dict`. This is "Fix line N". It never touches the attempt's score.
    - Code decides first, with `p = step_ok(previous line, text)`:
      - `p is False` → not ok;
      - `p is True` and `step_ok(text, right) is not False` → ok.
    - Otherwise ask the model one question: the prompt starts `"Is his corrected line right?"` and the reply is
      `{"ok": bool, "why": str}`. A model failure gives a 502 with the row unchanged.
    - When ok, the state becomes `fixed`.
    - Returns `{"ok", "say", "dissect"}`, where `say` is `"That's the step. Line {n} is fixed."` or
      `"Not yet: {why}"`. For a code verdict, `why` is `"that line doesn't follow from line {n-1}."`.
  - `Engine.dispute` already re-marks from `a["answer"]`, which now holds the read or corrected lines for a picture
    answer. The re-mark runs with `recheck=True`, so it is not dissected.
    - If the new score reaches full marks, delete the attempt's mistakes.
    - A picture answer with no read lines (still `"(picture)"`, never dissected) keeps today's behaviour. That
      pre-existing gap is out of scope, and the plan only notes it.
  - `_stepview` shows `dissect: null` when the row is gone.

- [ ] **Step 1: Write the failing tests** in `class TestConfirmFix(DissectBase)`:

```python
def test_yes_confirms_the_reading(self):
    self.ai.dissect = PIC                                         # the picture reply from Task 2's test, as a module constant
    d = self.picture_mistake()["dissect"]
    self.assertEqual(self.eng.dissect.confirm(d["mistake"], True)["dissect"]["state"], "confirmed")

def test_fixing_the_reading_to_good_working_drops_the_mistake(self):
    self.ai.dissect = PIC; d = self.picture_mistake()["dissect"]
    self.ai.dissect = {"line": 0}
    r = self.eng.dissect.confirm(d["mistake"], False, "(x-2)(x-3)=0")
    self.assertIsNone(r["dissect"]); self.assertIn("I THINK I'M RIGHT", r["say"])
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistakes")["n"], 0)

def test_a_failed_recheck_is_502_and_keeps_the_row(self):
    self.ai.dissect = PIC; d = self.picture_mistake()["dissect"]
    self.ai.dissect = "not json"
    with self.assertRaises(StudyError) as e: self.eng.dissect.confirm(d["mistake"], False, "(x+2)(x+3)=0")
    self.assertEqual(e.exception.code, 502)
    self.assertEqual(self.store.one("SELECT state FROM mistakes WHERE id=?", (d["mistake"],))["state"], "open")

def test_fix_line_is_judged_in_code_and_keeps_the_score(self):
    r0 = self.typed_mistake()
    bad = self.eng.dissect.fix(r0["dissect"]["mistake"], "(x+3)(x+2) = 0")
    good = self.eng.dissect.fix(r0["dissect"]["mistake"], "(x-2)(x-3) = 0")
    self.assertFalse(bad["ok"]); self.assertTrue(good["ok"]); self.assertEqual(good["dissect"]["state"], "fixed")
    self.assertEqual(self.store.one("SELECT score FROM attempts WHERE id=?", (r0["attempt"],))["score"], r0["score"])
    self.assertEqual(self.ai.judges, 0)

def test_a_won_dispute_on_a_picture_remarks_the_read_text_and_removes_the_mistake(self):
    self.ai.dissect = PIC; r0 = self.picture_mistake()
    self.ai.marks, self.ai.final = [{"i": i, "got": True} for i in range(3)], "x = 2 or x = 3"
    self.eng.dispute(r0["attempt"])
    self.assertIn("(x+2)(x+3)=0", self.ai.calls[-1])               # the re-mark saw his read lines, not "(picture)"
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistakes")["n"], 0)
    self.assertEqual(self.ai.dissects, 1)                           # the re-mark itself was not dissected

def test_confirm_without_text_is_refused(self):
    self.ai.dissect = PIC; d = self.picture_mistake()["dissect"]
    with self.assertRaises(StudyError): self.eng.dissect.confirm(d["mistake"], False, "")
```

- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** `confirm`, `fix`, the dispute cleanup and the `_stepview` refresh.
- [ ] **Step 4: Run** `tests/test_core_dissect.py` and `tests/test_core_session.py`. Expected: PASS.
- [ ] **Step 5: Commit** `study: confirm or fix the read line, fix line N, re-mark picture disputes from text`.

---

### Task 4: Patterns, trends and the Mistakes view data

**Files:**
- Create: `cyph/core/mistakes.py` (class `Mistakes`)
- Modify: `cyph/core/session.py` (`Engine.__init__` sets `self.mistakes = Mistakes(self)`)
- Test: `tests/test_core_mistakes.py` (new; imports `DissectAI`, `DissectBase`, `WRONG`, `SIGN` and `PIC` from
  `tests.test_core_dissect`)

**Interfaces:**
- Consumes: Tasks 1-3. Only rows with state in `COUNTED` are read.
- Produces `Mistakes.patterns(subject_id: str | None = None, on: datetime | None = None) -> list[dict]`.
  - Sorted with `still` before `fading`, then by `recent` (descending), then by `last` (descending). Each item:

```text
{"id", "name", "etype", "label", "subjects": [names], "weeks": [8 ints, oldest first; bucket i covers days (7*(7-i), 7*(8-i)] before on],
 "count", "recent": count in the last 14 days, "last": ISO date, "trend": "still" | "fading",
 "example": {"mistake": id, "question": str[:200], "his", "right"},     # the latest counted mistake
 "drill": {"state": "none" | "ready" | "done", "id": str | None}}       # drill state is filled in Task 5; "none" until then
```

  - With `subject_id`, it keeps patterns with at least one counted mistake in that subject. `subjects` still lists all
    of them.
  - A pattern with no counted mistakes is not listed. Its row is kept.

- [ ] **Step 1: Write the failing tests** in `class TestPatterns(DissectBase)`. Here `ON` is a fixed `datetime`, and
  `seed` takes `days_ago` relative to `ON`.

```python
def test_weeks_and_trend(self):
    pid = self.seed("Sign slip", self.math, 50, on=ON); self.seed("Sign slip", self.math, 20, on=ON)
    p = self.eng.mistakes.patterns(on=ON)[0]
    self.assertEqual(len(p["weeks"]), 8); self.assertEqual(sum(p["weeks"]), 1)   # 50 days is outside 8 weeks
    self.assertEqual((p["count"], p["trend"]), (2, "fading"))
    self.seed("Sign slip", self.math, 3, on=ON)
    p = self.eng.mistakes.patterns(on=ON)[0]
    self.assertEqual((p["trend"], p["weeks"][7]), ("still", 1))

def test_open_picture_mistakes_do_not_count(self):
    self.seed("Sign slip", self.math, 1, state="open", on=ON)
    self.assertEqual(self.eng.mistakes.patterns(on=ON), [])

def test_one_pattern_spans_subjects(self):
    self.seed("Sign slip", self.math, 2, on=ON); self.seed("Sign slip", self.physics, 4, on=ON)
    p = self.eng.mistakes.patterns(on=ON)[0]
    self.assertEqual(sorted(p["subjects"]), ["Math", "Physics"])
    self.assertEqual(len(self.eng.mistakes.patterns(self.physics, on=ON)), 1)

def test_example_is_the_latest_wrong_to_right(self):
    self.ai.dissect = SIGN; self.typed_mistake()
    p = self.eng.mistakes.patterns()[0]
    self.assertEqual((p["example"]["his"], p["example"]["right"]), ("(x+2)(x+3) = 0", "(x-2)(x-3) = 0"))

def test_still_comes_before_fading(self):
    self.seed("Units", self.math, 30, on=ON); self.seed("Sign slip", self.math, 2, on=ON)
    self.assertEqual([p["name"] for p in self.eng.mistakes.patterns(on=ON)], ["Sign slip", "Units"])

def test_a_pattern_with_every_mistake_removed_is_hidden(self):
    self.seed("Sign slip", self.math, 2, on=ON); self.store.run("DELETE FROM mistakes")
    self.assertEqual(self.eng.mistakes.patterns(on=ON), [])
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM patterns")["n"], 1)
```

- [ ] **Step 2: Run** `python -m pytest tests/test_core_mistakes.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** `Mistakes.patterns`.
- [ ] **Step 4: Run** `tests/test_core_mistakes.py` and `tests/test_core_dissect.py`. Expected: PASS.
- [ ] **Step 5: Commit** `study: mistake patterns with 8-week trend across subjects`.

---

### Task 5: Fix-it drills, as a session and as a mission step

**Files:**
- Modify: `cyph/core/mistakes.py`
- Modify: `cyph/core/session.py`:
  - `plan`;
  - `start` (new `pattern_id`);
  - `topics()` question count, `_questions_for` and `topic_detail.question_list`, which all exclude `origin='drill'`.
- Test: `tests/test_core_mistakes.py`

**Interfaces:**
- Consumes: `save_questions(st, src, raw, topic, origin=...)`, `Engine._verified(qid)`,
  `StudyStore.add_card(..., "draft", ...)`, `QUESTION_SHAPE` and `Mistakes.patterns`.
- Produces:
  - `Mistakes.DRILL_PROMPT`, starting `"Write 3 tiny questions"`.
    - The questions are 1-2 marks each, in the subject of the pattern's latest counted mistake, and aimed at the exact
      slip.
    - The prompt shows up to 3 recent mistakes (question, his step, right step).
    - Reply `{"questions": [QUESTION_SHAPE ×3], "cards": [{"front", "back"} ≤2]}`.
  - `Mistakes.make_drill(pattern_id: str) -> dict` returns `{"id", "pattern_id", "questions": [qid], "cards": [cid]}`.
    - It reuses a drill for the pattern that is still `ready`.
    - It saves the questions with `origin="drill"`. Then it sets their `topic_id` to the latest mistake's `topic_id`
      with an `UPDATE`, because `save_questions` resolves topics by name and may not match.
    - It keeps only the questions that pass `_verified`.
    - With 0 kept, or a model failure, it records the failure in memory (`{pattern_id: date}`) and raises
      `StudyError("I couldn't write a fix-it drill right now. Try again in a bit.", 502)`. No `drills` row is written.
    - Cards are drafts on that topic.
  - Drill state: `done` when every question has an attempt dated at or after `drills.created`; `ready` otherwise;
    `none` with no drill. `patterns()` fills `drill` from this.
  - `Mistakes.due_pattern(on=None) -> dict | None`. It returns the pattern with the highest `recent` among those with
    all of:
    - `recent >= 3`;
    - no drill created after its latest counted mistake;
    - no failure recorded today.
  - `Engine.start(device="desk", kind="", topic_id=None, minutes=None, pattern_id=None)`:
    - `kind == "drill"` needs `pattern_id`, otherwise `StudyError("which mistake pattern?", 400)`. An unknown pattern
      gives 404 `"no such pattern"`.
    - The plan is `{"kind": "drill", "steps": [_st(f"Fix-it drill: {name}", "3 tiny questions", 4, "drill", 3)],
      "headline": f"Three quick ones on {name lowercased}. Small and sharp."}`.
    - **The drill is built (`make_drill`) before the loop that ends open sessions.** A 502 therefore leaves his open
      session as it was.
    - The steps are the drill's questions. On the phone, `_ensure_quick` filters them, as `_questions_for` does.
  - The normal `plan()` path (not `mini`, `topic`, `prep`, `homework` or `comeback`, and `M >= 8`):
    - When `due_pattern()` is set, reserve 4 minutes **before** cards are taken: `cards = take((M - qmin - 4) * 60 // CARD_SECS)`.
    - Then append the drill step right after the topic questions step, before the paragraph/retry trailing steps.
    - Set `out["drill"] = pattern_id`.
    - `start` builds that drill **before** closing sessions too. A `StudyError` drops the step silently, and the
      failure is recorded.
  - Note: `_retry` may still bring back a drill question he got wrong. That is accepted: it is a real question he
    missed.

- [ ] **Step 1: Write the failing tests** in `class TestDrills(DissectBase)`.
  - `setUp` seeds 3 counted "Sign slip" mistakes in Math in the last 14 days as `self.pid`.
  - It sets `ai.drill` to 3 QUAD-shaped questions and 2 cards, and sets `ai.solve` so `_verified` agrees.

```python
def test_a_drill_is_three_verified_questions_on_his_topic_and_draft_cards(self):
    d = self.eng.mistakes.make_drill(self.pid)
    rows = [self.store.one("SELECT origin, topic_id FROM questions WHERE id=?", (q,)) for q in d["questions"]]
    self.assertEqual(len(rows), 3)
    self.assertEqual({(r["origin"], r["topic_id"]) for r in rows}, {("drill", self.topic)})
    self.assertEqual({self.store.one("SELECT state FROM cards WHERE id=?", (c,))["state"] for c in d["cards"]}, {"draft"})

def test_drill_questions_never_leak_into_topic_practice_or_counts(self):
    self.eng.mistakes.make_drill(self.pid)
    picked = self.eng._questions_for(self.eng._topic(self.topic), 10, "desk")
    self.assertFalse(any(q["origin"] == "drill" for q in picked))
    self.assertEqual(next(t for t in self.eng.topics() if t["id"] == self.topic)["questions"], 0)

def test_a_failed_drill_is_502_and_his_open_session_survives(self):
    open_sid = new_id("z")                                          # an open session row, as Engine.start writes it
    self.store.run("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)", (open_sid, today().isoformat(), "normal", "desk", "[]", 0, "open", now_iso(), None, "{}"))
    self.ai.solve = "x = 99"
    with self.assertRaises(StudyError) as e: self.eng.start("desk", "drill", pattern_id=self.pid)
    self.assertEqual(e.exception.code, 502)
    self.assertEqual(self.store.one("SELECT state FROM sessions WHERE id=?", (open_sid,))["state"], "open")
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM drills")["n"], 0)

def test_three_recent_hits_put_one_drill_in_a_30_minute_mission(self):
    p = self.eng.plan("desk", minutes=30)
    self.assertEqual([s["kind"] for s in p["steps"]].count("drill"), 1)
    self.assertEqual(p["drill"], self.pid)
    self.assertLessEqual(sum(s["min"] for s in p["steps"]), 30)

def test_a_failed_drill_is_not_offered_again_today(self):
    self.ai.drill = "not json"
    with self.assertRaises(StudyError): self.eng.mistakes.make_drill(self.pid)
    self.assertIsNone(self.eng.mistakes.due_pattern())
    self.assertNotIn("drill", [s["kind"] for s in self.eng.plan("desk", minutes=30)["steps"]])

def test_a_done_drill_reads_done_and_is_not_due(self):
    d = self.eng.mistakes.make_drill(self.pid)
    for qid in d["questions"]:
        self.store.add_attempt(self.math, "Quadratics", "full", "q", "a", 1, 1, "", "", qid)
    self.assertEqual(self.eng.mistakes.patterns()[0]["drill"], {"state": "done", "id": d["id"]})
    self.assertIsNone(self.eng.mistakes.due_pattern())
```

- [ ] **Step 2: Run** `tests/test_core_mistakes.py`. Expected: FAIL.
- [ ] **Step 3: Implement** the drill writer, the drill state, `due_pattern`, the `start` and `plan` changes, and the
  `origin='drill'` exclusions.
- [ ] **Step 4: Run** `tests/test_core_mistakes.py`, `tests/test_core_session.py`, `tests/test_core_start.py` and
  `tests/test_core_mission.py`. Expected: PASS. The existing mission tests have no mistakes, so their plans are
  unchanged.
- [ ] **Step 5: Commit** `study: fix-it drills from a mistake pattern, offered once in the mission`.

---

### Task 6: Mistake-led lessons

**Files:**
- Modify: `cyph/core/mistakes.py`
- Test: `tests/test_core_mistakes.py`

**Interfaces:**
- Consumes:
  - `clean_lesson` (`cyph/core/lessons.py`) and `LESSON_SCENES` (`cyph/core/study.py`);
  - `Engine._notes_for(topic)` and `Engine.projects()`;
  - the mistake row and the topic's syllabus name.
- Produces:
  - `Mistakes.LESSON_PROMPT`, starting `"Teach from his mistake."`. It gives:
    - the topic, the error label, the question, his step and the right step;
    - up to 3 of his notes, with titles and bodies cut to 2500 characters;
    - `self.projects()` cut to 1500 characters, for a hook only if the link is real;
    - `LESSON_SCENES`.
  - It also states: "You may explain beyond his notes, but every fact the exam tests must match the O-Level syllabus
    for this topic."
  - Reply:
    `{"title", "hook", "why": one sentence on why his step is wrong, "scenes": 2-4 scenes (the idea, then a picture or memory hook, then an "expand" worked example), "analogy": {"text", "exact": bool} | null, "memory": {...}, "check": {"ask", "options", "answer", "why"}, "source": the note title used or ""}`.
  - `Mistakes.lesson(mid: str, fresh: bool = False) -> dict` returns a cleaned `Lesson` plus a `source` key.
    - The cache is `mistake_lessons` on `(topic_id, etype)`, and holds the model's part only.
    - With an empty `topic_id`, it neither reads nor writes the cache.
    - The first two scenes are built in code from **this** mistake every time:
      - `{"type": "compare", "say": "Here's what you wrote, next to what it should be.", "left": {"title": "What you wrote", "items": [his]}, "right": {"title": "What it should be", "items": [right]}}`
      - `{"type": "callout", "tone": "warn", "say": why, "text": why}`
    - The cached scenes follow. An analogy with `exact: true` becomes one `callout` with `tone: "idea"` right after the
      first cached scene. Any other analogy is dropped.
    - `check` is required (his turn). With no valid check after `clean_lesson`, it raises
      `StudyError("I couldn't build that lesson, try again", 502)` and caches nothing.
    - `source` is the model's `source` when it equals one of the given note titles. Otherwise it is the question's
      source title, else `""`.
  - Ruling: his turn is the lesson's `check` MCQ. The spec's final "check" is the `Fix line N` button shown after the
    lesson (Task 9), so the lesson ends on his own line.

- [ ] **Step 1: Write the failing tests** in `class TestLessons(DissectBase)`.
  - `setUp` makes a typed mistake (`self.mid`) and adds one Math note titled `Quadratics notes` on the topic.
  - `LESSON` is a valid reply with 3 scenes, a check, `source: "Quadratics notes"` and `analogy: None`.

```python
def test_the_lesson_starts_from_what_he_wrote(self):
    self.ai.mlesson = LESSON
    L = self.eng.mistakes.lesson(self.mid)
    self.assertEqual([s["type"] for s in L["scenes"][:2]], ["compare", "callout"])
    self.assertEqual(L["scenes"][0]["left"]["items"], ["(x+2)(x+3) = 0"])
    self.assertIn("check", L); self.assertEqual(L["source"], "Quadratics notes")

def test_cached_per_topic_and_type_but_personal_first_scene(self):
    self.ai.mlesson = LESSON; self.eng.mistakes.lesson(self.mid); n = self.ai.lessons
    other = self.seed_mistake(his="(x+1)(x+6) = 0", right="(x-1)(x-6) = 0")      # same topic, same etype
    L2 = self.eng.mistakes.lesson(other)
    self.assertEqual(self.ai.lessons, n)
    self.assertEqual(L2["scenes"][0]["left"]["items"], ["(x+1)(x+6) = 0"])

def test_only_an_exact_analogy_is_kept(self):
    self.ai.mlesson = {**LESSON, "analogy": {"text": "Like a seesaw.", "exact": False}}
    self.assertFalse(any("seesaw" in s.get("text", "") for s in self.eng.mistakes.lesson(self.mid)["scenes"]))
    self.ai.mlesson = {**LESSON, "analogy": {"text": "Like a seesaw.", "exact": True}}
    L = self.eng.mistakes.lesson(self.mid, fresh=True)
    self.assertEqual(sum("seesaw" in s.get("text", "") for s in L["scenes"]), 1)

def test_no_check_means_no_lesson_and_no_cache(self):
    self.ai.mlesson = {**LESSON, "check": None}
    with self.assertRaises(StudyError): self.eng.mistakes.lesson(self.mid)
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistake_lessons")["n"], 0)

def test_a_made_up_source_is_not_cited(self):
    self.ai.mlesson = {**LESSON, "source": "Chapter 9 of a book"}
    self.assertEqual(self.eng.mistakes.lesson(self.mid)["source"], "")

def test_no_topic_means_no_cache(self):
    self.store.run("UPDATE mistakes SET topic_id='' WHERE id=?", (self.mid,)); self.ai.mlesson = LESSON
    self.eng.mistakes.lesson(self.mid); self.eng.mistakes.lesson(self.mid)
    self.assertEqual(self.ai.lessons, 2)
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistake_lessons")["n"], 0)

def test_his_projects_reach_the_prompt(self):
    self.eng.projects = lambda: "building a robot arm"; self.ai.mlesson = LESSON
    self.eng.mistakes.lesson(self.mid)
    self.assertIn("building a robot arm", self.ai.calls[-1])
```

  The question's source title is `""` for a Cyph-written QUAD, so the fallback in the made-up-source test is `""`.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** `Mistakes.lesson`.
- [ ] **Step 4: Run** `tests/test_core_mistakes.py` and `tests/test_core_lessons.py`. Expected: PASS.
- [ ] **Step 5: Commit** `study: lessons that start from his own mistake, cached by topic and type`.

---

### Task 7: HTTP routes

**Files:**
- Modify: `cyph/core/study_api.py`
- Test: `tests/test_core_mistakes.py` (class `TestMistakeApi(DissectBase)`, building the TestClient and device pairing
  the way `TestApi` in `tests/test_core_study.py` does)

**Interfaces:**
- Consumes: Tasks 2-6.
- Produces (every route uses `guard` and auth, and calls `changed("study")` after a write):
  - `POST /study/mistakes/{mid}/confirm` with body `LineConfirmIn {ok: bool, text: str = ""}`. (`ConfirmIn` already
    exists in `study_api.py` for plan 1, so do not reuse that name.) Calls `Dissector.confirm`.
  - `POST /study/mistakes/{mid}/fix` with body `LineFixIn {text: str}`. Calls `Dissector.fix`.
  - `GET /study/mistakes?subject=` returns `{"patterns": Mistakes.patterns(subject_id)}`. The subject is resolved like
    the other `subject` query parameters.
  - `POST /study/mistakes/{mid}/lesson` with body `MistakeLessonIn {fresh: bool = False}`. Calls `Mistakes.lesson`.
  - `StartIn` gains `pattern: Optional[str] = None`, and `/study/session` passes `pattern_id=body.pattern`.
  - An unknown `mid` returns 404 `"no such mistake"`.

- [ ] **Step 1: Write the failing tests:**
  - `test_fix_and_list_over_http`: make a typed mistake by calling `self.typed_mistake()` directly. Then `POST /fix`
    with `(x-2)(x-3) = 0` returns 200 with `ok` true, and `GET /study/mistakes` returns `patterns[0]["count"] == 1`.
  - `test_unknown_mistake_is_404`: `POST /study/mistakes/nope/fix` → 404.
  - `test_drill_session_over_http`: seed 3 mistakes, then `POST /study/session {"device": "desk", "kind": "drill", "pattern": pid}`
    → 200 with 3 question steps.
- [ ] **Step 2: Run** the file. Expected: FAIL (404 on the new routes).
- [ ] **Step 3: Implement** the routes and models.
- [ ] **Step 4: Run** the full Python command from Global Constraints. Expected: all pass except the KNOWN-K
  deselected ones.
- [ ] **Step 5: Commit** `study: routes for dissect confirm and fix, mistakes, drills and mistake lessons`.

---

### Task 8: Client types, API, resources, helpers and the mock server

**Files:**
- Modify: `app/src/lib/types.ts`:
  - `StepResult.dissect?: Dissect | null`;
  - new `Dissect`, `DissectLine`, `MistakePattern`;
  - `MissionStep.kind` as in Global Constraints;
  - `SessionQ.origin` gains `"drill"`.
- Modify: `app/src/lib/lesson.ts` (`Lesson.source?: string`)
- Modify: `app/src/lib/api.ts`, `app/src/lib/resources.ts`, `app/src/lib/mockStudy.ts`, `app/src/lib/mockSession.ts`
- Create: `app/src/lib/mistakes.ts`, `app/src/lib/mistakes.test.ts`

**Interfaces:**
- Produces:
  - Types that mirror the Task 2 view and the Task 4 pattern item field for field.
  - `api.studyConfirmLine(mid: string, ok: boolean, text?: string): Promise<{ dissect: Dissect | null; say?: string }>`
  - `api.studyFixLine(mid: string, text: string): Promise<{ ok: boolean; say: string; dissect: Dissect }>`
  - `api.studyMistakes(subject?: string): Promise<{ patterns: MistakePattern[] }>`
  - `api.studyMistakeLesson(mid: string, fresh?: boolean): Promise<Lesson & { source: string }>`
  - `api.studyStart(device, kind = "", topic?, minutes?, pattern?)`, which sends `pattern`.
  - `studyMistakes(subject?)` resource, keyed `study:mistakes:${subject ?? ""}`, on topic `["study"]`.
  - In `lib/mistakes.ts`:
    - `ETYPE_LABEL: Record<string, string>` (the eight labels).
    - `fixLabel(d: Dissect): string` returns `Fix line ${d.line}`.
    - `dissectReplies(d: Dissect | null | undefined): ("fix" | "hint" | "explain")[]`:
      - a `d` that is not fixed → `["fix", "hint", "explain"]`;
      - a fixed `d` → `["hint", "explain"]`;
      - no `d` → `[]`.
    - `replyLabel(a: "fix" | "hint" | "explain", d: Dissect): string` returns `fixLabel(d)`, `"Hint"` or
      `"Explain it"`.
    - `ringBox(d: Dissect, n: number): { top: number; left: number; height: number; width: number } | null`. It turns
      line `n`'s `[ymin, xmin, ymax, xmax]` (0-1000) into percentages (`top = ymin / 10`, `height = (ymax - ymin) / 10`,
      …). Returns `null` without a box.
    - `spark(p: MistakePattern): { h: number; color: string }[]`:
      - heights scaled to the largest week, from 0 to 1;
      - at least 0.08 for a nonzero week;
      - `#f08a73` when still, `#5dff7a` when fading.
    - `patternLine(p: MistakePattern): string`:
      `${p.count} times · last ${p.last} · ${p.trend === "still" ? "still happening" : "fading"}`.
  - Mock:
    - A wrong full-mode answer in `mockSession` returns a canned `dissect`: line 2, sign slip, `week` 3, `state`
      `confirmed`, with the Task 2 `say` copy.
    - `mockStudy` serves the four new routes with one still "Sign slip" pattern (Math + Physics, weeks
      `[0,1,0,2,1,0,1,3]`) and one fading pattern, plus a canned lesson whose first two scenes are compare and warn.
    - The mock is checked by hand in the previews, not by vitest.

- [ ] **Step 1: Write the failing tests** in `app/src/lib/mistakes.test.ts`:
  - `fixLabel` → `"Fix line 2"`.
  - `dissectReplies` → `["fix","hint","explain"]`, then `["hint","explain"]` once fixed, and `[]` for null.
  - `replyLabel("explain", d)` → `"Explain it"`.
  - `ringBox` turns `[250, 50, 350, 900]` into `{top: 25, left: 5, height: 10, width: 85}`, and returns `null`
    without a box.
  - `spark` on `[0,1,0,2,1,0,1,3]` still: the last bar is `h` 1 and `#f08a73`, zero weeks are `h` 0, and fading is
    `#5dff7a`.
  - `patternLine` contains `"still happening"`, and `"fading"` for a fading pattern.
- [ ] **Step 2: Run** `npx vitest run src/lib/mistakes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types, API, resource, helpers and mock routes.
- [ ] **Step 4: Run** vitest, tsc and build. Expected: PASS.
- [ ] **Step 5: Commit** `study: client types, api, helpers and mock for dissection and mistakes`.

---

### Task 9: The dissection view and mistake lesson on PC Questions

**Files:**
- Create: `app/src/study3/Dissection.tsx`
- Create: `app/src/study3/MistakeLesson.tsx`
- Modify: `app/src/study3/study3.css`
- Modify: `app/src/pages/study/Questions.tsx` (the `QuestionStep` result card and `Live`)
- Modify: `app/src/pages/study/StudyPC.tsx` (questions-place Cyph line and replies; re-read it first, because plan 1
  edits it)

**Interfaces:**
- Consumes: Task 8, `Explainer` (`app/src/ui/Explainer.tsx`), `Rich`, `CyphSays`.
- Produces:
  - `Dissection({ d, image, fixLine, onChange, onFixDone }: { d: Dissect; image?: string; fixLine: boolean; onChange: (d: Dissect | null, say?: string) => void; onFixDone: () => void })`.
    - Cream paper card (`--paper #f6f1e1`, ink `--ink #1f2a44`) with one row per line: line number, text, and a tick
      or cross.
    - The flagged line is ringed `2px solid #e2553f`, with `d.right` in red beside it.
    - With `image` and a box on the flagged line, it shows the picture with the ring placed by `ringBox`. Otherwise it
      shows text rows.
    - Under the paper:
      - the confirm row `I read line {n} as "{confirm.text}"` with **Yes** / **No, fix it** (No opens a one-line input
        prefilled with the reading) when `d.confirm` is set;
      - a tag chip `{label} · {week} this week`;
      - a box `Same slip as: {pattern.name}` with subject tags. Ruling: the skill-map root cause is plan 3; this box
        shows the cross-subject pattern.
    - While `fixLine` is true, the flagged row is an input prefilled with `d.his`. Enter sends `api.studyFixLine`,
      then calls `onChange(res.dissect, res.say)` and `onFixDone()`.
  - `MistakeLesson({ mid, onClose, onFix }: { mid: string; onClose: () => void; onFix?: () => void })`:
    - fetches `api.studyMistakeLesson` and plays it in `<Explainer lesson>`;
    - shows `From: {source}` when it is set, and the buttons `Fix line N` (calls `onFix`) and `Done`;
    - on error, shows the message and a Retry.
  - Questions: when `r.dissect` is set, the card renders `Dissection` and hides the old `Slip:` line. Otherwise it is
    unchanged.
  - The T key focuses the working box when nothing else has focus. Ruling: typing is the PC's only path until Pen to
    PC; "press T to type" comes from `v3-practice`.
  - `Live` gains only `act?: (a: "fix" | "hint" | "explain") => void`. The dissect is read from `live.result.dissect`,
    with no duplicate field.
    - `Runner` defines `act` with `useCallback` over a ref to its current state, so `onLive` does not loop.
    - `fix` sets `fixLine` on.
    - `hint` calls the existing hint handler.
    - `explain` opens `MistakeLesson` for `result.dissect.mistake`.
  - `StudyPC` questions place, when `live.result?.dissect` is set:
    - the text is `dissect.say`;
    - the replies are `dissectReplies(d).map(a => ({ label: replyLabel(a, d), onPick: () => live.act?.(a) }))`.
    - With no dissect, the existing replies stay (`Hint / Explain it / Why this mark?`).
  - After `onChange`, the runner writes the new dissect into `v.step.result.dissect`, so Cyph's line and the replies
    follow it.

- [ ] **Step 1: Verify** vitest, tsc and build. This task adds no new pure logic; Task 8's helpers carry it.
- [ ] **Step 2: Check** the PC preview with the mock:
  - A wrong answer shows Cyph's line from `v3-practice`, ending "That's the sign slip again, 3rd time this week. Fix it
    and you get …".
  - The paper has line 2 ringed red, with the right step in red beside it.
  - The replies are `Fix line 2`, `Hint`, `Explain it`.
  - Fix line 2 with the right line turns the row green, and the replies drop to `Hint`, `Explain it`.
  - `Explain it` plays a lesson whose first scene compares his line with the right one.
- [ ] **Step 3: Commit** `study: dissection verdict and mistake lessons on PC Questions`.

---

### Task 10: Dissection on the iPad

**Files:**
- Modify: `app/src/ipad/study/Session.tsx` (`QuestionStep` keeps the ink JPEG it sent; `Marked` renders `Dissection`)
- Modify: `app/src/ipad/study/Study.tsx` (questions-place replies)
- Modify: `app/src/lib/notesCheck.ts` and `app/src/lib/notesCheck.test.ts` (plan 1's `replyAction`; if plan 1 has not
  landed, stop and report it)

**Interfaces:**
- Consumes: `Dissection`, `MistakeLesson`, `dissectReplies`, `replyLabel` (Tasks 8-9), `PadHandle.jpeg()`, and plan
  1's `replyAction`.
- Produces:
  - `QuestionStep` stores the ink JPEG it sent as `sent: string | null`, which is `null` when he typed or sent photos
    only.
    - `Marked` gets `image={sent ? "data:image/jpeg;base64," + sent : undefined}`.
    - With no image, `Dissection` shows text rows.
  - When `result.dissect` is set, `Marked` renders `Dissection` and keeps the dispute and flag controls.
  - `replyAction`'s return union gains `"fix" | "hint"`:
    - `/^Fix line \d+$/` → `"fix"`;
    - `Hint` → `"hint"`;
    - `Explain it` → `"explain"` (already in the union).
    - The iPad chips are labelled with `replyLabel` and dispatched through `replyAction`. With a dissect, `explain`
      opens `MistakeLesson` in the existing iPad sheet style.
  - Light style per `d-ipad-*`: white card, `#e6e2d4` rules, ring `#e2553f`.

- [ ] **Step 1: Write the failing test** in `notesCheck.test.ts`: `replyAction("Fix line 3")` → `"fix"`,
  `replyAction("Hint")` → `"hint"`, `replyAction("Explain it")` → `"explain"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/notesCheck.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the `replyAction` cases, `sent`, and the `Marked` and chip changes.
- [ ] **Step 4: Verify** vitest, tsc and build, then check the iPad preview (1180×820) with the mock:
  - A wrong pen answer shows his ink with line 2 ringed.
  - `I read line 2 as "(x+2)(x+3)=0"` appears with Yes / No, fix it.
  - No, fix it → `(x-2)(x-3)=0` → Cyph says the working holds up.
  - A typed answer shows text rows and no confirm.
  - Reset the viewport afterwards.
- [ ] **Step 5: Commit** `study: dissection with read-line confirm on the iPad`.

---

### Task 11: The Mistakes view under Weak spots, and drills on PC, iPad and phone

**Files:**
- Create: `app/src/study3/Mistakes.tsx`
- Modify: `app/src/study3/study3.css`
- Modify: `app/src/pages/study/StudyPC.tsx` (weak place)
- Modify: `app/src/ipad/study/Study.tsx` (`case "weak"`)
- Modify: `app/src/phone/Study.tsx` (`place === "weak"`)
- Re-read all three before editing (plan 1).

**Interfaces:**
- Consumes: the `studyMistakes` resource, `spark`, `patternLine`, `MistakeLesson`, and `api.studyStart(..., pattern)`.
- Produces:
  - `Mistakes({ onDrill, subject }: { onDrill: (patternId: string) => void; subject?: string })`.
    - Section title `Your mistakes, by pattern`.
    - One card per pattern:
      - the name and the error label;
      - subject tags;
      - the 8-bar spark;
      - `patternLine`;
      - the example as `{his}` struck through in coral → `{right}` in green;
      - a button `3-question fix-it drill`, which reads `Drill done` when the drill state is `done` and still works;
      - a link `Explain it`, which opens `MistakeLesson` for `example.mistake`.
    - Fading cards are dimmed (the server already orders them last).
    - Empty state: `No mistakes saved yet. Get one wrong and I'll start a pattern.`
  - PC Weak spots replies, in order:
    - `Practise the weakest`;
    - then `Show what I got wrong` (scrolls to `Mistakes`) when any pattern exists, else `Why is this weak?`.
    - At most 3 replies. Keep any third reply plan 1 or earlier work put there.
  - `onDrill` calls `api.studyStart(device, "drill", undefined, undefined, pid)` and moves to Questions (PC and iPad)
    or to the session (phone).
    - On a 502 it shows the message in Cyph's line. His open session is untouched, because the server guarantees it.
  - A `drill` mission step needs no Today code: `MissionPath` and `missionCopy` render any step by its label, so
    `Fix-it drill: {name}` shows as is.

- [ ] **Step 1: Verify** vitest, tsc and build. This task adds no new pure logic; Task 8's helpers carry it.
- [ ] **Step 2: Check** the previews with the mock:
  - PC Weak spots: the header matches `pc.html`, and the Mistakes cards sit under the subjects. The Sign slip card
    shows a coral spark with the tallest bar on the right, Math and Physics tags, and the drill button.
  - Phone at 375×812: the same cards, stacked.
  - The drill button starts a 3-question session.
  - Reset the viewport afterwards.
- [ ] **Step 3: Commit** `study: mistakes by pattern under Weak spots, fix-it drills on every device`.

---

## Closing checks

- [ ] Run the full Python command from Global Constraints. Expected: all pass except the KNOWN-K deselected ones.
- [ ] From `app/`, run `npx vitest run`, `npx tsc --noEmit` and `npm run build`. Expected: all pass.
- [ ] Run `python -c "import sympy"` in the server's Python. Expected: no error. Installing sympy on hazserver is part
  of the deploy, which is a separate request.
- [ ] Optional real-model smoke test, run by hand only if the user agrees (it spends Gemini quota): answer one real
  quadratic wrong on the iPad and read the stored mistake row. Expected:
  - the read lines match his ink;
  - the flagged line is the first wrong one;
  - the ring lines up.
  If the boxes are off, note it for the device evening. Do not tune prompts blind.
- [ ] Deploying to hazserver and rebuilding the PC app and APK are separate requests. This plan ends at a green branch.
