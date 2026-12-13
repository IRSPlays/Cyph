# Study v3 Phase 2, plan 1: My notes check + Blurting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cyph reads each handwritten notebook page, marks it on his own page (green tick, amber "?", red dashed gap box with
the slide number), counts coverage against the topic's points, and turns gaps into draft cards and "test me" flags; the
same marking runs on a blurt page written from memory. The iPad notebook becomes full screen in the light paper style.

**Architecture:** A new server module `cyph/core/notes_check.py` (class `NotesCheck`, owned by `StudyService`) renders a
page's strokes to PNG, asks the study model for a line-by-line reading with boxes, and computes marks and coverage in
code against a cached per-topic point list built from his slides. Checks are stored in a new `page_checks` table and run
on the existing two-worker pool: automatically for changed pages when he is not in class, or at once when he asks. The
clients get one shared overlay (`CheckMarks`) used by a new full-screen iPad notebook, the PC My notes page view, and a
gap list on the phone.

**Tech Stack:** Python 3 / FastAPI / SQLite / Pillow / Gemini vision (existing `GeminiStudyAI.generate` with image
parts); React + TypeScript + Vite, vitest; unittest + FastAPI TestClient.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` (3.16 My notes, 3.8 Blurting, 3.17 Cyph on every
page, 6.2 iPad notebook, 7 "Reading handwriting" and "Quiet in class").

**Mockups (the latest approved ones only):**
- iPad: `docs/mockups/study3/devices.html` screens 2 and 3; shots `shots/d-ipad-class.png` (in class) and
  `shots/d-ipad-check.png` (checked after school).
- PC: `docs/mockups/study3/pc.html` My notes; shot `shots/v3-notes.png`.
- Phone: `docs/mockups/study3/devices.html` phone 3 "Your gaps" and phone 1 "Then, tonight"; shot `shots/d-phones.png`.
- Do **not** build from `shots/v3-ipad-check.png`, `v3-ipad-class.png`, `v3-phones.png`, `devices-v1.html` or `index.html`:
  they are older (cream iPad page, corner bubble, top tool pill, "Hide Cyph's marks"), superseded by the files above.

## Global Constraints

- Handwriting is never replaced or drawn over: marks sit beside the ink (left margin) or in empty space, never on top (3.16).
- A green tick per covered point; an amber "?" with "did you mean *X*?" where a word could not be read; a red dashed box
  per missing point with its slide number, asking him to write it in himself (3.16).
- Show the reading before marking: a line read with confidence below `UNSURE = 0.6` gets the "?" and never counts as
  covered or wrong until he confirms it (3.16, 7).
- Coverage line wording, exactly: `Covered {n} of {m} syllabus points` (3.16).
- Quiet chip wording, exactly: `Quiet in class. I'll check after school.` Automatic checks never run during a class block;
  a check he asks for runs at once (3.16).
- The AI may only pick a topic from the syllabus list for that subject; it never creates a topic (3.1). Unknown → the
  check stops at state `needs_topic` and asks him.
- Gaps become **draft** cards (never approved) and one unused "test me" flag per topic (3.3, 3.10). Self-written notes
  never change mastery.
- Every Cyph message ends with 2 or 3 reply buttons (3.17).
- Light paper style on the iPad notebook (`d-ipad-*`): screen background `#fbfbf9`, white ruled sheet with rule colour
  `#e6e2d4` every 42 px, red margin line `#eab3aa`, page thumbnails in a column right of the sheet, a vertical white pen
  palette pill on the right edge (pen nibs, then colours navy/red/orange/blue), a green handle on the far right edge to
  pull Cyph in (`devices.html` lines 146-180). The PC shows the same page on cream paper inside the dark PC frame (`v3-notes`).
- Mark colours everywhere: tick `#2e9e4a`, "?" `#c07a1c` with an amber highlight `rgba(217,152,74,.3)` behind the
  unsure word, gap box border `2px dashed #e2553f`, gap text `#a8402c` on `rgba(255,240,235,.9)`.
- Phase 3 features shown in these mockups are **not** built here: "Make the board now" (iPad), "Open board on iPad" and
  "I already put them on your board too" (phone). Their places are filled as Tasks 6, 8 and 10 say.
- Page coordinates are the shared `PAGE_W = 1000`, `PAGE_H = 1414` (`app/src/lib/ink.ts`); the server renders at that size.
- Secrets: no keys in logs, source or tests; tests use fake AIs only (7).
- Git: commit as `git -c user.name=IRSPlays -c user.email=haziq@asirive.com commit`, no co-author line. Stage files by
  name. Never stage `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`,
  `tests/test_voice_host.py`, or unrelated hunks of `cyph/core/app.py`.
- Python test command (the repo's `pytest tests` does not collect): `python -m pytest tests/test_core_*.py -q -p no:cacheprovider -k "not (KNOWN-K)"`
  where KNOWN-K is the list in `.superpowers/sdd/2026-12-13-study-engine/progress.md` line 69 minus `test_the_whole_loop_over_http`.
- Front-end checks: `npx vitest run`, `npx tsc --noEmit`, `npm run build`, all from `app/`.

## Review Focus

1. A page with no ink, or ink but nothing readable: no model call for an empty page (state `empty`), and an unreadable one
   ends `done` with zero lines and no cards, never a crash or a "0 of 0" coverage line. (Task 3)
2. The model answers with a topic code outside the subject's syllabus, broken JSON, or the call fails: the check ends
   `needs_topic` or `failed` with a Retry, no drafts or flags are written, the page's ink is untouched. (Task 3)
3. He fills in a gap and the page is checked again: coverage goes up, the filled gap disappears, and no draft card or
   flag is made twice. (Task 3)
4. He keeps writing while a check runs: the result is kept but marked stale (`changed: true`), and the page is queued
   again later, never overwritten by the late result as if it were current. (Task 4)
5. A notebook with no subject: the check stops at `needs_subject` and the UI asks him to pick one; nothing guesses. (Task 3)

---

### Task 1: Page storage for checks and a server-side page render

**Files:**
- Modify: `cyph/core/study.py` (SCHEMA, `StudyStore.__init__` migration, `add_page`, `page`, new `render_page`, `notebook_pdf` uses it)
- Test: `tests/test_core_notes_check.py` (new)

**Interfaces:**
- Produces:
  - Table `page_checks(page_id TEXT PRIMARY KEY, state TEXT, topic_id TEXT, hash TEXT, result TEXT, error TEXT, created TEXT, updated TEXT)`;
    states: `queued`, `reading`, `done`, `failed`, `empty`, `needs_subject`, `needs_topic`.
  - Table `topic_points(topic_id TEXT PRIMARY KEY, key TEXT, points TEXT, created TEXT)`.
  - Columns `pages.kind TEXT DEFAULT 'notes'` (`notes` or `blurt`) and `pages.topic_id TEXT DEFAULT ''`, added by migration.
  - `StudyStore.add_page(nid, background="lined", kind="notes", topic_id="") -> str`
  - `StudyStore.page(pid)` now also returns `kind`, `topic_id`, `hash` (sha1 hex of the stored strokes JSON).
  - `render_page(page: dict) -> PIL.Image.Image` (module function in `study.py`), 1000×1414, the drawing code moved out of `notebook_pdf`.

- [ ] **Step 1: Write the failing tests** in `tests/test_core_notes_check.py` (class `TestPageStore(Base)`, importing `Base` from `tests.test_core_study`):

```python
def test_old_databases_get_the_new_page_columns(self):
    cols = [r[1] for r in self.store.db.execute("PRAGMA table_info(pages)")]
    self.assertIn("kind", cols); self.assertIn("topic_id", cols)

def test_a_blurt_page_keeps_its_kind_and_topic(self):
    nb = self.store.add_notebook(self.chem, "Blurts")
    tid = self.store.topic(self.chem, "Mole concept", create=True)
    pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid)
    p = self.store.page(pid)
    self.assertEqual((p["kind"], p["topic_id"]), ("blurt", tid))

def test_page_hash_changes_with_the_ink(self):
    nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
    a = self.store.page(pid)["hash"]
    self.store.save_page(pid, [{"c": "#e8e4d8", "w": 2, "pts": [[10, 10], [50, 50]]}])
    self.assertNotEqual(a, self.store.page(pid)["hash"])

def test_render_page_is_page_sized_and_draws_ink(self):
    from cyph.core.study import render_page
    nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
    self.store.save_page(pid, [{"c": "#e8e4d8", "w": 4, "pts": [[100, 100], [400, 100]]}])
    im = render_page(self.store.page(pid))
    self.assertEqual(im.size, (1000, 1414))
    self.assertNotEqual(im.getpixel((250, 100)), (255, 255, 255))
```

- [ ] **Step 2: Run** `python -m pytest tests/test_core_notes_check.py -q -p no:cacheprovider` — Expected: FAIL (`no such column: kind` / `cannot import name 'render_page'`).
- [ ] **Step 3: Implement** the two tables in `SCHEMA`, the column migration in `StudyStore.__init__` (same `PRAGMA table_info` pattern as `tests.blocks`), the `add_page` arguments (`kind` must be `notes` or `blurt`, else `StudyError`), `hash` in `page()`, and `render_page`; `notebook_pdf` calls `render_page` per page (no behaviour change).
- [ ] **Step 4: Run** the same command plus `tests/test_core_study.py` — Expected: PASS, and the existing notebook PDF tests still pass.
- [ ] **Step 5: Commit** `study: page kind, topic and hash, page checks tables, shared page render`.

---

### Task 2: The topic's points, from his slides, cached

**Files:**
- Create: `cyph/core/notes_check.py`
- Modify: `cyph/core/study.py` (`StudyService.__init__` adds `self.checks = NotesCheck(self)`)
- Test: `tests/test_core_notes_check.py`

**Interfaces:**
- Consumes: `topic_points` table (Task 1); `StudyStore.notes(subject_id)` rows with `topic_id`, `source_id`, `body`.
- Produces:
  - `class NotesCheck` with `__init__(self, svc: StudyService)`.
  - `NotesCheck.points(topic_id: str) -> list[dict]`, each `{"i": int, "point": str, "slide": int | None, "front": str, "back": str}`, 3 to 12 items.
  - Constants `UNSURE = 0.6`, `MIN_POINTS = 3`, `MAX_POINTS = 12`, prompt markers `POINTS_ASK = "List the points"` and `READ_ASK = "Read this handwritten page"`.

The cache key is the sorted ids of that topic's notes joined with `,` (empty string when none), so new slides for the
topic rebuild the list and nothing else does. The prompt gives the topic name, the subject, and each note body (slide
text keeps its `Slide N:` lines); with no notes it asks from the syllabus topic alone and every `slide` is `None`. The
model returns JSON `[{"point", "slide", "front", "back"}]`; code drops empty points, clips to `MAX_POINTS`, numbers
them `i = 1..n`, and raises `StudyError(..., 502)` if fewer than `MIN_POINTS` remain.

- [ ] **Step 1: Write the failing tests** (class `TestPoints(Base)`; a `CheckAI(FakeAI)` in the test file answers prompts containing `POINTS_ASK` with 8 points, slides 10-17, and counts those calls):

```python
def test_points_come_from_the_topic_slides_with_slide_numbers(self):
    tid = self.store.topic(self.chem, "Ionic bonding", create=True)
    self.store.add_note(self.chem, "Bonding slides", "Slide 14: conducts when molten\nSlide 15: brittle", topic=tid)
    pts = self.svc.checks.points(tid)
    self.assertEqual(len(pts), 8)
    self.assertEqual(pts[0]["i"], 1)
    self.assertIn("Slide 14: conducts when molten", self.ai.points_prompts[-1])

def test_points_are_cached_until_new_slides_arrive(self):
    tid = self.store.topic(self.chem, "Ionic bonding", create=True)
    self.svc.checks.points(tid); self.svc.checks.points(tid)
    self.assertEqual(len(self.ai.points_prompts), 1)
    self.store.add_note(self.chem, "More slides", "Slide 16: giant lattice", topic=tid)
    self.svc.checks.points(tid)
    self.assertEqual(len(self.ai.points_prompts), 2)

def test_too_few_points_is_an_error_not_an_empty_list(self):
    tid = self.store.topic(self.chem, "Ionic bonding", create=True)
    self.ai.points_reply = "[]"
    with self.assertRaises(StudyError):
        self.svc.checks.points(tid)
```

(Check `add_note`'s real signature for the topic argument before writing these; use the store's own way of linking a note to a topic.)
- [ ] **Step 2: Run** the test file — Expected: FAIL (`'StudyService' object has no attribute 'checks'`).
- [ ] **Step 3: Implement** `NotesCheck.__init__`, `points`, the constants, and the `StudyService` hook.
- [ ] **Step 4: Run** the test file — Expected: PASS.
- [ ] **Step 5: Commit** `study: per-topic points from his slides for the notes check`.

---

### Task 3: Reading and marking a page

**Files:**
- Modify: `cyph/core/notes_check.py`
- Test: `tests/test_core_notes_check.py`

**Interfaces:**
- Consumes: `render_page`, `StudyStore.page`, `NotesCheck.points`, `Engine.flag_topic(tid, reason)` (`session.py:399`),
  `StudyStore.add_card(subject_id, front, back, "draft", topic, note_id, source_id=...)`, `syllabus.load()`,
  `StudyStore.is_syllabus(code)`, `StudyStore.topic(subject_id, name)`.
- Produces:
  - `NotesCheck.run(page_id: str) -> dict` — does the whole check synchronously and returns `view(page_id)`.
  - `NotesCheck.view(page_id: str) -> dict` — `{"page_id", "state", "topic_id", "topic", "kind", "changed": bool, "error",
    "lines": [...], "missing": [...], "solid": [...], "covered": int, "total": int, "cards": int}` (lists empty unless `done`).
  - Line shape: `{"n": int, "text": str, "box": [x0, y0, x1, y1] in page units, "conf": float, "mark": "ok"|"unsure"|"wrong"|"none", "guess": str, "fix": str, "point": int | None}`.
  - Missing shape: `{"i": int, "point": str, "slide": int | None}`; solid shape: `{"i": int, "point": str}`.
  - `NotesCheck.confirm(page_id: str, n: int, text: str) -> dict` — sets that line's text, `conf = 1.0`, re-marks in code (no model call), returns `view`.
  - `NotesCheck.set_topic(page_id: str, topic_id: str) -> dict` — stores the topic (must belong to the page's subject and be a syllabus topic, else `StudyError`), then `run`.

How `run` decides, in order:
1. Page has no strokes → state `empty`, no model call.
2. Notebook has no `subject_id` → `needs_subject`.
3. Topic: the page's `topic_id` (blurt pages and `set_topic`), else the model's pick. The `READ_ASK` call sends the PNG,
   the subject, the subject's syllabus topics (`code: name`, from `syllabus.load()`), and, when the topic is already
   known, its points. When the topic is not yet known the call asks only for the topic code; a code that is not in that
   subject's list → `needs_topic`. A known code is turned into the topic id with the store's existing syllabus lookup;
   then the points are fetched and a second `READ_ASK` call reads the lines against them.
4. The reading reply is JSON `{"lines": [{"text", "box": [ymin, xmin, ymax, xmax] 0-1000, "conf", "point": i|null, "wrong": ""|correction, "guess": ""}]}`.
   Boxes convert to page units `x = xn`, `y = yn * 1414 / 1000`.
5. Marks in code: `conf < UNSURE` → `unsure` (keeps `guess`); else `wrong` text present → `wrong` (`fix` = correction);
   else `point` set → `ok`; else `none`. A point is covered when some line marks it `ok`. `missing` = points not covered
   and not only on an `unsure` line; `solid` = covered points. `total = len(points)`.
6. Gaps feed the engine on every run: one draft card per missing point (front/back from the point list,
   `source_id = "check:" + page_id`), skipped if a card with the same front already exists for that source; one
   `flag_topic(tid, "gap in your notes")` when `missing` is not empty (the flag is already one-per-topic).
   `cards` = number of drafts that source holds.
7. Any `StudyError` or unparseable reply → state `failed` with `error`; no cards, no flags, ink untouched.
8. `hash` stores the page hash read at step 1; `view` reports `changed = page.hash != stored hash`.

Blurt pages (`kind == "blurt"`) use the same `run`; the prompt says the page was written from memory, so `wrong`
lines carry a correction. Notes pages may also come back `wrong` (a wrong fact in his notes is worth a ring).

- [ ] **Step 1: Write the failing tests** (class `TestRun(Base)`; `CheckAI` answers `READ_ASK` from `self.ai.read_reply`, a dict set per test; topic pick calls answer `{"topic": code}`):

```python
def test_empty_page_is_not_sent_to_the_model(self):
    pid = self._page(strokes=[])
    self.assertEqual(self.svc.checks.run(pid)["state"], "empty")
    self.assertEqual(self.ai.read_prompts, [])

def test_a_notebook_without_a_subject_asks_for_one(self):
    nb = self.store.add_notebook(None, "Loose"); pid = nb["pages"][0]["id"]
    self.store.save_page(pid, INK)
    self.assertEqual(self.svc.checks.run(pid)["state"], "needs_subject")

def test_a_topic_outside_the_syllabus_is_not_created(self):
    self.ai.topic_reply = {"topic": "chemistry.u.made-up"}
    n = len(self.store.topics(self.chem))
    self.assertEqual(self.svc.checks.run(self._page())["state"], "needs_topic")
    self.assertEqual(len(self.store.topics(self.chem)), n)

def test_marks_and_coverage(self):
    v = self.svc.checks.run(self._page())            # read_reply: points 1-5 ok, one line conf 0.4 guess "lattice", points 6 and 8 never written
    self.assertEqual((v["covered"], v["total"]), (5, 8))
    self.assertEqual([m["i"] for m in v["missing"]], [6, 8])        # point 7 sits on the unsure line: not missing, not covered
    unsure = next(l for l in v["lines"] if l["mark"] == "unsure")
    self.assertEqual(unsure["guess"], "lattice")
    self.assertEqual(v["cards"], 2)
    self.assertEqual([f["reason"] for f in self.svc.engine.flags()], ["gap in your notes"])

def test_boxes_are_in_page_units(self):
    v = self.svc.checks.run(self._page())            # first line box [100, 84, 130, 600] (ymin, xmin, ymax, xmax)
    self.assertEqual(v["lines"][0]["box"], [84, 141.4, 600, 183.82])

def test_confirming_the_reading_counts_the_point_without_a_model_call(self):
    pid = self._page(); self.svc.checks.run(pid); calls = len(self.ai.read_prompts)
    v = self.svc.checks.confirm(pid, n=4, text="giant lattice of ions")
    self.assertEqual(v["covered"], 6)
    self.assertEqual(len(self.ai.read_prompts), calls)

def test_rechecking_after_filling_a_gap_makes_no_duplicates(self):
    pid = self._page(); self.svc.checks.run(pid)
    self.ai.read_reply = READ_WITH_POINT_6_WRITTEN
    self.store.save_page(pid, INK + MORE_INK)
    v = self.svc.checks.run(pid)
    self.assertEqual([m["i"] for m in v["missing"]], [8])
    self.assertEqual(v["cards"], 2)                  # the two from the first run, none new
    self.assertEqual(len(self.svc.engine.flags()), 1)

def test_a_failed_read_writes_nothing(self):
    self.ai.read_reply = "not json"
    v = self.svc.checks.run(self._page())
    self.assertEqual(v["state"], "failed")
    self.assertEqual((v["cards"], self.store.stats()["drafts"], self.svc.engine.flags()), (0, 0, []))

def test_a_blurt_page_uses_its_own_topic_and_says_from_memory(self):
    tid = self._ionic()
    nb = self.store.add_notebook(self.chem, "Blurts")
    pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid); self.store.save_page(pid, INK)
    v = self.svc.checks.run(pid)
    self.assertEqual(v["topic_id"], tid)
    self.assertIn("from memory", self.ai.read_prompts[-1])
    self.assertTrue(any(l["mark"] == "wrong" and l["fix"] for l in v["lines"]))
```

`_page`, `_ionic`, `INK`, `MORE_INK` and the reply fixtures live in the test file; `_ionic` makes the Chemistry syllabus
topic for ionic bonding (look its code up in `cyph/core/syllabus.json`) and gives it slides.
- [ ] **Step 2: Run** the test file — Expected: FAIL (`'NotesCheck' object has no attribute 'run'`).
- [ ] **Step 3: Implement** `run`, `view`, `confirm`, `set_topic` as above.
- [ ] **Step 4: Run** the test file and `tests/test_core_drafts.py tests/test_core_debrief.py` — Expected: PASS.
- [ ] **Step 5: Commit** `study: Cyph reads a notes or blurt page and marks it against the topic's points`.

---

### Task 4: When checks run: quiet in class, the queue, stale results

**Files:**
- Modify: `cyph/core/notes_check.py`
- Test: `tests/test_core_notes_check.py`

**Interfaces:**
- Consumes: `svc.planner.range(day, 1)` events (`kind`, `title`, `start`, `duration_min`, `status`, `time`); `planner.length(e)`; `svc._pool`; `svc.background`; `svc.changed`.
- Produces:
  - `NotesCheck.in_class(at: datetime | None = None) -> bool` — true inside a timed, not done/skipped/cancelled planner
    event today whose `kind == "class"` or whose title matches `r"\b(school|cca|ncdcc)\b"` (case-insensitive). No planner → False.
  - `NotesCheck.queue(page_id: str) -> dict` — sets `queued` and runs `run` on the pool (inline when `svc.background` is False); a page already `queued`/`reading` is not queued twice. Returns `view`.
  - `NotesCheck.pages(days: int = 7) -> dict` — `{"quiet": bool, "pages": [...]}`: every page changed in the last `days`
    days, newest first, each `{"page_id", "notebook_id", "notebook", "subject_id", "subject", "short", "idx", "kind", "updated", "check": view-summary | None}`
    (`short` from the `SHORT` map defined in Task 5; define `SHORT` here in Task 4 so both tasks share it)
    where view-summary is `{"state", "topic", "covered", "total", "gaps", "unsure", "changed"}`. Side effect when not quiet:
    pages changed today or yesterday with no check, or with `changed: true` and state `done`/`empty`, are queued
    (most recent first, at most `AUTO_BATCH = 4` per call).
  - `svc.changed("study")` is called when a check finishes, so clients refresh.

- [ ] **Step 1: Write the failing tests** (class `TestQueue(Base)`; the planner fixture adds a weekday event `{"title": "School", "kind": "class", "time": "08:00", "duration_min": 420}` for today):

```python
def test_in_class_during_a_school_block_only(self):
    at = lambda h: datetime.combine(today(), time(h, 0), tzinfo=TZ)
    self.assertTrue(self.svc.checks.in_class(at(10)))
    self.assertFalse(self.svc.checks.in_class(at(16)))

def test_no_automatic_checks_in_class(self):
    self._page()
    with patch.object(NotesCheck, "in_class", return_value=True):
        got = self.svc.checks.pages()
    self.assertTrue(got["quiet"])
    self.assertIsNone(got["pages"][0]["check"])
    self.assertEqual(self.ai.read_prompts, [])

def test_after_school_new_pages_are_checked(self):
    self._page()
    with patch.object(NotesCheck, "in_class", return_value=False):
        got = self.svc.checks.pages()
    self.assertEqual(got["pages"][0]["check"]["state"], "done")
    self.assertIn("study", self.events)

def test_asking_checks_even_in_class(self):
    pid = self._page()
    with patch.object(NotesCheck, "in_class", return_value=True):
        self.assertEqual(self.svc.checks.queue(pid)["state"], "done")

def test_ink_added_during_a_check_marks_it_stale_and_requeues_later(self):
    pid = self._page()
    real = self.svc.checks._read                     # the method that calls the model
    def slow(*a, **k):
        self.store.save_page(pid, INK + MORE_INK)    # he keeps writing while Cyph reads
        return real(*a, **k)
    with patch.object(self.svc.checks, "_read", side_effect=slow):
        v = self.svc.checks.queue(pid)
    self.assertTrue(v["changed"])
    with patch.object(NotesCheck, "in_class", return_value=False):
        self.svc.checks.pages()
    self.assertFalse(self.svc.checks.view(pid)["changed"])
```

(If `run` names the model-calling helper differently, rename `_read` in this test to match; Task 3 owns the name.)
- [ ] **Step 2: Run** the test file — Expected: FAIL (`no attribute 'in_class'`).
- [ ] **Step 3: Implement** `in_class`, `queue`, `pages`, `AUTO_BATCH`, and the change notification.
- [ ] **Step 4: Run** the test file — Expected: PASS.
- [ ] **Step 5: Commit** `study: notes checks run after school, at once when asked, and redo stale pages`.

---

### Task 5: HTTP routes, blurt pages, and the notes line in Today

**Files:**
- Modify: `cyph/core/study_api.py`, `cyph/core/session.py` (`now()` only)
- Test: `tests/test_core_notes_check.py` (class `TestRoutes`, same client setup as `tests/test_core_study.py:315`, with `tearDown` closing the client and devices)

**Interfaces:**
- Consumes: Tasks 2-4.
- Produces (all behind `auth`, errors through `guard`):
  - `GET /study/checks?days=7` → `NotesCheck.pages(days)`
  - `GET /study/checks/{pid}` → `NotesCheck.view(pid)`
  - `POST /study/pages/{pid}/check` → `NotesCheck.queue(pid)`
  - `POST /study/checks/{pid}/confirm` body `{"n": int, "text": str}` → `confirm`
  - `PATCH /study/checks/{pid}` body `{"topic_id": str}` → `set_topic`
  - `POST /study/blurts` body `{"topic_id": str}` → `{"page": page, "notebook_id": str}`; the page goes in that subject's
    notebook titled `Blurts` (made on first use), `background="blank"`, `kind="blurt"`. Unknown topic → 404.
  - `now()` gains `"notes": {"quiet": bool, "unchecked": int, "gaps": int, "pages": int, "subjects": [str]}` for pages changed today
    (`subjects` = short names of those pages' subjects, used by Task 10's `notesStep`; short name = `SHORT = {"Chemistry": "Chem",
    "Mathematics": "Math", "Geography": "Geog", "Social Studies": "SS"}` in `notes_check.py`, otherwise the subject's own
    name, as in the mockups' `Chem`, `Physics`, `A-Math`). The client uses the same names from this field; it keeps no copy of the map.
    (counts from `pages(1)` without queueing: add a `queue: bool = True` argument to `pages` and pass False here).

- [ ] **Step 1: Write the failing tests:**

```python
def test_check_a_page_over_http_and_confirm_a_word(self):
    pid = self._page()
    v = self.client.post(f"/study/pages/{pid}/check", headers=self.h).json()
    self.assertEqual(v["state"], "done")
    v = self.client.post(f"/study/checks/{pid}/confirm", json={"n": 4, "text": "giant lattice of ions"}, headers=self.h).json()
    self.assertEqual(v["covered"], 6)

def test_list_needs_a_token(self):
    self.assertEqual(self.client.get("/study/checks").status_code, 401)

def test_a_blurt_page_goes_in_the_subjects_blurts_notebook(self):
    tid = self._ionic()
    a = self.client.post("/study/blurts", json={"topic_id": tid}, headers=self.h).json()
    b = self.client.post("/study/blurts", json={"topic_id": tid}, headers=self.h).json()
    self.assertEqual(a["notebook_id"], b["notebook_id"])
    self.assertEqual(a["page"]["kind"], "blurt")

def test_today_carries_the_notes_line(self):
    self._page()
    n = self.client.get("/study/now", headers=self.h).json()["notes"]
    self.assertEqual((n["pages"], n["unchecked"], n["subjects"]), (1, 1, ["Chem"]))
```

- [ ] **Step 2: Run** the test file — Expected: FAIL (404 on `/study/pages/{pid}/check`).
- [ ] **Step 3: Implement** the routes with pydantic bodies `ConfirmIn(n: int, text: str)`, `CheckTopicIn(topic_id: str)`, `BlurtIn(topic_id: str)`, the `Blurts` notebook helper on `NotesCheck` (`blurt_page(topic_id) -> dict`), and the `now()` field.
- [ ] **Step 4: Run** the full Python command from Global Constraints — Expected: PASS, no new failures.
- [ ] **Step 5: Commit** `study: notes check and blurt routes, notes line in Today`.

---

### Task 6: Client types, API, resources, mark layout helpers, mock server

**Files:**
- Modify: `app/src/lib/types.ts`, `app/src/lib/api.ts`, `app/src/lib/resources.ts`, `app/src/lib/mockStudy.ts`
- Create: `app/src/lib/notesCheck.ts`, `app/src/lib/notesCheck.test.ts`

**Interfaces:**
- Produces:
  - Types `CheckLine`, `CheckMissing`, `PageCheck` (the `view` shape), `CheckSummary`, `NotesPage`, `NotesPages`; `StudyNow.notes: { quiet: boolean; unchecked: number; gaps: number; pages: number; subjects: string[] }`; `StudyPage` gains `kind: "notes" | "blurt"; topic_id: string`.
  - `api.studyChecks(days?)`, `api.studyCheck(pid)`, `api.studyCheckPage(pid)`, `api.studyConfirm(pid, n, text)`, `api.studyCheckTopic(pid, topicId)`, `api.studyBlurt(topicId)`.
  - Resources `studyChecks()` and `studyCheck(pid)`, both invalidated by the `"study"` change event.
  - `coverageLine(c: PageCheck): string` → `Covered {n} of {m} syllabus points`; `""` unless state `done` and `total > 0`.
  - `QUIET = "Quiet in class. I'll check after school."`
  - `layoutMarks(c: PageCheck, pageH = PAGE_H): { ticks: {y: number; kind: "ok" | "unsure" | "wrong"; n: number}[]; gaps: {i: number; y: number; h: number; text: string}[]; overflow: CheckMissing[] }`:
    marks sit at each line's vertical centre in the left margin; gap boxes stack below the lowest line box
    (`y = max(y1) + 20`, each `h = 84`, 12 px apart), with text `Missing: {point} (Slide {slide}). Write it in here.`
    (no slide part when `slide` is null; only the first box carries ` Write it in here.`, as in `d-ipad-check`); boxes that
    would pass `pageH - 40` go to `overflow` instead.
  - `checkLine(c: PageCheck, device: "ipad" | "pc" | "phone"): { lines: string[]; mood: Mood; replies: string[] }` —
    what Cyph says about a checked page, worded per the latest mockups (`lines` are separate chat bubbles; `{k}` = gaps,
    `{guess}`/`{line}` = the first unsure line):
    - iPad (`d-ipad-check`), gaps: `["{n} of {m} covered, nice. Write the {k} red box{es} in your own words, since that's how you remember them."]`,
      plus `Line {line}: did you mean "{guess}"? Then I'll test you.` when unsure; replies `["Yes, {guess}", "Test me", "Explain the gaps"]`
      (`Yes, …` only when unsure; "Test me" stands where the mockup's phase 3 "Make the board now" is).
    - PC (`v3-notes`), gaps: one bubble `{solid[0]} is solid. But you skipped {missing joined with " and "}.` +
      (` Both are on your teacher's slides.` when every missing point has a slide and k = 2; ` They're on your teacher's slides.` when k > 2;
      ` It's on your teacher's slides.` when k = 1; nothing when a missing point has no slide) +
      (` Also, line {line}: did you write "{guess}"?` when unsure);
      replies `["Yes, {guess}", "Questions on the {k} gap{s}", "Explain the gaps to me"]`. With no solid point the first
      sentence is left out and the second starts `You skipped`.
    - Phone (`d-phones` Notes): `Your {subject} notes skipped {k} thing{s}.`; no replies (the screen has TEST ME).
    - No gaps (all devices): `All {m} points are in your notes. Nice.`, replies `["Test me"]`.
    - `needs_topic` → `I can't tell which topic this page is. Pick it and I'll check.` with `["Pick the topic"]`;
      `needs_subject` → `Which subject is this notebook?` with `["Pick the subject"]`;
      `failed` → `I couldn't read that page just now.` with `["Try again"]`; `reading`/`queued` → `Reading your page…` with `[]`.

- [ ] **Step 1: Write the failing tests** in `notesCheck.test.ts`: coverage wording (`Covered 6 of 8 syllabus points`, and `""` for `failed`); gap stacking (two gaps below a last line ending at y 600 → y 620 and 716); a gap past the page bottom lands in `overflow`; the slide part is left out when `slide` is null; only the first gap says `Write it in here.`; `checkLine(mockupPage, "ipad")` gives the two `d-ipad-check` bubbles and `["Yes, lattice", "Test me", "Explain the gaps"]`; `checkLine(mockupPage, "pc")` gives exactly `Dot and cross diagram is solid. But you skipped conducts when molten or dissolved and brittle. Both are on your teacher's slides. Also, line 4: did you write "lattice"?` with `["Yes, lattice", "Questions on the 2 gaps", "Explain the gaps to me"]` (use those point texts in the fixture); phone gives `Your Chemistry notes skipped 2 things.`.
- [ ] **Step 2: Run** `npx vitest run src/lib/notesCheck.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the types, API calls, resources, helpers, and mock routes (the mock answers `/study/checks`, `/study/checks/{pid}`, `/study/pages/{pid}/check`, `/study/checks/{pid}/confirm`, `/study/blurts` with the mockup's ionic bonding page so the preview shows marks).
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit` — Expected: all pass, no type errors.
- [ ] **Step 5: Commit** `study app: notes check types, API, mark layout and Cyph's line`.

---

### Task 7: Shared marks overlay and the PC My notes page view

**Files:**
- Create: `app/src/study3/PageCanvas.tsx`, `app/src/study3/CheckMarks.tsx`
- Modify: `app/src/ipad/study/Ink.tsx` (export `paint` and `ink` for reuse; no behaviour change), `app/src/pages/study/MyNotes.tsx`, `app/src/pages/study/StudyPC.tsx` (Cyph column line for My notes), `app/src/study3/study3.css`

**Interfaces:**
- Consumes: Task 6 helpers and resources.
- Produces:
  - `<PageCanvas strokes background width />` — read-only page drawing at `PAGE_W × PAGE_H` scaled to `width`, paper style from Global Constraints.
  - `<CheckMarks check hidden onConfirm(n, text) />` — absolutely positioned layer over a page box of the same aspect, using `layoutMarks`: ✓ / ? / ✗ in the left margin, a soft amber highlight on the unsure line's box with a chip `did you mean {guess}?` (tap = confirm), a red ring round a `wrong` line with `fix` written beside it in red, the red dashed gap boxes, and the coverage bar with `coverageLine`. Never covers ink: the unsure highlight and wrong ring are drawn under/around the line box, not filled over it.
  - PC My notes, laid out as `v3-notes`: eyebrow `{Subject}, today in school` (or `{Subject}, {weekday}`), serif
    headline `Your notes, ` + green italic `checked`. Two columns: a narrow page list (`Today, from iPad` then
    `This week`; each row a small ruled-page icon, topic name, `{Subj short}, page {n}` or `{Subj short}, {weekday}`, and
    `{k} gaps` in coral when there are gaps), with `+ Add slides, PDF or a Flow export` as a dashed button at the bottom
    of the list that opens Phase 1's InboxCard (the drafts and unfiled sections stay below the page, unchanged). The wide
    column shows the selected page: `PageCanvas` on cream paper + `CheckMarks`, and under it the coverage row
    `Covered {n} of {m} syllabus points`, an amber bar and `{pct}%`. Other states in the wide column: `reading` →
    `Reading your page…`; `needs_topic` → a topic picker from that subject's syllabus topics (`matchOptions` from
    `lib/study3.ts`) calling `studyCheckTopic`; `failed` → the error and `Try again`; not checked yet → `Check it now`.
  - The rail's My notes item shows a badge `{n} new` = today's pages with gaps (`v3-notes` shows `3 new`).
  - The PC Cyph column uses `checkLine(c, "pc")` for the selected page; reply labels map through `replyAction`:
    `Yes, {guess}` → confirm; `Questions on the {k} gap(s)` and `Test me` → start a topic session for the page's topic
    (existing `start("topic", tid)`); `Explain the gaps to me` → existing Ask Cyph with `Explain these to me: {missing points}`;
    `Try again` → queue; `Pick the topic` → focus the picker.

- [ ] **Step 1: Write the failing test** in `app/src/lib/notesCheck.test.ts`: `replyAction(label: string): "confirm" | "test" | "explain" | "queue" | "pick" | null` (exported from `notesCheck.ts`), mapping `Yes, …` → confirm, `Questions on the … gap(s)` and `Test me` → test, `Explain the gaps` and `Explain the gaps to me` → explain, `Try again` → queue, `Pick the topic` and `Pick the subject` → pick, anything else → null.
- [ ] **Step 2: Run** `npx vitest run src/lib/notesCheck.test.ts` — Expected: FAIL (`replyAction` not exported).
- [ ] **Step 3: Implement** the components, the PC section, the Cyph column line and the CSS.
- [ ] **Step 4: Verify** `npx vitest run`, `npx tsc --noEmit`, `npm run build` — Expected: pass. Then in the browser preview (PC dev config, mock server): open Study → My notes, select the ionic bonding page; Expected: matches `v3-notes.png`: page list with `2 gaps`, 5 ticks, one "?" on the amber-highlighted `lattiec`, two red dashed boxes with Slide 14 and 15, the coverage row with bar and percent, Cyph's bubble and replies `Yes, lattice`, `Questions on the 2 gaps`, `Explain the gaps to me`. Screenshot for the record.
- [ ] **Step 5: Commit** `study PC: My notes pages with Cyph's marks and coverage`.

---

### Task 8: Full-screen iPad notebook in the light paper style

**Files:**
- Create: `app/src/ipad/study/NotebookFull.tsx`, `app/src/ipad/study/notebook.css`
- Modify: `app/src/ipad/study/Ink.tsx` (export `usePage` and `Tools`), `app/src/ipad/IPadApp.tsx` (Pencil opens `NotebookFull`), `app/src/ipad/study/Study.tsx` (My notes place lists pages and opens `NotebookFull`; the old "Notebook" tool opens it too)

**Interfaces:**
- Consumes: `usePage`, `Tools`, `CheckMarks`, `studyCheck(pid)`, `studyChecks()`, `QUIET`, `checkLine`, `setOverStudy` (`Over.tsx`).
- Produces: `<NotebookFull notebookId? pageId? onClose />` rendered by `IPadApp` above everything (fixed, `inset: 0`, above the sidebar), with:
  - top bar as `d-ipad-*`: green `‹ Study` (closes), the subject name, then in small grey `{topic}, page {n}` while
    writing or `checked by Cyph` once checked, and a centred grey segmented `Notebook | Boards` toggle (Boards closes the
    notebook and opens Study → Boards);
  - the white ruled sheet with the red margin line (styles from Global Constraints), page thumbnails `p1 p2 …` in a
    column right of the sheet (current one outlined green; tap = go to page; a `+` tile at the end = new page), and the
    vertical white pen palette pill on the right edge built from `Tools` (pens/highlighter as nibs, then the colours;
    eraser and lasso below the colours);
  - Cyph's marks over the page when its check is `done` (no hide toggle: the latest mockup has none);
  - in class (`studyChecks().quiet`) as `d-ipad-class`: thumbnails, palette, the green handle, and only the dark chip
    with Cyph's resting face and `QUIET` bottom right; no Cyph panel, no marks on unchecked pages;
  - after school as `d-ipad-check`: the thumbnails make way for the real `Over` panel floating on the right (header
    `Cyph` with mood and `checked your page`, his bubbles from `checkLine(c, "ipad")`, the reply chips, and the
    `Talk or type to Cyph` box with the orb), mapped through `replyAction`; `Test me` starts a topic session for the
    page's topic; the green handle pulls the panel in and out;
  - leaving a page that changed since its check queues nothing in class and calls `studyCheckPage` after school.
  - `IPadApp`: the Pencil touching any non-Study page opens `NotebookFull` on the most recent notebook's last page instead of setting the `notebook` tab.

- [ ] **Step 1: Write the failing test** in `app/src/lib/notesCheck.test.ts` for the pure part: export `nbMode(check: CheckSummary | null, quiet: boolean): "quiet" | "marks" | "plain" | "reading"` from `notesCheck.ts` and assert `quiet` wins over a done check only for pages not yet checked (a checked page still shows its marks in class), `reading` for `queued`/`reading`, `marks` for `done`, `plain` otherwise.
- [ ] **Step 2: Run** `npx vitest run src/lib/notesCheck.test.ts` — Expected: FAIL (`nbMode` not exported).
- [ ] **Step 3: Implement** `NotebookFull`, its CSS, and the IPadApp and Study changes.
- [ ] **Step 4: Verify** vitest, tsc and build pass; in the preview at the iPad viewport (1180×820, mock server): Study → My notes → open the ionic bonding page; Expected: matches `d-ipad-check.png`: no sidebar, white ruled sheet, marks, Cyph's panel floating on the right with two bubbles and `Yes, lattice`, `Test me`, `Explain the gaps`; toggle the mock's quiet flag; Expected: matches `d-ipad-class.png` (thumbnails, palette, handle, quiet chip only). Reset the viewport to desktop after.
- [ ] **Step 5: Commit** `study iPad: full-screen notebook in light paper, Cyph's marks and the quiet chip`.

---

### Task 9: Blurting on the iPad

**Files:**
- Create: `app/src/ipad/study/Blurt.tsx`
- Modify: `app/src/ipad/study/NotebookFull.tsx` (a blurt mode), `app/src/ipad/study/Study.tsx` (entry points), `app/src/lib/notesCheck.ts` (+ test)

**Interfaces:**
- Consumes: `api.studyBlurt`, `api.studyCheckPage`, `studyCheck(pid)`, `NotebookFull`, `matchOptions`, `Triage`, the existing Ask Cyph view.
- Produces:
  - `<BlurtStart subject? onGo(pageId, notebookId, minutes | null) />` — a sheet: subject, topic (syllabus topics of that subject, upper first, via `matchOptions`), timer `Off / 5 min / 10 min`, `Start blurting`.
  - `NotebookFull` blurt mode: blank sheet, the timer counting down in the top bar (when set; at zero it says `Time. Finish your line, then press Done.` and never cuts him off), a `Done` button that calls `studyCheckPage` and shows `Reading your page…`.
  - No v3 mockup covers blurting. 6.1 says the v2 blurt markings and side sheet are still valid, so they are drawn in
    the v3 light paper style of `d-ipad-check`, and the side sheet takes the place of the floating Cyph panel.
  - The result sheet `What you left out` slid in from the right: three groups `Wrong` (his line → `fix`), `Missing` (point, slide), `Solid` (point), then `{k} draft cards from gaps` (opens `Triage`) and `Lesson on {topic}` (opens Ask Cyph with `Explain {topic}: {missing points}`). Cyph's line: `blurtLine(c)` in `notesCheck.ts` →
    `You got {solid} of {total} from memory.` + (` {wrong} wrong, fixed beside your writing.` when any) + replies `["Sort the cards", "Explain the gaps", "Blurt again"]`.
  - Entry points: iPad My notes gets `Blurt a topic`; each Weak spots row on the iPad gets `Blurt it` (opens `BlurtStart` with that topic chosen).

- [ ] **Step 1: Write the failing tests** in `notesCheck.test.ts` for `blurtLine`: `You got 5 of 8 from memory. 1 wrong, fixed beside your writing.` and the no-wrong form without the second sentence; exactly the three replies.
- [ ] **Step 2: Run** `npx vitest run src/lib/notesCheck.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `blurtLine`, `BlurtStart`, the blurt mode and the entry points.
- [ ] **Step 4: Verify** vitest, tsc, build; in the iPad preview with the mock: Weak spots → `Blurt it` → 5 min → write a stroke → Done; Expected: the result sheet with the three groups and both buttons, Cyph's line with three replies.
- [ ] **Step 5: Commit** `study iPad: blurt a topic from memory, marked like the notes check`.

---

### Task 10: Phone gaps list and the notes step on Today

**Files:**
- Modify: `app/src/phone/Study.tsx` (Notes place), `app/src/study3/MissionPath.tsx`, `app/src/lib/study3.ts` (+ `study3.test.ts`), `app/src/pages/study/Today.tsx` and `app/src/ipad/study/Study.tsx` (the notes step's action)

**Interfaces:**
- Consumes: `StudyNow.notes`, `studyChecks()`, `api.studyStart`.
- Produces:
  - `notesStep(n: StudyNow["notes"]): MissionStep | null` in `study3.ts` — `null` when `pages == 0` or (`unchecked == 0` and `gaps == 0`); else
    `{ kind: "notes", label: "Check today's {Subj short} notes" (one subject) or "Check today's notes" (several), sub: gaps ? "{gaps} gap{s} to write in" : "Cyph reads them after school", min: 5, count: pages, device: "ipad" }`
    (`d-phones` phone 1 shows `Check today's Chem notes` with an `iPad` chip). So `StudyNow.notes` also carries
    `subjects: string[]` (short names of today's pages' subjects): add it to Task 5's `now()` field and its test.
    `MissionStep.kind` gains `"notes"` and `device` gains `"ipad"`.
  - `MissionPath` shows the notes step first when present (it is not part of the session's steps; START still starts the session). Its button: on the iPad opens `NotebookFull`; on the PC selects My notes; on the phone it is a plain line with `iPad` as its device, like the other later steps.
  - Phone Notes place as `d-phones` phone 3: header `Study · Notes` / serif `Your ` + green italic `gaps`; Cyph's line
    `checkLine(c, "phone")`; for each of today's pages with gaps, a page card (ruled-page thumbnail, serif topic name,
    `{Subj short}, today in school`, `{n} of {m} points covered`) followed by one dashed coral card per missing point
    (`Missing, slide {slide}` in coral, the point below); then a big green `TEST ME` that starts a topic session for that
    page's topic. The mockup's `Open board on iPad` is phase 3 and is left out. Phase 1's inbox card, drafts and unfiled
    sections on this place stay below. In class the cards are replaced by the `QUIET` line.

- [ ] **Step 1: Write the failing tests** in `study3.test.ts` for `notesStep`: null cases; the gap wording (`2 gaps to write in`, `1 gap to write in`); `device` is `"ipad"`; and `phoneNowAndLater` keeps a `notes` step in `later`.
- [ ] **Step 2: Run** `npx vitest run src/lib/study3.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `notesStep`, the type changes, `MissionPath`, and the phone Notes rows.
- [ ] **Step 4: Verify** vitest, tsc, build; phone preview at 375×812 with the mock. Expected: matches `d-phones.png` phone 3 without the board button (Ionic bonding card, `6 of 8 points covered`, two dashed gap cards with slides 14 and 15, TEST ME), and Today shows `Check today's Chem notes` under "Then, tonight" with the `iPad` chip. Reset the viewport to desktop.
- [ ] **Step 5: Commit** `study: notes step on Today and today's gaps on the phone`.

---

## Closing checks

- [ ] Full Python command from Global Constraints — Expected: all pass except the KNOWN-K deselected ones.
- [ ] From `app/`: `npx vitest run`, `npx tsc --noEmit`, `npm run build` — Expected: all pass.
- [ ] One real-model smoke test, run by hand only if the user agrees (it spends Gemini quota): on the server copy, check one
  real notebook page and read the stored result. Expected: lines with boxes that line up with the ink when drawn by
  `CheckMarks`. If the boxes are off, note it for the device evening; do not tune prompts blind.
- [ ] Deploying to hazserver and rebuilding the PC app and APK are separate requests; this plan ends at a green branch.
