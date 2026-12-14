# Study v3 Phase 3, plan 5: Nightly backups and offline phone cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The study SQLite file is backed up every night and copied off the box (and can be restored), and the phone
keeps a cache of due cards so reviews still work when the home server is down, syncing the grades later.

**Architecture:** A new `cyph/core/backup.py` (`Backups`) snapshots `study.db` with SQLite's online backup API,
checks the copy with `PRAGMA integrity_check`, rotates local copies and copies the newest one to a configured
off-box folder; a daemon thread started in `run.start()` calls it once a night; `python -m cyph.core.backup restore`
validates a backup and stages it beside the live file. Offline cards are client-side: the phone stores the last due
deck and a queue of grades in `localStorage` (the pattern of `lib/ink.ts`'s offline page queue) and replays the queue
through a new idempotent batch route. Grades that arrive too late to count are kept in their own table and never
reach `reviews`, so `replay_fsrs` never sees them.

**Tech Stack:** Python 3 stdlib `sqlite3.Connection.backup`, `shutil`; FastAPI; React + TypeScript (phone), vitest;
unittest + FastAPI TestClient.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` §5 Phase 3 item 6, 3.15.

**Mockups:** none approved. The phone banner is built in the style of the phone card screen
(`app/src/phone/StudyCards.tsx`) and `shots/d-phones.png`; the PC backup status sits in the Study rail foot of
`shots/v3-subjects.png` (the `streak / A-Math WA2 / iPad` rows) as one more row.

**Depends on:** nothing from the other Phase 3 plans (Task 3 uses Phase 2 plan 1's `localDay()`).

## Rulings

1. Stale offline grades (controller ruling) are stored only in `offline_grades` with `state = 'stale'`; they never
   call `StudyStore.review()` and never touch `reviews` or any table `replay_fsrs` reads.
2. "Stale" compares timestamps, not days: each queued grade carries the phone's ISO time `at`; a grade whose `at` is
   at or before the card's newest `reviews.at` is stale (this also covers "graded offline on the phone and again on
   the PC the same day"). An applied grade is written with its own `at`, so `reviews` stays in time order for
   `replay_fsrs` (which replays by row id per card).
3. Batches are ≤ 200 grades (`BATCH_MAX`), so a full batch (~25 KB) stays under `MAX_BODY` (64 KB) and needs no
   `BIG_BODY` entry; the phone sends its queue in chunks of 200.
4. The module is `cyph/core/backup.py` (singular); the review's `backups.py` refers to this file.
5. Restore stages a file and stops there: swapping it in (stop Cyph, rename `study.db.restore` to `study.db`) is a
   manual step printed by the command, because the live server holds the database open.
6. Uploaded files (`<study folder>/files/`) are not backed up in v1 (3.15 says "the study SQLite file"); listed as an
   open item.

## Global Constraints

- Backup: `sqlite3` online backup (never a raw file copy of a live database); the copy must pass
  `check(path) == "ok"` (`PRAGMA integrity_check`) or it is deleted and the run is `failed`. Local copies in
  `<study folder>/backups/study-YYYY-MM-DD.db`, keep `KEEP_LOCAL = 14`; off-box copies keep `KEEP_OFF = 30`.
- The snapshot runs under `store.lock` in one step (`pages=-1`); its duration is recorded as `secs` in the status.
  If a real run ever records over 1 s, switch to a separate read-only connection with stepped `pages=` copies (a
  follow-up, not this plan).
- Off the box: the destination is the folder in core config `study_backup_dir` (a mounted share, USB drive or a
  cloud-sync folder). Not set → the backup still runs locally and the status says `"Backed up on the server only. Set an off-box folder."`.
  Copies are written to a `.part` file and renamed, so a half copy never looks like a backup. The status and logs
  name only the exception class of an off-box failure, never the path.
- Once a night: the first check after 02:00 Singapore time (`Asia/Singapore`) on a day with no successful backup.
  A failure retries at the next hourly check, at most `TRIES = 3` times a night (counted in kv `backup:day`).
- Offline grades: each queued grade carries a client `key` (uuid), the card id, the rating 1–4, the local day `on`
  and the phone time `at`; the server applies a key once, in `at` order; `on` in the future or more than 30 days old
  is `refused` per item; a card deleted since → `skipped`; stale per Ruling 2. At most `BATCH_MAX = 200` per batch.
- The phone cache holds at most 200 cards and says how old it is; a cached deck older than 3 days says
  `"These are from {date}. Some may not be due any more."`
- Every new route `Depends(auth)`, 401-tested. Secrets, git, test commands (including the KNOWN-K list), "no
  inherited test methods": as in plan 1 (`2026-12-14-study-p3-boards.md`).

## Review Focus

1. The off-box folder is unplugged or read-only at 02:00: the local backup still succeeds, the status says the copy
   failed with the folder's error class (no path), and the next night tries again; no `.part` file is left looking
   like a backup. (Task 1)
2. The server dies during the snapshot: the next start finds a stale `.part`, deletes it, and the night's backup runs. (Task 1)
3. The same offline queue is sent twice (the phone lost the first reply): every grade applies once; the second reply
   lists them as `done` again. (Task 2)
4. He grades a card offline on the phone on 14 Dec, then on the PC on 15 Dec, then the phone syncs the 14 Dec grade
   on 16 Dec: it is `stale`, the PC grade's FSRS state stands, and a full `replay_fsrs` afterwards gives the same
   card. (Task 2)
5. `localStorage` is full or corrupt JSON: the phone drops the cache (not the queue) and keeps working online; a
   corrupt queue is reset with a toast saying how many grades were lost; refused grades show a one-line notice. (Task 3)

---

### Task 1: `Backups`: the nightly snapshot and restore

**Files:**
- Create: `cyph/core/backup.py`
- Modify: `cyph/core/run.py` (start the thread when `study` is given; stop and join it in `stop()`),
  `cyph/core/study_api.py` (`GET /study/backups`), `cyph/core/__init__.py` (`CoreConfig.study_backup_dir: str = ""`)
- Test: `tests/test_core_backup.py` (new)

**Interfaces:**
- Produces:
  - `KEEP_LOCAL = 14`, `KEEP_OFF = 30`, `HOUR = 2`, `TRIES = 3`.
  - `check(path: Path) -> str` — opens the file read-only and returns `PRAGMA integrity_check`'s first row
    (`"ok"` when sound); any exception → its class name. The one seam tests patch (`mock.patch("cyph.core.backup.check")`).
  - `class Backups(store: StudyStore, offsite: str = "", clock=lambda: datetime.now(TZ))`:
    - `due() -> bool` — after 02:00 today, and kv `backup:day` (`{"day", "fails", "ok"}`, reset when `day` is not
      today) has `ok` false and `fails < TRIES`.
    - `run() -> dict` → `{"ok": bool, "at", "file", "size", "secs", "offsite": "copied" | "not set" | "failed: {ExcClass}", "error"?}`;
      snapshot to `.part` via `store.db.backup(dest)` under `store.lock`; `check`; rename; rotation; off-box copy
      (`.part` then rename). Writes kv `backup:last` and updates `backup:day`.
    - `status() -> dict` → `backup:last` plus `"line"`: `"Backed up {when}, off the box"`,
      `"Backed up on the server only. Set an off-box folder."`, `"Backed up {when}. The off-box copy failed."`,
      `"Last backup failed: {reason}"`, or `"No backup yet"`.
    - `sweep() -> int` — deletes stale `.part` files in both folders.
  - `loop(backups: Backups, stop: threading.Event, every: float = 3600)` — `sweep()` once, then each tick `run()` when
    `due()`, until `stop` is set (`stop.wait(every)` between ticks).
  - `restore(file: Path, folder: Path) -> Path` — `check(file) == "ok"` else `ValueError("That backup is damaged.")`;
    copies to `folder / "study.db.restore"` (`.part` then rename) and returns it. CLI:
    `python -m cyph.core.backup restore <file> [--folder <study folder>]` prints the path and the two manual steps
    (stop Cyph; rename `study.db.restore` to `study.db`).
- [ ] **Step 1: Write the failing tests** (temporary folders, frozen clock at 02:30 SGT on 14 Dec):
  `run()` makes `backups/study-2026-12-14.db` that opens and has the same `cards` count, and `secs` is a number;
  `due()` is then false; 15 nights of runs leave 14 local files; `offsite` set to a folder → the file is there and
  no `.part` remains; `offsite` set to a path that is a file (unwritable) → `ok` true locally, `offsite` starts with
  `"failed: "` and contains no part of the path; a `.part` left in the folder is removed by `sweep()`; at 01:59
  `due()` is false; three failed runs (`mock.patch("cyph.core.backup.check", return_value="corrupt")`) make `due()`
  false, set `backup:day.fails == 3` and leave no `study-*.db` for that day; the next day `due()` is true again;
  `restore` of a good backup gives a `study.db.restore` with the same `cards` count, and of a damaged one raises
  `ValueError`; `loop` with a stop event set from a patched `run` calls `sweep` once and `run` once and returns;
  `run.start(...)` with a study service starts the thread and `run.stop()` joins it; `GET /study/backups` is 401
  without a token and returns `status()` with it.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_backup.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: nightly backup of the study database, copied off the box, with restore`.

### Task 2: Batch grades from the phone

**Files:**
- Modify: `cyph/core/study.py` (table `offline_grades(key TEXT PRIMARY KEY, card_id TEXT, rating INTEGER, on_day TEXT, at TEXT, state TEXT, why TEXT, received TEXT)`;
  `StudyStore.review(cid, rating, on=None, at=None)` gains an optional `at` used for the `reviews` row;
  `StudyStore.review_batch`), `cyph/core/study_api.py` (route)
- Test: `tests/test_core_study.py` (`TestOfflineGrades(Base)`)

**Interfaces:**
- Consumes: `StudyStore.review`, `StudyStore.replay_fsrs`.
- Produces: `BATCH_MAX = 200`; `StudyStore.review_batch(items: list[dict], now: datetime | None = None) -> list[dict]` →
  `[{"key", "state": "done" | "stale" | "skipped" | "refused", "why"?: str}]` in the input order; applied sorted by `at`
  then input order. Per item: a key already in `offline_grades` returns its stored state, nothing applied; bad
  rating, `on` after today or more than 30 days ago, or an `at` that does not parse → `refused` (stored); card
  missing or not approved → `skipped` (stored); `at <=` the card's newest `reviews.at` → `stale` (stored, `review()`
  not called); else `review(cid, rating, on, at)` and `done` (stored). Route
  `POST /study/cards/reviews` `ReviewBatchIn {items: list[{key: str (≤ 64), card: str, rating: int, on: str, at: str}]}`
  (more than `BATCH_MAX` → 422) → `{"results": [...]}`; calls `changed("study")` once when anything applied.
- [ ] **Step 1: Write the failing tests**:

```python
def test_twice_applies_once(self):
    cid = self.approved_card()
    items = [{"key": "k1", "card": cid, "rating": 3, "on": "2026-12-13", "at": "2026-12-13T08:00:00+08:00"}]
    self.assertEqual(self.store.review_batch(items, now=NOW_14)[0]["state"], "done")
    reps = self.store.card(cid)["reps"]
    self.assertEqual(self.store.review_batch(items, now=NOW_14)[0]["state"], "done")
    self.assertEqual(self.store.card(cid)["reps"], reps)

def test_older_than_the_last_review_is_stale_and_never_replayed(self):
    cid = self.approved_card()
    self.store.review(cid, 3, on=date(2026, 12, 15))
    after = self.store.card(cid)
    n = self.store.one("SELECT COUNT(*) n FROM reviews")["n"]
    got = self.store.review_batch([{"key": "k2", "card": cid, "rating": 1, "on": "2026-12-14",
                                    "at": "2026-12-14T07:30:00+08:00"}], now=NOW_16)
    self.assertEqual(got[0]["state"], "stale")
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM reviews")["n"], n)
    self.store.replay_fsrs()
    replayed = self.store.card(cid)
    self.assertEqual((replayed["stability"], replayed["due"]), (after["stability"], after["due"]))

def test_same_day_earlier_than_the_pc_grade_is_stale(self):
    cid = self.approved_card()
    self.store.review(cid, 3, on=date(2026, 12, 14), at="2026-12-14T18:00:00+08:00")
    got = self.store.review_batch([{"key": "k3", "card": cid, "rating": 1, "on": "2026-12-14",
                                    "at": "2026-12-14T07:30:00+08:00"}], now=NOW_14)
    self.assertEqual(got[0]["state"], "stale")

def test_refused_and_skipped(self):
    cid = self.approved_card()
    got = self.store.review_batch([
        {"key": "a", "card": cid, "rating": 3, "on": "2026-12-20", "at": "2026-12-20T08:00:00+08:00"},
        {"key": "b", "card": cid, "rating": 3, "on": "2026-10-01", "at": "2026-10-01T08:00:00+08:00"},
        {"key": "c", "card": "gone", "rating": 3, "on": "2026-12-14", "at": "2026-12-14T08:00:00+08:00"},
        {"key": "d", "card": cid, "rating": 7, "on": "2026-12-14", "at": "2026-12-14T08:00:00+08:00"}], now=NOW_14)
    self.assertEqual([g["state"] for g in got], ["refused", "refused", "skipped", "refused"])
```

  Plus route tests: 200 real-sized items (uuid4 keys, real card ids, full ISO `at`) → 200 with results in input
  order (the body is under `MAX_BODY`); 201 items → 422; 401 without a token.
- [ ] **Step 2: Run** the class. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: grades given offline sync later, once, and never rewrite newer ones`.

### Task 3: The phone's card cache and grade queue

**Files:**
- Create: `app/src/lib/offlineCards.ts`, `app/src/lib/offlineCards.test.ts`
- Modify: `app/src/phone/StudyCards.tsx` (cached deck when `studyDue` fails; queue a grade when `studyReview` fails
  with a network error; banner), `app/src/phone/Study.tsx` (the "cards" count from the cache when offline),
  `app/src/lib/sync.ts` (flush on `ready`), `app/src/lib/api.ts` (`studyReviewBatch`), `app/src/pages/study/StudyPC.tsx`
  (rail foot row "backup" with `status().line` from `GET /study/backups`)

**Interfaces:**
- Produces in `offlineCards.ts` (storage injected for tests, default `localStorage`):
  - `CHUNK = 200`;
  - `saveDeck(cards: DueCard[], now: number, store?)` (keeps ≤ 200), `loadDeck(store?): { cards: DueCard[]; saved: number } | null` (corrupt → `null` and the entry removed);
  - `queueGrade(card: string, rating: 1 | 2 | 3 | 4, on: string, at: string, store?): string` (returns the key);
  - `pending(store?): QueuedGrade[]`;
  - `flush(send: (items) => Promise<{results: {key: string; state: string}[]}>, store?): Promise<{ sent: number; left: number; refused: number; lost: number }>`
    — sends `CHUNK` at a time, stopping at the first throw (what was not sent stays queued); removes every key that
    came back (any state) and counts `refused`; a corrupt queue is reset and reported in `lost` (items parsed before
    the error, 0 if none);
  - `isOffline(e: unknown): boolean` — network errors and 502/503/504, not 4xx;
  - `deckLine(saved: number, now: number, pendingN: number): string` →
    `"Offline. {n} grade{s} will sync when Cyph is back."`, plus `" These are from {d MMM}. Some may not be due any more."` when older than 3 days;
  - `flushLine(r): string` — `""`, `"{refused} grade{s} couldn't be used (check the phone's date)."` or
    `"{lost} offline grade{s} were lost."`.
- [ ] **Step 1: Write the failing tests** with an in-memory store: save/load round trip and the 200 cap; corrupt deck
  JSON → `null`; two `queueGrade` calls give two different keys; `flush` with 450 queued calls `send` three times
  (200, 200, 50) and empties the queue; a `send` that throws on the second chunk leaves 250 queued; a `refused`
  result counts in `refused` and `flushLine` says so; a corrupt queue → `lost` and `flushLine`;
  `isOffline(new TypeError("Failed to fetch")) === true`, `isOffline({status: 409}) === false`; `deckLine` for both forms.
- [ ] **Step 2: Run** `npx vitest run src/lib/offlineCards.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the module and the screen changes. The local date for `on` is `localDay()` from Phase 2
  plan 1's `lib/notesCheck.ts`; `at` is `new Date().toISOString()`.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `phone: due cards work offline and the grades sync later`.

## Closing checks

- [ ] Full Python command (KNOWN-K environment failures excluded) and the three front-end checks: green.
- [ ] `git grep -n "INSERT INTO reviews" cyph/core` shows only `StudyStore.review`.
- [ ] Every new route is in a 401 test.
- [ ] Setting `study_backup_dir` on hazserver, deploying and rebuilding the APK are separate requests; this plan ends
  at a green branch.
