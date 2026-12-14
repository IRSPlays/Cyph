"""Circle-to-card (spec 3.3): lasso a line of handwriting or a region on a Flow page and propose a draft card."""
from __future__ import annotations

import io
import math

from PIL import Image

from .study import StudyError, parse_json, render_page, sysfor

CARD_ASK = "Make one flashcard from this circled handwriting"
PAGE_W, PAGE_H = 1000, 1414


class InkCards:
    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def propose(self, page_id: str, box: list) -> dict:
        page = self.st.page(page_id)
        if not isinstance(box, list) or len(box) != 4:
            raise StudyError("Circle a bit more of it.")
        vals: list[float] = []
        for v in box:
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)):
                raise StudyError("Circle a bit more of it.")
            vals.append(float(v))
        x0, x1 = sorted((max(0.0, min(float(PAGE_W), vals[0])), max(0.0, min(float(PAGE_W), vals[2]))))
        y0, y1 = sorted((max(0.0, min(float(PAGE_H), vals[1])), max(0.0, min(float(PAGE_H), vals[3]))))
        if (x1 - x0) < 20 or (y1 - y0) < 20:
            raise StudyError("Circle a bit more of it.")

        nb = self.st.one("SELECT subject_id FROM notebooks WHERE id=?", (page["notebook_id"],))
        subject_id = nb["subject_id"] if nb else None
        if not subject_id:
            raise StudyError("Which subject is this notebook?")

        has_img = bool(page.get("image_id"))
        if not has_img:
            inside = any(x0 <= p[0] <= x1 and y0 <= p[1] <= y1 for s in page["strokes"] for p in s.get("pts", []))
            if not inside:
                raise StudyError("Nothing written there.")
        subj = self.st.one("SELECT name FROM subjects WHERE id=?", (subject_id,))
        subj_name = subj["name"] if subj else ""

        img = render_page(page, self.st.page_image(page))
        cx0, cy0 = max(0, int(math.floor(x0 - 24))), max(0, int(math.floor(y0 - 24)))
        cx1, cy1 = min(PAGE_W, int(math.ceil(x1 + 24))), min(PAGE_H, int(math.ceil(y1 + 24)))
        crop = img.crop((cx0, cy0, cx1, cy1))
        w, h = crop.size
        if max(w, h) > 1000:
            s = 1000 / max(w, h)
            crop = crop.resize((max(1, round(w * s)), max(1, round(h * s))), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        crop.save(buf, "PNG")
        part = {"mime": "image/png", "data": buf.getvalue()}

        chk = self.svc.checks.view(page_id)
        tid = page.get("topic_id") or (chk.get("topic_id") if chk else "") or ""
        trow = self.st.one("SELECT name FROM topics WHERE id=?", (tid,)) if tid else None
        tname = trow["name"] if trow else (chk.get("topic") if chk else "") or ""
        ctx_lines = [ln["text"] for ln in (chk.get("lines") or [])[:20] if ln.get("text")] if chk and chk.get("state") == "done" else []
        prompt = (
            f"{CARD_ASK} in {subj_name}" + (f" ({tname})" if tname else "") + ".\n"
            + ("Page lines for context:\n" + "\n".join(ctx_lines) + "\n\n" if ctx_lines else "")
            + 'Reply JSON only: {"read": what the circled writing says, "conf": 0 to 1, "front": concise question, "back": concise answer}.'
        )
        try:
            got = parse_json(self.svc.ai.generate(sysfor(subj_name), prompt, [part]))
        except Exception:
            got = None
        if not isinstance(got, dict) or not str(got.get("front") or "").strip() or not str(got.get("back") or "").strip():
            raise StudyError("I couldn't make a card from that. Try circling the whole line.", 502)

        front = str(got["front"]).strip()
        back = str(got["back"]).strip()
        read = str(got.get("read") or "").strip()
        try:
            conf = max(0.0, min(1.0, float(got.get("conf", 1.0))))
        except (TypeError, ValueError):
            conf = 0.0

        src_id = "ink:" + page_id
        existing = self.st.one("SELECT * FROM cards WHERE source_id=? AND LOWER(TRIM(front))=LOWER(?)", (src_id, front))
        if existing:
            return {"card": self.st.card(existing["id"]), "read": read, "conf": conf}

        card = self.st.add_card(subject_id, front, back, "draft", tname or None, None, source_id=src_id)
        if tid:
            self.st.run("UPDATE cards SET topic_id=? WHERE id=?", (tid, card["id"]))
            card = self.st.card(card["id"])
        self.svc.changed("study")
        return {"card": card, "read": read, "conf": conf}
