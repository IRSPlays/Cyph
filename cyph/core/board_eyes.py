"""What Cyph sees of a board. A whole board shrunk onto one picture is unreadable, so he gets close-ups: a big board is
cut into parts where there is space, and in each part the writing is grouped into pieces with a tag, so he can say which
piece he means. Geometry and drawing only: no AI and no database."""
from __future__ import annotations

import io
import threading
from dataclasses import dataclass, field

from PIL import Image, ImageDraw, ImageFont

from .boards import ink_rgb

PART_W, PART_H = 1500.0, 1150.0       # the most board one picture shows: 30-unit handwriting stays about 25 pixels tall
MOST = 12                             # parts of one board; a bigger board gets bigger parts
BIG = 110.0                           # a longer stroke is a line, a curve or a frame, not a letter
GAP_X, GAP_Y = 44.0, 2.0              # writing this close is one piece
SPECK = 14.0                          # a dot or a dash on its own gets no tag
SIDE = 1400                           # pixels, longest side
TAG = (214, 0, 170)                   # a colour he does not write in
_DRAWING = threading.Lock()           # one picture is drawn at a time: the server has little memory

Box = tuple[float, float, float, float]


@dataclass
class Piece:
    ids: list[str]
    box: Box
    text: str = ""                    # what a typed box says


@dataclass
class Part:
    ids: list[str]
    box: Box
    items: list[dict] = field(default_factory=list, repr=False)


def box_of(it: dict) -> Box:
    x, y = float(it.get("x") or 0), float(it.get("y") or 0)
    pts = (it.get("data") or {}).get("pts") if it.get("kind") == "stroke" else None
    if pts:
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        return x + min(xs), y + min(ys), x + max(xs), y + max(ys)
    return x, y, x + float(it.get("w") or 0), y + float(it.get("h") or 0)


def union(boxes) -> Box:
    b = list(boxes)
    return min(v[0] for v in b), min(v[1] for v in b), max(v[2] for v in b), max(v[3] for v in b)


def _long(b: Box) -> float:
    return max(b[2] - b[0], b[3] - b[1])


def _near(boxes: list[Box], gx: float, gy: float) -> list[list[int]]:
    """Groups of boxes that touch when each is grown by gx and gy."""
    up = list(range(len(boxes)))

    def top(a):
        while up[a] != a:
            up[a] = up[up[a]]
            a = up[a]
        return a
    live: list[int] = []
    for a in sorted(range(len(boxes)), key=lambda i: boxes[i][0]):
        b = boxes[a]
        live = [i for i in live if boxes[i][2] + gx >= b[0]]
        for i in live:
            if boxes[i][1] - gy <= b[3] and b[1] - gy <= boxes[i][3]:
                up[top(a)] = top(i)
        live.append(a)
    out: dict[int, list[int]] = {}
    for i in range(len(boxes)):
        out.setdefault(top(i), []).append(i)
    return list(out.values())


def pieces(items: list[dict]) -> list[Piece]:
    """The writing, a line or a label at a time, top to bottom. Lines, curves and stray dots are not pieces."""
    ink, got, lines = [], [], []
    for it in items:
        b = box_of(it)
        if it.get("kind") != "stroke":
            got.append(Piece([it["id"]], b, str((it.get("data") or {}).get("text") or "")))
        elif _long(b) < BIG:
            ink.append((it["id"], b))
    for g in _near([b for _, b in ink], GAP_X, GAP_Y):
        b = union(ink[i][1] for i in g)
        if _long(b) >= SPECK:
            lines.append(Piece([ink[i][0] for i in g], b))
    got += _fractions(lines)
    return sorted(got, key=lambda p: (round(p.box[1] / 40), p.box[0]))


def _fractions(lines: list[Piece]) -> list[Piece]:
    """The bottom of a fraction is a digit or two on its own just under the line; alone it would be read as a stray number."""
    out = sorted(lines, key=lambda p: p.box[2] - p.box[0], reverse=True)
    for p in sorted(lines, key=lambda p: p.box[2] - p.box[0]):
        x0, y0, x1, y1 = p.box
        if x1 - x0 > 60 or y1 - y0 > 60:
            continue
        over = [q for q in out if q is not p and q.box[2] - q.box[0] > 1.5 * (x1 - x0) and q.box[0] - 5 <= (x0 + x1) / 2 <= q.box[2] + 5
                and -0.6 * (y1 - y0) <= y0 - q.box[3] <= 18 and q.box[1] < y0]
        if over:
            q = min(over, key=lambda q: abs(y0 - q.box[3]))
            q.ids, q.box = q.ids + p.ids, union((q.box, p.box))
            out.remove(p)
    return out


def _cut(rows: list[tuple[dict, Box]], w: float, h: float) -> list[list[tuple[dict, Box]]]:
    """Splits at the widest empty strip until every part fits."""
    todo, out = [rows], []
    while todo:
        part = todo.pop()
        u = union(b for _, b in part)
        over = [(u[2] - u[0]) / w, (u[3] - u[1]) / h]
        if len(part) < 2 or max(over) <= 1:
            out.append(part)
            continue
        best = None                                   # (width of the gap, axis, where)
        for ax in (0, 1):
            if over[ax] <= 1 and over[1 - ax] > 1.6:
                continue                              # cutting this way would not help yet
            edge = None
            for b in sorted((b for _, b in part), key=lambda b: b[ax]):
                if edge is not None and b[ax] - edge > 30 and (best is None or b[ax] - edge > best[0]):
                    best = (b[ax] - edge, ax, (b[ax] + edge) / 2)
                edge = b[ax + 2] if edge is None else max(edge, b[ax + 2])
        if best is None:                              # no space anywhere: down the middle
            ax = 0 if over[0] >= over[1] else 1
            best = (0, ax, (u[ax] + u[ax + 2]) / 2)
        _, ax, at = best
        a = [r for r in part if (r[1][ax] + r[1][ax + 2]) / 2 < at]
        b = [r for r in part if (r[1][ax] + r[1][ax + 2]) / 2 >= at]
        if not a or not b:
            out.append(part)
        else:
            todo += [a, b]
    return out


def sections(items: list[dict], most: int = MOST) -> list[Part]:
    """The board in parts that can each be read in one picture, in reading order. Every item is in exactly one part."""
    rows = [(it, box_of(it)) for it in items]
    if not rows:
        return []
    small = [r for r in rows if _long(r[1]) < 600 or r[0].get("kind") != "stroke"] or rows      # a big picture is work; a long line is an axis or a divider
    small_ids = {id(r[0]) for r in small}
    w, h = PART_W, PART_H
    while True:
        parts = _cut(small, w, h)
        boxes = [union(b for _, b in p) for p in parts]
        i = 0
        while i < len(parts):                         # two scraps that fit in one picture are one part
            j = next((j for j in range(i + 1, len(parts)) if (lambda u: u[2] - u[0] <= w and u[3] - u[1] <= h)(union((boxes[i], boxes[j])))), None)
            if j is None:
                i += 1
                continue
            parts[i] = parts[i] + parts.pop(j)
            boxes[i] = union((boxes[i], boxes.pop(j)))
            i = 0
        if len(parts) <= most:
            break
        w, h = w * 1.2, h * 1.2
    out = [Part([it["id"] for it, _ in p], b, [it for it, _ in p]) for p, b in zip(parts, boxes)]
    for it, b in rows:                                # a long line belongs to the part its middle is nearest to
        if id(it) in small_ids:
            continue
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        p = min(out, key=lambda p: max(p.box[0] - cx, cx - p.box[2], 0) + max(p.box[1] - cy, cy - p.box[3], 0))
        p.ids.append(it["id"])
        p.items.append(it)
    return sorted(out, key=lambda p: (round(p.box[1] / 900), p.box[0]))


def picture(items: list[dict], view: Box, side: int = SIDE, tags=(), files=None, fmt: str = "PNG") -> bytes:
    """This view of the board, close up and smooth. `files(file_id)` gives a picture's bytes; `tags` are (name, box)."""
    vw, vh = max(view[2] - view[0], 40.0), max(view[3] - view[1], 40.0)
    k, pad, S = min(side / vw, side / vh, 2.5), 24, 2
    W, H = round(vw * k) + 2 * pad, round(vh * k) + 2 * pad
    K = k * S

    def at(x, y):
        return S * pad + (x - view[0]) * K, S * pad + (y - view[1]) * K
    with _DRAWING:
        im = Image.new("RGB", (W * S, H * S), "white")
        d = ImageDraw.Draw(im)
        font = ImageFont.load_default(max(12, round(14 * K)))
        m = pad / k

        def order(it):                                # pictures at the back, then highlighter, boxes, ink
            return {"stroke": 1 if (it.get("data") or {}).get("k") == "hl" else 3}.get(it.get("kind"), 0 if (it.get("data") or {}).get("file_id") else 2)
        for it in sorted(items, key=order):
            b, data = box_of(it), it.get("data") or {}
            if b[2] < view[0] - m or b[0] > view[2] + m or b[3] < view[1] - m or b[1] > view[3] + m:
                continue
            if it.get("kind") != "stroke":
                x0, y0 = at(b[0], b[1])
                x1, y1 = at(max(b[2], b[0] + 20), max(b[3], b[1] + 20))
                if not _paste(im, data.get("file_id"), files, (x0, y0, x1, y1)):
                    d.rectangle((x0, y0, x1, y1), fill=(250, 245, 205) if it.get("kind") == "sticky" else None, outline=(150, 150, 150), width=S)
                    if data.get("text"):
                        d.multiline_text((x0 + 6 * S, y0 + 6 * S), str(data["text"])[:400], fill=(28, 28, 30), font=font)
                continue
            pts = [at(b0 + float(it["x"]), b1 + float(it["y"])) for b0, b1 in (p[:2] for p in data.get("pts") or [])]
            if not pts:
                continue
            w, c = max(S, round(float(data.get("w") or 3) * K)), ink_rgb(data.get("c"))
            if data.get("k") == "hl":
                c = tuple(255 - round((255 - v) * 0.3) for v in c)
            if len(pts) > 1:
                d.line(pts, fill=c, width=w, joint="curve")
            for x, y in (pts[0], pts[-1]):
                d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=c)
        im = im.resize((W, H), Image.LANCZOS)
        if tags:
            d, font = ImageDraw.Draw(im), ImageFont.load_default(15)
            for name, b in tags:
                x0, y0, x1, y1 = (pad + (v - view[i % 2]) * k + (-3 if i < 2 else 3) for i, v in enumerate(b))
                d.rectangle((x0, y0, x1, y1), outline=TAG, width=1)
                d.rectangle((x0, y0 - 17, x0 + d.textlength(name, font=font) + 6, y0), fill=TAG)
                d.text((x0 + 3, y0 - 17), name, fill="white", font=font)
        buf = io.BytesIO()
        im.save(buf, fmt, **({"quality": 85} if fmt == "JPEG" else {}))
        return buf.getvalue()


def _paste(im: Image.Image, fid, files, box) -> bool:
    data = files(str(fid)) if fid and files else None
    if not data:
        return False
    try:
        with Image.open(io.BytesIO(data)) as src:
            w, h = max(1, round(box[2] - box[0])), max(1, round(box[3] - box[1]))
            src.draft("RGB", (min(w, im.width), min(h, im.height)))
            src.thumbnail((min(w, 2 * im.width), min(h, 2 * im.height)))
            pic = src.convert("RGBA")
        # only the part in view is made full size
        x0, y0 = max(0, round(-box[0])), max(0, round(-box[1]))
        x1, y1 = min(w, round(im.width - box[0])), min(h, round(im.height - box[1]))
        if x1 <= x0 or y1 <= y0:
            return True
        fx, fy = pic.width / w, pic.height / h
        pic = pic.resize((x1 - x0, y1 - y0), Image.BILINEAR, box=(x0 * fx, y0 * fy, x1 * fx, y1 * fy))
        im.paste(pic, (round(box[0]) + x0, round(box[1]) + y0), pic)
        return True
    except Exception:
        return False
