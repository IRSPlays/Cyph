"""Flattened handwriting back into pen strokes. Apple Freeform exports ink as transparent pictures, so the alpha is the
ink: it is thinned to its centre lines, the lines are followed from end to end (straight on through crossings), and each
becomes a stroke with the colour and width it was drawn with. Only numpy, which the server has."""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np

SOLID = 140            # a wide stroke fainter than this is a highlighter
FAINT = 30
EDGE = 0.5
DIP = 0.75
FULL = 0.35            # more of the picture covered than this is a photo or a drawing, not handwriting
REACH = 64             # the widest half-stroke measured, in pixels
STRIP = 384            # rows looked at in one go: the server has little memory, and a whole picture can be 40 megapixels
NEAR = 60              # colours closer than this are the same pen
_N8 = ((-1, 0), (0, 1), (1, 0), (0, -1), (-1, 1), (1, 1), (1, -1), (-1, -1))


def _thin(mask: np.ndarray) -> np.ndarray:
    """Zhang-Suen thinning: the one-pixel centre lines of `mask` (which has an empty border, and is used up)."""
    m = mask
    found = [np.nonzero(m[a:a + STRIP]) for a in range(0, len(m), STRIP)]
    ys = np.concatenate([(y + n * STRIP).astype(np.int32) for n, (y, _) in enumerate(found)])
    xs = np.concatenate([x.astype(np.int32) for _, x in found])
    del found
    while True:
        before = len(ys)
        for step in (0, 1):
            p = [m[ys + dy, xs + dx] for dy, dx in ((-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1))]
            near = sum(q.astype(np.int16) for q in p)
            turns = sum(((p[i] == 0) & (p[(i + 1) % 8] == 1)).astype(np.int16) for i in range(8))
            a, b = (p[0] & p[2] & p[4], p[2] & p[4] & p[6]) if step == 0 else (p[0] & p[2] & p[6], p[0] & p[4] & p[6])
            go = (near >= 2) & (near <= 6) & (turns == 1) & (a == 0) & (b == 0)
            if go.any():
                oy, ox = ys[go], xs[go]
                m[oy, ox] = 0
                left = sum(m[oy + dy, ox + dx].astype(np.int16) for dy, dx in _N8)
                if (left == 0).any():               # a dot would vanish whole: its top-left point stays
                    ly, lx = oy[left == 0], ox[left == 0]
                    m[ly, lx] = 2
                    first = ~((m[ly - 1, lx] == 2) | (m[ly, lx - 1] == 2) | (m[ly - 1, lx - 1] == 2) | (m[ly - 1, lx + 1] == 2))
                    m[ly, lx] = 0
                    m[ly[first], lx[first]] = 1
                on = m[ys, xs] == 1
                ys, xs = ys[on], xs[on]
        if len(ys) == before:
            return np.stack([ys, xs], 1)


def _half_widths(packed: np.ndarray, w: int, at: np.ndarray) -> np.ndarray:
    """How far each centre point is from the edge of its ink, from the mask with its rows packed into bits."""
    out = np.zeros(len(at))
    for a in range(0, len(packed), STRIP):
        here = np.flatnonzero((at[:, 0] >= a) & (at[:, 0] < a + STRIP))
        if len(here):
            top = max(0, a - REACH)
            rows = np.unpackbits(packed[top: a + STRIP + REACH], axis=1, count=w).view(bool)
            out[here] = _strip_widths(rows, at[here] - (top, 0))
    return out


def _strip_widths(mask: np.ndarray, at: np.ndarray) -> np.ndarray:
    h, w = mask.shape
    cols = np.arange(w, dtype=np.int16)
    left = np.maximum.accumulate(np.where(mask, -REACH, cols), axis=1)
    right = np.minimum.accumulate(np.where(mask, w + REACH, cols)[:, ::-1], axis=1)[:, ::-1]
    across = np.minimum(np.minimum(cols - left, right - cols), REACH).astype(np.int8)
    ys, xs = at[:, 0], at[:, 1]
    best = across[ys, xs].astype(np.int64) ** 2
    for d in range(1, REACH):
        if d * d > best.max():
            break
        for yy in (ys - d, ys + d):
            inside = (yy >= 0) & (yy < h)
            side = np.where(inside, across[np.clip(yy, 0, h - 1), xs], 0).astype(np.int64)
            best = np.minimum(best, d * d + side ** 2)
    return np.sqrt(best)


def _paths(at: np.ndarray) -> tuple[list[list], dict]:
    """The centre lines as paths between ends and junctions, and how many ways lead out of each point."""
    pts = set(map(tuple, at.tolist()))
    near: dict = {}
    for y, x in pts:
        out = []
        for dy, dx in _N8:
            n = (y + dy, x + dx)
            if n in pts and not (dy and dx and ((y + dy, x) in pts or (y, x + dx) in pts)):     # a corner is one step, not two
                out.append(n)
        near[(y, x)] = out
    nodes = [q for q in pts if len(near[q]) != 2]
    stop, seen, used, paths = set(nodes), set(), set(), []
    for q in nodes:
        if not near[q]:
            paths.append([q])
            used.add(q)
        for n in near[q]:
            if (q, n) in seen:
                continue
            path = [q, n]
            while path[-1] not in stop:
                path.append(next(z for z in near[path[-1]] if z != path[-2]))
            seen.update(((q, n), (path[-1], path[-2])))
            paths.append(path)
            used.update(path)
    for q in pts:                                   # loops with no end at all
        if q in used:
            continue
        path = [q]
        used.add(q)
        while True:
            n = next((z for z in near[path[-1]] if z not in used), None)
            if n is None:
                break
            path.append(n)
            used.add(n)
        paths.append(path + [q])
    return paths, {q: len(v) for q, v in near.items()}


def _heading(path: list, end: int, reach: int) -> tuple[float, float]:
    a = path if end == 0 else path[::-1]
    b = a[min(len(a) - 1, reach)]
    dy, dx = b[0] - a[0][0], b[1] - a[0][1]
    n = math.hypot(dy, dx) or 1.0
    return dy / n, dx / n


def _by_colour(q: list, seen) -> list[list]:
    """A path that changes colour along the way is two pens touching: cut it where the colour changes."""
    if len(q) < 24:
        return [q]
    ys, xs = np.array(q).T - 1
    c, n = seen(ys, xs), len(q)
    a, b = np.median(c[: n // 3], 0), np.median(c[-(n // 3):], 0)
    if np.abs(a - b).max() <= NEAR:
        return [q]
    is_b = np.abs(c - b).sum(1) < np.abs(c - a).sum(1)
    wrong = np.cumsum(is_b) + (~is_b).sum() - np.cumsum(~is_b)
    k = int(np.clip(wrong.argmin(), 2, n - 3))
    return [q[: k + 1], q[k:]]


def _join(paths: list[dict], hub: dict) -> list[dict]:
    """At each junction, the two paths that carry straight on in one colour are one stroke."""
    while True:
        meet = defaultdict(list)
        for i, p in enumerate(paths):
            if p["q"][0] != p["q"][-1]:
                meet[hub.get(p["q"][0], p["q"][0])].append((i, 0))
                meet[hub.get(p["q"][-1], p["q"][-1])].append((i, 1))
        gone, new = set(), []
        for ends in meet.values():
            best = None
            for k, (i, e) in enumerate(ends):
                for j, f in ends[k + 1:]:
                    if i == j or i in gone or j in gone or np.abs(paths[i]["rgb"] - paths[j]["rgb"]).max() > NEAR:
                        continue
                    reach = max(6, round(3 * max(paths[i]["r"], paths[j]["r"])))
                    a, b = _heading(paths[i]["q"], e, reach), _heading(paths[j]["q"], f, reach)
                    straight = a[0] * b[0] + a[1] * b[1]
                    if straight < -0.5 and (best is None or straight < best[0]):
                        best = (straight, i, e, j, f)
            if best:
                _, i, e, j, f = best
                a, b = paths[i], paths[j]
                qa, qb = a["q"] if e else a["q"][::-1], b["q"][::-1] if f else b["q"]
                big = a if len(qa) >= len(qb) else b
                new.append({"q": qa + qb[1:], "rgb": big["rgb"], "r": big["r"], "a": big["a"]})
                gone.update((i, j))
        if not new:
            return paths
        paths = [p for i, p in enumerate(paths) if i not in gone] + new


def _fewer(p: np.ndarray, tol: float) -> np.ndarray:
    """Drop the points that sit on the line between their neighbours (Ramer-Douglas-Peucker)."""
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    todo = [(0, len(p) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        d, v = p[b] - p[a], p[a + 1:b] - p[a]
        n = math.hypot(*d)
        off = np.abs(d[0] * v[:, 1] - d[1] * v[:, 0]) / n if n > 1e-6 else np.hypot(v[:, 0], v[:, 1])
        k = int(off.argmax())
        if off[k] > tol:
            keep[a + 1 + k] = True
            todo += [(a, a + 1 + k), (a + 1 + k, b)]
    return p[keep]


def _layer(packed: np.ndarray, w: int, rgba) -> list[dict]:
    """`packed` is the mask with its rows packed into bits, one pixel bigger than the picture on every side (`w` wide)."""
    at = _thin(np.unpackbits(packed, axis=1, count=w))
    if not len(at):
        return []
    at = at[np.lexsort((at[:, 1], at[:, 0]))].astype(np.int64)
    flat = at[:, 0] * w + at[:, 1]
    ink = np.zeros((len(at), 4), np.uint8)          # the picture itself is only needed along the centre lines
    for a in range(0, len(packed) - 2, STRIP):
        lo, hi = np.searchsorted(flat, [(a + 1) * w, (a + 1 + STRIP) * w])
        if hi > lo:
            ink[lo:hi] = rgba[a: a + STRIP][at[lo:hi, 0] - 1 - a, at[lo:hi, 1] - 1]

    def there(ys, xs):
        return ink[np.searchsorted(flat, (ys + 1) * w + xs + 1)]

    def seen(ys, xs):                               # the colour as it looks on paper
        c = there(ys, xs).astype(np.float32)
        return 255 - (255 - c[:, :3]) * c[:, 3:] / 255
    half = dict(zip(map(tuple, at.tolist()), _half_widths(packed, w, at).tolist()))
    raw, ways = _paths(at)
    hub: dict = {}                                  # where thick lines cross, thinning leaves two junctions and a short bridge
    top = lambda z: z if hub.get(z, z) == z else top(hub[z])
    twins = defaultdict(int)                        # two short ways between the same junctions are a small loop, not a bridge
    for q in raw:
        twins[frozenset((q[0], q[-1]))] += 1
    for q in raw:
        if ways[q[0]] > 2 and ways[q[-1]] > 2 and q[0] != q[-1] and twins[frozenset((q[0], q[-1]))] == 1 and len(q) < 1 + 1.2 * max(half[q[0]], half[q[-1]]):
            hub[top(q[0])] = top(q[-1])
            q.clear()
    hub = {z: top(z) for z in list(hub)}
    paths = []
    for q in (part for q in raw if q for part in _by_colour(q, seen)):
        r = float(np.median([half[z] for z in q]))
        loose = (ways[q[0]] > 2) != (ways[q[-1]] > 2)
        if loose and len(q) + half[q[-1] if ways[q[0]] > 2 else q[0]] < 1.5 + 1.25 * half[q[0] if ways[q[0]] > 2 else q[-1]] + 1:
            continue                                # a whisker the thinning left at the side of a thick line
        inner = q[len(q) // 5: max(len(q) // 5 + 1, len(q) - len(q) // 5)]
        ys, xs = np.array(inner).T - 1
        paths.append({"q": q, "r": r, "rgb": np.median(seen(ys, xs), 0), "a": float(np.median(there(ys, xs)[:, 3]))})
    out = []
    paths = _join(paths, hub)
    for p in list(paths):                           # a filled-in loop or a blot on a thin line: a short thick stroke over it
        h = np.array([half[z] for z in p["q"]])
        fat = h > max(1.6 * p["r"], p["r"] + 1.2)
        edges = np.flatnonzero(np.diff(np.concatenate([[0], fat.astype(np.int8), [0]])))
        for a, b in zip(edges[::2], edges[1::2]):
            top = h[a:b].max()
            at_top = a + np.flatnonzero(h[a:b] >= 0.85 * top)
            paths.append({**p, "q": p["q"][at_top[0]: at_top[-1] + 1], "r": float(top)})
    for p in paths:
        v = np.array(p["q"], float) - 1
        closed = len(v) > 3 and p["q"][0] == p["q"][-1]
        for _ in range(2 if len(v) < 12 * p["r"] else min(6, 2 + int(p["r"]))):    # the staircase of pixels becomes a smooth line; ends stay put
            if len(v) > 4:
                mid = (v[:-2] + 2 * v[1:-1] + v[2:]) / 4
                if closed:
                    v[0] = v[-1] = (v[-2] + 2 * v[0] + v[1]) / 4
                v[1:-1] = mid
        v = _fewer(v, max(0.3, 0.12 * p["r"]))
        out.append({"pts": [[float(x) + 0.5, float(y) + 0.5] for y, x in v], "w": max(1.0, 2 * p["r"] - 0.25), "rgb": p["rgb"], "n": len(p["q"]), "a": p["a"]})
    return out


def _darkest(a: np.ndarray, r: int, pick=np.maximum) -> np.ndarray:
    """The darkest ink (or with np.minimum the faintest) within r pixels of each pixel."""
    for axis in (0, 1):
        m = np.moveaxis(a, axis, 0)
        for _ in range(r):
            n = m.copy()
            pick(n[1:], m[:-1], out=n[1:])
            pick(n[:-1], m[1:], out=n[:-1])
            m = n
        a = np.moveaxis(m, 0, axis)
    return a


def trace(rgba) -> list[dict] | None:
    """Strokes in a transparent picture: {"pts": [[x, y]...], "w", "c": "#rrggbb", "k": "pen" | "hl"}, in its pixels.
    None when it is not handwriting (a photo or a filled drawing). The picture is an array, or anything with a shape that
    gives an array for rgba[a:b], so a big one never has to be in memory whole."""
    h, w = rgba.shape[:2]
    mask, covered, rim = np.zeros((h + 2, (w + 9) // 8), np.uint8), 0, 8      # a bit a pixel
    for a in range(0, h, STRIP):
        top, n = max(0, a - rim), min(STRIP, h - a)
        alpha = rgba[top: a + n + rim][..., 3].copy()
        covered += int((alpha[a - top: a - top + n] >= FAINT).sum())
        if covered > FULL * h * w:
            return None
        # the edge of a stroke is where it falls to half of its own darkness: pale ink keeps its width, small loops stay open
        ink = (alpha >= FAINT) & (alpha >= EDGE * _darkest(alpha, 6))
        ink &= alpha >= DIP * _darkest(_darkest(alpha, 2), 2, np.minimum)  # a dip with ink all round is a nearly filled loop
        mask[a + 1: a + 1 + n] = np.packbits(np.pad(ink[a - top: a - top + n], ((0, 0), (1, 1))), axis=1)
    if not mask.any():
        return []
    got = _layer(mask, w + 2, rgba)
    usual = float(np.median([s["w"] for s in got])) if got else 0.0
    for s in got:
        if s["a"] < SOLID and s["w"] > max(3 * usual, 10):
            s["k"] = "hl"
    pens: list[np.ndarray] = []                     # one pen, one colour: shades within a step of each other are the same
    for s in sorted(got, key=lambda s: -s["n"]):
        c = next((p for p in pens if np.abs(p - s["rgb"]).max() <= 14), None)
        if c is None:
            pens.append(c := s["rgb"])
        rgb = c
        if s.get("k") == "hl":                      # the board draws a highlighter at 30%, so store the colour it is mixed from
            rgb = np.clip(255 - (255 - c) / 0.3, 0, 255)
        s["c"] = "#%02x%02x%02x" % tuple(int(round(v)) for v in rgb)
    return [{"pts": s["pts"], "w": s["w"], "c": s["c"], "k": s.get("k", "pen")} for s in got]
