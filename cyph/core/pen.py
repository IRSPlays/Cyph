"""Pen-to-PC live ink recognition and graph plotting."""
from __future__ import annotations

from collections import deque
import io
import json
import threading
import time
from PIL import Image, ImageDraw

from .graphs import plot_svg
from .study import StudyError, parse_json

PEN_PROMPT = """Read this handwritten math, physics, or chemistry note/equation from the student's iPad.
Reply with ONE JSON object:
{"text": clean transcription in plain text/markdown,
 "latex": LaTeX expression if mathematical (or ""),
 "graph": optional plottable y = f(x) expression e.g. "x**2 - 4" (or "")}"""


class PenRelay:
    """Recognises handwritten pen strokes for PC and keeps a short ring buffer of recent clips."""

    def __init__(self, svc):
        self.svc = svc
        self._lock = threading.Lock()
        self._recent: deque[dict] = deque(maxlen=25)

    def _render(self, strokes: list[dict], w: int = 1000, h: int = 700) -> bytes:
        im = Image.new("RGB", (w, h), (251, 251, 249))
        draw = ImageDraw.Draw(im)
        for st in strokes:
            pts = st.get("pts") or []
            if len(pts) >= 2:
                draw.line([(float(p[0]), float(p[1])) for p in pts], fill=(29, 42, 107), width=max(2, round(float(st.get("w", 3)))))
            elif len(pts) == 1:
                x, y = float(pts[0][0]), float(pts[0][1])
                draw.ellipse([x - 2, y - 2, x + 2, y + 2], fill=(29, 42, 107))
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return buf.getvalue()

    def recognise(self, strokes: list[dict], device: str = "iPad") -> dict:
        if not strokes:
            raise StudyError("write something first")
        png = self._render(strokes)
        raw = self.svc.ai.generate("", PEN_PROMPT, [{"mime": "image/png", "data": png}])
        got = parse_json(raw)
        text = str((got.get("text") if isinstance(got, dict) else None) or raw or "").strip()
        latex = str(got.get("latex") or "").strip() if isinstance(got, dict) else ""
        graph = str(got.get("graph") or "").strip() if isinstance(got, dict) else ""
        svg = ""
        if graph:
            try:
                svg = plot_svg(graph)
            except Exception:
                svg = ""
        rec = {"text": text, "latex": latex, "graph": graph, "svg": svg, "device": device, "at": time.time()}
        with self._lock:
            self._recent.appendleft(rec)
        return rec

    def recent(self) -> list[dict]:
        with self._lock:
            return list(self._recent)
