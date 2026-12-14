"""Question dissection: the code checks (spec 3.4).

Code decides what it can prove: step equivalence with sympy, chemical equation balance by atom count, and the rolling
7-day pattern count. The model is asked only what code cannot decide, and code never blames a line it proved correct.
The text checked here is his working, so it is untrusted: `step_ok` only parses a small safe alphabet, with bounded work.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta

from ..clock import TZ
from .answers import _clean
from .study import StudyError, new_id, now_iso, parse_json, sysfor

log = logging.getLogger(__name__)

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
    if re.search(r"(?<!\d)\.|\.(?!\d)", s):              # a dot only as a decimal point: never attribute access (pi.n(…))
        return None
    # every power must be a plain small integer, never a chain: bounded expansion
    if s.count("**") != len(_POW.findall(s)):
        return None
    return s


MAX_SYMBOLS = 2


def _bound(e) -> int | None:
    """An upper bound on the polynomial degree of `e`, read from its unexpanded tree (expanding first is what costs);
    None when it is not a plain polynomial-ish expression we will expand."""
    if e.is_Symbol:
        return 1
    if e.is_Number or e.is_NumberSymbol:
        return 0
    if e.is_Add:
        ds = [_bound(a) for a in e.args]
        return None if None in ds else max(ds)
    if e.is_Mul:
        ds = [_bound(a) for a in e.args]
        return None if None in ds else sum(ds)
    if e.is_Pow:
        b, x = _bound(e.args[0]), e.args[1]
        if b is None or not x.is_Number:
            return None
        if b == 0:
            return 0
        return b * int(x) if x.is_Integer and int(x) >= 0 else None
    return 0 if not e.free_symbols else None              # sqrt(2), sin(1): a number; sin(x): not a polynomial


def _small(*es) -> bool:
    """Cheap to expand: few symbols and a small degree bound, checked before any Poly()."""
    free = set().union(*(e.free_symbols for e in es))
    if len(free) > MAX_SYMBOLS:
        return False
    for e in es:
        d = _bound(e)
        if d is None or d > MAX_DEGREE:
            return False
    return True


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
        if not _small(e):
            return None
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
            if not _small(ea, eb):
                return None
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


# ---- the dissector -------------------------------------------------------------------------------------
def _box(v):
    """A picture box [ymin, xmin, ymax, xmax] on the 0-1000 scale, or None."""
    if not isinstance(v, list) or len(v) != 4:
        return None
    if not all(isinstance(n, (int, float)) and not isinstance(n, bool) and 0 <= n <= 1000 for n in v):
        return None
    if not (v[0] < v[2] and v[1] < v[3]):                     # top-left above and left of bottom-right, or the ring misdraws
        return None
    return list(v)


def _conf(v) -> float:
    try:
        return max(0.0, min(1.0, float(v)))
    except (TypeError, ValueError):
        return 0.0


def _same(a: str, b: str) -> bool:
    return re.sub(r"\s+", "", str(a or "")).lower() == re.sub(r"\s+", "", str(b or "")).lower()


class _Broken(Exception):
    """The model's reply cannot be used."""


class Dissector:
    """Finds the first wrong line of a wrong full-mode answer and saves it as a mistake (spec 3.4, 3.5)."""

    PROMPT = ("Find the first wrong step in his working. Read it line by line and point at the FIRST line that is wrong; later lines that "
              "follow from it are not separate mistakes. Name the kind of mistake: concept, method (a wrong method), sign (a sign slip), "
              "arithmetic, units, sigfigs (significant figures), misread (misread the question) or command (did not do what the command word asked).\n"
              "If his working is in the attached picture, the LAST attached image is his answer pad: read every line of his working, in order, with "
              "how sure you are of each reading (0-1) and its box [ymin, xmin, ymax, xmax] on a 0-1000 scale of that last image (null if you cannot place it).\n"
              "If his mistake is the same kind as one of his known patterns, give that pattern's id.\n"
              'Reply JSON: {"lines": [{"text": "...", "conf": 0-1, "box": [ymin, xmin, ymax, xmax] or null}] (only when the working is a picture), '
              '"line": the 1-based number of the first wrong line (0 if nothing is wrong), "his": that line as he wrote it, "right": what it should be, '
              '"why": one short sentence, "etype": one of the kinds above, "skill": the skill in 2-5 words, "pattern": an id from his patterns or "", '
              '"pattern_name": a plain 2-4 word name for this kind of slip}')

    def __init__(self, engine):
        self.eng = engine

    @property
    def st(self):
        return self.eng.st

    # -- patterns
    def _recent(self, limit: int = 30, etype: str | None = None) -> list[dict]:
        """Patterns, most recently seen first (by their latest mistake, else when they were made)."""
        return self.st.q("SELECT p.id, p.name, p.etype FROM patterns p" + (" WHERE p.etype=?" if etype else "")
                         + " ORDER BY COALESCE((SELECT MAX(m.at) FROM mistakes m WHERE m.pattern_id=p.id), p.created) DESC, p.rowid DESC LIMIT ?",
                         ((etype, limit) if etype else (limit,)))

    def _new_pattern(self, name: str, etype: str) -> str:
        pid = new_id("p")
        self.st.run("INSERT INTO patterns(id, name, etype, created) VALUES(?,?,?,?)", (pid, name, etype, now_iso()))
        return pid

    def _pattern(self, etype: str, got: dict | None, known: list[dict]) -> str:
        if got is None:                                        # code decided it alone: the latest pattern of that kind
            hit = self._recent(1, etype)
            return hit[0]["id"] if hit else self._new_pattern(DEFAULT_NAMES[etype], etype)
        pid = str(got.get("pattern") or "")
        if pid and any(p["id"] == pid for p in known):
            return pid
        name = str(got.get("pattern_name") or "").strip()[:40] or DEFAULT_NAMES[etype]
        same = next((p for p in self.st.q("SELECT id, name FROM patterns WHERE etype=? ORDER BY created", (etype,))
                     if str(p["name"] or "").strip().lower() == name.lower()), None)
        return same["id"] if same else self._new_pattern(name, etype)

    # -- the call
    def _ask(self, q, subject: str, answer: str, rows: list, picture: bool, images: list, marked: dict, known: list[dict]):
        try:
            scheme = json.loads(q["scheme"] or "[]")
        except ValueError:
            scheme = []
        pts = [{"point": p.get("point"), "got": p.get("got"), **({"why": p["why"]} if p.get("why") else {})} for p in marked.get("points", [])]
        typed = str(answer or "").strip()
        work = ("(in the attached picture)" + (f"; he also typed: {typed}" if typed else "")) if picture else \
            "\n".join(f"{i}. {r['text']}" for i, r in enumerate(rows, 1))
        prompt = (f"Question ({q['marks']} marks): {q['text']}\nScheme: {json.dumps(scheme)}\n"
                  + (f"Known answer: {q['answer']}\n" if q["answer"] else "")
                  + f"His working:\n{work}\nHow it was marked: {json.dumps(pts)}\n"
                  + f"His known patterns: {json.dumps(known)}\n\n" + self.PROMPT)
        return parse_json(self.eng.ai.generate(sysfor(subject), prompt, self.eng._figure_parts(q) + list(images)))

    def run(self, q, attempt_id: str, answer: str, images: list, marked: dict) -> dict | None:
        """The dissection of a wrong answer, saved as a mistake; None when there is nothing to show. Never raises."""
        try:
            return self._run(q, attempt_id, answer, images, marked)
        except Exception as e:                                 # the type only: never the prompt or his answer
            log.warning("dissect failed: %s", type(e).__name__)
            return None

    def _run(self, q, attempt_id, answer, images, marked):
        try:
            v = self._verdict(q, answer, images, marked)
        except _Broken:
            return None
        if v is None:
            return None
        rows, line = v["rows"], v["line"]
        picture = v["picture"]
        flagged = rows[line - 1]
        mid = new_id("m")                                      # rule 9
        self.st.run("INSERT INTO mistakes(id, attempt_id, question_id, subject_id, topic_id, pattern_id, etype, skill, line, his, right, why, "
                    "question, lines, read, conf, state, checked, at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (mid, attempt_id, q["id"], q["subject_id"], q["topic_id"], v["pattern"], v["etype"], v["skill"], line, v["his"], v["right"],
                     v["why"], q["text"], json.dumps(rows), flagged["text"], flagged["conf"], "open" if picture else "confirmed", v["checked"], now_iso()))
        if picture:                                            # rule 10: a dispute re-marks what he wrote, not "(picture)"
            self.st.run("UPDATE attempts SET answer=? WHERE id=?", ("\n".join(r["text"] for r in rows), attempt_id))
        else:
            self.eng.skills.trace(mid)
            self.eng.mistakes.warm()                           # a counted mistake may make a drill due
        return self.view(mid)                                  # rule 11

    def _verdict(self, q, answer, images, marked) -> dict | None:
        """Rules 1-8: the first wrong line and what it is. None when nothing can be blamed (the model says line 0, or code proved the
        flagged step right); _Broken when the reply cannot be used. The model call itself may raise."""
        subject = self.eng._subj(q["subject_id"])["name"]
        typed = split_lines(answer)
        picture = bool(images) and len(typed) <= 2          # a typed last line with the working in photos reads the photos
        fin = next((p for p in marked.get("points", []) if p.get("final")), None)
        code_why = str(fin.get("why") or "") if fin and fin.get("checked") and fin.get("got") is False else ""
        unit_rule = "units" if code_why.startswith("The unit") else "sigfigs" if "significant" in code_why else ""

        rows = [{"text": t, "conf": 1.0, "box": None} for t in typed]
        b = first_break(typed) if typed else None
        got, known = None, []
        if picture or not rows or not unit_rule or b is not None:
            known = self._recent()
            got = self._ask(q, subject, answer, rows, picture, images, marked, known)
            if not isinstance(got, dict):
                raise _Broken()
            if picture:                                        # rule 1: the lines as he wrote them, read from the picture
                raw = got.get("lines")
                if not isinstance(raw, list):
                    raise _Broken()
                rows = []
                for r in raw[:MAX_LINES]:
                    if not isinstance(r, dict) or not str(r.get("text") or "").strip():
                        raise _Broken()
                    rows.append({"text": str(r["text"]).strip()[:200], "conf": _conf(r.get("conf")), "box": _box(r.get("box"))})
                b = first_break([r["text"] for r in rows])
        if not rows:
            raise _Broken()
        lines = [r["text"] for r in rows]

        if got is None:                                        # rule 4, typed: units or sig figs, no model call
            line, etype, checked = len(lines), unit_rule, unit_rule
            his, right, why, skill = lines[-1], str(q["answer"] or ""), code_why, ETYPES[unit_rule]
        else:
            line = got.get("line")                             # rule 2
            if not isinstance(line, int) or isinstance(line, bool) or not 0 <= line <= len(lines):
                raise _Broken()
            if line == 0:
                return None                                    # the model finds nothing wrong
            asked = line
            his, right = str(got.get("his") or "")[:200], str(got.get("right") or "")[:200]
            why, etype = str(got.get("why") or "")[:240], str(got.get("etype") or "").strip().lower()
            skill, checked = str(got.get("skill") or "").strip()[:60], "model"

            def move(n, code_why_text, kind, how):
                nonlocal line, his, right, why, etype, checked
                keep = _same(his, lines[n - 1])
                line, checked = n, how
                if not keep:
                    his, right, why = lines[n - 1], "", code_why_text
                etype = etype if etype in kind else kind[0]

            if b is not None and b < line:                     # rule 3: code proved an earlier step wrong
                move(b, f"Line {b} does not follow from line {b - 1}.", ("arithmetic", "sign"), "sympy")
            elif line > 1 and step_ok(lines[line - 2], lines[line - 1]) is True:
                if b is not None:
                    move(b, f"Line {b} does not follow from line {b - 1}.", ("arithmetic", "sign"), "sympy")
                elif not unit_rule:
                    return None                                # code proved that step right: no false blame
            elif b is not None and b == line:
                checked = "sympy"                              # code agrees: that step is proven wrong
            if b is None and unit_rule:                        # rule 4, with the model's reading of a picture
                line, etype, checked = len(lines), unit_rule, unit_rule
                his, right, why = lines[-1], str(q["answer"] or ""), code_why
            if subject.strip().lower() == "chemistry":         # rule 5: atom count beats the model
                off = next((n for n, t in enumerate(lines, 1) if balanced(t) is False), None)
                if off is not None and off < line:
                    move(off, f"Line {off} does not balance: the atoms differ on each side.", ("arithmetic",), "balance")
            if etype not in ETYPES:                            # rule 6
                etype = "concept"
            if line != asked or etype != str(got.get("etype") or "").strip().lower():
                got = None                                     # the model's pattern was for a different slip
            skill = skill or ETYPES[etype]

        return {"rows": rows, "line": line, "his": his, "right": right, "why": why, "etype": etype, "skill": skill, "checked": checked,
                "picture": picture, "pattern": self._pattern(etype, got, known)}          # rule 7

    # -- his answer to the verdict
    def _row(self, mid: str) -> dict:
        m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
        if not m:
            raise StudyError("that mistake is gone", 404)
        return m

    @staticmethod
    def _line_text(text: str) -> str:
        t = " ".join(str(text or "").split())
        if not 1 <= len(t) <= 200:
            raise StudyError("write the line, up to 200 characters", 400)
        return t

    def confirm(self, mid: str, ok: bool, text: str = "") -> dict:
        """He checks how I read the flagged line of his picture: Yes, or No with the line as he wrote it."""
        m = self._row(mid)
        if m["state"] != "open":
            raise StudyError("that line is already settled", 409)
        if ok:
            self.st.run("UPDATE mistakes SET state='confirmed' WHERE id=?", (mid,))
            self.eng.skills.trace(mid)
            self.eng.mistakes.warm()
            return {"dissect": self.view(mid)}
        text = self._line_text(text)
        old = json.loads(m["lines"] or "[]")
        n = int(m["line"] or 0)
        if not 1 <= n <= len(old):
            raise StudyError("that mistake has no line to fix", 409)
        old[n - 1] = {**old[n - 1], "text": text, "conf": 1.0}
        corrected = "\n".join(r["text"] for r in old)
        q = self.st.one("SELECT * FROM questions WHERE id=?", (m["question_id"],)) if m["question_id"] else None
        a = self.st.one("SELECT * FROM attempts WHERE id=?", (m["attempt_id"],)) if m["attempt_id"] else None
        if not q:
            raise StudyError("that question is gone", 404)
        try:
            marked = json.loads(a["detail"] or "[]") if a else []
        except ValueError:
            marked = []
        try:
            v = self._verdict(q, corrected, [], {"points": marked if isinstance(marked, list) else []})
        except Exception as e:                                 # the row and his attempt stay as they were
            log.warning("dissect recheck failed: %s", type(e).__name__)
            raise StudyError("I couldn't check that again, try in a bit.", 502)
        if a:
            self.st.run("UPDATE attempts SET answer=? WHERE id=?", (corrected, a["id"]))
        if v is None:
            self.st.run("DELETE FROM mistakes WHERE id=?", (mid,))
            return {"dissect": None, "say": "Then your working holds up. If the mark looks wrong, tap I THINK I'M RIGHT."}
        rows = [{**r, "conf": old[i]["conf"], "box": old[i].get("box")} if i < len(old) else r for i, r in enumerate(v["rows"])]
        flagged = rows[v["line"] - 1]
        self.st.run("UPDATE mistakes SET pattern_id=?, etype=?, skill=?, line=?, his=?, right=?, why=?, lines=?, read=?, conf=?, state='confirmed', "
                    "checked=? WHERE id=?", (v["pattern"], v["etype"], v["skill"], v["line"], v["his"], v["right"], v["why"], json.dumps(rows),
                                             flagged["text"], flagged["conf"], v["checked"], mid))
        self.eng.skills.trace(mid)
        self.eng.mistakes.warm()
        return {"dissect": self.view(mid)}

    JUDGE = ("Is his corrected line right? He rewrote the line of his working that was wrong. Say whether the new line is a correct step from "
             'the line before it, towards the answer. Reply JSON: {"ok": true or false, "why": one short sentence, needed when it is not right}')

    def fix(self, mid: str, text: str) -> dict:
        """"Fix line N": he rewrites the wrong line. Code judges it where it can; the score never changes."""
        m = self._row(mid)
        text = self._line_text(text)
        rows = json.loads(m["lines"] or "[]")
        n = int(m["line"] or 0)
        prev = rows[n - 2]["text"] if 2 <= n <= len(rows) else ""
        p = step_ok(prev, text) if prev else None
        if prev and _same(prev, text):
            ok, why = False, f"that's line {n - 1} again. Write the next step."
        elif p is False:
            ok, why = False, f"that line doesn't follow from line {n - 1}."
        elif p is True and m["right"] and step_ok(text, m["right"]) is True:
            ok, why = True, ""
        else:
            subject = self.eng._subj(m["subject_id"])["name"]
            prompt = (self.JUDGE + f"\nQuestion: {m['question']}\nHis working:\n"
                      + "\n".join(f"{i}. {r.get('text', '')}" for i, r in enumerate(rows, 1))
                      + f"\nLine {n} was: {m['his']}\nHis corrected line {n}: {text}\n" + (f"A right version: {m['right']}\n" if m["right"] else ""))
            try:
                got = parse_json(self.eng.ai.generate(sysfor(subject), prompt))
            except Exception as e:
                log.warning("fix check failed: %s", type(e).__name__)
                got = None
            if not isinstance(got, dict) or not isinstance(got.get("ok"), bool):
                raise StudyError("I couldn't check that, try in a bit.", 502)
            ok, why = got["ok"], str(got.get("why") or "that is not quite it yet.")[:240]
        if ok:
            if 1 <= n <= len(rows):
                rows[n - 1] = {**rows[n - 1], "fix": text}
            self.st.run("UPDATE mistakes SET state='fixed', lines=? WHERE id=?", (json.dumps(rows), mid))
        say = f"That's the step. Line {n} is fixed." if ok else f"Not yet: {why}"
        return {"ok": ok, "say": say, "dissect": self.view(mid)}

    def view(self, mid: str) -> dict | None:
        m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
        if not m:
            return None
        rows = json.loads(m["lines"] or "[]")
        n = int(m["line"] or 0)
        lines = [{"n": i, "text": r.get("text", ""), "ok": True if i < n else False if i == n else None, "box": r.get("box"),
                  **({"fix": r["fix"]} if r.get("fix") else {})} for i, r in enumerate(rows, 1)]
        p = self.st.one("SELECT * FROM patterns WHERE id=?", (m["pattern_id"],)) or {"id": m["pattern_id"], "name": DEFAULT_NAMES.get(m["etype"], "")}
        is_open = m["state"] == "open"
        week = week_count(self.st, p["id"]) + (1 if is_open else 0)
        subs = self.st.q(f"SELECT DISTINCT s.name FROM mistakes x JOIN subjects s ON s.id=x.subject_id WHERE x.pattern_id=? "
                         f"AND (x.state IN ({','.join('?' * len(COUNTED))}) OR x.id=?) ORDER BY s.name", (p["id"], *COUNTED, mid))
        a = self.st.one("SELECT score FROM attempts WHERE id=?", (m["attempt_id"],)) if m["attempt_id"] else None
        q = self.st.one("SELECT answer FROM questions WHERE id=?", (m["question_id"],)) if m["question_id"] else None
        score, known = (a["score"] if a else 0) or 0, str((q or {}).get("answer") or "")
        say = (f"So close! All right except **line {n}**: {m['why']}" if score > 0 else f"Here's where it went wrong: **line {n}**. {m['why']}")
        if week >= 2:
            say += f" That's the {str(p['name']).lower()} again, {ordinal(week)} time this week."
        if score > 0 and n < len(lines) and known and len(known) <= 40:
            say += f" Fix it and you get {known}."
        return {"mistake": m["id"], "line": n, "lines": lines, "his": m["his"], "right": m["right"], "why": m["why"], "etype": m["etype"],
                "label": ETYPES.get(m["etype"], ""), "skill": m["skill"], "checked": m["checked"],
                "confirm": {"text": m["read"], "conf": m["conf"]} if is_open else None,
                "state": m["state"], "pattern": {"id": p["id"], "name": p["name"], "week": week, "subjects": [s["name"] for s in subs]},
                "say": say, "root": self.eng.skills.view(mid)}
