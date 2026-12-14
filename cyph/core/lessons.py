"""Visual lessons: what Cyph shows when he explains something instead of writing a wall of text.

A lesson is a short list of typed scenes the app plays as an animation (Pascal's triangle filling in, working appearing one
line at a time, a graph drawing itself, ...), each with one line of narration. The model may only use the scene types
below, and every lesson is cleaned here (types, sizes, numbers), so a bad answer can only ever produce a plainer lesson,
never broken markup. Topics Cyph knows by heart are built by code, with the numbers computed rather than recalled
(see `binomial`): maths that is shown must be right.
"""
from __future__ import annotations

import ast
import math
import re
from fractions import Fraction

SCENES = ("callout", "pascal", "build", "expand", "table", "graph", "numberline", "compare", "flow")
MAX_SCENES = 9

_TONES = ("tip", "mnemonic", "warn", "idea")


def _s(v, n: int) -> str:
    return " ".join(str(v if v is not None else "").split())[:n]


def _num(v, lo: float, hi: float, default: float = 0.0) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    return default if f != f else max(lo, min(hi, f))


def _lst(v, n: int) -> list:
    return list(v)[:n] if isinstance(v, (list, tuple)) else []


# --------------------------------------------------------------------------------------------- cleaning

def _clean_scene(sc) -> dict | None:
    if isinstance(sc, dict) and "type" not in sc and "kind" in sc:   # models often name the field "kind"
        sc = {**sc, "type": sc["kind"]}
    if not isinstance(sc, dict) or sc.get("type") not in SCENES:
        return None
    t = sc["type"]
    out: dict = {"type": t, "say": _s(sc.get("say"), 260)}
    if sc.get("title"):
        out["title"] = _s(sc["title"], 80)
    if t == "callout":
        out["tone"] = sc.get("tone") if sc.get("tone") in _TONES else "idea"
        out["text"] = _s(sc.get("text"), 300)
        if not out["text"]:
            return None
    elif t == "pascal":
        out["rows"] = int(_num(sc.get("rows"), 2, 9, 6))
        h = sc.get("highlight")
        out["highlight"] = int(_num(h, 0, out["rows"] - 1, out["rows"] - 1)) if h is not None else None
    elif t == "build":
        parts = [{"tex": _s(p.get("tex"), 120), "tag": _s(p.get("tag"), 40)} for p in _lst(sc.get("parts"), 8) if isinstance(p, dict) and _s(p.get("tex"), 1)]
        if not parts:
            return None
        out["parts"] = parts
        out["result"] = _s(sc.get("result"), 200)
    elif t == "expand":
        lines = [{"tex": _s(p.get("tex"), 240), "note": _s(p.get("note"), 120)} for p in _lst(sc.get("lines"), 8) if isinstance(p, dict) and _s(p.get("tex"), 1)]
        if not lines:
            return None
        out["lines"] = lines
    elif t == "table":
        head = [_s(h, 40) for h in _lst(sc.get("head"), 7)]
        rows = [[_s(c, 60) for c in _lst(r, 7)] for r in _lst(sc.get("rows"), 9) if isinstance(r, (list, tuple))]
        if not head or not rows:
            return None
        out["head"], out["rows"] = head, rows
        out["focus"] = int(_num(sc.get("focus"), -1, 8, -1))
    elif t == "graph":
        pts = []
        for p in _lst(sc.get("points"), 120):
            if isinstance(p, (list, tuple)) and len(p) == 2:
                x, y = _num(p[0], -1e6, 1e6, math.nan), _num(p[1], -1e6, 1e6, math.nan)
                if x == x and y == y:
                    pts.append([round(x, 4), round(y, 4)])
        if len(pts) < 2:
            return None
        out["points"] = pts
        marks = [{"x": _num(m.get("x"), -1e6, 1e6), "y": _num(m.get("y"), -1e6, 1e6), "label": _s(m.get("label"), 30)} for m in _lst(sc.get("marks"), 6) if isinstance(m, dict)]
        out["marks"] = marks
        out["xlabel"], out["ylabel"] = _s(sc.get("xlabel"), 12) or "x", _s(sc.get("ylabel"), 12) or "y"
    elif t == "numberline":
        lo, hi = _num(sc.get("min"), -1e6, 1e6, -5), _num(sc.get("max"), -1e6, 1e6, 5)
        if hi <= lo:
            return None
        out["min"], out["max"] = lo, hi
        out["marks"] = [{"x": _num(m.get("x"), lo, hi), "label": _s(m.get("label"), 30)} for m in _lst(sc.get("marks"), 8) if isinstance(m, dict)]
        sh = sc.get("shade")
        if isinstance(sh, (list, tuple)) and len(sh) == 2:
            out["shade"] = [_num(sh[0], lo, hi, lo), _num(sh[1], lo, hi, hi)]
    elif t == "compare":
        def side(d):
            d = d if isinstance(d, dict) else {}
            return {"title": _s(d.get("title"), 50), "items": [_s(i, 120) for i in _lst(d.get("items"), 5) if _s(i, 1)]}
        out["left"], out["right"] = side(sc.get("left")), side(sc.get("right"))
        if not out["left"]["items"] and not out["right"]["items"]:
            return None
    elif t == "flow":
        nodes = [_s(n, 70) for n in _lst(sc.get("nodes"), 7) if _s(n, 1)]
        if len(nodes) < 2:
            return None
        out["nodes"], out["loop"] = nodes, bool(sc.get("loop"))
    return out


def clean_lesson(obj) -> dict | None:
    """A lesson the app can play, or None when nothing usable is left."""
    if not isinstance(obj, dict):
        return None
    scenes = [s for s in (_clean_scene(x) for x in _lst(obj.get("scenes"), MAX_SCENES + 4)) if s][:MAX_SCENES]
    if not scenes:
        return None
    out = {"title": _s(obj.get("title"), 90) or "Let me show you", "hook": _s(obj.get("hook"), 200), "scenes": scenes,
           "made_by": "code" if obj.get("made_by") == "code" else "cyph"}
    mem = obj.get("memory")
    if isinstance(mem, dict) and _s(mem.get("mnemonic"), 1):
        out["memory"] = {"mnemonic": _s(mem["mnemonic"], 220), "tips": [_s(t, 160) for t in _lst(mem.get("tips"), 4) if _s(t, 1)]}
    cards = [{"front": _s(c.get("front"), 400), "back": _s(c.get("back"), 600)} for c in _lst(obj.get("cards"), 5) if isinstance(c, dict) and _s(c.get("front"), 1) and _s(c.get("back"), 1)]
    if cards:
        out["cards"] = cards
    ck = obj.get("check")
    if isinstance(ck, dict):
        opts = [_s(o, 100) for o in _lst(ck.get("options"), 4) if _s(o, 1)]
        ans = ck.get("answer")
        if len(opts) >= 2 and isinstance(ans, int) and 0 <= ans < len(opts) and _s(ck.get("ask"), 1):
            out["check"] = {"ask": _s(ck["ask"], 240), "options": opts, "answer": ans, "why": _s(ck.get("why"), 280)}
    if obj.get("topic"):
        out["topic"] = _s(obj["topic"], 80)
    return out


# --------------------------------------------------------------------------------------------- safe graph points

_OK_NODES = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant, ast.Name, ast.Load, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.USub, ast.UAdd, ast.Call)
_FUNCS = {"sin": math.sin, "cos": math.cos, "tan": math.tan, "sqrt": math.sqrt, "ln": math.log, "log": math.log10, "abs": abs, "exp": math.exp}


def plot_points(expr: str, lo: float, hi: float, n: int = 60) -> list[list[float]]:
    """y = f(x) sampled by code from a plain expression ("x^2 - 4x + 3"); [] when it is not a plain expression."""
    src = re.sub(r"(\d)\s*([a-z(])", r"\1*\2", str(expr).replace("^", "**").replace("−", "-"))
    src = re.sub(r"\)\s*\(", ")*(", src)
    try:
        tree = ast.parse(src, mode="eval")
        for node in ast.walk(tree):
            if not isinstance(node, _OK_NODES):
                return []
            if isinstance(node, ast.Name) and node.id not in ("x", "pi", "e") and node.id not in _FUNCS:
                return []
            if isinstance(node, ast.Call) and not (isinstance(node.func, ast.Name) and node.func.id in _FUNCS):
                return []
        code = compile(tree, "<f>", "eval")
    except (SyntaxError, ValueError):
        return []
    pts = []
    for i in range(n + 1):
        x = lo + (hi - lo) * i / n
        try:
            y = float(eval(code, {"__builtins__": {}}, {"x": x, "pi": math.pi, "e": math.e, **_FUNCS}))   # noqa: S307  (the tree was whitelisted above)
        except (ArithmeticError, ValueError, TypeError):
            continue
        if y == y and abs(y) < 1e6:
            pts.append([round(x, 4), round(y, 4)])
    return pts


# --------------------------------------------------------------------------------------------- built by code

def _t(c: int | Fraction, var: str, k: int, first: bool) -> str:
    """One term of a polynomial as TeX: coefficient, x^k, with its sign."""
    c = int(c)
    body = ("" if abs(c) == 1 and k > 0 else str(abs(c))) + (var if k == 1 else f"{var}^{{{k}}}" if k > 1 else "")
    if not first:
        return ("+ " if c >= 0 else "- ") + body
    return ("-" if c < 0 else "") + body


def _poly(coefs: list[int], var: str = "x") -> str:
    parts = []
    for k, c in enumerate(coefs):
        if c == 0:
            continue
        parts.append(_t(c, var, k, not parts))
    return " ".join(parts) or "0"


def _bin(a: int, sign: int, b: int, n: int) -> str:
    inner = f"{a}" + (" + " if sign > 0 else " - ") + (f"{b}x" if b != 1 else "x")
    return f"({inner})^{{{n}}}"


def _mid(c: int, v: int, k: int) -> str:
    """Pascal's number times the number part of one term, as TeX (the number part, then the power of x)."""
    xs = "" if k == 0 else "x" if k == 1 else f"x^{{{k}}}"
    num = f"({v})" if v < 0 else str(v)
    return (f"{c}\\cdot {num}" if c != 1 else num) + xs


def binomial(a: int = 1, b: int = 2, n: int = 4) -> dict:
    """Binomial expansion of (a + b x)^n in ascending powers, every number computed here."""
    n = max(2, min(7, int(n)))
    a, b = int(a) or 1, int(b) or 1
    sign = 1 if b > 0 else -1
    bb = abs(b)
    row = [math.comb(n, k) for k in range(n + 1)]
    terms = [row[k] * a ** (n - k) * b ** k for k in range(n + 1)]
    expr = _bin(a, sign, bb, n)
    pas = [math.comb(n, k) for k in range(n + 1)]
    subst = " + ".join(f"{pas[k]}\\cdot ({a})^{{{n - k}}}\\cdot ({b}x)^{{{k}}}" if k else f"{pas[k]}\\cdot ({a})^{{{n}}}" for k in range(n + 1))
    k2 = 2 if n >= 2 else 1
    t2 = terms[k2]
    check_opts = [t2, t2 + row[k2], abs(t2) + a, row[k2] * b]
    seen: list[int] = []
    for o in check_opts:                                                    # four different numbers, the right one included once
        if o not in seen:
            seen.append(o)
    while len(seen) < 4:
        seen.append(seen[-1] + 7)
    order = sorted(seen)
    ans = order.index(t2)
    lesson = {
        "title": "Binomial expansion in one minute",
        "hook": f"Expanding {('$' + expr + '$')} by hand is {n - 1} multiplications. There is a shortcut, and it is the same every time.",
        "topic": "Binomial expansion", "made_by": "code",
        "scenes": [
            {"type": "callout", "tone": "idea", "say": "Three things to remember, and the rest is arithmetic.",
             "text": "1. The coefficients come from Pascal's triangle.   2. The first term's power goes DOWN.   3. The second term's power goes UP."},
            {"type": "pascal", "rows": n + 2, "highlight": n,
             "say": f"Build Pascal's triangle: every number is the two above it added. Row {n} is the one we need: {', '.join(map(str, pas))}."},
            {"type": "build", "title": "The pattern of powers",
             "parts": [{"tex": f"{{\\color{{#5dff7a}}{pas[k]}}}\\,a^{{{n - k}}}\\,b^{{{k}}}" if k not in (0, n) else (f"{{\\color{{#5dff7a}}1}}\\,a^{{{n}}}" if k == 0 else f"{{\\color{{#5dff7a}}1}}\\,b^{{{n}}}"), "tag": f"term {k + 1}"} for k in range(n + 1)],
             "result": f"(a+b)^{{{n}}}",
             "say": f"Look at the powers: a goes {n}, {n - 1}, ... 0 while b goes 0, 1, ... {n}. They always add up to {n}."},
            {"type": "expand", "title": f"Worked example: {expr}",
             "lines": [{"tex": f"{expr}", "note": "what we want"},
                       {"tex": f"= {subst}", "note": "Pascal's numbers in front, the powers in the pattern"},
                       {"tex": "= " + " + ".join(_mid(pas[k], terms[k] // pas[k], k) for k in range(n + 1)),
                        "note": "Pascal's number times the powers of the numbers: one term at a time"},
                       {"tex": f"= {_poly(terms)}", "note": "ascending powers of x: done"}],
             "say": "Write the pattern first, then simplify one term at a time. Do not try to do it in your head."},
            {"type": "table", "title": "One term at a time", "head": ["k", "Pascal", f"{a}^(n−k)", f"{b}^k", "term"],
             "rows": [[str(k), str(pas[k]), str(a ** (n - k)), str(b ** k), f"{terms[k]}x^{k}" if k > 1 else (f"{terms[k]}x" if k == 1 else str(terms[k]))] for k in range(n + 1)],
             "focus": k2,
             "say": f"If a question only wants the x{'^' + str(k2) if k2 > 1 else ''} term, you do not need the rest: it is {pas[k2]} x {a ** (n - k2)} x {b ** k2} = {t2}."},
            {"type": "callout", "tone": "warn", "say": "These three slips cost the most marks.",
             "text": "Power the WHOLE bracket: (2x)^3 is 8x^3, not 2x^3.   A minus in the bracket makes the signs alternate.   The powers of the two terms must add to n."},
            {"type": "callout", "tone": "mnemonic", "say": "Say it out loud once and it sticks.",
             "text": "Pascal Picks the numbers. First goes Down, second goes Up. Add to n."},
        ],
        "memory": {"mnemonic": "Pascal picks the numbers. First goes Down, second goes Up, powers Add to n.",
                   "tips": ["Draw the triangle down to row n every time. It takes ten seconds and cannot be forgotten.",
                            "Write the pattern with letters first, then put the numbers in.",
                            "A minus in the bracket: signs go + - + - ."]},
        "cards": [{"front": "Row 5 of Pascal's triangle?", "back": "1  5  10  10  5  1"},
                  {"front": "In the expansion of (a + b)^n, what happens to the powers of a and b?", "back": "a's power goes DOWN from n to 0, b's goes UP from 0 to n, and the two always add to n."},
                  {"front": "(1 - 2x)^3 in ascending powers?", "back": "$1 - 6x + 12x^2 - 8x^3$"}],
        "check": {"ask": f"In {('$' + expr + '$')}, what is the coefficient of $x^{{{k2}}}$?", "options": [str(v) for v in order], "answer": ans,
                  "why": f"Pascal {pas[k2]} x {a}^{n - k2} x ({b})^{k2} = {t2}."},
    }
    return clean_lesson(lesson) or {}


_LIBRARY = (
    (re.compile(r"binomial|pascal|\(\s*\d*\s*[+-]\s*\d*\s*[a-z]\s*\)\s*\^\s*\d"), "binomial"),
)


def sibling(text: str) -> tuple[int, int, int]:
    """The example to teach with: close to what he asked about, never the same numbers (so a question in front of him is not solved)."""
    n = 4
    m = re.search(r"\^\s*\{?\s*(\d)", text or "")
    if m:
        n = 3 if int(m.group(1)) == 4 else 4
    b = 3 if "2x" in (text or "").replace(" ", "") else 2
    return 1, b, n


def library_lesson(text: str) -> dict | None:
    """A lesson built by code when the words match a topic Cyph knows by heart."""
    low = (text or "").lower()
    for pat, name in _LIBRARY:
        if pat.search(low):
            if name == "binomial":
                a, b, n = sibling(low)
                return binomial(a, b, n)
    return None


def facts_for(text: str) -> str:
    """Numbers computed by code for topics it knows, handed to the model as facts to build its own lesson on."""
    low = (text or "").lower()
    if any(pat.search(low) and name == "binomial" for pat, name in _LIBRARY):
        a, b, n = sibling(low)
        lines = [f"Pascal's triangle row {r}: {[math.comb(r, k) for k in range(r + 1)]}" for r in range(n + 1)]
        les = binomial(a, b, n)
        ex = next((sc for sc in les["scenes"] if sc.get("type") == "expand"), None)
        if ex:
            lines.append(f"Worked example, not his question: ({a}+{b}x)^{n} -> " + " ; ".join(l["tex"] for l in ex["lines"]))
        return "\n".join(lines)
    return ""


WANTS_VISUAL = re.compile(r"\b(show|explain|animate|animation|visual|draw|picture|diagram|walk me|how (do|does|can|to)|remember|why|forgot|forget|stuck|don'?t get|dont get|lesson)\b", re.I)
