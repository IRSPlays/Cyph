# Study v3 Phase 3, plan 4: Audio run-throughs with spoken recall Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone (for the bus), a spoken run-through of one topic, under 5 minutes, that always ends with a
spoken recall question he answers by voice, and Cyph says whether he got it.

**Architecture:** A new `cyph/core/runthrough.py` (`RunThroughs`, owned by `StudyService`) writes the script from his
own material only (notes, slides through Phase 2 plan 1's `NotesCheck.points`, approved cards), cut in code to the
word budget; the recall question is picked in code from the topic's points or approved cards, never invented; his
spoken answer (phone mic → existing `/voice/stt`) is judged by the model against that point's text. Results live in
the `runthroughs` table only (no `attempts` row). The phone plays the script with the existing streamed TTS
`say()`/`SpeechQueue` and records with the existing native mic bridge.

**Tech Stack:** Python 3 / FastAPI / SQLite / Gemini (existing `svc.ai.generate`); React + TypeScript (phone),
`lib/voiceOut.ts`, `lib/phoneVoice.ts`, Android `CyphNative` mic; vitest; unittest.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` §5 Phase 3 item 5, 3.13, and the table line
"Audio overviews are passive → End every run-through with recall".

**Mockups:** none approved for run-throughs. The phone screen reuses the phone card layout of `shots/d-phones.png`
as built in `app/src/phone/StudyCards.tsx` (`Bar`, `CyphSays layout="line"`, the progress dots, `pbtn` buttons) and the
phone Study list of `d-phones`. Nothing from `v3-phones.png` or `devices-v1.html`.

**Depends on:** Phase 2 plan 1 (`svc.checks.points(topic_id)` → `[{i (1-based), point, slide, front, back}]`); Phase 3
plan 1's `cyph/core/quiet.py` (`in_class`, `QUIET`). Nothing else from the other Phase 3 plans.

## Rulings

1. Recall results are stored only in the `runthroughs` table (`got`, `answered`), never in `attempts`: the slip
   counts, lesson triggers, tutor context and coverage that read `attempts` without a kind filter are untouched.
2. "His material" means: notes filed to the topic, slide `sources` filed to the topic, approved cards of the topic.
   `points()` is called only when notes or slides exist (with neither, it would build points from the syllabus name,
   which is not his material). With approved cards only, the script and the recall come from the cards.
3. The recall ask for a point is `f"Now you: what do you know about {point}?"`; for a card, `f"Now you: {front}"`.
4. Quiet in class is enforced by the server (`make` → 409 `QUIET`, no model call) and shown by the phone.

## Global Constraints

- Under 5 minutes: the script is at most `WORDS = 600` words (about 4 minutes at 150 words a minute); code cuts at the
  last full sentence within the budget, or hard at 600 words when there is none.
- It always ends with recall: the last spoken line is the recall question, and the screen does not show "Done" until
  he has answered or tapped "Skip".
- The recall question comes from code: the first topic point (by 1-based `i`) not recalled (`got = 1`) in a
  run-through in the last 7 days, else an approved card of the topic due soonest. Nothing of his on the topic → 409
  `"I need your notes or cards on this topic first."` before any model call.
- Facts only from his material (Ruling 2); the prompt says so; a reply with no script → 502.
- A miss flags the topic once per day (`Engine.flag_topic(tid, "missed in a run-through")`); mastery is unchanged.
- The judge returns `got: true | false | null`; `null`, broken JSON or an exception → `StudyError("I couldn't judge that one. Say it again?", 502)`,
  nothing stored, nothing flagged.
- Every new route `Depends(auth)`, 401-tested. Secrets, git, test commands (including the KNOWN-K list), "no
  inherited test methods": as in plan 1 (`2026-12-14-study-p3-boards.md`).

## Review Focus

1. The model writes 1500 words, or no full stop within 600 words: the script is cut to ≤ 600 words (at the last
   sentence end when there is one) and still ends with the recall question. (Task 1)
2. STT returns empty text or "uh": the phone says `"I didn't catch that. Try again?"` and does not call the judge. (Task 2)
3. The judge model is down or says `null`: nothing stored, the topic not flagged, he can answer again. (Task 1)
4. The phone loses the server mid-script: playback of queued sentences finishes, then the screen says the link is
   down with a Retry instead of hanging on the recall. (Task 2)
5. A topic with only slides: the script uses the points; only approved cards: the cards; nothing → the 409 above, no
   model call; during class → 409 `QUIET`, no model call. (Task 1)

---

### Task 1: `RunThroughs`: the script, the recall pick, the judge

**Files:**
- Create: `cyph/core/runthrough.py`, `cyph/core/listen_api.py` (`add_listen_routes(app, d, auth)`, called from
  `app.py` right after `add_study_routes`)
- Modify: `cyph/core/study.py` (table `runthroughs(id TEXT PRIMARY KEY, topic_id TEXT, script TEXT, recall TEXT, created TEXT, answered TEXT, got INTEGER)`,
  `StudyService.runs = RunThroughs(self)`), `cyph/core/app.py` (the one call)
- Test: `tests/test_core_runthrough.py` (new; `RunBase` without test methods, `ListenAI` fake; seeds topic "Ionic
  bonding" with a note and cached points `[{"i": 1, "point": "Ions in a lattice", …}, {"i": 2, "point": "Strong electrostatic forces", …}]`,
  a cards-only topic, and an empty topic)

**Interfaces:**
- Produces:
  - `WORDS = 600`; `cut(text: str, words: int = WORDS) -> str` (pure).
  - `SCRIPT_ASK` starting `"Write a spoken run-through of this topic for a student on a bus"` → `{"script": str}`.
  - `JUDGE_ASK` starting `"Did he recall this point?"` → `{"got": bool | null, "missing": str}`.
  - `has_material(svc, topic_id) -> dict` → `{"notes": int, "slides": int, "cards": int}` (pure SQL, no model).
  - `RunThroughs.make(topic_id: str) -> dict` → `{"id", "topic", "sentences": [str], "recall": {"kind": "point" | "card", "ref", "ask"}, "minutes": float}`.
    Order: in class → `StudyError(QUIET, 409)`; `has_material` all zero → 409 above; then `points()` (only with notes
    or slides) and the script call. `sentences` = `cut(script)` split on sentence ends, then the recall `ask` as the
    last item. `ref` is the point's 1-based `i` or the card id.
  - `RunThroughs.answer(rid: str, text: str) -> dict` → `{"got": bool, "say": str}`. `text` stripped; under 3
    characters → `StudyError("I didn't catch that. Try again?", 400)` with no model call. Judge `true` → say
    `"Yes! That's it."`; `false` → `f"Not quite. {missing}"` and the topic flagged once per day; `null`, broken or
    raising → 502 as in Global Constraints. Stores `got` and `answered` on the `runthroughs` row only.
  - Routes: `POST /study/runthroughs` `{topic}` (id), `POST /study/runthroughs/{rid}/answer` `{text: str (≤ 2000)}`.
- [ ] **Step 1: Write the failing tests**:

```python
def test_cut(self):
    self.assertEqual(len(cut("Word. " * 1000).split()), 600)
    self.assertTrue(cut("a " * 700).strip().endswith("a"))
    self.assertEqual(len(cut("a " * 700).split()), 600)
    text = "a " * 589 + "end. " + "b " * 100
    self.assertTrue(cut(text).endswith("end."))

def test_script_ends_with_recall(self):
    got = self.svc.runs.make(self.tid)
    self.assertTrue(got["sentences"][-1].startswith("Now you:"))
    self.assertLessEqual(sum(len(s.split()) for s in got["sentences"][:-1]), 600)

def test_recall_from_code(self):
    got = self.svc.runs.make(self.tid)
    self.assertEqual(got["recall"], {"kind": "point", "ref": 1, "ask": "Now you: what do you know about Ions in a lattice?"})

def test_next_point_after_a_recall(self):
    rid = self.svc.runs.make(self.tid)["id"]
    self.ai.judge = json.dumps({"got": True, "missing": ""})
    self.svc.runs.answer(rid, "the ions sit in a lattice")
    self.assertEqual(self.svc.runs.make(self.tid)["recall"]["ref"], 2)

def test_nothing_to_go_on(self):
    with self.assertRaises(StudyError) as e:
        self.svc.runs.make(self.empty_tid)
    self.assertEqual((e.exception.code, str(e.exception), self.ai.calls),
                     (409, "I need your notes or cards on this topic first.", []))

def test_cards_only_never_asks_for_points(self):
    got = self.svc.runs.make(self.cards_tid)
    self.assertEqual(got["recall"]["kind"], "card")
    self.assertFalse(any("points" in c for c in self.ai.calls))

def test_quiet_in_class(self):
    with patch("cyph.core.runthrough.in_class", return_value=True), self.assertRaises(StudyError) as e:
        self.svc.runs.make(self.tid)
    self.assertEqual((e.exception.code, str(e.exception), self.ai.calls), (409, "Quiet in class. I'll check after school.", []))

def test_judge_down_or_unsure_stores_nothing(self):
    rid = self.svc.runs.make(self.tid)["id"]
    for reply in ("{broken", json.dumps({"got": None, "missing": ""})):
        self.ai.judge = reply
        with self.assertRaises(StudyError) as e:
            self.svc.runs.answer(rid, "the ions are in a lattice")
        self.assertEqual(e.exception.code, 502)
    self.assertIsNone(self.store.one("SELECT got FROM runthroughs WHERE id=?", (rid,))["got"])
    self.assertEqual(self.svc.engine.flags(), [])

def test_miss_flags_once_and_writes_no_attempt(self):
    before = (self.svc.engine.strength(self.tid), self.store.one("SELECT COUNT(*) n FROM attempts")["n"])
    rid = self.svc.runs.make(self.tid)["id"]
    self.ai.judge = json.dumps({"got": False, "missing": "They are held by strong forces."})
    self.assertEqual(self.svc.runs.answer(rid, "something about ions"),
                     {"got": False, "say": "Not quite. They are held by strong forces."})
    self.assertEqual((self.svc.engine.strength(self.tid), self.store.one("SELECT COUNT(*) n FROM attempts")["n"]), before)
    self.assertEqual(len(self.svc.engine.flags()), 1)
```

  Plus: `"uh"` → 400 with no model call; 401 for both routes.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_runthrough.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified (`runthrough.py` imports `from .quiet import QUIET, in_class`).
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: spoken run-throughs that end with a recall question`.

### Task 2: The phone run-through screen

**Files:**
- Create: `app/src/phone/Listen.tsx`, `app/src/lib/listen.ts`, `app/src/lib/listen.test.ts`
- Modify: `app/src/lib/phoneVoice.ts` (export `recordOnce(): Promise<string>` — the mic-to-text part of
  `usePhoneTalk.finish`, shared by both; `usePhoneTalk` calls it), `app/src/phone/Study.tsx` (a **Listen** button on
  each topic row, and "Listen on the bus" on the subject screen), `app/src/lib/api.ts`, `app/src/lib/types.ts`

**Interfaces:**
- Produces:
  - `listen.ts` (pure): `listenPhase(s: { played: number; total: number; answered: boolean; heard: string | null; error: string }): "playing" | "ask" | "hearing" | "result" | "down"`;
    `progress(played: number, total: number): string` (`"2 of 14"`); `usable(text: string): boolean` (≥ 3 characters after trim, and not only `uh|um|er|hmm`).
  - `Listen({ topicId })`: `Bar` with the topic, `CyphSays layout="line"`, the sentence dots, plays `sentences` through
    one `SpeechQueue` (`say()` per sentence in order), then shows **Hold to answer** (native mic via `recordOnce`),
    posts the text when `usable` (else says `"I didn't catch that. Try again?"`), shows the result with replies
    **Another topic** / **Again**; **Skip** on the recall stores nothing. A failed `make` or `answer` shows `Failed`
    with Retry; a 409 shows its line (the `QUIET` line in class, no playback).
- [ ] **Step 1: Write the failing tests** in `listen.test.ts`: `listenPhase` for each phase (all sentences played and
  not answered → `"ask"`; an `error` → `"down"`), `progress(2, 14) === "2 of 14"`, `usable("uh") === false`, `usable("ions") === true`.
- [ ] **Step 2: Run** `npx vitest run src/lib/listen.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the screen and the `recordOnce` extraction (behaviour of `usePhoneTalk` unchanged).
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `phone: listen to a topic on the bus, then say it back`.

## Closing checks

- [ ] Full Python command (KNOWN-K environment failures excluded) and the three front-end checks: green.
- [ ] `git grep -n "recall" cyph/core/runthrough.py | grep -i attempts` prints nothing (no recall attempts).
- [ ] Every new route is in a 401 test.
- [ ] Rebuilding the APK is a separate request; this plan ends at a green branch.
