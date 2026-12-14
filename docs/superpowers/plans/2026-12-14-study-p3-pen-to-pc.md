# Study v3 Phase 3, plan 2: Pen to PC with live graphs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While he does questions on the PC, each question is sent to his iPad board too: he works it by hand on the
iPad, the PC shows the question large, Cyph's graph ("drawn live") and his working mirrored live; on submit Cyph marks
it (3.4 rules, dissection from Phase 2), ticks and circles lines on the board, and plots his answer on the graph.

**Architecture:** A new `cyph/core/graphs.py` computes every visual in code from a parsed function (sympy, with Phase 2
plan 2's safety rules: the model only proposes *which* function and range, never a number on the graph). A new
`cyph/core/pen.py` (`Pen`, owned by `StudyService`) ties a running PC session step to a "Pen to PC" board: it places
the question card, a working frame and the visual card through `Boards.apply` (so every step is in Cyph's undo list),
takes the iPad's JPEG of the frame as the answer through the existing `Engine.answer`, and turns the result's
`dissect` view into board marks. Live strokes use plan 1's `ink` frames; the PC mirrors the frame region.

**Tech Stack:** Python 3 / FastAPI / SQLite / sympy (already required by Phase 2 plan 2); React + TypeScript + Vite
(SVG for graphs), vitest; unittest + FastAPI TestClient.

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` §5 Phase 3 item 2, 3.19 (Pen to PC), 3.4
(marking), 7 (live pen relay, graphing tool).

**Mockups (Phase 3, newest only):** `docs/mockups/study3/board.html` scenes "Pen to PC" a/b/c:
- (a) question sent: iPad `shots/p2-a-ipad.png`, PC `shots/p2-a-pc.png` (Tasks 3, 6, 7).
- (b) marked with a slip: iPad `shots/p2-b-ipad.png`, PC `shots/p2-b-pc.png` (Tasks 4, 6, 7).
- (c) full marks: iPad `shots/p2-c-ipad.png`, PC `shots/p2-c-pc.png` (Tasks 4, 5, 6, 7).
- Do **not** build from `shots/b-pen.png` (superseded: the iPad as a drawing tablet for the PC).

**Depends on:** Phase 3 plan 1 (`2026-12-14-study-p3-boards.md`): `Boards.apply/put`, `boards.CY/RED/STICKY_CY/STICKY_Q`,
`svc.publish`, `svc.presence` (`open`, `view`), `quiet.in_class/QUIET`, `ink` frames, `boardBus`, `BoardCanvas`,
`BoardFull`, `VoiceBar`, `latencyLabel`, `eventsRtt`, `CyphLog`. Phase 2 plan 2: `_mark_full` result key `dissect`
(view: `mistake, line, lines[{n, text, ok, box}], his, right, why, etype, label, confirm {text, conf} | null, state,
pattern{id, name, week}, say`), `Dissector.confirm(mid, ok, text)`, `dissect.ordinal`, the line-confirm UI.

## Rulings

1. Read-line confirm (controller ruling): a picture dissection whose `confirm.conf >= UNSURE` (0.6, the
   `notes_check.UNSURE` constant, imported, not copied) is confirmed by `Pen.answer` itself with
   `Dissector.confirm(mid, True)` and drawn at once. Below 0.6 the board stays unmarked and Cyph asks first. The flagged
   line's reading is still shown (it is in the say: `Line 3: …`), which meets 3.4.
2. Graph domain (controller ruling): `answer_spec` widens x to cover every value he wrote, 0.2 either side, so
   `t = 3.56` reads `v = 24, still moving`. `"after the graph ends"` is used only when the model gave a physical end
   (`end`, e.g. "for 0 ≤ t ≤ 5") and his value is past it; `"before it even started"` only for a negative time on a
   motion graph.
3. The PC and iPad lines differ, as in the mockup: the result carries `say` (PC Cyph column) and `ipad_say` (iPad
   voice bar), each with its own replies.
4. After full marks Cyph prepares the next question on the board (the "Q5, 4 marks" sticky, action `Got Q5 ready`),
   but the PC session only moves on when he taps **Next question**.
5. The "Remember" sticky comes from the question's mark scheme through one cached model call per question; if that
   call fails there is no Remember sticky (never a made-up one).
6. Graph subjects are maths and physics only (3.19): `subject_key(name)` in `{"math", "mathematics", "emath", "amath",
   "additionalmathematics"}` or containing `"physics"` (so `Science (Physics)` counts).
7. The slip line follows the mockup (`Line 3: divide every term by 6. …`), built by Pen from the dissect's `line` and
   `why`, not Phase 2's `So close! All right except **line 3**` say, so the "again, Nth time" tail never doubles up
   with `Third sign slip this week`.

## Global Constraints

- Visuals are computed in code (7): the model may only return `{"kind", "fn", "var", "lo", "hi", "end"?}`; every
  plotted point, stop, mark and label number comes from `graphs.py`. If that request fails validation there is no
  visual, and the panel says `No graph for this one.` (never a made-up picture).
- Expression safety (same as Phase 2 plan 2 `step_ok`): text ≤ 80 chars; after `answers._clean` and `^`→`**`,
  lowercased text matches `^[0-9a-z+\-*/(). ]*$`; alphabetic runs are one letter or one of `sqrt sin cos tan ln log pi`;
  `parse_expr` with a restricted `global_dict` (no builtins); `try/except Exception → None`.
- Marking follows 3.4: answer first, then the read-line confirm (Ruling 1), then the code check. Red rings are drawn
  only on a confirmed reading; a submit is his request to check, so red is allowed (plan 1 `check` mode manners).
- Quiet in class: `Pen.send` and `Pen.answer` during `quiet.in_class(svc.planner)` raise `StudyError(QUIET, 409)` and
  draw nothing (Pen is a deliberate session, but board manners forbid drawing in class).
- Colours and manners from plan 1: Cyph green `#1f8a3a`, red `#c0392b`, the visual card is a white card with a
  `2px solid #1f8a3a` border (`board.html .vcard`); everything Cyph puts on the board goes through `Boards.apply`.
- Copy uses the mockup's typography: `v–t` (en dash), `−` (U+2212) for negative numbers, `÷`.
- The working frame JPEG: white background, the frame's strokes only, longest side ≤ 1600 px, quality 0.85, ≤ 2 MB;
  the server re-checks with the existing `pics()` limits.
- No iPad: the PC Questions page is unchanged ("no iPad? press T to type").
- Every new route `Depends(auth)`, 401-tested. Model failure is never success (502, nothing drawn, nothing saved).
- Secrets, git, test commands (including the KNOWN-K list), "no inherited test methods": exactly as in plan 1's
  Global Constraints.

## Review Focus

1. The model's graph request names a function that is not in the question (`s = t^2` for a cubic question), a huge
   range, `__import__`, or a non-polynomial with no real stop: no visual or a visual with no stop marks, never an
   exception, never `eval` of model text. (Task 2)
2. His answer line is unreadable, read with confidence 0.3, or has no `t = …`: no ring until he confirms, no "your t"
   marks without a value; the mark itself still comes from `_mark_full`. (Task 4)
3. The PC moves to the next question while the iPad is mid-stroke, a stale iPad submits for the previous question, or
   he double-taps "Done, mark it": 409 `That question has moved on.` for the stale one, and the double tap marks and
   draws once. (Tasks 3, 4)
4. The iPad drops off the link during a question: the PC falls back to its own answer box within 30 s (presence
   stale), and the question already on the board stays. (Task 7)
5. He taps "Make it a card" twice, or the automatic third-slip card fires on the same mistake: one card per mistake.
   (Task 5)

---

### Task 1: `graphs.py`: functions, samples, stops and specs

**Files:**
- Create: `cyph/core/graphs.py`
- Test: `tests/test_core_graphs.py` (new)

**Interfaces:**
- Produces:
  - `parse_fn(text: str, var: str) -> object | None` (a sympy expression whose only free symbol is `var`, or `None`).
  - `sample(expr, var: str, lo: float, hi: float, n: int = 121) -> list[list[float]]` (`lambdify(..., "math")`;
    non-finite or `abs(y) > 1e6` points dropped; values rounded to 4 dp).
  - `roots_in(expr, var: str, lo: float, hi: float) -> list[float] | None` (real roots of a polynomial of degree ≤ 4 in
    `[lo, hi]`, sorted, rounded to 3 dp; `None` when not such a polynomial).
  - `values_in(text: str, var: str) -> list[float]` (numbers in `t = 3.56 or -0.56`, `t = 1, 2`, `t=1 or t=2`; unicode
    minus accepted; `[]` when the line has no `var =`).
  - `fmt(x: float) -> str`: the nearest whole number when within 0.05 of it, else 2 dp with trailing zeros dropped;
    negatives with `−` (U+2212). `fmt(23.96) == "24"`, `fmt(-0.56) == "−0.56"`, `fmt(5.0) == "5"`, `fmt(1.5) == "1.5"`.
  - `COUNT = {1: "Once", 2: "Twice", 3: "Three times"}`.
  - `motion_spec(fn: str, var: str = "t", lo: float = 0, hi: float | None = None, end: float | None = None) -> dict | None`
    — the (a) visual: `{"kind": "motion", "title": "the particle, moving", "var", "fn", "end",
    "x": {"label": f"{var} (s)", "min", "max"}, "y": {"label": "s (m)", "min", "max"}, "series": [{"id": "s", "pts"}],
    "marks": [], "track": {"series": "s", "secs": 6}, "caption"}`. `hi` defaults to `max(stops) + 1` (or 5 with no
    stops), capped at 20. Caption: `f"Watch the dot. {COUNT[n]} it stops and turns back. When? Work it out on your iPad."`
    for n stops, or `"Watch the dot. Work out when it is at rest on your iPad."` for none. Stops are **not** marked in (a).
  - `answer_spec(spec: dict, his: list[float]) -> dict` — the (b) visual: title `"your answer, checked on a graph"`,
    series `v` (the derivative) resampled over `x = [min(x.min, min(his) - 0.2), max(x.max, max(his) + 0.2)]`, each
    side capped to `±100`; a dashed zero line; per value `h`, in order: `h < 0` (motion) →
    `f"your {var} = {fmt(h)} before it even started"`; `end` set and `h > end` → `f"your {var} = {fmt(h)} after the graph ends"`;
    `abs(v(h)) > 0.05` → `f"your {var} = {fmt(h)} v = {fmt(v(h))}, still moving"`; else `f"your {var} = {fmt(h)} v = 0, stopped"`;
    plus the mark `"it really stops where v crosses 0"` at each real stop. Caption (first moving value `h`):
    `f"Your answer says it stops at {var} = {fmt(h)}. The graph says it's doing {fmt(v(h))} m/s then. The real stops are where the line crosses 0."`,
    or `"The real stops are where the line crosses 0."` with none.
  - `reveal_spec(spec: dict) -> dict` — the (c) PC visual: title `"where it stops"`, the `s` series with marks
    `f"{var} = {fmt(t)} s, stops at {fmt(s(t))} m"` per stop, caption for two stops
    `f"Both right. The dot runs out to {fmt(s1)} m, stops at {var} = {fmt(t1)}, backs up to {fmt(s2)} m, stops at {var} = {fmt(t2)}, then speeds off. The same sketch is on your board."`
    (one stop: `f"Right. The dot stops at {var} = {fmt(t1)}, {fmt(s1)} m out. The same sketch is on your board."`).
  - `vt_card_spec(spec: dict) -> dict` — the (c) board card: title `"v–t sketch, keep for revision"`, the `v` series,
    the dashed zero line, one mark `f"v = 0 here: {', '.join(f'{var} = {fmt(t)}' for t in stops)}"`.
  - `plot_spec(fn: str, var: str, lo: float, hi: float) -> dict | None` — `kind: "plot"`, title `"the graph"`, marks at
    its real roots.
- [ ] **Step 1: Write the failing tests** in `class TestGraphs(unittest.TestCase)` with the mockup's question
  `s = 2t³ − 9t² + 12t`:

```python
def test_parse_and_refuse(self):
    self.assertIsNotNone(parse_fn("2t^3 - 9t^2 + 12t", "t"))
    for bad in ("__import__('os')", "t" * 81, "2x + t", "exp(t)", "t; 1"):
        self.assertIsNone(parse_fn(bad, "t"), bad)

def test_stops(self):
    e = parse_fn("6t^2 - 18t + 12", "t")
    self.assertEqual(roots_in(e, "t", 0, 5), [1.0, 2.0])
    self.assertIsNone(roots_in(parse_fn("sin(t)", "t"), "t", 0, 5))

def test_values_in(self):
    self.assertEqual(values_in("t = 3.56 or −0.56", "t"), [3.56, -0.56])
    self.assertEqual(values_in("t=1 or t=2", "t"), [1.0, 2.0])
    self.assertEqual(values_in("v = 0", "t"), [])

def test_fmt(self):
    self.assertEqual([fmt(23.96), fmt(-0.56), fmt(5.0), fmt(1.5)], ["24", "−0.56", "5", "1.5"])

def test_motion_spec(self):
    s = motion_spec("2t^3 - 9t^2 + 12t")
    self.assertEqual((s["x"]["min"], s["x"]["max"], s["marks"]), (0, 3.0, []))
    self.assertEqual(s["caption"], "Watch the dot. Twice it stops and turns back. When? Work it out on your iPad.")

def test_answer_spec_matches_the_mockup(self):
    a = answer_spec(motion_spec("2t^3 - 9t^2 + 12t"), [3.56, -0.56])
    self.assertEqual((a["x"]["min"], a["x"]["max"]), (-0.76, 3.76))
    self.assertEqual([m["label"] for m in a["marks"]],
                     ["your t = 3.56 v = 24, still moving", "your t = −0.56 before it even started",
                      "it really stops where v crosses 0", "it really stops where v crosses 0"])
    self.assertEqual(a["caption"], "Your answer says it stops at t = 3.56. The graph says it's doing 24 m/s then. "
                                   "The real stops are where the line crosses 0.")

def test_after_the_end_only_with_a_physical_end(self):
    a = answer_spec(motion_spec("2t^3 - 9t^2 + 12t", end=3), [3.56])
    self.assertEqual(a["marks"][0]["label"], "your t = 3.56 after the graph ends")

def test_reveal_and_board_card(self):
    s = motion_spec("2t^3 - 9t^2 + 12t")
    self.assertEqual([m["label"] for m in reveal_spec(s)["marks"]], ["t = 1 s, stops at 5 m", "t = 2 s, stops at 4 m"])
    self.assertEqual(reveal_spec(s)["caption"], "Both right. The dot runs out to 5 m, stops at t = 1, backs up to 4 m, "
                                                "stops at t = 2, then speeds off. The same sketch is on your board.")
    card = vt_card_spec(s)
    self.assertEqual((card["title"], [m["label"] for m in card["marks"]]),
                     ("v–t sketch, keep for revision", ["v = 0 here: t = 1, t = 2"]))
```

- [ ] **Step 2: Run** `python -m pytest tests/test_core_graphs.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** `graphs.py` (sympy imported lazily; `answer_spec` with `his == []` returns the `v` series
  and the stop marks only).
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit** `study: graphs computed in code (stops, his answer, the reveal)`.

### Task 2: Which graph for a question (the model proposes, code checks)

**Files:**
- Modify: `cyph/core/graphs.py` (`GRAPH_ASK`, `graph_subject`, `numbers_ok`, `visual_for`), `cyph/core/study.py`
  (table `visuals(qid TEXT PRIMARY KEY, spec TEXT, created TEXT)`)
- Test: `tests/test_core_graphs.py` (`TestVisualFor(GraphBase)`; `GraphBase` seeds a Physics question with no test methods)

**Interfaces:**
- Produces:
  - `GRAPH_ASK = "Which function should Cyph graph for this question?"` — reply JSON
    `{"kind": "motion" | "plot" | "none", "fn": str, "var": one letter, "lo": number, "hi": number, "end": number | null}`
    (`end` only when the question itself states where the motion stops being valid).
  - `graph_subject(name: str) -> bool` — Ruling 6.
  - `numbers_ok(fn: str, question: str) -> bool` — every number in `fn` appears in the question text (after
    `answers._clean`, superscripts → `^n`).
  - `visual_for(svc, qid: str) -> dict | None` — cached in `visuals` (a cached `"none"` stores `spec = 'null'` so the
    model is asked once per question); subject failing `graph_subject` → `None` with no model call; `kind` `none`,
    failed `numbers_ok`, `var` not in the question, `hi - lo` outside `(0, 100]`, `end` present and not inside
    `(lo, 100]` or not a number in the question, or a spec function returning `None` → `None`. A model exception →
    `None` and **not** cached (retried next time).
- [ ] **Step 1: Write the failing tests**: a good reply gives `kind == "motion"` and the Task 1 caption; a reply with
  `fn: "t^2"` for the cubic question → `None`; a Chemistry question → `None` with `ai.calls == []`; `graph_subject`
  is true for `"E Math"`, `"A-Math"`, `"Mathematics"`, `"Physics"`, `"Science (Physics)"` and false for
  `"Chemistry"`, `"Science (Chemistry)"`; a reply `"{oops"` → `None` cached (second call makes no model call); a raising
  AI → `None` and the next call asks again.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: Cyph picks a graph for a question, checked against the question`.

### Task 3: `Pen`: send a question to the iPad board

**Files:**
- Create: `cyph/core/pen.py`
- Modify: `cyph/core/study.py` (`StudyStore.BOARD_KINDS` adds `"question"`, `"frame"`, `"visual"`; `StudyService.pen`),
  `cyph/core/board_api.py` (routes), `cyph/core/app.py` (`UPLOAD_PATHS` adds `"/study/pen/"`)
- Test: `tests/test_core_pen.py` (new; `PenBase` with no test methods: a PC session `Engine.start("desk", "topic", tid)`
  on a Physics kinematics topic with the mockup question (Q4 of a 12-question session, 3 marks), `svc.publish`
  captured, a `FakePenAI` answering `GRAPH_ASK`)

**Interfaces:**
- Consumes: `Engine.view(sid)` (its current step's question id, text, number, count), `Boards.apply`, `visual_for`,
  `svc.presence.open`, `quiet.in_class/QUIET`.
- Produces:
  - kv `pen:live` holding `{"zid", "qid", "n", "of", "board", "frame", "question_item", "visual_item", "subject",
    "topic", "marks", "var", "fn", "spec"}`.
  - `Pen.state() -> dict | None`.
  - `Pen.send(zid: str, dev: dict) -> dict` → `{"state", "actions", "say", "replies", "ipad_say", "ipad_replies"}`.
    Uses (or makes, `made_by='cyph'`) the subject's board titled `f"Pen to PC · {d MMM}"` for today; stacks below
    earlier questions: question card (`kind "question"`, `w=900, h=160`, `data {qid, text, marks, tag: "Cyph sent this from your PC"}`),
    working frame (`kind "frame"`, `w=900, h=700`, `data {qid}`), and when `visual_for` gives one, a visual card
    (`kind "visual"`, `x = frame.x + 940`, `w=420, h=300`, `data {spec, title: "Cyph: " + card title}`, card title
    `"the particle's graph"` for motion, `"the graph"` for plot). Two actions: `f"Sent Q{n} to your PC and iPad"` and,
    with a visual, `"Drew the particle's graph on both"` (motion) or `"Drew the graph on both"` (plot). Lines (board.html (a)):
    - `say` = `f"Question {n} is up. Solve it on your iPad board, by hand. I'll watch your working come in."` plus, for
      motion, `" Small hint: at rest means v = 0."`; `replies = ["Hint", "Skip this one", 'What does "at rest" mean?']`
      for motion, else `["Hint", "Skip this one"]`.
    - `ipad_say` = `"Question's on your PC. Write it out here, I'm watching."` plus `" I put the particle's graph on your board too."`
      when there is a visual; `ipad_replies = ["Hint", "Hands off"]`.
    Publishes `{"type": "pen", "state": state}` and `presence.open(dev, "ipad", pen=zid)`. Sending the same question
    twice returns the state and lines with `actions: []` and no new items. In class → 409 `QUIET`, nothing placed.
  - `Pen.check(zid: str, qid: str) -> dict` — the live state, or `StudyError("That question has moved on.", 409)`
    when `zid`/`qid` differ from the live state or the session's current step.
  - `Pen.stop(zid: str) -> None` — clears `pen:live`, publishes `{"type": "pen", "state": None}`.
  - Routes: `GET /study/pen`, `POST /study/pen/{zid}/send`, `POST /study/pen/{zid}/stop`.
- [ ] **Step 1: Write the failing tests**: `send` places exactly 3 items with kinds `question/frame/visual` on a board
  titled `"Pen to PC · 14 Dec"` (freeze the date), two actions with the labels above, the exact `say`
  (`"Question 4 is up. Solve it on your iPad board, by hand. I'll watch your working come in. Small hint: at rest means v = 0."`)
  and `replies`, the exact `ipad_say`, a `pen` message and an `open` message with `on == "ipad"`; a second `send` adds
  nothing; a Chemistry session sends with no visual and one action; `send` in class raises 409 with `QUIET` and
  places nothing; `check` with the previous `qid` after `Engine.next` raises 409 `"That question has moved on."`;
  the three routes are 401 without a token.
- [ ] **Step 2: Run** `python -m pytest tests/test_core_pen.py -q -p no:cacheprovider`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: Pen to PC sends the question to the iPad board`.

### Task 4: `Pen.answer`: mark the iPad's working and draw it on the board

**Files:**
- Modify: `cyph/core/pen.py`, `cyph/core/board_api.py`
- Test: `tests/test_core_pen.py` (`TestPenMark(PenBase)`, `TestPenPure(unittest.TestCase)`)

**Interfaces:**
- Consumes: `Engine.answer(sid, body, images)` (result with `score`, `max`, `points`, `headline`, and plan 2's
  `dissect`), `Dissector.confirm`, `notes_check.UNSURE`, `graphs.values_in/answer_spec/reveal_spec/fmt`, `dissect.ordinal`.
- Produces:
  - `ORDINAL_WORDS = ("First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth")`;
    `ordinal_word(n: int) -> str` (`ORDINAL_WORDS[n-1]`, else `dissect.ordinal(n)`).
  - `first_diff(his: str, right: str) -> str` (pure): the first token of `right` that differs from `his`, with its
    sign when it is a signed number (`("t^2 - 3t - 2 = 0", "t^2 - 3t + 2 = 0") → "+2"`); `""` when none or longer
    than 12 chars.
  - `frame_point(box: list, frame: dict) -> tuple[float, float, float, float]` (pure): a `[ymin, xmin, ymax, xmax]`
    0–1000 box of the frame JPEG → board `(x, y, w, h)`.
  - `Pen.answer(zid: str, qid: str, image: dict, typed: str = "", dev: dict | None = None) -> dict` →
    `{"result": <the engine result>, "say", "mood", "replies", "ipad_say", "ipad_replies", "actions": [BoardAction], "pc_visual": "answer" | "reveal" | None}`.
    Steps:
    1. In class → 409 `QUIET`. Then `check`.
    2. Under `store.lock`: if kv `pen:drawn:{zid}:{qid}` exists, return its stored value (a double tap marks and draws
       once). Else set kv `pen:marking:{zid}:{qid}`; a second call that sees it raises
       `StudyError("Still marking that one.", 409)`. The marking key is removed in `finally`.
    3. `Engine.answer`; a raise propagates (nothing drawn). The finished return value is stored in `pen:drawn:…`.
    4. Wrong with a `dissect` whose `confirm` is set: when `confirm.conf >= UNSURE`, call
       `Dissector.confirm(mistake, True)` and use the view it returns (its `pattern.week` now counts this slip), then
       draw (5). Below `UNSURE`: no marks; `say = ipad_say = f"Line {line} reads '{confirm.text}', right?"`; replies
       `["Yes", "No, it says…"]`.
    5. Wrong with a confirmed dissect: action `f"Ticked line{'s' if k > 1 else ''} {', '.join(ns)}"` (green `✓` left of
       each line with `ok is True` and a box; skipped when there are none) and action
       `f"Circled line {line} on your board"` (red ellipse around the line's box plus red text `first_diff(his, right)`
       to its right, when non-empty). For a motion visual and `values_in(last line text) != []`, action
       `"Plotted your answer on the graph"` replacing the visual card's spec with `answer_spec`; `pc_visual = "answer"`.
       Pen builds its own lines (not Phase 2's `dissect.say`, whose "again, Nth time" tail would double up with the
       third-slip line): `say = f"Line {line}: {why}"`, then, when plotted, `" I plotted your answer on the graph so you can see it's off."`,
       then the third-slip tail (Task 5). `ipad_say = f"Line {line}: {why}"` then
       `f" Look at your PC: your {var} = {fmt(h)} isn't where it stops."` for the first plotted value that is not a
       stop. Replies `["Fixing it", f"Why {fix}?" (or "Why?" when `first_diff` is empty), "Show me the working"]`;
       `ipad_replies` the first two.
    6. Wrong with no `dissect`: no board marks; say the result's `headline`; replies `["Show me the working", "Next question"]`.
    7. Full marks: action `f"Marked it {score}/{max}"` (green `✓` beside every line with a box from the dissect lines
       when present, else beside the frame's last line, plus a green `{score}/{max}` text under the frame), then Task 5's
       full-marks extras. `pc_visual = "reveal"` for motion.
  - `Pen.confirm(zid: str, mid: str, ok: bool, text: str = "") -> dict` — calls `Dissector.confirm`, then draws as in
    step 5 (or, when it returns `dissect: None`, says its `say`, no marks); replaces the stored `pen:drawn` value.
  - Routes: `POST /study/pen/{zid}/answer` `PenAnswerIn {qid: str, image: dict, answer: str = ""}` (image through
    `pics()`), `POST /study/pen/{zid}/confirm` `{mid, ok, text}`.
- [ ] **Step 1: Write the failing tests.** `FakePenAI` returns, for the marking prompt, the plan 2 `_mark_full` shape
  scoring 1/3, and for the dissection prompt (plan 2's `"Find the first wrong step in his working."`) the mockup's four
  lines `["at rest → v = 0", "v = 6t^2 - 18t + 12 = 0", "t^2 - 3t - 2 = 0", "t = 3.56 or -0.56"]` with boxes,
  `line: 3`, `his: "t^2 - 3t - 2 = 0"`, `right: "t^2 - 3t + 2 = 0"`, `why: "divide every term by 6. +12 ÷ 6 is +2, not −2."`,
  pattern `sign slip`, line confidence `self.ai.conf` (default 0.95). Phase 2's dissect marks line 1 (a statement)
  `ok: None` and line 2 `ok: True`.

```python
def test_slip_draws_ring_and_plots_answer(self):
    got = self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertEqual([a["label"] for a in got["actions"]],
                     ["Ticked line 2", "Circled line 3 on your board", "Plotted your answer on the graph"])
    red = [i for i in self.items() if i["data"].get("color") == "#c0392b"]
    self.assertEqual(sorted(i["kind"] for i in red), ["shape", "text"])
    self.assertEqual([i for i in red if i["kind"] == "text"][0]["data"]["text"], "+2")
    self.assertEqual(got["say"], "Line 3: divide every term by 6. +12 ÷ 6 is +2, not −2. "
                                 "I plotted your answer on the graph so you can see it's off.")
    self.assertEqual(got["ipad_say"], "Line 3: divide every term by 6. +12 ÷ 6 is +2, not −2. "
                                      "Look at your PC: your t = 3.56 isn't where it stops.")
    self.assertEqual((got["replies"], got["ipad_replies"], got["pc_visual"]),
                     (["Fixing it", "Why +2?", "Show me the working"], ["Fixing it", "Why +2?"], "answer"))
    self.assertEqual(self.store.one("SELECT state FROM mistakes")["state"], "confirmed")

def test_low_confidence_asks_first(self):
    self.ai.conf = 0.3
    got = self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertEqual((got["actions"], got["say"]), ([], "Line 3 reads 't^2 - 3t - 2 = 0', right?"))
    self.assertFalse(any(i["data"].get("color") == "#c0392b" for i in self.items()))
    mid = got["result"]["dissect"]["mistake"]
    after = self.svc.pen.confirm(self.zid, mid, True)
    self.assertEqual([a["label"] for a in after["actions"]][1], "Circled line 3 on your board")

def test_double_submit_draws_once(self):
    a = self.svc.pen.answer(self.zid, self.qid, JPEG)
    n = len(self.items())
    b = self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertEqual((len(self.items()), b["actions"], len(self.ai.mark_calls)), (n, a["actions"], 1))

def test_stale_question(self):
    with self.assertRaises(StudyError) as e:
        self.svc.pen.answer(self.zid, "q_old", JPEG)
    self.assertEqual(e.exception.code, 409)

def test_marking_failure_draws_nothing(self):
    self.ai.broken = True
    with self.assertRaises(StudyError):
        self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertEqual(len(self.svc.boards.actions(self.board)), 2)   # only the two from send
```

  Plus `TestPenPure`: `first_diff` cases above and `("x = 2", "x = 2") → ""`; `frame_point([100, 0, 200, 1000],
  {"x": 40, "y": 240, "w": 900, "h": 700}) == (40, 310, 900, 70)`; `ordinal_word(3) == "Third"`, `ordinal_word(11) == "11th"`;
  401 tests for the two routes.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: Pen to PC marks the iPad's working and draws it on the board`.

### Task 5: Full-marks extras, cards and the next question

**Files:**
- Modify: `cyph/core/pen.py`, `cyph/core/board_api.py`
- Test: `tests/test_core_pen.py` (`TestPenAfter(PenBase)`)

**Interfaces:**
- Consumes: `graphs.vt_card_spec`, `StudyStore.add_card`, `svc.ai.generate`, the question's mark scheme.
- Produces:
  - Full marks (Task 4 step 7), in this order of actions after `Marked it {s}/{m}`:
    - motion: `"Put the v–t sketch on your board"` adding a visual card `vt_card_spec`, titled
      `"Cyph: v–t sketch, keep for revision"`, beside the frame;
    - `Pen._remember(qid) -> str | None`: one model call per question (`REMEMBER_ASK = "One line to remember from this mark scheme"`,
      reply `{"line": str ≤ 120}`), cached in kv `pen:remember:{qid}` (a failure caches nothing and adds nothing);
      a Cyph sticky `data {title: "Remember", text: line, chip: "for revision"}` in the same action as the sketch
      (or its own action `"Left a Remember note"` when there is no visual);
    - when another question follows: action `f"Got Q{n+1} ready"` adding a question sticky (`STICKY_Q`) with
      `label = f"Q{n+1}, {marks} mark{'s' if marks != 1 else ''}"`, `chip = "on your PC"`, below the frame.
    Says (board.html (c)): PC `f"{s} out of {m}! The PC graph and your board show the same thing: it stops at {stops}. I left the v–t sketch on your board so it's there when you revise."`
    for motion (`stops` = `"t = 1 and t = 2"`), else `f"{s} out of {m}!"`; iPad
    `f"{s} out of {m}! It stops at {stops}. I left the sketch on your board."` (motion) plus
    `f" Question {n+1} is on your PC."` when another follows. Replies PC `["Next question", "Turn this into a card", "Why does v = 0 mean stopped?"]`
    (the last only for motion); iPad `["Next question", "Make it a card"]`.
  - Third slip (Task 4 step 5, after the auto-confirm): when `dissect.pattern.week >= 3`, one **draft** card for that
    mistake (kv `pen:card:{mid}`), action `f"Made a card: {pattern name}"`, and the say tail
    `f" {ordinal_word(week)} {pattern name lower} this week, so I'm adding a card for it."`.
  - `Pen.card(zid: str, mid: str) -> dict` — "Make it a card" / "Turn this into a card": an **approved** card
    (`front = f"Fix this line: {his}"`, `back = f"{right}. {why}"`) once per mistake id (kv `pen:card:{mid}`); a draft
    made by the third-slip rule is approved instead of duplicated. On full marks with no mistake this session, the card
    is the question's Remember line (`front = question text`, `back = remember line`), once per question. Action
    `f"Made a card: {pattern name or label}"`.
  - `Pen.next(zid: str, dev: dict) -> dict` — `Engine.next` then `send` (so `Sent Q{n} …` is logged for the new one).
  - Routes: `POST /study/pen/{zid}/card` `{mid?: str}`, `POST /study/pen/{zid}/next`.
- [ ] **Step 1: Write the failing tests**:

```python
def test_full_marks(self):
    self.ai.full = True
    got = self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertEqual([a["label"] for a in got["actions"]], ["Marked it 3/3", "Put the v–t sketch on your board", "Got Q5 ready"])
    self.assertEqual(got["say"], "3 out of 3! The PC graph and your board show the same thing: it stops at t = 1 and t = 2. "
                                 "I left the v–t sketch on your board so it's there when you revise.")
    self.assertEqual(got["ipad_say"], "3 out of 3! It stops at t = 1 and t = 2. I left the sketch on your board. Question 5 is on your PC.")
    stickies = [i for i in self.items() if i["kind"] == "sticky"]
    self.assertEqual(sorted(i["data"].get("title") or i["data"].get("label") for i in stickies), ["Q5, 4 marks", "Remember"])
    ticks = [i for i in self.items() if i["kind"] == "text" and i["data"]["text"] == "✓"]
    self.assertEqual(len(ticks), 4)

def test_remember_failure_adds_no_sticky(self):
    self.ai.full, self.ai.remember_raises = True, True
    self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertFalse(any(i["data"].get("title") == "Remember" for i in self.items()))

def test_one_card_per_mistake(self):
    got = self.svc.pen.answer(self.zid, self.qid, JPEG)
    mid = got["result"]["dissect"]["mistake"]
    self.svc.pen.card(self.zid, mid); self.svc.pen.card(self.zid, mid)
    self.assertEqual(self.store.one("SELECT COUNT(*) n FROM cards")["n"], 1)

def test_third_slip(self):
    self.seed_slips(2)          # two confirmed sign slips in the last 7 days
    got = self.svc.pen.answer(self.zid, self.qid, JPEG)
    self.assertEqual(got["say"], "Line 3: divide every term by 6. +12 ÷ 6 is +2, not −2. "
                                 "I plotted your answer on the graph so you can see it's off. "
                                 "Third sign slip this week, so I'm adding a card for it.")
    self.assertEqual(self.store.one("SELECT state FROM cards")["state"], "draft")
```

  (The full-marks fixture's dissect lines are the four mockup lines with the third fixed; the next question has 4
  marks.) Plus `test_next_sends_the_next_question` and 401 tests for the two routes.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the file and the full Python command. Expected: PASS.
- [ ] **Step 5: Commit** `study: Pen to PC full marks, Remember notes, cards and the next question`.

### Task 6: The graph view and the iPad side (`p2-*-ipad`)

**Files:**
- Create: `app/src/study3/Graph.tsx`, `app/src/study3/graph.ts`, `app/src/study3/graph.test.ts`,
  `app/src/ipad/study/PenFrame.tsx`
- Modify: `app/src/lib/types.ts` (`BoardItem.kind` adds `"question" | "frame" | "visual"`; `GraphSpec`; `PenState`;
  `PenResult`; `SyncEvent` adds `{ type: "pen"; state: PenState | null }`), `app/src/lib/sync.ts`,
  `app/src/lib/boardBus.ts` (`usePen()`), `app/src/lib/api.ts`, `app/src/study3/board/BoardCanvas.tsx` (render the three
  kinds), `app/src/ipad/study/BoardFull.tsx` (pen mode)

**Interfaces:**
- Produces:
  - `graph.ts` (pure): `fit(spec: GraphSpec, w: number, h: number): { px(x: number): number; py(y: number): number }`;
    `trackAt(spec: GraphSpec, phase: number): { x: number; y: number }` (phase 0..1 along the tracked series by its
    x range, linear between samples); `jpegBox(frame: BoardItem, maxSide = 1600): { w: number; h: number; scale: number }`.
  - `Graph({ spec, size: "big" | "card" })`: SVG axes with labels, series, dashed zero line (answer and v–t specs),
    marks with labels in green (stops) or red (his wrong values), the number line with the moving dot (`track`, 6 s
    loop, `board.html .nl`); `card` adds the green frame and the item's title.
  - `PenFrame({ state, items })`: the working frame on the board with **"Done, mark it"** (disabled while a request is
    in flight); renders the frame's strokes (`lib/ink.ts` geometry) to a white canvas at `jpegBox` size and posts
    `studyPenAnswer`.
  - iPad pen mode (`p2-a-ipad`): a `pen` state (or an `open` with `pen`) opens `BoardFull` on `state.board`, scrolled to
    the frame; the question card shows the tag `"Cyph sent this from your PC"`; the status
    `"PC connected, {latencyLabel(eventsRtt())}"` when the PC's presence is `pen:{zid}`; the voice bar shows
    `ipad_say` and `ipad_replies`. A pending confirm shows plan 2's line-confirm buttons, which call `studyPenConfirm`.
- [ ] **Step 1: Write the failing tests** in `graph.test.ts`: `fit` maps `x.min → 0` and `x.max → w`, `y.max → 0`;
  `trackAt(spec, 0)` is the first sample and `trackAt(spec, 1)` the last; `jpegBox({w: 900, h: 700})` is
  `{w: 1600, h: 1244, scale: 1600 / 900}` rounded down; a frame of 4000×100 gives `w === 1600`.
- [ ] **Step 2: Run** `npx vitest run src/study3/graph.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS. Compare with `p2-a-ipad.png`, `p2-b-ipad.png`,
  `p2-c-ipad.png` in `?ipad&mock` (only if the browser preview is free).
- [ ] **Step 5: Commit** `ipad: Pen to PC on the board, with graphs drawn from code`.

### Task 7: The PC Pen to PC layout (`p2-*-pc`)

**Files:**
- Create: `app/src/pages/study/PenPC.tsx`, `app/src/pages/study/penPc.test.ts`
- Modify: `app/src/pages/study/Questions.tsx` (use `PenPC` while the iPad is present), `app/src/pages/study/StudyPC.tsx`
  (Cyph column during Pen: line, replies, `CyphLog` headed `What Cyph did` for the Pen board; rail foot "iPad Pencil live" / "Board synced")

**Interfaces:**
- Produces:
  - `ipadHere(devices: PresenceDevice[], now: number): PresenceDevice | null` (pure): an `ipad` entry seen within 30 s.
  - `inFrame(item: BoardItem | LiveStroke, frame: BoardItem): boolean` (pure): a stroke whose bbox centre lies in the frame.
  - `pcVisual(state: PenState, last: PenResult | null): { title: string; spec: GraphSpec | null }` (pure):
    before marking → `"Cyph's visual: the particle, moving"` with the motion spec (plot: `"Cyph's visual: the graph"`);
    `last.pc_visual === "answer"` → `"Cyph's visual: your answer, checked on a graph"` with the frame's current visual
    spec; `"reveal"` (full marks, or after "Show me the working") → `"Cyph's visual: where it stops"` with
    `reveal_spec` (sent in the result as `reveal`); no spec → `{title: "Cyph's visual", spec: null}`.
  - `PenPC({ zid, step })`: when `ipadHere` and the step is a question, calls `studyPenSend` once per question; layout
    from `p2-a-pc`: eyebrow `QUESTION {n} OF {of} · {SUBJECT}, {TOPIC}, {marks} MARKS`, pill `"iPad board connected"`,
    the question in the large serif, panel `pcVisual(...).title` (`Graph size="big"`, the tag `"drawn live"`, the spec's
    caption) or `No graph for this one.`, panel **"Your working, live from iPad"** (the frame's saved strokes plus live
    `ink` frames that are `inFrame`, on ruled paper using `lib/ink.ts` `ruled`). The Cyph column shows `say` and
    `replies` from `send`/`answer`. "Hint" → existing session hint; "Skip this one" / "Next question" → `studyPenNext`;
    "Make it a card" / "Turn this into a card" → `studyPenCard`; "Show me the working" → switches the panel to the reveal
    and sends the text to the session's existing explain; anything else → the existing Cyph chat.
  - Without the iPad (or when it goes stale for 30 s) the existing Questions runner shows unchanged, with the question
    still on the board.
- [ ] **Step 1: Write the failing tests** in `penPc.test.ts` for `ipadHere` (31 s old → `null`, a phone → `null`),
  `inFrame` (centre inside → true, straddling with centre outside → false) and `pcVisual` (the three titles above).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** against `p2-a-pc.png`, `p2-b-pc.png`, `p2-c-pc.png`.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `pc: Pen to PC, the question large with Cyph's graph and the live working`.

### Task 8: Today path step 3 and the questions step device

**Files:**
- Modify: `app/src/lib/study3.ts` (+ its test file), the iPad and PC Today paths

**Interfaces:**
- Produces: `penLabel(step: MissionStep, ipadSeen: boolean): MissionStep` (pure) — a `questions` step becomes
  `{ ...step, sub: "Pen to PC, or on the page", device: "both" }` when the iPad was seen in the last 7 days
  (`devicesRes()` `last_seen`), else unchanged (`d-ipad-today` step 3).
- [ ] **Step 1: Write the failing test** for both branches.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** and use it on both Today paths.
- [ ] **Step 4: Run** the three front-end checks. Expected: PASS.
- [ ] **Step 5: Commit** `study: the questions step says Pen to PC when the iPad is around`.

## Closing checks

- [ ] Full Python command (KNOWN-K environment failures excluded) and the three front-end checks: green.
- [ ] `git grep -n "eval(" cyph/core/graphs.py cyph/core/pen.py` prints nothing.
- [ ] `git grep -n "0\.6" cyph/core/pen.py` prints nothing (the threshold is `UNSURE`, imported).
- [ ] Every new route is in a 401 test.
- [ ] Deploying and rebuilding the apps are separate requests; this plan ends at a green branch.
