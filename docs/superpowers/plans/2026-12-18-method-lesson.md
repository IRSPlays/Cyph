# Show me the method: build plan

Spec: `docs/superpowers/specs/2026-12-18-method-lesson-design.md`. Approved look: `docs/mockups/study3/method-lesson-ipad.html` and `method-lesson-subjects.html`.

Rules for every task: write the test first and watch it fail; commit as IRSPlays with no co-author; stage files by name. Ask before deploying.

## Phase 1: server core
1. `cyph/core/method.py` `clean_method(obj, question) -> dict | None, problems: list[str]`.
   - Steps: 2–5.
   - Pen actions `write`, `mark`, `link`, `dim`, `show`.
   - Every mark or link `part` must be found in its line; maths parts must have balanced braces.
   - Line ids must be unique, and lines must be written before they are marked.
   - The answer and chips are cleaned.
   - Returns the problems as plain sentences for the repair round.
2. `cyph/core/method_figs.py`: one cleaner per figure kind. Each computes or checks its numbers:
   - graph: sampled from the expression by the existing safe sampler;
   - cross: the factors expand back to the question's quadratic;
   - forces: the resultant is the vector sum;
   - flow: nodes and hops;
   - the other kinds as built.

   Unknown kinds fall back to `drawing`, a cleaned SVG built from an allowlist of shapes and text.
3. `cyph/core/method_recipes.py`:
   - about 40 recipes, each with `id, subjects, topics, when, steps, figure, marks, slip, example`;
   - `candidates(subject, topic, question)` narrows the list to a few.
4. `StudyService.method(question_id | text, message, history)`:
   - builds the prompt (question, model answer and mark scheme, chapter note excerpt, subject rules, his attempt, chosen recipe, format rules);
   - one Ember call, a check, one repair round, otherwise text only;
   - Cyph decides when showing helps (`lesson: null` is allowed).
5. API: `POST /study/method` carrying the session step. The daily-questions Ask Cyph uses it.

## Phase 2: app
6. `app/src/ipad/study/method/`:
   - a pure board model (which lines and marks are shown at step k), unit tested;
   - the player (pinned question, board, figure, subtitles, controls, step bar, grow and shrink from the tab);
   - one figure component per kind;
   - KaTeX `\htmlId` marks.
7. Cyph's voice via `say()`, with mute. The step length is the longer of the speech and a reading time.
8. Wired into Session.tsx (daily questions only). The other places keep the old lessons.

## Phase 3: proving Ember
9. `tools/method_bank.py`:
   - about 40 questions (his own from the study database copy, plus typical ones), at least one per recipe;
   - runs Ember on each and scores it (valid first try, valid after repair, answer matches, every mark found, figure valid);
   - writes `bank-report.html`, which plays every lesson with the real player.
10. Tune the recipes until every lesson is playable and at least 9 in 10 are right on the first try.

## Phase 4: feedback and scheduling
11. "This didn't help" button with his reason: saved, and added to the bank file.
12. A daily question whose lesson showed the answer is marked "needed help" and comes back sooner.

## Phase 5: ship
13. Full suite, app tests, click-through, build. Ask before deploying.
