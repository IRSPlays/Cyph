"""A PDF onto a board the Freeform way. Each page's text becomes text boxes he can edit (headings stay big and bold),
each diagram, graph or photo becomes its own picture he can move and resize, and labels inside a diagram stay in its
picture. A scanned page (no text layer) comes in as one picture. Positions follow the page, pages stack downwards."""
from __future__ import annotations

import ctypes
import io

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

from .flow_import import EMPTY, LOCKED, PDFIUM_LOCK, UNREADABLE
from .study import StudyError

BOARD_W = 1000            # a page is this wide on the board (Freeform-like reading size)
PAGE_GAP = 120
MAX_PAGES = 60
RENDER = 3.0              # picture crops are drawn at 3x the PDF's size, so they stay sharp when he zooms in
MIN_FIG = 36              # a drawing smaller than this (points) is a rule or a bullet, not a diagram
FIG_GAP = 14              # drawings this close together are one diagram


def merge_boxes(boxes, gap=FIG_GAP):
    """Merge (x0, y0, x1, y1) boxes that overlap or sit within `gap` of each other, until none do."""
    out = [tuple(b) for b in boxes]
    changed = True
    while changed:
        changed = False
        res: list[tuple] = []
        for b in out:
            for i, r in enumerate(res):
                if b[0] <= r[2] + gap and r[0] <= b[2] + gap and b[1] <= r[3] + gap and r[1] <= b[3] + gap:
                    res[i] = (min(b[0], r[0]), min(b[1], r[1]), max(b[2], r[2]), max(b[3], r[3]))
                    changed = True
                    break
            else:
                res.append(b)
        out = res
    return sorted(out, key=lambda b: (b[1], b[0]))


def paragraphs(lines: list[dict]) -> list[dict]:
    """Join lines (top-down) into paragraphs: same size and weight, left edges close, and a gap under 0.8 of a line."""
    out: list[dict] = []
    for ln in sorted(lines, key=lambda l: (l["y0"], l["x0"])):
        h = ln["y1"] - ln["y0"]
        joins = lambda p: (abs(p["size"] - ln["size"]) < 0.6 and p["bold"] == ln["bold"] and abs(p["x0"] - ln["x0"]) < 2.5 * ln["size"]
                           and 0 <= ln["y0"] - p["y1"] < 0.8 * max(h, ln["size"]))
        # the paragraph this line continues: the nearest open one in the same column (two columns interleave by y)
        p = None if ln["text"].lstrip().startswith(("•", "-", "–", "▪")) else next((q for q in reversed(out[-6:]) if joins(q)), None)
        if p:
            p["text"] = (p["text"][:-1] if p["text"].endswith("-") else p["text"] + " ") + ln["text"]
            p["x0"], p["x1"], p["y1"] = min(p["x0"], ln["x0"]), max(p["x1"], ln["x1"]), ln["y1"]
            p["lines"] += 1
        else:
            out.append({**ln, "lines": 1})
    return out


def _bold(tp, idx) -> bool:
    if idx < 0:
        return False
    if pdfium_c.FPDFText_GetFontWeight(tp.raw, idx) >= 600:
        return True
    buf = ctypes.create_string_buffer(128)
    pdfium_c.FPDFText_GetFontInfo(tp.raw, idx, buf, 128, ctypes.byref(ctypes.c_int()))
    name = buf.value.decode("latin-1", "replace").lower()
    return any(k in name for k in ("bold", "black", "heavy", "semibold"))


def _form_has_text(form, depth=0) -> bool:
    for i in range(pdfium_c.FPDFFormObj_CountObjects(form)):
        k = pdfium_c.FPDFFormObj_GetObject(form, i)
        kind = pdfium_c.FPDFPageObj_GetType(k)
        if kind == pdfium_c.FPDF_PAGEOBJ_TEXT or (kind == pdfium_c.FPDF_PAGEOBJ_FORM and depth < 4 and _form_has_text(k, depth + 1)):
            return True
    return False


def _size(tp, idx) -> float:
    """The size the text is drawn at: the font size times the text matrix's vertical scale (many exports set 1 Tf
    and scale with Tm, so the font size alone would be 1)."""
    size = float(pdfium_c.FPDFText_GetFontSize(tp.raw, idx))
    m = pdfium_c.FS_MATRIX()
    if pdfium_c.FPDFText_GetMatrix(tp.raw, idx, ctypes.byref(m)):
        k = (m.c * m.c + m.d * m.d) ** 0.5
        if k > 0:
            size *= k
    return size


def _page(page) -> tuple[list[dict], list[tuple], float, float]:
    """Lines of text and diagram boxes, in points from the top-left."""
    w, h = page.get_size()
    tp = page.get_textpage()
    try:
        runs = []
        for i in range(tp.count_rects()):
            l, b, r, t = tp.get_rect(i)
            text = tp.get_text_bounded(l, b, r, t).replace("\r", " ").replace("\n", " ").strip()
            if not text:
                continue
            idx = tp.get_index(l + 1, (b + t) / 2, 3, 3)
            size = _size(tp, idx) if idx >= 0 else (t - b)
            runs.append({"x0": l, "y0": h - t, "x1": r, "y1": h - b, "text": text, "size": round(float(size), 1), "bold": _bold(tp, idx)})
    finally:
        tp.close()
    lines: list[dict] = []                         # runs on one baseline make one line
    for r in sorted(runs, key=lambda r: (round(r["y1"]), r["x0"])):
        ln = lines[-1] if lines else None
        if ln and abs(ln["y1"] - r["y1"]) < 0.4 * r["size"] and r["x0"] - ln["x1"] < 2 * r["size"]:
            ln["text"] += " " + r["text"]
            ln["x1"], ln["y0"] = max(ln["x1"], r["x1"]), min(ln["y0"], r["y0"])
            ln["size"], ln["bold"] = max(ln["size"], r["size"]), ln["bold"] and r["bold"]
        else:
            lines.append(dict(r))
    shapes = []
    for o in page.get_objects(max_depth=1):        # top level only: a form's own bounds are in page space, its children's are not
        if o.type == pdfium_c.FPDF_PAGEOBJ_FORM:
            if _form_has_text(o.raw):
                continue                           # a form with text in it is a slide or a text block, not a diagram
        elif o.type not in (pdfium_c.FPDF_PAGEOBJ_PATH, pdfium_c.FPDF_PAGEOBJ_IMAGE, pdfium_c.FPDF_PAGEOBJ_SHADING):
            continue
        l, b, r, t = o.get_pos()
        if (r - l) * (t - b) > 0.85 * w * h:
            continue                               # a page background, not a diagram
        shapes.append((max(0, l), max(0, h - t), min(w, r), min(h, h - b)))
    figs = [f for f in merge_boxes(shapes) if f[2] - f[0] >= MIN_FIG and f[3] - f[1] >= MIN_FIG]
    return lines, figs, w, h


def _inside(ln, f, pad=6) -> bool:
    cx, cy = (ln["x0"] + ln["x1"]) / 2, (ln["y0"] + ln["y1"]) / 2
    return f[0] - pad <= cx <= f[2] + pad and f[1] - pad <= cy <= f[3] + pad


def pdf_board_items(data: bytes, limit: int = MAX_PAGES) -> dict:
    """Board items for a PDF: {"items": [...], "pages": n, "total": t}. Picture items carry their PNG under "png"."""
    if not data or data[:5] != b"%PDF-":
        raise StudyError(UNREADABLE)
    items: list[dict] = []
    y_at = 0.0
    with PDFIUM_LOCK:
        try:
            doc = pdfium.PdfDocument(data)
        except pdfium.PdfiumError as e:
            raise StudyError(LOCKED if b"/Encrypt" in data else UNREADABLE) from e
        try:
            total = len(doc)
            if total == 0:
                raise StudyError(EMPTY)
            for pi in range(min(total, limit)):
                page = doc[pi]
                try:
                    lines, figs, w, h = _page(page)
                    s = BOARD_W / w
                    bm = page.render(scale=RENDER)
                    img = bm.to_pil().convert("RGB")
                    bm.close()
                finally:
                    page.close()
                if not lines:                       # scanned: the page itself, as one picture
                    figs = [(0, 0, w, h)]
                body = [ln for ln in lines if not any(_inside(ln, f) for f in figs)]
                for p in paragraphs(body):
                    items.append({"kind": "text", "x": round(p["x0"] * s), "y": round(y_at + p["y0"] * s),
                                  "w": round(max(p["x1"] - p["x0"], 4 * p["size"]) * s * 1.08 + 24),          # room for a wider font
                                  "h": round(max(p["y1"] - p["y0"], p["lines"] * p["size"] * 1.4) * s + 16),     # every line at the box's line height
                                  "data": {"text": p["text"], "size": round(p["size"] * s), "bold": p["bold"], "page": pi + 1}})
                for f in figs:
                    pad = 4
                    box = (max(0, f[0] - pad), max(0, f[1] - pad), min(w, f[2] + pad), min(h, f[3] + pad))
                    buf = io.BytesIO()
                    img.crop(tuple(round(v * RENDER) for v in box)).save(buf, "PNG", optimize=True)
                    items.append({"kind": "image", "x": round(box[0] * s), "y": round(y_at + box[1] * s),
                                  "w": round((box[2] - box[0]) * s), "h": round((box[3] - box[1]) * s),
                                  "data": {"page": pi + 1, "mime": "image/png"}, "png": buf.getvalue()})
                y_at += h * s + PAGE_GAP
        finally:
            doc.close()
    items.sort(key=lambda i: (i["y"], i["x"]))
    return {"items": items, "pages": min(total, limit), "total": total}
