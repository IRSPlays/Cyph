"""Whole-paper graded exam diagnostic import: logs teacher attempts, mistakes, patterns, flags, and exam questions.
NEVER writes to notes or chunks (graded exam sheets are diagnostic evidence, not study notes)."""
from __future__ import annotations

import json
import logging

from .study import AI_CARD_CEILING, PICTURE_RULE, StudyError, is_visual, new_id, now_iso, parse_json, sysfor

log = logging.getLogger(__name__)

EXAM_ETYPES = ("careless", "concept", "method", "misread", "blank")
DEFAULT_PATTERNS = {
    "careless": "Slips and arithmetic errors",
    "concept": "Concept mix-ups",
    "method": "Wrong method or steps",
    "misread": "Misreading the question",
    "blank": "Left blank or skipped",
}

EXAM_PROMPT = """Analyse this graded exam paper or worksheet across the whole paper. Reply with ONE JSON object:
{"title": short exam title,
 "score": total marks awarded as a number (or null if not visible),
 "max": total possible marks as a number (or null if not visible),
 "summary": concise 2-4 sentence diagnostic of what went wrong and what to improve,
 "items": [
   {"ref": question number e.g. "Q2(a)",
    "topic": syllabus topic name,
    "text": printed question text,
    "marks": integer marks for this part (default 1),
    "score": marks awarded (number, 0 if wrong/unattempted),
    "his": what the student wrote (or "" if blank),
    "right": the correct answer or marking point,
    "why": why marks were lost (or "" if full marks),
    "etype": one of "careless", "concept", "method", "misread", "blank",
    "skill": optional prerequisite skill id e.g. "signs", "fractions", "rearrange"}
 ],
 "cards": optional up to 15 targeted revision flashcards [{"front": ..., "back": ..., "image": optional {"page": 1, "kind": ..., "box": [ymin, xmin, ymax, xmax]}}] for errors made on this paper}
Extract per-question marks where visible; if only the total score or marked errors are visible, include the marked errors in "items" and set overall "score" and "max".
""" + PICTURE_RULE


class ExamImport:
    """Processes a graded exam PDF/photo into diagnostic attempts, mistakes, flags, and exam-origin questions."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def _pattern_id(self, etype: str) -> str:
        et = etype if etype in EXAM_ETYPES else "concept"
        hit = self.st.q("SELECT id FROM patterns WHERE etype=? ORDER BY rowid DESC LIMIT 1", (et,))
        if hit:
            return hit[0]["id"]
        pid = new_id("p")
        self.st.run("INSERT INTO patterns(id, name, etype, created) VALUES(?,?,?,?)",
                    (pid, DEFAULT_PATTERNS[et], et, now_iso()))
        return pid

    def process(self, src: dict, meta: dict, data: bytes) -> dict:
        st = self.st
        sid = src["id"]
        parts: list[dict] = []
        miss: list[str] = []
        if meta["mime"] == "application/pdf":
            from .flow_import import MAX_READ_PAGES, for_model, pdf_pages
            rendered = pdf_pages(data, limit=MAX_READ_PAGES)
            parts = [{"mime": "image/jpeg", "data": for_model(jpg)} for jpg in rendered["pages"]]
            if rendered["total"] > len(rendered["pages"]):
                miss.append(f"{rendered['total'] - len(rendered['pages'])} pages after page {MAX_READ_PAGES} were not read.")
            for fp in rendered["failed"]:
                miss.append(f"Page {fp} couldn't be drawn.")
        elif meta["mime"].startswith("image/"):
            parts = [{"mime": meta["mime"], "data": data}]
        else:
            raise StudyError("Only a PDF or photo can be imported as a graded exam paper.")

        known = st.one("SELECT name FROM subjects WHERE id=?", (src["subject_id"],))
        system = sysfor(known["name"]) if known else ""
        got = None
        for attempt in range(2):
            parsed = parse_json(self.svc.ai.generate(system, EXAM_PROMPT, parts))
            if isinstance(parsed, dict) and (isinstance(parsed.get("items"), list) or parsed.get("summary")):
                got = parsed
                break
            log.info("exam import reply unusable, %s", "retrying" if attempt == 0 else "giving up")
        if got is None:
            raise StudyError("I could not read that exam paper")

        st.drop_made(sid)
        title = str(got.get("title") or src["title"])[:120]
        items = [x for x in (got.get("items") or []) if isinstance(x, dict)]
        qs_raw = []
        mistakes_n = 0
        weak_topics: list[str] = []
        from .skillmap import SkillMap
        smap = SkillMap(self.svc.engine)

        for it in items:
            topic_name = str(it.get("topic") or "").strip() or None
            tid = src.get("topic_id") or (st._find_topic(src["subject_id"], topic_name) if topic_name else None)
            marks = max(1, int(it.get("marks") or 1))
            sc = float(it.get("score") if it.get("score") is not None else marks)
            qtext = str(it.get("text") or it.get("ref") or "Exam question").strip()
            his = str(it.get("his") or "").strip()
            right = str(it.get("right") or "").strip()
            why = str(it.get("why") or "").strip()
            aid = new_id("a")
            st.run(
                "INSERT INTO attempts(id,subject_id,topic_id,kind,prompt,answer,score,max,feedback,scheme,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (aid, src["subject_id"], tid, "teacher", qtext[:1000], his[:1000], sc, float(marks), why[:1000], right[:1000], now_iso()),
            )
            if qtext:
                qs_raw.append({"ref": str(it.get("ref") or "")[:40], "text": qtext, "marks": marks,
                               "scheme": [right] if right else [], "answer": right})
            if sc < marks or why:
                et = str(it.get("etype") or "concept")
                if et not in EXAM_ETYPES:
                    et = "concept"
                mid = new_id("m")
                pid = self._pattern_id(et)
                skill = str(it.get("skill") or "").strip()
                st.run(
                    "INSERT INTO mistakes(id,attempt_id,question_id,subject_id,topic_id,pattern_id,etype,skill,line,his,right,why,question,lines,read,conf,state,checked,at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (mid, aid, "", src["subject_id"], tid or "", pid, et, skill, 0, his[:500], right[:500], why[:500], qtext[:500], "[]", his[:500], 1.0, "open", "", now_iso()),
                )
                if skill and tid:
                    try:
                        smap.link_mistake(mid, tid, skill, et)
                    except Exception:
                        pass
                if tid:
                    st.run("INSERT INTO flags(id,topic_id,reason,created,used) VALUES(?,?,?,?,'')",
                           (new_id("f"), tid, f"Exam paper ({title}): {why or 'lost marks'}"[:200], now_iso()))
                    t_row = st.one("SELECT name FROM topics WHERE id=?", (tid,))
                    if t_row and t_row["name"] not in weak_topics:
                        weak_topics.append(t_row["name"])
                mistakes_n += 1

        if not items and got.get("score") is not None and got.get("max"):
            tid = src.get("topic_id") or None
            st.run(
                "INSERT INTO attempts(id,subject_id,topic_id,kind,prompt,answer,score,max,feedback,scheme,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (new_id("a"), src["subject_id"], tid, "teacher", title, "", float(got["score"]), float(got["max"]), str(got.get("summary") or "")[:1000], "", now_iso()),
            )

        from .session import save_questions
        if qs_raw:
            save_questions(st, src, qs_raw, (items[0].get("topic") if items else None), meta, data, origin="exam")

        page_cache: dict[int, bytes] = {}
        figs = None
        for c in (got.get("cards") or [])[:min(15, AI_CARD_CEILING)]:
            if isinstance(c, dict) and str(c.get("front") or "").strip() and str(c.get("back") or "").strip():
                card_img_id = None
                img_spec = c.get("image")
                if isinstance(img_spec, dict) and img_spec.get("box") and is_visual(img_spec):
                    try:
                        from .flow_import import crop_whole, source_figures, source_page_image
                        pg_num = max(1, int(img_spec.get("page") or 1))
                        if pg_num not in page_cache:
                            page_cache[pg_num] = source_page_image(st, sid, pg_num)
                        figs = source_figures(st, sid) if figs is None else figs
                        card_img_id = st.put_file(f"exam-c-p{pg_num}.png", "image/png", crop_whole(page_cache[pg_num], img_spec["box"], figs.get(pg_num, ())))
                    except Exception:
                        card_img_id = None
                st.add_card(src["subject_id"], c["front"], c["back"], "draft", None, None, image_id=card_img_id, source_id=sid)

        if src.get("topic_id"):
            with st.lock:
                st.db.execute("UPDATE cards SET topic_id=? WHERE source_id=?", (src["topic_id"], sid))
                st.db.execute("UPDATE questions SET topic_id=? WHERE source_id=?", (src["topic_id"], sid))
                st.db.commit()

        summary = str(got.get("summary") or f"Logged {mistakes_n} weak spot{'s' if mistakes_n != 1 else ''} from {title}.")
        st.set_output(sid, "summary", summary)
        st.set_output(sid, "missing", json.dumps(miss))
        st.set_output(sid, "exam", json.dumps({
            "score": got.get("score"),
            "max": got.get("max"),
            "mistakes": mistakes_n,
            "weak_topics": weak_topics,
        }))
        st.run("UPDATE sources SET status='ready', error='', title=? WHERE id=?", (title, sid))
        self.svc.changed("study")
        return st.source(sid)
