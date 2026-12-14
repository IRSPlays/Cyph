"""Question dissection: the code checks (spec 3.4).

Code decides what it can prove: step equivalence with sympy, chemical equation balance by atom count, and the rolling
7-day pattern count. The model is asked only what code cannot decide, and code never blames a line it proved correct.
The text checked here is his working, so it is untrusted: `step_ok` only parses a small safe alphabet, with bounded work.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from ..clock import TZ
from .answers import _clean

ETYPES: dict[str, str] = {
    "concept": "Concept", "method": "Wrong method", "sign": "Sign slip", "arithmetic": "Arithmetic", "units": "Units",
    "sigfigs": "Sig figs", "misread": "Misread the question", "command": "Command word",
}
DEFAULT_NAMES: dict[str, str] = {
    "concept": "Concept gap", "method": "Wrong method", "sign": "Sign slip", "arithmetic": "Arithmetic slip",
    "units": "Units", "sigfigs": "Sig figs", "misread": "Misreading the question", "command": "Command words",
}
COUNTED = ("confirmed", "fixed")

MAX_LINES = 30
MAX_LEN = 80
MAX_DEGREE = 4
_SAFE = re.compile(r"^[0-9a-z+\-*/(). =,]*$")
_WORDS = {"sqrt", "sin", "cos", "tan", "ln", "log", "pi", "or"}
_POW = re.compile(r"\*\*\s*(\(\s*[0-4]\s*\)|[0-4])(?![\d.])(?!\s*\*\*)")


def split_lines(text: str) -> list[str]:
    """His working as non-blank, stripped lines, at most 30."""
    return [ln.strip() for ln in str(text or "").splitlines() if ln.strip()][:MAX_LINES]


def ordinal(n: int) -> str:
    if 10 <= n % 100 <= 20:
        return f"{n}th"
    return f"{n}{ {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th') }"


def _safe(line: str) -> str | None:
    """The line in a form sympy may parse, or None when it is not plainly maths we can check cheaply."""
    if len(str(line or "")) > MAX_LEN:
        return None
    s = _clean(line).replace("^", "**").lower()
    if not s or len(s) > MAX_LEN or not _SAFE.match(s):
        return None
    if any(len(w) > 1 and w not in _WORDS for w in re.findall(r"[a-z]+", s)):
        return None
    # every power must be a plain small integer, never a chain: bounded expansion
    if s.count("**") != len(_POW.findall(s)):
        return None
    return s


def _parser():
    import sympy
    from sympy.parsing.sympy_parser import implicit_multiplication_application, parse_expr, standard_transformations

    g = {"__builtins__": {}, "Integer": sympy.Integer, "Float": sympy.Float, "Rational": sympy.Rational,
         "Symbol": sympy.Symbol, "sqrt": sympy.sqrt, "sin": sympy.sin, "cos": sympy.cos, "tan": sympy.tan,
         "log": sympy.log, "ln": sympy.log, "pi": sympy.pi}
    local = {c: sympy.Symbol(c) for c in "abcdefghijklmnopqrstuvwxyz"}
    tr = standard_transformations + (implicit_multiplication_application,)
    return sympy, (lambda text: parse_expr(text, local_dict=dict(local), global_dict=dict(g), transformations=tr))


def _roots(sympy, parse, s: str):
    """(symbol, set of roots) of `a = b [or c = d …]`, or None when it is not one polynomial equation in one symbol."""
    sym, out = None, []
    for piece in re.split(r"\bor\b|,", s):
        if not piece.strip():
            return None
        if piece.count("=") != 1:
            return None
        lhs, rhs = piece.split("=")
        if not lhs.strip() or not rhs.strip():
            return None
        e = parse(lhs) - parse(rhs)
        free = e.free_symbols
        if len(free) != 1:
            return None
        x = next(iter(free))
        if sym is not None and x != sym:
            return None
        sym = x
        p = sympy.Poly(e, x)
        if p.degree() < 1 or p.degree() > MAX_DEGREE:
            return None
        r = sympy.roots(p)
        if sum(r.values()) < p.degree():                    # roots it could not find: not proof of anything
            return None
        vals = [complex(sympy.N(v)) for v in r]
        out += [v.real for v in vals if abs(v.imag) <= 1e-9]  # school answers are real: complex roots are not his to find
    return (sym, out) if sym is not None else None


def _tol(s: str) -> float:
    """Half a unit in the last decimal place he wrote: rounding to the places shown is a correct step, not a slip."""
    places = [len(m) for m in re.findall(r"\.(\d+)", s)]
    return 0.5 * 10 ** -max(places) if places else 0.0


def _within(v: complex, vs: list, tol: float = 0.0) -> bool:
    return any(abs(v - w) <= max(1e-9 * max(1.0, abs(v)), tol) for w in vs)


def step_ok(prev: str, cur: str) -> bool | None:
    """Is `cur` a correct step from `prev`? True, False, or None when code cannot prove either."""
    try:
        a, b = _safe(prev), _safe(cur)
        if a is None or b is None:
            return None
        try:
            sympy, parse = _parser()
        except ImportError:
            return None
        if ("=" in a) != ("=" in b):
            return None
        if "=" in a:
            P, C = _roots(sympy, parse, a), _roots(sympy, parse, b)
            if P is None or C is None or P[0] != C[0]:
                return None
            ps, cs, tol = P[1], C[1], _tol(b)
            if all(_within(v, cs, tol) for v in ps) and all(_within(v, ps, tol) for v in cs):
                return True
            if any(not _within(v, cs, tol) for v in ps):
                return False                                 # a lost solution, or a different set
            return None                                      # extra roots only (e.g. from squaring)
        if re.search(r"\bor\b|,", a + b):
            return None
        ea, eb = parse(a), parse(b)
        free = ea.free_symbols | eb.free_symbols
        if free:
            pa, pb = sympy.Poly(ea, *free), sympy.Poly(eb, *free)
            if pa.total_degree() > MAX_DEGREE or pb.total_degree() > MAX_DEGREE:
                return None
            return (pa - pb).is_zero
        if not (ea.is_number and eb.is_number):
            return None
        return abs(complex(sympy.N(ea - eb))) <= max(1e-9, _tol(b))
    except Exception:
        return None


def first_break(lines: list[str]) -> int | None:
    """The 1-based number of the first line proven not to follow from the one before it."""
    for n in range(2, len(lines) + 1):
        if step_ok(lines[n - 2], lines[n - 1]) is False:
            return n
    return None


# ---- chemical equations ---------------------------------------------------------------------------------
_STATE = re.compile(r"\((aq|s|l|g)\)")
_ARROW = re.compile(r"->|→")


def _formula(s: str, i: int = 0) -> tuple[dict[str, int], int]:
    out: dict[str, int] = {}
    while i < len(s):
        c = s[i]
        if c == "(":
            inner, i = _formula(s, i + 1)
            if i >= len(s) or s[i] != ")":
                raise ValueError("unclosed group")
            i += 1
            add = inner
        elif c == ")":
            return out, i
        elif c.isupper():
            j = i + 1
            if j < len(s) and s[j].islower():
                j += 1
            add, i = {s[i:j]: 1}, j
        else:
            raise ValueError(f"bad character {c!r}")
        m = re.match(r"\d+", s[i:])
        k = int(m.group()) if m else 1
        i += len(m.group()) if m else 0
        for el, n in add.items():
            out[el] = out.get(el, 0) + n * k
    return out, i


def _side(s: str) -> dict[str, int]:
    total: dict[str, int] = {}
    for term in s.split("+"):
        term = term.strip()
        m = re.fullmatch(r"(\d*)\s*([A-Za-z0-9()]+)", term)
        if not m:
            raise ValueError("bad term")
        k = int(m.group(1) or 1)
        atoms, end = _formula(m.group(2))
        if end != len(m.group(2)) or not atoms:
            raise ValueError("bad formula")
        for el, n in atoms.items():
            total[el] = total.get(el, 0) + n * k
    return total


def balanced(line: str) -> bool | None:
    """Do both sides of a chemical equation have the same atoms? None when there is no arrow or it will not parse."""
    s = str(line or "")
    if len(_ARROW.findall(s)) != 1:
        return None
    left, right = _ARROW.split(_STATE.sub("", s))
    try:
        return _side(left) == _side(right)
    except (ValueError, RecursionError):
        return None


# ---- patterns ---------------------------------------------------------------------------------------------
def week_count(st, pattern_id: str, on: datetime | None = None) -> int:
    """Counted mistakes in a pattern within the 7 days before `on`."""
    on = on or datetime.now(TZ)
    since = (on - timedelta(days=7)).isoformat(timespec="seconds")
    row = st.one(f"SELECT COUNT(*) AS n FROM mistakes WHERE pattern_id=? AND state IN ({','.join('?' * len(COUNTED))}) "
                 "AND at>? AND at<=?", (pattern_id, *COUNTED, since, on.isoformat(timespec="seconds")))
    return int(row["n"] if row else 0)
