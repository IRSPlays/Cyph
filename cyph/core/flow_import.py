"""Safe PDF page rendering and Flow PDF -> notebook page import."""
from __future__ import annotations

import io
import json
import threading

import numpy as np
import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from PIL import Image

from .study import StudyError

MAX_FLOW_PAGES = 60
MAX_READ_PAGES = 20
RENDER_W, RENDER_H = 1500, 2121
MODEL_SIDE = 1000
PDFIUM_LOCK = threading.Lock()

LOCKED = "That PDF has a password. Export it from Flow again without one."
UNREADABLE = "That file isn't a PDF I can open."
EMPTY = "That PDF has no pages."
NONE_DRAWN = "None of that PDF's pages would draw."


def _draw(doc, i: int) -> Image.Image:
    """Render one page inside PDFIUM_LOCK and copy pixels into an independent RGB PIL image."""
    page = doc[i]
    bm = None
    try:
        w, h = page.get_size()
        if w <= 0 or h <= 0:
            raise ValueError("empty page bounds")
        bm = page.render(scale=min(RENDER_W / w, RENDER_H / h))
        return bm.to_pil().convert("RGB")
    finally:
        if bm is not None:
            bm.close()
        page.close()


def pdf_pages(data: bytes, limit: int = MAX_FLOW_PAGES) -> dict:
    """Render up to `limit` pages of a PDF to JPEGs under PDFIUM_LOCK."""
    if not data or data[:5] != b"%PDF-":
        raise StudyError(UNREADABLE)
    images: list[Image.Image] = []
    failed: list[int] = []
    with PDFIUM_LOCK:
        try:
            doc = pdfium.PdfDocument(data)
        except pdfium.PdfiumError as e:
            err = e.err_code if hasattr(e, "err_code") else pdfium_c.FPDF_GetLastError()
            raise StudyError(LOCKED if (err == pdfium_c.FPDF_ERR_PASSWORD and b"/Encrypt" in data) else UNREADABLE)
        except Exception:
            raise StudyError(UNREADABLE)
        try:
            total = len(doc)
            if total == 0:
                raise StudyError(EMPTY)
            for i in range(min(total, limit)):
                try:
                    images.append(_draw(doc, i))
                except Exception:
                    failed.append(i + 1)
            if not images:
                raise StudyError(NONE_DRAWN)
        finally:
            doc.close()
    pages_out: list[bytes] = []
    for im in images:
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=82)
        pages_out.append(buf.getvalue())
    return {"pages": pages_out, "total": total, "failed": failed}


def for_model(jpeg: bytes) -> bytes:
    """Return a copy scaled so its longer side is at most MODEL_SIDE, for Gemini vision calls."""
    im = Image.open(io.BytesIO(jpeg)).convert("RGB")
    w, h = im.size
    if max(w, h) > MODEL_SIDE:
        s = MODEL_SIDE / max(w, h)
        im = im.resize((max(1, round(w * s)), max(1, round(h * s))), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=80)
    return buf.getvalue()


def _pixels(size: tuple[int, int], box) -> tuple[int, int, int, int]:
    """A 0..1000 [ymin, xmin, ymax, xmax] box as (x0, y0, x1, y1) in pixels."""
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        raise StudyError("crop box must be [ymin, xmin, ymax, xmax]")
    try:
        ymin, xmin, ymax, xmax = (float(v) for v in box)
    except (TypeError, ValueError):
        raise StudyError("crop box must be numbers")
    ymin, xmin = max(0.0, min(1000.0, ymin)), max(0.0, min(1000.0, xmin))
    ymax, xmax = max(0.0, min(1000.0, ymax)), max(0.0, min(1000.0, xmax))
    if ymin >= ymax or xmin >= xmax:
        raise StudyError("crop box has zero or negative area")
    w, h = size
    x0, y0 = max(0, round(xmin * w / 1000.0)), max(0, round(ymin * h / 1000.0))
    x1, y1 = min(w, round(xmax * w / 1000.0)), min(h, round(ymax * h / 1000.0))
    if x1 <= x0 or y1 <= y0:
        raise StudyError("crop box is too small")
    return x0, y0, x1, y1


def _cut(im: Image.Image, px) -> bytes:
    buf = io.BytesIO()
    im.crop(px).save(buf, "PNG")
    return buf.getvalue()


def crop_box(image_bytes: bytes, box: list[int | float]) -> bytes:
    """Crop a 0..1000 [ymin, xmin, ymax, xmax] box from an image, exactly, and return PNG bytes."""
    im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    return _cut(im, _pixels(im.size, box))


def crop_whole(image_bytes: bytes, box: list[int | float], figures=()) -> bytes:
    """crop_box for a box the AI gave, which is only rough: the page's own diagram it points at, or else the box grown until
    it cuts through nothing."""
    im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    px = _pixels(im.size, box)
    return _cut(im, snap(im.size, px, figures) or whole(im, px))


def pdf_figures(data: bytes) -> dict[int, list[list[float]]]:
    """The pictures placed on each page of a PDF (1-based), as 0..1000 [ymin, xmin, ymax, xmax] boxes: a slide's diagrams and
    photos. Page backgrounds, tiny marks and whatever sits in the same place on many pages (a logo) are left out."""
    if not data or data[:5] != b"%PDF-":
        return {}
    out: dict[int, list[list[float]]] = {}
    seen: dict[tuple, int] = {}
    with PDFIUM_LOCK:
        try:
            doc = pdfium.PdfDocument(data)
        except Exception:
            return {}
        try:
            for i in range(min(len(doc), MAX_FLOW_PAGES)):
                out[i + 1] = []
                try:
                    page = doc[i]
                    w, h = page.get_size()
                    got = [o.get_pos() for o in page.get_objects(max_depth=1) if o.type == pdfium_c.FPDF_PAGEOBJ_IMAGE]
                    page.close()
                except Exception:
                    continue
                for l, b, r, t in got:
                    box = [max(0.0, (h - t) / h * 1000), max(0.0, l / w * 1000), min(1000.0, (h - b) / h * 1000), min(1000.0, r / w * 1000)]
                    bh, bw = box[2] - box[0], box[3] - box[1]
                    if bh >= 50 and bw >= 50 and bh * bw <= 700_000:
                        out[i + 1].append(box)
                        key = tuple(round(v / 5) for v in box)
                        seen[key] = seen.get(key, 0) + 1
        finally:
            doc.close()
    often = max(4, 0.3 * len(out))
    return {p: [b for b in boxes if seen[tuple(round(v / 5) for v in b)] < often] for p, boxes in out.items()}


def source_figures(store, source_id: str) -> dict[int, list[list[float]]]:
    got = store.get_file(store.source(source_id)["file_id"])
    return pdf_figures(got[1]) if got and got[0]["mime"] == "application/pdf" else {}


def snap(size: tuple[int, int], px, figures) -> tuple[int, int, int, int] | None:
    """The diagram a rough box points at: the one it shares the most with, or the one it sits right beside."""
    best, near = None, None
    cx, cy = (px[0] + px[2]) / 2, (px[1] + px[3]) / 2
    area = lambda b: (b[2] - b[0]) * (b[3] - b[1])
    for f in figures:
        b = _pixels(size, f)
        shared = max(0, min(px[2], b[2]) - max(px[0], b[0])) * max(0, min(px[3], b[3]) - max(px[1], b[1]))
        score = shared / (area(px) + area(b) - shared)
        if shared >= 0.4 * min(area(px), area(b)) and (best is None or score > best[0]):
            best = (score, b)
        away = max(b[0] - cx, cx - b[2], 0) / size[0] + max(b[1] - cy, cy - b[3], 0) / size[1]
        if away < 0.03 and (near is None or away < near[0]):
            near = (away, b)
    if not (best or near):
        return None
    x0, y0, x1, y1 = (best or near)[1]
    return max(0, x0 - 6), max(0, y0 - 6), min(size[0], x1 + 6), min(size[1], y1 + 6)


def whole(im: Image.Image, px) -> tuple[int, int, int, int]:
    """Each side moves out until there is a clear gap of plain page beyond it, so a table or a diagram is never cut. A photo
    has no plain page to find, so there it only gets a margin."""
    a = np.asarray(im, dtype=np.int16)
    h, w = a.shape[:2]
    x0, y0, x1, y1 = px
    m = max(2, round(min(w, h) * 0.02))
    rim = np.concatenate([a[:m].reshape(-1, 3), a[-m:].reshape(-1, 3), a[:, :m].reshape(-1, 3), a[:, -m:].reshape(-1, 3)])
    shades, n = np.unique(rim // 16, axis=0, return_counts=True)
    paper = np.median(rim[(rim // 16 == shades[n.argmax()]).all(axis=1)], axis=0)
    off = np.abs(rim - paper).max(axis=1)
    if (off < 28).mean() < 0.6:
        dx, dy = round((x1 - x0) * 0.08), round((y1 - y0) * 0.08)
        return max(0, x0 - dx), max(0, y0 - dy), min(w, x1 + dx), min(h, y1 + dy)
    level = min(28, max(12, np.percentile(off[off < 28], 95) + 6))      # a clean page shows even a pale table row; a scan is noisier
    ink = (np.abs(a - paper.astype(np.int16)).max(axis=2) > level).astype(np.int32)
    total = np.pad(ink, ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)

    def drawn(l, t, r, b) -> bool:
        l, t, r, b = max(0, l), max(0, t), min(w, r), min(h, b)
        return l < r and t < b and total[b, r] - total[t, r] - total[b, l] + total[t, l] > max(3, (r - l + b - t) // 60)
    gx, gy = max(6, round(w * 0.016)), max(5, round(h * 0.012))        # wider than the space between two words; less than between two blocks
    grew = True
    while grew:
        grew = False
        while x0 > 0 and drawn(x0 - gx, y0, x0, y1):
            x0, grew = max(0, x0 - 2), True
        while x1 < w and drawn(x1, y0, x1 + gx, y1):
            x1, grew = min(w, x1 + 2), True
        while y0 > 0 and drawn(x0, y0 - gy, x1, y0):
            y0, grew = max(0, y0 - 2), True
        while y1 < h and drawn(x0, y1, x1, y1 + gy):
            y1, grew = min(h, y1 + 2), True
    return max(0, x0 - gx), max(0, y0 - gy), min(w, x1 + gx), min(h, y1 + gy)


def find_crop(page: Image.Image, crop: Image.Image) -> tuple[int, int, int, int] | None:
    """Where on a page this picture was cut from, or None when it wasn't."""
    a, c = np.asarray(page, dtype=np.int16)[:, :, 1], np.asarray(crop, dtype=np.int16)[:, :, 1]
    (h, w), (ch, cw) = a.shape, c.shape
    if ch > h or cw > w or ch < 4 or cw < 4 or c.std() < 2:
        return None
    off = np.zeros((h - ch + 1, w - cw + 1), dtype=np.int32)
    rnd, spots = np.random.default_rng(1), []
    for axis in (1, 0):                                  # upright edges say how far across it is, level ones how far down; plain areas say nothing
        edge = np.argwhere(np.abs(np.diff(c, axis=axis)) > 40)
        spots += rnd.permutation(edge)[:40].tolist() if len(edge) else []
    spots += [[int(rnd.integers(ch)), int(rnd.integers(cw))] for _ in range(80 - len(spots))]
    for y, x in spots:
        off += np.abs(a[y:y + h - ch + 1, x:x + w - cw + 1] - c[y, x])
    best = None
    for at in np.argpartition(off, min(19, off.size - 1), axis=None)[:20].tolist():       # the few best places, looked at whole
        y, x = divmod(at, off.shape[1])
        d = np.abs(a[y:y + ch, x:x + cw] - c).mean()
        if d < 5 and (best is None or d < best[0]):
            best = (d, (x, y, x + cw, y + ch))
    return best[1] if best else None


def source_page_image(store, source_id: str, page: int = 1) -> bytes:
    """Return PNG bytes for 1-based page `page` of a PDF, photo, or PPTX source."""
    if page < 1:
        raise StudyError("page out of range", 404)
    src = store.source(source_id)
    out = store.outputs(source_id)
    if out.get("flow"):
        try:
            saved = json.loads(out["flow"])
            images = saved.get("images") or []
            if 1 <= page <= len(images):
                got_f = store.get_file(images[page - 1])
                if got_f:
                    buf = io.BytesIO()
                    Image.open(io.BytesIO(got_f[1])).convert("RGB").save(buf, "PNG")
                    return buf.getvalue()
        except Exception:
            pass
    got = store.get_file(src["file_id"])
    if not got:
        raise StudyError("the original is gone", 404)
    meta, data = got
    mime = meta["mime"]
    if mime == "application/pdf":
        with PDFIUM_LOCK:
            try:
                doc = pdfium.PdfDocument(data)
            except Exception:
                raise StudyError(UNREADABLE)
            try:
                if page > len(doc):
                    raise StudyError("page out of range", 404)
                im = _draw(doc, page - 1)
            finally:
                doc.close()
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return buf.getvalue()
    if mime.startswith("image/"):
        if page != 1:
            raise StudyError("page out of range", 404)
        buf = io.BytesIO()
        Image.open(io.BytesIO(data)).convert("RGB").save(buf, "PNG")
        return buf.getvalue()
    from .study import PPTX
    if mime == PPTX:
        from .pptx_read import read_pptx
        imgs = read_pptx(data).get("images") or []
        if page > len(imgs):
            raise StudyError("page out of range", 404)
        buf = io.BytesIO()
        Image.open(io.BytesIO(imgs[page - 1]["data"])).convert("RGB").save(buf, "PNG")
        return buf.getvalue()
    raise StudyError("this source has no pages to crop from", 422)


class FlowImport:
    """Imports a Flow PDF export into one notebook with one page picture per PDF page."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def pages_for(self, sid: str) -> dict:
        out = self.st.outputs(sid)
        if out.get("flow"):
            try:
                saved = json.loads(out["flow"])
                if saved.get("notebook_id") and self.st.one("SELECT 1 FROM notebooks WHERE id=?", (saved["notebook_id"],)):
                    return saved
            except (ValueError, TypeError):
                pass
        src = self.st.source(sid)
        _, data = self.st.get_file(src["file_id"])
        rendered = pdf_pages(data, MAX_FLOW_PAGES)
        failed_set = set(rendered["failed"])
        pdf_nums = [i + 1 for i in range(min(rendered["total"], MAX_FLOW_PAGES)) if (i + 1) not in failed_set]
        fids = [self.st.put_file(f"{src['title']} p{n}.jpg", "image/jpeg", jpg)
                for n, jpg in zip(pdf_nums, rendered["pages"])]
        nb = self.st.add_notebook(src["subject_id"], src["title"])
        first_pid = nb["pages"][0]["id"]
        self.st.run("UPDATE pages SET image_id=?, background='blank' WHERE id=?", (fids[0], first_pid))
        for fid in fids[1:]:
            self.st.add_page(nb["id"], "blank", image_id=fid)
        res = {"notebook_id": nb["id"], "images": fids, "pdf_pages": pdf_nums,
               "total": rendered["total"], "failed": rendered["failed"]}
        self.st.set_output(sid, "flow", json.dumps(res))
        return res


def import_freeform_board(svc, src: dict, data: bytes) -> dict:
    """A PDF onto a new board. One exported from Apple Freeform comes back as pen strokes, pictures and text
    (freeform_pdf); any other as text boxes and pictures (pdf_layout). Never touches notes or chunks."""
    from .freeform_pdf import freeform_items, is_freeform
    from .pdf_layout import pdf_board_items
    st = svc.store
    sid = src["id"]
    got = (freeform_items if is_freeform(data) else pdf_board_items)(data, MAX_FLOW_PAGES)
    for n, it in enumerate(got["items"]):
        png = it.pop("png", None)
        if png is not None:
            it["data"] = {**it["data"], "file_id": st.put_file(f"{src['title']}-p{it['data']['page']}-{n}.png", "image/png", png)}
    bd = st.add_board(src["subject_id"], src["title"], src.get("topic_id") or "")      # the topic he chose when importing
    try:
        st.put_items(bd["id"], got["items"])
    except Exception:
        st.remove_board(bd["id"])                      # never an empty board for an import that failed
        raise
    rendered = {"pages": [None] * got["pages"], "total": got["total"], "failed": []}
    miss: list[str] = []
    skipped = max(0, rendered["total"] - len(rendered["pages"]) - len(rendered["failed"]))
    if skipped:
        miss.append(f"{skipped} pages after page {MAX_FLOW_PAGES} were left out.")
    for fp in rendered["failed"]:
        miss.append(f"Page {fp} couldn't be drawn.")
    info = {"board_id": bd["id"], "title": bd["title"], "pages": len(rendered["pages"]), "skipped": skipped}
    st.set_output(sid, "board", json.dumps(info))
    st.set_output(sid, "summary", f"Imported {len(rendered['pages'])} page{'s' if len(rendered['pages']) != 1 else ''} onto a Freeform board.")
    st.set_output(sid, "missing", json.dumps(miss))
    st.run("UPDATE sources SET status='ready', error='' WHERE id=?", (sid,))
    svc.changed("study")
    return st.source(sid)
