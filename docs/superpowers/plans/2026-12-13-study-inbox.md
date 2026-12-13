# Study Inbox (Phase 1, plan B of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The inbox takes PDF, images, text and PowerPoint. Haziq picks the subject (and optionally a syllabus topic) for every file, files are read one at a time, and each ends with a receipt of what Cyph made.

**Architecture:**
- A new pure module `cyph/core/pptx_read.py` turns a .pptx into slide text, speaker notes, embedded pictures and a list of what it could not read.
- `StudyService.import_source` no longer auto-files. A file uploaded without a subject waits as `status='waiting'` until he files it.
- An inbox view returns the one current file card plus the queue length, and a source is marked `reviewed` when he finishes its triage.

**Tech Stack:** Python, FastAPI, python-pptx (already installed on the PC, must be added to `requirements-server.txt` and installed on the server), SQLite.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` (section 3.11; phase 1 item 2)

**Depends on:** plan A, Task 3 (`StudyStore.topic`, `file_topic`, syllabus codes) and Task 6 (cards are drafts, `drafts()`).

## Global Constraints

- Commit messages carry **no co-author line**. Stage files one at a time, never `git add -A`. Never stage `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`, `tests/test_voice_host.py`.
- "He picks the subject ... No auto-file." No code path may guess a subject from the model's answer any more.
- "Many files: one at a time." The server keeps the queue, so the PC, phone and iPad see the same current file.
- PPTX MIME: `application/vnd.openxmlformats-officedocument.presentationml.presentation`. The 25 MB `MAX_FILE` limit still applies.
- No secrets in logs. A failed import shows its error on the source; the file's contents are never logged.
- Deploy note for Haziq: the server needs `pip install python-pptx` in its venv. Haziq runs that himself on the server; never type his password.

## Review Focus

1. **Corrupt or renamed file** (a .pptx that is really a PDF, or a truncated zip). Expect the source to go `failed` with "that PowerPoint could not be opened", never to stay `processing`. Test: `test_corrupt_pptx_fails_cleanly` (Task 1).
2. **A deck that is all pictures** (no text). Expect the pictures sent to the model as image parts, the source to read normally, and `missing` empty. Test: `test_picture_only_deck_sends_images` (Task 1).
3. **Charts and SmartArt** that python-pptx cannot turn into an image. Expect them listed per slide in the receipt ("Slide 3: a chart I could not read"). Test: `test_charts_are_noted` (Task 1).
4. **Two devices filing the same waiting file at once.** Expect the second to get 409 "already filed", with only one read started. Test: `test_file_twice_is_409` (Task 2).
5. **Retry of a failed file.** Expect it to keep his chosen subject and topic, never to re-ask or re-guess. Test: `test_retry_keeps_his_choice` (Task 2).

---

### Task 1: Read PowerPoint files

**Files:**
- Create: `cyph/core/pptx_read.py`
- Modify: `requirements-server.txt` (add `python-pptx`)
- Modify: `cyph/core/study.py` (`MIME_OK` adds PPTX; `_process` uses `read_pptx` for that MIME; the source kind is `"slides"`)
- Test: `tests/test_core_pptx.py`

**Interfaces:**
- Produces:
  - `PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"`
  - `read_pptx(data: bytes, max_images: int = 8) -> {"text": str, "images": list[{"mime": str, "data": bytes}], "missing": list[str], "slides": int}`. Text has one block per slide: `"Slide N: <title>\n<body text>\nNotes: <speaker notes>"`, where body text includes table cells. Images are embedded pictures in slide order, PNG/JPEG only, up to `max_images`. `missing` has entries like `"Slide 3: a chart I could not read"` for chart, SmartArt (graphic frames that are not tables) and OLE shapes.
  - Raises `StudyError("that PowerPoint could not be opened")` on any parse failure.
  - Inside `_process`: for slides, `parts = images`, the prompt carries `text`, and `missing` is saved with `st.set_output(sid, "missing", json.dumps(missing))`.

- [ ] **Step 1: Write the failing tests** (build decks in the test with python-pptx; nothing binary is committed)

```python
def deck(**kw) -> bytes: ...   # helper: Presentation(); add slides with title/body/notes/picture/chart per kw; save to BytesIO
def test_text_and_notes(self):
    got = read_pptx(deck(slides=[("Moles", "n = m/M", "say: practise 3")]))
    self.assertIn("Slide 1: Moles", got["text"]); self.assertIn("Notes: say: practise 3", got["text"]); self.assertEqual(got["slides"], 1)
def test_picture_only_deck_sends_images(self):
    got = read_pptx(deck(pictures=2)); self.assertEqual(len(got["images"]), 2); self.assertEqual(got["missing"], [])
def test_charts_are_noted(self):
    self.assertEqual(read_pptx(deck(chart_on=3))["missing"], ["Slide 3: a chart I could not read"])
def test_corrupt_pptx_fails_cleanly(self):
    with self.assertRaises(StudyError): read_pptx(b"%PDF-1.4 not a deck")
def test_import_reads_a_deck_into_drafts(self): ...   # StudyService(background=False).import_source(chem, "L1", PPTX, deck(...)) -> status ready, kind "slides", FakeAI got the slide text in its prompt
def test_corrupt_deck_source_is_failed_not_processing(self): ...
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_pptx.py -q`
Expected: FAIL with `ModuleNotFoundError: cyph.core.pptx_read`

- [ ] **Step 3: Implement `read_pptx`**

Use `pptx.Presentation(io.BytesIO(data))` and walk `slide.shapes` recursively, entering group shapes. Detect pictures with `shape.shape_type == MSO_SHAPE_TYPE.PICTURE` and read their bytes from `shape.image.blob` / `content_type`. Read speaker notes from `slide.has_notes_slide and slide.notes_slide.notes_text_frame.text`.

- [ ] **Step 4: Run the tests**

Run: `python -m pytest tests/test_core_pptx.py tests/test_core_study.py -q`
Expected: all pass except the known Windows tempfile failure

- [ ] **Step 5: Commit**

```bash
git add cyph/core/pptx_read.py requirements-server.txt cyph/core/study.py tests/test_core_pptx.py
git commit -m "study: inbox reads PowerPoint (slide text, speaker notes, pictures; charts noted)"
```

---

### Task 2: He files every file; one at a time; receipt

**Files:**
- Modify: `cyph/core/study.py`:
  - `import_source` drops the guess and puts the file in the queue
  - `_process` takes the topic he chose
  - new `file_source`, `inbox_view`, `finish_source`
  - source migration: add `topic_id TEXT DEFAULT ''` and `reviewed INTEGER DEFAULT 0`
- Modify: `cyph/core/session.py` (`inbox()` rows add `reviewed`, `topic_id` and `missing`)
- Modify: `cyph/core/study_api.py` (`InboxIn.subject` and `.topic` optional; new routes)
- Test: `tests/test_core_inbox.py`

**Interfaces:**
- Consumes: `StudyStore.topic` / syllabus topics (plan A Task 3), `StudyStore.drafts` (plan A Task 6).
- Produces:
  - Source statuses:
    - `waiting`: uploaded, no subject yet
    - `processing`
    - `ready`
    - `failed`
  - `StudyService.import_source(subject_ref, title, mime, data=None, text="", topic_id: str | None = None)`. With no subject the source is saved as `waiting` and nothing is read. With a subject it starts reading at once, keeping today's behaviour for the phone camera flow where the subject is picked first.
  - `StudyService.file_source(sid: str, subject_ref: str, topic_id: str | None = None) -> dict` (the source). It needs status `waiting`, otherwise `StudyError("already filed", 409)`. An unknown subject gives 422. A topic must belong to that subject, otherwise 422. It sets subject and topic, sets status `processing`, and starts the read.
  - `_process` forces a chosen `topic_id` onto the note and on every card or question it makes. The model's topic is ignored when he chose one. When he did not, model names go through `file_topic` (unknown names go to Unfiled).
  - `StudyService.inbox_view() -> {"current": dict | None, "queued": int, "done_today": int}`. `current` is the oldest source that is not reviewed and not deleted, in this order: a processing, ready or failed source first, then the oldest waiting one. `current` carries `id, title, kind, status, error, subject, subject_id, topic_id` and, once ready, `"receipt": {"summary": str, "drafts": int, "questions": int, "topic": str, "missing": [str]}`.
  - `StudyService.finish_source(sid: str) -> dict`: sets `reviewed=1` and returns the new `inbox_view()`. Draft cards from that source that he has not triaged stay in Drafts; nothing is auto-approved.
  - `retry()` keeps `subject_id` and `topic_id`.
  - Routes:
    - `GET /study/inbox/current` returns `inbox_view()`
    - `POST /study/sources/{rid}/file {subject, topic?}`
    - `POST /study/sources/{rid}/done`
    - `POST /study/inbox` accepts no subject

- [ ] **Step 1: Write the failing tests**

```python
def test_upload_without_subject_waits_and_reads_nothing(self):
    s = self.svc.import_source(None, "a.pdf", "application/pdf", b"%PDF-1.4 x")
    self.assertEqual(s["status"], "waiting"); self.assertEqual(self.ai.calls, [])
def test_never_guesses_a_subject(self): ...       # FakeAI says subject "Physics"; he files it under Chemistry -> stays Chemistry
def test_chosen_topic_is_forced(self): ...        # file_source(sid, "Chemistry", tid_of("Redox")) -> note + all drafts have topic_id == tid
def test_one_at_a_time(self):
    a = self.svc.import_source(None, "a.txt", "text/plain", text="one"); b = self.svc.import_source(None, "b.txt", "text/plain", text="two")
    v = self.svc.inbox_view(); self.assertEqual((v["current"]["id"], v["queued"]), (a["id"], 1))
    self.svc.file_source(a["id"], "Chemistry"); self.assertEqual(self.svc.inbox_view()["current"]["receipt"]["drafts"], 2)
    self.assertEqual(self.svc.finish_source(a["id"])["current"]["id"], b["id"])
def test_file_twice_is_409(self): ...
def test_topic_from_other_subject_is_422(self): ...
def test_retry_keeps_his_choice(self): ...        # FakeAI fails once -> failed; retry -> same subject_id/topic_id, ready
def test_routes(self): ...                        # TestClient: POST /study/inbox (no subject) -> waiting; GET /study/inbox/current; POST file; POST done
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_inbox.py -q`
Expected: FAIL (`import_source` raises or auto-files; `inbox_view` missing)

- [ ] **Step 3: Implement**

- **Delete the auto-file block** in `_process` (`study.py:1115-1120`: the "filed by what the material says, else the first subject" code). If `_process` meets a source with no subject, it sets the source `failed` with "pick a subject first". That is defensive only; `file_source` should make it unreachable.
- **The `waiting` → `processing` move** in `file_source` happens under `store.lock` with a status check, so the second caller gets 409.
- **The startup "interrupted" fixer** (`UPDATE sources SET status='failed' ... WHERE status='processing'`) must leave `waiting` sources alone.

- [ ] **Step 4: Run all server tests**

Run: `python -m pytest tests -q`
Expected: all pass except the known Windows tempfile failure. Update older inbox tests that expected auto-filing.

- [ ] **Step 5: Commit**

```bash
git add cyph/core/study.py cyph/core/session.py cyph/core/study_api.py tests/test_core_inbox.py tests/test_core_study.py
git commit -m "study: inbox files nothing by itself; he picks subject and topic; one file at a time with a receipt"
```
