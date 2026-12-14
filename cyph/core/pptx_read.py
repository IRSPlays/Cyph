"""PowerPoint for the inbox: slide text (titles, bodies, table cells), speaker notes and embedded pictures, in slide order.
What python-pptx cannot turn into text or an image (charts, SmartArt, embedded objects) is listed in `missing`, so the receipt
can say so instead of dropping it silently. Pure: bytes in, a dict out; nothing is logged."""
from __future__ import annotations

import io

from .study import PPTX, StudyError

__all__ = ["PPTX", "read_pptx"]
IMAGE_OK = {"image/png", "image/jpeg"}
BAD = "that PowerPoint could not be opened"


def read_pptx(data: bytes, max_images: int = 16) -> dict:
    try:
        from pptx import Presentation
        from pptx.enum.shapes import MSO_SHAPE_TYPE
    except ImportError as e:                              # the server venv needs python-pptx
        raise StudyError("PowerPoint reading is not installed on the server") from e
    try:
        prs = Presentation(io.BytesIO(data or b""))
        slides = list(prs.slides)
    except Exception as e:                                # a renamed PDF, a truncated zip, anything: one clear message
        raise StudyError(BAD) from e

    blocks, images, missing = [], [], []
    over: list[int] = []                                  # slides with pictures past the cap: said in the receipt, not dropped

    def note(n, what):
        line = f"Slide {n}: {what} I could not read"
        if line not in missing:
            missing.append(line)

    def walk(shapes, n, title_id, out):
        for sh in shapes:
            try:
                st = sh.shape_type
            except NotImplementedError:
                st = None
            if st == MSO_SHAPE_TYPE.GROUP:
                walk(sh.shapes, n, title_id, out)
                continue
            if st in (MSO_SHAPE_TYPE.EMBEDDED_OLE_OBJECT, MSO_SHAPE_TYPE.LINKED_OLE_OBJECT):
                note(n, "an embedded object")
                continue
            if getattr(sh, "has_chart", False) and sh.has_chart:
                note(n, "a chart")
                continue
            if getattr(sh, "has_table", False) and sh.has_table:
                for row in sh.table.rows:
                    cells = [c.text.strip() for c in row.cells]
                    if any(cells):
                        out.append(" | ".join(cells))
                continue
            if st == MSO_SHAPE_TYPE.PICTURE or (st == MSO_SHAPE_TYPE.PLACEHOLDER and hasattr(sh, "image")):
                try:
                    img = sh.image
                    mime, blob = img.content_type, img.blob
                except Exception:
                    continue                              # an empty picture placeholder
                if mime in IMAGE_OK:
                    if len(images) < max_images:
                        images.append({"mime": mime, "data": blob})
                        out.append(f"[Picture {len(images)}]")   # where it sits, so a card can point at it by its number
                    elif n not in over:
                        over.append(n)
                else:
                    note(n, "a picture in a format")
                continue
            if sh.__class__.__name__ == "GraphicFrame":   # not a chart, not a table: SmartArt or similar
                note(n, "a diagram")
                continue
            if getattr(sh, "has_text_frame", False) and sh.has_text_frame and sh.shape_id != title_id:
                txt = sh.text_frame.text.strip()
                if txt:
                    out.append(txt)

    try:
        for n, slide in enumerate(slides, 1):
            title = slide.shapes.title
            title_txt = title.text_frame.text.strip() if title is not None and title.has_text_frame else ""
            body: list[str] = []
            walk(slide.shapes, n, title.shape_id if title is not None else None, body)
            notes = slide.notes_slide.notes_text_frame.text.strip() if slide.has_notes_slide and slide.notes_slide.notes_text_frame else ""
            blocks.append(f"Slide {n}: {title_txt}".rstrip() + ("\n" + "\n".join(body) if body else "") + (f"\nNotes: {notes}" if notes else ""))
    except StudyError:
        raise
    except Exception as e:
        raise StudyError(BAD) from e
    if over:
        where = f"Slide {over[0]}" if len(over) == 1 else f"Slides {over[0]}-{over[-1]}"
        missing.append(f"{where}: pictures past the first {max_images} I could not read")
    return {"text": "\n\n".join(blocks), "images": images, "missing": missing, "slides": len(slides)}
