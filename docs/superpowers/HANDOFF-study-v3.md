# Agent handoff: Cyph study system, branch `study-v3`

Written 2026-12-14. Read all of this before you touch anything. Then read the ledger of the plan you resume.

## 1. Where things are

- **Worktree:** `C:/Users/haziq/Documents/Cyph - The Furry Engineer/cyph/.worktrees/study-v3`
  - Branch: `study-v3`, 76 commits ahead of `main`. Not pushed, not merged.
  - HEAD at handoff: `86d3111`.
  - The shell cwd resets after every call, so always `cd` by absolute path.
- **Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md`. This is the binding authority.
- **Plans:** `docs/superpowers/plans/2026-12-1{3,4}-study-*.md`
- **Ledgers:** `.superpowers/sdd/<plan-basename>/progress.md` (git-ignored scratch).
  - These are the memory across sessions. Trust the ledgers and `git log` over any summary, this one included.
- **Review notes:**
  - `.superpowers/sdd/plan2-review/` (`rulings.md`, `plan3-rulings.md`). `plan3-rulings.md` binds plan 3.
  - `.superpowers/sdd/p3-review/` (`review.md`, `rulings.md`). These bind the Phase 3 plans.
- **Code:**
  - Python core: `cyph/core/` (FastAPI and SQLite).
    - `study.py`: store, service, import/inbox, `parse_json`.
    - `session.py`: the Engine: plan, start, mark, dispute, flag.
    - `dissect.py`, `mistakes.py`, `lessons.py`, `skillmap.py` (+ `skillmap.json`), `study_api.py` (routes).
  - React/TS/Vite app: `app/src/`
    - `study3/`: shared components such as `Dissection.tsx`.
    - `pages/study/`: the PC study pages.
    - `ipad/study/`: the iPad study pages.
    - `lib/`: `api.ts`, `types.ts`, `mistakes.ts`, and the mocks `mockStudy.ts`, `mockSession.ts`, `mockMistakes.ts`.
- **Mockups:** `docs/mockups/study3/`. The user insists on the **latest** mockups, never the old ones.

## 2. Hard rules from the user (non-negotiable)

1. **Git:**
   - Commit only as IRSPlays, with no co-author or attribution trailers. This overrides any harness attribution reminder:
     `git -c user.name=IRSPlays -c user.email=haziq@asirive.com commit ...`
   - Stage files **by name**, never `git add -A` or `.`.
   - Never stage `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`, `tests/test_voice_host.py`, or unrelated hunks of `cyph/core/app.py`.
2. **Ask first.** Never push, merge, rebuild the exe, build the APK, or deploy to the server without asking in that turn. Earlier deploy approvals were for their own round only.
3. **Never print secrets:**
   - the `.env` keys: `OPENROUTER_KEY`, `CYPH_ARM_TOKEN`, `GEMINI_API_KEY`;
   - the device token in `%APPDATA%/com.cyph.app/settings.json`;
   - keystore passwords and contents;
   - `~/.ssh/zimablade` and `~/.ssh/cyph_server`;
   - `vertex-sa.json` (repo root, and `~/cyph-server/app/vertex-sa.json` on the server).
4. **Server limits.**
   - Never touch the Minecraft servers on hazserver.
   - Never type or enter the user's ZimaBlade password. The user runs sudo steps themselves.
   - Never weaken Avast or any other security setting.
5. **Smoke tests on real data** run against a **copy** of the study db (e.g. `/tmp/cyph-smoke`). Delete the copy afterwards.
6. **Front end:** reuse the backend freely, but **never reuse the old PC frontend**.
7. **Local IP:** only the user's PC uses the local IP address.
8. **Arm split work** is parked. Don't start it.
9. **Communication:**
   - Brutal honesty, no glazing.
   - Report failures with the real output.
   - The user is a Secondary 3 student, so explain in plain words.
   - Use they/them for the user in anything visible.
10. **How to work:**
    - TDD for every change: the test fails first, then passes.
    - Execution mode is **native**: do easy and medium tasks yourself. Use subagents only for advanced tasks and the final whole-branch review, on the most capable model.

## 3. Checks

**Python suite** (the 8 deselected tests are known-flaky or environment-bound):

```
python -m pytest tests/test_core_*.py -q -p no:cacheprovider -k "not (test_cards_due_join_the_evening_nudge_once or test_pending_question_survives_a_restart or test_a_rest_edit_reaches_the_event_socket or test_a_file_written_by_someone_else_is_noticed or test_a_frame_over_the_limit_is_refused_by_the_server or test_a_picture_with_no_text_is_still_answered or test_four_app_sized_pictures_reach_the_brain or test_serves_https_with_the_pinned_certificate)"
```

- Last result: **510 passed**, 1 skipped. It takes about 3 minutes; run it in the background or redirect output to a log.

**Front end**, from `app/`:
- `npx vitest run`: last result **213 passed**.
- `npx tsc --noEmit`: clean.
- `npm run build`: clean.

**Plan scripts:** set `E=C:/Users/haziq/AppData/Local/Claude-Data/claude_pzs8sxrjxfjjc/rpm/702b1fd8/e8e3abc2/plugin_01JETPTMWTgidsotmEhVkQTG/skills/executing-plans`, then:
- `bash $E/scripts/task-start PLAN N`: prints the brief path and BASE.
- `bash $E/scripts/task-done PLAN N BASE -- <test cmd>`: runs the tests and writes the ledger line.

## 4. Server (hazserver)

- **Login:** `ssh -i ~/.ssh/cyph_server -o BatchMode=yes hazserver@192.168.0.149`
- **Service:** user unit `cyph-telegram`.
  - Runs `~/cyph-server/venv/bin/python -m cyph.server` from `~/cyph-server/app`.
  - The API is on :8443.
  - Python packages must go into **that venv**, not the system python3.
- **Code:** the server copy is not a git checkout.
- **Study db:** `~/cyph-server/app/data/core/study/study.db`
- **Study AI:** `OpenRouterStudyAI`, model `gemini-3.8-flash`.
- **Deploy (only when the user approves):**
  1. Back up: `tar czf ~/cyph-server/backup/<name>.tgz app/cyph`
     - Backups so far: `cyph-code-before-20261214.tgz` and `cyph-code-before-20261214b.tgz`.
  2. Copy the code: `git archive HEAD cyph requirements-server.txt | ssh ... 'cd ~/cyph-server/app && tar xf -'`
  3. Copy the web build: `(cd app && tar czf - --exclude=songs -C dist .) | ssh ... 'D=~/cyph-server/app/app/dist; rm -rf $D && mkdir -p $D && tar xzf - -C $D'`
  4. Restart: `systemctl --user restart cyph-telegram`
  5. Check: `is-active`, and look in `journalctl --user -u cyph-telegram` for "core API listening".
- **Deployed now:** `86d3111` (code and web). The server is at HEAD.

## 5. Status of the plans

| Plan | State |
|---|---|
| 2026-12-13 study-engine, inbox, v3-ui, voice-stream | done (see ledgers) |
| 2026-12-14 notes-check-blurt (Phase 2 plan 1) | done |
| 2026-12-14 dissect-mistakes-lessons (Phase 2 plan 2) | done: final review fixed; **all deferred minors M1–M13 also fixed** (ledger lists each test) |
| **2026-12-14 cards-pdf-skillmap (Phase 2 plan 3)** | **Task 1 done (`041963c`). Resume at Task 2** ("Tracing a mistake to its root"). Tasks 2–11 remain, then its final review |
| 2026-12-14 study-p3-{pen-to-pc, boards, exam, runthroughs, reliability} (Phase 3) | planned and committed (`59c8a3e`), not started. Rulings in `.superpowers/sdd/p3-review/rulings.md` |

**Plan 3 notes:**
- `pypdfium2==4.30.0` is already pinned in `requirements-server.txt`, and installed both locally and in the server venv.
  - Task 5 says to install it. Ledger a ruling that the pin landed early, then skip that step.
- `plan3-rulings.md` binds this plan.
- The skill map has exactly 8 skills. Logger: `cyph.study`.

**Open questions for the user (from the p3 review):**
- Where `study_backup_dir` should live.
- Uploaded files are not backed up.
- Exam, run-through and reliability screens have no mockups.
- Restore swap is manual.

Ask before building those parts.

## 6. What happened this session (2026-12-14)

1. **Import failed with ModuleNotFoundError.**
   - Root cause: `numpy` was missing from the server venv.
   - Fix: added `numpy`, `pypdfium2==4.30.0` and `websockets` to `requirements-server.txt`.
   - Added `tests/test_core_requirements.py`, which checks that every `cyph/core` import is in the requirements.
2. **Bulk filing.** One subject pick now files every waiting upload.
   - Server: `POST /study/inbox/file-all` and `POST /study/inbox/done-all`.
   - App: `InboxCard` gains "Read all N as {subject}".
3. **Real-model smoke test** on a copy of the db found three bugs, all fixed, tested and deployed:
   - Model replies that closed the JSON early: `parse_json` mends them, and import retries once.
   - Mistake lessons always failed because the model sent `kind` instead of `type`. Both are accepted now, and the prompt asks for `type`.
   - A long deck could come back with notes but 0 cards: Cyph now asks once for cards from the notes.
4. **Review leftovers M1–M13 fixed** (commits `b1ad3ab`, `eb96359`, `86d3111`). Notable behaviour changes:
   - Copying the line above is not a fix.
   - With no known right step, a fix goes to the model judge.
   - `confirm` returns 409 unless the row is `open`.
   - Images plus ≤2 typed lines are read as a picture.
   - Disputing an unread `(picture)` answer sends the user to chat, because images are not stored.
   - `Mistakes.warm()` writes a due drill in the background after each counted mistake.
   - `patterns.drill_failed` column: a failed drill is not offered again that day, even across restarts.
   - Drill steps with no questions are dropped from the mission.
   - Flagging "not in notes" bins drill questions too.

## 7. Waiting on the user

They are testing on the iPad:
- ink a wrong answer, then use Fix line N: the field stays open after "Not yet", and the fixed row shows their line;
- win a dispute: the ring and the Fix button disappear;
- in Import, choose "Read all 10 as Chemistry" for the waiting chem slides, then Retry on C11.

If they report a bug, reproduce it with a failing test before fixing it.

## 8. Next steps, in order

1. Handle any iPad feedback from the user first.
2. Plan 3, from Task 2 (native; `task-start` / `task-done`; ledger every ruling).
3. Plan 3 final whole-branch review: a fresh reviewer on the most capable model, then one fix pass with TDD.
4. Phase 3 plans, using the latest mockups.
5. Use the `finishing-a-development-branch` skill to present merge/PR/keep. **Never push or merge without asking.**

## 9. Scratch (may be wiped)

Smoke scripts (`smoke2.py`, `verify.py`, `c14.py`, `diag3.py`) are in:
`C:\Users\haziq\AppData\Local\Temp\claude\71b0f4439a7376ab\566bd04c-bf7d-4ec0-a594-781d1c2b5628\scratchpad\`

- Run one with: `ssh ... 'cd ~/cyph-server/app && timeout 900 ~/cyph-server/venv/bin/python - 2>&1' < script.py`
- They point at `/tmp/cyph-smoke`. Copy the real db there first, and delete the copy afterwards.
- The real subjects are Amath, Chemistry, English, Geog, Math, Physics, SS. Use "Math", not "Mathematics".
