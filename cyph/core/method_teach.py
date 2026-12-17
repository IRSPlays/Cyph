"""Show me the method, for any question in any subject.

Who makes what (his choices, 18 Dec 2026): Ember decides what to teach and writes the pen lesson; code draws every figure and does
every sum (method_figs); his notes give the method; the stored model answer and mark scheme give the answer. The recipes
(method_recipes) are how Ember does it without help: the few that fit this question go into the prompt, each with a worked example.

One Ember call. If the checker finds problems, Ember sees them as sentences and gets one try to fix them. If both tries fail, the mark
scheme itself becomes a plain lesson, so he always gets something he can follow."""
from __future__ import annotations

import json
import logging
import re

from .method import MAX_PEN, MAX_STEPS, clean_method
from .method_figs import FIG_SHAPES
from .method_recipes import candidates, recipe_text

log = logging.getLogger("cyph.method")

RULES = """You are Cyph, a warm furry co-engineer and a sharp O-Level teacher. A Singapore Sec 3 student asked you to SHOW him the method for
one of his own questions. You teach it like a teacher at a whiteboard: you talk one step at a time while your pen writes, circles,
underlines, boxes, draws arrows and points at a figure. Each step teaches one idea he can reuse on the next question.

How to decide what to teach:
- Use the method in HIS NOTES when they cover it: his words, his formula, his layout. The examiner's mark scheme decides what earns marks.
- The model answer is the truth. Never contradict it; if his attempt went wrong, step 1 or 2 should land on exactly where it went wrong.
- Pick the recipe below that fits best and follow its steps and its worked example closely. If none fits, write your own in the same style.
- 2 to 5 steps. Each "say" is one or two short spoken sentences (it is read aloud), plain words, no LaTeX in say.

The pen (each step has "pen": a list of up to 8 actions, played in order):
- {"do":"write","id":"a","text":"...","math":true,"tag":"from your notes"} writes a new line. math true means text is LaTeX (no $ signs);
  math false means plain words. Every line needs its own id. tag is an optional short side note.
- {"do":"mark","on":"a","part":"...","style":"circle"|"underline"|"box","colour":1|2|3,"note":"..."} marks the FIRST place "part" appears in line
  "on". part must be copied exactly from that line's text, the line must already be written, and in LaTeX it must not cut a {...} group in half.
  If the same piece appears twice in a line, write the one you want to mark on its own line instead.
- {"do":"link","from":{"on":"a","part":"..."},"to":{"on":"b","part":"..."},"colour":1} draws an arrow between two marked pieces.
- {"do":"dim","on":"a","part":"...","note":"..."} greys out a piece (spectator ions, a wrong step, a cancelled term).
- {"do":"show","fig":"<part id>"} lights up one part of the figure.
Colours: 1 amber, 2 blue, 3 green.

The figure (optional, one per lesson): code draws it and does every calculation in it, and refuses one that does not add up, so give only
what the question gives you. Always redraw it from the question, never rely on a picture he has. The kinds:
{shapes}

Reply with JSON only:
{"recipe": the recipe id you followed or "own", "say": one line Cyph says before the steps start, "lesson": {"steps": [{"name": two or three
words, "say": ..., "pen": [...]}], "figure": a figure or null, "answer": {"text": the final answer, "math": true if it is LaTeX}},
"chips": up to 3 short follow-ups he might tap, like "Why that formula?"}"""


def _excerpt(text, n: int) -> str:
    t = str(text or "").strip()
    return t if len(t) <= n else t[:n].rsplit(" ", 1)[0] + " ..."


def _scheme_points(raw) -> list[str]:
    try:
        sch = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        return [p.strip() for p in str(raw or "").split(";") if p.strip()]
    if isinstance(sch, list):
        return [str(p.get("point") if isinstance(p, dict) else p).strip()[:300] for p in sch if str(p.get("point") if isinstance(p, dict) else p).strip()]
    return [p.strip() for p in str(sch or "").split(";") if p.strip()]


def _is_tex(s: str) -> bool:
    return bool(re.search(r"\\[a-zA-Z]|[\^_{}]", s or ""))


def from_scheme(points: list[str], answer: str) -> dict | None:
    """The net when Ember fails twice: each mark scheme point is a line on the board, grouped into at most five steps."""
    if len(points) < 1:
        return None
    n = min(MAX_STEPS, max(2, len(points))) if len(points) > 1 else 1
    if n < 2:
        return None
    groups = [points[i * len(points) // n:(i + 1) * len(points) // n] for i in range(n)]
    steps, k = [], 0
    for g in groups:
        pen = []
        for p in g[:MAX_PEN]:
            k += 1
            pen.append({"do": "write", "id": f"p{k}", "math": False, "text": p})
        steps.append({"name": f"Mark {k - len(pen) + 1}" + (f" to {k}" if len(pen) > 1 else ""), "say": _excerpt(" ".join(g), 300), "pen": pen})
    lesson, _ = clean_method({"steps": steps, "figure": None,
                              "answer": {"text": answer, "math": _is_tex(answer)} if answer else None})
    return lesson


def teach(svc, question_id=None, question="", subject_ref=None, topic="", attempt="", card_id=None) -> dict:
    from .study import StudyError, generate_fast, parse_json, sysfor
    st = svc.store
    if card_id:                                                     # a flashcard: its front is the question, its back the model answer
        c = st.card(card_id)
        q = {"text": c["front"], "subject_id": c["subject_id"], "topic_id": c["topic_id"], "scheme": "[]", "answer": c["back"]}
    else:
        q = st.one("SELECT * FROM questions WHERE id=?", (question_id,)) if question_id else None
    if question_id and not q:
        raise StudyError("no such question", 404)
    text = str(q["text"] if q else question or "").strip()[:4000]
    if not text:
        raise StudyError("which question?")
    subj = st.one("SELECT * FROM subjects WHERE id=?", (q["subject_id"],)) if q else st.subject(subject_ref)
    sname = subj["name"] if subj else ""
    trow = st.one("SELECT * FROM topics WHERE id=?", (q["topic_id"],)) if q and q["topic_id"] else None
    tname = trow["name"] if trow else str(topic or "").strip()[:80]
    points = _scheme_points(q["scheme"]) if q else []
    answer = str(q["answer"] or "").strip() if q else ""
    notes = st.q("SELECT title, body FROM notes WHERE topic_id=? ORDER BY updated DESC LIMIT 2", (trow["id"],)) if trow else []
    recipes = candidates(sname, tname, text)

    prompt = (f"Subject: {sname or 'unknown'}" + (f". Topic: {tname}" if tname else "") + f"\n\nHIS QUESTION:\n{text}\n"
              + (f"\nMODEL ANSWER: {answer}\n" if answer else "")
              + ("\nMARK SCHEME:\n" + "\n".join(f"- {p}" for p in points) + "\n" if points else "")
              + (f"\nWHAT HE WROTE:\n{_excerpt(attempt, 1500)}\n" if str(attempt or "").strip() else "\nHe has not written anything yet.\n")
              + ("\nHIS NOTES ON THIS TOPIC:\n" + "\n---\n".join(f"{n['title']}\n{_excerpt(n['body'], 1500)}" for n in notes) + "\n" if notes else "")
              + "\nRECIPES THAT MAY FIT:\n\n" + "\n\n".join(recipe_text(r) for r in recipes))
    system = RULES.replace("{shapes}", "\n".join(f"- {k}: {v}" for k, v in FIG_SHAPES.items())) + " " + sysfor(sname)

    def ask(p):
        try:
            got = parse_json(generate_fast(svc.ai, "medium", system, p))
        except Exception:                                            # noqa: BLE001 - the net below still answers
            log.exception("method lesson call failed")
            got = None
        if not isinstance(got, dict):
            return got, None, ["The reply was not the JSON asked for."]
        les, problems = clean_method(got.get("lesson"))
        return got, les, problems if les or problems else ["There was no lesson in the reply."]

    got, les, problems = ask(prompt)
    if problems:
        previous = json.dumps(got.get("lesson") if isinstance(got, dict) else None, ensure_ascii=False)[:6000]
        again = (prompt + "\n\nYOUR LAST LESSON:\n" + previous + "\n\nIT HAD THESE PROBLEMS:\n" + "\n".join(f"- {p}" for p in problems)
                 + "\n\nFix every one of them and reply with the whole JSON again.")
        got2, les2, problems2 = ask(again)
        if les2 and (not les or len(problems2) <= len(problems)):
            got, les, problems = got2, les2, problems2
        log.info("method lesson repaired: %d problems before, %d after", len(problems), len(problems2))

    if les:
        chips = [str(c).strip()[:40] for c in got.get("chips", [])[:3] if str(c).strip()] if isinstance(got.get("chips"), list) else []
        rid = str(got.get("recipe") or "own")[:40]
        return {"recipe": rid, "say": str(got.get("say") or "").strip()[:300] or "Watch the pen.", "lesson": les, "chips": chips,
                "subject": subj["id"] if subj else None}
    net = from_scheme(points, answer)
    if net:
        return {"recipe": "scheme", "say": "My pen slipped, so here is the method straight from the mark scheme.", "lesson": net,
                "chips": ["Explain step 1", "Why does it work?"], "subject": subj["id"] if subj else None}
    return {"recipe": "none", "lesson": None, "chips": [], "subject": subj["id"] if subj else None,
            "say": ("I couldn't build the steps for this one. The answer is " + answer + ". Ask me about it in chat?") if answer
            else "I couldn't build the steps for this one. Ask me about it in chat?"}
