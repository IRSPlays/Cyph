# Cyph Study System v3: design

Date: 2026-12-12, updated 2026-12-13. Status: approved by Haziq (approach 1, three phases). The v3 mockups were approved
on 2026-12-13 (sections 3.16 to 3.19 and 6.2). The phase 1 plan comes next.

This file is the single source of truth for the new study system. It records what Haziq asked for (in his words where it
matters), what exists today, what the reviewer found, every decision and why, and what is left to the builder. If a later
conversation forgets something, it is in here.

**How the 2026-12-13 update fits in:** it adds to everything below, it does not replace it. The engine (syllabus list,
FSRS, drafts, debrief receipts, dissection, mistake notebook, skill map, lessons, blurting, inbox, streaming voice, exam
mode) stays exactly as decided. What the update changes is **how it is presented**: a simpler UI with four places, Cyph
tutoring on every page, handwritten notes first, Freeform-style boards where Cyph draws with him, and a new Pen to PC
(iPad = board, PC = question + Cyph's visuals). Where the update and an older line disagree, the update wins, and the
older line says so.

---

## 1. Why this exists

Haziq is Sec 3 in Singapore and sits O-Levels in 2027. In 2027 school will take over practically all his time. He wants
Cyph ready for that: **"remember the facts without having to go through a lot of notes"**, and a system that **makes him
study**, not one that waits for him. His complaints about the current study mode:

- It is not proactive. It does not nudge him towards studying. Doing cards sometimes is not enough.
- Explanations are generic: "no flair, no understanding. How is it supposed to teach me?"
- The PC UI is "the same stupid UI again and again": templates, not design. Everything sits on the right side.
- The iPad notebook is not full screen.
- Voice saves the whole audio file and then plays it; every voice mode must stream.
- The inbox auto-files material to a subject; he wants to choose. It cannot take PPTX. Many files at once is confusing.
- The library has no lower/upper secondary split. Cards per topic feel capped at 8.
- He does not know where a debrief goes or what it changes.
- A UI bug (screenshot, 2026-12-12): in "Weakest right now" the subject is glued to the topic
  ("Binomial expansionAmath"), and those buttons render as unstyled white browser buttons.

He said: "Think big. Be ambitious. This is your project. Don't pick the simplest method." Then: "Think deeper" and
"it has to work across subjects."

**Success** = on a busy 2027 weekday he opens Cyph (phone or PC), is told exactly what to do tonight, does it in the time
he has, and his marks in real tests go up. **Anti-goals**: a pretty app he does not open; a system that buries him in
cards; Cyph grading him on what he *claims* to know; building features instead of him studying.

## 2. Devices and their jobs (approach 1: one brain, three apps each built for its job)

Chosen over: (2) one responsive app for all screens (rejected: "the same UI again"), (3) bolt features onto today's
screens (rejected: does not fix "not proactive").

- **The brain lives on the server** (`cyph/core/`, the 24/7 home box). It decides tonight's mission, schedules cards,
  keeps the mistake notebook and the skill map, and makes lessons. Every device shows the same data; a session started
  on one continues on another (already true today: `session.py` docstring).
- **PC and iPad are near-twins.** Each is designed for its input: PC is wide, keyboard and mouse; iPad is pen-first and
  full screen. Not one layout stretched.
  - Updated 2026-12-13: the six areas (Mission, Lessons, Practice, Library, Inbox, Mistakes) are now grouped into
    **four places: Today, My notes, Questions, Weak spots**, plus **Boards** on the iPad (and PC). The phone has the
    same four as a pill strip. Where each old area went is in 6.2.
- **The iPad keeps its own job: Haziq's handwritten notebook** (he used to use the Flow app on iPad, exports PDF).
  Full-screen ink, Flow PDF import, blurting, circle-to-card. He uses the iPad in school.
- **Phone**: quick hits. Due cards, the nudge (from the Cyph Android app; **Telegram is no longer used**), voice debrief,
  streamed audio run-throughs. Studying happens on phone and PC; iPad for notes in school.
- **iPad + PC together: "Pen to PC"** (Haziq confirmed; redefined 2026-12-13, see 3.19). The iPad shows the **full
  Freeform-style board** and all writing happens there. The PC is the big screen beside it: it shows the question, and
  Cyph uses it to draw graphs and diagrams that explain the question; he also drops a smaller copy of each visual onto
  the iPad board. His handwriting appears live on the PC so Cyph can catch a slip on the line where it happens. The
  board is saved to his notebook. (The reviewer said cut it; kept because Haziq asked for it; phase 3.)
  - Superseded: the older idea of the iPad as a blank page that acts like a drawing tablet for the PC.
- **Cyph is on every study page, on every device** (Haziq, 2026-12-12: "WHERE IS CYPH, he shld be at all pages"). See 3.17.

## 3. The core ideas

### 3.1 One fixed syllabus list (taxonomy), with levels
- Topics and sub-skills come from the official SEAB O-Level syllabus documents for his subjects (Math/E-Math, A-Math,
  Physics, Chemistry, English, SS, Geog; pure vs combined science is a setting). Each topic has an ID, a subject and a
  **level: lower secondary (Sec 1-2) or upper secondary (Sec 3-4)**. Haziq can re-classify any topic himself.
- **The AI may only pick from this list. It never invents topics.** Today `StudyStore.topic()` (`study.py:332`)
  fuzzy-matches and creates topics from free text the model writes, and debrief creates topics through
  `add_attempt` (`session.py:1081`). That rots any skill map. New rule: unknown topic name -> "unfiled" bucket he sorts.
- Existing topics are mapped onto the list once (migration screen: suggested match, he confirms).
- **Priority**: upper secondary first in every plan. Lower secondary gets a lighter budget (fewer new cards, longer
  intervals allowed) but is never dropped, because upper sec builds on it.

### 3.2 One memory and mastery model (replaces three)
Today there are three "how weak am I" formulas that disagree: `weak_topics()` (`study.py:376`, 0.6/0.3/0.1),
`strength()` (`session.py:171`, 0.65/0.35 with half-life and kind weights), and the SM-2-like `schedule()`
(`study.py:64`). Replace with:
- **Cards: FSRS** (as used by modern Anki). Every card has a recall probability right now. Grades become 4
  (Again/Hard/Good/Easy; today 0/1/2 map to Again/Hard/Good, Easy is new). Replay the existing `reviews` table to seed
  FSRS state. Default FSRS parameters until ~1000 reviews, then fit to his history.
- **Skill/topic mastery** = computed from (a) recall of that topic's cards and (b) **marked** work only (practice,
  papers, dissections, teacher marks). Self-report never moves mastery (see debrief).
- `review()` currently squashes due dates before a test (`study.py:513-517`) and `_spread_backlog()` rewrites due dates
  (`session.py:631`). Both break FSRS. Move that logic into the **planner** (which picks what to show) and never edit
  `due` behind FSRS's back.

### 3.3 Cards: no cap, but no hidden debt
- No cap per topic (today "make cards" drafts 8: `draft_cards(n=8)` `study.py:1199`; import makes up to 12).
  A topic can have as many cards as it needs.
- **New cards arrive as drafts** that he triages with one swipe each (keep / edit / bin), on any device.
  Today import and debrief auto-approve (`study.py:1135` "nothing waits for a yes", `session.py:1085`).
- **Daily budget, visible**: "new cards today: 15 / reviews ~12 min". Backlog number is always shown, never hidden
  (today `_spread_backlog` hides it on purpose: "He never sees a backlog").
- Circle-to-card: on the iPad, lasso a line of his handwriting -> Cyph proposes a card from it.

### 3.4 Dissection: Cyph takes his working apart (phase 2)
- He answers on paper-like canvas (the iPad board, Pen to PC (3.19), or a photo). **Final answer is checked first** in
  code (exists: `answers.py`). Only if it is wrong does Cyph dissect, to keep taps low.
- Cyph reads the working line by line (Gemini vision) and shows **its reading of the flagged line only** for him to
  confirm or fix, so OCR mistakes on signs, powers, subscripts and state symbols do not cause false blame.
- Each step is checked: algebra and numbers in code where possible (sympy for rearranging/expanding/solving;
  `answers.py` today has a home-made parser at `answers.py:62-166`); units and sig figs by rules; chemistry equations
  by atom balance; words by the model against the mark scheme.
- Output: **the first wrong step**, and the error type: concept, wrong method, careless sign, arithmetic, units,
  sig figs, misread question, command word ("describe" answered as "explain"). Plus the skill it belongs to.
- Chem: equations, state symbols, mole working. Physics: formula choice, units, sig figs. Humanities and English:
  answer structure (point, evidence, explanation, link) instead of steps.
- Cross-subject root cause: if the wrong step belongs to a skill in another subject (Physics question failed on Math
  rearranging), the error is filed against that skill, and Cyph checks the guess with **one quick question** on the
  earlier skill before blaming it.

### 3.5 Mistake notebook and fix-it drills (phase 2)
- Every dissected error is saved: question, his step, the right step, error type, skill, subject, date.
- Pattern finder across subjects: "you drop the negative when expanding brackets: 4 times this month in Amath and
  Physics". A pattern becomes a **fix-it drill**: 3 tiny questions on just that step, plus cards.
- Mistakes view on PC/iPad: grouped by pattern, not by date; each pattern shows trend (fading or still happening).

### 3.6 Cross-subject skill map (phase 2 start, grows later)
- Prerequisite links between skills, across subjects. Start hand-curated and small: Math/A-Math -> Physics and Chem
  (kinematics <- differentiation; moles <- ratio; graphs <- gradient; rearranging formulae everywhere).
- Used by: dissection root cause, the planner (fix the root first), lessons ("you need X first, 2 minutes").

### 3.7 Lessons that teach (phase 2)
- Today `lesson()` (`session.py:548`) makes one worked example, 3-5 steps and one MCQ from his notes only, cached per
  topic: that is why it is generic.
- New: a lesson starts from **his actual mistake** (cache key = topic + error type, not topic). Structure: what you did ->
  why it is wrong -> the idea in Cyph's own voice -> a picture/diagram or a memory hook -> worked example -> his turn
  -> check. Analogies from his world (Minecraft, robotics, Project-Cortex) **only when the mapping is exact**, max one
  per lesson, always followed by a check question (bad analogies plant misconceptions).
- Cyph may use knowledge beyond his notes for explanation, but facts that are examined must match the syllabus; the
  lesson cites which note/worksheet it ties to.

### 3.8 Blurting (phase 2, top priority of phase 2)
- On the iPad (or PC): pick a topic, blank page, write everything you remember, timer optional. Cyph compares against
  his notes and the syllabus points and **circles what is missing or wrong**. Gaps become draft cards and lesson
  targets. Pure retrieval practice: the reviewer called this the best idea in the list.

### 3.9 Tonight's mission and nudges (phase 1)
- The home screen on PC and phone is **one mission**, not a dashboard: "Tonight · 25 min: 12 cards (Chem bonding is
  slipping), 1 fix-it drill, Amath test in 9 days." One big START. Built from: test dates, FSRS recall, mistake
  patterns, upper sec first, his available time.
- Time: he can say "I have 40 min" / "only 10 min" and the mission resizes.
- Daily goal counts **work done** (cards reviewed, questions marked), not minutes. Streak with one freeze day a week.
- **Nudges from the Cyph Android app** (local scheduled notifications already work: `app/src/phone/Alerts.tsx`).
  Fire at his usual study time, and a late reminder if nothing done. Never during school/CCA/NCDCC blocks (use his plan).
  Notification text is fixed when scheduled, so keep it generic-but-specific ("Mission ready: 18 min") and refresh the
  schedule whenever the app syncs.

### 3.10 Debrief that says what it did (phase 1)
- Today (`session.py:1044-1088`): topics get solid/shaky/missed which **moves strength** (weight 0.4), and up to 6
  cards go **straight into the deck approved**. He is never told.
- New: debrief by voice (streamed) or text. At the end Cyph shows a receipt: "From today's debrief: 3 draft cards
  (review), 2 topics flagged 'test me' (Moles, Ionic bonding), 0 marks changed." Self-report never changes mastery;
  "test me" flags put a question on that topic into the next mission.

### 3.11 Inbox (phase 1)
- Accepts PDF, images, text, **PPTX** (text and speaker notes via python-pptx; slide images rendered where possible;
  diagrams that cannot be extracted are noted). `MIME_OK` today has no PPTX (`study.py:42`).
- **He picks the subject** (and optionally topic from the syllabus list) for each file before Cyph files it. A
  "WHICH SUBJECT" picker sits next to UNDO. No auto-file: today `study.py:1115-1120` guesses and falls back to the
  first subject.
- **Many files: one at a time.** Dropped files queue; the inbox shows one file card at a time: pick subject -> Cyph reads
  it -> shows what it made (summary, N draft cards, N questions) -> he triages -> next file.
- **Flow import** (phase 2): a Flow PDF can be added as notebook pages (handwriting kept as the page background) and
  Cyph reads it to make notes/draft cards. One notebook system, not a second one.

### 3.12 Voice: everything streams (phase 1)
- Today `speech.speak()` (`speech.py:80-113`) collects all PCM and returns one WAV; `/voice/tts` returns base64.
- New: stream audio chunks as Cartesia produces them (websocket or chunked HTTP) and play as they arrive, on PC,
  iPad and phone. Also stream the text reply, and start speaking at the first sentence. Cloud TTS (Cartesia) for now;
  local TTS later. Applies to every voice mode in the app: chat, debrief, lessons, run-throughs.

### 3.13 Audio run-throughs (phase 3)
- A spoken run-through of a topic, under 5 minutes, ending with a spoken recall question he answers by voice. For the
  bus. Passive listening alone is rereading for the ears, so it always ends with recall.

### 3.14 Exam mode (phase 3)
- Past-paper bank (TYS, school prelims) with mark schemes; timed full papers under exam conditions; marked per
  question with dissection on wrong answers.
- Syllabus coverage map: every topic in the list, coloured by mastery, with "never touched" clearly visible.
- Data booklet / formula sheet awareness per subject.
- Proof it works: teacher and test marks over time (`teacher_mark` exists, becomes central).

### 3.15 Reliability (phase 3, small)
- Nightly backup of the study SQLite file off the box.
- Phone keeps a cache of due cards so reviews work when the home server is down; syncs grades later.

### 3.16 My notes: handwritten notes first, checked by Cyph (phase 2, first item)
Haziq, 2026-12-12: handwritten notes are "the most important part". He writes on the iPad in school and at home; writing
by hand is how he remembers, so it is never dropped or replaced by typing.
- After school, Cyph reads each new notebook page (Gemini vision) and compares it with the **syllabus points** (3.1) and
  **his teacher's slides** (added through the inbox, 3.11).
- Marks go on his own page, in Cyph's colours, beside the ink, never on top of it:
  - a green tick for each covered point;
  - an amber "?" where he could not read a word, with "did you mean *lattice*?" (the Goodnotes pattern: show the
    reading before marking, so a misread never becomes a wrong mark; same rule as 3.4);
  - a red dashed box for each missing point, with the slide number, asking him to **write it in himself**.
- A coverage line per page: "Covered 6 of 8 syllabus points".
- Gaps feed the rest of the engine: they become draft cards (3.3), the first questions in tonight's set, and the
  "Missing from your notes" stickies when Cyph builds a board (3.18).
- **Quiet in class**: during school hours (from his plan) Cyph only shows a one-line chip, "Quiet in class. I'll check
  after school." Checking runs after the school block ends.
- Why: research shows handwriting alone doesn't beat typing; what helps is testing yourself on the notes afterwards
  (APS replication, cited in `pc.html`). So the notes stay handwritten and Cyph turns them into checks and questions.
- Relation to blurting (3.8): blurting is notes from memory, this is checking the notes he took. Same marking UI.

### 3.17 Cyph tutors on every page (all phases)
- Every study page on every device has Cyph visible and speaking first, not waiting to be asked. Khanmigo found that
  students mostly didn't open a tutor they had to ask, so Khan moved it into the practice itself (Chalkbeat, EdSurge).
- His face reacts to what Haziq does (happy, curious, think, proud, excited), like Duo (Apple, Behind the Design).
  Faces come from the existing `app/src/face/frames.json`.
- Each Cyph message ends with 2 or 3 reply buttons, so the common next move is one tap ("Start", "Only 10 min",
  "Explain the gaps", "Hint", "Why +2?"). Typing and holding Space / the orb to talk always work too.
- Where he sits: PC = a right-hand column on every Study screen; iPad = the production Cyph panel (`Over`), pinned
  beside the page or floating over the notebook; phone = a speech line under the header, plus the existing orb in the
  tab bar (tap = chat, hold = call).
- Old features map onto his replies instead of separate screens: the debrief is "Tell you about school" on Today,
  lessons are "Explain it", the tutor hint ladder is "Hint" (same 4 steps).

### 3.18 Boards: Freeform-style, with Cyph as a second person on the board (phase 3)
Haziq, 2026-12-13: boards should look like Apple Freeform on iPad, and "Cyph will use the pc and ipad to collaborate
with me". Mockup: `docs/mockups/study3/board.html` scenes 1, 2 and 4.
- **Look:** light dotted canvas, top bar with "‹ Study", board name, centred tools (pens, sticky, shapes, text, media),
  avatars (H and Cyph with a green ring), share and new board; a floating white pen palette on the right (horizontal at
  the bottom on PC); zoom % in the corner. The rest of the Cyph app stays dark; the board is light paper.
- **Builds on what exists:** board item kinds in `lib/types.ts` (stroke, text, sticky, shape, connector, image,
  pdf_page, link) and `Board` in `app/src/ipad/study/Ink.tsx`. New: Cyph as a second author, the Freeform look, and the
  live link to the PC.
- **Make a board from today's notes:** one tap. Cyph lays out his own notes on the left (navy ink), the missing points as
  green stickies tagged with Cyph's face and slide number, a diagram, and questions as yellow stickies. A bar says
  "made this from your 3 Chem pages: 11 things" with Undo and Keep.
- **Drawing it out together:** he asks a question ("why is it brittle?") and Cyph talks and draws at once: his own
  cursor labelled "Cyph is drawing", green ink, red marks to show a point. A dark "Cyph, live voice" bar at the bottom
  shows what he is saying, the only dark thing on the board, so Haziq always knows where Cyph is.
- **Same board live on iPad and PC:** draw on iPad, type stickies on PC, both update. The PC column lists "What Cyph did
  on this board", each line with its own Undo.
- **Cyph's board manners (rules for the builder):**
  - Green is his only. His ink, stickies and arrows are green and tagged with his face; Haziq's work is never recoloured.
  - Never over Haziq's ink: he writes beside it. Red check marks only when Haziq asks him to check.
  - Undo everything: each action is one line with its own Undo; a board he built undoes in one tap.
  - "Hands off": said aloud or by tapping his face, he stops touching the board and only talks.
  - Quiet in class (3.16).
- **How Cyph draws:** as real board items (typed actions: add sticky, add stroke, add connector, move), not as a picture,
  so Haziq can move or delete them, and the board state is sent back to Cyph so he sees what changed. Sources: tldraw
  agent kit; Liveblocks registers AI agents as presence users with cursors; Google Labs product canvas (Live API voice
  agent drawing on a canvas); Miro and FigJam agents on the board. Links in `board.html`.

### 3.19 Pen to PC: iPad board + PC question and visuals (phase 3)
Haziq, 2026-12-13: "I use the ipad with the full freeform board, then on the pc it tells me what question, make visuals
on my pc and on my ipad." Approved the mockup ("YESS"). Mockup: `board.html` scene 3, steps a, b, c.
- **iPad = the full board.** All working is handwritten there. The question arrives as a card at the top, tagged
  "Cyph sent this from your PC". Status: "PC connected, 14 ms".
- **PC = the question and Cyph's visuals.** Haziq does not write on the PC. Layout inside the Study shell: the question
  in large serif text, then two panels: **Cyph's visual** (a graph or moving diagram, drawn live) and **Your working,
  live from iPad** (his strokes mirrored as he writes). Cyph's column on the right as on every page.
- **Every visual goes on both screens:** big on the PC, a smaller copy as a green-framed card on the iPad board, so the
  board keeps it for revision.
- The flow, as mocked:
  1. *The question lands.* PC shows the question and a visual that makes him think (a particle's position graph and a
     dot moving on a number line: "twice it stops and turns back. When?"). The board gets the question card and a small
     copy of the graph.
  2. *He writes, Cyph checks live.* On a slip (−2 instead of +2), Cyph rings the line on the board with "+2" beside
     it, and on the PC plots Haziq's wrong answer on a graph to show why it can't be right ("at t = 3.56 it's still
     moving at 24 m/s"). He names the pattern ("third sign slip this week") and makes a card.
  3. *Cyph explains with visuals on both.* When it's right: ticks and "3/3" on the board; the PC graph marks the answer
     points; Cyph leaves a sketch and a "Remember" sticky on the board; the next question appears on the PC.
- Marking follows 3.4 (answer first, confirm only the flagged line, sympy for the algebra). Mistakes go to 3.5.
- **Visuals must be correct, so Cyph does not freehand them.** He calls a graphing tool (plot a function, mark points,
  plot the student's answer, animate a point along a line) that computes the shape in code. Maths and physics graphs
  are covered first; diagrams such as circuits or biology need their own templates later and are out of scope for v1.
- Without an iPad: "no iPad? press T to type" on the PC.

## 4. What the reviewer found (2026-12-12) and what we did with it
| Finding | Decision |
|---|---|
| Eight systems at once is a 6-month build; building becomes procrastination | Ship in 3 phases; each used daily before the next |
| Three weakness formulas disagree | One model: FSRS + mastery from marked work (3.2) |
| No cap + auto-approve = invisible backlog | Drafts + visible daily budget (3.3) |
| "No auto-file" contradicts code; LLM invents topics | Fixed syllabus list; AI picks only (3.1, 3.11) |
| Debrief counts self-report as evidence | Debrief makes drafts and "test me" flags only (3.10) |
| Lessons cached per topic, notes-only -> generic | Mistake-led lessons, cache by topic+error (3.7) |
| OCR of maths/chem misreads; confirming every line is friction | Answer-first; confirm only the flagged line (3.4) |
| Live pen needs a new relay channel | Kept (Haziq asked); phase 3; reuse the server's live websocket pattern (arm relay) |
| FSRS migration vs test-squash and backlog spreading | Move both into the planner (3.2) |
| PPTX not supported; LibreOffice heavy | python-pptx text + notes first (3.11) |
| Android alarms: Doze, battery killers, stale text | Generic-but-specific text, resync schedule (3.9) |
| Audio overviews are passive | End every run-through with recall (3.13) |
| Streaks reward showing up | Goal counts work done; one freeze day (3.9) |
| Blurting is the best idea | Top of phase 2 (3.8) |
| Missing: past papers, coverage map, booklets, backups, offline | Phase 3 (3.14, 3.15) |

Decisions added 2026-12-13 (from Haziq's feedback on the mockups, not a reviewer):
| Feedback | Decision |
|---|---|
| v2 PC mockup "too complicated"; wants Duolingo-simple, research-backed | Four places, one big next step, path of 3 (6.2) |
| "Where is Cyph?" | Cyph on every page and device, speaks first, reply buttons (3.17) |
| Handwritten notes are the most important part | My notes check against syllabus + slides (3.16), top of phase 2 |
| "PC ain't mobile" | PC keeps a desktop layout in the phone/iPad visual style (6.2) |
| Phone and iPad must fit the app in production | Built inside the real tab bar, sidebar and Cyph panel (6.2) |
| Boards like Freeform; Cyph collaborates on PC and iPad | Cyph as second author with board manners (3.18) |
| Pen to PC = iPad full board, PC shows question + visuals | Redefined (3.19); graphs drawn by a tool, not freehand |

## 5. Phases
**Phase 1: Foundations** (what bugs him now + the base everything else needs)
1. UI bug fix (glued subject, unstyled buttons) and the v3 study UI (6.2): the four places on PC, phone and iPad inside
   the production shells, with Cyph on every page (3.17).
2. Inbox: PPTX; he picks subject per file; one file at a time; receipt per file.
3. Syllabus list with lower/upper levels; migrate existing topics; AI picks only; library split by level.
4. FSRS (4 grades, replay history); one mastery model; remove the two old formulas and due-date rewriting.
5. Draft cards + swipe triage + visible daily budget; no card cap.
6. Debrief with receipt; drafts and "test me" flags only.
7. Streaming voice everywhere (TTS chunks + streamed text).
8. Tonight's mission home (PC and phone); time-resizable; goal + streak; phone nudges.

**Phase 2: Tutor**
1. My notes check (3.16) together with the full-screen iPad notebook in the light paper style, since the check marks
   live on those pages. 2. Blurting (same marking UI). 3. Answer-first dissection with flagged-line confirm.
4. Mistake notebook + patterns + fix-it drills. 5. Mistake-led lessons. 6. Circle-to-card + Flow PDF import into the
same notebook. 7. Skill map: Math/A-Math -> Physics/Chem links, root cause checked with one question.

**Phase 3: Together and exam mode**
1. Freeform-style boards with Cyph as second author (3.18). 2. Pen to PC: iPad board + PC question and visuals, with
the graphing tool (3.19). 3. Past-paper bank + timed papers. 4. Coverage map. 5. Audio run-throughs with recall.
6. Backups + offline phone cards.

## 6. UI direction (first sketch 2026-12-12; the current, approved UI is 6.2)
- Keep the Cyph identity (olive/khaki rig, neon green `--ne #5dff7a`, amber `--am`, cream `--cr`, DM Mono, Pixelify
  Sans; phone uses Instrument Serif accents) but design each device for its job instead of reusing one template.
- **PC Mission**: the mission is the centre of the screen, not a side card. Left: tonight's run as a vertical track
  (steps with time); centre: START and the "why tonight" line; right: upcoming tests with readiness %, the review budget,
  and the streak. Nothing important pushed to the right edge alone.
- **Phone**: mission card with one thumb-sized START; swipe cards; voice debrief button; nudges.
- **iPad**: notebook edge-to-edge, tools in a floating pill, page strip hidden until swiped; blurt mode is a timer and a
  blank page; dissection overlays circles on his own handwriting.
- Mockups live in `docs/mockups/study3/`.

### 6.1 What the first mockups settled (v2, 2026-12-12; partly superseded by 6.2)

Haziq rejected this layout as too complicated. Still valid: the type rule, the Inbox card details, the dissection
verdict parts, the mistake pattern cards and the blurt markings. Superseded: the Tonight dashboard (run strip, right
column of tests/budget/week), and the phone screens. The engine features they show still exist; 6.2 says where.

One self-contained HTML file with the app's fonts embedded, so it opens offline. It has six screens, switched by the top bar.

- **Type rule:** Pixelify Sans only for the logo, nav tabs, buttons and small panel titles. Pixelify's digits are hard to read at large sizes: "25" read as "88" and "15" as "18". So every big number or headline uses Instrument Serif on all devices, not just the phone. DM Mono stays the body face. Handwriting in mockups uses a script face; in the real app it is real ink.
- **PC Tonight:** the serif headline "Tonight, N minutes." and a "why tonight" sentence naming the real reasons (a slipping topic with its forgetting count, a repeated mistake, the nearest test). Below them is the run strip: horizontal blocks whose widths are their minutes (cards green, fix-it amber, blurt cream), with a minute ruler. Then a big START key and time chips (10 / 25 / 45 / 1 hr+) that resize the strip. Underneath are "Coming up after" (lesson from a mistake, a skill-map prerequisite check, drafts to swipe) and "Today's debrief" (status, plus the last receipt). The right column holds Tests (days left, readiness % bar, weakest topics), Review budget (new cards today, minutes due, backlog count, and the rule "new cards wait, reviews never do"), and a week strip with the freeze day shown hatched.
  - Change from the section 6 sketch: the run track is a horizontal strip, not a vertical track, because widths as minutes read faster.
- **PC Inbox:** a queue on the left with the current file highlighted. The file card shows the file type and page/slide count, subject chips coloured per subject, a Lower/Upper sec toggle, and a syllabus topic dropdown that includes "Let Cyph suggest one". Then "Read it" or "Skip this file". Below that, the last file's drafts are shown as Keep/Edit/Bin cards, with counts and a note that Undo removes everything that file made.
- **Dissect (PC + iPad pen):** the question with its source and marks on the left, with live handwriting on a paper panel showing a "writing on iPad" badge and the first wrong line circled. The verdict is on the right: answer wrong, the first slip's line, steps ticked or crossed, an "I read this line as… Yes / No, fix it" check, a mistake-type tag with its count, and a cross-subject root-cause box. Buttons: Try line N again, Show me why, Next question.
- **Mistakes:** pattern cards, not a log. Each has a plain-language name, subject tags, an 8-week bar spark (coral still happening, green fading), a count and the last time it happened, a wrong→right example, and a 3-question fix-it drill button.
- **iPad blurt:** an edge-to-edge lined page, a floating tool pill (colours, Pen, Highlight, Lasso → card, Eraser, Pages, Done) and a timer. Cyph's markings appear in red on the handwriting itself (a ring round the wrong part, the correction beside it, a gap note). A side sheet "What you left out" lists Wrong / Missing / Solid, with "3 draft cards from gaps" and "Lesson on …".
- **Phone:** (1) a Cyph notification, then the serif "Tonight, N minutes.", a context line ("on the bus, so cards and a drill, blurt waits for iPad"), a mini strip, and a thumb START. (2) A cream card with subject, topic and level, the answer, four grades, and "Next on Good: N days". (3) Debrief: the streamed voice line with a level meter, a receipt (draft cards, topics to test, "Marks changed: none (talking isn't proof)"), and a HOLD mic.
- **Not mocked yet** (build from the spec text): Library with the lower/upper split, the lesson view, the skill map, the Flow import flow, exam mode.

### 6.2 The v3 UI (approved 2026-12-13)
Mockups: `docs/mockups/study3/pc.html` (PC), `devices.html` (phone and iPad), `board.html` (boards and Pen to PC).
Screenshots in `docs/mockups/study3/shots/` (`v3-*`, `d-*`, `b-*`, `p2-*`). The older `devices-v1.html`, `index.html`
(v2) and `pc-rejected.html` are kept for history only.

**Principles (each from research cited in `pc.html` and `board.html`):**
- Cyph picks what's next; Haziq just presses START. Duolingo replaced its skill tree with one path because learners
  weren't sure they were using it the right way.
- One big next step, everything else small (Brilliant's home).
- Cyph sits beside him and speaks first (Khanmigo, 3.17). His face reacts (Duo).
- Handwriting stays and gets checked (3.16). Cyph shows how he read the writing before marking (Goodnotes).

**PC** (opens from the Study button in the existing PC app, with a short home → Study transition; desktop layout, not a
phone layout):
- Left rail: "← Home", CYPH study, Today, My notes (badge = pages with gaps), Questions, Weak spots; at the bottom the
  iPad and board connection status.
- **Today:** date label, serif headline "Three things, 35 minutes", a top strip with streak, next test and "iPad
  connected". A hero card with a thumbnail of his note page (red "!" on the gaps), "Next up", one sentence of why, and
  START with the minutes. Below, a path of 3 steps with minutes (e.g. check today's notes 5 min, 12 questions 20 min,
  15 review cards 10 min). "Short on time? Do 10 minutes instead" resizes the path (3.9).
- **My notes:** a list of pages (today from iPad, this week), "+ Add slides, PDF or a Flow export" (the inbox, 3.11, he
  picks the subject), and the selected page shown as his handwriting with Cyph's ticks, "?" and red gap boxes and the
  coverage bar (3.16).
- **Questions:** one question at a time with its source, marks and why it was picked ("mixed in because your Monday
  notes skipped it"); his working live from the iPad, or "press T to type". Dissection (3.4) shows here. With the iPad
  connected this becomes Pen to PC (3.19).
- **Weak spots:** per subject, the weakest topics with one clear weakness measure and "10 questions" each. Lower sec
  topics stay hidden unless a mistake traces back to one (3.1, 3.6).
- **Cyph column** on the right of every screen: big face with mood, a speech bubble, reply buttons, "Hold Space to talk".

**Phone** (inside the production phone app: `.ab` header, `.ptabs` bar with Today, Plan, the Cyph orb, Study, More):
- The Study tab badge counts what's due. Study shows the same four places as a pill strip (Today, Notes, Questions, Weak)
  and Cyph's speech line at the top.
- Today: one START for what fits on a phone now (e.g. "15 review cards, about 8 minutes"); "Then, tonight" lists the
  later steps with the device each needs (iPad, iPad + PC).
- Cards open as a pushed sub-screen with Back (the tab bar hides): progress, cream card, 4 grades with next intervals.
- Notes: the gaps for today's pages as a short list, "TEST ME", and "Open board on iPad".
- Handwriting and boards are not done on the phone.

**iPad** (inside the production iPad app: `.ip-side` sidebar with Home, Plan, Study, Memory, Arm, Settings, the status
lights and E-STOP; Cyph as the real `Over` panel):
- Study → Today: same content as the PC Today, with a pill strip Today / My notes / Questions / Weak spots / **Boards**,
  and Cyph pinned beside the page.
- The notebook opens full screen when the Pencil touches the screen (production already does this with
  `prefs.pencilStudy`), now in Freeform's light paper style: "‹ Study", subject and page, a Notebook / Boards toggle, a
  white ruled sheet, page thumbnails, the white pen palette, and a handle to pull Cyph in.
- In class: Cyph is only the "Quiet in class" chip. After school: his panel floats over the checked page.

**Where today's study mode goes** (nothing is thrown away):
| Today | v3 |
|---|---|
| Now + START engine | Today's path (same engine, no card cap) |
| Notebook (iPad ink) | My notes, checked against syllabus and slides |
| Inbox (PDF, images) | "Add slides, PDF or Flow" under My notes; he picks the subject |
| Practice + tutor hint ladder | Questions, with Cyph's "Hint" reply using the same 4 steps |
| Ask Cyph lessons | Cyph's "Explain it" reply, built from the mistake (3.7) |
| Debrief ("Okay, spill") | "Tell you about school" reply on Today, still ends with a receipt (3.10) |
| Cards + reviews | Step 3 of the path; all history kept |
| Library + weak list | Weak spots, one weakness number |
| Board | Boards, Freeform-style with Cyph (3.18) |

## 7. Left to the builder
- Exact FSRS library (port of FSRS-5/6 to Python; small, pure).
- Syllabus extraction: build the topic list from SEAB syllabus PDFs once, store as JSON in the repo, Haziq reviews.
- Streaming transport choice per client (websocket vs fetch stream) as long as audio starts on the first chunk.
- Live pen relay design (phase 3): streams strokes iPad -> server -> PC with low latency (mock shows ~14 ms on the LAN),
  and board changes both ways. Reuse the server's live websocket pattern (arm relay).
- Cyph's board actions (3.18): a small typed action set the model can call (add/move/delete sticky, stroke, shape,
  connector, text; place a visual card), every action logged for the Undo list, and the board state sent back to him.
- Graphing tool for visuals (3.19): plot functions, mark points, plot the student's answer, animate a point on a line;
  output as a board item and as the PC visual. Computed in code, never freehand by the model.
- Reading handwriting for My notes (3.16): page image -> Gemini vision -> list of lines with confidence; low confidence
  becomes the "?" check instead of a mark.
- Quiet in class: read school, CCA and NCDCC blocks from his plan (same source as nudges, 3.9).
- Keep secrets rules: no keys in logs or source; tests use fakes (`StudyService` already takes a fake `ai`).
