"""The study engine behind the one START button.

It decides what a session holds (cards that are due, questions on the weakest topic, one second try), runs it one step at
a time, marks answers, and keeps what it learned. Questions come from his own worksheets first; anything Cyph wrote is
labelled and never shown for a topic he flagged. Marks are tied to scheme points, the final number is checked in code,
and "not sure" is an answer. Everything here is plain data in the study database, so a session started on the phone
continues on the PC."""
from __future__ import annotations

import io
import json
import logging
import math
import re
import threading
import time
from datetime import date, datetime, time as dtime, timedelta

from cyph.clock import TZ

from . import answers as ans
from .dissect import Dissector
from .mistakes import Mistakes
from .mastery import MARKED, topic_mastery
from .skillmap import SkillMap
from .daily import RELEARN_GAP
from .study import AI_CARD_CEILING, SYSTEM, StudyError, _int, generate_fast, generate_light, new_id, now_iso, parse_json, sysfor, today

READY_AT = dtime(0, 5)          # the next day's session is written at 12:05 am Singapore time
WRITING = {"english", "ss", "social studies"}          # skills, not facts: planned and self-checked, never AI-marked
# a topic drill from Weak spots: the 10 questions its button promises (fewer only if Cyph cannot write more)
DRILL = 10
DEVICES = {"phone": {"minutes": 8, "cards": 10, "questions": 1}, "desk": {"minutes": 15, "cards": 14, "questions": 2}}
CARD_SECS = 22
DRILL_MIN = 4               # a fix-it drill: 3 tiny questions
DEFAULT_MINUTES = {"desk": 30, "phone": 10}   # tonight's mission when he has not said how long he has
GOAL_TARGET = 30               # daily goal in work units: 1 per card review, 3 per marked attempt (kv "goal" overrides)
USUAL_NUDGE, LATE_NUDGE, LAST_NUDGE = "20:00", "21:30", "22:00"
FLAGS = {"not_in_notes": "I only ask from your own worksheets for this topic now.",
         "wrong": "Binned. I will double-check the answer key before I ask anything like it.",
         "confusing": "Binned. I will keep questions on this topic shorter and plainer."}


def _j(v, default):
    try:
        return json.loads(v) if v else default
    except ValueError:
        return default


def _num(v):
    """A plain number out of a model field or his typing ("0.30 g", "3/4", "1.2e3"); None if there is none."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    s = str(v or "").replace(",", "").replace("−", "-").strip()
    m = re.fullmatch(r"\s*(-?\d+(?:\.\d+)?)\s*/\s*(-?\d+(?:\.\d+)?)\s*[^\d]*", s)
    if m and float(m.group(2)):
        return float(m.group(1)) / float(m.group(2))
    m = re.search(r"-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?", s)
    return float(m.group(0)) if m else None


def close(a, b) -> bool:
    """Equal as a student would write it: within 1.5%, so 0.3 and 0.30 and 0.298 all match 0.30."""
    if a is None or b is None:
        return False
    return abs(a - b) <= max(0.015 * abs(b), 1e-9)


def scheme_of(raw, marks=1) -> list[dict]:
    """Scheme points as a clean list, whatever shape they arrived in (a list of points, or a line of text)."""
    pts = []
    if isinstance(raw, str):
        got = parse_json(raw) if raw.strip().startswith("[") else None
        raw = got if isinstance(got, list) else [x.strip() for x in re.split(r"[;\n]+", raw) if x.strip()]
    for p in raw or []:
        if isinstance(p, dict) and str(p.get("point") or "").strip():
            pts.append({"point": str(p["point"]).strip()[:300], "marks": max(1, min(10, _int(p.get("marks"), 1))), "final": bool(p.get("final")),
                        "type": str(p.get("type") or "").strip().upper()[:1] if str(p.get("type") or "").strip().upper()[:1] in ("M", "A", "B") else ""})
        elif isinstance(p, str) and p.strip():
            pts.append({"point": p.strip()[:300], "marks": 1, "final": False})
    return pts[:12]


def quick_of(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    opts = [str(o).strip()[:120] for o in (raw.get("options") or []) if str(o).strip()][:4]
    ci = _int(raw.get("correct"), -1)
    if len(opts) < 2 or not 0 <= ci < len(opts):
        return None
    return {"ask": str(raw.get("ask") or "").strip()[:600], "options": opts, "correct": ci,
            "final_label": str(raw.get("final_label") or "").strip()[:60], "explain": str(raw.get("explain") or "").strip()[:300]}


def page_png(mime: str, data: bytes, page: int) -> bytes | None:
    """One page of a PDF as a picture, so a question keeps its real diagram. None when it cannot be drawn."""
    if mime != "application/pdf":
        return None
    try:
        import pypdfium2 as pdfium
        from .flow_import import PDFIUM_LOCK
        with PDFIUM_LOCK:
            doc = pdfium.PdfDocument(data)
            try:
                if not 1 <= page <= len(doc):
                    return None
                pg = doc[page - 1]
                bm = None
                try:
                    bm = pg.render(scale=1.6)
                    img = bm.to_pil().convert("RGB")
                finally:
                    if bm is not None:
                        bm.close()
                    pg.close()
            finally:
                doc.close()
        buf = io.BytesIO()
        img.save(buf, "PNG")
        return buf.getvalue()
    except Exception:
        return None


def save_questions(st, src: dict, raw: list, topic, meta: dict | None = None, data: bytes | None = None, origin="source") -> list[str]:
    """Store questions read from a source (or written by Cyph). Returns the new ids."""
    out, pages = [], {}
    for q in raw[:20]:
        if not isinstance(q, dict) or not str(q.get("text") or "").strip():
            continue
        scheme = scheme_of(q.get("scheme"))
        marks = sum(p["marks"] for p in scheme) or max(1, min(100, _int(q.get("marks"), 1)))
        fig = None
        if q.get("figure") and meta and data:
            if meta["mime"].startswith("image/"):
                fig = src["file_id"]                    # a photo is its own figure
            else:
                pg = max(1, _int(q.get("page"), 1))
                if pg not in pages:
                    png = page_png(meta["mime"], data, pg)
                    pages[pg] = st.put_file(f"{src['title']} p{pg}.png", "image/png", png) if png else None
                fig = pages[pg]
        qid = new_id("q")
        quick = quick_of(q.get("quick"))
        spec = ans.key_from(q.get("answers"), answer=str(q.get("answer") or ""), numeric=q.get("numeric"), unit=str(q.get("unit") or ""))
        spec["show"] = bool(q.get("show")) or bool(re.search(r"\b(show that|prove that|verify that|show that)\b", str(q.get("text") or ""), re.I))
        st.run("INSERT INTO questions(id,subject_id,topic_id,source_id,origin,ref,text,marks,scheme,answer,numeric,unit,key,quick,figure,state,created,keyspec) "
               "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (qid, src["subject_id"], None, src.get("id"), origin,
                str(q.get("ref") or "")[:20], str(q["text"]).strip()[:4000], marks, json.dumps(scheme), str(q.get("answer") or "")[:2000],
                spec["values"][0] if spec["values"] else (_num(q.get("numeric")) if q.get("numeric") is not None else None), str(q.get("unit") or "")[:20],
                "printed" if origin == "source" and q.get("key") == "printed" else "cyph", json.dumps(quick) if quick else "", fig,
                "active", now_iso(), json.dumps(spec)))
        st.file_topic("questions", qid, src["subject_id"], str(q.get("topic") or topic or "General"))
        out.append(qid)
    return out



def interleave(cards: list[dict], key: str = "topic_id") -> list[dict]:
    """Mix cards across topics: one from each topic in turn (topics in the order they first appear), each topic keeping its
    own order. A session never hands over a whole topic's worth in a row while another topic still has cards."""
    groups: dict = {}
    for c in cards:
        groups.setdefault(c.get(key) or "", []).append(c)
    out, queues = [], list(groups.values())
    while queues:
        out += [q.pop(0) for q in queues]
        queues = [q for q in queues if q]
    return out


def streak_of(met_days: set, on: date, freezes_per_week: int = 1) -> dict:
    """Days in a row he met the goal, walking back from today. Today counts only once met; an unmet today breaks nothing.
    A missed day is frozen when the day before it was met and its ISO week (Mon-Sun) has a freeze left; otherwise the walk stops."""
    today_met = on.isoformat() in met_days
    days, frozen, used = (1 if today_met else 0), [], {}
    d = on - timedelta(days=1)
    while True:
        if d.isoformat() in met_days:
            days += 1
        else:
            week = d.isocalendar()[:2]
            if (d - timedelta(days=1)).isoformat() in met_days and used.get(week, 0) < freezes_per_week:
                used[week] = used.get(week, 0) + 1
                frozen.append(d.isoformat())
            else:
                break
        d -= timedelta(days=1)
    return {"days": days, "frozen": frozen, "today_met": today_met}

class Engine:
    def __init__(self, svc, projects=None):
        self.svc, self.st, self.projects = svc, svc.store, projects or (lambda: "")
        self.dissect = Dissector(self)
        self.mistakes = Mistakes(self)
        self.skills = SkillMap(self)
        self._starting, self._teaching, self._asking = threading.Lock(), threading.Lock(), threading.Lock()
        self._last_start: tuple | None = None           # (what was asked for, when it opened, session id)
        self._readied: set = set()                      # (day, topic, device) already prepared

    def _off_clock(self, job):
        """Run a model job in the background. It never raises: whatever needs the result later tries again itself."""
        def go():
            try:
                job()
            except Exception as e:
                logging.getLogger("cyph.study").info("getting ready: %s", type(e).__name__)
        threading.Thread(target=go, name="study-ready", daemon=True).start()

    def _get_ready(self, topic, device):
        """Write the planned topic's lesson and questions while he is still looking at Today, so START has them. Once a day each."""
        key = (today().isoformat(), topic["id"], device)
        if not self.svc.background or key in self._readied:
            return
        self._readied.add(key)

        def job():
            if self._needs_lesson(topic):
                self.lesson(topic)
            self._questions_for(topic, DEVICES[device]["questions"], device)
        self._off_clock(job)

    def prepare_day(self, at=None) -> bool:
        """At 12:05 am the day's planned topic gets its lesson and questions written, so START finds them ready (his choice,
        2026-12-17). Once a day; Today's own getting-ready is the backup when this could not run or failed."""
        at = at or datetime.now(TZ)
        day = at.date().isoformat()
        if at.time() < READY_AT or self.kv("day_ready") == day:
            return False
        self.kv("day_ready", day)
        topic = self.plan("desk").get("topic")
        if not topic:
            return True
        self._readied.add((day, topic["id"], "desk"))
        if self._needs_lesson(topic):
            self.lesson(topic)
        self._questions_for(topic, DEVICES["desk"]["questions"], "desk")
        logging.getLogger("cyph.study").info("study: today's session is ready (%s)", topic.get("name", topic["id"]))
        return True

    def keep_days_ready(self, every: float = 60) -> threading.Event:
        """The server's clock for prepare_day: it looks once a minute and keeps going whatever goes wrong. Set the event to stop."""
        stop = threading.Event()

        def run():
            while not stop.is_set():
                try:
                    self.prepare_day()
                except Exception as e:
                    logging.getLogger("cyph.study").warning("study: getting the day ready failed: %s", type(e).__name__)
                stop.wait(every)
        threading.Thread(target=run, name="study-day-ready", daemon=True).start()
        return stop

    @property
    def ai(self):
        return self.svc.ai

    # ---- small helpers ---------------------------------------------------------------------------
    def kv(self, k, v=None):
        if v is None:
            r = self.st.one("SELECT v FROM kv WHERE k=?", (k,))
            return r["v"] if r else None
        self.st.run("INSERT OR REPLACE INTO kv VALUES(?,?)", (k, str(v)))
        return v

    def _subj(self, sid):
        return self.st.one("SELECT * FROM subjects WHERE id=?", (sid,)) or {"id": sid, "name": "", "color": "#d9984a"}

    def _topic(self, tid):
        return self.st.one("SELECT * FROM topics WHERE id=?", (tid,)) if tid else None

    def _find_subject(self, name):
        """A subject from a name the model gave; None instead of an error when it made one up."""
        try:
            return self.st.subject(str(name or "").strip()) if str(name or "").strip() else None
        except StudyError:
            return None

    def writing(self, subject_id) -> bool:
        return self._subj(subject_id)["name"].strip().lower() in WRITING

    # ---- strength: one number per topic, shown as a word (cyph.core.mastery is the one model) --------
    def strength(self, tid) -> dict:
        """Topic mastery: FSRS recall on its cards plus marked work. Self-report never counts."""
        return topic_mastery(self.st, tid)

    def topics(self, subject_id=None) -> list[dict]:
        rows = self.st.q("SELECT t.*, s.name AS subject, s.color AS color, "
                         "(SELECT COUNT(*) FROM cards c WHERE c.topic_id=t.id AND c.state='approved') AS cards, "
                         "(SELECT COUNT(*) FROM questions q WHERE q.topic_id=t.id AND q.state='active' AND IFNULL(q.origin,'')!='drill') AS questions, "
                         "(SELECT COUNT(*) FROM notes n WHERE n.topic_id=t.id) AS notes FROM topics t JOIN subjects s ON s.id=t.subject_id"
                         + (" WHERE t.subject_id=?" if subject_id else "") + " ORDER BY t.name", (subject_id,) if subject_id else ())
        for r in rows:
            r.update(self.strength(r["id"]))
        return rows

    def weakest(self, n=3, subject_id=None) -> list[dict]:
        """Topics to work on, worst first. A test coming up pushes its topics to the front."""
        boost = self._test_topics()
        rows = [t for t in self.topics(subject_id) if t["label"] != "solid" and t.get("code") != "unfiled"       # Unfiled is a tray, not a topic to teach
                and (t["cards"] or t["questions"] or t["notes"] or self._is_math(t["subject_id"]))]
        def rank(t):
            s = 50 if t["score"] is None else t["score"]
            return s - (60 if t["id"] in boost else 0)
        rows.sort(key=rank)
        for t in rows:
            t["test"] = boost.get(t["id"], "")
        return rows[:n]

    def _tests(self, within=7):
        lo, hi = today().isoformat(), (today() + timedelta(days=within)).isoformat()
        return [t for t in self.st.tests() if lo <= t["date"] <= hi]

    def _test_topics(self) -> dict:
        out = {}
        for t in self._tests():
            for name in t.get("topics") or []:
                row = self.st.one("SELECT id FROM topics WHERE subject_id=? AND lower(name)=lower(?)", (t["subject_id"], str(name)))
                if row:
                    out[row["id"]] = t["date"]
        return out

    # ---- what a session would hold ------------------------------------------------------------------
    def _last_active(self):
        a = self.st.one("SELECT MAX(at) m FROM reviews")["m"]
        b = self.st.one("SELECT MAX(at) m FROM attempts")["m"]
        got = max([x[:10] for x in (a, b) if x] or [""])
        return date.fromisoformat(got) if got else None

    def done_today(self) -> bool:
        day = today().isoformat()
        return bool(self.st.one("SELECT 1 FROM sessions WHERE day=? AND state='done'", (day,)))

    # ---- goal, streak, nudges ----------------------------------------------------------------------
    def _work_by_day(self, since: date) -> dict:
        """Work units per day since a date: 1 per card review, 3 per marked attempt. Self-report counts for nothing."""
        out: dict = {}
        for r in self.st.q("SELECT substr(at,1,10) d, COUNT(*) n FROM reviews WHERE substr(at,1,10)>=? GROUP BY d", (since.isoformat(),)):
            out[r["d"]] = out.get(r["d"], 0) + r["n"]
        marks = ",".join("?" * len(MARKED))
        for r in self.st.q(f"SELECT substr(at,1,10) d, COUNT(*) n FROM attempts WHERE kind IN ({marks}) AND substr(at,1,10)>=? GROUP BY d",
                           (*MARKED, since.isoformat())):
            out[r["d"]] = out.get(r["d"], 0) + 3 * r["n"]
        return out

    def _target(self) -> int:
        return max(1, _int(self.kv("goal"), GOAL_TARGET))

    def goal(self, on: date | None = None) -> dict:
        on = on or today()
        done = self._work_by_day(on).get(on.isoformat(), 0)
        target = self._target()
        return {"done": done, "target": target, "met": done >= target}

    def set_goal(self, target) -> dict:
        t = _int(target, 0)
        if not 1 <= t <= 500:
            raise StudyError("a goal is 1 to 500")
        self.kv("goal", t)
        self.svc.changed("study")
        return self.goal()

    def streak(self, on: date | None = None) -> dict:
        on = on or today()
        target = self._target()
        since = on - timedelta(days=120)
        met = {d for d, n in self._work_by_day(since).items() if n >= target}
        # a finished session counts the day too: a mission done under the goal is still a day he studied
        met |= {r["day"] for r in self.st.q("SELECT DISTINCT day FROM sessions WHERE state='done' AND day>=?", (since.isoformat(),))}
        return streak_of(met, on)

    def _usual_time(self) -> str:
        """The median start time of the last 14 days' sessions, rounded to 15 minutes; 20:00 with no history."""
        since = (today() - timedelta(days=14)).isoformat()
        mins = []
        for r in self.st.q("SELECT started FROM sessions WHERE day>=?", (since,)):
            try:
                t = datetime.fromisoformat(r["started"]).astimezone(TZ)
            except (TypeError, ValueError):
                continue
            mins.append(t.hour * 60 + t.minute)
        if not mins:
            return USUAL_NUDGE
        mins.sort()
        m = mins[len(mins) // 2] if len(mins) % 2 else (mins[len(mins) // 2 - 1] + mins[len(mins) // 2]) // 2
        m = min(23 * 60 + 45, int(round(m / 15.0)) * 15)
        return f"{m // 60:02d}:{m % 60:02d}"

    def nudges(self, on: date | None = None, days: int = 2) -> list[dict]:
        """Phone reminders for the next days: the usual time and a late one, moved out of planned blocks. The text is fixed
        when scheduled, so it says the mission's size and first step, nothing that goes stale within the evening."""
        on = on or today()
        p = self.plan("desk")
        if p["kind"] in ("empty", "idle"):
            return []
        first = p["steps"][0]["label"] if p["steps"] else "cards"
        hm = lambda s: int(s[:2]) * 60 + int(s[3:5])
        last = hm(LAST_NUDGE)
        out = []
        for i in range(max(1, int(days))):
            day = on + timedelta(days=i)
            if day == today() and self.goal(day)["met"]:
                continue
            blocks = []
            if self.svc.planner:
                for e in self.svc.planner.range(day, 1):
                    if not e.get("time") or e.get("date") != day.isoformat() or e.get("status") in ("done", "skipped", "cancelled"):
                        continue
                    s = datetime.fromisoformat(e["start"]).astimezone(TZ)
                    a = s.hour * 60 + s.minute
                    blocks.append((a, a + int(e.get("duration_min") or 0)))
            placed = []
            for name, at, title, text in (("usual", hm(self._usual_time()), "Mission ready", f"{p['minutes']} min: {first}"),
                                          ("late", hm(LATE_NUDGE), "Still time", f"{p['minutes']} min, then you're free")):
                for _ in range(5):                       # blocks can chain: one ends where the next begins
                    cover = next((b for b in blocks if b[0] <= at < b[1]), None)
                    if not cover:
                        break
                    at = cover[1] + 5
                if at > last or any(abs(at - x) < 15 for x in placed):
                    continue
                placed.append(at)
                when = datetime.combine(day, datetime.min.time(), tzinfo=TZ) + timedelta(minutes=at)
                out.append({"key": f"study:{day.isoformat()}:{name}", "at": when.isoformat(), "kind": "nudge", "title": title, "text": text})
        return out

    def budget(self, on: date | None = None) -> dict:
        """What today holds for cards: new cards left in the daily budget and the whole due pile, shown, never hidden."""
        on = on or today()
        c = self.st.daily.counts(on)
        due = self.st.one("SELECT COUNT(*) n, SUM(due<?) o FROM cards WHERE state='approved' AND last_review IS NOT NULL AND due<=?",
                          (on.isoformat(), on.isoformat()))
        n = due["n"] or 0
        return {"new_today": self.st.new_today(on), "due": n, "overdue": due["o"] or 0, "review_minutes": math.ceil(n * CARD_SECS / 60),
                **c, "minutes_left": math.ceil(c["today_left"] * CARD_SECS / 60)}

    def _due_cards(self, subject_id=None, limit=200, on: date | None = None) -> list[dict]:
        """Everything due, with no daily cap: a test tomorrow or a comeback looks past today's list."""
        return self.st.daily.due(subject_id, on)[:limit]

    def _has_material(self, t) -> bool:
        return bool(t["questions"] or t["notes"] or self._is_math(t["subject_id"]))      # maths questions come from the syllabus topic itself

    def _quiet_days(self, subject_id) -> int:
        """Days since he last did anything in this subject (a big number if never)."""
        a = self.st.one("SELECT MAX(at) m FROM attempts WHERE subject_id=?", (subject_id,))["m"]
        b = self.st.one("SELECT MAX(r.at) m FROM reviews r JOIN cards c ON c.id=r.card_id WHERE c.subject_id=?", (subject_id,))["m"]
        got = max([x[:10] for x in (a, b) if x] or [""])
        return (today() - date.fromisoformat(got)).days if got else 999

    # ---- "test me" flags ---------------------------------------------------------------------------
    def flag_topic(self, tid: str, reason: str) -> None:
        """Ask for this topic in a coming mission. One unused flag per topic: a second one is dropped."""
        if self.st.one("SELECT 1 FROM flags WHERE topic_id=? AND used=''", (tid,)):
            return
        self.st.run("INSERT INTO flags(id, topic_id, reason, created, used) VALUES(?,?,?,?,'')", (new_id("f"), tid, str(reason)[:200], now_iso()))

    def flags(self) -> list[dict]:
        """Unused flags, oldest first, with the topic's name."""
        return self.st.q("SELECT f.id, f.topic_id, t.name, f.reason, f.created FROM flags f JOIN topics t ON t.id=f.topic_id "
                         "WHERE f.used='' ORDER BY f.created, f.rowid")

    def _pick_topic(self, skip=(), subject_id=None):
        """The weakest topic, except that no subject goes quiet: one nobody has touched for 3 days (2 with a test within two weeks) gets
        the next session, whatever else is weak. Otherwise one subject with lots of material would take every session.
        A topic he flagged (a debrief said it was shaky) comes first of all, oldest flag first, when it has material."""
        flagged = [f["topic_id"] for f in self.flags() if f["topic_id"] not in skip]
        if flagged:
            pool = {t["id"]: t for t in self.topics(subject_id) if t.get("code") != "unfiled" and self._has_material(t)}
            hit = next((pool[f] for f in flagged if f in pool), None)
            if hit:
                return hit
        rows = [t for t in self.weakest(40, subject_id) if t["id"] not in skip and self._has_material(t)]
        if not rows:
            return None
        if subject_id is None:
            soon = {t["subject_id"] for t in self._tests(14)}
            late = {}
            for t in rows:
                sid = t["subject_id"]
                if sid not in late:
                    late[sid] = self._quiet_days(sid)
            due = [(late[sid] - (1 if sid in soon else 0), sid) for sid in late if late[sid] >= (2 if sid in soon else 3)]
            if due:
                sid = max(due)[1]
                return next(t for t in rows if t["subject_id"] == sid)
        top = rows[0]
        if len(rows) > 1 and top["id"] == self._yesterday_topic():          # a different weak topic from yesterday, when there is one
            alt = next((t for t in rows[1:4] if t["label"] in ("new", "weak") and t["id"] != top["id"]), None)
            if alt:
                return alt
        return top

    def _yesterday_topic(self):
        """The topic of the most recent session before today, so the days do not all look the same."""
        r = self.st.one("SELECT info FROM sessions WHERE day<? ORDER BY day DESC, started DESC LIMIT 1", (today().isoformat(),))
        return _j(r["info"], {}).get("topic") if r else None

    def _retry(self, skip_topic=None):
        """One question he got wrong a couple of days ago (or argued about) and has not got right since."""
        cut = (today() - timedelta(days=2)).isoformat()
        for a in self.st.q("SELECT * FROM attempts WHERE question_id IS NOT NULL AND (score<max OR disputed=1) AND substr(at,1,10)<=? ORDER BY at DESC LIMIT 30", (cut,)):
            q = self.st.one("SELECT * FROM questions WHERE id=? AND state='active'", (a["question_id"],))
            if not q or q["topic_id"] == skip_topic:
                continue
            later = self.st.one("SELECT 1 FROM attempts WHERE question_id=? AND at>? AND score>=max AND disputed=0", (q["id"], a["at"]))
            if not later:
                return q
        return None

    def _homework(self):
        lim = (today() + timedelta(days=1)).isoformat()
        return self.st.one("SELECT * FROM homework WHERE done=0 AND due<=? ORDER BY due LIMIT 1", (lim,))

    @staticmethod
    def _cmin(n: int) -> int:
        """Minutes for n cards at CARD_SECS each, rounded up."""
        return max(1, math.ceil(n * CARD_SECS / 60))

    @staticmethod
    def _st(label, sub, mins, kind, count, device="any") -> dict:
        return {"label": label, "sub": sub, "min": int(mins), "kind": kind, "count": int(count), "device": device}

    def plan(self, device="desk", kind="", topic_id=None, skip_topics=(), minutes: int | None = None) -> dict:
        """What START would run right now. Pure reading: nothing is created or asked of the model.
        minutes (default DEFAULT_MINUTES[device]) sizes the path: under 8 it is cards only; otherwise a questions step, cards for the
        rest, and on desk a paragraph or retry when 10 minutes are left. Trailing steps go until it fits, never the first."""
        device = "phone" if device == "phone" else "desk"
        dev = DEVICES[device]
        M = max(1, min(240, _int(minutes, DEFAULT_MINUTES[device]))) if minutes is not None else DEFAULT_MINUTES[device]
        has = self.st.one("SELECT (SELECT COUNT(*) FROM cards WHERE state='approved') c, (SELECT COUNT(*) FROM questions WHERE state='active') q, (SELECT COUNT(*) FROM notes) n")
        if not (has["c"] or has["q"] or has["n"]) and not any(self._is_math(x["id"]) and self.st.one("SELECT 1 FROM topics WHERE subject_id=?", (x["id"],)) for x in self.st.subjects()):
            return {"kind": "empty", "minutes": 0, "steps": [], "headline": "My brain is empty. Feed me one page and I will have a session ready before you put the phone down."}
        steps, out = [], {"kind": "normal" if kind in ("", "more") else kind, "cards": [], "topic": None, "retry": None, "homework": None, "paragraph": None, "subject": None, "drill": None}
        if kind == "mini":
            cards = self.st.daily.cards()[:3] or self.st.q("SELECT c.*, t.name AS topic FROM cards c LEFT JOIN topics t ON t.id=c.topic_id WHERE c.state='approved' ORDER BY c.due LIMIT 3")
            out["cards"] = [c["id"] for c in interleave(cards)]
            return {**out, "minutes": 2, "headline": "Three cards. That is the whole deal.", "steps": [self._st(f"{len(cards)} cards", "then you are done", 2, "cards", len(cards))]}
        if kind == "topic" and topic_id:
            t = next((x for x in self.topics() if x["id"] == topic_id), None)
            if not t:
                raise StudyError("no such topic", 404)
            cards = self.st.q("SELECT id FROM cards WHERE topic_id=? AND state='approved' ORDER BY due LIMIT 6", (topic_id,))
            out.update(cards=[c["id"] for c in cards], topic=t, kind="topic")
            steps = ([self._st(f"{len(cards)} cards", t["name"], self._cmin(len(cards)), "cards", len(cards))] if cards else []) + \
                    ([self._st(t["name"], f"{DRILL} questions, marked by Cyph", DRILL * 3, "questions", DRILL)] if self._has_material(t) else [])
            return {**out, "minutes": sum(s["min"] for s in steps) or 1, "steps": steps, "headline": f"{t['name']}, and only {t['name']}. Let us go."}
        tests = [t for t in self._tests(1)]
        last = self._last_active()
        hw = self._homework()
        if hw and not kind:
            out.update(kind="homework", homework=hw)
            s = self._subj(hw["subject_id"])["name"]
            return {**out, "minutes": 15, "headline": f"Homework first: {hw['title']}. Doing it counts as today's session.",
                    "steps": [self._st(f"{s}: {hw['title']}", "due " + hw["due"], 15, "homework", 1)]}
        if tests and not kind:
            t = tests[0]
            sid = t["subject_id"]
            name = self._subj(sid)["name"]
            cards = self._due_cards(sid, max(5, (M - 18) * 60 // CARD_SECS))
            tt = [x for x in self.topics(sid) if x["id"] in self._test_topics() or not t.get("topics")]
            tt.sort(key=lambda x: 50 if x["score"] is None else x["score"])
            ready = [x["name"] for x in tt if x["label"] == "solid"]
            notyet = [x["name"] for x in tt if x["label"] in ("weak", "new")]
            line = f"{name} only. Honest report: " + (", ".join(notyet[:2]) + (" is" if len(notyet[:2]) == 1 else " are") + " not ready" if notyet else "you look ready") + \
                   (", " + ready[0] + " is solid." if ready else ".")
            out.update(kind="prep", cards=[c["id"] for c in interleave(cards)], subject=sid, prep_topics=[x["id"] for x in tt[:4] if self._has_material(x)], test=t)
            steps = [self._st(x["name"], "questions until it sticks", 6, "questions", 2) for x in tt[:3] if self._has_material(x)]
            if cards:
                steps.append(self._st(f"{name} cards", f"{len(cards)} to go", self._cmin(len(cards)), "cards", len(cards)))
            steps = steps or [self._st(name, "cards", 5, "cards", 0)]
            return {**out, "minutes": 25, "headline": line, "steps": steps}
        if last and (today() - last).days >= 5 and not kind:
            cards = sorted(self._due_cards(), key=lambda c: -(self.st.recall(c) or 0)) or self.st.daily.cards()
            cards = cards[:max(3, min(8, M * 60 // CARD_SECS))]      # the ones he nearly knows
            if cards:
                out.update(kind="comeback", cards=[c["id"] for c in interleave(cards)])
                return {**out, "minutes": 6, "headline": "You vanished. I napped. No lecture. Six easy minutes to warm up.",
                        "steps": [self._st("A few cards you nearly know", "the rest can wait", 6, "cards", len(cards))]}
        def take(n):                                     # the next n of today's one list, in its order
            return self.st.daily.cards()[:max(0, n)]

        def card_step(cs):
            names = sorted({self._subj(c["subject_id"])["name"] for c in cs})
            return self._st("A few cards" if len(cs) > 3 else f"{len(cs)} cards", " and ".join(names[:3]), self._cmin(len(cs)), "cards", len(cs))

        topic = None
        if M < 8:                                        # a few minutes: cards only
            cards = take(max(3, M * 60 // CARD_SECS))
            if cards:
                steps.append(card_step(cards))
        else:
            topic = self._pick_topic(skip_topics)
            qmin = (4 if device == "phone" else 7) if topic else 0
            due = self.mistakes.due_pattern()
            dmin = DRILL_MIN if due else 0               # the fix-it drill's minutes are kept back before cards fill the rest
            cards = take(max(0, (M - qmin - dmin) * 60 // CARD_SECS))
            if cards:
                steps.append(card_step(cards))
            if topic:
                n = dev["questions"]
                steps.append(self._st(("Weak spot: " if topic["label"] == "weak" else "") + topic["name"],
                                      ("plan an answer" if self.writing(topic["subject_id"]) else f"{n} question{'s' if n > 1 else ''}, marked by Cyph"),
                                      qmin, "questions", n))
            if due:
                out["drill"] = due["id"]
                steps.append(self._st(f"Fix-it drill: {due['name']}", "3 tiny questions", DRILL_MIN, "drill", 3))
            if device != "phone" and M - sum(s["min"] for s in steps) >= 10:
                para = self._paragraph_due()
                if para:
                    out["paragraph"] = para["id"]
                    steps.append(self._st(f"Weekly paragraph: {self._subj(para['subject_id'])['name']}", "one real question, you check it", 10, "paragraph", 1, "desk"))
                else:
                    rq = self._retry(topic["id"] if topic else None)
                    if rq:
                        out["retry"] = rq["id"]
                        tn = (self._topic(rq["topic_id"]) or {}).get("name", "")
                        steps.append(self._st("Second try: " + tn, "a question that got away", 4, "retry", 1))
            while len(steps) > 1 and sum(s["min"] for s in steps) > M:      # fit the minutes: trailing steps go, never the first
                gone = steps.pop()
                if gone["kind"] == "questions":
                    topic = None
                elif gone["kind"] in ("paragraph", "retry", "drill"):
                    out[gone["kind"]] = None
        out["cards"] = [c["id"] for c in cards]
        out["topic"] = topic
        if not steps:
            return {**out, "kind": "idle", "minutes": 0, "steps": [], "headline": "Nothing due and nothing weak. Go build something. I will guard the cards."}
        return {**out, "minutes": sum(s["min"] for s in steps), "steps": steps, "headline": self._headline(topic, cards)}

    def _headline(self, topic, cards) -> str:
        if not topic:
            return "Cards only today. Quick lap, then you are free."
        name = topic["name"]
        if topic.get("test"):
            d = (date.fromisoformat(topic["test"]) - today()).days
            when = "today" if d <= 0 else "tomorrow" if d == 1 else f"in {d} days"
            return f"{name} first, the test is {when}."
        week = (today() - timedelta(days=7)).isoformat()
        slips = self.st.one("SELECT COUNT(*) n FROM attempts WHERE topic_id=? AND score<max AND at>=?", (topic["id"], week))["n"]
        if slips >= 2:
            return f"{name} first. It tripped you {slips} times this week, so today we trip it back."
        if topic["label"] == "new":
            return f"{name} is new. I will show you one, then you do one."
        return f"{name} first. It is your wobbliest thing right now. Not for long."

    def _paragraph_due(self):
        """Once a week per writing subject, on a real question from his own papers."""
        week = (today() - timedelta(days=7)).isoformat()
        for s in self.st.subjects():
            if s["name"].lower() not in WRITING:
                continue
            if self.st.one("SELECT 1 FROM attempts WHERE subject_id=? AND kind='paragraph' AND at>=?", (s["id"], week)):
                continue
            q = self.st.one("SELECT q.* FROM questions q WHERE q.subject_id=? AND q.origin='source' AND q.state='active' "
                            "ORDER BY (SELECT MAX(at) FROM attempts a WHERE a.question_id=q.id) IS NOT NULL, created LIMIT 1", (s["id"],))
            if q:
                return q
        return None

    # ---- the front of Study -----------------------------------------------------------------------
    def now(self, device="desk", minutes=None) -> dict:
        try:
            self.st.maybe_fit(today())                               # a kv check; refits at most weekly, only past 1000 reviews
        except Exception as e:                                       # a bad refit keeps the old weights; it never blanks Today
            logging.getLogger("cyph.study").warning("FSRS refit failed, keeping the old weights: %s", e)
        day = today().isoformat()
        open_s = self.st.one("SELECT * FROM sessions WHERE state='open' AND day=? ORDER BY started DESC LIMIT 1", (day,))
        done = self.done_today()
        p = self.plan(device, minutes=minutes)
        if p.get("topic") and not open_s and not done:
            self._get_ready(p["topic"], "phone" if device == "phone" else "desk")
        tests = self._tests(14)
        test = None
        if tests:
            t = tests[0]
            test = {"id": t["id"], "title": t["title"], "subject": self._subj(t["subject_id"])["name"], "date": t["date"],
                    "days": (date.fromisoformat(t["date"]) - today()).days}
        deb = self.st.one("SELECT * FROM debriefs WHERE day=? ORDER BY created DESC LIMIT 1", (day,))
        src = self.st.q("SELECT id, title, status FROM sources WHERE substr(created,1,10)=? ORDER BY created DESC", (day,))
        notes = self.svc.checks.pages(1, queue=False)                # Today never starts a check
        # today's notes only: pages(1) reaches back to yesterday, and a blurt's gaps are marked on its own page
        blank = {r["id"] for r in self.st.q("SELECT id FROM pages WHERE substr(updated,1,10)=? AND COALESCE(strokes,'[]') IN ('[]','')", (day,))}
        notes = {**notes, "pages": [pg for pg in notes["pages"]
                                    if pg["updated"][:10] == day and pg.get("kind") != "blurt" and pg["page_id"] not in blank]}
        ns = [pg["check"] for pg in notes["pages"] if pg["check"]]
        seen: list[str] = []
        for pg in notes["pages"]:
            if pg["short"] and pg["short"] not in seen:
                seen.append(pg["short"])
        notes_line = {"quiet": notes["quiet"], "unchecked": sum(1 for pg in notes["pages"] if pg["check"] is None),
                      "gaps": sum(c["gaps"] for c in ns if c["state"] == "done"), "pages": len(notes["pages"]), "subjects": seen}
        state = "empty" if p["kind"] == "empty" else "open" if open_s else "done" if done else "idle" if p["kind"] == "idle" else "ready"
        return {"state": state, "kind": p["kind"], "minutes": p["minutes"], "headline": p["headline"],
                "steps": p["steps"], "session": open_s["id"] if open_s else None, "session_device": open_s["device"] if open_s else None,
                "weak": [{"id": t["id"], "name": t["name"], "subject": t["subject"], "label": t["label"], "score": t["score"], "test": t.get("test", "")} for t in self.weakest(3)],
                "test": test, "debrief": {"done": bool(deb), "result": _j(deb["result"], None) if deb else None, "open": bool(deb and deb["state"] == "open")},
                "inbox": {"today": len(src), "reading": sum(1 for s in src if s["status"] == "processing"), "titles": [s["title"] for s in src[:3]]},
                "homework": [{**h, "subject": self._subj(h["subject_id"])["name"]} for h in self.st.q("SELECT * FROM homework WHERE done=0 ORDER BY due")],
                "goal": self.goal(), "streak": self.streak(), "budget": self.budget(), "flags": self.flags(),
                "minutes_default": DEFAULT_MINUTES["phone" if device == "phone" else "desk"], "notes": notes_line,
                "roots": self.skills.traced(), "root_checks": self.skills.pending()}

    def nudge(self, device="phone") -> str | None:
        """The reminder line, or None when today is already done or there is nothing to do."""
        if self.done_today():
            return None
        p = self.plan(device)
        if p["kind"] in ("empty", "idle"):
            return None
        what = p["topic"]["name"] if p.get("topic") else p["steps"][0]["label"] if p["steps"] else "cards"
        return f"Home yet? {p['minutes']} minutes of {what.lower()} and I will leave you alone. Promise."

    def chat_nudge(self) -> str:
        """Once a day, a line for the chat prompt so Cyph brings the session up before the thing he was asked."""
        day = today().isoformat()
        if self.kv("nudged:" + day):
            return ""
        line = self.nudge()
        if not line:
            return ""
        self.kv("nudged:" + day, "1")
        p = self.plan("phone")
        return (f"Today's study session is not done yet ({p['minutes']} minutes: {', '.join(s['label'] for s in p['steps'])}). "
                "Before you answer, remind him of it in ONE short playful sentence and tell him the START button is right there. "
                "Then help with what he asked anyway. This is a nudge, never a condition: do not refuse, do not repeat it.")

    # ---- questions ---------------------------------------------------------------------------------
    def _rule(self, topic_id, kind) -> bool:
        return bool(self.st.one("SELECT 1 FROM rules WHERE topic_id=? AND kind=?", (topic_id, kind)))

    def _notes_for(self, topic) -> list[dict]:
        rows = self.st.q("SELECT title, body FROM notes WHERE topic_id=? ORDER BY updated DESC LIMIT 3", (topic["id"],))
        return rows or self.st.q("SELECT title, body FROM notes WHERE subject_id=? ORDER BY updated DESC LIMIT 1", (topic["subject_id"],))

    def _is_math(self, subject_id) -> bool:
        return "math" in self._subj(subject_id)["name"].strip().lower()

    def _write_questions(self, topic, n) -> list[str]:
        """Cyph writes questions from his notes (never for a topic he said to keep to worksheets). Maths needs no notes: its topics are
        skills, so questions come from the syllabus topic itself."""
        notes = self._notes_for(topic)
        math = self._is_math(topic["subject_id"])
        if (not notes and not math) or self._rule(topic["id"], "not_in_notes"):
            return []
        from .study import QUESTION_SHAPE
        plain = "; ".join(r["text"] for r in self.st.q("SELECT text FROM rules WHERE topic_id=?", (topic["id"],)))
        base = (f"Write {n} exam questions on the topic \"{topic['name']}\" " +
                ("at O-Level standard, like the real paper: a mix of short and multi-part, with marks and a mark scheme. Vary the type. "
                 "Do not use a diagram. Make the arithmetic work out cleanly and double-check every answer. " if math and not notes else
                 "using ONLY the facts in his notes below. Do not use anything that is not in the notes, and never invent a source or a quotation. ") +
                f"Reply with a JSON array, each item shaped as\n{QUESTION_SHAPE}\n" 'Set "key" to "cyph" and "ref" to "".')
        prompt = (base + (f"\nHe told you: {plain}" if plain else "") +
                  (("\n\nHis notes:\n" + "\n---\n".join(f"{x['title']}\n{x['body'][:3500]}" for x in notes)) if notes else ""))
        got = parse_json(self.ai.generate(sysfor(self._subj(topic["subject_id"])["name"]), prompt))
        if isinstance(got, dict):
            got = got.get("questions") or [got]
        if not isinstance(got, list):
            return []
        ids = save_questions(self.st, {"id": None, "subject_id": topic["subject_id"], "title": ""}, got[:n], topic["name"], origin="cyph")
        return [i for i in ids if self._verified(i)]

    def _verified(self, qid) -> bool:
        """A question Cyph wrote is only used if a second, independent solve agrees with its answer key. Disagreement bins it."""
        q = self.st.one("SELECT * FROM questions WHERE id=?", (qid,))
        spec = _j(q["keyspec"], {})
        if not spec.get("kind") or spec["kind"] == "text" or spec.get("show"):
            return True
        try:
            got = parse_json(self.ai.generate(sysfor(self._subj(q["subject_id"])["name"]),
                                              f"Solve this fully and carefully, then reply JSON {{\"final\": your final answer exactly as you would write it}}.\n\n{q['text']}"))
        except StudyError:
            return True                                    # cannot verify right now: keep it; the answer is still checked when marked
        mine = str(got.get("final")) if isinstance(got, dict) and got.get("final") is not None else ""
        ok, _ = ans.check(mine, spec)
        if ok is False:
            self.st.run("UPDATE questions SET state='binned' WHERE id=?", (qid,))
            return False
        return True

    def _questions_for(self, topic, n, device, avoid=()) -> list[dict]:
        with self._asking:                               # START waits for questions already being written instead of writing more
            return self._pick_questions(topic, n, device, avoid)

    def _pick_questions(self, topic, n, device, avoid=()) -> list[dict]:
        week = (today() - timedelta(days=7)).isoformat()
        rows = self.st.q("SELECT q.*, (SELECT MAX(at) FROM attempts a WHERE a.question_id=q.id) AS last, "
                         "(SELECT COUNT(*) FROM attempts a WHERE a.question_id=q.id AND a.score>=a.max AND a.at>=?) AS right "
                         "FROM questions q WHERE q.topic_id=? AND q.state='active' AND IFNULL(q.origin,'')!='drill'", (week, topic["id"]))
        rows = [r for r in rows if r["id"] not in avoid and not r["right"]]
        rows.sort(key=lambda r: (bool(r["last"]), r["origin"] != "source", r["last"] or ""))      # never-seen first, then the longest ago
        fresh = sum(1 for r in rows if not r["last"])
        want_new = max(0, max(n - len(rows), (n + 1) // 2 - fresh))       # every session has at least half new questions
        if want_new:
            try:
                made = set(self._write_questions(topic, want_new))
            except StudyError:
                made = set()
            rows = [r for r in self.st.q("SELECT * FROM questions WHERE topic_id=? AND state='active' AND IFNULL(origin,'')!='drill'",
                                         (topic["id"],)) if r["id"] in made] + rows
        if device == "phone" and not self.writing(topic["subject_id"]):
            rows = [r for r in rows if self._ensure_quick(r)]
        return rows[:n]

    def _ensure_quick(self, q) -> bool:
        if quick_of(_j(q["quick"], None)):
            return True
        prompt = ('Cut this question down so it can be answered on a phone by tapping. Reply JSON {"ask":..., "options": 3 or 4 short options, '
                  '"correct": index, "final_label": name of the numeric answer or "", "explain": one sentence}.\n'
                  f"Question: {q['text']}\nAnswer: {q['answer']}")
        try:
            quick = quick_of(parse_json(generate_fast(self.ai, "", SYSTEM, prompt)))
        except StudyError:
            quick = None
        if quick:
            self.st.run("UPDATE questions SET quick=? WHERE id=?", (json.dumps(quick), q["id"]))
            q["quick"] = json.dumps(quick)
        return bool(quick)

    def _needs_lesson(self, topic) -> bool:
        n = self.st.one("SELECT COUNT(*) n FROM attempts WHERE topic_id=? AND kind!='lesson'", (topic["id"],))["n"]
        return topic["label"] in ("new", "weak") and n < 2 and bool(self._notes_for(topic)) and not self.writing(topic["subject_id"])

    def lesson(self, topic, fresh=False) -> dict | None:
        """A three-minute lesson from his own notes: one worked example, then one for him. Cached per topic, written once at a time."""
        with self._teaching:
            return self._write_lesson(topic, fresh)

    def _write_lesson(self, topic, fresh) -> dict | None:
        got = None if fresh else self.st.one("SELECT body FROM lessons WHERE topic_id=?", (topic["id"],))
        if got:
            return _j(got["body"], None)
        notes = self._notes_for(topic)
        if not notes:
            return None
        projects = (self.projects() or "").strip()[:2500]
        prompt = (f"Teach \"{topic['name']}\" in under three minutes using ONLY his notes below. Reply JSON:\n"
                  '{"example": {"problem": one worked example, "steps": [3 to 5 short steps, the last is the answer]},\n'
                  ' "turn": {"ask": a problem almost identical to the example, "options": 3 short options, "correct": index, "explain": one sentence},\n'
                  ' "why": ONE plain sentence linking this topic to something he is building, ONLY if the link is real and direct; otherwise ""}\n'
                  + (f"What he is building (from his memory file):\n{projects}\n" if projects else 'He has no projects on file, so "why" is "".\n') +
                  "\nHis notes:\n" + "\n---\n".join(f"{x['title']}\n{x['body'][:3500]}" for x in notes))
        raw = parse_json(self.ai.generate(sysfor(self._subj(topic['subject_id'])['name']), prompt))
        turn = quick_of((raw or {}).get("turn") if isinstance(raw, dict) else None)
        ex = (raw or {}).get("example") if isinstance(raw, dict) else None
        if not turn or not isinstance(ex, dict) or not str(ex.get("problem") or "").strip():
            return None
        body = {"example": {"problem": str(ex["problem"])[:800], "steps": [str(s)[:300] for s in (ex.get("steps") or [])][:6]},
                "turn": turn, "source": notes[0]["title"]}
        why = str(raw.get("why") or "").strip()[:240]
        self.st.run("INSERT OR REPLACE INTO lessons VALUES(?,?,?)", (topic["id"], json.dumps(body), now_iso()))
        self.st.run("UPDATE topics SET why=? WHERE id=?", (why, topic["id"]))
        return body

    # ---- running a session ------------------------------------------------------------------------
    def start(self, device="desk", kind="", topic_id=None, minutes=None, pattern_id=None) -> dict:
        """Opens a session. Tapping START again while it is still opening gives that same session, not another one."""
        tapped = time.monotonic()
        device = "phone" if device == "phone" else "desk"
        want = (device, kind, topic_id, minutes, pattern_id)
        with self._starting:
            last = self._last_start
            if last and last[0] == want and last[1] >= tapped and self._session(last[2])["state"] == "open":
                return self.view(last[2])
            v = self._start(*want)
            self._last_start = (want, time.monotonic(), v["id"])
            return v

    def _start(self, device, kind, topic_id, minutes, pattern_id) -> dict:
        day = today().isoformat()
        drill = None
        if kind == "drill":
            if not pattern_id:
                raise StudyError("which mistake pattern?", 400)
            pat = self.st.one("SELECT * FROM patterns WHERE id=?", (pattern_id,))
            if not pat:
                raise StudyError("no such pattern", 404)
            drill = self.mistakes.make_drill(pattern_id)       # built before any open session ends: a 502 leaves his session as it was
            if not self._drill_steps(drill, device):         # checked before sessions end too: on the phone none may fit
                raise StudyError("None of that drill fits the phone. Try it on the PC or iPad." if device == "phone"
                                 else "That drill has no questions left. Try again in a bit.", 409)
            p = {"kind": "drill", "cards": [], "topic": None, "drill": pattern_id, "minutes": DRILL_MIN,
                 "steps": [self._st(f"Fix-it drill: {pat['name']}", "3 tiny questions", DRILL_MIN, "drill", 3)],
                 "headline": f"Three quick ones on {pat['name'].lower()}. Small and sharp."}
        else:
            if kind == "more":
                seen = [_j(s["info"], {}).get("topic") for s in self.st.q("SELECT info FROM sessions WHERE day=?", (day,))]
                skip, kind = tuple(x for x in seen if x), ""
                p = self.plan(device, "more", skip_topics=skip, minutes=minutes)
            else:
                p = self.plan(device, kind, topic_id, minutes=minutes)
            if p["kind"] in ("empty", "idle"):
                raise StudyError(p["headline"], 409)
            if p.get("drill"):
                try:
                    drill = self.mistakes.make_drill(p["drill"])   # also before sessions end; a failure is recorded and the step dropped
                except StudyError:
                    p = {**p, "drill": None, "steps": [s for s in p["steps"] if s["kind"] != "drill"]}
                    p["minutes"] = sum(s["min"] for s in p["steps"])
        for old in self.st.q("SELECT id FROM sessions WHERE state='open'"):
            self.st.run("UPDATE sessions SET state='ended', finished=? WHERE id=?", (now_iso(), old["id"]))
        steps = []
        if p.get("homework"):
            steps.append({"type": "homework", "homework": p["homework"]["id"]})
        if p["kind"] == "prep":
            for tid in p.get("prep_topics", []):
                t = next((x for x in self.topics(p["subject"]) if x["id"] == tid), None)
                if t:
                    steps += self._topic_steps(t, 2, device)
            steps += [{"type": "card", "card": c} for c in p["cards"]]
        else:
            steps += [{"type": "card", "card": c} for c in p["cards"]]
            if p.get("topic"):
                steps += self._topic_steps(p["topic"], DRILL if p["kind"] == "topic" else DEVICES[device]["questions"], device, later=bool(steps))
            if drill:
                ds = self._drill_steps(drill, device)
                steps += ds
                if not ds:                               # none fit this device: no promise of a drill that never comes
                    p = {**p, "drill": None, "steps": [s for s in p["steps"] if s["kind"] != "drill"]}
                    p["minutes"] = sum(s["min"] for s in p["steps"])
            if p.get("paragraph"):
                steps.append({"type": "paragraph", "question": p["paragraph"]})
            if p.get("retry"):
                rq = self.st.one("SELECT * FROM questions WHERE id=?", (p["retry"],))
                if rq and (device != "phone" or self._ensure_quick(rq)):
                    steps.append({"type": "question", "question": rq["id"], "retry": True})
        if not steps:
            raise StudyError("I have nothing to ask you yet. Snap a worksheet and I will.", 409)
        tids = sorted({x for x in (self._step_topic(s) for s in steps) if x})
        info = {"topic": p["topic"]["id"] if p.get("topic") else None, "headline": p["headline"], "minutes": p["minutes"],
                "before": {t: self.strength(t) for t in tids}, "steps": p["steps"]}
        sid = new_id("z")
        self.st.run("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)", (sid, day, p["kind"], device, json.dumps(steps), 0, "open", now_iso(), None, json.dumps(info)))
        if info["topic"]:                                # the flag that asked for this topic has had its turn
            self.st.run("UPDATE flags SET used=? WHERE topic_id=? AND used=''", (sid, info["topic"]))
        self.svc.changed("study")
        return self.view(sid)

    def _drill_steps(self, drill, device) -> list[dict]:
        steps = []
        for qid in drill["questions"]:
            q = self.st.one("SELECT * FROM questions WHERE id=? AND state='active'", (qid,))
            if not q or (device == "phone" and not self.writing(q["subject_id"]) and not self._ensure_quick(q)):
                continue
            steps.append({"type": "question", "question": qid, "drill": drill["pattern_id"]})
        return steps

    def _topic_steps(self, topic, n, device, later=False) -> list[dict]:
        """`later`: something else comes first, so a lesson nobody has written yet is written while he does that."""
        steps = []
        if self._needs_lesson(topic) and later and self.svc.background and not self.st.one("SELECT 1 FROM lessons WHERE topic_id=?", (topic["id"],)):
            steps.append({"type": "lesson", "topic": topic["id"]})
            self._off_clock(lambda: self.lesson(topic))
        elif self._needs_lesson(topic):
            try:
                if self.lesson(topic):
                    steps.append({"type": "lesson", "topic": topic["id"]})
            except StudyError:
                pass
        for q in self._questions_for(topic, n, device):
            steps.append({"type": "question", "question": q["id"]})
        return steps

    def _step_topic(self, s):
        if s["type"] == "card":
            c = self.st.one("SELECT topic_id FROM cards WHERE id=?", (s["card"],))
            return c["topic_id"] if c else None
        if s["type"] == "lesson":
            return s["topic"]
        if s["type"] in ("question", "paragraph"):
            q = self.st.one("SELECT topic_id FROM questions WHERE id=?", (s["question"],))
            return q["topic_id"] if q else None
        return None

    def _session(self, sid):
        s = self.st.one("SELECT * FROM sessions WHERE id=?", (sid,))
        if not s:
            raise StudyError("no such session", 404)
        s["steps"], s["info"] = _j(s["steps"], []), _j(s["info"], {})
        return s

    def _save(self, s):
        self.st.run("UPDATE sessions SET steps=?, pos=?, state=?, finished=?, info=? WHERE id=?",
                    (json.dumps(s["steps"]), s["pos"], s["state"], s["finished"], json.dumps(s["info"]), s["id"]))

    def _qview(self, q, device) -> dict:
        src = self.st.one("SELECT title FROM sources WHERE id=?", (q["source_id"],)) if q["source_id"] else None
        t = self._topic(q["topic_id"]) or {}
        mode = "plan" if self.writing(q["subject_id"]) else "quick" if device == "phone" else "full"
        quick = quick_of(_j(q["quick"], None)) or {}
        scheme = _j(q["scheme"], [])
        out = {"id": q["id"], "text": q["text"], "marks": q["marks"], "origin": q["origin"], "ref": q["ref"], "source": src["title"] if src else "",
               "key": q["key"], "figure": q["figure"] or None, "topic": t.get("name", ""), "topic_id": q["topic_id"],
               "subject": self._subj(q["subject_id"])["name"], "mode": mode, "why": t.get("why") or ""}
        last = self.st.one("SELECT work_id FROM attempts WHERE question_id=? AND work_id!='' ORDER BY at DESC LIMIT 1", (q["id"],))
        out["last_work"] = last["work_id"] if last else ""                 # his working from last time, to look back at on a redo
        if mode == "quick":
            out.update(ask=quick.get("ask") or q["text"], options=quick.get("options", []),
                       final_label=(quick.get("final_label") or "Final answer") if q["numeric"] is not None else "", unit=q["unit"] or "")
        if mode == "plan":
            out["plan"] = [p["point"] for p in scheme] or ([q["answer"]] if q["answer"] else [])
        return out

    def _stepview(self, s, step) -> dict:
        t = step["type"]
        res = step.get("result")
        if isinstance(res, dict) and isinstance(res.get("dissect"), dict) and res["dissect"].get("mistake"):
            res = {**res, "dissect": self.dissect.view(res["dissect"]["mistake"])}       # live: confirmed, fixed, or gone after a dispute
        base = {"type": t, "result": res}
        if t == "card":
            c = self.st.one("SELECT c.*, t.name AS topic, t.why AS why FROM cards c LEFT JOIN topics t ON t.id=c.topic_id WHERE c.id=?", (step["card"],))
            if not c:
                return {**base, "gone": True}
            if not res and s["kind"] != "topic" and c["last_review"] == today().isoformat() and c["due"] > c["last_review"]:
                return {**base, "gone": True}            # answered in the Cards tab since this session was planned
            return {**base, "card": {"id": c["id"], "front": c["front"], "back": c["back"], "topic": c["topic"] or "", "image_id": c["image_id"],
                                     "subject": self._subj(c["subject_id"])["name"], "why": c["why"] or "", "next": self.st.preview(c)}}
        if t == "lesson":
            topic = self._topic(step["topic"])
            body = _j((self.st.one("SELECT body FROM lessons WHERE topic_id=?", (step["topic"],)) or {}).get("body"), None)
            if topic and not body:                       # he got here before it was written: wait for it, or go on without it
                try:
                    body = self.lesson(topic)
                except StudyError:
                    body = None
                topic = self._topic(step["topic"])       # its "why" comes with the lesson
            if not topic or not body:
                return {**base, "gone": True}
            return {**base, "topic": topic["name"], "subject": self._subj(topic["subject_id"])["name"], "why": topic.get("why") or "",
                    "lesson": {"example": body["example"], "ask": body["turn"]["ask"], "options": body["turn"]["options"], "source": body.get("source", "")}}
        if t in ("question", "paragraph"):
            q = self.st.one("SELECT * FROM questions WHERE id=? AND state='active'", (step["question"],))
            if not q:
                return {**base, "gone": True}
            v = self._qview(q, s["device"])
            if t == "paragraph":
                v["mode"] = "paragraph"
                v["checklist"] = [p["point"] for p in _j(q["scheme"], [])] or self._checklist(q)
            return {**base, "q": v, "retry": bool(step.get("retry")), "hints": step.get("hints", [])}
        if t == "homework":
            h = self.st.one("SELECT * FROM homework WHERE id=?", (step["homework"],))
            if not h:
                return {**base, "gone": True}
            return {**base, "homework": {**h, "subject": self._subj(h["subject_id"])["name"]}}
        return {**base, "gone": True}

    def _checklist(self, q) -> list[str]:
        """What a strong answer to a writing question has. Made once and kept on the question."""
        try:
            got = parse_json(generate_fast(self.ai, "", sysfor(self._subj(q['subject_id'])['name']),
                                              "List the 3 to 5 things a top-band answer to this question must do, as short checklist lines he can tick "
                                              "himself. Reply with a JSON array of strings.\nQuestion: " + q["text"]))
        except StudyError:
            got = None
        pts = [str(x).strip()[:200] for x in got if str(x).strip()][:5] if isinstance(got, list) else []
        pts = pts or ["Answers the question that was asked", "Uses evidence from the source or text", "Explains, not just describes", "Ends with a clear judgement"]
        self.st.run("UPDATE questions SET scheme=? WHERE id=?", (json.dumps([{"point": p, "marks": 1, "final": False} for p in pts]), q["id"]))
        return pts

    def view(self, sid) -> dict:
        s = self._session(sid)
        while s["state"] == "open" and s["pos"] < len(s["steps"]) and self._stepview(s, s["steps"][s["pos"]]).get("gone"):
            s["pos"] += 1                               # something was deleted since: step over it
        if s["state"] == "open" and s["pos"] >= len(s["steps"]):
            self._finish(s)
        else:
            self._save(s)
        out = {"id": s["id"], "kind": s["kind"], "device": s["device"], "state": s["state"], "pos": s["pos"], "total": len(s["steps"]),
               "types": [x["type"] for x in s["steps"]], "headline": s["info"].get("headline", "")}
        if s["state"] == "open":
            out["step"] = self._stepview(s, s["steps"][s["pos"]])
        else:
            out["summary"] = s["info"].get("summary")
        return out

    def next(self, sid) -> dict:
        s = self._session(sid)
        if s["state"] == "open":
            s["pos"] += 1
            self._save(s)
        return self.view(sid)

    def end(self, sid) -> dict:
        s = self._session(sid)
        if s["state"] == "open":
            answered = sum(1 for x in s["steps"] if x.get("result"))
            if answered:
                self._finish(s)                         # stopping early still counts: he did something
            else:
                s["state"], s["finished"] = "ended", now_iso()
                self._save(s)
            self.svc.changed("study")
        return self.view(sid)

    def _finish(self, s):
        before = s["info"].get("before", {})
        moved = []
        for tid, was in before.items():
            t = self._topic(tid)
            if not t:
                continue
            now_ = self.strength(tid)
            touched = any(self._step_topic(x) == tid and x.get("result") for x in s["steps"])
            if touched:
                moved.append({"id": tid, "name": t["name"], "was": was["label"], "now": now_["label"], "score": now_["score"]})
        moved.sort(key=lambda m: (m["was"] == m["now"], m["score"] if m["score"] is not None else 50))
        up = next((m for m in moved if m["was"] != m["now"] and m["now"] in ("okay", "solid")), None)
        mins = max(1, round((_secs(now_iso()) - _secs(s["started"])) / 60))
        nxt = self._pick_topic(skip=tuple(before))
        s["info"]["summary"] = {"minutes": mins, "moved": moved[:4], "next": nxt["name"] if nxt else "",
                                "headline": (f"{up['name']} just levelled up. Paw bump." if up else "Done. That counted, even if it did not feel like it."),
                                "cards": sum(1 for x in s["steps"] if x["type"] == "card" and x.get("result") and not x.get("again")),
                                "good": sum(1 for x in s["steps"] if x["type"] == "card" and not x.get("again") and (x.get("result") or {}).get("grade", 0) >= 1)}
        s["state"], s["finished"] = "done", now_iso()
        self._save(s)
        self.svc.changed("study")

    # ---- answering --------------------------------------------------------------------------------
    def answer(self, sid, body: dict, images=()) -> dict:
        s = self._session(sid)
        if s["state"] != "open" or s["pos"] >= len(s["steps"]):
            raise StudyError("that session is over", 409)
        step = s["steps"][s["pos"]]
        if step.get("result"):                           # answered once: the first answer stands, so a wrong answer cannot be fished for the right one
            return step["result"]
        fn = {"card": self._a_card, "lesson": self._a_lesson, "question": self._a_question, "paragraph": self._a_paragraph,
              "homework": self._a_homework}[step["type"]]
        res = fn(s, step, body or {}, images)
        step["result"] = res
        if step["type"] == "card" and res["grade"] == 0 and not res.get("stuck"):
            at = s["pos"] + 1                            # wrong: the card comes back a few cards later, until he gets it right
            while at < len(s["steps"]) and at <= s["pos"] + RELEARN_GAP and s["steps"][at]["type"] == "card":
                at += 1
            s["steps"].insert(at, {"type": "card", "card": step["card"], "again": True})
        self._save(s)
        self.svc.changed("study")
        return res

    def _a_card(self, s, step, body, images):
        rating = _int(body.get("rating"), 0)
        if step.get("method"):                                         # he watched the method: always Missed it
            rating = 1
        if rating in (1, 2, 3, 4):                                     # v3 clients send the FSRS rating itself
            got = self.st.review(step["card"], rating)
            return {"grade": 0 if rating == 1 else 2, "rating": rating, **({"stuck": True} if got["stuck"] else {})}
        grade = 2 if _int(body.get("grade"), 0) >= 1 else 0
        got = self.st.review(step["card"], grade + 1)                  # old grade 0/2 is FSRS rating 1 Again / 3 Good
        return {"grade": grade, **({"stuck": True} if got["stuck"] else {})}

    def _a_lesson(self, s, step, body, images):
        topic = self._topic(step["topic"])
        turn = _j(self.st.one("SELECT body FROM lessons WHERE topic_id=?", (step["topic"],))["body"], {})["turn"]
        ok = _int(body.get("option"), -1) == turn["correct"]
        self.st.add_attempt(topic["subject_id"], topic["name"], "lesson", turn["ask"], str(body.get("option")), 1 if ok else 0, 1, turn["explain"])
        return {"correct": ok, "answer": turn["correct"], "explain": turn["explain"]}

    def _a_homework(self, s, step, body, images):
        self.st.run("UPDATE homework SET done=1 WHERE id=?", (step["homework"],))
        return {"done": True}

    def _a_paragraph(self, s, step, body, images):
        q = self.st.one("SELECT * FROM questions WHERE id=?", (step["question"],))
        ticks = [bool(x) for x in (body.get("ticks") or [])]
        pts = _j(q["scheme"], [])
        n = max(1, len(pts))
        t = self._topic(q["topic_id"]) or {"name": "General"}
        att = self.st.add_attempt(q["subject_id"], t["name"], "paragraph", q["text"], str(body.get("answer") or "(written by hand)"), sum(ticks[:n]), n,
                                  "Self-checked against the list.", q["scheme"], q["id"])
        return {"attempt": att["id"], "ticked": sum(ticks[:n]), "of": n}

    def _a_question(self, s, step, body, images):
        q = self.st.one("SELECT * FROM questions WHERE id=?", (step["question"],))
        if not q:
            raise StudyError("that question is gone", 404)
        t = self._topic(q["topic_id"]) or {"name": "General"}
        hints = len(step.get("hints", [])) + (1 if step.get("method") else 0)     # "show me the method" counts as needing help
        mode = self._qview(q, s["device"])["mode"]
        if mode == "plan":
            had = bool(body.get("had"))
            att = self.st.add_attempt(q["subject_id"], t["name"], "plan", q["text"], str(body.get("answer") or ""), 1 if had else 0, 1,
                                      "Compared with what a strong plan has.", q["scheme"], q["id"], hints)
            return {"attempt": att["id"], "mode": "plan", "had": had}
        if mode == "quick":
            return self._mark_quick(q, t, body, hints)
        res = self._mark_full(q, t, str(body.get("answer") or "").strip(), list(images), hints)
        res["work_id"] = self._keep_working(res["attempt"], body.get("work"), images)
        return res

    def _keep_working(self, aid, work, images) -> str:
        """The board he wrote his working on is kept with the attempt, to see again in Mistakes and on a redo."""
        if isinstance(work, bool) or not isinstance(work, int) or not 0 <= work < len(images):
            return ""
        pic = images[work]
        fid = self.st.put_file("working.jpg", pic["mime"], pic["data"])
        self.st.run("UPDATE attempts SET work_id=? WHERE id=?", (fid, aid))
        return fid

    def _mark_quick(self, q, t, body, hints):
        quick = quick_of(_j(q["quick"], None))
        if not quick:
            raise StudyError("that question cannot be answered on a phone")
        pts = []
        opt = _int(body.get("option"), -1)
        ok = opt == quick["correct"]
        pts.append({"point": quick["options"][quick["correct"]], "got": ok, "quote": quick["options"][opt] if 0 <= opt < len(quick["options"]) else "",
                    "why": "" if ok else quick["explain"]})
        spec = self._spec(q)
        if spec.get("kind") in ("number", "set") and spec.get("values"):
            typed = str(body.get("value") or "").strip()
            verdict, why = ans.check(typed, spec)
            good = verdict is True
            if verdict is None:
                why = "I could not read that as a number."
            pts.append({"point": quick["final_label"] or "Final answer", "got": good, "quote": typed[:40],
                        "why": "" if good else why + " " + (quick["explain"] if ok else ""), "checked": True})
        score = sum(1 for p in pts if p["got"])
        head = "Yes. Clean." if score == len(pts) else "So close. Half of it is right." if score else "Not this time. Here is the slip."
        att = self.st.add_attempt(q["subject_id"], t["name"], "quick", q["text"], json.dumps({"option": opt, "value": body.get("value")}), score, len(pts),
                                  next((p["why"] for p in pts if not p["got"]), ""), q["scheme"], q["id"], hints, json.dumps(pts))
        return {"attempt": att["id"], "mode": "quick", "score": score, "max": len(pts), "points": pts, "headline": head,
                "answer": quick["correct"], "unsure": False}

    MARK = ("Mark this like a fair O-Level examiner, one scheme point at a time. For each point say whether his answer earns it: true, false, or "
            "null ONLY when you cannot read his writing (never guess; null earns nothing until it is settled). Quote the line of HIS answer that earned or "
            "lost the point, word for word (at most 90 characters, \"\" if there is none). Accept any valid method, not only the scheme's. "
            "Where a point has a type: M is method, A is accuracy (needs its M), B is independent; allow follow-through when he applies a correct method "
            "to a wrong earlier value, and say so in why.\n"
            'Reply JSON: {"points": [{"i": index, "got": true/false/null, "quote": "...", "why": one short sentence, needed when got is not true}], '
            '"final": his final answer exactly as he wrote it (a string) or null, "headline": one short warm sentence in a playful voice on how it went, '
            '"slip": his main mistake in under 12 words, or "", "tag": the kind of mistake: "concept", "careless", "units", "accuracy" (rounding or '
            'significant figures), "command" (did not do what the command word asked), "method" or "none"}')

    def _spec(self, q) -> dict:
        spec = _j(q["keyspec"], {})
        if not spec.get("kind") and q["numeric"] is not None:
            spec = ans.key_from({}, answer=q["answer"], numeric=q["numeric"], unit=q["unit"])
        return spec

    def _figure_parts(self, q) -> list[dict]:
        """The question's diagram as an image part, so marking and hints can SEE it."""
        if not q["figure"]:
            return []
        try:
            got = self.st.get_file(q["figure"])
            return [{"mime": got[0]["mime"] or "image/png", "data": got[1]}] if got else []
        except Exception:
            return []

    @staticmethod
    def _bool(v):
        if isinstance(v, bool):
            return v
        if isinstance(v, str) and v.strip().lower() in ("true", "false"):
            return v.strip().lower() == "true"
        return None

    def _mark_full(self, q, t, answer, images, hints, recheck=False):
        if not answer and not images:
            raise StudyError("write an answer first")
        spec = self._spec(q)
        show = bool(spec.get("show"))
        scheme = _j(q["scheme"], []) or [{"point": "Correct final answer: " + (q["answer"] or "see the worked solution"), "marks": q["marks"] or 1, "final": True, "type": ""}]
        if not show and (spec.get("kind") or q["answer"]) and not any(p.get("final") for p in scheme):
            scheme = scheme[:-1] + [{**scheme[-1], "final": True}]          # the last point is the answer, so it is still checked in code
        view = [{"i": i, "point": p["point"], "marks": p["marks"], **({"type": p["type"]} if p.get("type") else {})} for i, p in enumerate(scheme)]
        prompt = (f"Question ({q['marks']} marks): {q['text']}\nScheme points: {json.dumps(view)}\n"
                  + (f"Known final answer: {q['answer']}\n" if q["answer"] else "")
                  + ("This is a show-that question: the result is given, so mark only whether his working really gets there.\n" if show else "")
                  + f"His answer: {answer or '(in the attached picture)'}\n\n" + self.MARK
                  + ("\nHe says your first marking was wrong. Look again from scratch and be fair: if his working is valid, give the marks." if recheck else ""))
        got = parse_json(generate_fast(self.ai, "", sysfor(self._subj(q["subject_id"])["name"]), prompt, self._figure_parts(q) + list(images)))
        if not isinstance(got, dict) or not isinstance(got.get("points"), list):
            raise StudyError("I could not mark that, try again", 502)
        by = {(_int(p.get("i"), -1)): p for p in got["points"] if isinstance(p, dict)}
        pts = []
        for i, p in enumerate(scheme):
            g = by.get(i, {})
            pts.append({"point": p["point"], "marks": p["marks"], "got": self._bool(g.get("got")), "type": p.get("type", ""),
                        "quote": str(g.get("quote") or "")[:120], "why": str(g.get("why") or "")[:240], "final": p.get("final", False)})
        if all(p["got"] is None for p in pts) and len(pts) > 1 and not got.get("final"):
            raise StudyError("I could not mark that, try again", 502)          # a reply with nothing usable in it is not a mark
        tag = str(got.get("tag") or "").strip().lower()
        tag = tag if tag in ("concept", "careless", "units", "accuracy", "command", "method") else ""
        fin = next((p for p in pts if p["final"]), None)
        if fin is not None and not show and spec.get("kind"):                 # the final answer is checked here, not taken on trust
            read = str(got.get("final") or "").strip()
            lines = [x for x in (answer or "").splitlines() if x.strip()]
            verdict, why = ans.check(read, spec) if read else (None, "")
            if verdict is None and lines:
                verdict, why = ans.check(lines[-1], spec)
            if verdict is not None:
                fin["got"], fin["checked"] = verdict, True
                if not verdict:
                    fin["why"] = why
                    tag = "units" if why.startswith("The unit") else "accuracy" if "significant" in why else tag
                elif not fin["quote"] and read:
                    fin["quote"] = read[:90]
        ms = [p for p in pts if p["type"] == "M"]
        if ms:                                                                # an accuracy mark needs its method mark
            ok_m = True
            for p in pts:
                if p["type"] == "M" and p["got"] is not True:
                    ok_m = False
                if p["type"] == "A" and p["got"] is True and not ok_m:
                    p["got"], p["why"] = False, "No method shown for this, so no accuracy mark."
        unsure = [p for p in pts if p["got"] is None]
        score = sum(p["marks"] for p in pts if p["got"] is True)             # only what is earned counts: a line he cannot read, or one I missed, waits
        mx = sum(p["marks"] for p in pts)
        slip = str(got.get("slip") or "")[:200]
        att = self.st.add_attempt(q["subject_id"], t["name"], "full", q["text"], answer or "(picture)", score, mx, slip, q["scheme"], q["id"], hints, json.dumps(pts))
        self.st.run("UPDATE attempts SET tag=? WHERE id=?", (tag, att["id"]))
        if unsure:                                                            # and the question comes back, so the doubt is settled later
            self.st.run("UPDATE attempts SET disputed=1 WHERE id=?", (att["id"],))
        head = str(got.get("headline") or ("Full marks." if score == mx else "Nearly."))[:160]
        if unsure:
            head = "One line I could not read. It is not counted yet: type it, or tap I THINK I'M RIGHT."
        res = {"attempt": att["id"], "mode": "full", "score": score, "max": mx, "points": pts, "unsure": bool(unsure), "tag": tag, "headline": head, "slip": slip}
        wrong = (fin["got"] is False) if fin is not None and not show else (score < mx and any(p["got"] is False for p in pts))
        if wrong and not unsure and score < mx and not recheck:            # only a wrong answer is dissected, never on a dispute re-mark
            try:
                res["dissect"] = self.dissect.run(q, att["id"], answer, list(images), res)
            except Exception as e:                                         # the type only: never the prompt or his answer
                logging.getLogger(__name__).warning("dissect failed: %s", type(e).__name__)
                res["dissect"] = None
        return res

    def dispute(self, aid) -> dict:
        """"I think I'm right": one fresh marking per attempt, and it can only raise the mark. A tapped answer is not given for free: the answer key itself is checked."""
        a = self.st.one("SELECT * FROM attempts WHERE id=?", (aid,))
        if not a or not a["question_id"]:
            raise StudyError("nothing to look at again", 404)
        q = self.st.one("SELECT * FROM questions WHERE id=?", (a["question_id"],))
        if not q:
            raise StudyError("that question is gone", 404)
        if a["redo"]:
            return {"changed": False, "score": a["score"], "max": a["max"], "points": _j(a["detail"], []),
                    "headline": "I already looked twice. If I am still wrong, tell me in chat and give your teacher's answer.", "again": True}
        self.st.run("UPDATE attempts SET redo=1 WHERE id=?", (aid,))
        was = a["score"]
        if a["kind"] != "full":                          # a tapped answer: the key is what is in doubt, so a second solve decides
            try:
                got = parse_json(generate_fast(self.ai, "", sysfor(self._subj(q["subject_id"])["name"]),
                                                  f"Is this answer key right? Question: {q['text']}\nKey: {q['answer'] or q['quick']}\n"
                                                  'Solve it yourself first. Reply JSON {"key_ok": true or false, "why": one short sentence}.'))
            except StudyError:
                got = None
            if isinstance(got, dict) and got.get("key_ok") is False:
                self.st.run("UPDATE attempts SET score=max, disputed=1 WHERE id=?", (aid,))
                self.st.run("UPDATE questions SET state='binned' WHERE id=?", (q["id"],))
                return {"changed": True, "score": a["max"], "max": a["max"], "points": [], "headline": "You were right: my answer key was wrong. Mark given, and that question is binned.", "again": True}
            return {"changed": False, "score": was, "max": a["max"], "points": _j(a["detail"], []),
                    "headline": "I solved it again and my key holds. If you still disagree, ask me in chat.", "again": True}
        kept = self.st.get_file(a["work_id"]) if a["work_id"] else None   # the working he wrote on the board, kept with the attempt
        pics = [{"mime": kept[0]["mime"], "data": kept[1]}] if kept else []
        if a["answer"] == "(picture)" and not pics:      # I never read it into lines: re-marking the word would be noise
            return {"changed": False, "score": was, "max": a["max"], "points": _j(a["detail"], []), "again": True,
                    "headline": "I can't see your picture again from here. Send it to me in chat and we'll settle it."}
        t = self._topic(q["topic_id"]) or {"name": "General"}
        res = self._mark_full(q, t, "" if a["answer"] == "(picture)" else a["answer"], pics, a["hints"], recheck=True)
        self.st.run("DELETE FROM attempts WHERE id=?", (res["attempt"],))
        score = res["score"]
        self.st.run("UPDATE attempts SET score=?, disputed=1, detail=? WHERE id=?", (max(was, score), json.dumps(res["points"]), aid))
        if score >= res["max"]:                          # he was right: the mistake it found was not his
            self.st.run("DELETE FROM mistakes WHERE attempt_id=?", (aid,))
        changed = score > was
        head = "I checked again. You are right, my bad. Mark given." if changed else "I looked again and I still get the same. It comes back in a few days so we can settle it."
        return {"changed": changed, "score": max(was, score), "max": res["max"], "points": res["points"], "headline": head, "again": True}

    def shown_method(self, sid, question_id=None, card_id=None) -> bool:
        """He opened "Show me the method" on the step on screen. A question's answer counts as needing help, like a hint;
        a flashcard is graded Missed it, whatever he taps after."""
        s = self._session(sid)
        step = s["steps"][s["pos"]] if s["pos"] < len(s["steps"]) else None
        ok = step and ((card_id and step["type"] == "card" and step.get("card") == card_id)
                       or (question_id and not card_id and step["type"] == "question" and step.get("question") == question_id))
        if not ok:
            return False
        step["method"] = True
        self._save(s)
        return True

    def hint(self, sid, n=None) -> dict:
        """The next rung of the hint ladder for the question on screen. Always in order; the full solution only after he has had a go."""
        s = self._session(sid)
        step = s["steps"][s["pos"]] if s["pos"] < len(s["steps"]) else None
        if not step or step["type"] != "question":
            raise StudyError("hints are for questions", 409)
        q = self.st.one("SELECT * FROM questions WHERE id=?", (step["question"],))
        have = step.setdefault("hints", [])
        if len(have) >= 4:
            return {"hints": have, "last": True}
        i = len(have)
        if i == 3 and not step.get("result"):
            raise StudyError("Have a go first. I show the full solution after you have tried.", 409)
        spec = self._spec(q)
        key = spec.get("text") or q["answer"] or ""
        if i == 3 and q["answer"] and _j(q["scheme"], []):
            text = "\n".join(p["point"] for p in _j(q["scheme"], [])) + f"\n\nAnswer: {q['answer']}"
        else:
            text = self.svc.tutor(q["text"], q["subject_id"], i, "\n".join(have), self._figure_parts(q), key)["text"]
        have.append(text)
        self._save(s)
        return {"hints": have, "last": len(have) >= 4}

    # ---- flagging: it is his system, so he fixes it as he uses it -----------------------------------
    def flag_question(self, qid, reason) -> dict:
        q = self.st.one("SELECT * FROM questions WHERE id=?", (qid,))
        if not q:
            raise StudyError("no such question", 404)
        reason = reason if reason in FLAGS else "confusing"
        t = self._topic(q["topic_id"]) or {"name": "this topic"}
        rule = FLAGS[reason].replace("this topic", t["name"])
        self.st.run("UPDATE questions SET state='binned' WHERE id=?", (qid,))
        if not self._rule(q["topic_id"], reason):
            self.st.run("INSERT INTO rules VALUES(?,?,?,?,?,?)", (new_id("u"), q["subject_id"], q["topic_id"], reason, rule, now_iso()))
        if reason == "not_in_notes":                     # and the other ones Cyph wrote for this topic go too
            self.st.run("UPDATE questions SET state='binned' WHERE topic_id=? AND origin IN ('cyph', 'drill')", (q["topic_id"],))
        self.svc.changed("study")
        return {"binned": qid, "rule": rule, "topic": t["name"]}

    def flag_card(self, cid) -> dict:
        self.st.edit_card(cid, {"state": "suspended"})
        self.svc.changed("study")
        return {"binned": cid, "rule": "Binned that card. It will not come back."}

    # ---- debrief: explain it and Cyph finds the gaps ------------------------------------------------
    DEBRIEF = ("He is telling you what he learned at school today. From everything he has said so far, work out which topics he covered and how "
               "well he explained each. Ask at most ONE short follow-up question about the thinnest or wrong part, or none if there is nothing "
               "worth asking or he has already answered two. Reply JSON:\n"
               '{"topics": [{"subject": one of his subjects, "topic": syllabus topic, "state": "solid", "shaky" or "missed", "gap": what was missing, or ""}],\n'
               ' "cards": [{"subject": ..., "topic": ..., "front": a question on something he got wrong or missed, "back": the correct short answer}],\n'
               ' "ask": the follow-up question, or "", "reply": one or two short warm, playful sentences reacting to what he said}')

    def debrief(self, text, finish=False) -> dict:
        text = str(text or "").strip()[:4000]
        day = today().isoformat()
        d = self.st.one("SELECT * FROM debriefs WHERE day=? AND state='open' ORDER BY created DESC LIMIT 1", (day,))
        turns = _j(d["turns"], []) if d else []
        if not text and not turns:
            raise StudyError("tell me one thing from today")
        if text:
            turns.append({"who": "you", "text": text})
        asked = sum(1 for t in turns if t["who"] == "cyph")
        names = ", ".join(s["name"] for s in self.st.subjects())
        prompt = (self.DEBRIEF + f"\nHis subjects: {names}.\n" + ("He wants to finish now: ask nothing more.\n" if finish or asked >= 2 else "") +
                  "\nThe conversation so far:\n" + "\n".join(("HIM: " if t["who"] == "you" else "YOU: ") + t["text"] for t in turns))
        got = parse_json(self.ai.generate(SYSTEM, prompt))
        if not isinstance(got, dict):
            raise StudyError("I lost the thread, say that again", 502)
        ask = "" if finish or asked >= 2 else str(got.get("ask") or "").strip()[:300]
        reply = str(got.get("reply") or "").strip()[:400]
        turns.append({"who": "cyph", "text": (reply + " " + ask).strip() or "Got it."})
        topics = [{"subject": str(t.get("subject") or ""), "topic": str(t.get("topic") or "")[:80], "state": t.get("state") if t.get("state") in ("solid", "shaky", "missed") else "shaky",
                   "gap": str(t.get("gap") or "")[:200]} for t in (got.get("topics") or []) if isinstance(t, dict) and str(t.get("topic") or "").strip()][:8]
        result = {"topics": topics, "cards": 0, "done": not ask}
        did = d["id"] if d else new_id("d")
        if not d:
            self.st.run("INSERT INTO debriefs VALUES(?,?,?,?,?,?)", (did, day, "[]", "{}", "open", now_iso()))
        if not ask:                                      # finished: draft cards and "test me" flags. Self-report never writes marks.
            flagged = []
            for t in topics:
                subj = self._find_subject(t["subject"])
                if not subj or t["state"] == "solid":
                    continue
                tid = self.st.topic(subj["id"], t["topic"])          # an unknown name lands on Unfiled, which flags nothing
                row = self.st.one("SELECT name, code FROM topics WHERE id=?", (tid,))
                if row and row["code"] != "unfiled":
                    self.flag_topic(tid, f"debrief: {t['state']}" + (f" ({t['gap']})" if t["gap"] else ""))
                    if row["name"] not in flagged:
                        flagged.append(row["name"])
            for c in (got.get("cards") or [])[:AI_CARD_CEILING]:
                subj = self._find_subject(str(c.get("subject") or "")) if isinstance(c, dict) else None
                if subj and str(c.get("front") or "").strip() and str(c.get("back") or "").strip():
                    self.st.add_card(subj["id"], c["front"], c["back"], "draft", c.get("topic") or None, source_id="debrief")
                    result["cards"] += 1
            result["receipt"] = {"drafts": result["cards"], "flagged": flagged, "marks_changed": 0}
        self.st.run("UPDATE debriefs SET turns=?, result=?, state=? WHERE id=?", (json.dumps(turns), json.dumps(result), "open" if ask else "done", did))
        self.svc.changed("study")
        return {"id": did, "turns": turns, "ask": ask, **result}

    # ---- homework, teacher marks -------------------------------------------------------------------
    def add_homework(self, subject_ref, title, due, topic=None) -> dict:
        subj = self.st.subject(subject_ref)
        if not subj:
            raise StudyError("which subject is it for?")
        try:
            date.fromisoformat(str(due))
        except ValueError:
            raise StudyError("dates look like 2026-11-20")
        title = " ".join(str(title or "").split())[:120]
        if not title:
            raise StudyError("what is the homework?")
        ev = None
        if self.svc.planner is not None:
            ev = self.svc.planner.create({"title": f"{subj['name']} homework: {title}", "date": str(due), "kind": "deadline", "project": "Study"}, today())["event"]["id"]
        hid = new_id("h")
        self.st.run("INSERT INTO homework VALUES(?,?,?,?,?,?,?,?)", (hid, subj["id"], None, title, str(due), ev, 0, now_iso()))
        self.st.file_topic("homework", hid, subj["id"], topic)
        self.svc.changed("study")
        self.svc.changed("plan")
        return {**self.st.one("SELECT * FROM homework WHERE id=?", (hid,)), "subject": subj["name"]}

    def done_homework(self, hid, done=True):
        if not self.st.one("SELECT 1 FROM homework WHERE id=?", (hid,)):
            raise StudyError("no such homework", 404)
        self.st.run("UPDATE homework SET done=? WHERE id=?", (1 if done else 0, hid))
        self.svc.changed("study")

    def teacher_mark(self, subject_ref, topic, score, mx, what="") -> dict:
        """A mark from a real teacher. It counts four times as much as anything Cyph gave."""
        subj = self.st.subject(subject_ref)
        if not subj or float(mx) <= 0:
            raise StudyError("I need the subject and a score out of something")
        self.st.add_attempt(subj["id"], topic or "General", "teacher", what or "Teacher's mark", "", max(0.0, min(float(score), float(mx))), float(mx), "From his teacher.")
        self.svc.changed("study")
        return {"subject": subj["name"], "topic": topic or "General", "score": float(score), "max": float(mx)}

    # ---- inbox and library -------------------------------------------------------------------------
    def inbox(self, limit=30) -> list[dict]:
        out = []
        for s in self.st.q("SELECT * FROM sources ORDER BY created DESC LIMIT ?", (limit,)):
            note = self.st.one("SELECT n.id, t.name AS topic FROM notes n LEFT JOIN topics t ON t.id=n.topic_id WHERE n.source_id=?", (s["id"],))
            out.append({"id": s["id"], "title": s["title"], "kind": s["kind"], "status": s["status"], "error": s["error"], "created": s["created"],
                        "subject": self._subj(s["subject_id"])["name"] if s["subject_id"] else "", "subject_id": s["subject_id"],
                        "topic": (note or {}).get("topic") or "", "note_id": (note or {}).get("id"),
                        "cards": self.st.one("SELECT COUNT(*) n FROM cards WHERE source_id=?", (s["id"],))["n"],
                        "questions": self.st.one("SELECT COUNT(*) n FROM questions WHERE source_id=? AND state='active'", (s["id"],))["n"],
                        "reviewed": s.get("reviewed") or 0, "topic_id": s.get("topic_id") or "", "missing": _j((self.st.one(
                            "SELECT body FROM source_outputs WHERE source_id=? AND kind='missing'", (s["id"],)) or {}).get("body"), [])})
        return out

    def library(self) -> dict:
        subs = []
        for s in self.st.subjects():
            ts = self.topics(s["id"])
            scored = [t["score"] for t in ts if t["score"] is not None]
            avg = round(sum(scored) / len(scored)) if scored else None
            ts = sorted(ts, key=lambda t: (t["score"] is None, t["score"] if t["score"] is not None else 0))
            listed = [t for t in ts if t.get("code") != "unfiled"]
            subs.append({**s, "score": avg, "label": "new" if avg is None else "weak" if avg < 45 else "okay" if avg < 72 else "solid",
                         "topics": ts, "upper": [t for t in listed if t.get("level") != "lower"],
                         "lower": [t for t in listed if t.get("level") == "lower"], "due": len(self.st.daily.cards(s["id"]))})
        subs.sort(key=lambda s: (s["score"] is None, s["score"] if s["score"] is not None else 0))
        return {"subjects": subs}

    def topic_detail(self, tid) -> dict:
        t = next((x for x in self.topics() if x["id"] == tid), None)
        if not t:
            raise StudyError("no such topic", 404)
        att = self.st.q("SELECT id, kind, prompt, score, max, feedback, at FROM attempts WHERE topic_id=? AND kind NOT IN ('lesson') ORDER BY at DESC LIMIT 12", (tid,))
        wrong = [a for a in att if a["score"] < a["max"]]
        slip = next((a["feedback"] for a in wrong if a["feedback"] and a["kind"] in ("full", "quick")), "")
        recent = att[:4]
        tags: dict[str, int] = {}
        for a in self.st.q("SELECT tag FROM attempts WHERE topic_id=? AND tag!='' AND score<max ORDER BY at DESC LIMIT 20", (tid,)):
            tags[a["tag"]] = tags.get(a["tag"], 0) + 1
        return {**t, "why": t.get("why") or "", "slip": slip, "errors": tags,
                "record": f"Wrong {sum(1 for a in recent if a['score'] < a['max'])} of the last {len(recent)}." if recent else "",
                "notes": self.st.q("SELECT id, title, updated FROM notes WHERE topic_id=? ORDER BY updated DESC", (tid,)),
                "card_list": self.st.q("SELECT id, front, back, state, due FROM cards WHERE topic_id=? AND state!='suspended' ORDER BY due LIMIT 60", (tid,)),
                "question_list": [{"id": q["id"], "text": q["text"], "origin": q["origin"], "ref": q["ref"], "marks": q["marks"]}
                                  for q in self.st.q("SELECT * FROM questions WHERE topic_id=? AND state='active' AND IFNULL(origin,'')!='drill' "
                                                     "ORDER BY origin DESC, created LIMIT 40", (tid,))],
                "attempts": att, "rules": [r["text"] for r in self.st.q("SELECT text FROM rules WHERE topic_id=?", (tid,))]}

    def add_syllabus(self, subject_ref, names, level="upper") -> int:
        """His own topics (create=True): the syllabus list is fixed, so these are user topics, at the level he gives."""
        subj = self.st.subject(subject_ref)
        if not subj:
            raise StudyError("no such subject", 404)
        if level not in ("lower", "upper"):
            raise StudyError("level is lower or upper")
        n = 0
        for name in names or []:
            if str(name).strip():
                tid = self.st.topic(subj["id"], str(name), create=True)
                if str((self.st.one("SELECT code FROM topics WHERE id=?", (tid,)) or {}).get("code") or "").startswith("u."):   # a syllabus topic keeps its level
                    self.st.set_level(tid, level)
                n += 1
        self.svc.changed("study")
        return n


def _secs(iso: str) -> float:
    from datetime import datetime
    try:
        return datetime.fromisoformat(iso).timestamp()
    except ValueError:
        return 0.0
