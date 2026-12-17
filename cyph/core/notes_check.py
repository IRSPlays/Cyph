"""My notes check: Cyph reads a handwritten page and marks it against the topic's points (from his slides)."""
from __future__ import annotations

import io
import json
import logging
import re
import threading
from datetime import datetime, timedelta

from ..clock import TZ

log = logging.getLogger("cyph.study")

UNSURE = 0.6            # a line read with less confidence than this gets the "?" and is never counted either way
MIN_POINTS = 3
MAX_POINTS = 12
POINTS_ASK = "List the points"
READ_ASK = "Read this handwritten page"

SHORT = {"Chemistry": "Chem", "Mathematics": "Math", "Geography": "Geog", "Social Studies": "SS"}
PAGE_W, PAGE_H = 1000, 1414     # the shared page size (app/src/lib/ink.ts); the model's boxes are 0-1000 on both axes
GAP_REASON = "gap in your notes"
AUTO_BATCH = 4                  # automatic checks started by one look at the page list
STUCK = timedelta(minutes=15)   # a check "queued" or "reading" this long ago died with its process; it may be queued again
IDLE = 120                      # seconds a page must sit unwritten before an automatic check reads it (asking ignores this)
CLASS_TITLE = re.compile(r"\b(school|cca|ncdcc)\b", re.I)

READ_SYSTEM = ("You read a secondary school student's handwriting from a picture of his notebook page, line by line, exactly as "
               "written: never fix his spelling in the text. Reply with JSON only.")
POINTS_SYSTEM = "You turn a school topic's slides into a short list of the points a student must know. Reply with JSON only."


class NotesCheck:
    def __init__(self, svc):
        self.svc = svc
        self._queue_lock = threading.Lock()             # the look at a page's state and the move to "queued" are one step

    @property
    def store(self):
        return self.svc.store

    # -- the topic's points, cached against the set of slides they were built from
    def points(self, topic_id: str) -> list[dict]:
        from .study import StudyError, generate_fast, parse_json
        store = self.store
        topic = store.one("SELECT t.id, t.name, s.name AS subject FROM topics t JOIN subjects s ON s.id=t.subject_id WHERE t.id=?", (topic_id,))
        if not topic:
            raise StudyError("no such topic", 404)
        ids = sorted(r["id"] for r in store.q("SELECT id FROM notes WHERE topic_id=?", (topic_id,)))
        key = ",".join(ids)
        hit = store.one("SELECT key, points FROM topic_points WHERE topic_id=?", (topic_id,))
        if hit and hit["key"] == key:
            try:
                return json.loads(hit["points"])
            except ValueError:
                pass
        bodies = [f"{n['title']}\n{n['body']}" for n in (store.note(i) for i in ids)]
        if bodies:
            material = "\n\n---\n\n".join(bodies)
        else:
            material = "(no slides yet: use the syllabus topic alone, and set every slide to null)"
        prompt = (f"{POINTS_ASK} a student must know for the {topic['subject']} topic \"{topic['name']}\", "
                  f"{MIN_POINTS} to {MAX_POINTS} of them, from these slides. Reply with ONE JSON array "
                  '[{"point": one short fact or step, "slide": the slide number it comes from or null, '
                  '"front": a question testing it, "back": the short answer}].\n\n' + material)
        data = parse_json(generate_fast(self.svc.ai, "", POINTS_SYSTEM, prompt))
        out: list[dict] = []
        for row in data if isinstance(data, list) else []:
            if not isinstance(row, dict):
                continue
            point = " ".join(str(row.get("point") or "").split())
            if not point:
                continue
            slide = row.get("slide")
            slide = slide if isinstance(slide, int) and not isinstance(slide, bool) and bodies else None
            out.append({"point": point, "slide": slide, "front": str(row.get("front") or "").strip(),
                        "back": str(row.get("back") or "").strip()})
        out = out[:MAX_POINTS]
        if len(out) < MIN_POINTS:
            raise StudyError("I could not work out the points for this topic", 502)
        for i, p in enumerate(out, 1):
            p["i"] = i
        from .study import now_iso
        store.run("INSERT OR REPLACE INTO topic_points VALUES(?,?,?,?)", (topic_id, key, json.dumps(out), now_iso()))
        return [{"i": p["i"], "point": p["point"], "slide": p["slide"], "front": p["front"], "back": p["back"]} for p in out]

    # -- when checks run
    def in_class(self, at: datetime | None = None) -> bool:
        """True inside a timed planner event of today that is school: kind "class", or a title naming school, a CCA or NCDCC."""
        planner = self.svc.planner
        if planner is None:
            return False
        from .planner import length
        at = at or datetime.now(TZ)
        if at.tzinfo is None:
            at = at.replace(tzinfo=TZ)
        for e in planner.range(at.date(), 1):
            if not e.get("time") or e.get("status") in ("done", "skipped", "cancelled"):
                continue
            if e.get("kind") != "class" and not CLASS_TITLE.search(e.get("title") or ""):
                continue
            start = datetime.fromisoformat(e["start"])
            if start.tzinfo is None:
                start = start.replace(tzinfo=TZ)
            if start <= at < start + length(e):
                return True
        return False

    def queue(self, page_id: str) -> dict:
        """Check a page on the worker pool (at once, inline, when the service has no background). A page already waiting or
        being read is not queued twice. A check he asks for does not wait for the end of class."""
        store = self.store
        page = store.page(page_id)
        with self._queue_lock:
            row = store.one("SELECT state, topic_id, hash, updated FROM page_checks WHERE page_id=?", (page_id,))
            if row and row["state"] in ("queued", "reading") and not self._stuck(row["updated"]):
                return self.view(page_id)
            self._save(page_id, "queued", (row or {}).get("topic_id") or page["topic_id"], (row or {}).get("hash") or page["hash"])
        if self.svc.background:
            self.svc._pool.submit(self._job, page_id)
            return self.view(page_id)
        return self.run(page_id)

    @staticmethod
    def _stuck(updated: str) -> bool:
        try:
            return datetime.now(TZ) - datetime.fromisoformat(updated) > STUCK
        except (TypeError, ValueError):
            return True

    @staticmethod
    def _idle(updated: str, now: datetime) -> bool:
        try:
            at = datetime.fromisoformat(updated)
        except (TypeError, ValueError):
            return True
        if at.tzinfo is None:
            at = at.replace(tzinfo=TZ)
        return (now - at).total_seconds() >= IDLE

    def _job(self, page_id: str):
        try:
            self.run(page_id)
        except Exception:                               # noqa: BLE001 - a pool worker never dies on one page
            log.exception("queued notes check of page %s crashed", page_id)

    def pages(self, days: int = 7, queue: bool = True) -> dict:
        """The pages he changed in the last `days` days, newest first, with their checks. Outside class, pages changed today
        or yesterday that were never checked, checked and changed since, or stuck queued/reading, and that he has not written
        for IDLE seconds, are queued (at most AUTO_BATCH per call)."""
        store = self.store
        today = datetime.now(TZ).date()
        quiet = self.in_class()
        rows = store.q("SELECT p.id, p.idx, p.kind, p.updated, b.id AS notebook_id, b.title AS notebook, s.id AS subject_id, s.name AS subject "
                       "FROM pages p JOIN notebooks b ON b.id=p.notebook_id LEFT JOIN subjects s ON s.id=b.subject_id "
                       "WHERE p.updated >= ? AND (COALESCE(p.image_id,'')='' OR COALESCE(p.strokes,'[]') NOT IN ('[]','')) "
                       "ORDER BY p.updated DESC, p.idx", ((today - timedelta(days=max(int(days), 0))).isoformat(),))
        views = {r["id"]: self.view(r["id"]) for r in rows}
        if queue and not quiet:
            recent = (today - timedelta(days=1)).isoformat()
            started = 0
            now = datetime.now(TZ)
            for r in rows:
                v = views[r["id"]]
                if started >= AUTO_BATCH:
                    break
                if r["updated"] < recent or not self._idle(r["updated"], now):
                    continue
                if r["kind"] == "blurt" and v["state"] == "unchecked":
                    continue                            # a blurt is marked when he says Done, never while he is recalling
                stuck = False
                if v["state"] in ("queued", "reading"):
                    c = store.one("SELECT updated FROM page_checks WHERE page_id=?", (r["id"],))
                    stuck = self._stuck(c["updated"] if c else "")
                if v["state"] == "unchecked" or stuck or (v["changed"] and v["state"] in ("done", "empty")):
                    views[r["id"]] = self.queue(r["id"])
                    started += 1
        out = []
        for r in rows:
            v = views[r["id"]]
            check = None if v["state"] == "unchecked" else {
                "state": v["state"], "topic": v["topic"], "covered": v["covered"], "total": v["total"], "gaps": len(v["missing"]),
                "unsure": sum(1 for ln in v["lines"] if ln["mark"] == "unsure"), "changed": v["changed"]}
            out.append({"page_id": r["id"], "notebook_id": r["notebook_id"], "notebook": r["notebook"], "subject_id": r["subject_id"] or "",
                        "subject": r["subject"] or "", "short": SHORT.get(r["subject"] or "", r["subject"] or ""), "idx": r["idx"],
                        "kind": r["kind"] or "notes", "updated": r["updated"], "check": check})
        return {"quiet": quiet, "pages": out}

    # -- reading and marking a page
    def run(self, page_id: str) -> dict:
        """Check one page now, start to finish, and return view(page_id). Every way out ends in a stored state."""
        out = self._run(page_id)
        self.svc.changed("study")                       # clients refresh when a check finishes
        return out

    def _run(self, page_id: str) -> dict:
        from .study import StudyError
        store = self.store
        page = store.page(page_id)                      # an unknown page is a 404, not a failed check
        h = page["hash"]                                # what this check read; view compares it with the page as it is now
        prev = store.one("SELECT topic_id, result FROM page_checks WHERE page_id=?", (page_id,))
        # the page's own topic wins; else the topic of this page's last done check (result is only ever written by a done check)
        topic_id = page["topic_id"] or (prev["topic_id"] if prev and prev["result"] else "") or ""
        if not page["strokes"] and not page.get("image_id"):
            self._save(page_id, "empty", topic_id, h)
            return self.view(page_id)
        nb = store.one("SELECT subject_id FROM notebooks WHERE id=?", (page["notebook_id"],))
        subject = store.one("SELECT id, name FROM subjects WHERE id=?", (nb["subject_id"],)) if nb and nb["subject_id"] else None
        if not subject:
            self._save(page_id, "needs_subject", topic_id, h)
            return self.view(page_id)
        self._save(page_id, "reading", topic_id, h)
        try:
            topic_id, points, lines = self._read(page, subject, topic_id)
            if not topic_id:
                self._save(page_id, "needs_topic", "", h)
                return self.view(page_id)
            result = {"lines": lines, "points": points}
            self._feed(page_id, subject["id"], topic_id, points, self._marks(lines, points)["missing"])
        except Exception as e:                          # noqa: BLE001 - a check always ends in a state, never a dead worker
            if not isinstance(e, StudyError):
                log.exception("notes check of page %s crashed", page_id)
            msg = str(e) if isinstance(e, StudyError) else "I couldn't read that page just now."
            self._save(page_id, "failed", topic_id, h, error=msg)
            return self.view(page_id)
        self._save(page_id, "done", topic_id, h, result=result)
        return self.view(page_id)

    def _read(self, page: dict, subject: dict, topic_id: str) -> tuple[str, list[dict], list[dict]]:
        """The model calls (READ_ASK) of one check: the topic pick when the page has none, then the reading against the points.
        Returns (topic_id, points, lines); topic_id "" means the model named no topic from the subject's syllabus list.
        Raises StudyError on a failed call or a reply that is not the asked JSON."""
        from .study import StudyError, generate_fast, parse_json, render_page
        from . import syllabus
        buf = io.BytesIO()
        render_page(page, self.store.page_image(page)).save(buf, format="PNG")
        parts = [{"data": buf.getvalue(), "mime": "image/png"}]
        listed = syllabus.load().get(syllabus.subject_key(subject["name"]), [])
        menu = "\n".join(f"{t['code']}: {t['name']}" for t in listed)
        blurt = page["kind"] == "blurt"
        about = (f"{READ_ASK} from a student's {subject['name']} notebook. " +
                 ("He wrote it from memory (a blurt, no notes open), so expect facts that are wrong or missing. " if blurt
                  else "It is his own notes, made in class or from his slides. ") +
                 f"The {subject['name']} syllabus topics (code: name):\n{menu or '(none listed)'}\n\n")
        if not topic_id:
            if not listed:
                return "", [], []
            reply = parse_json(generate_fast(self.svc.ai, "", READ_SYSTEM, about + "Which ONE of these topics is the page about? Pick a code from "
                                                    'the list only, never a new one. Reply with ONE JSON object {"topic": the code, or null if none fits}.', parts))
            if not isinstance(reply, dict):
                raise StudyError("I couldn't read that page just now.", 502)
            code = reply.get("topic")
            if not isinstance(code, str) or code not in {t["code"] for t in listed}:
                return "", [], []
            topic_id = self._topic_for(subject["id"], code, listed)
            if not topic_id:
                return "", [], []
        points = self.points(topic_id)
        name = self.store.one("SELECT name FROM topics WHERE id=?", (topic_id,))["name"]
        plist = "\n".join(f"{p['i']}. {p['point']}" for p in points)
        prompt = (about + f"The page is about \"{name}\". The points he must know:\n{plist}\n\n"
                  "Read every line of his handwriting, top to bottom. For each line give the text exactly as written, its box "
                  "[ymin, xmin, ymax, xmax] on a 0-1000 scale of the picture, how sure you are of the reading (conf 0 to 1), the number "
                  "of the point it covers (or null), and, if it states a fact wrongly, the correction in \"wrong\" (else \"\"). "
                  + ("Being from memory, mark every wrong fact. " if blurt else "Mark a fact only if it is plainly wrong. ") +
                  "Where a word is hard to read, put your best guess at it in \"guess\" (else \"\"). "
                  'Reply with ONE JSON object {"lines": [{"text", "box", "conf", "point", "wrong", "guess"}]}.')
        reply = parse_json(generate_fast(self.svc.ai, "", READ_SYSTEM, prompt, parts))
        if not isinstance(reply, dict) or not isinstance(reply.get("lines"), list):
            raise StudyError("I couldn't read that page just now.", 502)
        return topic_id, points, self._lines(reply["lines"], len(points))

    def _topic_for(self, subject_id: str, code: str, listed: list[dict]) -> str:
        """The store's topic for a syllabus code: the seeded row with that code, else the syllabus name looked up without
        creating anything. Unfiled (or nothing) is no topic."""
        row = self.store.one("SELECT id FROM topics WHERE subject_id=? AND code=?", (subject_id, code))
        if row:
            return row["id"]
        name = next(t["name"] for t in listed if t["code"] == code)
        tid = self.store.topic(subject_id, name)        # create=False: an unknown name is Unfiled, never a new topic
        row = self.store.one("SELECT code FROM topics WHERE id=?", (tid,))
        return tid if row and self.store.is_syllabus(row["code"]) else ""

    @staticmethod
    def _lines(raw: list, npoints: int) -> list[dict]:
        """The model's lines, cleaned: boxes to page units, conf clamped, a point number outside the list dropped."""
        def num(v):
            return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None
        out = []
        for row in raw:
            if not isinstance(row, dict):
                continue
            box = row.get("box")
            box = [num(v) for v in box] if isinstance(box, list) and len(box) == 4 else None
            if not box or None in box:
                continue
            ymin, xmin, ymax, xmax = (max(0.0, min(1000.0, v)) for v in box)
            conf = num(row.get("conf"))
            point = row.get("point")
            point = point if isinstance(point, int) and not isinstance(point, bool) and 1 <= point <= npoints else None
            out.append({"n": len(out) + 1, "text": " ".join(str(row.get("text") or "").split()),
                        "box": [round(xmin * PAGE_W / 1000, 2), round(ymin * PAGE_H / 1000, 2),
                                round(xmax * PAGE_W / 1000, 2), round(ymax * PAGE_H / 1000, 2)],
                        "conf": max(0.0, min(1.0, conf)) if conf is not None else 0.0, "point": point,
                        "wrong": " ".join(str(row.get("wrong") or "").split()), "guess": " ".join(str(row.get("guess") or "").split())})
        return out

    @staticmethod
    def _marks(lines: list[dict], points: list[dict]) -> dict:
        """Marks in code. An unsure line is never counted either way; nothing read at all is no gaps, not every point missing."""
        marked, ok, unsure = [], set(), set()
        for ln in lines:
            if ln["conf"] < UNSURE:
                mark = "unsure"
            elif ln["wrong"]:
                mark = "wrong"
            elif ln["point"]:
                mark = "ok"
            else:
                mark = "none"
            if ln["point"] and mark == "ok":
                ok.add(ln["point"])
            elif ln["point"] and mark == "unsure":
                unsure.add(ln["point"])
            marked.append({"n": ln["n"], "text": ln["text"], "box": ln["box"], "conf": ln["conf"], "mark": mark,
                           "guess": ln["guess"] if mark == "unsure" else "", "fix": ln["wrong"] if mark == "wrong" else "",
                           "point": ln["point"]})
        missing = [] if not lines else [{"i": p["i"], "point": p["point"], "slide": p["slide"]}
                                        for p in points if p["i"] not in ok and p["i"] not in unsure]
        solid = [{"i": p["i"], "point": p["point"]} for p in points if p["i"] in ok]
        return {"lines": marked, "missing": missing, "solid": solid}

    def _covered_elsewhere(self, page_id: str, topic_id: str) -> set[str]:
        """Points (as keys) solid on another done notes page of this topic in the same notebook: notes run over pages."""
        store = self.store
        pg = store.one("SELECT notebook_id, kind FROM pages WHERE id=?", (page_id,))
        if not pg or (pg["kind"] or "notes") != "notes":
            return set()
        rows = store.q("SELECT c.result FROM page_checks c JOIN pages p ON p.id=c.page_id WHERE c.state='done' AND c.topic_id=? "
                       "AND p.notebook_id=? AND COALESCE(p.kind,'notes')='notes' AND c.page_id<>?", (topic_id, pg["notebook_id"], page_id))
        out: set[str] = set()
        for r in rows:
            try:
                res = json.loads(r["result"] or "{}")
                out |= {s["point"].strip().casefold() for s in self._marks(res.get("lines") or [], res.get("points") or [])["solid"]}
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
        return out

    def _feed(self, page_id: str, subject_id: str, topic_id: str, points: list[dict], missing: list[dict]):
        """Gaps become draft cards (one per point, never twice for the topic, whichever page or blurt it came from) and one
        "test me" flag for the topic. A point another notes page of the topic already covers is not a gap."""
        store, src = self.store, "check:" + page_id
        name = store.one("SELECT name FROM topics WHERE id=?", (topic_id,))["name"]
        row = store.one("SELECT fed FROM page_checks WHERE page_id=?", (page_id,))
        try:
            fed = json.loads((row or {}).get("fed") or "[]")
        except ValueError:
            fed = []
        made = {r["key"] for r in store.q("SELECT key FROM topic_fed WHERE topic_id=?", (topic_id,))}
        elsewhere = self._covered_elsewhere(page_id, topic_id)
        byi = {p["i"]: p for p in points}
        gaps = [m for m in missing if byi[m["i"]]["point"].strip().casefold() not in elsewhere]
        for m in gaps:
            p = byi[m["i"]]
            key = p["point"].strip().casefold()
            if key in fed or key in made:               # made once: deleted or edited by him, it stays his call
                continue
            store.add_card(subject_id, p["front"] or p["point"], p["back"] or p["point"], "draft", name, None, source_id=src)
            fed.append(key)
            made.add(key)
            store.run("UPDATE page_checks SET fed=? WHERE page_id=?", (json.dumps(fed), page_id))
            store.run("INSERT OR IGNORE INTO topic_fed(topic_id, key) VALUES(?,?)", (topic_id, key))
        if gaps:
            self.svc.engine.flag_topic(topic_id, GAP_REASON)

    def _save(self, page_id: str, state: str, topic_id: str, h: str, result: dict | None = None, error: str = ""):
        from .study import now_iso
        ts = now_iso()
        # fed and created survive every run; the last done result stays until the next done check replaces it
        self.store.run("INSERT INTO page_checks(page_id, state, topic_id, hash, result, error, created, updated) VALUES(?,?,?,?,?,?,?,?) "
                       "ON CONFLICT(page_id) DO UPDATE SET state=excluded.state, topic_id=excluded.topic_id, hash=excluded.hash, "
                       "result=COALESCE(excluded.result, page_checks.result), error=excluded.error, updated=excluded.updated",
                       (page_id, state, topic_id or "", h, json.dumps(result) if result else None, error, ts, ts))

    def view(self, page_id: str) -> dict:
        """The check of a page as the clients draw it. State "unchecked" when the page has never been checked."""
        store = self.store
        page = store.page(page_id)
        row = store.one("SELECT * FROM page_checks WHERE page_id=?", (page_id,))
        sub = store.one("SELECT s.name FROM notebooks b JOIN subjects s ON s.id=b.subject_id WHERE b.id=?", (page["notebook_id"],))
        subject = sub["name"] if sub else ""
        tid = (row or {}).get("topic_id") or page["topic_id"] or ""
        t = store.one("SELECT name FROM topics WHERE id=?", (tid,)) if tid else None
        out = {"page_id": page_id, "state": row["state"] if row else "unchecked", "topic_id": tid, "topic": t["name"] if t else "",
               "kind": page["kind"], "subject": subject, "short": SHORT.get(subject, subject),
               "changed": bool(row) and page["hash"] != row["hash"], "error": (row or {}).get("error") or "",
               "lines": [], "missing": [], "solid": [], "covered": 0, "total": 0,
               "cards": store.one("SELECT COUNT(*) n FROM cards WHERE source_id=? AND state='draft'", ("check:" + page_id,))["n"]}
        if row and row["state"] == "done" and row["result"]:
            res = json.loads(row["result"])
            out.update(self._marks(res["lines"], res["points"]))
            out["covered"], out["total"] = len(out["solid"]), len(res["points"])
        return out

    def blurt_page(self, topic_id: str) -> dict:
        """A new blank blurt page for this topic, in its subject's notebook titled "Blurts" (made on first use)."""
        from .study import StudyError
        store = self.store
        t = store.one("SELECT id, subject_id FROM topics WHERE id=?", (str(topic_id or ""),))
        if not t:
            raise StudyError("no such topic", 404)
        with self._queue_lock:
            nb = store.one("SELECT id FROM notebooks WHERE subject_id=? AND title='Blurts' ORDER BY created LIMIT 1", (t["subject_id"],))
            if nb:
                pid = store.add_page(nb["id"], "blank", "blurt", t["id"])
                nid = nb["id"]
            else:                                       # a new notebook starts with one page: that is the first blurt
                nid = store.add_notebook(t["subject_id"], "Blurts")["id"]
                pid = store.one("SELECT id FROM pages WHERE notebook_id=? ORDER BY idx LIMIT 1", (nid,))["id"]
                store.run("UPDATE pages SET background='blank', kind='blurt', topic_id=? WHERE id=?", (t["id"], pid))
        return {"page": store.page(pid), "notebook_id": nid}

    def confirm(self, page_id: str, n: int, text: str) -> dict:
        """He says what a line really says: it is read for sure now and marked again in code, with no model call."""
        from .study import StudyError, now_iso
        row = self.store.one("SELECT * FROM page_checks WHERE page_id=?", (page_id,))
        if not row or row["state"] != "done" or not row["result"]:
            raise StudyError("this page has no reading to confirm", 409)
        text = " ".join(str(text or "").split())
        if not text:
            raise StudyError("say what the line says")
        res = json.loads(row["result"])
        line = next((ln for ln in res["lines"] if ln["n"] == n), None)
        if not line:
            raise StudyError("no such line", 404)
        line["text"], line["conf"] = text[:500], 1.0
        self.store.run("UPDATE page_checks SET result=?, updated=? WHERE page_id=?", (json.dumps(res), now_iso(), page_id))
        return self.view(page_id)

    def set_topic(self, page_id: str, topic_id: str) -> dict:
        """He picks the page's topic: a syllabus topic of the notebook's subject only. Then the page is checked."""
        from .study import StudyError
        store = self.store
        page = store.page(page_id)
        nb = store.one("SELECT subject_id FROM notebooks WHERE id=?", (page["notebook_id"],))
        t = store.one("SELECT subject_id, code FROM topics WHERE id=?", (str(topic_id or ""),))
        if not t:
            raise StudyError("no such topic", 404)
        if not nb or not nb["subject_id"] or t["subject_id"] != nb["subject_id"] or not store.is_syllabus(t["code"]):
            raise StudyError("pick a syllabus topic of this notebook's subject")
        store.run("UPDATE pages SET topic_id=? WHERE id=?", (topic_id, page_id))
        return self.run(page_id)
