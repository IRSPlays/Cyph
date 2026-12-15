"""Safe PDF page rendering and Flow PDF -> notebook page import."""
from __future__ import annotations

import io
import json
import threading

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


def crop_box(image_bytes: bytes, box: list[int | float]) -> bytes:
    """Crop a 0..1000 [ymin, xmin, ymax, xmax] box from an image and return PNG bytes."""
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
    im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    w, h = im.size
    x0, y0 = max(0, round(xmin * w / 1000.0)), max(0, round(ymin * h / 1000.0))
    x1, y1 = min(w, round(xmax * w / 1000.0)), min(h, round(ymax * h / 1000.0))
    if x1 <= x0 or y1 <= y0:
        raise StudyError("crop box is too small")
    buf = io.BytesIO()
    im.crop((x0, y0, x1, y1)).save(buf, "PNG")
    return buf.getvalue()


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
    bd = st.add_board(src["subject_id"], src["title"])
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
