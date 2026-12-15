"""A board exported from Apple Freeform, back into things he can edit. Freeform flattens handwriting into transparent
pictures, so those are traced into pen strokes (ink_trace); a photo or a filled shape becomes its own picture, and typed
text becomes text boxes. The board is sized so his writing is the board's normal pen width."""
from __future__ import annotations

import io
import math

import numpy as np
import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from PIL import Image

from .flow_import import EMPTY, LOCKED, PDFIUM_LOCK, UNREADABLE
from .ink_trace import trace
from .pdf_layout import BOARD_W, MAX_PAGES, PAGE_GAP, _page, merge_boxes, paragraphs
from .study import StudyError

PEN = 3.0                 # the board's normal pen
MAX_SCALE = 12.0          # board units to a point, at most
MAX_PIXELS = 40_000_000   # one picture is never drawn bigger than this
MAX_PIC_PIXELS = 12_000_000     # one that stays a picture is held whole, so less
INK_SCALE = 18.0          # pixels to a point for tracing, at most
PIC_SCALE = 4.0
MAX_SHAPES = 60           # pictures made from a page's drawn shapes; more than this and near ones are joined
_CLEAR = (255, 255, 255, 0)


def _open(data: bytes):
    if not data or data[:5] != b"%PDF-":
        raise StudyError(UNREADABLE)
    try:
        doc = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as e:
        raise StudyError(LOCKED if b"/Encrypt" in data else UNREADABLE) from e
    if len(doc) == 0:
        doc.close()
        raise StudyError(EMPTY)
    return doc


def is_freeform(data: bytes) -> bool:
    """Made by Freeform, or re-saved by another app and still only see-through ink with no text."""
    with PDFIUM_LOCK:
        doc = _open(data)
        try:
            if "freeform" in (doc.get_metadata_dict().get("Creator") or "").lower():
                return True
            page = doc[0]
            try:
                tp = page.get_textpage()
                n = tp.count_chars()
                tp.close()
                kinds = [o.type for o in page.get_objects(max_depth=1)]
                # Freeform's ink is pictures; a page drawn mostly in lines is another app's handwriting
                if n or kinds.count(pdfium_c.FPDF_PAGEOBJ_IMAGE) * 2 < max(1, len(kinds)):
                    return False
                return 0 < (_draw(page, None, 1.0)[..., 3] > 0).mean() < 0.5
            finally:
                page.close()
        finally:
            doc.close()


def _draw(page, box, scale: float) -> np.ndarray:
    """RGBA pixels of `box` (points from the top-left; None is the whole page), with nothing where the page is empty."""
    w, h = page.get_size()
    crop = (0, 0, 0, 0) if box is None else (box[0], h - box[3], w - box[2], box[1])
    return _pixels(page, scale, crop)


def _pixels(page, scale: float, crop) -> np.ndarray:
    bm = page.render(scale=scale, crop=crop, fill_color=_CLEAR, rev_byteorder=True)
    try:
        return bm.to_numpy().copy()
    finally:
        bm.close()


class _Alone:
    """Only these objects of the page, drawn by themselves: a picture under or over them never mixes in. Rows are drawn
    when they are asked for (`it[a:b]`), so a big picture is never in memory whole."""

    def __init__(self, data: bytes, pi: int, keep: set[int], box, scale: float):
        self.scale = scale
        with PDFIUM_LOCK:
            self.doc = pdfium.PdfDocument(data)
            self.page = self.doc[pi]
            for i, o in enumerate(list(self.page.get_objects(max_depth=1))):
                if i not in keep:
                    self.page.remove_obj(o)
            self.page.gen_content()
            w, h = self.page.get_size()
        self.full = math.ceil(h * scale)
        self.left, self.low, self.right, self.top = (math.ceil(c * scale) for c in (box[0], h - box[3], w - box[2], box[1]))
        self.shape = (self.full - self.top - self.low, math.ceil(w * scale) - self.left - self.right, 4)

    def __getitem__(self, rows: slice) -> np.ndarray:
        a, b, _ = rows.indices(self.shape[0])
        edges = (self.left, self.full - self.top - b, self.right, self.top + a)
        with PDFIUM_LOCK:                               # pdfium rounds a crop up to whole pixels: half a pixel less lands on it
            return _pixels(self.page, self.scale, tuple(max(0.0, e - 0.5) / self.scale for e in edges))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        with PDFIUM_LOCK:
            self.page.close()
            self.doc.close()


def _picture(data: bytes, pi: int, keep: set[int], box, scale: float) -> np.ndarray:
    with _Alone(data, pi, keep, box, _fit(box, scale, MAX_PIC_PIXELS)) as it:
        return it[:]


def _png(px: np.ndarray) -> bytes:
    im = Image.fromarray(px)
    if px[..., 3].min() == 255:
        im = im.convert("RGB")
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def _fit(box, scale: float, most: int = MAX_PIXELS) -> float:
    return min(scale, (most / max(1.0, (box[2] - box[0]) * (box[3] - box[1]))) ** 0.5)


def _read(data: bytes, pi: int) -> dict:
    """One page in points: strokes, pictures and paragraphs, each where it sits on the page."""
    with PDFIUM_LOCK:
        doc = pdfium.PdfDocument(data)
        try:
            page = doc[pi]
            try:
                lines, _, w, h = _page(page)
                images, shapes = [], []
                for i, o in enumerate(page.get_objects(max_depth=1)):
                    l, b, r, t = o.get_pos()
                    box = (max(0.0, l), max(0.0, h - t), min(w, r), min(h, h - b))
                    if box[2] < box[0] or box[3] < box[1] or (box[2] - box[0] < 0.2 and box[3] - box[1] < 0.2):
                        continue                                                          # off the page, or nothing to see
                    if o.type == pdfium_c.FPDF_PAGEOBJ_IMAGE:
                        px = o.get_metadata().width
                        images.append((i, box, px / max(0.1, r - l)))
                    elif o.type in (pdfium_c.FPDF_PAGEOBJ_PATH, pdfium_c.FPDF_PAGEOBJ_SHADING, pdfium_c.FPDF_PAGEOBJ_FORM):
                        if (box[2] - box[0]) * (box[3] - box[1]) <= 0.85 * w * h:         # not the page's own background
                            shapes.append((i, box))
            finally:
                page.close()
        finally:
            doc.close()
    strokes, pics = [], []
    for i, box, native in images:
        scale = _fit(box, min(INK_SCALE, max(2.0, native * 2.5)))
        with _Alone(data, pi, {i}, box, scale) as it:  # slow, so it holds the lock only while it draws
            got = trace(it)
        if got is None:
            px = _picture(data, pi, {i}, box, min(PIC_SCALE, native))
            pics.append({"box": box, "png": _png(px), "clear": bool(px[..., 3].min() < 255)})
            continue
        x0, y0 = (math.ceil(c * scale) / scale for c in box[:2])         # pdfium starts a crop on a whole pixel
        for s in got:
            strokes.append({"c": s["c"], "k": s["k"], "w": s["w"] / scale,
                            "pts": [(x0 + x / scale, y0 + y / scale) for x, y in s["pts"]]})
    gap = 2
    groups = merge_boxes([b for _, b in shapes], gap=gap)     # shapes that touch are one drawing
    while len(groups) > MAX_SHAPES:
        gap *= 2
        groups = merge_boxes(groups, gap=gap)
    for m in groups:
        inside = {i for i, b in shapes if b[0] >= m[0] - 0.1 and b[1] >= m[1] - 0.1 and b[2] <= m[2] + 0.1 and b[3] <= m[3] + 0.1}
        box = (max(0.0, m[0] - 1), max(0.0, m[1] - 1), min(w, m[2] + 1), min(h, m[3] + 1))
        px = _picture(data, pi, inside, box, PIC_SCALE)
        if px[..., 3].any():
            pics.append({"box": box, "png": _png(px), "clear": bool(px[..., 3].min() < 255)})
    return {"w": w, "h": h, "strokes": strokes, "pics": pics, "text": paragraphs(lines)}


def freeform_items(data: bytes, limit: int = MAX_PAGES) -> dict:
    """Board items for a Freeform PDF, the same shape as pdf_layout.pdf_board_items."""
    with PDFIUM_LOCK:
        doc = _open(data)
        total = len(doc)
        doc.close()
    pages = [_read(data, i) for i in range(min(total, limit))]
    widths = [s["w"] for p in pages for s in p["strokes"] if s["k"] == "pen"]
    least = BOARD_W / max(p["w"] for p in pages)
    k = min(max(PEN / float(np.median(widths)), least), max(MAX_SCALE, least)) if widths else least
    items, top = [], 0.0
    for n, p in enumerate(pages, 1):
        for g in p["pics"]:
            b = g["box"]
            items.append({"kind": "image", "x": round(b[0] * k), "y": round(top + b[1] * k), "w": max(1, round((b[2] - b[0]) * k)), "h": max(1, round((b[3] - b[1]) * k)),
                          "data": {"page": n, "mime": "image/png", **({"clear": True} if g["clear"] else {})}, "png": g["png"]})
        for t in p["text"]:
            items.append({"kind": "text", "x": round(t["x0"] * k), "y": round(top + t["y0"] * k),
                          "w": round(max(t["x1"] - t["x0"], 4 * t["size"]) * k * 1.08 + 24), "h": round(max(t["y1"] - t["y0"], t["lines"] * t["size"] * 1.4) * k + 16),
                          "data": {"text": t["text"], "size": round(t["size"] * k), "bold": t["bold"], "page": n}})
        for s in p["strokes"]:
            xs, ys = [x * k for x, _ in s["pts"]], [top + y * k for _, y in s["pts"]]
            x0, y0 = round(min(xs), 1), round(min(ys), 1)
            items.append({"kind": "stroke", "x": x0, "y": y0, "w": round(max(8, max(xs) - x0), 1), "h": round(max(8, max(ys) - y0), 1),
                          "data": {"pts": [[round(max(0, x - x0), 1), round(max(0, y - y0), 1)] for x, y in zip(xs, ys)],
                                   "c": s["c"], "w": round(max(0.6, s["w"] * k), 1), "k": s["k"], "page": n}})
        top += p["h"] * k + PAGE_GAP
    return {"items": items, "pages": len(pages), "total": total}
