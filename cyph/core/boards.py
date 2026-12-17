"""Rich Freeform Board operations: batch item updates, layout, and board snapshot rendering."""
from __future__ import annotations

import io
from PIL import Image, ImageDraw

from .study import StudyError, generate_fast, parse_json

# the palette's colours as they look on the light board (Ink.tsx PAPER)
PAPER = {"#e8e4d8": "#1d2a6b", "#5dff7a": "#1f8a3a", "#d9984a": "#b8641a", "#f08a73": "#c0392b", "#5b9fb8": "#2a6f93", "#b79df0": "#6a4bb5"}
READ_SYSTEM = "You copy out a student's handwriting exactly. You never solve, correct, explain or add anything."
READ_PROMPT = """Type out the handwriting in this picture, line by line, in the order it is read.
Keep his words, spelling, numbers and symbols as written. Write maths in plain text with real symbols: \u03b8 \u03c0 \u221a \u00b0 \u00d7 \u00b2, fractions as a/b.
Do not use LaTeX or markdown. Reply with ONE JSON object: {"text": the typed text with \\n between lines, or "" if nothing is readable}"""


def ink_rgb(c) -> tuple[int, int, int]:
    h = PAPER.get(str(c or ""), str(c or "")).lstrip("#")
    try:
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        return 29, 42, 107


def ink_png(strokes: list[dict], side: int = 1600) -> bytes:
    """Only these strokes, close up, on white."""
    pad = 24
    x0, y0 = min(s["x"] for s in strokes), min(s["y"] for s in strokes)
    x1 = max(s["x"] + p[0] for s in strokes for p in s["data"]["pts"])
    y1 = max(s["y"] + p[1] for s in strokes for p in s["data"]["pts"])
    k = min(side / max(x1 - x0, 1), side / max(y1 - y0, 1), 3.0)
    im = Image.new("RGB", (round((x1 - x0) * k) + 2 * pad, round((y1 - y0) * k) + 2 * pad), "white")
    d = ImageDraw.Draw(im)
    for s in sorted(strokes, key=lambda s: s["data"].get("k") != "hl"):
        pts = [(pad + (s["x"] + p[0] - x0) * k, pad + (s["y"] + p[1] - y0) * k) for p in s["data"]["pts"]]
        w, c = max(2, round(float(s["data"].get("w") or 3) * k)), ink_rgb(s["data"].get("c"))
        if s["data"].get("k") == "hl":
            c = tuple(255 - round((255 - v) * 0.3) for v in c)
        if len(pts) > 1:
            d.line(pts, fill=c, width=w, joint="curve")
        for x, y in (pts[0], pts[-1]):
            d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=c)
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


class BoardService:
    """High-level operations over StudyStore's boards and board_items tables."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def batch_items(self, bid: str, upserts: list[dict] | None = None, deletes: list[str] | None = None, light: bool = False) -> dict:
        n = self.st.put_items(bid, upserts or [], deletes or [])
        self.svc.changed("study")
        out = {"upserted": n, "deleted": len(deletes or [])}
        return out if light else {"board": self.st.board(bid), **out}

    def read_ink(self, bid: str, ids: list[str]) -> dict:
        """The words in the strokes he circled. The board is not changed: the app swaps the ink for a text box, so undo works."""
        want = set(ids)
        got = [it for it in self.st.board(bid)["items"] if it["id"] in want and it["kind"] == "stroke" and (it["data"].get("pts"))]
        if not got:
            raise StudyError("There's no handwriting in that circle.")
        raw = generate_fast(self.svc.ai, "", READ_SYSTEM, READ_PROMPT, [{"mime": "image/png", "data": ink_png(got)}])
        parsed = parse_json(raw)
        text = str(parsed.get("text") or "").strip() if isinstance(parsed, dict) else ""
        if not text:
            raise StudyError("I couldn't read that. Try circling a smaller bit.")
        return {"text": text[:8000]}

    def snapshot_png(self, bid: str, width: int = 1200, height: int = 900) -> bytes:
        """Render a clean overview PNG of a board's items for Cyph vision."""
        bd = self.st.board(bid)
        im = Image.new("RGB", (width, height), (251, 251, 249))
        draw = ImageDraw.Draw(im)
        items = bd.get("items") or []
        if not items:
            buf = io.BytesIO()
            im.save(buf, "PNG")
            return buf.getvalue()
        min_x = min(float(it.get("x", 0)) for it in items)
        min_y = min(float(it.get("y", 0)) for it in items)
        max_x = max(float(it.get("x", 0)) + max(40.0, float(it.get("w", 0))) for it in items)
        max_y = max(float(it.get("y", 0)) + max(40.0, float(it.get("h", 0))) for it in items)
        span_x = max(200.0, max_x - min_x)
        span_y = max(200.0, max_y - min_y)
        pad = 32.0
        scale = min((width - 2 * pad) / span_x, (height - 2 * pad) / span_y)

        def tx(x: float, y: float) -> tuple[int, int]:
            return round(pad + (x - min_x) * scale), round(pad + (y - min_y) * scale)

        for it in items:
            kind = it["kind"]
            x, y, w, h = float(it["x"]), float(it["y"]), float(it["w"]), float(it["h"])
            d = it.get("data") or {}
            x0, y0 = tx(x, y)
            x1, y1 = tx(x + max(20, w), y + max(20, h))
            if kind == "sticky":
                draw.rectangle([x0, y0, x1, y1], fill=(243, 236, 178), outline=(180, 170, 110), width=2)
                if d.get("text"):
                    draw.text((x0 + 8, y0 + 8), str(d["text"])[:120], fill=(30, 30, 30))
            elif kind in ("text", "shape", "pdf_page", "image"):
                draw.rectangle([x0, y0, x1, y1], outline=(140, 150, 140), width=2)
                if d.get("text"):
                    draw.text((x0 + 6, y0 + 6), str(d["text"])[:120], fill=(28, 28, 30))
            elif kind == "stroke":
                pts = d.get("pts") or []
                if len(pts) >= 2:
                    mapped = [tx(x + float(p[0]), y + float(p[1])) for p in pts]
                    draw.line(mapped, fill=ink_rgb(d.get("c")), width=max(2, round(float(d.get("w", 3)) * scale)))
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return buf.getvalue()
