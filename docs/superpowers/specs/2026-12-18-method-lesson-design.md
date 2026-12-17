# "Show me the method" for any question: design

Approved look: `docs/mockups/study3/method-lesson-ipad.html` (amplitude of y = 3 sin 2x + 1).

## What he asked (18 Dec 2026)
- The same kind of lesson for **any** daily question: A-Math, E-Math, Physics, Chemistry, English, Geography, Social Studies. Not just graphs.
- It must be short and built on what he already knows. It works on **his actual question** and gives the answer.
- The panel covers the **whole work area**, with his question pinned at the top.
- **Teacher's pen**: write, circle, underline, link with an arrow, grey out.
- **Read out loud**, with subtitles, mute, and steps he can tap.
- **Cyph decides** when showing beats words, including on follow-ups.
- Diagrams: **ready-made kinds built by code**, and **Ember's own drawing**, checked by code, for anything else.
- **Daily questions only** for now. The other places keep the current lessons until he has tried it.
- **Ember must do this reliably**, proven on a test bank of his own questions plus typical ones, before he tests it.

## The lesson format (what Ember writes)
```
{ "say": short reply,
  "lesson": null | {
     "steps": [ 2–5 × { "name": "Match the form", "say": "one or two spoken sentences",
                         "pen": [ actions on the board, in order ] } ],
     "figure": null | { one figure, below },
     "answer": { "label": "Answer", "text": "amplitude = 3" } | null },
  "chips": [up to 3 follow-ups] }
```
Pen actions (one vocabulary for every subject):
- `write {id, text, math, tag}`: a line on the board. `math` lines are LaTeX, and Chemistry uses `\ce{}`. Text lines are plain words, for English, Geography and Social Studies.
- `mark {on, part, style: circle|underline|box, colour: 1-3, note}`: `part` must be an exact piece of that line. Code finds it; if it isn't there, the mark is dropped.
- `link {from:{on,part}, to:{on,part}, colour}`: an arrow from one part to another.
- `dim {on, part, note}`: greys out a part, e.g. "not needed here".
- `show {fig, part}`: reveals one part of the figure in this step.

Figures (the right-hand panel; with no figure the board takes the full width):
- `graph`: functions given as expressions, plus the domain, units (degrees, radians or none) and features: midline, points, brackets, asymptotes, tangent, shading. **Code** samples the curve and computes every point; points Ember gives are checked against the function.
- Ready-made diagrams: `forces`, `circuit`, `rays` (lens or mirror; code works out the image), `energy` (profile: Ea and ΔH), `particles`, `numberline`, `table`, `flow`, `timeline`. Each part has an id so steps can reveal it.
- `drawing`: Ember's own picture as a small SVG. Code keeps only shapes and text (no scripts, links or styles), fixes the size to the panel, and reveals parts by id.

## Making Ember do it every time
1. **Grounding.** The prompt gets:
   - the question;
   - its **model answer and mark scheme** (so the lesson matches the right answer);
   - the start of **Cyph's note for that chapter** (so the method is the one from his notes);
   - the subject's rules (SEAB conventions already in `subject_rules`).
2. **Tight instructions.** "He is Sec 3 and knows the basics; teach only the step he is stuck on; 2–5 steps; no mnemonics, cartoons or quizzes."
3. **Worked examples in the prompt.** Three short ones (maths, chemistry, English), so the format is shown, not just described.
4. **Code checks everything**: the format, marks that point at text that is really there, figure fields, the SVG allowlist, and graph points against the function. A failed check goes back to Ember **once** with the list of problems to fix. If it still fails, Cyph gives his short text answer, never a broken lesson.
5. **Test bank.** About 30 questions: his own daily questions plus typical O-Level ones, covering every subject and question type.
   - A script runs Ember on each one and scores it: valid on the first try, valid after the fix round, answer matches the model answer, every mark found, figure valid.
   - The results go into a page that plays each lesson with the real player, so we can both look.
   - Target: every lesson playable, and at least 9 in 10 right on the first try.
   - Cost: about S$0.07 for the whole bank; about S$0.002 per lesson in use.

## The app
- A new player in `app/src/ipad/study/Method*.tsx`, following the mockup: pinned question, board, figure, subtitles, play/pause/previous/next, mute, step bar, the panel growing out of the tab and shrinking back.
- Cyph's real voice via `say()`. The player waits for the speech or a reading time, whichever is longer.
- The old lesson player stays for the other places.
- Tests first for everything: the cleaner and checks in Python; the player with static and click-through tests.

## Scheduling
A daily question whose lesson showed the answer counts as **needed help**. He still answers it, but it comes back sooner, like a card he got wrong. (His choice, 18 Dec 2026.)

## Marks on maths
Math lines are LaTeX. A `mark` points at an exact piece of the LaTeX source. The app wraps that piece in `\htmlId{…}` before KaTeX draws it, so the pen can find it on screen. Code checks that the piece is a whole group (balanced braces) and drops the mark if not.

## Who makes what (his choices, 18 Dec 2026)
- **Ember decides what to teach**: the recipe, the steps, the pen actions and the figure's *facts*.
- **Code draws everything and computes every number**:
  - cross: Ember gives the factors; code expands them and checks they give the question's expression;
  - graph: from the expression;
  - forces: code sums the forces into the resultant;
  - mole route: code checks each hop's arithmetic.
- **The method and wording** come from his notes (chapter note, imports). **The answer** comes from the stored model answer and mark scheme.
- **Always redrawn**: his worksheet's own diagrams are never cropped in.
- **Ready-made figure kinds, all four groups**:
  - Maths: graph, cross method, number line, triangle/angle diagram, table of values, probability tree.
  - Physics: forces, circuit, rays, motion graph, wave.
  - Chemistry: mole route, energy profile, dot-and-cross, particles, electrolysis cell, test-result table.
  - English and humanities: passage highlights (on the board), source card, PEEL frame, timeline, cause-and-effect flow.
  - Anything else: Ember's own drawing (cleaned SVG).
- **Flag button**: "This didn't help" plus his reason. The question is saved into the test bank, and the next recipe tuning must pass it. Nothing changes by itself.
- **Recipes are hidden** in code; I tune them.

## Recipes (how Ember does it without help)
- **About 40 recipes**, each with: when it applies, step pattern, figure kind, what the mark scheme rewards, the common slip, and one worked example in the exact format.
- **Picking one**: the question's topic narrows the choice to a few recipes, Ember picks one and names it, and the prompt then carries only that recipe.
- **What each prompt gets**: question, model answer and mark scheme, chapter note excerpt, subject rules, his own attempt if any, the recipe, and the format rules.
- **Checks and repair**: code checks the lesson; one repair round with the exact problems; then text only.
- **Test bank**: about 40 questions, at least one per recipe, scored automatically into a gallery. The recipes are tuned until it passes.
- **Cost**: about S$0.002 per lesson, about S$0.10 per bank run.
