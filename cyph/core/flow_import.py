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
