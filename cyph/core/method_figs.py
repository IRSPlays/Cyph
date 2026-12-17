"""The figure beside a method lesson. Ember gives the facts (forces, factors, a route of numbers); code works out every
number itself, corrects what it can, and names what it can't, so the repair round can tell Ember exactly what to fix.

Every cleaned figure carries `parts`: the ids a lesson step can reveal with {"do": "show", "fig": <id>}.
"""
from __future__ import annotations

import math
import re
import xml.etree.ElementTree as ET
from fractions import Fraction

from cyph.core.lessons import plot_points

KINDS = ("graph", "cross", "numberline", "triangle", "table", "tree", "forces", "circuit", "rays", "motion", "wave",
         "route", "energy", "dotcross", "particles", "electrolysis", "source", "peel", "timeline", "flow", "drawing")


# ------------------------------------------------------------------------------------------------ small helpers

def _s(v, n: int = 60) -> str:
    return " ".join(str(v if v is not None else "").split())[:n]


def _id(v, fallback: str) -> str:
    return _s(v, 20) or fallback


def _f(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def _n(x) -> str:
    """A number as a person writes it: 8 not 8.0, 0.25, 2/5 for fractions."""
    if isinstance(x, Fraction):
        return str(x.numerator) if x.denominator == 1 else f"{x.numerator}/{x.denominator}"
    return f"{float(x):.4g}"


def _close(a: float, b: float, rel: float = 0.01) -> bool:
    return abs(a - b) <= rel * max(1.0, abs(a), abs(b))


def _lst(v, n: int) -> list:
    return v[:n] if isinstance(v, list) else []


# ------------------------------------------------------------------------------------------------ maths

def _graph(f: dict, problems: list[str]):
    lo, hi = (_f(x) for x in (_lst(f.get("x"), 2) + [None, None])[:2])
    if lo is None or hi is None or lo >= hi:
        lo, hi = -10.0, 10.0
    deg = f.get("unit") == "deg"
    fns, exprs = [], {}
    for i, fn in enumerate(_lst(f.get("fns"), 3)):
        if not isinstance(fn, dict):
            continue
        fid, raw = _id(fn.get("id"), f"f{i + 1}"), str(fn.get("expr") or "")[:120]
        src = re.sub(r"(\d)\s*([a-z(])", r"\1*\2", raw.replace("^", "**").replace("−", "-"))
        if deg:
            src = re.sub(r"(?<![a-z])x(?![a-z])", "(x*pi/180)", src)
        pts = plot_points(src, lo, hi, n=120)
        if not pts:
            problems.append(f'The graph "{fid}" has an expression code can\'t read: "{raw}". Write it like 3*sin(2*x)+1.')
            continue
        exprs[fid] = src
        fns.append({"id": fid, "expr": raw, "label": _s(fn.get("label"), 30), "points": pts})
    if not fns:
        return None
    feats = []
    for i, ft in enumerate(_lst(f.get("features"), 8)):
        if not isinstance(ft, dict):
            continue
        kind, fid = ft.get("type"), _id(ft.get("id"), f"k{i + 1}")
        out = {"id": fid, "type": kind, "label": _s(ft.get("label"), 30)}
        if kind in ("midline", "hline") and _f(ft.get("y")) is not None:
            out["y"] = _f(ft["y"])
        elif kind == "vline" and _f(ft.get("x")) is not None:
            out["x"] = _f(ft["x"])
        elif kind == "point" and _f(ft.get("x")) is not None:
            on = ft.get("fn") if ft.get("fn") in exprs else fns[0]["id"]
            x = _f(ft["x"])
            at = plot_points(exprs[on], x, x, n=1)
            if not at:
                problems.append(f'The point "{fid}" at x = {_n(x)} is not on the graph.')
                continue
            out.update(x=x, y=at[0][1], fn=on)
        elif kind == "bracket" and all(_f(ft.get(k)) is not None for k in ("x", "y1", "y2")):
            out.update(x=_f(ft["x"]), y1=_f(ft["y1"]), y2=_f(ft["y2"]))
        else:
            problems.append(f'The graph feature "{fid}" is not a point, midline, hline, vline or bracket with its numbers.')
            continue
        feats.append(out)
    ys = [p[1] for fn in fns for p in fn["points"]] + [ft[k] for ft in feats for k in ("y", "y1", "y2") if k in ft]
    pad = (max(ys) - min(ys)) * 0.12 or 1
    return {"x": [lo, hi], "y": [min(ys) - pad, max(ys) + pad], "unit": "deg" if deg else "rad", "fns": fns, "features": feats,
            "parts": [fn["id"] for fn in fns] + [ft["id"] for ft in feats]}


def _poly(s) -> dict[int, Fraction] | None:
    """'2x^2-5x-3' -> {2: 2, 1: -5, 0: -3}; None when it isn't a plain polynomial in x."""
    s = str(s or "").replace("−", "-").replace("²", "^2").replace("*", "").replace(" ", "")
    terms = re.findall(r"[+-]?[^+-]+", s)
    if not s or "".join(terms) != s:
        return None
    out: dict[int, Fraction] = {}
    for t in terms:
        m = re.fullmatch(r"([+-]?)(\d+(?:\.\d+)?(?:/\d+)?)?(x(?:\^(\d))?)?", t)
        if not m or not (m.group(2) or m.group(3)):
            return None
        deg = 0 if not m.group(3) else int(m.group(4) or 1)
        out[deg] = out.get(deg, Fraction(0)) + Fraction(m.group(2) or 1) * (-1 if m.group(1) == "-" else 1)
    return out


def _mul(a: dict, b: dict) -> dict:
    out: dict[int, Fraction] = {}
    for da, ca in a.items():
        for db, cb in b.items():
            out[da + db] = out.get(da + db, Fraction(0)) + ca * cb
    return out


def _body(c: Fraction, d: int) -> str:
    m = abs(c)
    return ("" if m == 1 and d else _n(m)) + ("x" if d else "") + ("²" if d == 2 else f"^{d}" if d > 2 else "")


def _terms(ts: list[tuple[Fraction, int]]) -> str:
    out = ""
    for c, d in ts:
        if c == 0:
            continue
        out += (("−" if c < 0 else "") if not out else (" − " if c < 0 else " + ")) + _body(c, d)
    return out or "0"


def _fmt_poly(p: dict) -> str:
    return _terms([(p[d], d) for d in sorted(p, reverse=True)])


def _signed(p: dict) -> str:
    (d, c), = [(d, c) for d, c in p.items() if c] or [(0, Fraction(0))]
    return ("−" if c < 0 else "+") + _body(c, d)


def _show(t: str, paren: bool = False) -> str:
    t = _s(t, 12).replace("-", "−").replace(" ", "")
    if paren:
        return f"({t if t[:1] in '+−' else '+' + t})"
    return t


def _cross(f: dict, problems: list[str]):
    left, right = _lst(f.get("left"), 2), _lst(f.get("right"), 2)
    q = _poly(f.get("expr"))
    ps = [_poly(x) for x in left + right]
    if len(left) != 2 or len(right) != 2 or q is None or None in ps:
        problems.append("A cross needs the question's quadratic as expr, and two terms on the left and two on the right, like 2x and +1.")
        return None
    l1, l2, r1, r2 = ps
    got = _mul({**{d: l1.get(d, 0) + r1.get(d, 0) for d in set(l1) | set(r1)}}, {d: l2.get(d, 0) + r2.get(d, 0) for d in set(l2) | set(r2)})
    clean = lambda p: {d: c for d, c in p.items() if c}                      # noqa: E731
    if clean(got) != clean(q):
        problems.append(f"The cross gives {_fmt_poly(clean(got))}, not {_fmt_poly(clean(q))}. Check the signs.")
        return None
    a, b = _mul(l1, r2), _mul(l2, r1)
    da = [(c, d) for d, c in a.items() if c] or [(Fraction(0), 0)]
    db = [(c, d) for d, c in b.items() if c] or [(Fraction(0), 0)]
    mid = {d: a.get(d, 0) + b.get(d, 0) for d in set(a) | set(b)}
    return {"expr": _fmt_poly(clean(q)), "left": [_show(x) for x in left], "right": [_show(x, True)[1:-1] for x in right],
            "products": [f"{_show(left[0])} × {_show(right[1], True)} = {_signed(a)}", f"{_show(left[1])} × {_show(right[0], True)} = {_signed(b)}"],
            "sum": f"{_terms(da + db)} = {_fmt_poly(clean(mid))} ✓",
            "factors": f"({_fmt_poly(clean({d: l1.get(d, 0) + r1.get(d, 0) for d in set(l1) | set(r1)}))})({_fmt_poly(clean({d: l2.get(d, 0) + r2.get(d, 0) for d in set(l2) | set(r2)}))})",
            "parts": ["split", "cross", "factors"]}


def _numberline(f: dict, problems: list[str]):
    lo, hi = _f(f.get("min")), _f(f.get("max"))
    if lo is None or hi is None or lo >= hi:
        problems.append("A number line needs min below max.")
        return None
    marks, ranges = [], []
    for i, m in enumerate(_lst(f.get("marks"), 8)):
        x = _f(m.get("x")) if isinstance(m, dict) else None
        if x is None or not lo <= x <= hi:
            problems.append(f"Number line mark {i + 1} is not between {_n(lo)} and {_n(hi)}.")
            continue
        marks.append({"id": _id(m.get("id"), f"m{i + 1}"), "x": x, "label": _s(m.get("label"), 20) or _n(x)})
    for i, r in enumerate(_lst(f.get("ranges"), 4)):
        if not isinstance(r, dict):
            continue
        a, b = _f(r.get("from")), _f(r.get("to"))
        a, b = lo if a is None else max(lo, a), hi if b is None else min(hi, b)
        ranges.append({"id": _id(r.get("id"), f"r{i + 1}"), "from": a, "to": b, "open_from": bool(r.get("open_from")),
                       "open_to": bool(r.get("open_to")), "arrow_from": r.get("from") is None, "arrow_to": r.get("to") is None})
    return {"min": lo, "max": hi, "marks": marks, "ranges": ranges, "parts": [m["id"] for m in marks] + [r["id"] for r in ranges] or ["line"]}


def _triangle(f: dict, problems: list[str]):
    vs = [_s(v, 3) for v in _lst(f.get("vertices"), 3)]
    if len(vs) != 3 or len(set(vs)) != 3 or "" in vs:
        problems.append("A triangle needs three different vertex letters.")
        return None
    ang = f.get("angles") if isinstance(f.get("angles"), dict) else {}
    angles = {v: _f(ang.get(v)) for v in vs if _f(ang.get(v)) is not None}
    if len(angles) == 2:                                           # code works out the third
        (miss,) = [v for v in vs if v not in angles]
        angles[miss] = 180 - sum(angles.values())
    elif len(angles) == 3 and not _close(sum(angles.values()), 180, 0.001):
        problems.append(f"The angles add up to {_n(sum(angles.values()))}°, not 180°.")
    sides = {k: _s(v, 14) for k, v in (f.get("sides") if isinstance(f.get("sides"), dict) else {}).items()
             if isinstance(k, str) and len(k) == 2 and set(k) <= set(vs)}
    right = f.get("right") if f.get("right") in vs else next((v for v, a in angles.items() if _close(a, 90, 0.001)), None)
    return {"vertices": vs, "angles": angles, "sides": sides, "right": right, "parts": vs + list(sides)}


def _table(f: dict, problems: list[str]):
    head = [_s(h, 30) for h in _lst(f.get("head"), 6)]
    rows = [[_s(c, 40) for c in r[:6]] for r in _lst(f.get("rows"), 10) if isinstance(r, list)]
    if not rows:
        problems.append("A table needs at least one row.")
        return None
    hl = []
    for i, h in enumerate(_lst(f.get("highlight"), 6)):
        if isinstance(h, dict) and isinstance(h.get("row"), int) and 0 <= h["row"] < len(rows) and isinstance(h.get("col"), int) \
                and 0 <= h["col"] < len(rows[h["row"]]):
            hl.append({"id": _id(h.get("id"), f"h{i + 1}"), "row": h["row"], "col": h["col"]})
        else:
            problems.append(f"Table highlight {i + 1} points outside the table.")
    return {"head": head, "rows": rows, "highlight": hl, "parts": [h["id"] for h in hl] + [f"row{i + 1}" for i in range(len(rows))]}


def _frac(v):
    try:
        return Fraction(str(v).replace(" ", ""))
    except (ValueError, ZeroDivisionError):
        return None


def _tree(f: dict, problems: list[str]):
    paths = [([], Fraction(1))]
    stages = []
    for si, stage in enumerate(_lst(f.get("stages"), 3), 1):
        groups = stage if stage and all(isinstance(g, list) for g in stage) else [stage] * len(paths)
        if len(groups) != len(paths):
            problems.append(f"Stage {si} needs one set of branches for each of the {len(paths)} outcomes before it.")
            return None
        nxt, clean = [], []
        for (path, p), g in zip(paths, groups):
            br = [(_s(b.get("label"), 12), _frac(b.get("p")), _s(b.get("p"), 8)) for b in g if isinstance(b, dict)]
            if not br or any(x is None or not 0 <= x <= 1 for _, x, _ in br):
                problems.append(f"Stage {si} has a branch whose probability isn't a number between 0 and 1.")
                return None
            tot = sum(x for _, x, _ in br)
            if tot != 1:
                after = f" after {', '.join(path)}" if path and len(groups) > 1 else ""
                problems.append(f"The branches of stage {si}{after} add up to {_n(tot)}, not 1.")
            clean.append([{"label": lab, "p": shown} for lab, _, shown in br])
            nxt += [(path + [lab], p * x) for lab, x, _ in br]
        stages.append(clean)
        paths = nxt
    if problems or not stages:
        return None
    return {"stages": stages, "outcomes": [{"path": ", ".join(pa), "p": _n(p)} for pa, p in paths],
            "parts": [f"stage{i + 1}" for i in range(len(stages))] + ["outcomes"]}


# ------------------------------------------------------------------------------------------------ physics

def _forces(f: dict, problems: list[str]):
    forces = []
    for i, fo in enumerate(_lst(f.get("forces"), 6)):
        size, d = (_f(fo.get(k)) if isinstance(fo, dict) else None for k in ("size", "dir"))
        if size is None or d is None or size < 0:
            problems.append(f"Force {i + 1} needs a size and a direction in degrees (0 is right, 90 is up).")
            continue
        forces.append({"id": _id(fo.get("id"), f"f{i + 1}"), "size": size, "dir": d % 360, "label": _s(fo.get("label"), 20) or f"{_n(size)} N",
                       "faint": bool(fo.get("faint"))})
    if not forces:
        return None
    fx = sum(fo["size"] * math.cos(math.radians(fo["dir"])) for fo in forces)
    fy = sum(fo["size"] * math.sin(math.radians(fo["dir"])) for fo in forces)
    size = round(math.hypot(fx, fy), 6)
    res = f.get("resultant") if isinstance(f.get("resultant"), dict) else {}
    told = _f(res.get("size"))
    if told is not None and not _close(told, size):
        problems.append(f"The resultant force is {_n(size)} N, not {_n(told)} N.")
    resultant = {"id": _id(res.get("id"), "r"), "size": size, "dir": round(math.degrees(math.atan2(fy, fx)) % 360, 3) if size > 1e-9 else 0.0,
                 "label": f"{_n(size)} N" if size > 1e-9 else "balanced"}
    return {"body": _s(f.get("body"), 20), "forces": forces, "resultant": resultant, "parts": [fo["id"] for fo in forces] + [resultant["id"]]}


CIRCUIT_KINDS = ("cell", "battery", "resistor", "variable resistor", "lamp", "switch", "ammeter", "voltmeter", "diode", "led", "fuse",
                 "ldr", "thermistor", "motor", "bell")


def _circuit(f: dict, problems: list[str]):
    items = []
    for i, c in enumerate(_lst(f.get("parts"), 8)):
        if not isinstance(c, dict):
            continue
        kind = str(c.get("kind") or "").lower()
        if kind not in CIRCUIT_KINDS:
            problems.append(f'"{_s(kind, 20)}" is not a circuit part (use one of: {", ".join(CIRCUIT_KINDS)}).')
            continue
        items.append({"id": _id(c.get("id"), f"c{i + 1}"), "kind": kind, "label": _s(c.get("label"), 16),
                      "branch": c.get("branch") if c.get("branch") in (1, 2) else 0})
    if not items:
        return None
    return {"layout": "parallel" if f.get("layout") == "parallel" else "series", "items": items, "parts": [c["id"] for c in items]}


def _rays(f: dict, problems: list[str]):
    optic = f.get("optic") if f.get("optic") in ("convex lens", "concave lens", "plane mirror") else "convex lens"
    fl, u, h = _f(f.get("f")), _f(f.get("u")), _f(f.get("h")) or 1.0
    if u is None or u <= 0 or (optic != "plane mirror" and (fl is None or fl <= 0)):
        problems.append("A ray diagram needs the object distance u, and the focal length f for a lens, both above 0.")
        return None
    if optic == "plane mirror":
        v, ih, what = -u, h, "virtual, upright, same size"
    else:
        fe = fl if optic == "convex lens" else -fl
        if _close(u, fe, 1e-9):
            return {"optic": optic, "f": fl, "u": u, "h": h, "v": None, "image_h": None, "image": "at infinity (rays come out parallel)",
                    "parts": ["object", "rays", "focus"]}
        v = 1 / (1 / fe - 1 / u)
        m = -v / u
        ih = m * h
        size = "same size" if _close(abs(m), 1, 1e-6) else "magnified" if abs(m) > 1 else "diminished"
        what = f"{'real' if v > 0 else 'virtual'}, {'inverted' if ih < 0 else 'upright'}, {size}"
    return {"optic": optic, "f": fl, "u": u, "h": h, "v": round(v, 6), "image_h": round(ih, 6), "image": what, "parts": ["object", "rays", "image", "focus"]}


def _motion(f: dict, problems: list[str]):
    vt = f.get("graph") != "s-t"
    key = ("v0", "v1") if vt else ("s0", "s1")
    segs, last = [], None
    for i, s in enumerate(_lst(f.get("segments"), 6)):
        t0, t1, a, b = (_f(s.get(k)) if isinstance(s, dict) else None for k in ("t0", "t1", *key))
        if None in (t0, t1, a, b) or t1 <= t0:
            problems.append(f"Segment {i + 1} needs t0 below t1 and both {key[0]} and {key[1]}.")
            continue
        if last is not None and not _close(last, t0, 1e-9):
            problems.append(f"Segment {i + 1} starts at t = {_n(t0)} but the one before ends at t = {_n(last)}.")
        last = t1
        out = {"id": _id(s.get("id"), f"s{i + 1}"), "t0": t0, "t1": t1, key[0]: a, key[1]: b, "gradient": round((b - a) / (t1 - t0), 6)}
        if vt:
            out["area"] = round((a + b) / 2 * (t1 - t0), 6)
        segs.append(out)
    if not segs:
        return None
    return {"graph": "v-t" if vt else "s-t", "segments": segs, "parts": [s["id"] for s in segs]}


def _wave(f: dict, problems: list[str]):
    a, lam = _f(f.get("amplitude")), _f(f.get("wavelength"))
    if not a or not lam or a <= 0 or lam <= 0:
        problems.append("A wave needs an amplitude and a wavelength (or period) above 0.")
        return None
    time = f.get("axis") == "time"
    return {"amplitude": a, "wavelength": lam, "axis": "time" if time else "distance",
            "parts": ["wave", "amplitude", "period" if time else "wavelength"]}


# ------------------------------------------------------------------------------------------------ chemistry

def _route(f: dict, problems: list[str]):
    nodes, prev = [], None
    for i, nd in enumerate(_lst(f.get("nodes"), 6)):
        val = _f(nd.get("value")) if isinstance(nd, dict) else None
        if val is None:
            problems.append(f"Route step {i + 1} needs a number as its value.")
            return None
        nid, op, by = _id(nd.get("id"), f"n{i + 1}"), str(nd.get("op") or ""), nd.get("by")
        via = ""
        if prev is not None:
            want, say = None, ""
            if op in ("÷", "/") and _f(by):
                want, say, via = prev / _f(by), f"{_n(prev)} ÷ {_n(_f(by))}", f"÷ {_n(_f(by))}"
            elif op in ("×", "*", "x") and _f(by) is not None:
                want, say, via = prev * _f(by), f"{_n(prev)} × {_n(_f(by))}", f"× {_n(_f(by))}"
            elif op == "ratio" and re.fullmatch(r"\s*\d+(\.\d+)?\s*:\s*\d+(\.\d+)?\s*", str(by or "")):
                a, b = (float(x) for x in str(by).split(":"))
                want, say, via = prev * b / a, f"{_n(prev)} in the ratio {_n(a)} : {_n(b)}", f"ratio {_n(a)} : {_n(b)}"
            else:
                problems.append(f'Route step {nid} needs op "÷", "×" or "ratio" and a number (or "a:b") as by.')
                return None
            if not _close(want, val):
                problems.append(f"The route goes wrong at {nid}: {say} is {_n(want)}, not {_n(val)}.")
                val = want
        nodes.append({"id": nid, "value": val, "unit": _s(nd.get("unit"), 20), "text": f"{_n(val)} {_s(nd.get('unit'), 20)}".strip(), "via": via})
        prev = val
    if len(nodes) < 2:
        problems.append("A route needs at least two steps.")
        return None
    return {"nodes": nodes, "parts": [n["id"] for n in nodes]}


def _energy(f: dict, problems: list[str]):
    r, p = (f.get(k) if isinstance(f.get(k), dict) else {} for k in ("reactants", "products"))
    rl, pl, peak = _f(r.get("level")), _f(p.get("level")), _f(f.get("peak"))
    if rl is None or pl is None:
        problems.append("An energy profile needs a level for the reactants and for the products.")
        return None
    if peak is not None and peak <= max(rl, pl):
        problems.append("The peak must be above both the reactants and the products.")
        peak = None
    dh = pl - rl
    return {"reactants": {"label": _s(r.get("label"), 30), "level": rl}, "products": {"label": _s(p.get("label"), 30), "level": pl}, "peak": peak,
            "dH": dh, "sign": "exothermic" if dh < 0 else "endothermic" if dh > 0 else "no change", "ea": None if peak is None else peak - rl,
            "parts": ["reactants", "products"] + (["peak", "ea"] if peak is not None else []) + ["dH"]}


def _dotcross(f: dict, problems: list[str]):
    atoms = {}
    for i, a in enumerate(_lst(f.get("atoms"), 6)):
        outer = a.get("outer") if isinstance(a, dict) else None
        if not isinstance(outer, int) or not 0 <= outer <= 8 or not _s(a.get("symbol"), 3):
            problems.append(f"Atom {i + 1} needs a symbol and its outer electrons (0 to 8).")
            continue
        aid = _id(a.get("id"), f"a{i + 1}")
        atoms[aid] = {"id": aid, "symbol": _s(a.get("symbol"), 3), "outer": outer, "charge": _s(a.get("charge"), 4), "mark": a.get("mark") if a.get("mark") in ("dot", "cross") else ("dot" if i % 2 else "cross")}
    bonds = []
    for b in _lst(f.get("bonds"), 6):
        if not isinstance(b, dict) or b.get("a") not in atoms or b.get("b") not in atoms or b.get("shared") not in (1, 2, 3):
            problems.append("Each bond needs two atom ids and shared pairs of 1, 2 or 3.")
            continue
        bonds.append({"a": b["a"], "b": b["b"], "shared": b["shared"]})
    for aid, a in atoms.items():
        mine = [b["shared"] for b in bonds if aid in (b["a"], b["b"])]
        if mine and not a["charge"]:
            full, have = (2 if a["symbol"] in ("H", "He") else 8), a["outer"] + sum(mine)
            if have != full:
                problems.append(f"{a['symbol']} ends with {have} electrons in its outer shell, not {full}.")
    if not atoms:
        return None
    return {"atoms": list(atoms.values()), "bonds": bonds, "parts": list(atoms) + [f"{b['a']}-{b['b']}" for b in bonds]}


CHANGES = {"melting": ("solid", "liquid"), "freezing": ("liquid", "solid"), "boiling": ("liquid", "gas"), "evaporation": ("liquid", "gas"),
           "condensation": ("gas", "liquid"), "sublimation": ("solid", "gas"), "deposition": ("gas", "solid")}


def _particles(f: dict, problems: list[str]):
    states = [s for s in _lst(f.get("states"), 3) if s in ("solid", "liquid", "gas")]
    if not states:
        problems.append("A particle diagram needs states: solid, liquid or gas.")
        return None
    change = f.get("change") if f.get("change") in CHANGES else ""
    if change and tuple(states[:2]) != CHANGES[change]:
        problems.append(f"{change.capitalize()} goes from {CHANGES[change][0]} to {CHANGES[change][1]}.")
        states = list(CHANGES[change])
    return {"states": states, "change": change, "parts": states}


def _electrolysis(f: dict, problems: list[str]):
    ions = []
    for i, ion in enumerate(_lst(f.get("ions"), 6)):
        sym = _s(ion.get("symbol"), 10) if isinstance(ion, dict) else ""
        if not sym or sym[-1] not in "⁺+⁻-":
            problems.append(f"Ion {i + 1} needs a symbol ending in its charge, like Cu²⁺ or Cl⁻.")
            continue
        to = "cathode" if sym[-1] in "⁺+" else "anode"
        if ion.get("to") and ion.get("to") != to:
            problems.append(f"{sym} is {'positive' if to == 'cathode' else 'negative'}, so it goes to the {to}.")
        ions.append({"id": _id(ion.get("id"), f"ion{i + 1}"), "symbol": sym, "to": to, "discharged": bool(ion.get("discharged"))})
    prods = {k: _s(v, 30) for k, v in (f.get("products") if isinstance(f.get("products"), dict) else {}).items() if k in ("anode", "cathode")}
    return {"electrolyte": _s(f.get("electrolyte"), 30), "electrodes": _s(f.get("electrodes"), 30), "ions": ions, "products": prods,
            "parts": ["anode", "cathode"] + [i["id"] for i in ions]}


# ------------------------------------------------------------------------------------------------ English and humanities

def _source(f: dict, problems: list[str]):
    out = {k: _s(f.get(k), n) for k, n in (("label", 30), ("provenance", 160), ("text", 600))}
    if not out["provenance"] and not out["text"]:
        problems.append("A source card needs its provenance or its text.")
        return None
    return {**out, "parts": [k for k in ("label", "provenance", "text") if out[k]]}


def _peel(f: dict, problems: list[str]):
    out = {k: _s(f.get(k), 240) for k in ("point", "evidence", "explain", "link")}
    if not any(out.values()):
        problems.append("A PEEL frame needs at least its point.")
        return None
    return {**out, "parts": [k for k, v in out.items() if v]}


def _timeline(f: dict, problems: list[str]):
    evs = [{"id": _id(e.get("id"), f"e{i + 1}"), "when": _s(e.get("when"), 16), "label": _s(e.get("label"), 50)}
           for i, e in enumerate(_lst(f.get("events"), 8)) if isinstance(e, dict) and _s(e.get("label"))]
    if not evs:
        problems.append("A timeline needs events with a label.")
        return None
    years = [re.match(r"\d{1,4}", e["when"]) for e in evs]
    if all(years):
        evs.sort(key=lambda e: int(re.match(r"\d{1,4}", e["when"]).group()))
    return {"events": evs, "parts": [e["id"] for e in evs]}


def _flow(f: dict, problems: list[str]):
    nodes = [{"id": _id(n.get("id"), f"n{i + 1}"), "text": _s(n.get("text"), 50), "via": _s(n.get("via"), 30)}
             for i, n in enumerate(_lst(f.get("nodes"), 7)) if isinstance(n, dict) and _s(n.get("text"))]
    if len(nodes) < 2:
        problems.append("A flow needs at least two boxes with text.")
        return None
    return {"nodes": nodes, "loop": bool(f.get("loop")), "parts": [n["id"] for n in nodes]}


# ------------------------------------------------------------------------------------------------ Ember's own drawing

SVG_TAGS = {"svg", "g", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "tspan"}
SVG_UNWRAP = {"a"}
SVG_ATTRS = ("id", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "d", "points", "fill", "stroke",
             "stroke-width", "stroke-dasharray", "stroke-linecap", "transform", "font-size", "font-weight", "text-anchor", "opacity")
_SAFE_VALUE = re.compile(r"[#\w\s.,()%+-]*")


def _esc(t: str) -> str:
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _drawing(f: dict, problems: list[str]):
    raw = str(f.get("svg") or "")
    if len(raw) > 20000 or "<!" in raw:
        problems.append("The drawing must be one plain <svg> under 20000 characters.")
        return None
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        problems.append("The drawing isn't valid SVG.")
        return None
    ids: list[str] = []

    def tag(e) -> str:
        return e.tag.split("}")[-1] if isinstance(e.tag, str) else ""

    def emit(e) -> str:
        t = tag(e)
        if t in SVG_UNWRAP:
            return "".join(emit(c) + (_esc(c.tail or "") if tag(e) in ("text", "tspan") else "") for c in e)
        if t not in SVG_TAGS or t == "svg":
            return ""
        attrs = []
        for k in SVG_ATTRS:
            v = e.get(k)
            if v is None or "url(" in v.lower() or "script" in v.lower() or not _SAFE_VALUE.fullmatch(v):
                continue
            if k == "id":
                v = _id(v, "")
                ids.append(v)
            attrs.append(f'{k}="{_esc(v)}"')
        inner = _esc(e.text or "") if t in ("text", "tspan") else ""
        for c in e:
            inner += emit(c) + (_esc(c.tail or "") if t in ("text", "tspan") else "")
        return f"<{t}{' ' if attrs else ''}{' '.join(attrs)}>{inner}</{t}>"

    if tag(root) != "svg":
        problems.append("The drawing must start with <svg>.")
        return None
    vb = root.get("viewBox") or "0 0 400 300"
    if not re.fullmatch(r"\s*-?[\d.]+\s+-?[\d.]+\s+[\d.]+\s+[\d.]+\s*", vb):
        vb = "0 0 400 300"
    body = "".join(emit(c) for c in root)
    return {"svg": f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}">{body}</svg>', "parts": ids or ["drawing"]}


_CLEAN = {"graph": _graph, "cross": _cross, "numberline": _numberline, "triangle": _triangle, "table": _table, "tree": _tree,
          "forces": _forces, "circuit": _circuit, "rays": _rays, "motion": _motion, "wave": _wave, "route": _route, "energy": _energy,
          "dotcross": _dotcross, "particles": _particles, "electrolysis": _electrolysis, "source": _source, "peel": _peel,
          "timeline": _timeline, "flow": _flow, "drawing": _drawing}


def clean_figure(obj) -> tuple[dict | None, list[str]]:
    """(the figure the app can draw, or None; what was wrong, as sentences Ember can act on)."""
    if obj is None:
        return None, []
    if not isinstance(obj, dict) or obj.get("kind") not in _CLEAN:
        kind = obj.get("kind") if isinstance(obj, dict) else obj
        return None, [f'"{_s(kind, 30)}" is not a figure kind. Use one of: {", ".join(KINDS)}.']
    problems: list[str] = []
    out = _CLEAN[obj["kind"]](obj, problems)
    if out is None:
        return None, problems
    return {"kind": obj["kind"], "title": _s(obj.get("title"), 60), **out}, problems


# What Ember is told about each figure. Code draws them and does the sums; Ember only says what is in them.
FIG_SHAPES = {
    "graph": '{"kind":"graph","x":[min,max],"unit":"deg" or "rad","fns":[{"id","expr" like "3*sin(2*x)+1","label"}],'
             '"features":[{"id","type":"point","x"} (code finds y) | {"id","type":"midline"|"hline","y"} | {"id","type":"vline","x"} | {"id","type":"bracket","x","y1","y2"}]}',
    "cross": '{"kind":"cross","expr":"2x^2+5x-3","left":["2x","x"],"right":["-1","+3"]} (code multiplies it out and refuses a wrong cross)',
    "numberline": '{"kind":"numberline","min","max","marks":[{"id","x","label"}],"ranges":[{"id","from","to","open_from","open_to"}] (leave from or to out for an arrow)}',
    "triangle": '{"kind":"triangle","vertices":["A","B","C"],"angles":{"A":40,"B":60} (code fills the third),"sides":{"AB":"5 cm"},"right":"C" or null}',
    "table": '{"kind":"table","head":[...],"rows":[[...],...],"highlight":[{"id","row","col"}]} (show "row1", "row2"... or a highlight id)',
    "tree": '{"kind":"tree","stages":[[{"label","p":"3/5"},...], [[branches after the 1st outcome],[branches after the 2nd]]]} (each group must add to 1)',
    "forces": '{"kind":"forces","body":"1200 kg","forces":[{"id","dir" degrees (0 right, 90 up),"size","label","faint"}],"resultant":{"id","size"}} (code checks the resultant)',
    "circuit": '{"kind":"circuit","layout":"series"|"parallel","parts":[{"id","kind" (cell, battery, resistor, variable resistor, lamp, switch, ammeter, '
               'voltmeter, diode, led, fuse, ldr, thermistor, motor, bell),"label","branch":1|2 for parallel}]}',
    "rays": '{"kind":"rays","optic":"convex lens"|"concave lens"|"plane mirror","f","u","h"} (code draws the rays and finds the image; parts object, rays, image, focus)',
    "motion": '{"kind":"motion","graph":"v-t"|"s-t","segments":[{"id","t0","t1","v0","v1"} (s0, s1 on s-t)]} (code works out gradients and areas)',
    "wave": '{"kind":"wave","amplitude","wavelength","axis":"distance"|"time"} (parts wave, amplitude, wavelength or period)',
    "route": '{"kind":"route","nodes":[{"id","value","unit"},{"id","value","unit","op":"÷"|"×"|"ratio","by":number or "a:b"}]} (code checks every hop)',
    "energy": '{"kind":"energy","reactants":{"label","level"},"products":{"label","level"},"peak"} (code works out ΔH and Ea; parts reactants, products, peak, ea, dH)',
    "dotcross": '{"kind":"dotcross","atoms":[{"id","symbol","outer","mark":"dot"|"cross","charge"}],"bonds":[{"a","b","shared":1|2|3}]} (code checks full shells)',
    "particles": '{"kind":"particles","states":["solid","liquid"],"change":"melting"|"boiling"|...} (parts are the states)',
    "electrolysis": '{"kind":"electrolysis","electrolyte","electrodes","ions":[{"id","symbol" ending in its charge,"discharged"}],"products":{"cathode","anode"}}',
    "source": '{"kind":"source","label":"Source A","provenance","text"} (parts label, provenance, text)',
    "peel": '{"kind":"peel","point","evidence","explain","link"} (parts are those four)',
    "timeline": '{"kind":"timeline","events":[{"id","when","label"}]}',
    "flow": '{"kind":"flow","nodes":[{"id","text","via"}],"loop":false} (a chain of cause and effect, 2 to 7 boxes)',
    "drawing": '{"kind":"drawing","svg":"<svg viewBox=...>...</svg>"} only when no kind above fits: plain shapes and text, give every part you will show an id, '
               'colours #e6efd8 ink, #d9984a amber, #86c7e3 blue, #93a284 grey',
}
