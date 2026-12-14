# Study v3 Phase 3, plan 1: Shared boards with Cyph as second author Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The existing study boards become Freeform-style shared boards: the same board live on the iPad and the PC,
Cyph as a second author who adds green stickies, ink, shapes and a diagram as typed actions (each logged with its own
Undo), one tap "Make a board from today's notes", a typed (iPad) or spoken (PC) ask box so he can ask "why?" and Cyph
draws it, and his board manners enforced in code.

**Architecture:** A new `cyph/core/boards.py` (`Boards`, owned by `StudyService`) wraps the existing board store: every
item write goes through it, is published to the hub as a small `board` message, and Cyph's writes are logged in a new
`board_actions` table for Undo. `cyph/core/board_agent.py` (`BoardAgent`) runs one request/response turn: the study
model returns `{say, actions}`, code validates every action against a typed set and the manners, then applies it.
Pen strokes stream iPad → server → PC over the existing authenticated `/events` socket as `ink` frames (new,
bounded, rate-limited, sent only to sockets whose device is on that board), and are saved on pen-up by the existing
REST route. Presence (who is on which board, link latency) is a small in-memory REST heartbeat. Class time comes from
one shared helper, `cyph/core/quiet.py`. One shared React canvas (`study3/board/`) is used full screen on the iPad and
inside My notes on the PC.

**Tech Stack:** Python 3 / FastAPI / SQLite (existing `StudyStore`), `watch.Hub`; React + TypeScript + Vite, vitest;
unittest + FastAPI `TestClient` (including `websocket_connect`).

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` §5 Phase 3 item 1, 3.18 (Freeform boards), 3.17
(Cyph on every page), 7 (live pen relay, Cyph's board actions).

**Mockups (Phase 3, newest only):** `docs/mockups/study3/board.html` and:
- iPad "Make a board from today's notes": `shots/b-make.png` (Tasks 4, 9).
- iPad drawing together, Cyph cursor and voice bar: `shots/b-together.png` (Tasks 9, 10).
- PC board inside Study, "What Cyph did on this board": `shots/b-pcboard.png` (Task 11).
- Today path board step (iPad): `shots/d-ipad-today.png` step 2; "Make the board now" reply: `shots/d-ipad-check.png`;
  phone "Open board on iPad" / "I already put them on your board too": `shots/d-phones.png` (Task 12).
- Device style otherwise from `devices.html`, `pc.html`, `shots/d-*.png`, `shots/v3-notes.png`.
- Do **not** build from `shots/b-pen.png` (the superseded "iPad as drawing tablet" idea; Pen to PC is plan 2), nor
  `v3-ipad-*`, `v3-phones`, `devices-v1.html`, `index.html`, `pc-rejected.html`.

**Depends on (Phase 2 plans, fully executed first; names used as they define them, never redefined):** plan 1
`NotesCheck` (`svc.checks`: `points(topic_id)` with 1-based `i`, `view(page_id)` with `missing: [{i, point, slide}]`,
`in_class()`), `SHORT`, client `QUIET` in `lib/notesCheck.ts`, `PageCanvas`, `NotebookFull` (its "Notebook | Boards"
toggle), `notesStep`, `MissionStep.device "ipad"`.

## Rulings

1. Cyph's board turns are request/response through `svc.ai.generate`, spoken with the existing streamed TTS
   (`lib/voiceOut.ts say()`) on the device that asked. Gemini Live on the board is out of scope for v1, although
   `board.html` says "Cyph's brain is Gemini Live already".
2. The iPad has no microphone path, so its voice bar has a typed ask box; the PC's existing Hold-Space talk goes to the
   board turn while a board is open (3.18 ask-why loop on both).
3. The PC (Tauri) never sends live ink (no Rust change: there is no command to write on the events socket); its
   writes are REST. Live strokes flow iPad → PC only.
4. The latency shown ("14 ms") is the iPad's own `/events` round trip, on both devices.
5. Quiet in class (board manners): Cyph never draws, builds or speaks during a class block, even when asked; the turn
   answers with the text line only. (Plan 1 of Phase 2 lets an asked notes check run in class; board manners are the
   newer, more specific rule.)
6. Board red is `board.html --red #c0392b`. Phase 2's `#e2553f` stays for notes-page gap boxes; it is a different mark.
7. "Make a board" titles the board with the topic name (`Ionic bonding`), so the Today step reads
   `Board: Ionic bonding`, not the mockup's `Board: why ionic compounds are brittle`.
8. His notes appear on the board as his own ink at board scale (a `page` item rendered as bare ink, no paper), not as a
   page card.

## Global Constraints

- Board look (3.18, `board.html`): canvas `#fbfbf9` with radial dots every 24 px; his ink `--ink #1d2a6b`; Cyph green
  `--cy #1f8a3a`, light `--cyl #e1f6e4`; red marks `--red #c0392b`; Cyph's sticky `#d6f5db`; question sticky
  `#ffe7a8`; his sticky `#fff27a`; voice bar `#10150e`; zoom % pill bottom-left in `--cy`.
- His pen colours in `board.html` palette order: `HIS_COLORS = ("#1d2a6b", "#c0392b", "#d9984a", "#2a6f93", "#ffd23f")`.
  The green swatch after them is Cyph's marker: it is not selectable as a pen and tapping it toggles Hands off (same as
  tapping his face). The server rejects green on his items and forces green on Cyph's.
- Manners, enforced on the server, never only in the UI:
  - Cyph never edits, moves, recolours or deletes an item whose `data.by` is not `"cyph"`.
  - Cyph never places an item over his items, except red marks in `check` mode.
  - Red on a Cyph item only in `check` mode (he asked to check).
  - Every Cyph change is one `board_actions` row with its own Undo; a board Cyph built undoes in one tap. Undo never
    removes or reverts an item he has edited since (`data.edited`); such items are counted as `kept`.
  - "Hands off" (`boards.hands_off = 1`): turns still answer in words, no action is applied.
  - Quiet in class (`quiet.in_class(planner)`): no Cyph drawing, no build, no spoken voice; the server answers with
    `quiet.QUIET` (`Quiet in class. I'll check after school.`, the same string as `app/src/lib/notesCheck.ts QUIET`).
- Only the server sets `data.by`. A device write is always `by: "me"`; a device write to a Cyph item keeps
  `by: "cyph"` and sets `data.edited = true`.
- Hub messages are published **after** the store lock is released; a failing publish never undoes a committed write.
- Every new route uses `Depends(auth)`; every socket message is from an `admit`-ed socket and re-checks the token at
  most once per second. Tests assert 401 without a token for every new route.
- Bounds: an `ink` frame ≤ 8192 characters and ≤ 64 points; ≤ 60 frames per second per socket (extra dropped); 3
  oversize frames close the socket with 1009; `ink` is delivered only to sockets whose device's presence is on that
  board, and is dropped (not queued) for a subscriber whose queue is half full. A Cyph turn applies ≤ 12 actions, a
  stroke ≤ 300 points, text ≤ 300 characters, coordinates `0 ≤ x ≤ 6000`, `0 ≤ y ≤ 4000`. A check picture goes
  through the existing `pics()` limits.
- Ink geometry (simplify, erase, lasso, move, hit tests, ruling) comes only from `app/src/lib/ink.ts`.
- A model failure is never success: broken JSON or a raised error ends the turn with HTTP 502 and nothing applied.
- Every Cyph message ends with 2 or 3 reply buttons (3.17).
- Secrets: no keys in logs, source or tests; tests use fake AIs only.
- Git: commit as `git -c user.name=IRSPlays -c user.email=haziq@asirive.com commit`, no co-author line. Stage files by
  name. Never stage `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`,
  `tests/test_voice_host.py`, or unrelated hunks of `cyph/core/app.py` (if `app.py` has someone else's changes, stage
  yours with `git apply --cached` of a diff holding only your hunks).
- Python test command (the repo's `pytest tests` does not collect): `python -m pytest tests/test_core_*.py -q -p no:cacheprovider -k "not (KNOWN-K)"`
  where KNOWN-K is the list in `.superpowers/sdd/2026-12-13-study-engine/progress.md` line 69 minus `test_the_whole_loop_over_http`.
  Those KNOWN-K tests (the real-TLS live-sync ones among them) fail on this machine for environment reasons; they are
  not regressions. New socket tests use `TestClient.websocket_connect`, not a real server.
- Front-end checks: `npx vitest run`, `npx tsc --noEmit`, `npm run build`, all from `app/`.
- Test classes never inherit test methods: shared setup lives in a base class with no `test_` methods.

## Review Focus

1. The model asks to move, recolour or delete one of his stickies, puts a stroke on top of his ink, sends NaN or
   `1e9` coordinates, 5000 points, or red ink in a talk turn: each is dropped or shifted in code, the rest applies,
   and his items are byte-identical afterwards. (Task 5)
2. He edits a Cyph sticky, then taps that action's Undo or the whole build's Undo; or taps Undo twice: the edited item
   is kept and reported as kept, the second Undo is a no-op, nothing else on the board changes. (Task 1)
3. The iPad floods the socket (200 frames in a second, a 50 KB frame, a frame after the device was revoked), or the
   phone's socket is slow: frames over the rate are dropped, big ones close with 1009 after three, a revoked token
   closes with 4401, the phone never gets ink, and a slow subscriber never gets `changed: all` because of ink. (Task 2)
4. A device receives its own `board` echo (even when PC and iPad share a device id), an event for a board it does not
   have open, or a `del` for an item it never had: the echo is ignored, the others change nothing and never throw. (Task 6)
5. "Make a board" with no checked pages today, with a failed check, during class, or tapped twice: 409 with a plain
   line and nothing created; the second tap returns the board already made today instead of a duplicate. (Task 4)

---

### Task 1: Class time helper, `Boards`, the action log and Undo

**Files:**
- Create: `cyph/core/quiet.py`, `cyph/core/boards.py`
- Modify: `cyph/core/notes_check.py` (`NotesCheck.in_class` delegates to `quiet.in_class`), `cyph/core/study.py`
  (schema, `BOARD_KINDS`, `StudyService.__init__`, `publish`), `cyph/core/run.py` (`study.publish = hub.publish` beside
  the existing `study.changed` line), `cyph/core/study_api.py` (existing board item routes go through `Boards`)
- Test: `tests/test_core_boards.py` (new), `tests/test_core_quiet.py` (new)

**Interfaces:**
- Produces in `quiet.py` (the one class-time helper for every Phase 3 plan):
  - `QUIET = "Quiet in class. I'll check after school."`
  - `in_class(planner, at: datetime | None = None) -> bool` — the body of today's `NotesCheck.in_class`, moved
    verbatim (with `CLASS_TITLE`); `NotesCheck.in_class(at)` becomes `return quiet.in_class(self.svc.planner, at)`.
- Consumes: `StudyStore.add_board/board/put_item/remove_item/remove_board`.
- Produces:
  - `StudyStore.BOARD_KINDS` gains `"page"` (a notebook page by reference, `data.page_id`).
  - Schema: migration adding `boards.hands_off INTEGER DEFAULT 0`, `boards.made_by TEXT DEFAULT 'me'`;
    table `board_actions(id TEXT PRIMARY KEY, board_id TEXT, at TEXT, label TEXT, items TEXT, build TEXT, undone INTEGER DEFAULT 0)`.
  - `StudyService.publish: Callable[[dict], None]` (default no-op), `StudyService.boards = Boards(self)`.
  - In `boards.py`: `HIS_COLORS`, `CY = "#1f8a3a"`, `RED = "#c0392b"`, `STICKY_CY = "#d6f5db"`, `STICKY_Q = "#ffe7a8"`,
    `STICKY_ME = "#fff27a"`, and class `Boards`:
    - `put(bid: str, item: dict, dev: str = "") -> dict` — a device write. Forces `data.by = "me"` for a new item; for an
      existing Cyph item keeps `"cyph"` and sets `data.edited = True`. A stroke/shape/text colour not in `HIS_COLORS`
      becomes `HIS_COLORS[0]`. Publishes `{"type": "board", "board": bid, "op": "put", "item": saved, "from": dev}`
      and calls `svc.changed("boards")`. (`dev` is the connection id the client sends in the `X-Cyph-Conn` header;
      see Task 6.)
    - `delete(bid: str, iid: str, dev: str = "") -> None` — publishes `op: "del", "id": iid`.
    - `drop(bid: str, dev: str = "") -> None` — removes the board, publishes `op: "gone"`.
    - `apply(bid: str, changes: list[dict], label: str, build: str = "") -> dict | None` — a Cyph write. `changes` items
      are `{"op": "put", "item": {...}}` or `{"op": "del", "id": iid}`; every put gets `data.by = "cyph"` and
      `data.build = build` when set. Records `items = [{"id", "before": item | None}]`. Returns
      `{"id", "at", "label", "n", "undone": False, "build"}`, or `None` when `changes` is empty (no row).
    - `actions(bid: str) -> list[dict]` newest first, each `{"id", "at", "label", "n", "undone", "build"}`.
    - `undo(aid: str) -> dict` → `{"undone": int, "kept": int}`. Restores each `before` (or deletes a created item),
      skipping any item whose current `data.edited` is true or whose `data.by` is not `"cyph"` (counted in `kept`).
      An already-undone action returns `{"undone": 0, "kept": 0}`. 404 `StudyError` for an unknown id.
    - `undo_build(bid: str, build: str) -> dict` → `{"undone", "kept", "gone": bool}`: undoes every live action of that
      build, newest first, with the same `kept` rule; when the board's `made_by == "cyph"` and no item is left, the
      board is dropped and `gone` is true.
    - `hands_off(bid: str, on: bool) -> dict` → the board row.
  - `apply`, `undo` and `undo_build` change rows under `store.lock`, collect their hub messages, and publish them
    after releasing the lock, each publish in its own `try/except` that only logs.
- Existing routes: `PUT /study/boards/{bid}/items` → `svc().boards.put(bid, item, conn)`; `DELETE .../items/{iid}` →
  `boards.delete`; `DELETE /study/boards/{bid}` → `boards.drop`. `GET /study/boards/{bid}` adds `hands_off`, `made_by`.

- [ ] **Step 1: Write the failing tests.** `tests/test_core_quiet.py`:
  `test_same_string_as_the_app` reads `app/src/lib/notesCheck.ts`, extracts the `QUIET` literal with a regex and
  asserts it equals `quiet.QUIET`; `test_class_block` uses a `Planner` with a 08:00–09:00 `kind "class"` event and
  asserts `in_class(planner, 08:30 SGT)` is true and at 09:00 false; `test_notes_check_delegates` asserts
  `NotesCheck.in_class` agrees with `quiet.in_class` at both times.
  In `tests/test_core_boards.py`, a base `BoardBase(unittest.TestCase)` (no `test_` methods; later tasks' test files
  import it) builds a `StudyService` like `tests/test_core_study.py::Base`, sets `self.sent = []`,
  `self.svc.publish = self.sent.append`, and makes `self.bid = self.store.add_board(self.chem, "Ionic bonding")["id"]`.
  Class `TestBoards(BoardBase)`:

```python
def test_device_write_is_his_and_published(self):
    it = self.svc.boards.put(self.bid, {"kind": "sticky", "x": 10, "y": 10, "w": 200, "h": 150,
                                         "data": {"text": "mine", "by": "cyph", "color": "#1f8a3a"}}, "c1")
    self.assertEqual(it["data"]["by"], "me")
    self.assertEqual(self.sent[-1], {"type": "board", "board": self.bid, "op": "put", "item": it, "from": "c1"})
    self.assertIn("boards", self.events)

def test_green_is_cyphs_only(self):
    it = self.svc.boards.put(self.bid, {"kind": "stroke", "x": 0, "y": 0, "w": 9, "h": 9,
                                         "data": {"pts": [[0, 0], [9, 9]], "color": "#1f8a3a", "width": 3}})
    self.assertEqual(it["data"]["color"], "#1d2a6b")

def test_cyph_write_logged_and_undone(self):
    a = self.svc.boards.apply(self.bid, [{"op": "put", "item": {"kind": "sticky", "x": 500, "y": 40, "w": 220, "h": 150,
                                                                 "data": {"text": "Ions are held by strong forces"}}}], "Added 1 missing point")
    self.assertEqual(self.store.board(self.bid)["items"][0]["data"]["by"], "cyph")
    self.assertEqual(self.svc.boards.actions(self.bid)[0]["label"], "Added 1 missing point")
    self.assertEqual(self.svc.boards.undo(a["id"]), {"undone": 1, "kept": 0})
    self.assertEqual(self.store.board(self.bid)["items"], [])
    self.assertEqual(self.svc.boards.undo(a["id"]), {"undone": 0, "kept": 0})

def test_undo_keeps_what_he_changed(self):
    a = self.svc.boards.apply(self.bid, [{"op": "put", "item": {"kind": "sticky", "x": 500, "y": 40, "w": 220, "h": 150, "data": {"text": "x"}}}], "one")
    iid = self.store.board(self.bid)["items"][0]["id"]
    self.svc.boards.put(self.bid, {"id": iid, "kind": "sticky", "x": 520, "y": 60, "w": 220, "h": 150, "data": {"text": "x, fixed"}})
    self.assertEqual(self.svc.boards.undo(a["id"]), {"undone": 0, "kept": 1})
    got = self.store.board(self.bid)["items"][0]
    self.assertEqual((got["data"]["by"], got["data"]["edited"], got["data"]["text"]), ("cyph", True, "x, fixed"))

def test_undo_build_keeps_edits_then_drops_an_empty_cyph_board(self):
    bid = self.store.add_board(self.chem, "Built")["id"]
    self.store.run("UPDATE boards SET made_by='cyph' WHERE id=?", (bid,))
    for n in range(2):
        self.svc.boards.apply(bid, [{"op": "put", "item": {"kind": "sticky", "x": 40 + n * 300, "y": 40, "w": 220, "h": 150, "data": {"text": str(n)}}}], "b", build="B1")
    first = [i for i in self.store.board(bid)["items"] if i["data"]["text"] == "0"][0]
    self.svc.boards.put(bid, {**first, "data": {**first["data"], "text": "0, mine now"}})
    self.assertEqual(self.svc.boards.undo_build(bid, "B1"), {"undone": 1, "kept": 1, "gone": False})
    self.svc.boards.delete(bid, first["id"])
    bid2 = self.store.add_board(self.chem, "Built 2")["id"]
    self.store.run("UPDATE boards SET made_by='cyph' WHERE id=?", (bid2,))
    self.svc.boards.apply(bid2, [{"op": "put", "item": {"kind": "sticky", "x": 40, "y": 40, "w": 220, "h": 150, "data": {"text": "z"}}}], "b", build="B2")
    self.assertTrue(self.svc.boards.undo_build(bid2, "B2")["gone"])
    self.assertEqual(self.sent[-1]["op"], "gone")

def test_publish_failure_keeps_the_write(self):
    def boom(m): raise RuntimeError("socket gone")
    self.svc.publish = boom
    self.svc.boards.apply(self.bid, [{"op": "put", "item": {"kind": "sticky", "x": 500, "y": 40, "w": 220, "h": 150, "data": {"text": "x"}}}], "one")
    self.assertEqual(len(self.store.board(self.bid)["items"]), 1)

def test_empty_apply_logs_nothing(self):
    self.assertIsNone(self.svc.boards.apply(self.bid, [], "nothing"))
    self.assertEqual(self.svc.boards.actions(self.bid), [])
```

- [ ] **Step 2: Run** `python -m pytest tests/test_core_boards.py tests/test_core_quiet.py -q -p no:cacheprovider`.
  Expected: FAIL (`No module named 'cyph.core.quiet'`).
- [ ] **Step 3: Implement** `quiet.py` (move, do not copy, the class-time code), the schema migration (follow how
  `study.py` adds columns to existing tables), `Boards` as specified, `StudyService.publish`/`boards`, the `run.py`
  line, and the three existing routes.
- [ ] **Step 4: Run** both files, then the full Python command. Expected: PASS, no new failures (plan 1's notes-check
  tests still pass through the delegate).
- [ ] **Step 5: Commit** `study: boards get authors, a live feed and Cyph's undo log; one class-time helper`. Stage
  `cyph/core/quiet.py`, `cyph/core/boards.py`, `cyph/core/notes_check.py`, `cyph/core/study.py`, `cyph/core/run.py`,
  `cyph/core/study_api.py`, `tests/test_core_boards.py`, `tests/test_core_quiet.py`.

### Task 2: Live ink frames over `/events`

**Files:**
- Create: `cyph/core/live_ink.py`
- Modify: `cyph/core/app.py` (the `/events` socket only), `cyph/core/watch.py` (`Hub.publish(msg, droppable=False)`)
- Test: `tests/test_core_live_ink.py` (new; unit tests plus `TestClient.websocket_connect` tests)

**Interfaces:**
- Consumes: `boards.HIS_COLORS`, `admit`, `d.devices.verify`, `d.hub`, Task 3's `Presence.watching` (this task ships
  with a stub `watching` returning `True` only when the device's presence `board` equals the frame's board; Task 3
  fills in the rest of `Presence`).
- Produces in `live_ink.py`: `INK_MAX_CHARS = 8192`, `INK_PTS = 64`, `INK_RATE = 60`, `VERIFY_EVERY = 1.0`;
  `clean_ink(msg: dict) -> dict | None` returning `{"type": "ink", "board", "id", "pts", "color", "width", "end"}`
  (`board`/`id` match `^[A-Za-z0-9_-]{1,40}$`; `pts` 1..64 pairs of finite numbers with `abs ≤ 100000`; `color` in
  `HIS_COLORS`; `width` a number 1..12; `end` a bool; any other key dropped; anything else → `None`);
  `class Bucket(rate: int, clock=time.monotonic)` with `take() -> bool` (at most `rate` per rolling second).
- `Hub.publish(msg, droppable: bool = False)`: a droppable message is skipped for a subscriber whose queue holds
  `QUEUE_MAX // 2` or more, and never causes the `changed: all` overflow.
- Socket protocol: `ready` gains `"conn"` (a random id per socket). Client → server after auth:
  `{"type": "ping", "t": <number>}` → `{"type": "pong", "t": same}` (`t` echoed only when it is a number);
  `{"type": "ink", ...}` → `hub.publish({**clean_ink(msg), "from": conn}, droppable=True)`.
  The send side forwards an `ink` message to this socket only when `d.study.presence.watching(dev["id"], msg["board"])`
  and `msg["from"] != conn`.
- The loop reads `ws.receive_text()`; length over `INK_MAX_CHARS` is skipped, and the third one closes with 1009.

- [ ] **Step 1: Write the failing tests.** `class TestInkRules(unittest.TestCase)`:

```python
def test_clean_frame(self):
    got = clean_ink({"type": "ink", "board": "b_1", "id": "s1", "pts": [[1, 2], [3.5, 4]], "color": "#1d2a6b", "width": 3, "end": False, "x": 1})
    self.assertEqual(got, {"type": "ink", "board": "b_1", "id": "s1", "pts": [[1, 2], [3.5, 4]], "color": "#1d2a6b", "width": 3, "end": False})

def test_bad_frames(self):
    ok = {"type": "ink", "board": "b", "id": "s", "pts": [[0, 0]], "color": "#1d2a6b", "width": 3, "end": True}
    for bad in ({**ok, "pts": [[0, 0]] * 65}, {**ok, "pts": [[float("nan"), 0]]}, {**ok, "pts": [[1e9, 0]]},
                {**ok, "color": "#1f8a3a"}, {**ok, "board": "../x"}, {**ok, "width": 40}, {**ok, "end": "yes"}, {**ok, "pts": "0,0"}):
        self.assertIsNone(clean_ink(bad), bad)

def test_bucket(self):
    t = [0.0]
    b = Bucket(3, clock=lambda: t[0])
    self.assertEqual([b.take() for _ in range(4)], [True, True, True, False])
    t[0] = 1.01
    self.assertTrue(b.take())
```

  `class TestHubDrop(unittest.IsolatedAsyncioTestCase)`: fill a subscriber with 100 normal messages, publish 50
  droppable ones and one normal one, drain the queue: no `{"type": "changed", "what": "all"}`, no droppable message,
  the last normal one present.
  `class TestInkSocket(unittest.TestCase)` with a base `InkBase` (no tests): `Deps` as in `tests/test_core_study.py::TestApi`
  but `hub=RecordingHub()` (a `watch.Hub` subclass that also appends every published message to a list), a paired
  token, and the device's presence set to `board:b1` through `POST /study/presence`. Tests:
  `test_frame_reaches_other_socket` (two sockets on one token: A's `ready` has a `conn`; a frame from A arrives on B
  with `"from" == A's conn`, and not on A); `test_not_watching_gets_no_ink` (move presence to `"study"`: B receives the
  next `ping`'s pong without any ink before it); `test_flood_is_capped` (200 frames then a ping on A; after A's pong,
  `RecordingHub` holds ≤ 60 ink messages); `test_oversize_closes` (three 9000-character frames → `WebSocketDisconnect`
  with code 1009); `test_revoked_token_closes` (revoke through `DeviceStore`, patch `live_ink.time.monotonic` forward
  1.1 s, send a frame → close code 4401); `test_ping_echoes_t` (`{"type": "pong", "t": 123.5}`).
- [ ] **Step 2: Run** `python -m pytest tests/test_core_live_ink.py -q -p no:cacheprovider`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `live_ink.py`, the `Hub.publish` flag, and the `events()` changes (per-socket `conn`,
  `Bucket`, oversize counter, last-verify time, the send-side filter; `ping` keeps its verify-and-close behaviour).
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `core: live pen frames on the events socket, bounded, re-checked, only to watchers`. Stage
  `cyph/core/live_ink.py`, `cyph/core/watch.py`, your `app.py` hunks, `tests/test_core_live_ink.py`.

### Task 3: Presence and "open on the other device"

**Files:**
- Create: `cyph/core/presence.py`, `cyph/core/board_api.py` (new routes module; this task adds the presence routes)
- Modify: `cyph/core/study.py` (`StudyService.presence`), `cyph/core/app.py` (call `add_board_routes(app, d, auth)`
  right after `add_study_routes`)
- Test: `tests/test_core_boards.py` (`TestPresence(BoardBase)`, `TestBoardRoutes` on a TestClient base like
  `tests/test_core_study.py::TestApi` without inherited tests)

**Interfaces:**
- Produces: `STALE_S = 30`; `class Presence(publish: Callable[[dict], None], clock=time.time)`:
  - `beat(dev: dict, where: str, rtt: float | None = None, editing: str = "", board: str = "") -> dict` — `where` is
    `"study"`, `"board:{bid}"` or `"pen:{zid}"` (anything else → `StudyError` 422); `board` defaults to the id in a
    `board:` where; `rtt` clamped to 0..10000 or `None`; `editing` an item id ≤ 40 chars. Publishes
    `{"type": "presence", "devices": [...]}` only when a device appears, leaves (stale), or changes `where`/`editing`.
  - `view() -> dict` `{"devices": [{"id", "name", "kind", "where", "board", "rtt", "editing", "at"}]}` without stale entries.
  - `watching(device_id: str, board: str) -> bool` — a fresh entry of that device with that `board`.
  - `open(dev: dict, on: str, board: str = "", pen: str = "") -> dict` — `on` in `("ipad", "pc")`, exactly one of
    `board`/`pen`; publishes `{"type": "open", "on", "board" | "pen", "from": dev["id"]}`.
- Routes (all `Depends(auth)`): `POST /study/presence` `{where, rtt?, editing?, board?}`, `GET /study/presence`,
  `POST /study/open` `{on, board?, pen?}` (404 for an unknown board).

- [ ] **Step 1: Write the failing tests**: a beat publishes once, a second identical beat publishes nothing, a beat
  with a new `where` publishes again; `watching` is true for the beat's board and false after the clock moves 31 s;
  after 31 s `view()` is empty and the next `beat` of another device publishes the shorter list; `where="../x"`
  raises 422; `open` with both or neither of board/pen raises 422; each route returns 401 without the token;
  `POST /study/open` for a missing board returns 404.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** `presence.py`, `board_api.add_board_routes(app, d, auth)` (its own `svc()`/`guard()` helpers
  like `study_api.py`), `StudyService.presence = Presence(lambda m: self.publish(m))`, and the app.py call.
- [ ] **Step 4: Run** the file, `tests/test_core_live_ink.py` and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: who is on which board, and open a board on the other device`.

### Task 4: "Make a board from today's notes"

**Files:**
- Modify: `cyph/core/boards.py` (`layout_build`, `Boards.build_from_notes`, `Boards.summary`, `Boards.cards_from`),
  `cyph/core/board_api.py` (routes), `cyph/core/session.py` (`Engine.now()` adds `boards`)
- Test: `tests/test_core_boards.py` (`TestBuild(BoardBase)`)

**Interfaces:**
- Consumes: plan 1 `svc.checks.view(page_id)` (`state`, `topic_id`, `missing`), today's `pages` rows (`kind`,
  `topic_id`, notebook subject), `SHORT`; `quiet.in_class`, `quiet.QUIET`; `Engine._questions_for(topic, n, device)`;
  `Engine._topic(tid)`; Task 5's `BoardAgent.turn(..., build=...)` for the diagram (Task 4 ships first with the
  diagram step behind `if getattr(self.svc, "board_agent", None)`; Task 5 adds the agent, and its test covers the step).
- Produces:
  - `HEADER = "Missing from your notes"`.
  - `layout_build(pages: list[str], missing: list[dict], questions: list[dict]) -> list[dict]` (pure). Page refs:
    kind `"page"`, `x=40`, `y=40+i*624`, `w=420`, `h=594`, `data {page_id, bare: True}` (rendered as his ink only).
    When there are missing points: a text item `HEADER` at `x=520, y=10, w=220, h=24`, then (≤ 8, deduped by lower-cased
    point text) stickies at `x=520`, `y=40+j*170`, `w=220`, `h=150`, `data {text, slide, color: STICKY_CY}`.
    Questions (≤ 3): sticky at `x=780`, `y=40+k*190`, `w=240`, `h=170`,
    `data {text, qid, marks, label: f"Q{k+1}, {marks} mark{'s' if marks != 1 else ''}", chip: "answer by hand", color: STICKY_Q}`.
  - `Boards.build_from_notes(subject_id: str, day: date | None = None) -> dict` →
    `{"board": board, "action": action, "toast": f"Cyph made this from your {n} {short} page{s}: {count} things", "build"}`
    where `count` = stickies added (pages and the header not counted). Takes today's pages of that subject whose check
    is `done`, the most common `topic_id` among them, titles the board with that topic's name, sets `made_by = 'cyph'`,
    writes everything as **one** `apply(..., label=f"Made this board from {n} page{s}", build=<new id>)`, then asks
    `board_agent.turn(bid, f"Draw a small diagram of why {topic} works, beside the missing points.", build=build)`;
    a failing diagram turn is logged and ignored (the board stands; `count` unchanged).
    Refusals (`StudyError`, nothing created, no model call): in class → 409 `QUIET`; no done page today → 409
    `"No checked {short} pages from today yet."`. A board already built today for that subject and topic whose build
    is not undone is returned as is with `"again": True`.
  - `Boards.summary(day: date | None = None) -> dict` → `{"today": [{"id", "title", "subject_id", "made_by"}],
    "makeable": [{"subject_id", "short", "pages"}]}`; `Engine.now()` adds it as key `boards`.
  - `Boards.cards_from(bid: str) -> dict` → `{"made": n}`: one **draft** card per Cyph green sticky with text,
    skipping a front already present in the subject.
  - Routes: `POST /study/boards/build` `{subject}` (subject id or name), `POST /study/boards/{bid}/cards`.

- [ ] **Step 1: Write the failing tests.** Seed with plan 1's helpers: a notebook for Chemistry, two pages today with
  `page_checks` rows `done`, both on topic "Ionic bonding", missing `[{"i": 1, "point": "Ions in a lattice", "slide": 14},
  {"i": 2, "point": "Strong electrostatic forces", "slide": 15}]` on one and the first again on the other, and 2 active
  questions on the topic.

```python
def test_layout_is_fixed(self):
    got = layout_build(["p1"], [{"point": "A", "slide": 14}, {"point": "a", "slide": 14}], [{"id": "q1", "text": "Why brittle?", "marks": 2}])
    self.assertEqual([(i["kind"], i["x"], i["y"]) for i in got], [("page", 40, 40), ("text", 520, 10), ("sticky", 520, 40), ("sticky", 780, 40)])
    self.assertEqual(got[1]["data"]["text"], "Missing from your notes")
    self.assertEqual(got[3]["data"]["label"], "Q1, 2 marks")

def test_build(self):
    got = self.svc.boards.build_from_notes(self.chem)
    self.assertEqual(got["toast"], "Cyph made this from your 2 Chem pages: 4 things")
    items = self.store.board(got["board"]["id"])["items"]
    self.assertEqual(sum(1 for i in items if i["kind"] == "page"), 2)
    self.assertTrue(all(i["data"]["by"] == "cyph" for i in items if i["kind"] == "sticky"))
    self.assertEqual([a["label"] for a in self.svc.boards.actions(got["board"]["id"])], ["Made this board from 2 pages"])

def test_twice_returns_the_same_board(self):
    a = self.svc.boards.build_from_notes(self.chem)
    b = self.svc.boards.build_from_notes(self.chem)
    self.assertEqual((a["board"]["id"], b.get("again")), (b["board"]["id"], True))

def test_nothing_checked(self):
    self.store.run("UPDATE page_checks SET state='failed'")
    with self.assertRaises(StudyError) as e:
        self.svc.boards.build_from_notes(self.chem)
    self.assertEqual((e.exception.code, str(e.exception)), (409, "No checked Chem pages from today yet."))
    self.assertEqual(self.store.boards(self.chem), [])

def test_quiet_in_class(self):
    with patch("cyph.core.boards.in_class", return_value=True), self.assertRaises(StudyError) as e:
        self.svc.boards.build_from_notes(self.chem)
    self.assertEqual(str(e.exception), "Quiet in class. I'll check after school.")

def test_cards_from_green_stickies_are_drafts(self):
    bid = self.svc.boards.build_from_notes(self.chem)["board"]["id"]
    self.assertEqual(self.svc.boards.cards_from(bid), {"made": 2})
    self.assertEqual(self.svc.boards.cards_from(bid), {"made": 0})
    self.assertEqual({c["state"] for c in self.store.q("SELECT state FROM cards")}, {"draft"})
```

  Also `test_now_has_boards` (`Engine.now()["boards"]["makeable"] == [{"subject_id": chem, "short": "Chem", "pages": 2}]`)
  and 401 tests for both routes.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** as specified (`boards.py` imports `from .quiet import QUIET, in_class`). The "already
  today" lookup uses `board_actions.build` on a `made_by='cyph'` board updated today with the same title.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: one tap makes a board from today's checked notes`.

### Task 5: `BoardAgent`: Cyph's turn on a board

**Files:**
- Create: `cyph/core/board_agent.py`
- Modify: `cyph/core/study.py` (`StudyService.board_agent = BoardAgent(self)`), `cyph/core/board_api.py`
- Test: `tests/test_core_board_agent.py` (new)

**Interfaces:**
- Consumes: `Boards.apply`, `boards.CY/RED/STICKY_CY`, `svc.ai.generate(system, prompt, parts)`, `sysfor`,
  `parse_json`, `quiet.in_class/QUIET`, `study_api.pics`.
- Produces:
  - `ACTIONS = ("sticky", "text", "stroke", "shape", "connector", "move", "delete")`, `SHAPES = ("rect", "ellipse", "line", "arrow")`,
    `MAX_ACTIONS = 12`, `MAX_PTS = 300`, `MAX_TEXT = 300`, `BOUNDS = (6000, 4000)`,
    `MOODS = ("rest", "happy", "curious", "think", "proud", "excited", "wave")`, `ASK = "You are Cyph, drawing on a shared study board"`.
  - `overlaps(a: tuple, b: tuple) -> bool` (pure; boxes are `(x, y, w, h)`, touching edges do not overlap).
  - `clear_spot(box: tuple[float, float, float, float], avoid: list[tuple], bounds=BOUNDS) -> tuple | None` (pure):
    the box itself if it overlaps nothing, else the first free spot trying `x + 40k` (k = 1..30) then the next row
    `y + 40` from the original x, at most 60 tries; `None` if none.
  - `clean_actions(raw: list, items: list[dict], mode: str) -> tuple[list[dict], int]` (pure): returns
    (`changes` for `Boards.apply`, number dropped). Rules: unknown kind, non-finite or out-of-bounds numbers, text
    over `MAX_TEXT` (cut, not dropped), strokes with < 2 or > `MAX_PTS` points (dropped), `move`/`delete` naming an
    item whose `data.by != "cyph"` → dropped; a connector may join his items (the connector itself is Cyph's). Colour:
    `RED` kept only when `mode == "check"` and the kind is stroke/shape/text, otherwise `CY`; stickies always
    `STICKY_CY`. New items in `talk` mode go through `clear_spot` against the boxes of his items (stroke boxes from their
    points); `None` → dropped. In `check` mode red items keep their place.
  - `BoardAgent.turn(bid: str, message: str, mode: str = "talk", view: dict | None = None, images: list = (), dev: str = "", build: str = "") -> dict`
    → `{"say", "mood", "replies": [2 or 3 str], "action": action | None, "dropped": int, "quiet": bool, "hands_off": bool}`.
    Prompt: `ASK`, the board's items as `[{"id", "kind", "by", "box": [x, y, w, h], "text"?}]` (his strokes as boxes
    only, at most 200 items, newest first), his message, the mode, the visible `view` rect; reply shape
    `{"say", "mood", "replies", "label", "actions": [{"kind", ...}]}`. In `check` mode with a picture, the prompt says
    the picture is the `view` rect and boxes are `[ymin, xmin, ymax, xmax]` 0-1000 of it; code maps them into board
    coordinates. Hands off → actions ignored, `hands_off: True`. In class → `{"say": QUIET, "quiet": True, "action": None, ...}`
    with no model call, whatever the mode or pictures. Model raise or a reply without a `say` string →
    `StudyError("I couldn't think that through. Try again?", 502)`. Fewer than 2 replies → `"Got it"` then
    `"Hands off"` appended up to 2; more than 3 → first 3. The action label is the model's `label` (≤ 60 chars) or
    `f"Added {n} thing{s}"`; `build` is passed to `Boards.apply`.
  - Routes: `POST /study/boards/{bid}/cyph` `BoardTurnIn {message: str (1..500), mode: "talk" | "check", view: dict | None, images: list[dict]}`;
    `GET /study/boards/{bid}/actions`; `POST /study/boards/actions/{aid}/undo`; `POST /study/boards/{bid}/undo-build` `{build}`;
    `POST /study/boards/{bid}/hands-off` `{on: bool}`.

- [ ] **Step 1: Write the failing tests.** `AgentAI` in the test file returns a JSON string set per test and records
  calls. A base `AgentBase` (no tests) seeds a board with his sticky `H` at `(100, 100, 200, 150)` and his stroke
  `S` with points `(400,100)…(600,200)`. Class `TestAgent(AgentBase)`:

```python
def test_his_items_are_untouchable(self):
    self.ai.reply = {"say": "Moved it", "mood": "think", "replies": ["Ok", "Undo"], "actions": [
        {"kind": "move", "id": "H", "x": 900, "y": 900}, {"kind": "delete", "id": "S"},
        {"kind": "sticky", "text": "Lattice", "x": 110, "y": 110}]}
    before = {i["id"]: i for i in self.store.board(self.bid)["items"]}
    got = self.svc.board_agent.turn(self.bid, "add the lattice point")
    after = {i["id"]: i for i in self.store.board(self.bid)["items"]}
    self.assertEqual((after["H"], after["S"]), (before["H"], before["S"]))
    self.assertEqual(got["dropped"], 2)
    new = [i for i in after.values() if i["data"].get("by") == "cyph"][0]
    self.assertFalse(overlaps((new["x"], new["y"], new["w"], new["h"]), (100, 100, 200, 150)))

def test_bad_numbers_and_red_in_talk(self):
    self.ai.reply = {"say": "x", "mood": "think", "replies": ["a", "b"], "actions": [
        {"kind": "stroke", "pts": [[float("nan"), 1], [2, 2]]}, {"kind": "sticky", "text": "far", "x": 1e9, "y": 0},
        {"kind": "stroke", "pts": [[i, i] for i in range(400)]}, {"kind": "shape", "shape": "ellipse", "x": 2000, "y": 2000, "w": 50, "h": 50, "color": "#c0392b"}]}
    got = self.svc.board_agent.turn(self.bid, "draw")
    self.assertEqual(got["dropped"], 3)
    shape = [i for i in self.store.board(self.bid)["items"] if i["kind"] == "shape"][0]
    self.assertEqual(shape["data"]["color"], "#1f8a3a")

def test_red_only_when_checking(self):
    self.ai.reply = {"say": "Line 3", "mood": "think", "replies": ["Fixing it", "Why?"], "actions": [
        {"kind": "shape", "shape": "ellipse", "box": [100, 100, 200, 300], "color": "#c0392b"}]}
    self.svc.board_agent.turn(self.bid, "check my working", mode="check", view={"x": 400, "y": 100, "w": 200, "h": 100},
                              images=[{"mime": "image/jpeg", "data": b"\xff\xd8x"}])
    shape = [i for i in self.store.board(self.bid)["items"] if i["kind"] == "shape"][0]
    self.assertEqual((shape["data"]["color"], shape["x"], shape["y"]), ("#c0392b", 420, 110))

def test_hands_off_only_talks(self):
    self.svc.boards.hands_off(self.bid, True)
    self.ai.reply = {"say": "Sure", "mood": "happy", "replies": ["a", "b"], "actions": [{"kind": "sticky", "text": "t", "x": 3000, "y": 3000}]}
    got = self.svc.board_agent.turn(self.bid, "add one")
    self.assertTrue(got["hands_off"])
    self.assertIsNone(got["action"])
    self.assertEqual(len(self.store.board(self.bid)["items"]), 2)

def test_broken_reply_is_an_error(self):
    self.ai.raw = "{not json"
    with self.assertRaises(StudyError) as e:
        self.svc.board_agent.turn(self.bid, "hi")
    self.assertEqual(e.exception.code, 502)
    self.assertEqual(self.svc.boards.actions(self.bid), [])

def test_in_class_no_model_call_even_when_checking(self):
    with patch("cyph.core.board_agent.in_class", return_value=True):
        got = self.svc.board_agent.turn(self.bid, "check this", mode="check", view={"x": 0, "y": 0, "w": 10, "h": 10},
                                        images=[{"mime": "image/jpeg", "data": b"\xff\xd8x"}])
    self.assertEqual((got["say"], got["quiet"], got["action"], self.ai.calls), ("Quiet in class. I'll check after school.", True, None, []))
```

  Plus `TestClearSpot(unittest.TestCase)`: free box returned as is; a box overlapping `(0,0,100,100)` moves to
  `x=120`; a fully blocked strip returns `None`. Plus `TestBuildDiagram(AgentBase)` using Task 4's seed: after
  `build_from_notes` with an `AgentAI` that draws one shape, the board has two actions (the build, then the diagram
  turn), both with the build's id, and `undo_build` removes both; with a raising `AgentAI` the build still succeeds
  with one action. Plus 401
  tests for the five routes and one route test that a turn returns the action and `GET .../actions` lists it.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_board_agent.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** `board_agent.py` and the routes. The build and its diagram turn share one `build` id,
  so the build's Undo removes the diagram too; the action list shows them as two rows.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: Cyph draws on boards through checked, undoable actions`.

### Task 6: Client plumbing: types, the board bus, sending ink, latency

**Files:**
- Create: `app/src/lib/board.ts`, `app/src/lib/board.test.ts`, `app/src/lib/boardBus.ts`
- Modify: `app/src/lib/types.ts`, `app/src/lib/sync.ts`, `app/src/lib/webIpc.ts`, `app/src/lib/ipc.ts` (optional
  `sendEvent` on `Ipc`), `app/src/lib/api.ts`, `app/src/lib/resources.ts`

**Interfaces:**
- Produces:
  - Types: `BoardItem.kind` adds `"page"`; `BoardItem.data` keeps `Record<string, unknown>`; `StudyBoard` adds
    `hands_off: boolean; made_by: "me" | "cyph"`; `BoardAction { id; at; label; n; undone: boolean; build: string }`;
    `BoardTurn { say; mood; replies: string[]; action: BoardAction | null; dropped: number; quiet: boolean; hands_off: boolean }`;
    `PresenceDevice { id; name; kind; where; board: string; rtt: number | null; editing: string; at: number }`;
    `StudyNow.boards: { today: { id: string; title: string; subject_id: string; made_by: string }[]; makeable: { subject_id: string; short: string; pages: number }[] }`.
  - `SyncEvent`: `ready` gains `conn: string`; adds `{ type: "board"; board: string; op: "put" | "del" | "gone"; item?: BoardItem; id?: string; from: string }`,
    `{ type: "ink"; board: string; id: string; pts: number[][]; color: string; width: number; end: boolean; from: string }`,
    `{ type: "presence"; devices: PresenceDevice[] }`, `{ type: "open"; on: "ipad" | "pc"; board?: string; pen?: string; from: string }`;
    `pong` gains `t?: number`. `SyncState` gains `conn`.
  - `boardBus.ts`: `onBoard(bid: string, fn: (e) => void): () => void`, `emitBoard(e)`, `usePresence(): PresenceDevice[]`,
    `setPresence(d)`, `onOpen: Set<(e) => void>`. `sync.ts` routes `board`/`ink` (dropping `from === state.conn`),
    `presence`, `open` (only when `on` matches this device: `isIPad ? "ipad" : "pc"`).
  - Every board write sends header `X-Cyph-Conn: <conn>` (the routes pass it to `Boards.put/delete` as `dev`).
    The Tauri PC's `ready` also carries `conn` (it is a plain JSON message forwarded by `events_connect`).
  - `Ipc.sendEvent?: (msg: Record<string, unknown>) => boolean` — implemented only in `webIpc.ts` (writes on the open
    `/events` socket, `false` when closed). `webIpc` pings with `{type: "ping", t: Date.now()}` and keeps the last
    `rtt` from the echoed `t`; `eventsRtt(): number | null` exported. The Tauri PC has no `sendEvent`.
  - `board.ts` (pure): `applyEvent(items: BoardItem[], e): BoardItem[]` (put replaces by id or appends; del removes;
    unknown id unchanged; never throws); `frames(id: string, pts: number[][], sent: number, color: string, width: number, end: boolean, board: string): { frames: object[]; sent: number }`
    (chunks unsent points into frames of ≤ 64); `mergeInk(live: Map<string, LiveStroke>, e): Map` (appends points;
    `end` keeps the stroke until the saved `put` with the same id arrives); `isCyph(i: BoardItem): boolean`;
    `stickyTag(i: BoardItem): { by: "cyph" | ""; slide: string }` (`{by: "cyph", slide: "Slide 14"}` — rendered as
    the Cyph face chip and a separate `Slide 14` pill); `boardSubtitle(b: StudyBoard, pages: number, ipadHere: boolean): string`
    (`"made by Cyph from {n} page{s}"` for a Cyph-made board, else `"you and Cyph"`); `latencyLabel(ms: number | null): string`
    (`"14 ms"`, `""` for null, `"slow link"` over 300); `HIS_COLORS` (same five values and order as the server).
  - `api`: `studyBuildBoard(subject)`, `studyBoardTurn(bid, body)`, `studyBoardActions(bid)`, `studyBoardUndo(aid)`,
    `studyBoardUndoBuild(bid, build)`, `studyBoardHandsOff(bid, on)`, `studyBoardCards(bid)`,
    `studyPresence(where, rtt?, editing?, board?)`, `studyOpen(on, target)`. `studyBoards()` resource deps become `["study", "boards"]`.

- [ ] **Step 1: Write the failing tests** in `board.test.ts`: `applyEvent` put/replace/del/unknown-del (asserting the
  exact arrays); `frames` with 150 points and `sent = 10` gives 3 frames of 64, 64, 12 points and `sent = 150`, the
  last frame `end` only when `end` is passed; `mergeInk` appends two frames of the same id in order; `stickyTag` for
  `{by: "cyph", slide: 14}` is `{by: "cyph", slide: "Slide 14"}` and for his sticky `{by: "", slide: ""}`;
  `boardSubtitle` for a Cyph-made board from 3 pages is `"made by Cyph from 3 pages"`, else `"you and Cyph"`;
  `latencyLabel(14) === "14 ms"`, `latencyLabel(null) === ""`, `latencyLabel(450) === "slow link"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/board.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `app: board events, live ink frames and link latency`.

### Task 7: `useBoard`: the board state hook

**Files:**
- Create: `app/src/study3/board/useBoard.ts`, `app/src/study3/board/useBoard.test.ts`

**Interfaces:**
- Consumes: Task 6.
- Produces: pure `boardReducer(state: BoardState, action: BoardAct): BoardState` (`BoardState { board: StudyBoard | null; items: BoardItem[]; live: Map<string, LiveStroke>; unsaved: Map<string, BoardItem>; error: string }`),
  and `useBoard(bid: string): { board; items; live; put(i: BoardItem): void; remove(id: string): void; error: string }`
  — loads `studyBoard`, applies bus events, retries unsaved writes every 5 s (as the old iPad `Board` did), and
  sends live frames through `ipc.sendEvent` when available.
- [ ] **Step 1: Write the failing tests** for `boardReducer`: a failed `put` stays in `unsaved` and a later success
  removes it; an echoed `put` for an item in `unsaved` with an older `updated` does not overwrite the local copy; a
  `gone` event sets `board` to `null` with `error === "This board was deleted."`; an `ink` `end` frame keeps the live
  stroke until the `put` with the same id arrives.
- [ ] **Step 2: Run** `npx vitest run src/study3/board`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `app: the board state hook`.

### Task 8: The shared board canvas and palette

**Files:**
- Create: `app/src/study3/board/BoardCanvas.tsx`, `app/src/study3/board/Palette.tsx`, `app/src/study3/board/board.css`

**Interfaces:**
- Consumes: Task 7; `lib/ink.ts` (`simplify`, `eraseAt`, `lassoed`, `moveStrokes`, `touches`); plan 1 `PageCanvas`
  for `"page"` items (with `bare`: ink only, no paper or rules); `CyphCanvas` from `app/src/ui/CyphCanvas.tsx` for the
  face chips and cursor (the same face `CyphSays` uses).
- Produces:
  - `BoardCanvas({ bid, layout: "ipad" | "pc", tool, color, cursorLabel })`: dotted `#fbfbf9` world, pinch/wheel zoom
    0.4–2 with the % pill, renders stroke/sticky/text/shape/connector/image/page items, his live strokes from the other
    device with a `"You, Pencil"` cursor, Cyph stickies with the face chip and `Slide N` pill (`stickyTag`), question
    stickies with label and chip, newly arrived Cyph strokes drawn on over 600 ms with a `"Cyph is drawing"` cursor (red
    ones: `"Cyph, checking"`), and a `"You, typing on PC"` label on the item a PC presence entry is `editing`.
  - `Palette({ layout, tool, color, onTool, onColor, onCyph })`: vertical white pill on the right (iPad), horizontal at
    the bottom (PC, `b-pcboard`); pens, eraser, lasso, then `HIS_COLORS` in order, then the green Cyph swatch
    (`onCyph`, not a colour).
- [ ] **Step 1: Write the failing test**: export `paletteSwatches(): { color: string; pen: boolean }[]` from
  `Palette.tsx` and test (in `app/src/study3/board/palette.test.ts`) that it returns the five `HIS_COLORS` with
  `pen: true` in `board.html` order and then `{ color: "#1f8a3a", pen: false }`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** the canvas, palette and CSS (values from Global Constraints and `board.html` lines 15–140).
  Eraser and lasso call `eraseAt`/`lassoed`/`moveStrokes`; erasing a Cyph item is allowed for him (it is his board)
  and goes through `remove`.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `app: the shared Freeform-style board canvas`.

### Task 9: iPad: open a board full screen, the build toast (`b-make`)

**Files:**
- Create: `app/src/ipad/study/BoardFull.tsx`
- Modify: `app/src/ipad/study/Study.tsx` (the `boards` place renders `BoardFull`; a board list when none is open),
  `app/src/ipad/study/NotebookFull.tsx` (the "Boards" side of its toggle lists boards and opens one), plan 1's
  d-ipad-check reply list (the placeholder becomes **"Make the board now"** → `studyBuildBoard`, then opens the board),
  `app/src/ipad/study/Ink.tsx` (delete the old dark `Board` once nothing imports it)

**Interfaces:**
- Consumes: Tasks 6–8, `onOpen`.
- Produces: `BoardFull({ bid, toast? })`: top bar `‹ Study`, board name with `boardSubtitle` under it, centred tools
  (pen, sticky, shapes, text, media), avatars `H` and Cyph with the green ring, share (opens on PC via
  `studyOpen("pc", {board})`), new; palette right; zoom pill; after a build the toast `{toast}` with **Undo**
  (`studyBoardUndoBuild`) and **Keep**. A heartbeat `studyPresence("board:" + bid, eventsRtt())` every 10 s while open.
  An `open` event for this iPad opens that board.
- [ ] **Step 1: Write the failing test**: export `toastAct(label: "Undo" | "Keep", build: string): { call: "undo_build" | null; close: true }`
  from `BoardFull.tsx` and test both labels in `app/src/ipad/study/boardFull.test.ts`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** against `b-make.png`.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS. Compare in `?ipad&mock` only if the browser preview is free.
- [ ] **Step 5: Commit** `ipad: the shared board, full screen`.

### Task 10: The voice bar with a typed ask box, and PC Hold-Space to the board (`b-together`)

**Files:**
- Create: `app/src/study3/board/VoiceBar.tsx`, `app/src/study3/board/voiceBar.test.ts`
- Modify: `app/src/ipad/study/BoardFull.tsx` (mount the bar), `app/src/pages/study/StudyPC.tsx` (while a board is
  open, the existing Hold-Space transcript and the typed Cyph box call `studyBoardTurn` instead of the general chat)

**Interfaces:**
- Consumes: `api.studyBoardTurn`, `say()`/`stopSaying()` from `lib/voiceOut.ts`, Task 8's `BoardCanvas` (its visible
  rect and a JPEG of it for checking).
- Produces:
  - `voiceReplies(turn: BoardTurn): { label: string; act: "send" | "hands_off" | "start_q" }[]` (pure; "Hands off" and
    "Hands off for now" → `hands_off`; "Start Q1" → `start_q`; anything else → `send`).
  - `askBody(text: string, mode: "talk" | "check", view: Rect, jpeg?: string): BoardTurnIn | null` (pure; `null` for
    blank text in talk mode; check mode with no text uses `"Check this"`; text cut to 500).
  - `VoiceBar({ turn, busy, onReply, onAsk, onCheck })`: the dark bar (`#10150e`) with Cyph's face, his last line, 2–3
    replies, a **Type to Cyph** field (send on Enter) and a **Check this** button that sends `mode: "check"` with the
    visible rect's JPEG (white background, ≤ 1600 px, quality 0.85). Tapping the face toggles Hands off. A turn's line
    is spoken with `say()` unless `quiet`.
- [ ] **Step 1: Write the failing tests** in `voiceBar.test.ts`: `b-make` replies `["Start Q1", "Hands off"]` → acts
  `["start_q", "hands_off"]`; `b-together` replies `["Got it, next", "Again, slower"]` → `["send", "send"]`;
  `askBody("why is it brittle?", "talk", r)` → `{message: "why is it brittle?", mode: "talk", view: r, images: []}`;
  `askBody("  ", "talk", r) === null`; `askBody("", "check", r, "b64")` has `message: "Check this"` and one image.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.** "Start Q1" starts a session on the first question sticky's `qid` topic through the
  existing session start the iPad already uses.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `study: ask Cyph on a board, typed on the iPad and spoken on the PC`.

### Task 11: PC: the board inside My notes (`b-pcboard`)

**Files:**
- Create: `app/src/pages/study/BoardPC.tsx`, `app/src/study3/board/CyphLog.tsx`, `app/src/study3/board/cyphLog.test.ts`
- Modify: `app/src/pages/study/MyNotes.tsx` (a "Notebook | Boards" toggle like the iPad's), `app/src/pages/study/StudyPC.tsx`
  (Cyph column content while a board is open; rail foot "iPad Pencil live, {latency}" from presence)

**Interfaces:**
- Consumes: Tasks 6–8, 10; `usePresence()` (the iPad entry's `board === bid` and `rtt`).
- Produces: `logRow(a: BoardAction, result?: {undone: number; kept: number}): { text: string; undoable: boolean }` and
  `CyphLog({ bid })` — "What Cyph did on this board": `studyBoardActions` rows, each with **Undo** (disabled and
  "undone" once undone; a `kept > 0` result shows "kept {kept} you changed"). The PC Cyph column shows the last turn via
  `CyphSays` with replies (`b-pcboard`: "Yes, draw it", "Hands off for now", "Turn this into cards" — the last calls
  `studyBoardCards` and says `"{made} draft cards. Swipe them in Cards."`). The pill `"iPad Pencil live, 14 ms"` (from
  `latencyLabel`) shows only when the iPad is on this board. The board header uses `boardSubtitle`. Typing a sticky on
  the PC beats `studyPresence("board:"+bid, null, itemId)`.
- [ ] **Step 1: Write the failing tests** in `cyphLog.test.ts` (live → `undoable`; undone → `false`; kept 1 → text
  ends with `"kept 1 you changed"`).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the PC board view against `b-pcboard.png`.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `pc: the board in My notes, with Cyph's undo list`.

### Task 12: Today path, phone and the plan-1 placeholders

**Files:**
- Modify: `app/src/lib/study3.ts` (`boardStep`) and its test file, `app/src/lib/types.ts` (`MissionStep.kind` adds
  `"board"`, `device` adds `"both"`), the iPad Today path and PC `Today.tsx` (render the step), `app/src/phone/Study.tsx`
  (plan 1's gap list placeholders)

**Interfaces:**
- Produces: `boardStep(b: StudyNow["boards"], topicName?: string): MissionStep | null` — `null` when nothing is
  makeable and no board was made today; else `{ kind: "board", label: "Board: " + (today[0]?.title ?? topicName ?? "today's notes"), sub: "Cyph draws it out with you, live on the PC too", min: 15, count: 1, device: "both" }`.
  Device label for `"both"` is `"iPad + PC"` (`d-ipad-today`).
- Phone (plan 1's placeholders): **"Open board on iPad"** → `studyOpen("ipad", {board})` for today's board of that
  subject (or builds it first with `studyBuildBoard` when only makeable), then toast `"Opened on your iPad"`; when
  `boards.today` has that subject, Cyph's own `CyphSays` line above the gap list ends with
  `" I already put them on your board too."` (`d-phones`: "Your Chem notes skipped 2 things. I already put them on your board too.").
- [ ] **Step 1: Write the failing tests** for `boardStep`: empty → `null`; one makeable Chem → the label
  `"Board: today's notes"` and `device: "both"`; a board made today titled "Ionic bonding" → `"Board: Ionic bonding"`;
  and for an exported `gapLine(n: number, short: string, onBoard: boolean): string` → `gapLine(2, "Chem", true) ===
  "Your Chem notes skipped 2 things. I already put them on your board too."`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** `boardStep`, `gapLine`, render the step on both Today paths (tap: iPad opens the board or
  builds it; PC opens My notes → Boards), and the phone pieces.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `study: the board step on Today, and open-on-iPad from the phone`.

## Closing checks

- [ ] Full Python command: no new failures (KNOWN-K environment failures excluded as listed). `npx vitest run`,
  `npx tsc --noEmit`, `npm run build`: green.
- [ ] `git grep -n "1f8a3a" app/src cyph/core` shows green only in Cyph-owned code paths and CSS variables.
- [ ] `git grep -n "Quiet in class" cyph/` shows only `cyph/core/quiet.py`.
- [ ] Every new route appears in a 401 test (`grep -n "401" tests/test_core_board*.py`).
- [ ] Deploying to hazserver and rebuilding the PC app and APK are separate requests; this plan ends at a green branch.
