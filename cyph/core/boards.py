"""Rich Freeform Board operations: batch item updates, layout, and board snapshot rendering."""
from __future__ import annotations

import io
from PIL import Image, ImageDraw

from .study import StudyError


class BoardService:
    """High-level operations over StudyStore's boards and board_items tables."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def batch_items(self, bid: str, upserts: list[dict] | None = None, deletes: list[str] | None = None) -> dict:
        self.st.board(bid)
        for iid in deletes or []:
            self.st.remove_item(bid, iid)
        out = []
        for it in upserts or []:
            out.append(self.st.put_item(bid, it))
        self.svc.changed("study")
        return {"board": self.st.board(bid), "upserted": len(out), "deleted": len(deletes or [])}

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
                    draw.line(mapped, fill=(29, 42, 107), width=max(2, round(float(d.get("w", 3)) * scale)))
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return buf.getvalue()
