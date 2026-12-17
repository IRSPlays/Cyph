"""Show me the method: the lesson Ember writes for the question in front of him, checked before the app sees it.

A lesson is 2 to 5 steps. Each step has a name, one or two spoken sentences, and pen actions on the board:
write a line, mark part of a line (circle, underline, box), link two parts with an arrow, dim a part, or show part of
the figure. Code draws everything; this file makes sure every action points at something that is really there, so a
lesson can come out plainer but never wrong on screen. What it had to drop is returned as plain sentences, which go back
to Ember once so it can fix them (spec: docs/superpowers/specs/2026-12-18-method-lesson-design.md).
"""
from __future__ import annotations

from cyph.core.method_figs import clean_figure

MIN_STEPS, MAX_STEPS = 2, 5
MAX_PEN = 8                         # actions in one step
ACTIONS = ("write", "mark", "link", "dim", "show")
STYLES = ("circle", "underline", "box")


def _s(v, n: int) -> str:
    return " ".join(str(v if v is not None else "").split())[:n]


def _colour(v) -> int:
    return v if isinstance(v, int) and 1 <= v <= 3 else 1


def _balanced(part: str) -> bool:
    depth = 0
    for ch in part:
        depth += ch == "{"
        depth -= ch == "}"
        if depth < 0:
            return False
    return depth == 0


class _Board:
    """The lines written so far, for checking the actions that point at them."""

    def __init__(self, parts: list[str] | None):
        self.lines: dict[str, dict] = {}
        self.parts = parts

    def where(self, on, part, n: int, what: str, problems: list[str]) -> bool:
        on, part = str(on or ""), str(part or "")
        line = self.lines.get(on)
        if line is None:
            problems.append(f'Step {n}: the {what} on line "{on}" comes before that line is written.')
            return False
        if not part or part not in line["text"]:
            problems.append(f'Step {n}: the {what} on line "{on}" points at "{part}", which is not on that line.')
            return False
        if line["math"] and not _balanced(part):
            problems.append(f'Step {n}: the {what} on line "{on}" points at "{part}", which cuts a {{…}} group in half.')
            return False
        return True


def _pen(p, n: int, board: _Board, problems: list[str]) -> dict | None:
    if not isinstance(p, dict):
        return None
    do = p.get("do")
    if do not in ACTIONS:
        problems.append(f'Step {n}: "{_s(do, 30)}" is not a pen action (use write, mark, link, dim or show).')
        return None
    if do == "write":
        lid, text = _s(p.get("id"), 20), str(p.get("text") or "").strip()[:400]
        if not lid or not text:
            problems.append(f"Step {n}: a written line needs an id and some text.")
            return None
        if lid in board.lines:
            problems.append(f'Step {n}: line id "{lid}" is used twice; give every written line its own id.')
            return None
        out = {"do": "write", "id": lid, "math": bool(p.get("math")), "text": text}
        if p.get("tag"):
            out["tag"] = _s(p["tag"], 40)
        board.lines[lid] = out
        return out
    if do in ("mark", "dim"):
        if not board.where(p.get("on"), p.get("part"), n, do, problems):
            return None
        out = {"do": do, "on": str(p["on"]), "part": str(p["part"])}
        if do == "mark":
            out["style"] = p.get("style") if p.get("style") in STYLES else "underline"
            out["colour"] = _colour(p.get("colour"))
        if p.get("note"):
            out["note"] = _s(p["note"], 40)
        return out
    if do == "link":
        a, b = p.get("from") if isinstance(p.get("from"), dict) else {}, p.get("to") if isinstance(p.get("to"), dict) else {}
        if not (board.where(a.get("on"), a.get("part"), n, "arrow", problems) and board.where(b.get("on"), b.get("part"), n, "arrow", problems)):
            return None
        return {"do": "link", "from": {"on": str(a["on"]), "part": str(a["part"])}, "to": {"on": str(b["on"]), "part": str(b["part"])},
                "colour": _colour(p.get("colour"))}
    fig = _s(p.get("fig"), 30)
    if board.parts is None:
        problems.append(f'Step {n}: "show" needs a figure, and this lesson has none.')
        return None
    if fig not in board.parts:
        problems.append(f'Step {n}: "{fig}" is not a part of the figure (its parts are {", ".join(board.parts)}).')
        return None
    return {"do": "show", "fig": fig}


def clean_method(obj) -> tuple[dict | None, list[str]]:
    """(the lesson the app can play, or None; what was wrong, as sentences Ember can act on)."""
    if obj is None:
        return None, []
    if not isinstance(obj, dict) or not isinstance(obj.get("steps"), list):
        return None, ['A lesson needs "steps": a list of 2 to 5 steps.']
    figure, problems = clean_figure(obj.get("figure"))
    raw = obj["steps"]
    if not MIN_STEPS <= len(raw) <= MAX_STEPS:
        problems.append(f"A lesson needs {MIN_STEPS} to {MAX_STEPS} steps; this one has {len(raw)}.")
    board, steps = _Board(figure["parts"] if figure else None), []
    for n, st in enumerate(raw[:MAX_STEPS], 1):
        if not isinstance(st, dict):
            problems.append(f"Step {n} is not a step.")
            continue
        say = _s(st.get("say"), 320)
        if not say:
            problems.append(f"Step {n} has nothing for Cyph to say.")
        pen = [x for x in (_pen(p, n, board, problems) for p in (st.get("pen") if isinstance(st.get("pen"), list) else [])[:MAX_PEN]) if x]
        steps.append({"name": _s(st.get("name"), 28) or f"Step {n}", "say": say, "pen": pen})
    if len(steps) < MIN_STEPS:
        return None, problems
    out: dict = {"steps": steps, "figure": figure, "answer": None}
    ans = obj.get("answer")
    if isinstance(ans, dict) and str(ans.get("text") or "").strip():
        out["answer"] = {"text": str(ans["text"]).strip()[:300], "math": bool(ans.get("math"))}
    return out, problems
