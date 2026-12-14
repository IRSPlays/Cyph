# Study v3 Phase 3, plan 3: Exam mode (past-paper bank, timed papers, coverage map, real marks) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bank of past papers (TYS, school prelims) with their mark schemes; full papers done timed, under exam
conditions, then marked per question with dissection on wrong answers; a data booklet / formula sheet per subject that
marking knows about; a syllabus coverage map where "never touched" is plain to see; and teacher and test marks over
time as the proof it works.

**Architecture:** A new `cyph/core/exams.py` (`Exams`, owned by `StudyService`) adds paper tables beside the existing
`questions` (no `sources` row, so papers never show in the inbox): a paper import reads every printed question (not
the 20 cap of a normal import), a run stores answers without marking until he submits or the time is up, then marks
each question on the existing two-worker pool through `Engine._mark_full` (which already adds Phase 2 plan 2's
`dissect`). Coverage and marks-over-time are read-only views in `Engine`. Routes live in a new
`cyph/core/exam_api.py`. Clients: PC Questions gets "Past papers", Weak spots gets the coverage map and real marks,
the iPad does the timed paper by hand with the existing `InkPad`.

**Tech Stack:** Python 3 / FastAPI / SQLite / Gemini (existing `svc.ai.generate`); React + TypeScript + Vite, vitest;
unittest + FastAPI TestClient.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` §5 Phase 3 item 3 and item 4, 3.14, 3.4 (marking),
3.6 (mastery).

**Mockups:** none approved for exam mode (`board.html`/`p2-*` do not show it, and nothing in `devices.html`/`pc.html`
mentions papers or coverage). Every screen is built in the existing style of the screen it lives in, reusing its
components:
- PC "Past papers" list and timed paper: the Questions place, `shots/v3-practice.png` (header "Question *4 of 12*",
  progress dashes, cream answer card, "no iPad? press T to type"); reuse the Questions runner's header, dashes and
  answer card components, plan 2's `Dissection`, and `CyphSays` for the after-submit line.
- Coverage map and real marks: the Weak spots place, `shots/v3-subjects.png`; reuse `study3/WeakSpots` subject rows,
  its chips and bars.
- iPad timed paper: the existing iPad `Session.tsx` question screen with `InkPad`, light style of `shots/d-ipad-*.png`.
- Nothing from `v3-ipad-*`, `v3-phones`, `devices-v1.html`, `index.html`, `pc-rejected.html`.

**Depends on:** Phase 2 plan 2 (`_mark_full` adds `dissect`; `Dissection` component), Phase 2 plan 1 (`page_checks`
for "touched" pages). Phase 3 plans 1–2 not needed.

## Rulings

1. A paper is uploaded in up to three requests (create with the paper file; optional scheme file; read), each file
   ≤ 20 MB, so no request passes the 36 MB `MAX_UPLOAD` (20 MB is ~27 MB as base64).
2. Papers have no `sources` row (the inbox and its startup "interrupted" sweep never see them); the paper's own file
   ids live on `papers`.
3. A blank answer writes no attempt (mastery is not dragged by skipped questions as hard as by wrong ones); it scores
   0 in the run's total and flags its topic once per run with `Engine.flag_topic(tid, "left blank in a paper")`.
4. Cost, stated: a 40-question paper is about 40 marking calls plus one dissect call per wrong answer (~55 calls),
   about 4 minutes on the 2-worker pool. The run view shows `marked n of m` while it works.
5. "Touched" for coverage counts marked attempts only (`kind != 'recall'`; plan 4 does not write recall attempts
   either), approved-card reviews and done page checks.
6. The client submits the run itself when its clock reaches 0 (with whatever is saved); the server's
   submit-on-next-look is the fallback.

## Global Constraints

- Questions are copied word for word from the paper, never invented (`IMPORT_PROMPT` rule). A paper keeps up to
  `PAPER_MAX = 60` questions; a normal import keeps its 20.
- Under exam conditions: during a run no marking, no hints, no Cyph lines; the clock is the server's
  (`ends = started + minutes`); answers after `ends + GRACE_S` (60 s) are refused with 409 `Time's up.`
- Marking per question uses `Engine._mark_full` unchanged (the final answer checked in code, M/A rules, dissection on
  wrong). A question whose marking fails is `unmarked` with a Retry: never 0, never full, never in the total.
- Mastery is unchanged: paper attempts are `kind "full"` (weight 1.0) and teacher marks `kind "teacher"` (4.0) in
  `cyph/core/mastery.py MARKED`.
- Exactly one submit marks a run: the `running → marking` change is one conditional `UPDATE`; whoever loses returns
  the current view.
- Coverage colours: the mastery label colours the app already uses for `new/weak/okay/solid`; "never touched" is a
  dashed outline chip with the words `never touched`.
- Booklet: one per subject, PDF or image, ≤ 20 MB, stored with `put_file`; its formula list is read once by the
  model and only ever added to marking prompts as context, never as a mark.
- Uploads: `UPLOAD_PATHS` gains `"/study/booklets"` and `"/study/runs/"` (Task 1; `/study/papers` is already there).
  Every new route `Depends(auth)`, 401-tested.
- Secrets, git, test commands (including the KNOWN-K list), "no inherited test methods": as in plan 1
  (`2026-12-14-study-p3-boards.md`) Global Constraints.

## Review Focus

1. The paper PDF has 45 questions, or none readable, or the model returns broken JSON: all 45 are kept in order; none
   → state `failed` with `"I couldn't find any questions in that paper."`; broken → `failed` with a Retry, no half
   paper; the inbox is unchanged either way. (Task 1)
2. He closes the app mid-paper and comes back after the time is up, and the PC and iPad both look at once: the run is
   submitted exactly once, answers saved so far are marked, unanswered ones score 0 and say `not answered`. (Task 2)
3. One question's marking raises (model down) while others succeed: that one is `unmarked` with Retry, the total says
   `{score} / {marked max} marked, {k} still to mark`. (Task 2)
4. A subject with no topics touched at all, or a topic with only draft cards: every topic still appears, `never touched`. (Task 4)
5. A teacher mark of 18 out of 0, or 25 out of 20: 0 is refused with the existing message, 25 is clamped to 20 both in
   the database and in what the route returns. (Task 5)

---

### Task 1: The paper bank and paper import

**Files:**
- Create: `cyph/core/exams.py`, `cyph/core/exam_api.py` (`add_exam_routes(app, d, auth, changed)`)
- Modify: `cyph/core/study.py` (tables, `StudyService.exams`), `cyph/core/session.py` (`save_questions(..., limit: int = 20)`),
  `cyph/core/app.py` (call `add_exam_routes` right after `add_study_routes`; `UPLOAD_PATHS` adds `"/study/booklets"`, `"/study/runs/"`)
- Test: `tests/test_core_exams.py` (new; `ExamBase` without test methods, `PaperAI` fake)

**Interfaces:**
- Produces:
  - Tables: `papers(id TEXT PRIMARY KEY, subject_id TEXT, paper_file TEXT, scheme_file TEXT, title TEXT, kind TEXT, year INTEGER, school TEXT, minutes INTEGER, total INTEGER, state TEXT, error TEXT, created TEXT)`
    (`state` in `new | reading | ready | failed`); `paper_questions(paper_id TEXT, n INTEGER, question_id TEXT, PRIMARY KEY(paper_id, n))`.
  - `PAPER_MAX = 60`, `PAPER_FILE_MAX = 20 * 1024 * 1024`, `PAPER_KINDS = ("tys", "prelim", "school", "other")`,
    `PAPER_PROMPT` starting `"Copy every question printed in this exam paper"` asking for
    `{"questions": [QUESTION_SHAPE...], "total": marks printed on the cover or null}` and, when a scheme file is
    attached, the scheme points per question.
  - `Exams.add_paper(subject_ref: str, title: str, kind: str, year: int | None, school: str, minutes: int, paper: dict) -> dict`
    — `paper` is `{"name", "mime", "data": bytes}` (PDF or image, ≤ `PAPER_FILE_MAX` else `StudyError("Papers up to 20 MB", 422)`);
    stores the file; state `new`; no `sources` row.
  - `Exams.set_scheme(pid: str, scheme: dict) -> dict` — same limits; only in state `new` or `failed`.
  - `Exams.read(pid: str) -> dict` — state `reading`; queues `_read(pid)` on `svc._pool` (inline when
    `svc.background` is False).
  - `Exams._read(pid: str) -> None` — one model call with the paper (and scheme) parts;
    `save_questions(st, {"id": None, "subject_id", "file_id": paper_file, "title"}, raw, None, meta, data, origin="paper", limit=PAPER_MAX)`
    (questions filed to topics as a normal import files them); `paper_questions` numbered 1..n in the model's order;
    `total` = printed total or the sum of marks; state `ready`. No questions → `failed` with
    `"I couldn't find any questions in that paper."`; exception or broken JSON → `failed` with
    `"I couldn't read that paper. Try again?"` and no questions kept (insert inside one transaction).
  - `Exams.papers(subject_id: str | None = None) -> list[dict]` (`{"id", "title", "kind", "year", "school", "minutes", "total", "state", "error", "questions": n, "best": best run % or None}`),
    `Exams.paper(pid) -> dict` (with `questions` in order, text, marks, figure), `Exams.retry(pid)` (= `read` from `failed`),
    `Exams.remove(pid)` — deletes its runs, `run_answers` (and their picture files), `paper_questions`, the questions
    it made (the way `StudyStore.drop_made` removes questions; attempts stay, so mastery history is kept), the paper
    and scheme files, and the `papers` row.
  - Routes: `GET /study/papers`, `POST /study/papers` (`PaperAddIn {subject, title, kind, year?, school = "", minutes (10..300), paper: {name, mime, data(base64)}}`),
    `POST /study/papers/{pid}/scheme` (`{scheme: {name, mime, data}}`), `POST /study/papers/{pid}/read`,
    `GET /study/papers/{pid}`, `POST /study/papers/{pid}/retry`, `DELETE /study/papers/{pid}`. The existing
    `POST /study/papers/mark` stays as it is (its path is matched first; `pid` never equals `"mark"` because ids start `pp_`).
- [ ] **Step 1: Write the failing tests**: a `PaperAI` returning 45 questions → `papers(...)[0]["questions"] == 45`
  and `paper_questions` numbers 1..45 in order; the same AI on a normal `import_source` still keeps 20; `[]` → state
  `failed` and the error text above; `"{bad"` → `failed`, `SELECT COUNT(*) FROM questions` unchanged;
  `svc.inbox_view()` is identical before and after an `add_paper` + `read`, and after `StudyService` is restarted on
  the same folder while a paper is `reading` (it becomes `failed` with the error `"interrupted, try again"` and a
  Retry, and is not shown in the inbox); `kind="exam"` → 422; a 21 MB paper through `Exams.add_paper` → 422 `"Papers up to 20 MB"`; the
  same through the route with a 21 MB file (28 MB body) also → 422 (under `MAX_UPLOAD`); a scheme with the
  paper reaches the prompt as a second part; `remove` leaves no `paper_questions`, runs or files of that paper;
  401 for each route.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_exams.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified, including the startup sweep line for `papers` beside the existing one for
  `sources` in `StudyStore.__init__`.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: a past-paper bank that keeps every question`.

### Task 2: Timed runs, marked per question

**Files:**
- Modify: `cyph/core/exams.py`, `cyph/core/exam_api.py`, `cyph/core/study.py` (tables)
- Test: `tests/test_core_exams.py` (`TestRuns(ExamBase)`)

**Interfaces:**
- Produces:
  - Tables: `paper_runs(id TEXT PRIMARY KEY, paper_id TEXT, device TEXT, started TEXT, ends TEXT, submitted TEXT, state TEXT)`
    (`state` in `running | marking | done`); `run_answers(run_id TEXT, n INTEGER, answer TEXT, images TEXT, state TEXT, result TEXT, PRIMARY KEY(run_id, n))`
    (`images` = file ids; `state` in `saved | marked | unmarked | blank`).
  - `GRACE_S = 60`; `Exams.start(pid: str, device: str, clock=None) -> dict` (one running run per paper; a second
    start returns it); `Exams.save(rid: str, n: int, answer: str, images: list[dict]) -> dict` (stores pictures with
    `put_file`, ≤ 4 per question via `pics()`; after `ends + GRACE_S` → 409 `"Time's up."`); `Exams.submit(rid: str) -> dict`;
    `Exams.view(rid: str, clock=None) -> dict` → `{"id", "paper", "state", "ends", "left_s", "answers": [{"n", "state", "result"?}], "score", "max", "pending", "marked", "of"}`
    — a `running` run past `ends + GRACE_S` is submitted by this call. `marked`/`of` count questions finished so far
    while `state == "marking"`.
  - `submit` claims the run with `UPDATE paper_runs SET state='marking', submitted=? WHERE id=? AND state='running'`
    and marks only when `rowcount == 1`; otherwise it returns `view(rid)`. Marking runs on the pool: a blank answer →
    `blank` with result `{"score": 0, "max": marks, "headline": "not answered"}` and **no attempt** (Ruling 3: its topic
    flagged once per run); otherwise `Engine._mark_full(q, topic, answer, images, 0)`; an exception → `unmarked`. When
    every question is finished the run is `done`. `score` sums `marked` + `blank`; `max` sums the same; `pending`
    counts `unmarked`. `Exams.remark(rid: str, n: int)` retries one `unmarked` question.
  - Routes: `POST /study/papers/{pid}/runs`, `GET /study/runs/{rid}`, `PUT /study/runs/{rid}/answers/{n}`
    (`RunAnswerIn {answer: str = "", images: list[dict] = []}`), `POST /study/runs/{rid}/submit`,
    `POST /study/runs/{rid}/answers/{n}/remark`.
- [ ] **Step 1: Write the failing tests** with a 3-question paper and a frozen clock: save on Q1 and Q2, none on Q3,
  submit → Q3 `blank` and no attempt for Q3's question, its topic flagged once; `score`/`max` from the fake marks;
  `run_answers` Q1 result has a `dissect` key when wrong; a save at `ends + 61 s` → 409 `"Time's up."`; `view` at
  `ends + 61 s` on a running run returns state `done` (background off) with the saved answers marked; two threads
  calling `submit` (with a marking AI that sleeps 50 ms) give exactly one attempt per answered question and one set of
  model calls; a marking AI that raises on Q2 only → Q2 `unmarked`, `pending == 1`, `max` excludes Q2; `remark` with a
  working AI then marks it; during `running`, `view` contains no `result` keys (no feedback under exam conditions);
  401 for each route.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: timed papers, marked per question with dissection`.

### Task 3: Data booklet / formula sheet per subject

**Files:**
- Modify: `cyph/core/exams.py`, `cyph/core/exam_api.py`, `cyph/core/session.py` (`_mark_full` prompt line),
  `cyph/core/study.py` (table)
- Test: `tests/test_core_exams.py` (`TestBooklet(ExamBase)`)

**Interfaces:**
- Produces: table `booklets(subject_id TEXT PRIMARY KEY, file_id TEXT, title TEXT, items TEXT, state TEXT, updated TEXT)`;
  `BOOKLET_PROMPT` starting `"List every formula, constant and table in this data booklet"` → `{"items": [str ≤ 120]}` (≤ 80 kept);
  `Exams.set_booklet(subject_ref, title, file: dict) -> dict` (≤ 20 MB, replaces the old file),
  `Exams.booklet(subject_id) -> dict | None`, `Exams.booklet_line(subject_id) -> str` (`""` without a ready booklet,
  else `"Given in his data booklet (do not take marks off for not memorising these): " + "; ".join(items)[:1500]`).
  `_mark_full` adds `booklet_line` to its prompt when non-empty. Routes `GET/PUT /study/booklets/{subject}`;
  `GET /study/booklets/{subject}/file` streams the file for the paper screen's "Booklet" button.
- [ ] **Step 1: Write the failing tests**: with a Physics booklet ready, a Physics `_mark_full` prompt contains the
  line and a Chemistry one does not; a broken booklet reply → state `failed` and `booklet_line == ""`; 401s.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: marking knows what is in his data booklet`.

### Task 4: The coverage map

**Files:**
- Modify: `cyph/core/session.py` (`Engine.coverage`), `cyph/core/exam_api.py` (`GET /study/coverage`)
- Test: `tests/test_core_exams.py` (`TestCoverage(ExamBase)`)

**Interfaces:**
- Produces: `Engine.coverage(subject_id: str | None = None) -> list[dict]` →
  `[{"id", "name", "color", "topics": [{"id", "name", "code", "label", "score", "touched": bool, "last": iso | None}], "never": int}]`.
  Topics are every topic of the subject (syllabus order by `code`, `unfiled` left out); `label`/`score` from
  `Engine.strength`; `touched` is true when the topic has any attempt with `kind != 'recall'`, any review of an
  approved card, or any Phase 2 plan 1 `page_checks` row in state `done`; `last` the latest of those.
- [ ] **Step 1: Write the failing tests**: a fresh store gives every Chemistry syllabus topic with `touched False` and
  `never == len(topics)`; one review on an approved card of "The mole" makes only that topic touched with `last` set;
  a draft card alone does not; an attempt row with `kind 'recall'` alone does not; 401 for the route.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: a coverage map where never touched is plain`.

### Task 5: Teacher and test marks over time

**Files:**
- Modify: `cyph/core/session.py` (`Engine.marks`; `Engine.teacher_mark` returns the clamped score), `cyph/core/exam_api.py`
- Test: `tests/test_core_exams.py` (`TestMarks(ExamBase)`)

**Interfaces:**
- Produces: `Engine.marks(subject_id: str | None = None) -> list[dict]` → oldest first
  `[{"at", "subject", "topic", "what", "score", "max", "pct", "kind": "teacher" | "paper"}]` from `teacher` attempts
  and finished paper runs (one row per run, `what` = paper title, `pct` of the marked max). `teacher_mark` keeps its
  clamp and refusal and now returns the stored (clamped) `score`. Routes `GET /study/marks?subject=` and
  `POST /study/marks` (`MarkIn {subject, topic = "", score, max, what = ""}` → `Engine.teacher_mark`).
- [ ] **Step 1: Write the failing tests**: two teacher marks and one finished run come back in date order with the
  right `pct`; `POST /study/marks` with `score=25, max=20` returns `score == 20` (fails today: the return is unclamped)
  and `marks()` shows 20; 401s. (The `max=0` refusal already exists and is tested in `test_core_session`; not repeated.)
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: his real marks over time`.

### Task 6: PC clients: past papers, the timed run, coverage and marks

**Files:**
- Create: `app/src/pages/study/Papers.tsx`, `app/src/pages/study/PaperRun.tsx`, `app/src/study3/Coverage.tsx`,
  `app/src/study3/RealMarks.tsx`, `app/src/lib/exam.ts`, `app/src/lib/exam.test.ts`
- Modify: `app/src/lib/types.ts`, `app/src/lib/api.ts`, `app/src/lib/resources.ts`, `app/src/pages/study/StudyPC.tsx`
  (Questions place: "Past papers" entry; Weak spots: coverage and real marks under the rows)

**Interfaces:**
- Produces in `exam.ts` (pure): `clock(leftS: number): string` (`"1:05:09"`, `"4:59"`, `"0:00"` for negatives);
  `runLine(v: RunView): string` (`"Marking… 3 of 12 done"`, `"{score} / {max}"`, or `"{score} / {max} marked, {k} still to mark"`);
  `coverageChip(t): { text: string; cls: "new" | "weak" | "okay" | "solid" | "never" }`;
  `shouldSubmit(leftS: number, state: string, sent: boolean): boolean` (true once when `leftS <= 0` and `running`).
- Screens: Papers list (add a paper: title, kind, year, school, minutes, paper file, optional scheme file; the three
  requests in order with one progress line); PaperRun on the PC: header `Question {n} of {of}` with the dashes and the
  clock, the answer card typed (or "on iPad" when he runs it there), answers saved on blur and every 20 s, "Booklet"
  button when one exists, **Submit paper** with a confirm, auto-submit via `shouldSubmit`; results: `runLine`, per
  question score, the plan 2 `Dissection` for wrong ones, Retry on `unmarked`; Cyph's line only after submit. Weak
  spots: `Coverage` (subject rows with topic chips, `never touched` dashed) and `RealMarks` (list with a small line of
  percentages and an **Add a teacher's mark** form).
- [ ] **Step 1: Write the failing tests** in `exam.test.ts` for `clock`, `runLine` (all three forms), `coverageChip`
  (`touched: false` → `{text: "never touched", cls: "never"}`) and `shouldSubmit` (true at 0 once, false when already sent or not running).
- [ ] **Step 2: Run** `npx vitest run src/lib/exam.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the screens with the components named in the Mockups section.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `pc: past papers, timed runs, the coverage map and his real marks`.

### Task 7: iPad timed paper

**Files:**
- Create: `app/src/ipad/study/PaperRunIPad.tsx`
- Modify: `app/src/ipad/study/Study.tsx` (a "Papers" entry listing ready papers and starting `PaperRunIPad`)

**Interfaces:**
- Consumes: Task 6's `exam.ts` and api.
- Produces: `PaperRunIPad({ pid })`: the iPad `Session.tsx` question layout, one `InkPad` per question (its JPEG and
  any photos saved with `PUT .../answers/{n}` when he moves to another question and every 20 s), the clock, the
  booklet, Submit with a confirm, auto-submit via `shouldSubmit`, then the same results list as the PC.
- [ ] **Step 1: Write the failing test**: export `padSaveDue(lastSave: number, now: number, dirty: boolean): boolean`
  (true when dirty and ≥ 20 s since the last save) and test it in `app/src/ipad/study/paperRun.test.ts`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `ipad: timed past papers by hand`.

## Closing checks

- [ ] Full Python command (KNOWN-K environment failures excluded) and the three front-end checks: green.
- [ ] Every new route is in a 401 test.
- [ ] `git grep -n "kind.*paper" cyph/core/study.py` shows no `sources` row of kind `paper`.
- [ ] Deploying and rebuilding the apps are separate requests; this plan ends at a green branch.
