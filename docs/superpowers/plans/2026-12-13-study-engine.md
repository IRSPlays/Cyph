# Study Engine (Phase 1, plan A of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the study brain's three disagreeing formulas with one model (FSRS for cards, mastery from marked work), give every topic a place on a fixed syllabus list, stop auto-approving cards, make the debrief honest, and turn START into a time-resizable mission with a goal, streak and nudge times.

**Architecture:** Server only (`cyph/core`). Two new pure modules, `fsrs.py` (scheduler, replay, fit) and `mastery.py` (topic mastery), plus `syllabus.json` + `syllabus.py` (the topic list). `StudyStore` (`study.py`) gets schema migrations and loses `schedule()`, the test squash in `review()` and `weak_topics()`'s formula. `Engine` (`session.py`) loses `_spread_backlog()` and its own `strength()` formula, and gains budget, flags, goal, streak, mission sizing and nudges. All routes stay in `study_api.py`.

**Build order across the four Phase 1 plans:** A engine (this one) → B inbox → C streaming voice → D v3 UI. B and C only need A's schema; D needs all three.

**Tech Stack:** Python 3.13, FastAPI, SQLite (stdlib `sqlite3`), unittest/pytest. No numpy on the 24/7 server: FSRS and its fitting are pure Python.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` (sections 3.1, 3.2, 3.3, 3.9, 3.10; phase 1 items 3, 4, 5, 6, 8)

## Global Constraints

- Commit messages carry **no co-author line** (Haziq: "commit and push everything without CO AUTHOR TAG"). Commit only the files a task names.
- Never stage these unrelated working-tree changes: `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/app.py` (except the lines a task here names), `cyph/core/arm.py`, `cyph/voice_host.py`, `tests/test_voice_host.py`. Use `git add <file>` per file, never `git add -A`.
- No secrets in code, logs or tests. Tests use the fakes (`FakeAI` in `tests/test_core_study.py`), never a real model or key.
- Time zone is `cyph.clock.TZ` (Asia/Singapore). Dates are ISO strings; use the `today()`/`now_iso()` helpers in `study.py`.
- "The AI may only pick from this list. It never invents topics." Unknown topic names go to the subject's **Unfiled** topic.
- "Self-report never moves mastery." Debrief, lesson checks, plan self-checks and paragraph self-ticks never count.
- "Never edit `due` behind FSRS's back." Only `StudyStore.review()` and the one-time replay write `due`.
- Grades: 4 ratings, 1 Again, 2 Hard, 3 Good, 4 Easy. Old 0/1/2 grades map to rating = grade + 1.
- Daily budget: **15 new cards a day**, of which at most **5** may be lower secondary. Desired retention: **0.90** for upper secondary, **0.85** for lower secondary.
- Keep existing JSON field names that clients read (`score`, `label` with "new"/"weak"/"okay"/"solid", `weakness`, `due`, `steps`, `headline`, `minutes`). Add fields; do not rename them.
- Real data: Tasks 2 and 3 migrate Haziq's live `study.db` the first time the server starts (FSRS replay, syllabus codes, Unfiled). Before deploying, copy `study.db` aside to `study.db.pre-v3` on the server. Haziq runs that himself. The migrations must only add things: no column or row is deleted, and the old `ease` and `interval` columns stay.
- Baseline before starting: `python -m pytest tests -q` passes apart from `tests/test_core_study.py::TestStudyNudge::test_cards_due_join_the_evening_nudge_once`, which fails on Windows with a tempfile `PermissionError` (a cleanup issue, not logic). Leave it as it is, but do not add new failures.

## Review Focus

1. **Two reviews of one card on the same day** (elapsed 0 days). Expect FSRS's short-term formula and an interval of at least 1 day. Never a crash, zero or a negative value. Test: `test_same_day_review_uses_short_term_formula` (Task 1).
2. **A model writes a near-miss topic name** ("Moles", "mole concept", "Chemical calculations (mole)"). Expect it to land on the matching syllabus topic by key match, otherwise on Unfiled with the name kept as a hint, and the topic count never grows. Test: `test_import_never_creates_topics` (Task 3).
3. **Huge backlog after a break** (500 cards due). Expect the mission to stay inside its minutes while `budget.due` still shows 500, and no card's `due` to change. Test: `test_backlog_is_visible_and_untouched` (Task 5).
4. **Mission sized below one step** ("only 3 minutes"). Expect cards only, at least 3 of them, with no questions step. Test: `test_tiny_minutes_gives_cards_only` (Task 8).
5. **Replay run twice** (the server restarts after migrating). Expect the second start to change nothing, with FSRS state identical to before. Test: `test_replay_runs_once` (Task 2).

---

### Task 1: FSRS scheduler module

**Files:**
- Create: `cyph/core/fsrs.py`
- Test: `tests/test_core_fsrs.py`

**Interfaces:**
- Produces:
  - `W5: list[float]` (19 default parameters)
  - `DECAY = -0.5`, `FACTOR = 19/81`
  - `retrievability(elapsed_days: float, s: float) -> float`
  - `init(rating: int, w=W5) -> tuple[float, float]` returns `(stability, difficulty)`
  - `step(s: float | None, d: float | None, elapsed_days: float, rating: int, w=W5) -> tuple[float, float]` (a `None` state means a new card, so it uses `init`)
  - `interval(s: float, retention: float = 0.9) -> int` (days, clamped to 1..36500)
  - `replay(history: list[tuple[str, int]], w=W5) -> dict | None`: takes `(iso_datetime, rating)` pairs, oldest first. Returns `{"stability", "difficulty", "last_review": iso_date, "reps", "lapses"}`, or None if the history is empty.
  - `fit(cards: list[list[tuple[str, int]]], w=W5) -> list[float]`: per-card histories in. Returns `w` unchanged when there are fewer than 1000 reviews in total.

- [ ] **Step 1: Write the failing tests**

```python
from cyph.core import fsrs

class TestFsrs(unittest.TestCase):
    def test_recall_is_90_percent_after_one_stability(self):
        self.assertAlmostEqual(fsrs.retrievability(5.0, 5.0), 0.9, places=6)
    def test_init_good_and_again(self):
        s, d = fsrs.init(3); self.assertAlmostEqual(s, 3.173, 3); self.assertAlmostEqual(d, 5.2824, 3)
        s, d = fsrs.init(1); self.assertAlmostEqual(s, 0.40255, 4); self.assertAlmostEqual(d, 7.1949, 3)
    def test_interval_equals_stability_at_90(self):
        self.assertEqual(fsrs.interval(3.173), 3); self.assertEqual(fsrs.interval(0.01), 1); self.assertEqual(fsrs.interval(1e9), 36500)
    def test_lower_retention_gives_longer_interval(self):
        self.assertGreater(fsrs.interval(10, 0.85), fsrs.interval(10, 0.9))
    def test_grades_order_after_a_review(self):
        s, d = fsrs.init(3)
        nxt = [fsrs.step(s, d, 3, r)[0] for r in (1, 2, 3, 4)]
        self.assertLess(nxt[0], s); self.assertTrue(nxt[1] < nxt[2] < nxt[3])
    def test_same_day_review_uses_short_term_formula(self):
        s, d = fsrs.init(3)
        s2, _ = fsrs.step(s, d, 0, 3)
        self.assertGreater(s2, 0); self.assertGreaterEqual(fsrs.interval(s2), 1)
    def test_difficulty_stays_in_1_to_10(self):
        s, d = fsrs.init(1)
        for _ in range(30): s, d = fsrs.step(s, d, 1, 1)
        self.assertLessEqual(d, 10); s, d = fsrs.init(4)
        for _ in range(30): s, d = fsrs.step(s, d, 5, 4)
        self.assertGreaterEqual(d, 1)
    def test_replay_counts_lapses(self):
        got = fsrs.replay([("2026-11-01T20:00:00+08:00", 3), ("2026-11-04T20:00:00+08:00", 1), ("2026-11-05T20:00:00+08:00", 3)])
        self.assertEqual((got["reps"], got["lapses"], got["last_review"]), (3, 1, "2026-11-05"))
        self.assertIsNone(fsrs.replay([]))
    def test_fit_needs_1000_reviews(self):
        self.assertEqual(fsrs.fit([[("2026-11-01T20:00:00+08:00", 3)]]), fsrs.W5)
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_fsrs.py -q`
Expected: FAIL with `ImportError: cannot import name 'fsrs'`

- [ ] **Step 3: Implement `cyph/core/fsrs.py` (FSRS-5)**

Formulas. G is the rating (1-4), R is the retrievability at review time, and clamp D to [1, 10] and S to ≥ 0.01 after every step:
```
W5 = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
      1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621]
R(t,S)        = (1 + FACTOR*t/S) ** DECAY
interval(S,r) = round(S/FACTOR * (r ** (1/DECAY) - 1))
S0(G) = w[G-1];   D0(G) = w4 - exp(w5*(G-1)) + 1
next D: D1 = D + (-w6*(G-3)) * (10-D)/9;   D' = w7*D0(4) + (1-w7)*D1
elapsed < 1 day:  S' = S * exp(w17 * (G-3 + w18))
G == 1:           S' = min(S, w11 * D**(-w12) * ((S+1)**w13 - 1) * exp(w14*(1-R)))
G >= 2:           S' = S * (1 + exp(w8) * (11-D) * S**(-w9) * (exp(w10*(1-R)) - 1) * (w15 if G==2) * (w16 if G==4))
```
- In `replay`, elapsed time is in whole days between the local dates of consecutive reviews, and a lapse is a rating of 1 on any review after the first.
- `fit` minimises the mean binary log-loss of predicted R against (rating > 1) over every review with elapsed ≥ 1. Use coordinate search: for each parameter, try ×(1±0.2), then ±0.1, then ±0.05, keep any improvement, and make 3 passes. Keep every parameter > 0.001, and keep w7 and w9 inside [0, 1].

- [ ] **Step 4: Run the tests**

Run: `python -m pytest tests/test_core_fsrs.py -q`
Expected: 9 passed

- [ ] **Step 5: Commit**

```bash
git add cyph/core/fsrs.py tests/test_core_fsrs.py
git commit -m "study: FSRS-5 scheduler, replay and fit (pure python)"
```

---

### Task 2: Cards run on FSRS (store migration, review, replay, preview)

**Files:**
- Modify: `cyph/core/study.py` (`StudyStore.__init__` migrations, `review`, `due`, `stats`, delete `schedule` and `GRADES`)
- Modify: `cyph/core/study_api.py` (`ReviewIn`, `card_review`, `due`)
- Modify: `tests/test_core_study.py` (remove tests of `schedule()` and of the test-date squash; keep the rest green)
- Test: `tests/test_core_fsrs_store.py`

**Interfaces:**
- Consumes: `fsrs.step`, `fsrs.interval`, `fsrs.replay`, `fsrs.fit`, `fsrs.W5` (Task 1).
- Produces:
  - New columns:
    - `cards.stability REAL`, `cards.difficulty REAL`, `cards.last_review TEXT`
    - `reviews.rating INTEGER` (migration fills it with `grade + 1`)
  - `RATINGS = {1: "again", 2: "hard", 3: "good", 4: "easy"}`
  - `StudyStore.review(cid: str, rating: int, on: date | None = None) -> dict` (the card)
  - `StudyStore.preview(card: dict, on: date | None = None) -> dict[str, int]`: days until next due for each rating, keyed "1".."4"
  - `StudyStore.recall(card: dict, on: date | None = None) -> float | None`: current R, or None for a never-reviewed card
  - `StudyStore.retention(card: dict) -> float`: 0.85 when the card's topic level is "lower", else 0.90. Until Task 3 adds levels, this returns 0.90.
  - `StudyStore.params() -> list[float]` (from kv `fsrs:w`, defaulting to `W5`)
  - `StudyStore.replay_fsrs() -> int` (cards replayed; runs once, guarded by kv `fsrs:v1`)
  - `StudyStore.maybe_fit(on: date) -> bool` (refits at most every 7 days once there are ≥ 1000 reviews; kv `fsrs:fit_at`)
  - `GET /study/due` rows gain `"next": {"1": d, "2": d, "3": d, "4": d}`
  - `POST /study/cards/{cid}/review` accepts `{"rating": 1-4}` or legacy `{"grade": 0-2}`

- [ ] **Step 1: Write the failing tests** (use the `Base` setup pattern from `tests/test_core_study.py`)

```python
def test_review_sets_due_from_fsrs(self):
    c = self.store.add_card(self.sid, "Q", "A", "approved")
    got = self.store.review(c["id"], 3, date(2026, 12, 1))
    self.assertEqual(got["due"], "2026-12-04"); self.assertAlmostEqual(got["stability"], 3.173, 3)
def test_a_test_date_no_longer_squashes_due(self):
    self.store.add_test(self.sid, "WA", "2026-12-03", [])
    c = self.store.add_card(self.sid, "Q", "A", "approved")
    s = self.store.review(c["id"], 4, date(2026, 12, 1))
    self.assertGreater(s["due"], "2026-12-03")
def test_rating_out_of_range_is_422(self):
    c = self.store.add_card(self.sid, "Q", "A", "approved")
    with self.assertRaises(StudyError) as e: self.store.review(c["id"], 5)
    self.assertEqual(e.exception.code, 422)
def test_legacy_reviews_replay_into_fsrs(self):   # rows written the old way, then a fresh store opens the db
    c = self.store.add_card(self.sid, "Q", "A", "approved")
    self.store.run("INSERT INTO reviews(card_id, grade, at, interval) VALUES(?,?,?,?)", (c["id"], 2, "2026-11-01T20:00:00+08:00", 1))
    self.store.run("UPDATE reviews SET rating=NULL"); self.store.run("DELETE FROM kv WHERE k='fsrs:v1'")
    st2 = StudyStore(self.root / "study")
    card = st2.card(c["id"]); self.assertAlmostEqual(card["stability"], 3.173, 3); self.assertEqual(card["last_review"], "2026-11-01")
def test_replay_runs_once(self):
    c = self.store.add_card(self.sid, "Q", "A", "approved"); self.store.review(c["id"], 3, date(2026, 12, 1))
    before = self.store.card(c["id"]); self.assertEqual(self.store.replay_fsrs(), 0)
    self.assertEqual(StudyStore(self.root / "study").card(c["id"]), before)
def test_preview_orders_ratings(self):
    c = self.store.add_card(self.sid, "Q", "A", "approved")
    p = self.store.preview(self.store.card(c["id"]), date(2026, 12, 1))
    self.assertTrue(p["1"] <= p["2"] <= p["3"] <= p["4"])
def test_api_accepts_rating_and_legacy_grade(self):   # TestClient as in test_core_study.py's API tests
    ...post /study/cards/{id}/review {"rating": 4} -> 200; {"grade": 0} -> 200 and the stored rating is 1
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_fsrs_store.py -q`
Expected: FAIL (`KeyError: 'stability'` / review rejects rating 3 as a grade)

- [ ] **Step 3: Implement**

- **Migrations:** add the columns to the existing `for table, col, kind in (...)` loop in `StudyStore.__init__`, then run `UPDATE reviews SET rating=grade+1 WHERE rating IS NULL`, then call `self.replay_fsrs()`.
- **`review`:** rating must be in `RATINGS`, otherwise `StudyError("rating must be 1 to 4")`. Compute elapsed days from `last_review` (0 for a new card) and apply `fsrs.step` with `self.params()`. Set `due = on + interval(S, self.retention(card))`. Keep `reps`, `lapses` and `interval` up to date. Write the review row with both `grade=rating-1` and `rating`. Delete the "never push a card beyond the next test" block.
- **Delete** `schedule()` and `GRADES`, and update the imports in `tests/test_core_study.py` and any other module that imported them (`grep -rn "schedule\|GRADES" cyph tests`).

- [ ] **Step 4: Run the study tests**

Run: `python -m pytest tests/test_core_fsrs_store.py tests/test_core_study.py tests/test_core_session.py -q`
Expected: all pass except the known Windows tempfile failure

- [ ] **Step 5: Commit**

```bash
git add cyph/core/study.py cyph/core/study_api.py tests/test_core_fsrs_store.py tests/test_core_study.py
git commit -m "study: cards scheduled by FSRS with 4 ratings; history replayed once; no due squashing"
```

---

### Task 3: Syllabus list with levels; AI picks only; Unfiled + hints; migration suggestions

**Files:**
- Create: `cyph/core/syllabus.json`, `cyph/core/syllabus.py`
- Modify: `cyph/core/study.py` (topics schema, `seed`, `topic`, the callers that file rows, `SEED_TOPICS` removed)
- Modify: `cyph/core/session.py` (`save_questions`, `add_homework`, `teacher_mark`, `add_syllabus`, `library`)
- Modify: `cyph/core/study_api.py` (new routes)
- Test: `tests/test_core_syllabus.py`

**Interfaces:**
- Produces:
  - `syllabus.json` shape: `{"<subject name lowercased, no spaces>": [{"code": "math.u.quadratics", "name": "...", "level": "lower"|"upper"}]}`
  - `syllabus.load() -> dict[str, list[dict]]`
  - New columns: `topics.code TEXT DEFAULT ''`, `topics.level TEXT DEFAULT 'upper'`
  - New table: `topic_hints(tbl TEXT, ref TEXT, subject_id TEXT, name TEXT, created TEXT, PRIMARY KEY(tbl, ref))`
  - `StudyStore.topic(subject_id, name, create: bool = False) -> str`: finds an existing topic by exact name, then by `_topic_key`. With `create=False`, an unknown name returns the subject's Unfiled topic (code `unfiled`, created on demand). With `create=True` (user actions only), it creates a user topic with code `u.<id>`.
  - `StudyStore.file_topic(tbl: str, ref: str, subject_id: str, name: str | None) -> str | None`: sets the row's `topic_id`. When it lands on Unfiled, it also records `(tbl, ref, name)` in `topic_hints`. Accepted `tbl` values: cards, notes, attempts, questions, homework.
  - `StudyStore.unfiled(subject_id: str | None = None) -> list[dict]`: `{subject_id, name, count}` grouped by hint name
  - `StudyStore.file_unfiled(subject_id: str, name: str, tid: str) -> int`: moves the rows, drops their hints, returns the count
  - `StudyStore.set_level(tid: str, level: str)`: "lower" or "upper", else `StudyError`
  - `StudyStore.topic_matches() -> list[dict]`: `{id, name, subject_id, suggest: {id, name} | None}` for every non-syllabus, non-Unfiled topic. `suggest` is the syllabus topic whose `_topic_key` overlaps most, or None.
  - `StudyStore.retention(card)` now returns 0.85 for "lower" topics (Task 2's stub filled in)
  - Routes:
    - `GET /study/syllabus/unfiled`
    - `POST /study/syllabus/unfiled {subject, name, topic}`
    - `GET /study/syllabus/matches`
    - `POST /study/topics/{tid}/map {to}` (merge into a syllabus topic)
    - `POST /study/topics/{tid}/level {level}`
    - `POST /study/topics {subject, name, level}` (user topic, `create=True`)
  - `Engine.library()` subjects gain `"upper": [...]` and `"lower": [...]` topic lists. Keep `topics` for old clients.

- [ ] **Step 1: Write `syllabus.json`**

- **math:** use the 21 `SEED_TOPICS["math"]` names. Level "lower" for: Numbers and the four operations, Ratio and proportion, Percentage, Rate and speed, Algebraic manipulation and formulae, Linear and simultaneous equations, Angles triangles and polygons, Mensuration, Statistics. The other 12 are "upper".
- **amath:** the 16 `SEED_TOPICS["amath"]` names, all "upper".
- **physics** (SEAB 6091, all upper): Physical quantities, units and measurement; Kinematics; Dynamics; Turning effect of forces; Pressure; Energy, work and power; Kinetic particle model of matter; Thermal processes; Thermal properties of matter; General wave properties; Electromagnetic spectrum; Light; Sound; Static electricity; Current of electricity; D.C. circuits; Practical electricity; Magnetism; Electromagnetism; Electromagnetic induction; Radioactivity.
- **chemistry** (6092, all upper): Experimental chemistry; Methods of purification and analysis; Kinetic particle theory; Atomic structure; Chemical bonding and structure; Chemical calculations (mole concept); Acids, bases and salts; Qualitative analysis; The Periodic Table; Metals and reactivity; Chemical energetics; Rate of reactions; Redox; Electrolysis; Air and the environment; Organic chemistry.
- **english** (upper): Situational writing; Continuous writing; Visual text comprehension; Narrative comprehension; Non-narrative comprehension; Summary; Oral.
- **ss** (upper): Exploring citizenship and governance; Living in a diverse society; Being part of a globalised world; Source-based skills.
- **geog** (upper): Geographical skills and investigations; Tourism; Climate; Tectonics; Food resources; Health and disease.

Codes are `<subject>.<l|u>.<slug>`.

- [ ] **Step 2: Write the failing tests**

```python
def test_fresh_store_has_syllabus_topics_with_levels(self):
    rows = self.store.q("SELECT name, level, code FROM topics WHERE subject_id=?", (self.math,))
    self.assertEqual(len([r for r in rows if r["code"].startswith("math.")]), 21)
    self.assertEqual({r["level"] for r in rows if r["name"] == "Percentage"}, {"lower"})
def test_unknown_name_goes_to_unfiled_with_hint(self):
    c = self.store.add_card(self.chem, "Q", "A", "draft", topic="Moles and stuff")
    self.assertEqual(self.store.one("SELECT code FROM topics WHERE id=?", (c["topic_id"],))["code"], "unfiled")
    self.assertEqual(self.store.unfiled(self.chem), [{"subject_id": self.chem, "name": "Moles and stuff", "count": 1}])
def test_import_never_creates_topics(self):
    n = self.store.one("SELECT COUNT(*) n FROM topics")["n"]
    for name in ("Moles", "mole concept", "Chemical bonding", "Totally new thing"):
        self.store.add_card(self.chem, "Q", "A", "draft", topic=name)
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM topics")["n"], n + 1)   # +1 = the Unfiled topic itself
def test_file_unfiled_moves_rows(self):
    c = self.store.add_card(self.chem, "Q", "A", "draft", topic="Moles and stuff")
    tid = self.store.topic(self.chem, "Chemical calculations (mole concept)")
    self.assertEqual(self.store.file_unfiled(self.chem, "Moles and stuff", tid), 1)
    self.assertEqual(self.store.card(c["id"])["topic_id"], tid); self.assertEqual(self.store.unfiled(self.chem), [])
def test_user_topic_is_allowed_and_level_editable(self): ...   # topic(..., create=True) makes code "u.*"; set_level flips; bad level raises
def test_old_free_text_topics_get_suggestions(self): ...       # insert a raw "Quadratics" topic row -> topic_matches() suggests "Quadratic equations and functions"
def test_lower_topic_card_uses_85_retention(self): ...         # card on "Percentage": retention == 0.85
def test_library_splits_by_level(self): ...                    # Engine.library()["subjects"][math]["lower"] contains "Percentage"
```

- [ ] **Step 3: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_syllabus.py -q`
Expected: FAIL (`no such column: code`)

- [ ] **Step 4: Implement**

- **`seed()`:** inserts the list for every subject whose normalised name is in `syllabus.load()`, once per subject (kv `syllabus:<sid>`). Existing rows with the same name get their `code` and `level` set instead of being duplicated.
- **Remove `SEED_TOPICS`.**
- **Every caller that filed a topic from model or free text** now inserts the row with a NULL `topic_id` and then calls `file_topic`. The callers are the `add_note`, `add_card`, `add_attempt`, `edit_note` and `edit_card` topic paths (`study.py:406, 441, 461, 491, 546, 758`) and `save_questions`, `add_homework` and `teacher_mark` in `session.py`.
- **`rename_topic`** and the new `POST /study/topics` use `create=True`.
- **`add_syllabus`** becomes "add user topics" (`create=True`, level from the body, default "upper").

- [ ] **Step 5: Run the study tests**

Run: `python -m pytest tests/test_core_syllabus.py tests/test_core_study.py tests/test_core_session.py tests/test_core_answers.py tests/test_core_lessons.py -q`
Expected: all pass except the known Windows failure. Update older tests that asserted a free-text topic was created, so they assert the Unfiled + hint behaviour instead.

- [ ] **Step 6: Commit**

```bash
git add cyph/core/syllabus.json cyph/core/syllabus.py cyph/core/study.py cyph/core/session.py cyph/core/study_api.py tests/test_core_syllabus.py tests/test_core_study.py tests/test_core_session.py
git commit -m "study: fixed syllabus list with levels; AI picks only, unknown names go to Unfiled"
```

---

### Task 4: One mastery model

**Files:**
- Create: `cyph/core/mastery.py`
- Modify: `cyph/core/study.py` (`weak_topics` and `topics` use mastery; the old 0.6/0.3/0.1 formula is deleted)
- Modify: `cyph/core/session.py` (`strength` delegates; `KIND_WEIGHT`, `HALF_LIFE` and the formula are deleted)
- Test: `tests/test_core_mastery.py`

**Interfaces:**
- Consumes: `StudyStore.recall(card, on)` (Task 2).
- Produces:
  - `MARKED = {"quick": 0.5, "full": 1.0, "worked": 1.0, "structured": 1.0, "sbq": 1.0, "essay": 1.0, "paper": 1.0, "teacher": 4.0}`
  - `topic_mastery(st: StudyStore, tid: str, on: date | None = None) -> {"score": int | None, "label": "new"|"weak"|"okay"|"solid", "recall": float | None, "marked": float | None}`
  - `Engine.strength(tid)` returns the same dict (kept as the one entry point the engine already calls)
  - `StudyStore.weak_topics(subject_id=None, limit=5, include_ok=False)` keeps its signature, with `weakness = 1 - score/100` (0 for "new")

- [ ] **Step 1: Write the failing tests**

```python
def test_new_topic_has_no_score(self): self.assertEqual(topic_mastery(self.store, self.tid)["label"], "new")
def test_self_report_kinds_never_count(self):
    for kind in ("debrief", "lesson", "plan", "paragraph"):
        self.store.add_attempt(self.sid, self.tname, kind, "p", "a", 0, 1, "")
    self.assertIsNone(topic_mastery(self.store, self.tid)["score"])
def test_teacher_mark_outweighs_four_quick_taps(self):
    self.store.add_attempt(self.sid, self.tname, "teacher", "p", "", 10, 10, "")
    for _ in range(4): self.store.add_attempt(self.sid, self.tname, "quick", "p", "a", 0, 1, "")
    self.assertGreater(topic_mastery(self.store, self.tid)["marked"], 0.66)
def test_recall_comes_from_fsrs(self): ...        # one card reviewed Good today -> recall ~1.0; same card judged 60 days later -> lower
def test_score_mixes_60_marked_40_recall(self): ... # marked 1.0 (full 4/4) and recall 0.5 -> score 80
def test_old_marks_fade_with_30_day_half_life(self): ...  # 0/1 sixty days ago and 1/1 today -> marked == 0.8
def test_labels(self): ...                        # 44 -> weak, 45 -> okay, 72 -> solid
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_mastery.py -q`
Expected: FAIL with `ModuleNotFoundError: cyph.core.mastery`

- [ ] **Step 3: Implement `topic_mastery`**

- **marked:** the mean of `min(1, score/max) × (0.85 if hints else 1)` over the last 12 MARKED attempts. Weight each attempt by `MARKED[kind] × 0.5 ** (age_days/30)`.
- **recall:** the mean `StudyStore.recall` over the topic's approved cards that have been reviewed at least once.
- **score:** `round(100 × (0.6·marked + 0.4·recall))`. When only one of the two exists, use that one alone. Labels: below 45 is weak, below 72 is okay, otherwise solid.
- **No decay multiplier.** The old 0.75 "untouched" factor goes, because FSRS recall already decays.

- [ ] **Step 4: Run the tests**

Run: `python -m pytest tests/test_core_mastery.py tests/test_core_study.py tests/test_core_session.py -q`
Expected: all pass except the known Windows failure. Fix older tests that relied on the removed weights by asserting the new labels.

- [ ] **Step 5: Commit**

```bash
git add cyph/core/mastery.py cyph/core/study.py cyph/core/session.py tests/test_core_mastery.py tests/test_core_session.py tests/test_core_study.py
git commit -m "study: one mastery model (FSRS recall + marked work); old weakness formulas removed"
```

---

### Task 5: The planner picks cards (budget, test pull-in, no backlog hiding)

**Files:**
- Modify: `cyph/core/session.py` (`_due_cards`, delete `_spread_backlog` and its call in `start`, add `budget`)
- Modify: `cyph/core/study.py` (`stats()` adds `new_today`)
- Test: `tests/test_core_planner_cards.py`

**Interfaces:**
- Consumes: `StudyStore.recall`, `StudyStore.retention`, topic `level` (Tasks 2-3).
- Produces:
  - `NEW_LIMIT = 15`, `LOWER_NEW_LIMIT = 5`
  - `Engine.budget(on: date | None = None) -> {"new_today": int, "new_limit": 15, "new_left": int, "due": int, "overdue": int, "review_minutes": int}`. `overdue` counts cards with `due < on`. `review_minutes = ceil(due × CARD_SECS / 60)`.
  - `Engine._due_cards(subject_id=None, limit=200, on=None) -> list[dict]` sorts in this order:
    - upper-secondary cards before lower,
    - then cards pulled in for a test,
    - then lowest recall first.
    - Pulled-in cards: in a subject with a test within 7 days, any approved card whose predicted R on the test date is below its retention target joins even if not yet due.
  - `Engine._new_cards(n: int, on=None) -> list[dict]`: never-reviewed approved cards, oldest first, capped by `new_left` and by `LOWER_NEW_LIMIT` for lower-level topics

- [ ] **Step 1: Write the failing tests**

```python
def test_backlog_is_visible_and_untouched(self):
    ids = [self.approved_reviewed_card(due="2026-11-01") for _ in range(500)]
    before = {r["id"]: r["due"] for r in self.store.q("SELECT id, due FROM cards")}
    self.eng.start("desk")
    self.assertEqual(self.eng.budget(date(2026, 12, 13))["due"], 500)
    self.assertEqual({r["id"]: r["due"] for r in self.store.q("SELECT id, due FROM cards")}, before)
def test_upper_before_lower(self): ...           # one due card each on Percentage (lower) and Kinematics (upper) -> upper first
def test_test_pulls_cards_in_without_editing_due(self): ...   # card due in 20 days, test in 5 -> in _due_cards, its due unchanged
def test_new_cards_respect_daily_limits(self): ...  # 30 new upper + 10 new lower -> _new_cards(40) gives 15 total, at most 5 lower; after 15 reviews today new_left == 0
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_planner_cards.py -q`
Expected: FAIL (`AttributeError: 'Engine' object has no attribute 'budget'`)

- [ ] **Step 3: Implement**

- `new_today` is the number of cards whose first-ever review is today.
- `plan()` puts `_new_cards` after due cards in the card step, up to the step's card count. Task 8 sizes that count.
- Delete `_spread_backlog`, its kv key and its call.

- [ ] **Step 4: Run the tests**

Run: `python -m pytest tests/test_core_planner_cards.py tests/test_core_session.py -q`
Expected: all pass. Delete the old tests that asserted the backlog was spread.

- [ ] **Step 5: Commit**

```bash
git add cyph/core/session.py cyph/core/study.py tests/test_core_planner_cards.py tests/test_core_session.py
git commit -m "study: planner picks cards by recall, upper sec first, pulls in for tests; backlog visible, due never rewritten"
```

---

### Task 6: Drafts everywhere, no card cap, triage routes

**Files:**
- Modify: `cyph/core/study.py` (`_process` card state and cap, `draft_cards`, the `cyph` lesson cards at line ~1298)
- Modify: `cyph/core/study_api.py` (`GET /study/drafts`, `POST /study/cards/{cid}/triage`; `DraftIn.n` optional)
- Test: `tests/test_core_drafts.py`

**Interfaces:**
- Produces:
  - `AI_CARD_CEILING = 40`. This is a per-model-call safety limit, not a deck cap. Prompts say "as many cards as the material needs".
  - `StudyStore.drafts(subject_id=None) -> list[dict]`: oldest first, each with `source_title` (from `sources`, or "Debrief" or "Cyph")
  - `StudyStore.triage(cid: str, action: "keep"|"bin", patch: dict | None = None) -> dict | None`: keep applies an optional front/back/topic patch and sets state "approved". Bin deletes the card. Anything other than a draft gives `StudyError(409)`.
  - `StudyService.draft_cards(subject_ref, note_id=None, topic=None, n: int | None = None)`
  - Routes: `GET /study/drafts?subject=` → `{"cards": [...], "count": n}`; `POST /study/cards/{cid}/triage {action, front?, back?, topic?}`

- [ ] **Step 1: Write the failing tests**

```python
def test_import_makes_drafts_not_approved(self): ...   # FakeAI import with 20 cards -> 20 drafts, 0 approved (the old cap of 12 is gone)
def test_lesson_cards_are_drafts(self): ...            # StudyService.cyph_cards(...) saves drafts
def test_triage_keep_with_edit_and_bin(self):
    c = self.store.add_card(self.sid, "Q", "A", "draft")
    self.assertEqual(self.store.triage(c["id"], "keep", {"back": "B"})["state"], "approved")
    d = self.store.add_card(self.sid, "Q2", "A2", "draft"); self.assertIsNone(self.store.triage(d["id"], "bin"))
    with self.assertRaises(StudyError): self.store.card(d["id"])
def test_triage_non_draft_is_409(self): ...
def test_drafts_route_counts(self): ...                # TestClient GET /study/drafts -> count matches
```

Extend `FakeAI` in `tests/test_core_study.py` so a prompt containing `"CARDS20"` returns 20 cards in the import JSON.

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_drafts.py -q`
Expected: FAIL (`AttributeError: 'StudyStore' object has no attribute 'triage'`)

- [ ] **Step 3: Implement**

Use the signatures above. Replace the "kept straight away: nothing waits for a yes" comment with one saying drafts wait for his swipe.

- [ ] **Step 4: Run the tests**

Run: `python -m pytest tests/test_core_drafts.py tests/test_core_study.py -q`
Expected: all pass except the known Windows failure

- [ ] **Step 5: Commit**

```bash
git add cyph/core/study.py cyph/core/study_api.py tests/test_core_drafts.py tests/test_core_study.py
git commit -m "study: every AI-made card is a draft; triage keep/edit/bin; no card cap"
```

---

### Task 7: Debrief receipt and "test me" flags

**Files:**
- Modify: `cyph/core/session.py` (`debrief`, `_pick_topic`, `start`)
- Modify: `cyph/core/study.py` (`SCHEMA`: `flags` table)
- Test: `tests/test_core_debrief.py`

**Interfaces:**
- Produces:
  - Table `flags(id TEXT PRIMARY KEY, topic_id TEXT, reason TEXT, created TEXT, used TEXT DEFAULT '')`
  - `Engine.flag_topic(tid: str, reason: str) -> None` (no duplicate unused flag per topic)
  - `Engine.flags() -> list[{"id", "topic_id", "name", "reason", "created"}]`: unused flags only, oldest first; `name` is the topic name
  - `debrief()` return on finish adds `"receipt": {"drafts": int, "flagged": [topic names], "marks_changed": 0}`. It writes **no attempts**. Cards are added as drafts with `source_id='debrief'` so `drafts()` labels them "Debrief". Topics judged shaky or missed become flags, through `file_topic` resolution so that unknown names flag nothing.
  - `_pick_topic` returns the oldest unused flagged topic first, provided it has material. `start()` sets that flag's `used` to the session id.

- [ ] **Step 1: Write the failing tests**

```python
def test_finished_debrief_makes_drafts_flags_and_no_marks(self):
    out = self.eng.debrief("We did moles and ionic bonding", finish=True)   # FakeAI: 2 topics shaky, 3 cards
    self.assertEqual(out["receipt"], {"drafts": 3, "flagged": ["Chemical calculations (mole concept)", "Chemical bonding and structure"], "marks_changed": 0})
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM attempts")["n"], 0)
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM cards WHERE state='approved'")["n"], 0)
def test_flag_goes_into_next_mission_then_is_used(self): ...
def test_unknown_debrief_topic_flags_nothing(self): ...
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_debrief.py -q`
Expected: FAIL (`KeyError: 'receipt'`)

- [ ] **Step 3: Implement**

Use the interfaces above. Keep the `result` JSON stored in `debriefs`, adding `receipt` to it.

- [ ] **Step 4: Run the tests**

Run: `python -m pytest tests/test_core_debrief.py tests/test_core_session.py -q`
Expected: all pass. Rewrite older debrief tests that expected approved cards.

- [ ] **Step 5: Commit**

```bash
git add cyph/core/session.py cyph/core/study.py tests/test_core_debrief.py tests/test_core_session.py
git commit -m "study: debrief ends with a receipt; drafts and test-me flags only, never marks"
```

---

### Task 8: Tonight's mission: minutes, goal, streak with a freeze, nudge times

**Files:**
- Modify: `cyph/core/session.py` (`plan`, `now`, `start` take `minutes`; new `goal`, `nudges`; `streak_of` helper)
- Modify: `cyph/core/study_api.py` (`GET /study/now?minutes=`, `StartIn.minutes`, `GET /study/nudges`, `POST /study/goal {target}`)
- Test: `tests/test_core_mission.py`

**Interfaces:**
- Consumes: `budget`, `_due_cards`, `_new_cards` (Task 5); `flags` (Task 7).
- Produces:
  - `DEFAULT_MINUTES = {"desk": 30, "phone": 10}`
  - `GOAL_TARGET = 30` (kv `goal` overrides). Units: 1 per card review, 3 per MARKED attempt.
  - `streak_of(met_days: set[str], on: date, freezes_per_week: int = 1) -> {"days": int, "frozen": [iso], "today_met": bool}`
  - `Engine.goal(on=None) -> {"done": int, "target": int, "met": bool}`
  - `Engine.plan(device="desk", kind="", topic_id=None, skip_topics=(), minutes: int | None = None)`. Every step gains `"kind"` ("cards"|"questions"|"homework"|"paragraph"|"retry"), `"count"` and `"device"` ("any"|"desk").
  - `Engine.now(device="desk", minutes=None)` adds `"goal"`, `"streak"`, `"budget"`, `"flags"` and `"minutes_default"`
  - `Engine.start(device="desk", kind="", topic_id=None, minutes=None)`
  - `Engine.nudges(on: date | None = None, days: int = 2) -> list[{"key": str, "at": iso_datetime, "kind": "nudge", "title": str, "text": str}]`

- [ ] **Step 1: Write the failing tests**

```python
def test_streak_freeze_once_per_week(self):
    met = {"2026-12-07", "2026-12-08", "2026-12-10", "2026-12-11", "2026-12-12"}   # 12-09 missed (Wed)
    self.assertEqual(streak_of(met, date(2026, 12, 13)), {"days": 5, "frozen": ["2026-12-09"], "today_met": False})
    met.discard("2026-12-11")                       # 12-11 frozen, then 12-09 is a 2nd miss in the same ISO week -> breaks
    self.assertEqual(streak_of(met, date(2026, 12, 13)), {"days": 2, "frozen": ["2026-12-11"], "today_met": False})
def test_goal_counts_work_not_minutes(self): ...  # 6 reviews + 2 full attempts -> done 12
def test_tiny_minutes_gives_cards_only(self):
    p = self.eng.plan("desk", minutes=3)
    self.assertEqual([s["kind"] for s in p["steps"]], ["cards"]); self.assertGreaterEqual(p["steps"][0]["count"], 3)
def test_minutes_resize_the_path(self): ...       # 40 due cards: minutes=10 -> sum(min) <= 10; minutes=40 -> has a questions step and more cards
def test_nudges_avoid_plan_blocks(self): ...      # usual start 20:00, plan event 19:30-21:20 "NCDCC" -> first nudge at 21:25; late nudge 21:30 -> dropped (within 15 min of the first)
def test_no_nudge_when_goal_met_today(self): ...
def test_now_carries_goal_streak_budget(self): ... # GET /study/now?minutes=10 via TestClient -> keys present, minutes <= 10
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_mission.py -q`
Expected: FAIL (`ImportError: cannot import name 'streak_of'`)

- [ ] **Step 3: Implement**

Streak rule: walk back from today. Today counts only if met, and an unmet today does not break the streak. A missed day is frozen only when the day before it was met and no freeze has been used yet in its ISO week (Mon-Sun). Otherwise the walk stops. `days` counts met days only.

Sizing is the algorithm the tests don't pin, so here it is (M = minutes, defaulting to `DEFAULT_MINUTES[device]`):
1. **Homework** due by tomorrow, when no `kind` is given: one homework step of 15 min, as today.
2. **M < 8:** a cards step only, `count = max(3, M*60 // CARD_SECS)`.
3. **Otherwise:**
   - a questions step on `_pick_topic` (flags first): 7 min on desk, 4 on phone, with `DEVICES[device]["questions"]` questions;
   - then a cards step of `count = min(len(due + new), (M - qmin)*60 // CARD_SECS)`;
   - then, on desk only, if at least 10 min are left, the paragraph step, or else the retry step (existing logic).
4. **Fit the minutes.** Drop trailing steps until `sum(min) <= M`, but never drop the first step.

Keep the `prep`, `comeback`, `mini` and `topic` kinds as they are, except that the card counts come from M.

Nudges:
- **Usual time:** the median `started` time (HH:MM) of the last 14 days' sessions, rounded to 15 minutes. Default "20:00".
- **Late nudge:** 21:30.
- **Plan blocks:** if a planned timed event (from `svc.planner.range(day, 1)`) covers a nudge time, move the nudge to that event's end + 5 min. Drop it if that is after 22:00, or within 15 min of the other nudge.
- **Today:** nothing for today if `goal().met` or the plan kind is "empty"/"idle".
- **Text:** title "Mission ready", text `f"{minutes} min: {first step label}"`. Late: title "Still time", text `f"{minutes} min, then you're free"`.
- **Keys:** `study:<date>:usual` and `study:<date>:late`.

- [ ] **Step 4: Run all server tests**

Run: `python -m pytest tests -q`
Expected: all pass except the known Windows tempfile failure

- [ ] **Step 5: Commit**

```bash
git add cyph/core/session.py cyph/core/study_api.py tests/test_core_mission.py
git commit -m "study: tonight's mission sized to his minutes, goal by work done, streak with a weekly freeze, nudge times"
```
