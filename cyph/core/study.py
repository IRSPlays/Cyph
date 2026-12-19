"""Study mode: the store (SQLite), the spaced-repetition scheduler and the service that turns a photo or a PDF into
notes, cards and practice with Gemini. Everything the model does goes through a small `ai` object with two methods,
`generate(system, prompt, parts=()) -> str` and `embed(texts) -> list[list[float]]`, so the tests use a fake and the
real one (GeminiStudyAI) is only built when the server runs. Problems come back as StudyError with a message that is
safe to show."""
from __future__ import annotations

import hashlib
import io
import json
import logging
import math
import os
import re
import secrets
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path

from ..clock import TZ
from . import fsrs, syllabus
from .daily import AFTER_WRONG, Daily

SUBJECTS = [("Math", "#d9984a"), ("Chemistry", "#2f9d8f"), ("Physics", "#5dff7a"), ("Amath", "#f08a73"),
            ("English", "#b79df0"), ("SS", "#e0c36a"), ("Geog", "#7fb4e8")]
# Topics come from the fixed syllabus list (syllabus.json); a name the AI makes up goes to the subject's Unfiled topic.
HINT_TABLES = ("cards", "notes", "attempts", "questions", "homework")
RATINGS = {1: "again", 2: "hard", 3: "good", 4: "easy"}
CARD_STATES = ("draft", "approved", "suspended")
AI_CARD_CEILING = 40           # a safety limit on one model call, not a deck cap: prompts ask for as many cards as the material needs
PRACTICE_KINDS = ("worked", "structured", "sbq", "essay", "paper")
HINT_STEPS = ("restate", "nudge", "first_step", "solution")
MAX_FILE = 25 * 1024 * 1024
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
MIME_OK = {"application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", PPTX}
EMBED_MODEL = os.environ.get("CYPH_EMBED_MODEL", "gemini-embedding-2")
STUDY_MODEL = os.environ.get("CYPH_STUDY_MODEL", "")
LIGHT_MODEL = "gemini-3.5-flash-lite"      # small jobs: tap versions, checklists
STUDY_MODEL = STUDY_MODEL if STUDY_MODEL.startswith("gemini") else "gemini-3.8-flash"      # a claude model is the first choice, Gemini the fallback


class StudyError(Exception):
    def __init__(self, msg: str, code: int = 422):
        super().__init__(msg)
        self.code = code


def now_iso() -> str:
    return datetime.now(TZ).isoformat(timespec="seconds")


def today() -> date:
    return datetime.now(TZ).date()


# ---- text helpers ----------------------------------------------------------------------------------------
def chunk_text(text: str, size: int = 700) -> list[str]:
    paras = [p.strip() for p in re.split(r"\n\s*\n", text or "") if p.strip()]
    out, cur = [], ""
    for p in paras:
        while len(p) > size * 1.5:                    # an enormous paragraph: cut at a sentence end if there is one
            cut = p.rfind(". ", 0, size)
            cut = cut + 1 if cut > size // 3 else size
            if cur:
                out.append(cur)
                cur = ""
            out.append(p[:cut].strip())
            p = p[cut:].strip()
        if cur and len(cur) + len(p) > size:
            out.append(cur)
            cur = ""
        cur = (cur + "\n\n" + p).strip()
    if cur:
        out.append(cur)
    return out


_TEX = ("frac|dfrac|tfrac|sqrt|times|theta|text|right|left|beta|rho|nu|neq|ne|le|leq|ge|geq|lambda|log|ln|cdot|circ|pi|sigma|sin|cos|tan|"
        "int|sum|lim|infty|pm|div|vec|overrightarrow|angle|triangle|binom|alpha|gamma|delta|omega|mu|phi|Delta|ce|rightarrow|to|approx|equiv|"
        "bar|hat|overline|underline|mathrm|mathbf|quad|ldots|dots|perp|parallel|therefore|because|cap|cup|in|subset|forall|exists")


def _protect_tex(t: str) -> str:
    """A model that writes LaTeX inside a JSON string often forgets to double the backslash: \\frac would read as a form feed.
    Double every backslash that starts a known LaTeX command and is not already doubled."""
    return re.sub(r"(?<!\\)\\(?=(?:" + _TEX + r")(?![A-Za-z]))", r"\\\\", t)


def generate_light(ai, system, prompt, parts=()):
    """The cheap model for a small job when the AI has one (the test fakes just have generate)."""
    return (getattr(ai, "generate_light", None) or ai.generate)(system, prompt, parts)


def generate_fast(ai, effort, system, prompt, parts=()):
    """Something he is waiting on (the tutor, the board, marking, the notes check, stuck cards): the fast model when the AI
    has one, at its own amount of thinking."""
    f = getattr(ai, "generate_fast", None)
    return f(effort, system, prompt, parts) if f else generate_at(ai, effort, system, prompt, parts)


def generate_note(ai, system, prompt):
    """Cyph's chapter notes: Nemotron writes them (his choice, 18 Dec 2026: easier to read), Ember when Nemotron can't."""
    f = getattr(ai, "generate_note", None)
    return f(system, prompt) if f else ai.generate(system, prompt)


def generate_at(ai, effort, system, prompt, parts=()):
    """One answer with its own amount of thinking ("off", "low", "medium"), when the AI can be told (others just answer)."""
    f = getattr(ai, "generate_at", None)
    return f(effort, system, prompt, parts) if f else ai.generate(system, prompt, parts)


log = logging.getLogger("cyph.study")


def parse_json(text: str):
    """The first JSON value in a model answer, with or without a code fence; None if there is none."""
    t = _protect_tex((text or "").strip())
    m = re.search(r"```(?:json)?\s*(.*?)```", t, re.S)
    if m:
        t = m.group(1).strip()
    for opener, closer in (("{", "}"), ("[", "]")):
        a, b = t.find(opener), t.rfind(closer)
        if a != -1 and b > a:
            try:
                return json.loads(t[a:b + 1])
            except ValueError:
                pass
            inside_list = opener == "{" and -1 < t.find("[") < a
            if inside_list:
                continue                                  # a list of objects: parsed whole as the list below
            if opener == "{":                             # the model closed the object early: `..."}\n, "summary": ...}`
                try:
                    return json.loads(re.sub(r'"\s*}\s*,\s*"', '", "', t[a:b + 1], count=1))
                except ValueError:
                    pass
            try:                                          # else the first whole value, when the rest is junk
                return json.JSONDecoder().raw_decode(t[a:])[0]
            except ValueError:
                continue
    return None


def _topic_key(name: str) -> str:
    w = [re.sub(r"ies$", "y", x) if x.endswith("ies") else x[:-1] if x.endswith("s") and not x.endswith("ss") and len(x) > 3 else x
         for x in re.findall(r"[a-z0-9]+", str(name).lower())]
    w = [x for x in w if x not in ("and", "of", "the", "equation", "function", "in", "to", "a")]
    return " ".join(sorted(w))


def _int(v, default: int) -> int:
    try:
        return int(float(str(v).strip().split()[0]))
    except (ValueError, IndexError):
        return default


def _vec(v: list[float]) -> bytes:
    import numpy as np
    return np.asarray(v, dtype="float32").tobytes()


def _unvec(b: bytes):
    import numpy as np
    return np.frombuffer(b, dtype="float32")


def words(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (s or "").lower()) if len(w) > 2}


SCHEMA = """
CREATE TABLE IF NOT EXISTS subjects(id TEXT PRIMARY KEY, name TEXT UNIQUE, color TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER, created TEXT);
CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, subject_id TEXT, title TEXT, kind TEXT, file_id TEXT,
  status TEXT, error TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS source_outputs(source_id TEXT, kind TEXT, body TEXT, PRIMARY KEY(source_id, kind));
CREATE TABLE IF NOT EXISTS topics(id TEXT PRIMARY KEY, subject_id TEXT, name TEXT, created TEXT, UNIQUE(subject_id, name));
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, subject_id TEXT, source_id TEXT, topic_id TEXT, title TEXT,
  body TEXT, kind TEXT, created TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY AUTOINCREMENT, note_id TEXT, subject_id TEXT, text TEXT,
  embedding BLOB);
CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY, subject_id TEXT, topic_id TEXT, note_id TEXT, front TEXT,
  back TEXT, image_id TEXT, state TEXT, due TEXT, interval INTEGER DEFAULT 0, ease REAL DEFAULT 2.5,
  reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, created TEXT);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT, grade INTEGER, at TEXT,
  interval INTEGER);
CREATE TABLE IF NOT EXISTS practice(id TEXT PRIMARY KEY, body TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, subject_id TEXT, topic_id TEXT, kind TEXT, prompt TEXT,
  answer TEXT, score REAL, max REAL, feedback TEXT, scheme TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS tests(id TEXT PRIMARY KEY, subject_id TEXT, title TEXT, date TEXT, plan_event_id TEXT,
  topics TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS notebooks(id TEXT PRIMARY KEY, subject_id TEXT, title TEXT, created TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS pages(id TEXT PRIMARY KEY, notebook_id TEXT, idx INTEGER, background TEXT, strokes TEXT,
  updated TEXT);
CREATE TABLE IF NOT EXISTS page_checks(page_id TEXT PRIMARY KEY, state TEXT, topic_id TEXT, hash TEXT, result TEXT, error TEXT,
  created TEXT, updated TEXT, fed TEXT DEFAULT '[]');
CREATE TABLE IF NOT EXISTS topic_points(topic_id TEXT PRIMARY KEY, key TEXT, points TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS topic_fed(topic_id TEXT, key TEXT, PRIMARY KEY(topic_id, key));
CREATE TABLE IF NOT EXISTS mistakes(id TEXT PRIMARY KEY, attempt_id TEXT, question_id TEXT, subject_id TEXT, topic_id TEXT,
  pattern_id TEXT, etype TEXT, skill TEXT, line INTEGER, his TEXT, right TEXT, why TEXT, question TEXT, lines TEXT, read TEXT,
  conf REAL, state TEXT, checked TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS mistakes_pattern_at ON mistakes(pattern_id, at);
CREATE TABLE IF NOT EXISTS patterns(id TEXT PRIMARY KEY, name TEXT, etype TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS drills(id TEXT PRIMARY KEY, pattern_id TEXT, questions TEXT, cards TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS mistake_lessons(topic_id TEXT, etype TEXT, body TEXT, created TEXT, PRIMARY KEY(topic_id, etype));
CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY, subject_id TEXT, title TEXT, created TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS board_items(id TEXT PRIMARY KEY, board_id TEXT, kind TEXT, x REAL, y REAL, w REAL, h REAL,
  data TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS questions(id TEXT PRIMARY KEY, subject_id TEXT, topic_id TEXT, source_id TEXT, origin TEXT, ref TEXT,
  text TEXT, marks INTEGER, scheme TEXT, answer TEXT, numeric REAL, unit TEXT, key TEXT, quick TEXT, figure TEXT, state TEXT,
  created TEXT);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, day TEXT, kind TEXT, device TEXT, steps TEXT, pos INTEGER, state TEXT,
  started TEXT, finished TEXT, info TEXT);
CREATE TABLE IF NOT EXISTS lessons(topic_id TEXT PRIMARY KEY, body TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY, subject_id TEXT, topic_id TEXT, kind TEXT, text TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS debriefs(id TEXT PRIMARY KEY, day TEXT, turns TEXT, result TEXT, state TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS flags(id TEXT PRIMARY KEY, topic_id TEXT, reason TEXT, created TEXT, used TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS homework(id TEXT PRIMARY KEY, subject_id TEXT, topic_id TEXT, title TEXT, due TEXT, plan_event_id TEXT,
  done INTEGER DEFAULT 0, created TEXT);
CREATE TABLE IF NOT EXISTS tutor_threads(id TEXT PRIMARY KEY, subject_id TEXT, title TEXT, created TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS tutor_turns(id TEXT PRIMARY KEY, thread_id TEXT, n INTEGER, who TEXT, want TEXT, text TEXT, pics TEXT,
  body TEXT, steps TEXT, state TEXT, error TEXT, created TEXT);
CREATE INDEX IF NOT EXISTS i_tutor_turns ON tutor_turns(thread_id, n);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS method_flags(id TEXT PRIMARY KEY, question_id TEXT, question TEXT, subject TEXT, topic TEXT, answer TEXT, scheme TEXT,
  recipe TEXT, lesson TEXT, reason TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS topic_hints(tbl TEXT, ref TEXT, subject_id TEXT, name TEXT, created TEXT, PRIMARY KEY(tbl, ref));
CREATE INDEX IF NOT EXISTS i_cards_due ON cards(state, due);
CREATE INDEX IF NOT EXISTS i_chunks_subject ON chunks(subject_id);
"""


def new_id(prefix: str) -> str:
    return prefix + secrets.token_hex(4)


# the iPad's dark-theme ink colours as it draws them on paper (Ink.tsx PAPER), so light neon ink reads on white
PAPER_INK = {"#5dff7a": "#1f8a3a", "#d9984a": "#b8641a", "#f08a73": "#c0392b", "#5b9fb8": "#2a6f93", "#b79df0": "#6a4bb5"}


def render_page(page: dict, image: bytes | None = None):
    """A notebook page (as StudyStore.page returns it) drawn at the shared page size, 1000x1414, ink dark on white."""
    from PIL import Image, ImageColor, ImageDraw
    W, H = 1000, 1414
    im = Image.new("RGB", (W, H), "white")
    if image:
        try:
            pic = Image.open(io.BytesIO(image)).convert("RGB")
            pw, ph = pic.size
            if pw > 0 and ph > 0:
                s = min(W / pw, H / ph)
                nw, nh = max(1, round(pw * s)), max(1, round(ph * s))
                pic = pic.resize((nw, nh), Image.Resampling.LANCZOS)
                im.paste(pic, ((W - nw) // 2, 0))
        except Exception:
            pass
    dr = ImageDraw.Draw(im)
    bg = page["background"]
    if not image and bg in ("lined", "grid"):
        for y in range(80, H, 40):
            dr.line([(0, y), (W, y)], fill="#cfd8e3", width=1)
    if not image and bg == "grid":
        for x in range(0, W, 40):
            dr.line([(x, 0), (x, H)], fill="#cfd8e3", width=1)
    if not image and bg == "dots":
        for y in range(40, H, 40):
            for x in range(40, W, 40):
                dr.ellipse([x - 1, y - 1, x + 1, y + 1], fill="#9aa5b1")
    def colour(s):
        c = str(s.get("c") or "").lower()
        if c in ("#e8e4d8", "#fff", "#ffffff"):
            return "#222222"
        c = PAPER_INK.get(c, c)
        try:
            ImageColor.getrgb(c)
        except ValueError:
            return "#222222"
        return c

    def draw(d, s, fill):
        pts = [tuple(q) for q in s["pts"]]
        if len(pts) == 1:
            x, y = pts[0]
            d.ellipse([x - s["w"], y - s["w"], x + s["w"], y + s["w"]], fill=fill)
        else:
            d.line(pts, fill=fill, width=max(1, int(s["w"])), joint="curve")

    # highlighter is a see-through tint (the iPad paints it at 0.32 alpha), blended under the pen so the words stay readable
    hl = [s for s in page["strokes"] if s.get("k") == "hl"]
    if hl:
        over = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(over)
        for s in hl:
            draw(od, s, ImageColor.getrgb(colour(s))[:3] + (82,))
        im = Image.alpha_composite(im.convert("RGBA"), over).convert("RGB")
        dr = ImageDraw.Draw(im)
    for s in page["strokes"]:
        if s.get("k") != "hl":
            draw(dr, s, colour(s))
    return im


class StudyStore:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / "files").mkdir(exist_ok=True)
        self.db = sqlite3.connect(str(self.folder / "study.db"), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        with self.lock:
            self.db.executescript(SCHEMA)
            if not self.db.execute("SELECT 1 FROM subjects").fetchone():
                for name, color in SUBJECTS:
                    self.db.execute("INSERT INTO subjects VALUES(?,?,?,?)", (new_id("s"), name, color, now_iso()))
            if not any(r[1] == 'blocks' for r in self.db.execute("PRAGMA table_info(tests)")):
                self.db.execute("ALTER TABLE tests ADD COLUMN blocks TEXT DEFAULT '[]'")      # revision blocks made with the test
            for table, col, kind in (("attempts", "question_id", "TEXT"), ("attempts", "hints", "INTEGER DEFAULT 0"),
                                     ("attempts", "disputed", "INTEGER DEFAULT 0"), ("attempts", "detail", "TEXT DEFAULT ''"),
                                     ("topics", "why", "TEXT"), ("cards", "source_id", "TEXT"),
                                     ("questions", "keyspec", "TEXT DEFAULT ''"), ("attempts", "redo", "INTEGER DEFAULT 0"),
                                     ("attempts", "tag", "TEXT DEFAULT ''"), ("cards", "stability", "REAL"),
                                     ("cards", "difficulty", "REAL"), ("cards", "last_review", "TEXT"), ("reviews", "rating", "INTEGER"),
                                     ("topics", "code", "TEXT DEFAULT ''"), ("topics", "level", "TEXT DEFAULT 'upper'"),
                                     ("sources", "topic_id", "TEXT DEFAULT ''"), ("sources", "reviewed", "INTEGER DEFAULT 0"),
                                     ("pages", "kind", "TEXT DEFAULT 'notes'"), ("pages", "topic_id", "TEXT DEFAULT ''"),
                                     ("pages", "image_id", "TEXT DEFAULT ''"),
                                     ("page_checks", "fed", "TEXT DEFAULT '[]'"), ("patterns", "drill_failed", "TEXT DEFAULT ''"),
                                     ("notebooks", "topic_id", "TEXT DEFAULT ''"), ("boards", "topic_id", "TEXT DEFAULT ''"), ("attempts", "work_id", "TEXT DEFAULT ''"),
                                     ("mistakes", "root", "TEXT DEFAULT ''"), ("mistakes", "root_state", "TEXT DEFAULT ''"),
                                     ("mistakes", "root_q", "INTEGER DEFAULT -1"), ("mistakes", "root_at", "TEXT DEFAULT ''")):
                if not any(r[1] == col for r in self.db.execute(f"PRAGMA table_info({table})")):
                    self.db.execute(f"ALTER TABLE {table} ADD COLUMN {col} {kind}")
                    if (table, col) == ("sources", "reviewed"):     # imports from before the inbox queue were already seen
                        self.db.execute("UPDATE sources SET reviewed=1")
            # an import cut short by a restart would read "processing" forever
            self.db.execute("UPDATE sources SET status='failed', error='interrupted, try again' WHERE status='processing'")
            self.db.execute("UPDATE reviews SET rating=grade+1 WHERE rating IS NULL")      # old 0/1/2 grades are FSRS ratings 1/2/3
            self.db.commit()
        self.daily = Daily(self)                        # today's one card list, for every screen
        self.seed()                                     # before the replay, so lower secondary cards replay at their own retention
        self.replay_fsrs()

    def seed(self) -> int:
        """The syllabus list, once per subject (kv syllabus:<sid>), so a topic he deletes is not put back on every start.
        A topic already there under the same name (or the same _topic_key) gets the code and level instead of a duplicate.
        Adds only: no topic is removed or moved. One bad subject is skipped, it never stops the server starting."""
        syl, n = syllabus.load(), 0
        for sub in self.q("SELECT id, name FROM subjects"):
            rows = syl.get(syllabus.subject_key(sub["name"]))
            if not rows or not sub["id"] or self._kv("syllabus:" + str(sub["id"])):
                continue
            try:
                n += self._seed_subject(sub["id"], rows)
            except Exception:                           # noqa: BLE001 - a bad row must not stop the server starting
                with self.lock:
                    self.db.rollback()
        return n

    def _seed_subject(self, sid: str, rows: list[dict]) -> int:
        n = 0
        with self.lock:
            have = [dict(r) for r in self.db.execute("SELECT id, name, code FROM topics WHERE subject_id=?", (sid,))]
            coded = {r["code"] for r in have if r["code"]}
            free = [{**r, "name": str(r["name"])} for r in have if r["name"] and (not r["code"] or str(r["code"]).startswith("u."))]
            for item in rows:
                if item["code"] in coded:
                    continue
                key = _topic_key(item["name"])
                hit = (next((r for r in free if r["name"].lower() == item["name"].lower()), None)
                       or next((r for r in free if key and _topic_key(r["name"]) == key), None))
                if hit:
                    free.remove(hit)
                    self.db.execute("UPDATE topics SET code=?, level=? WHERE id=?", (item["code"], item["level"], hit["id"]))
                else:
                    self.db.execute("INSERT OR IGNORE INTO topics(id, subject_id, name, created, code, level) VALUES(?,?,?,?,?,?)",
                                    (new_id("t"), sid, item["name"], now_iso(), item["code"], item["level"]))
                n += 1
            self.db.execute("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("syllabus:" + sid, now_iso()))
            self.db.commit()                            # the topics and their flag land together or not at all
        return n

    def close(self):
        with self.lock:
            self.db.close()

    # -- plumbing
    def q(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def one(self, sql, args=()):
        rows = self.q(sql, args)
        return rows[0] if rows else None

    def run(self, sql, args=()):
        with self.lock:
            cur = self.db.execute(sql, args)
            self.db.commit()
            return cur

    # -- practice questions waiting for an answer (kept on disk so a restart does not expire them)
    def put_practice(self, item: dict):
        self.run("INSERT OR REPLACE INTO practice VALUES(?,?,?)", (item["id"], json.dumps(item), now_iso()))
        self.run("DELETE FROM practice WHERE id NOT IN (SELECT id FROM practice ORDER BY created DESC, rowid DESC LIMIT 200)")

    def get_practice(self, pid: str):
        row = self.one("SELECT body FROM practice WHERE id=?", (pid,))
        return json.loads(row["body"]) if row else None

    def drop_practice(self, pid: str):
        self.run("DELETE FROM practice WHERE id=?", (pid,))

    # -- subjects
    def subjects(self):
        return self.q("SELECT * FROM subjects ORDER BY rowid")

    def subject(self, ref: str | None):
        """A subject by id or (case-insensitive) name; None for no reference; StudyError if it does not exist."""
        if not ref:
            return None
        got = self.one("SELECT * FROM subjects WHERE id=? OR lower(name)=lower(?)", (ref, ref))
        if not got:
            raise StudyError("no such subject", 404)
        return got

    def add_subject(self, name: str, color: str = "#d9984a"):
        name = " ".join(str(name or "").split())[:40]
        if not name:
            raise StudyError("a subject needs a name")
        if self.one("SELECT 1 FROM subjects WHERE lower(name)=lower(?)", (name,)):
            raise StudyError("that subject exists", 409)
        sid = new_id("s")
        self.run("INSERT INTO subjects VALUES(?,?,?,?)", (sid, name, color, now_iso()))
        return self.one("SELECT * FROM subjects WHERE id=?", (sid,))

    def remove_subject(self, sid: str):
        self.subject(sid)
        for src in self.q("SELECT id FROM sources WHERE subject_id=?", (sid,)):
            self.remove_source(src["id"])
        self.run("DELETE FROM reviews WHERE card_id IN (SELECT id FROM cards WHERE subject_id=?)", (sid,))
        for t in ("cards", "notes", "chunks", "topics", "attempts", "tests"):
            self.run(f"DELETE FROM {t} WHERE subject_id=?", (sid,))
        for t in ("notebooks", "boards", "tutor_threads"):  # pen work and tutor chats are kept, just no longer filed under a subject
            self.run(f"UPDATE {t} SET subject_id=NULL WHERE subject_id=?", (sid,))
        self.run("DELETE FROM subjects WHERE id=?", (sid,))

    # -- files
    def put_file(self, name: str, mime: str, data: bytes) -> str:
        if len(data) > MAX_FILE:
            raise StudyError("that file is too big (25 MB limit)", 413)
        fid = new_id("f")
        (self.folder / "files" / fid).write_bytes(data)
        self.run("INSERT INTO files VALUES(?,?,?,?,?)", (fid, name[:120], mime, len(data), now_iso()))
        return fid

    def get_file(self, fid: str):
        meta = self.one("SELECT * FROM files WHERE id=?", (fid,))
        if not meta:
            return None
        try:
            return meta, (self.folder / "files" / fid).read_bytes()
        except OSError:
            return None

    # -- topics: the syllabus list plus his own; the AI only ever picks
    @staticmethod
    def _clean_topic(name) -> str:
        return " ".join(str(name or "").split())[:80]

    @staticmethod
    def is_syllabus(code) -> bool:
        return bool(code) and code != "unfiled" and not str(code).startswith("u.")

    def _find_topic(self, subject_id: str, name: str, fuzzy: bool = True) -> str | None:
        """An existing topic for this name, never Unfiled: exact name, then the same _topic_key ("Quadratics" is
        "Quadratic equations"), then (fuzzy) the one listed topic whose key words hold all of the name's ("Moles",
        "Chemical calculations (mole)" -> "Chemical calculations (mole concept)") or, failing that, the one whose words
        the name holds all of ("Pressure in liquids" -> "Pressure"). More than one candidate is a miss, not a guess."""
        rows = [{**r, "name": str(r["name"])} for r in self.q("SELECT id, name, code FROM topics WHERE subject_id=?", (subject_id,))
                if r["name"] and r["code"] != "unfiled"]
        low = name.lower()
        for r in rows:
            if r["name"].lower() == low:
                return r["id"]
        key = _topic_key(name)
        for r in rows:
            if key and _topic_key(r["name"]) == key:
                return r["id"]
        words_ = set(key.split())
        if not fuzzy or not words_:
            return None
        listed = [(r["id"], set(_topic_key(r["name"]).split())) for r in rows if r["code"]]
        for test in (lambda tw: words_ <= tw, lambda tw: tw and tw <= words_):
            got = {tid for tid, tw in listed if test(tw)}
            if len(got) == 1:
                return got.pop()
            if got:
                return None
        return None

    def unfiled_topic(self, subject_id: str) -> str:
        """The subject's Unfiled topic (code "unfiled"), made the first time something lands there."""
        got = self.one("SELECT id FROM topics WHERE subject_id=? AND code='unfiled'", (subject_id,))
        if got:
            return got["id"]
        with self.lock:
            old = self.db.execute("SELECT id FROM topics WHERE subject_id=? AND name='Unfiled'", (subject_id,)).fetchone()
            if old:                                     # a topic he once called Unfiled becomes the real one
                self.db.execute("UPDATE topics SET code='unfiled' WHERE id=?", (old["id"],))
                tid = old["id"]
            else:
                tid = new_id("t")
                self.db.execute("INSERT INTO topics(id, subject_id, name, created, code, level) VALUES(?,?,?,?,?,?)",
                                (tid, subject_id, "Unfiled", now_iso(), "unfiled", "upper"))
            self.db.commit()
        return tid

    def topic(self, subject_id: str, name: str, create: bool = False) -> str:
        """The topic for a name. The AI may only pick: with create=False an unknown name is the subject's Unfiled topic.
        create=True is for his own actions only, and makes a user topic (code u.<id>)."""
        name = self._clean_topic(name) or "General"
        got = self._find_topic(subject_id, name, fuzzy=not create)
        if got:
            return got
        if not create:
            return self.unfiled_topic(subject_id)
        tid = new_id("t")
        self.run("INSERT INTO topics(id, subject_id, name, created, code, level) VALUES(?,?,?,?,?,?)",
                 (tid, subject_id, name, now_iso(), "u." + tid, "upper"))
        return tid

    def file_topic(self, tbl: str, ref: str, subject_id: str, name: str | None) -> str | None:
        """File one row under the topic for a model's (or free-text) name. Landing on Unfiled keeps the name as a hint, so he can
        file it later; landing anywhere else drops any old hint. No name: no topic."""
        if tbl not in HINT_TABLES:
            raise StudyError("rows of that kind have no topic")
        name = self._clean_topic(name)
        tid = self.topic(subject_id, name) if name else None
        unf = bool(tid) and bool(self.one("SELECT 1 FROM topics WHERE id=? AND code='unfiled'", (tid,)))
        with self.lock:
            self.db.execute(f"UPDATE {tbl} SET topic_id=? WHERE id=?", (tid, ref))
            if unf:
                self.db.execute("INSERT OR REPLACE INTO topic_hints(tbl, ref, subject_id, name, created) VALUES(?,?,?,?,?)",
                                (tbl, ref, subject_id, name, now_iso()))
            else:
                self.db.execute("DELETE FROM topic_hints WHERE tbl=? AND ref=?", (tbl, ref))
            self.db.commit()
        return tid

    def _unfiled_rows(self, subject_id: str | None = None, name: str | None = None) -> list[dict]:
        """Hints whose row still exists and still sits on its subject's Unfiled topic."""
        out = []
        for tbl in HINT_TABLES:
            sql = (f"SELECT h.tbl, h.ref, h.subject_id, h.name FROM topic_hints h JOIN {tbl} x ON x.id=h.ref "
                   "JOIN topics t ON t.id=x.topic_id AND t.code='unfiled' WHERE h.tbl=?")
            args: list = [tbl]
            if subject_id:
                sql += " AND h.subject_id=?"
                args.append(subject_id)
            if name is not None:
                sql += " AND lower(h.name)=lower(?)"
                args.append(name)
            out += self.q(sql + " ORDER BY h.created, h.rowid", args)
        return out

    def unfiled(self, subject_id: str | None = None) -> list[dict]:
        """What landed on Unfiled, grouped by the name the model gave: [{subject_id, name, count}], most first."""
        groups: dict[tuple, dict] = {}
        for r in self._unfiled_rows(subject_id):
            g = groups.setdefault((r["subject_id"], r["name"].lower()), {"subject_id": r["subject_id"], "name": r["name"], "count": 0})
            g["count"] += 1
        return sorted(groups.values(), key=lambda g: (-g["count"], g["name"].lower()))

    def file_unfiled(self, subject_id: str, name: str, tid: str) -> int:
        """Move every Unfiled row with this hint name to a real topic of the same subject. Returns how many moved."""
        t = self.one("SELECT * FROM topics WHERE id=?", (tid,))
        if not t or t["subject_id"] != subject_id or t["code"] == "unfiled":
            raise StudyError("file them under a topic of the same subject")
        rows = self._unfiled_rows(subject_id, self._clean_topic(name))
        with self.lock:
            for r in rows:
                self.db.execute(f"UPDATE {r['tbl']} SET topic_id=? WHERE id=?", (tid, r["ref"]))
                self.db.execute("DELETE FROM topic_hints WHERE tbl=? AND ref=?", (r["tbl"], r["ref"]))
            self.db.commit()
        return len(rows)

    def set_level(self, tid: str, level: str):
        if level not in syllabus.LEVELS:
            raise StudyError("level is lower or upper")
        if not self.one("SELECT 1 FROM topics WHERE id=?", (tid,)):
            raise StudyError("no such topic", 404)
        self.run("UPDATE topics SET level=? WHERE id=?", (level, tid))
        return self.one("SELECT * FROM topics WHERE id=?", (tid,))

    def topic_matches(self) -> list[dict]:
        """Every topic that is not on the syllabus list and not Unfiled (old free-text ones, and his own), with the syllabus topic
        of the same subject whose key words overlap most as a suggestion (None when nothing overlaps)."""
        rows = self.q("SELECT id, name, subject_id, code FROM topics ORDER BY subject_id, name")
        listed: dict[str, list] = {}
        for r in rows:
            if self.is_syllabus(r["code"]) and r["name"]:
                listed.setdefault(r["subject_id"], []).append((r, set(_topic_key(r["name"]).split())))
        out = []
        for r in rows:
            if self.is_syllabus(r["code"]) or r["code"] == "unfiled":
                continue
            mine, best = set(_topic_key(str(r["name"] or "")).split()), None
            for t, tw in listed.get(r["subject_id"], []):
                common = len(mine & tw)
                if common:
                    score = (common, common / len(mine | tw))
                    if best is None or score > best[0]:
                        best = (score, t)
            out.append({"id": r["id"], "name": r["name"], "subject_id": r["subject_id"], "code": r["code"] or "",
                        "suggest": {"id": best[1]["id"], "name": best[1]["name"]} if best else None})
        return out

    def topics(self, subject_id: str | None = None):
        sql = ("SELECT t.*, (SELECT COUNT(*) FROM cards c WHERE c.topic_id=t.id AND c.state='approved') AS cards, "
               "(SELECT COUNT(*) FROM notes n WHERE n.topic_id=t.id) AS notes FROM topics t")
        rows = self.q(sql + (" WHERE t.subject_id=?" if subject_id else "") + " ORDER BY t.name", (subject_id,) if subject_id else ())
        weak = {w["id"]: w for w in self.weak_topics(subject_id, limit=1000, include_ok=True)}
        for r in rows:
            r["weakness"] = round(weak.get(r["id"], {}).get("weakness", 0.0), 3)
        return rows

    def rename_topic(self, tid: str, name: str):
        t = self.one("SELECT * FROM topics WHERE id=?", (tid,))
        if not t:
            raise StudyError("no such topic", 404)
        name = self._clean_topic(name)
        if not name:
            raise StudyError("a topic needs a name")
        if self.is_syllabus(t["code"]) or t["code"] == "unfiled":
            raise StudyError("syllabus topics keep their names", 409)
        other = self._find_topic(t["subject_id"], name, fuzzy=False)     # his own action: an exact or same-key name, never a guess
        if other and other != tid:                  # renaming onto an existing topic merges the two
            self.merge_topics(tid, other)
            return self.one("SELECT * FROM topics WHERE id=?", (other,))
        self.run("UPDATE topics SET name=? WHERE id=?", (name, tid))
        return self.one("SELECT * FROM topics WHERE id=?", (tid,))

    def merge_topics(self, src: str, dst: str):
        a, b = (self.one("SELECT * FROM topics WHERE id=?", (x,)) for x in (src, dst))
        if not a or not b or a["subject_id"] != b["subject_id"] or src == dst:
            raise StudyError("those topics cannot be merged")
        if self.is_syllabus(a["code"]) or "unfiled" in (a["code"], b["code"]):
            raise StudyError("syllabus topics stay; file Unfiled rows by name")
        with self.lock:
            for t in HINT_TABLES:
                self.db.execute(f"UPDATE {t} SET topic_id=? WHERE topic_id=?", (dst, src))
            for t in ("rules", "lessons"):          # what was learnt about the old topic follows it (a lesson only if dst has none)
                self.db.execute(f"UPDATE OR IGNORE {t} SET topic_id=? WHERE topic_id=?", (dst, src))
            self.db.execute("DELETE FROM topics WHERE id=?", (src,))
            self.db.commit()

    def weak_topics(self, subject_id: str | None = None, limit: int = 5, include_ok: bool = False):
        """Topics ranked by how badly they are going: weakness = 1 - mastery score / 100 (0 for a topic with no evidence)."""
        from cyph.core.mastery import topic_mastery
        out = []
        on = today()
        for t in self.q("SELECT * FROM topics" + (" WHERE subject_id=?" if subject_id else ""), (subject_id,) if subject_id else ()):
            m = topic_mastery(self, t["id"], on)
            weakness = 0.0 if m["score"] is None else 1 - m["score"] / 100
            if weakness > 0.15 or include_ok:
                counts = self.one("SELECT (SELECT COUNT(*) FROM attempts WHERE topic_id=?) AS attempts, "
                                  "(SELECT COUNT(*) FROM cards WHERE topic_id=? AND state='approved') AS cards", (t["id"], t["id"]))
                out.append({"id": t["id"], "subject_id": t["subject_id"], "name": t["name"], "weakness": weakness,
                            "score": m["score"], "label": m["label"], "attempts": counts["attempts"], "cards": counts["cards"]})
        out.sort(key=lambda x: -x["weakness"])
        return out[:limit]

    # -- notes and chunks
    def add_note(self, subject_id: str, title: str, body: str, kind: str = "typed", source_id: str | None = None,
                 topic: str | None = None, embeddings: list | None = None):
        title = " ".join(str(title or "").split())[:120] or "Untitled"
        body = str(body or "").strip()
        if not body:
            raise StudyError("a note needs some text")
        nid = new_id("n")
        ts = now_iso()
        self.run("INSERT INTO notes VALUES(?,?,?,?,?,?,?,?,?)", (nid, subject_id, source_id, None, title, body[:60000], kind, ts, ts))
        self.file_topic("notes", nid, subject_id, topic)
        self.set_chunks(nid, subject_id, body, embeddings)
        return self.note(nid)

    def set_chunks(self, nid: str, subject_id: str, body: str, embeddings=None, pieces=None):
        pieces = pieces or chunk_text(body)
        with self.lock:
            self.db.execute("DELETE FROM chunks WHERE note_id=?", (nid,))
            for i, p in enumerate(pieces):
                emb = _vec(embeddings[i]) if embeddings and i < len(embeddings) and embeddings[i] else None
                self.db.execute("INSERT INTO chunks(note_id, subject_id, text, embedding) VALUES(?,?,?,?)", (nid, subject_id, p, emb))
            self.db.commit()

    def note(self, nid: str):
        n = self.one("SELECT n.*, t.name AS topic FROM notes n LEFT JOIN topics t ON t.id=n.topic_id WHERE n.id=?", (nid,))
        if not n:
            raise StudyError("no such note", 404)
        return n

    def notes(self, subject_id: str | None = None, q: str = ""):
        sql = "SELECT n.id, n.subject_id, n.source_id, n.title, n.kind, n.updated, n.topic_id, t.name AS topic, substr(n.body,1,160) AS preview FROM notes n LEFT JOIN topics t ON t.id=n.topic_id"
        rows = self.q(sql + (" WHERE n.subject_id=?" if subject_id else "") + " ORDER BY n.updated DESC", (subject_id,) if subject_id else ())
        if q:
            w = words(q)
            rows = [r for r in rows if w & words(r["title"] + " " + r["preview"] + " " + (r["topic"] or ""))]
        return rows

    def edit_note(self, nid: str, patch: dict, embeddings=None):
        n = self.note(nid)
        title = " ".join(str(patch.get("title", n["title"])).split())[:120] or n["title"]
        body = str(patch.get("body", n["body"])).strip() or n["body"]
        self.run("UPDATE notes SET title=?, body=?, updated=? WHERE id=?", (title, body[:60000], now_iso(), nid))
        if "topic" in patch:
            self.file_topic("notes", nid, n["subject_id"], patch["topic"])
        if body != n["body"]:
            self.set_chunks(nid, n["subject_id"], body, embeddings)
        return self.note(nid)

    def remove_note(self, nid: str):
        self.note(nid)
        self.run("DELETE FROM chunks WHERE note_id=?", (nid,))
        self.run("DELETE FROM notes WHERE id=?", (nid,))

    # -- cards
    def add_card(self, subject_id: str, front: str, back: str, state: str = "draft", topic: str | None = None,
                 note_id: str | None = None, image_id: str | None = None, source_id: str | None = None):
        front, back = str(front or "").strip()[:1500], str(back or "").strip()[:3000]
        if not front or not back:
            raise StudyError("a card needs a front and a back")
        if state not in CARD_STATES:
            raise StudyError("bad card state")
        cid = new_id("c")
        self.run("INSERT INTO cards(id,subject_id,topic_id,note_id,front,back,image_id,state,due,created,source_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                 (cid, subject_id, None, note_id, front, back, image_id, state, today().isoformat(), now_iso(), source_id))
        self.file_topic("cards", cid, subject_id, topic)
        return self.card(cid)

    def card(self, cid: str):
        c = self.one("SELECT c.*, t.name AS topic FROM cards c LEFT JOIN topics t ON t.id=c.topic_id WHERE c.id=?", (cid,))
        if not c:
            raise StudyError("no such card", 404)
        return c

    def cards(self, subject_id=None, state=None, limit=500):
        sql, args = "SELECT c.*, t.name AS topic FROM cards c LEFT JOIN topics t ON t.id=c.topic_id WHERE 1=1", []
        if subject_id:
            sql += " AND c.subject_id=?"
            args.append(subject_id)
        if state:
            sql += " AND c.state=?"
            args.append(state)
        return self.q(sql + " ORDER BY c.created DESC LIMIT ?", (*args, limit))

    def drafts(self, subject_id=None) -> list[dict]:
        """Cards waiting for his swipe, oldest first, each with where it came from."""
        sql = ("SELECT c.*, t.name AS topic, s.title AS src_title, s.kind AS src_kind FROM cards c LEFT JOIN topics t ON t.id=c.topic_id "
               "LEFT JOIN sources s ON s.id=c.source_id WHERE c.state='draft'")
        rows = self.q(sql + (" AND c.subject_id=?" if subject_id else "") + " ORDER BY c.created, c.rowid", (subject_id,) if subject_id else ())
        for r in rows:
            title, kind = r.pop("src_title"), r.pop("src_kind")
            r["source_title"] = title or ("Debrief" if kind == "debrief" or r.get("source_id") == "debrief" else "Cyph")
        return rows

    def triage(self, cid: str, action: str, patch: dict | None = None) -> dict | None:
        """His swipe on a draft: keep (with an optional front/back/topic edit) approves it, bin deletes it."""
        c = self.card(cid)
        if c["state"] != "draft":
            raise StudyError("only a draft can be kept or binned", 409)
        if action == "bin":
            self.remove_card(cid)
            return None
        if action != "keep":
            raise StudyError("action must be keep or bin")
        edit = {k: v for k, v in (patch or {}).items() if k in ("front", "back", "topic", "image_id") and v is not None}
        return self.edit_card(cid, {**edit, "state": "approved"})

    def approve_all(self, subject_id: str | None = None, source_id: str | None = None) -> dict:
        """Approve all waiting draft cards, optionally scoped to one subject or source."""
        sql, args = "UPDATE cards SET state='approved' WHERE state='draft'", []
        if subject_id:
            sql += " AND subject_id=?"
            args.append(subject_id)
        if source_id:
            sql += " AND source_id=?"
            args.append(source_id)
        with self.lock:
            cur = self.db.execute(sql, tuple(args))
            self.db.commit()
            return {"approved": cur.rowcount}

    def _drop_orphan_image(self, fid: str | None):
        if not fid:
            return
        if self.one("SELECT 1 FROM cards WHERE image_id=? LIMIT 1", (fid,)):
            return
        if self.one("SELECT 1 FROM pages WHERE image_id=? LIMIT 1", (fid,)):
            return
        self.run("DELETE FROM files WHERE id=?", (fid,))

    def set_card_image(self, cid: str, image_id: str | None):
        return self.edit_card(cid, {"image_id": image_id or None})

    def edit_card(self, cid: str, patch: dict):
        c = self.card(cid)
        front = str(patch.get("front", c["front"])).strip() or c["front"]
        back = str(patch.get("back", c["back"])).strip() or c["back"]
        state = patch.get("state", c["state"])
        if state not in CARD_STATES:
            raise StudyError("bad card state")
        raw_img = patch.get("image_id", c["image_id"]) if "image_id" in patch else c["image_id"]
        image = (str(raw_img).strip() or None) if raw_img is not None else None
        self.run("UPDATE cards SET front=?, back=?, state=?, image_id=? WHERE id=?", (front[:1500], back[:3000], state, image, cid))
        if c["image_id"] and c["image_id"] != image:
            self._drop_orphan_image(c["image_id"])
        if "topic" in patch:
            self.file_topic("cards", cid, c["subject_id"], patch["topic"])
        return self.card(cid)

    def remove_card(self, cid: str):
        c = self.card(cid)
        self.run("DELETE FROM reviews WHERE card_id=?", (cid,))
        self.run("DELETE FROM cards WHERE id=?", (cid,))
        self._drop_orphan_image(c["image_id"])

    def due(self, subject_id=None, limit=50, on: date | None = None):
        on = on or today()
        sql, args = "SELECT c.*, t.name AS topic FROM cards c LEFT JOIN topics t ON t.id=c.topic_id WHERE c.state='approved' AND c.due<=?", [on.isoformat()]
        if subject_id:
            sql += " AND c.subject_id=?"
            args.append(subject_id)
        return self.q(sql + " ORDER BY c.due, c.created LIMIT ?", (*args, limit))

    # -- FSRS: the only writers of a card's due are review() and the one-time replay_fsrs()
    def _kv(self, k):
        r = self.one("SELECT v FROM kv WHERE k=?", (k,))
        return r["v"] if r else None

    def params(self) -> list[float]:
        """This learner's 19 FSRS weights (kv fsrs:w once fitted), else the FSRS-5 defaults. Always a fresh list."""
        try:
            w = json.loads(self._kv("fsrs:w") or "null")
            if isinstance(w, list) and len(w) == len(fsrs.W5):
                return [float(x) for x in w]
        except (ValueError, TypeError):
            pass
        return list(fsrs.W5)

    def retention(self, card: dict) -> float:
        """Desired retention for this card: 0.85 on a lower secondary topic, else 0.90."""
        t = self.one("SELECT level FROM topics WHERE id=?", (card.get("topic_id"),)) if card.get("topic_id") else None
        return 0.85 if t and t["level"] == "lower" else 0.90

    @staticmethod
    def _elapsed(card: dict, on: date) -> int:
        return (on - date.fromisoformat(card["last_review"])).days if card.get("last_review") else 0

    def recall(self, card: dict, on: date | None = None) -> float | None:
        """The chance he remembers the card now; None for a card never reviewed."""
        if card.get("stability") is None or not card.get("last_review"):
            return None
        return fsrs.retrievability(max(0, self._elapsed(card, on or today())), card["stability"])

    def preview(self, card: dict, on: date | None = None) -> dict[str, int]:
        """Days until the card is next due for each rating, keyed "1".."4". Writes nothing."""
        on, w, ret = on or today(), self.params(), self.retention(card)
        el = self._elapsed(card, on)
        out = {str(r): fsrs.interval(fsrs.step(card.get("stability"), card.get("difficulty"), el, r, w)[0], ret) for r in RATINGS}
        out["1"] = 0                                     # a wrong card comes back in the same sitting
        if self.daily.wrong_on(card["id"], on):
            out.update({k: max(AFTER_WRONG, v) for k, v in out.items() if k != "1"})
        return out

    def review(self, cid: str, rating: int, on: date | None = None):
        try:
            rating = int(rating)
        except (TypeError, ValueError):
            rating = 0
        if rating not in RATINGS:
            raise StudyError("rating must be 1 to 4")
        c = self.card(cid)
        if c["state"] != "approved":
            raise StudyError("only approved cards can be reviewed", 409)
        on = on or today()
        s, d = fsrs.step(c["stability"], c["difficulty"], self._elapsed(c, on), rating, self.params())
        # wrong: it stays for today until he gets it right, then skips tomorrow instead of coming back every single day
        ivl = 0 if rating == 1 else fsrs.interval(s, self.retention(c))
        if rating != 1 and self.daily.wrong_on(cid, on):
            ivl = max(AFTER_WRONG, ivl)
        lapses = c["lapses"] + (1 if rating == 1 and c["stability"] is not None else 0)
        at = now_iso() if on == today() else datetime.combine(on, datetime.now(TZ).time(), TZ).isoformat(timespec="seconds")
        with self.lock:
            self.db.execute("UPDATE cards SET stability=?, difficulty=?, last_review=?, interval=?, reps=?, lapses=?, due=? WHERE id=?",
                            (s, d, on.isoformat(), ivl, c["reps"] + 1, lapses, (on + timedelta(days=ivl)).isoformat(), cid))
            self.db.execute("INSERT INTO reviews(card_id, grade, rating, at, interval) VALUES(?,?,?,?,?)", (cid, rating - 1, rating, at, ivl))
            self.db.commit()
        return {**self.card(cid), "stuck": rating == 1 and self.daily.mark_if_stuck(cid, at)}

    def _histories(self) -> dict[str, list[tuple[str, int]]]:
        out: dict[str, list[tuple[str, int]]] = {}
        for r in self.q("SELECT card_id, at, rating FROM reviews WHERE rating BETWEEN 1 AND 4 AND at IS NOT NULL ORDER BY card_id, id"):
            out.setdefault(r["card_id"], []).append((r["at"], r["rating"]))
        return out

    def replay_fsrs(self) -> int:
        """Once per database (kv fsrs:v1): rebuild every reviewed card's FSRS state from its review history.
        Adds state only: no row or column is removed, and ease stays as it was."""
        if self._kv("fsrs:v1"):
            return 0
        w, n = self.params(), 0
        with self.lock:
            for cid, hist in self._histories().items():
                card = self.one("SELECT * FROM cards WHERE id=?", (cid,))
                st = fsrs.replay(hist, w) if card else None
                if not st:
                    continue
                ivl = fsrs.interval(st["stability"], self.retention(card))
                due = (date.fromisoformat(st["last_review"]) + timedelta(days=ivl)).isoformat()
                self.db.execute("UPDATE cards SET stability=?, difficulty=?, last_review=?, reps=?, lapses=?, interval=?, due=? WHERE id=?",
                                (st["stability"], st["difficulty"], st["last_review"], st["reps"], st["lapses"], ivl, due, cid))
                n += 1
            self.db.execute("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("fsrs:v1", now_iso()))
            self.db.commit()
        return n

    def maybe_fit(self, on: date) -> bool:
        """Refit the weights to his own reviews: at most once every 7 days, and only with 1000 reviews or more."""
        last = self._kv("fsrs:fit_at")
        if last and (on - date.fromisoformat(last)).days < 7:
            return False
        if self.one("SELECT COUNT(*) n FROM reviews WHERE rating BETWEEN 1 AND 4")["n"] < fsrs.MIN_FIT_REVIEWS:
            return False
        w = [float(x) for x in fsrs.fit(list(self._histories().values()), self.params())]
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("fsrs:w", json.dumps(w)))
            self.db.execute("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("fsrs:fit_at", on.isoformat()))
            self.db.commit()
        return True

    def new_today(self, on: date | None = None, level: str | None = None) -> int:
        """Cards whose first-ever review is on this day (optionally only those on topics of one level)."""
        sql = ("SELECT COUNT(*) n FROM (SELECT r.card_id, MIN(substr(r.at,1,10)) d FROM reviews r GROUP BY r.card_id) f "
               "JOIN cards c ON c.id=f.card_id LEFT JOIN topics t ON t.id=c.topic_id WHERE f.d=?")
        args = [(on or today()).isoformat()]
        if level:
            sql += " AND t.level=?"
            args.append(level)
        return self.one(sql, tuple(args))["n"]

    def stats(self, subject_id=None, on: date | None = None):
        on = on or today()
        w, a = (" AND subject_id=?", (subject_id,)) if subject_id else ("", ())
        cnt = lambda state: self.one(f"SELECT COUNT(*) n FROM cards WHERE state=?{w}", (state, *a))["n"]  # noqa: E731
        since = (on - timedelta(days=30)).isoformat()
        rv = self.q("SELECT r.grade, r.rating, r.at FROM reviews r JOIN cards c ON c.id=r.card_id WHERE r.at>=?" + w.replace("subject_id", "c.subject_id"), (since, *a))
        done_today = sum(1 for r in rv if r["at"][:10] == on.isoformat())
        days = {r["at"][:10] for r in rv}
        streak, d = 0, on
        while d.isoformat() in days or (d == on and streak == 0 and (on - timedelta(days=1)).isoformat() in days):
            if d.isoformat() in days:
                streak += 1
            d -= timedelta(days=1)
        return {"approved": cnt("approved"), "drafts": cnt("draft"), "suspended": cnt("suspended"),
                "due": len(self.daily.cards(subject_id, on)), "reviewed_today": done_today, "streak": streak,
                "retention": round(sum(1 for r in rv if (r["rating"] or r["grade"] + 1) >= 2) / len(rv), 3) if rv else None,
                "reviews_30d": len(rv), "new_today": self.new_today(on)}

    # -- attempts
    def add_attempt(self, subject_id, topic, kind, prompt, answer, score, mx, feedback, scheme="", question_id=None,
                    hints=0, detail=""):
        aid = new_id("a")
        self.run("INSERT INTO attempts(id,subject_id,topic_id,kind,prompt,answer,score,max,feedback,scheme,at,question_id,hints,detail) "
                 "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                 (aid, subject_id, None, kind, prompt[:4000], answer[:8000], float(score), float(mx), feedback[:4000], scheme[:4000],
                  now_iso(), question_id, int(hints), detail[:8000]))
        self.file_topic("attempts", aid, subject_id, topic)
        return self.one("SELECT * FROM attempts WHERE id=?", (aid,))

    def attempts(self, subject_id=None, limit=50):
        return self.q("SELECT a.*, t.name AS topic FROM attempts a LEFT JOIN topics t ON t.id=a.topic_id" +
                      (" WHERE a.subject_id=?" if subject_id else "") + " ORDER BY a.at DESC LIMIT ?", ((subject_id,) if subject_id else ()) + (limit,))

    # -- tests
    def add_test(self, subject_id, title, day, topics, plan_event_id=None):
        tid = new_id("x")
        self.run("INSERT INTO tests(id,subject_id,title,date,plan_event_id,topics,created) VALUES(?,?,?,?,?,?,?)",
                 (tid, subject_id, title[:120], day, plan_event_id, json.dumps(topics), now_iso()))
        return self.test(tid)

    def set_test_blocks(self, tid, blocks):
        self.run("UPDATE tests SET blocks=? WHERE id=?", (json.dumps([{"id": b["id"], "date": b["date"]} for b in blocks]), tid))

    def test(self, tid):
        t = self.one("SELECT * FROM tests WHERE id=?", (tid,))
        if not t:
            raise StudyError("no such test", 404)
        t["topics"] = json.loads(t["topics"] or "[]")
        t["blocks"] = json.loads(t.get("blocks") or "[]")
        return t

    def tests(self, subject_id=None):
        rows = self.q("SELECT id FROM tests" + (" WHERE subject_id=?" if subject_id else "") + " ORDER BY date", (subject_id,) if subject_id else ())
        return [self.test(r["id"]) for r in rows]

    def remove_test(self, tid):
        self.test(tid)
        self.run("DELETE FROM tests WHERE id=?", (tid,))

    # -- notebooks and boards (ink is stored as JSON strokes; the pen device owns the drawing)
    def _shelf_topic(self, subject_id, ref) -> str:
        """The topic a notebook or board is filed under: a topic id of that subject, else a name (his, so made if new)."""
        ref = self._clean_topic(ref)
        if not ref or not subject_id:
            return ""
        if self.one("SELECT 1 FROM topics WHERE id=? AND subject_id=?", (ref, subject_id)):
            return ref
        return self.topic(subject_id, ref, create=True)

    def _topic_name(self, tid) -> str:
        r = self.one("SELECT name FROM topics WHERE id=?", (tid,)) if tid else None
        return r["name"] if r else ""

    @staticmethod
    def _shelf_title(title, default) -> str:
        return " ".join(str(title or default).split())[:80]

    def add_notebook(self, subject_id, title, topic=""):
        nid = new_id("b")
        ts = now_iso()
        self.run("INSERT INTO notebooks(id, subject_id, title, created, updated, topic_id) VALUES(?,?,?,?,?,?)",
                 (nid, subject_id, self._shelf_title(title, "Notebook"), ts, ts, self._shelf_topic(subject_id, topic)))
        self.add_page(nid)
        return self.notebook(nid)

    def edit_notebook(self, nid, subject_id=None, title=None, topic=None):
        """Rename a notebook, move it to a subject (a loose one, so its pages can be checked), or file it under a topic.
        Only what is given changes."""
        nb = self.notebook(nid)
        if subject_id is None and title is None and topic is None:
            raise StudyError("nothing to change: give a subject, a name or a topic")
        if title is not None and not self._shelf_title(title, ""):
            raise StudyError("a notebook needs a name")
        subj = subject_id or nb["subject_id"]
        tid = self._shelf_topic(subj, topic) if topic is not None else (nb["topic_id"] if subj == nb["subject_id"] else "")
        self.run("UPDATE notebooks SET subject_id=?, title=?, topic_id=?, updated=? WHERE id=?",
                 (subj, self._shelf_title(title, "") if title is not None else nb["title"], tid, now_iso(), nid))
        return self.notebook(nid)

    def notebook(self, nid):
        nb = self.one("SELECT * FROM notebooks WHERE id=?", (nid,))
        if not nb:
            raise StudyError("no such notebook", 404)
        nb["topic_id"] = nb.get("topic_id") or ""
        nb["topic"] = self._topic_name(nb["topic_id"])
        nb["pages"] = [{"id": p["id"], "idx": p["idx"], "background": p["background"], "image_id": p.get("image_id") or ""}
                       for p in self.q("SELECT id, idx, background, image_id FROM pages WHERE notebook_id=? ORDER BY idx", (nid,))]
        return nb

    def notebooks(self, subject_id=None):
        rows = self.q("SELECT id FROM notebooks" + (" WHERE subject_id=?" if subject_id else "") + " ORDER BY updated DESC", (subject_id,) if subject_id else ())
        return [self.notebook(r["id"]) for r in rows]

    def add_page(self, nid, background="lined", kind="notes", topic_id="", image_id=""):
        self.notebook_exists(nid)
        if background not in ("lined", "grid", "blank", "dots"):
            raise StudyError("background: lined, grid, dots or blank")
        if kind not in ("notes", "blurt"):
            raise StudyError("kind: notes or blurt")
        idx = (self.one("SELECT MAX(idx) m FROM pages WHERE notebook_id=?", (nid,))["m"] or 0) + 1
        pid = new_id("p")
        self.run("INSERT INTO pages(id, notebook_id, idx, background, strokes, updated, kind, topic_id, image_id) VALUES(?,?,?,?,?,?,?,?,?)",
                 (pid, nid, idx, background, "[]", now_iso(), kind, topic_id or "", image_id or ""))
        return pid

    def notebook_exists(self, nid):
        if not self.one("SELECT 1 FROM notebooks WHERE id=?", (nid,)):
            raise StudyError("no such notebook", 404)

    def page(self, pid):
        p = self.one("SELECT * FROM pages WHERE id=?", (pid,))
        if not p:
            raise StudyError("no such page", 404)
        p["hash"] = hashlib.sha1((p["strokes"] or "[]").encode()).hexdigest()     # of the strokes JSON exactly as stored
        p["strokes"] = json.loads(p["strokes"] or "[]")
        p["kind"] = p.get("kind") or "notes"
        p["topic_id"] = p.get("topic_id") or ""
        p["image_id"] = p.get("image_id") or ""
        return p

    def page_image(self, page: dict) -> bytes | None:
        fid = page.get("image_id") or ""
        if not fid:
            return None
        try:
            got = self.get_file(fid)
            return got[1] if got else None
        except Exception:
            return None

    def save_page(self, pid, strokes, background=None):
        self.page(pid)
        if not isinstance(strokes, list) or len(strokes) > 20000:
            raise StudyError("strokes must be a list")
        clean = []
        for s in strokes:
            pts = s.get("pts") if isinstance(s, dict) else None
            if not isinstance(pts, list) or not pts:
                continue
            try:
                clean.append({"c": str(s.get("c", "#e8e4d8"))[:9], "w": float(s.get("w", 2)),
                              "pts": [[float(p[0]), float(p[1])] for p in pts[:5000]], "k": str(s.get("k", "pen"))[:8]})
            except (TypeError, ValueError, IndexError, KeyError):
                raise StudyError("a stroke is malformed")
        self.run("UPDATE pages SET strokes=?, updated=? WHERE id=?", (json.dumps(clean), now_iso(), pid))
        if background:
            if background not in ("lined", "grid", "blank", "dots"):
                raise StudyError("background: lined, grid, dots or blank")
            self.run("UPDATE pages SET background=? WHERE id=?", (background, pid))
        nb = self.page(pid)["notebook_id"]
        self.run("UPDATE notebooks SET updated=? WHERE id=?", (now_iso(), nb))
        return self.page(pid)

    def remove_page(self, pid):
        p = self.page(pid)
        if self.one("SELECT COUNT(*) n FROM pages WHERE notebook_id=?", (p["notebook_id"],))["n"] <= 1:
            raise StudyError("a notebook keeps at least one page", 409)
        self.run("DELETE FROM pages WHERE id=?", (pid,))

    def remove_notebook(self, nid):
        self.notebook_exists(nid)
        self.run("DELETE FROM pages WHERE notebook_id=?", (nid,))
        self.run("DELETE FROM notebooks WHERE id=?", (nid,))

    def add_board(self, subject_id, title, topic=""):
        bid = new_id("d")
        ts = now_iso()
        self.run("INSERT INTO boards(id, subject_id, title, created, updated, topic_id) VALUES(?,?,?,?,?,?)",
                 (bid, subject_id, self._shelf_title(title, "Board"), ts, ts, self._shelf_topic(subject_id, topic)))
        return self.board(bid)

    def edit_board(self, bid, subject_id=None, title=None, topic=None):
        b = self.board(bid)
        if subject_id is None and title is None and topic is None:
            raise StudyError("nothing to change: give a subject, a name or a topic")
        if title is not None and not self._shelf_title(title, ""):
            raise StudyError("a board needs a name")
        subj = subject_id or b["subject_id"]
        tid = self._shelf_topic(subj, topic) if topic is not None else (b["topic_id"] if subj == b["subject_id"] else "")
        self.run("UPDATE boards SET subject_id=?, title=?, topic_id=?, updated=? WHERE id=?",
                 (subj, self._shelf_title(title, "") if title is not None else b["title"], tid, now_iso(), bid))
        return self.board(bid)

    BOARD_KINDS = ("stroke", "text", "sticky", "shape", "connector", "image", "pdf_page", "link")

    def board(self, bid):
        b = self.one("SELECT * FROM boards WHERE id=?", (bid,))
        if not b:
            raise StudyError("no such board", 404)
        b["topic_id"] = b.get("topic_id") or ""
        b["topic"] = self._topic_name(b["topic_id"])
        b["items"] = [{**i, "data": json.loads(i["data"] or "{}")} for i in self.q("SELECT * FROM board_items WHERE board_id=? ORDER BY rowid", (bid,))]
        return b

    def boards(self, subject_id=None):
        rows = self.q("SELECT b.id, b.subject_id, b.title, b.updated, COALESCE(b.topic_id,'') topic_id, COALESCE(t.name,'') topic, "
                      "(SELECT COUNT(*) FROM board_items i WHERE i.board_id=b.id) items "
                      "FROM boards b LEFT JOIN topics t ON t.id=b.topic_id" + (" WHERE b.subject_id=?" if subject_id else "") + " ORDER BY b.updated DESC",
                      (subject_id,) if subject_id else ())
        return rows

    def _item_row(self, bid, item: dict) -> tuple:
        kind = item.get("kind")
        if kind not in self.BOARD_KINDS:
            raise StudyError("item kind: " + ", ".join(self.BOARD_KINDS))
        iid = str(item.get("id") or new_id("i"))[:20]
        data = json.dumps(item.get("data") or {})
        if len(data) > 400000:
            raise StudyError("that item is too big")
        try:
            vals = [float(item.get(k, 0) or 0) for k in ("x", "y", "w", "h")]
        except (TypeError, ValueError):
            raise StudyError("bad item size or position")
        return (iid, bid, kind, *vals, data, now_iso())

    def put_items(self, bid, items: list[dict], deletes=()) -> int:
        """Many changes at once (an import, a lasso move): all of them land, or none. A board's other items are not read."""
        if not self.one("SELECT 1 FROM boards WHERE id=?", (bid,)):
            raise StudyError("no such board", 404)
        rows = [self._item_row(bid, i) for i in items]
        with self.lock:
            try:
                for iid in deletes:
                    self.db.execute("DELETE FROM board_items WHERE id=? AND board_id=?", (iid, bid))
                for r in rows:                              # ids are global: never move another board's item
                    n = self.db.execute("INSERT INTO board_items VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, x=excluded.x, y=excluded.y, "
                                        "w=excluded.w, h=excluded.h, data=excluded.data, updated=excluded.updated WHERE board_id=excluded.board_id", r).rowcount
                    if not n:
                        raise StudyError("that item belongs to another board", 409)
                self.db.execute("UPDATE boards SET updated=? WHERE id=?", (now_iso(), bid))
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise
        return len(rows)

    def put_item(self, bid, item: dict):
        item = {**item, "id": str(item.get("id") or new_id("i"))[:20]}
        self.put_items(bid, [item])
        got = self.one("SELECT * FROM board_items WHERE id=?", (item["id"],))
        return {**got, "data": json.loads(got["data"] or "{}")}

    def remove_item(self, bid, iid):
        self.board(bid)
        self.run("DELETE FROM board_items WHERE id=? AND board_id=?", (iid, bid))

    def remove_board(self, bid):
        self.board(bid)
        self.run("DELETE FROM board_items WHERE board_id=?", (bid,))
        self.run("DELETE FROM boards WHERE id=?", (bid,))

    # -- sources
    def add_source(self, subject_id, title, kind, file_id, status="processing", topic_id=""):
        sid = new_id("r")
        self.run("INSERT INTO sources(id, subject_id, title, kind, file_id, status, error, created, topic_id, reviewed) VALUES(?,?,?,?,?,?,?,?,?,0)",
                 (sid, subject_id, title[:120], kind, file_id, status, "", now_iso(), topic_id or ""))
        return self.source(sid)

    def source(self, sid):
        s = self.one("SELECT * FROM sources WHERE id=?", (sid,))
        if not s:
            raise StudyError("no such source", 404)
        return s

    def sources(self, subject_id=None):
        return self.q("SELECT * FROM sources" + (" WHERE subject_id=?" if subject_id else "") + " ORDER BY created DESC", (subject_id,) if subject_id else ())

    def outputs(self, sid):
        self.source(sid)
        return {r["kind"]: r["body"] for r in self.q("SELECT kind, body FROM source_outputs WHERE source_id=?", (sid,))}

    def set_output(self, sid, kind, body):
        self.run("INSERT OR REPLACE INTO source_outputs VALUES(?,?,?)", (sid, kind, body))

    def remove_source(self, sid):
        s = self.source(sid)
        kept_notebook = False
        if s.get("kind") == "flow":
            out = self.one("SELECT body FROM source_outputs WHERE source_id=? AND kind='flow'", (sid,))
            nid = None
            if out and out.get("body"):
                try:
                    nid = json.loads(out["body"]).get("notebook_id")
                except (ValueError, TypeError):
                    nid = None
            if nid and self.one("SELECT 1 FROM notebooks WHERE id=?", (nid,)):
                wrote = self.one("SELECT 1 FROM pages WHERE notebook_id=? AND COALESCE(strokes,'[]') NOT IN ('[]','')", (nid,))
                if wrote:
                    kept_notebook = True
                else:
                    for p in self.q("SELECT id, image_id FROM pages WHERE notebook_id=?", (nid,)):
                        self.run("DELETE FROM page_checks WHERE page_id=?", (p["id"],))
                        if p.get("image_id"):
                            self.run("DELETE FROM files WHERE id=?", (p["image_id"],))
                            (self.folder / "files" / p["image_id"]).unlink(missing_ok=True)
                    self.run("DELETE FROM pages WHERE notebook_id=?", (nid,))
                    self.run("DELETE FROM notebooks WHERE id=?", (nid,))
        for n in self.q("SELECT id FROM notes WHERE source_id=?", (sid,)):
            self.remove_note(n["id"])
        self.drop_made(sid)
        self.run("DELETE FROM source_outputs WHERE source_id=?", (sid,))
        self.run("DELETE FROM sources WHERE id=?", (sid,))
        if s.get("file_id"):
            self.run("DELETE FROM files WHERE id=?", (s["file_id"],))
            (self.folder / "files" / s["file_id"]).unlink(missing_ok=True)
        return {"kept_notebook": kept_notebook}

    def drop_made(self, sid):
        """The cards and questions an import made (undoing it, or reading it again)."""
        for c in self.q("SELECT id FROM cards WHERE source_id=?", (sid,)):
            self.remove_card(c["id"])
        for q in self.q("SELECT figure FROM questions WHERE source_id=? AND figure IS NOT NULL AND figure!=''", (sid,)):
            src = self.one("SELECT file_id FROM sources WHERE id=?", (sid,))
            if not src or q["figure"] != src["file_id"]:
                self.run("DELETE FROM files WHERE id=?", (q["figure"],))
                (self.folder / "files" / q["figure"]).unlink(missing_ok=True)
        self.run("DELETE FROM questions WHERE source_id=?", (sid,))

    def move_source(self, sid, subject_id):
        """Wrong subject: the source and everything it made go to another subject, keeping their topic names."""
        self.source(sid)
        if not self.one("SELECT 1 FROM subjects WHERE id=?", (subject_id,)):
            raise StudyError("no such subject", 404)
        old = set()
        for table in ("notes", "cards", "questions"):
            for r in self.q(f"SELECT id, topic_id FROM {table} WHERE source_id=?", (sid,)):
                t = self.one("SELECT name, code FROM topics WHERE id=?", (r["topic_id"],)) if r["topic_id"] else None
                hint = self.one("SELECT name FROM topic_hints WHERE tbl=? AND ref=?", (table, r["id"]))
                name = (hint or {}).get("name") if t and t["code"] == "unfiled" else (t or {}).get("name")
                if t:
                    old.add(r["topic_id"])
                self.run(f"UPDATE {table} SET subject_id=? WHERE id=?", (subject_id, r["id"]))
                self.file_topic(table, r["id"], subject_id, name)      # same name, refiled in the new subject (Unfiled + hint if it has none)
        self.run("UPDATE chunks SET subject_id=? WHERE note_id IN (SELECT id FROM notes WHERE source_id=?)", (subject_id, sid))
        self.run("UPDATE sources SET subject_id=? WHERE id=?", (subject_id, sid))
        src = self.source(sid)
        if src.get("kind") == "flow":
            out = self.one("SELECT body FROM source_outputs WHERE source_id=? AND kind='flow'", (sid,))
            if out and out.get("body"):
                try:
                    nid = json.loads(out["body"]).get("notebook_id")
                except (ValueError, TypeError):
                    nid = None
                if nid:
                    self.run("UPDATE notebooks SET subject_id=?, updated=? WHERE id=?", (subject_id, now_iso(), nid))
                    self.run("DELETE FROM page_checks WHERE page_id IN (SELECT id FROM pages WHERE notebook_id=?)", (nid,))
        for tid in old:                                 # an old free-text topic the move emptied does not stay behind as a ghost
            if (self.one("SELECT code FROM topics WHERE id=?", (tid,)) or {}).get("code") == "" and not any(self.one(f"SELECT 1 FROM {t} WHERE topic_id=?", (tid,)) for t in ("notes", "cards", "questions", "attempts", "homework")):
                self.run("DELETE FROM topics WHERE id=?", (tid,))
        return self.source(sid)

    # -- search
    def search(self, qvec, text: str, subject_id=None, k=5):
        """Chunks ranked by cosine similarity to the query vector; plain word overlap when there is no vector."""
        rows = self.q("SELECT ch.id, ch.note_id, ch.text, ch.embedding, n.title, n.subject_id FROM chunks ch JOIN notes n ON n.id=ch.note_id" +
                      (" WHERE ch.subject_id=?" if subject_id else ""), (subject_id,) if subject_id else ())
        scored = []
        qw = words(text)
        if qvec is not None:
            import numpy as np
            qv = np.asarray(qvec, dtype="float32")
            qn = float(np.linalg.norm(qv)) or 1.0
        for r in rows:
            s = 0.0
            if qvec is not None and r["embedding"]:
                v = _unvec(r["embedding"])
                if v.shape == qv.shape:
                    s = float(np.dot(qv, v) / (qn * (float(np.linalg.norm(v)) or 1.0)))
            elif qw:
                s = len(qw & words(r["text"])) / math.sqrt(len(qw) * max(1, len(words(r["text"]))))
            if s > 0:
                scored.append({"note_id": r["note_id"], "title": r["title"], "text": r["text"], "score": round(s, 4), "subject_id": r["subject_id"]})
        scored.sort(key=lambda x: -x["score"])
        return scored[:k]


# ---- Gemini ----------------------------------------------------------------------------------------------
class GeminiStudyAI:
    """The real model. Built lazily so importing the server never needs a key."""

    def __init__(self, model=STUDY_MODEL, embed_model=EMBED_MODEL, client=None):
        self.model, self.embed_model, self._client = model, embed_model, client

    def _cl(self):
        if self._client is None:
            from google import genai
            from ..keys import load_gemini_key
            key = load_gemini_key()
            if not key:
                raise StudyError("Gemini is not set up on the server (no GEMINI_API_KEY)", 503)
            self._client = genai.Client(api_key=key)
        return self._client

    def generate_light(self, system: str, prompt: str, parts=()) -> str:
        """A small job on the cheap model."""
        return self.generate(system, prompt, parts, model=LIGHT_MODEL)

    def generate(self, system: str, prompt: str, parts=(), model=None) -> str:
        from google.genai import types
        import time
        contents = [types.Part.from_bytes(data=p["data"], mime_type=p["mime"]) for p in parts] + [prompt]
        last = None
        for attempt in range(3):                       # a rate limit or a hiccup is retried, so a typed answer is not lost to it
            try:
                res = self._cl().models.generate_content(model=model or self.model, contents=contents,
                                                         config=types.GenerateContentConfig(system_instruction=system, max_output_tokens=8192,
                                                                                            http_options=types.HttpOptions(timeout=90_000)))
                return (res.text or "").strip()
            except StudyError:
                raise
            except Exception as e:
                last = e
                msg = str(e)
                retryable = any(c in msg for c in ("429", "500", "502", "503", "504", "UNAVAILABLE", "RESOURCE_EXHAUSTED", "timed out", "Timeout"))
                if not retryable or attempt == 2:
                    break
                time.sleep(2 * (attempt + 1))
        raise StudyError(f"Gemini could not answer ({type(last).__name__}). Try again in a minute.", 502)

    def embed(self, texts: list[str]) -> list[list[float]]:
        out = []
        for i in range(0, len(texts), 64):
            try:
                res = self._cl().models.embed_content(model=self.embed_model, contents=texts[i:i + 64])
            except StudyError:
                raise
            except Exception as e:
                raise StudyError(f"embedding failed ({type(e).__name__})", 502)
            out += [list(e.values) for e in res.embeddings]
        return out


from pathlib import Path

from ..keys import env_get

_SA = Path(__file__).resolve().parents[2] / "vertex-sa.json"


class ClaudeStudyAI(GeminiStudyAI):
    """Claude (Haiku 5.5) through Google Cloud Vertex AI for the writing, marking and lessons; embeddings stay on Gemini.
    Needs a Google Cloud project and credentials the server already has (GOOGLE_APPLICATION_CREDENTIALS or gcloud login).
    If Claude cannot answer (auth, quota, outage) the same request goes to Gemini so Study never goes dark."""

    def __init__(self, model="claude-haiku-5-5", project=None, region=None, fallback_model=STUDY_MODEL, **kw):
        super().__init__(model=fallback_model, **kw)
        self.claude_model = model
        self.project = project or env_get("CYPH_VERTEX_PROJECT") or env_get("GOOGLE_CLOUD_PROJECT")
        self.region = region or env_get("CYPH_VERTEX_REGION", "global")
        self.api_key = env_get("CYPH_VERTEX_API_KEY")           # Vertex express mode: a key instead of a service account
        self._vx = None
        self.last_backend = ""

    def _rest(self, system, content):
        """Vertex express mode: the Messages API over plain HTTPS, the key in a header (never in the URL or a log)."""
        import httpx
        host = "aiplatform.googleapis.com" if self.region == "global" else f"{self.region}-aiplatform.googleapis.com"
        url = f"https://{host}/v1/publishers/anthropic/models/{self.claude_model}:rawPredict"
        r = httpx.post(url, headers={"x-goog-api-key": self.api_key, "content-type": "application/json"}, timeout=90.0,
                       json={"anthropic_version": "vertex-2023-10-16", "max_tokens": 8192, "system": system,
                             "messages": [{"role": "user", "content": content}]})
        if r.status_code != 200:
            raise RuntimeError(f"vertex {r.status_code}")
        return "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text").strip()

    def _vertex(self):
        if self._vx is None:
            from anthropic import AnthropicVertex
            kw = {}
            sa = Path(__file__).resolve().parents[2] / "vertex-sa.json"        # the service account key, put there by the deploy
            if sa.exists():
                from google.oauth2 import service_account
                creds = service_account.Credentials.from_service_account_file(str(sa), scopes=["https://www.googleapis.com/auth/cloud-platform"])
                kw["credentials"] = creds
                if not self.project:
                    self.project = creds.project_id or ""
            self._vx = AnthropicVertex(region=self.region, project_id=self.project, timeout=90.0, **kw)
        return self._vx

    def generate_light(self, system: str, prompt: str, parts=()) -> str:
        return self.generate(system, prompt, parts)

    def generate(self, system: str, prompt: str, parts=(), model=None) -> str:
        import base64
        import time
        if self.project or self.api_key or (_SA.exists()):
            content: list = []
            for p in parts:
                mime = p["mime"]
                kind = "document" if mime == "application/pdf" else "image"
                content.append({"type": kind, "source": {"type": "base64", "media_type": mime, "data": base64.b64encode(p["data"]).decode()}})
            content.append({"type": "text", "text": prompt})
            for attempt in range(2):
                try:
                    if self.api_key and not _SA.exists():
                        text = self._rest(system, content)
                    else:
                        res = self._vertex().messages.create(model=self.claude_model, max_tokens=8192, system=system,
                                                             messages=[{"role": "user", "content": content}])
                        text = "".join(b.text for b in res.content if getattr(b, "type", "") == "text").strip()
                    if text:
                        self.last_backend = "claude"
                        return text
                    break
                except Exception as e:
                    msg = str(e)
                    if attempt == 0 and any(c in msg for c in ("429", "500", "502", "503", "529", "overloaded", "timed out", "Timeout")):
                        time.sleep(2)
                        continue
                    break
        self.last_backend = "gemini"
        return super().generate(system, prompt, parts, model=model)


class OpenRouterStudyAI(GeminiStudyAI):
    """Every study job asks paid Muse Ember from Meta first (his choice, 18 Dec 2026: it is much faster), and free
    Nemotron 3.5 only when Meta cannot answer. Gemini is kept for note search embeddings only."""

    def __init__(self, **kw):
        super().__init__(**kw)
        from .. import openrouter
        self._or = openrouter.openrouter_generate(models=openrouter.models_from_env("CYPH_OR_STUDY_MODELS", openrouter.STUDY_MODELS),
                                                  json_mode=False, max_tokens=openrouter.STUDY_TOKENS)
        self._fast = openrouter.openrouter_generate(models=[openrouter.FAST_MODEL], provider=openrouter.FAST_PROVIDER, attempts=1,
                                                    json_mode=False, max_tokens=openrouter.STUDY_TOKENS)
        self.last_backend = "openrouter"

    def generate_fast(self, effort: str, system: str, prompt: str, parts=()) -> str:
        """Muse Ember from Meta; if Meta cannot answer, the same request goes to free Nemotron straight away."""
        from .. import openrouter
        try:
            text = self._fast(prompt, system=system, parts=self._parts(parts), **({"effort": effort} if effort else {}))
            if text:
                self.last_backend = "ember"
                return text
        except openrouter.GivenUp:
            raise
        except Exception as e:
            log.warning("study: Muse Ember could not answer (%s), asking Nemotron", type(e).__name__)
        self.last_backend = "openrouter"
        return self._nemotron(effort, system, prompt, parts)

    @staticmethod
    def _parts(parts) -> list:
        import base64
        conv = []
        for p in parts:
            b64 = base64.b64encode(p["data"]).decode()
            if p["mime"].startswith("image/"):
                conv.append({"type": "image_url", "image_url": {"url": f"data:{p['mime']};base64,{b64}"}})
            else:
                conv.append({"type": "file", "mime": p["mime"], "data": b64, "name": p.get("name") or "file.pdf"})
        return conv

    def generate_light(self, system: str, prompt: str, parts=()) -> str:
        return self.generate(system, prompt, parts)

    def generate(self, system: str, prompt: str, parts=(), model=None) -> str:
        return self.generate_at("", system, prompt, parts)

    def generate_at(self, effort: str, system: str, prompt: str, parts=()) -> str:
        return self.generate_fast(effort, system, prompt, parts)

    def generate_note(self, system: str, prompt: str) -> str:
        """Free Nemotron first; if it is used up or down, paid Ember writes the note instead, so it still gets written."""
        from .. import openrouter
        try:
            text = self._nemotron("", system, prompt)
            if text:
                self.last_backend = "openrouter"
                return text
        except openrouter.GivenUp:
            raise
        except Exception as e:
            log.warning("study: Nemotron could not write the note (%s), asking Muse Ember", type(e).__name__)
        text = self._fast(prompt, system=system, parts=[])
        self.last_backend = "ember"
        return text

    def _nemotron(self, effort: str, system: str, prompt: str, parts=()) -> str:
        from .. import openrouter
        conv = self._parts(parts)
        try:
            return self._or(prompt, system=system, parts=conv, **({"effort": effort} if effort else {}))
        except openrouter.OutOfRequests:
            raise StudyError("Today's free AI requests are used up; they reset at 8 am." if openrouter.LIMIT.daily
                             else "The AI is busy right now. Try again in a minute.", 429)
        except openrouter.GivenUp:
            raise
        except openrouter.Refused:
            raise StudyError("The AI provider's safety filter refused this. On school work that is usually a false alarm, and trying "
                             "again won't help. If it's a PowerPoint, save it as a PDF and add that instead.", 422)
        except Exception as e:
            raise StudyError(f"The AI could not answer ({type(e).__name__}). Try again in a minute.", 502)


def make_study_ai():
    """OpenRouter's free models when OPENROUTER_API_KEY is set; else Claude Haiku 5.5 on Vertex when CYPH_STUDY_MODEL
    names a claude model and a project is set; otherwise Gemini."""
    if env_get("OPENROUTER_API_KEY") or env_get("OPENROUTER_KEY"):
        return OpenRouterStudyAI()
    model = env_get("CYPH_STUDY_MODEL")
    if model.startswith("claude"):
        ai = ClaudeStudyAI(model=model)
        if ai.project or ai.api_key or _SA.exists():
            return ai
    return GeminiStudyAI()


SYSTEM = ("You are Cyph's study engine for a Singapore secondary school student (Sec 3, working towards O-Level). "
          "Be accurate and syllabus-aware. Use plain text; write maths as LaTeX between $...$ and chemistry with \\ce{...}. "
          "Reply with exactly the format asked for and nothing else.")

LESSON_SCENES = ("callout {tone: tip|mnemonic|warn|idea, text}; pascal {rows 2-9, highlight row}; build {title, parts: [{tex, tag}], result: tex} (pieces that assemble into a result); "
                 "expand {title, lines: [{tex, note}]} (working revealed line by line, tex is LaTeX without $); table {title, head: [..], rows: [[..]], focus: row index}; "
                 "graph {title, points: [[x,y],...] at least 20 points YOU computed, marks: [{x,y,label}]}; numberline {min, max, marks: [{x,label}], shade: [from,to]}; "
                 "compare {left: {title, items}, right: {title, items}}; flow {nodes: [..], loop: bool}. Use only these types; no more than 7 scenes.")

MATH_COMMON = (" Singapore O-Level maths conventions: give a non-exact answer to 3 significant figures, an angle in degrees to 1 decimal place and money to "
               "2 decimal places, unless the question says otherwise; keep exact values (surds, fractions, multiples of pi) when asked; always give units. "
               "Mark scheme types: M = method, A = accuracy (only earned if the M before it is earned), B = independent mark. Follow-through (ft) is allowed: "
               "a correct method on a wrong earlier value still earns its M marks and an ft A mark. Geometry answers need the reason in words (for example "
               "angles in the same segment). Bearings are three figures. Never accept a final answer without working when the question says show or find.")
EMATH = " This is O-Level Elementary Mathematics (E-Math)."
AMATH = (" This is O-Level Additional Mathematics (A-Math). Exact forms are expected (surds, ln, e, pi). Give angles in radians when the question uses pi, "
         "otherwise degrees. For a 'show that' or 'prove' question the final result is GIVEN, so mark only the working that gets to it.")
SCIENCE = (" Science marking: units are required, numerical answers to 2 or 3 significant figures, command words matter (state = one fact; describe = what "
           "happens; explain = cause and effect with the science idea; calculate = formula, substitution, answer with unit). Chemical equations must balance "
           "with state symbols when asked.")
HUMANITIES = (" Humanities marking: structure each answer as point, evidence, explanation, link back to the question. In source-based questions use the "
              "source itself, its provenance (who, when, why), cross-reference with other sources, and a final judgement. In geography, place-specific case study "
              "facts earn marks; vague general statements do not. Never invent a source, a quotation or a case study.")
ENGLISH = " English marking: judge task fulfilment, organisation, language accuracy and style; give the level and one concrete next step. Never invent quotations."


def subject_rules(name: str) -> str:
    n = str(name or "").strip().lower().replace("-", "").replace(" ", "")
    if n in ("amath", "additionalmathematics", "addmaths", "amaths"):
        return MATH_COMMON + AMATH
    if "math" in n:
        return MATH_COMMON + EMATH
    if n in ("chemistry", "physics", "biology", "science", "chem", "phy", "bio"):
        return SCIENCE
    if n in ("ss", "socialstudies", "geog", "geography", "history", "hist"):
        return HUMANITIES
    if n.startswith("english") or n in ("eng", "el", "literature"):
        return ENGLISH
    return ""


def sysfor(name: str = "") -> str:
    """The system prompt for one subject: the general one plus that subject's marking conventions."""
    return SYSTEM + (f" Subject: {name}." if name else "") + subject_rules(name)


QUESTION_SHAPE = """{"ref": its number as printed ("Q4", "2(b)") or "", "text": the question, "marks": total marks, "topic": its syllabus topic,
   "answer": the final answer, "key": "printed" if the answer comes from an answer key or worked solution in the material, else "cyph",
   "scheme": [{"point": one thing that earns marks, "marks": 1, "type": "M" method, "A" accuracy or "B" independent (maths and sciences; else ""),
                "final": true only on the point that is the final answer}],
   "answers": {"kind": "number" (one value), "set" (several values, e.g. both roots), "interval" (an inequality), "expression" (algebra) or "text",
               "values": [every correct final value as a plain number: sqrt(12) is 3.4641, pi/6 is 0.5236; [] if it is not a number],
               "text": the final answer as written, like "x < -1 or x > 3" or "3x(x-2)", "sf": significant figures asked (3 if the question says nothing and
               the answer is not exact) or null, "dp": decimal places asked or null, "exact": true if an exact form is wanted},
   "show": true if it is a show that / prove / verify question,
   "numeric": the final answer as a plain number or null, "unit": its unit or "", "figure": true if it cannot be answered without a
   diagram, graph, map or picture, "page": the page it is on (1 for a photo),
   "quick": {"ask": the same question cut down so it can be answered by tapping, "options": 3 or 4 short options, "correct": index of the
   right option, "final_label": what the numeric answer is called ("Mass of hydrogen") or "", "explain": one sentence on why}}"""

CARD_RULES = ("Card wording: every keyword, scientific name, value and unit stays EXACTLY as the material words it "
              "(\"dynamic equilibrium\", \"aqueous sodium chloride\", \"concentration\"), never a looser or shorter word, and no qualifier "
              "is dropped (\"concentrated\", \"dilute\", \"excess\"). Write maths as LaTeX between $...$ and chemistry with \\ce{...}.")
PICTURE_KINDS = "diagram, apparatus, graph, structure, flow chart, map, photo, table or text"
PICTURE_RULE = ("A card's picture is a real visual: a diagram, apparatus, graph, structure, flow chart, map or photo, never a table and never "
                "words; what a table says goes in the card's own words, without a picture. Give each image its \"kind\": " + PICTURE_KINDS + ". "
                "A card's picture is shown with the question, so never ask for something that can simply be read off it: ask what it "
                "shows, why, or how to use it, or leave the picture out.")


def is_visual(spec: dict) -> bool:
    """False when the AI itself calls the picture a table or words: those are no use as a card's picture."""
    return not any(w in str(spec.get("kind") or "").lower() for w in ("table", "text"))


IMPORT_PROMPT = """Turn the attached study material into revision material. Reply with ONE JSON object:
{"title": short title, "kind": "notes", "worksheet" or "paper", "subject": the school subject it belongs to,
 "topic": the single syllabus topic it belongs to,
 "clean_notes": the content rewritten as clear, well organised notes in markdown (keep every fact, drop the clutter),
 "summary": five sentences at most,
 "key_terms": [{"term": ..., "definition": ...}],
 "study_guide": a short step by step plan to learn it,
 "cards": as many cards as the material needs (at most 40) [{"front": a question testing ONE fact or step, "back": the short answer, "image": optional {"page": 1-based page number, "kind": ..., "box": [ymin, xmin, ymax, xmax]} on 0..1000 scale ONLY if a diagram, chemical structure, or graph in the source is essential to the card}], facts from the material only, """ + CARD_RULES + " " + PICTURE_RULE + """
 "questions": every question PRINTED in the material (at most 20), copied word for word, never invented, each as
  """ + QUESTION_SHAPE + """}
If the material prints no questions, "questions" is []. Never make up a source, a quotation or a case study."""


class StudyService:
    def __init__(self, store: StudyStore, ai, planner=None, changed=None, background=True):
        self.store, self.ai, self.planner = store, ai, planner
        self.changed = changed or (lambda what: None)
        self.background = background
        from .session import Engine
        self.engine = Engine(self)                      # sessions, marking, strength: the one START button
        from .notes_check import NotesCheck
        self.checks = NotesCheck(self)                  # reads his handwritten pages against the topic's points
        from .flow_import import FlowImport
        self.flow = FlowImport(self)
        from .ink_card import InkCards
        self.inkcards = InkCards(self)
        from .tutor import Tutor
        self.tutors = Tutor(self)                       # his working checked line by line, then one next step
        from .backup import StudyBackup
        self.backup = StudyBackup(store)
        from .card_merge import CardMerger
        self.merger = CardMerger(self)                  # cards of the same fact merge into one, just after midnight
        from .stuck import StuckCards
        self.stuck = StuckCards(self)                   # cards that keep failing: explained, with a simpler one on offer
        from .chapter_notes import ChapterNotes
        self.chapters = ChapterNotes(self)              # Cyph's notes: one per chapter, from everything imported for it
        from .picture_cards import PictureCards
        self.pictures = PictureCards(self)              # a pass over every PDF, as pictures, for cards that need a diagram
        from .picture_fix import PictureFixer
        self.picture_check = PictureFixer(self)         # each picture cut again to just the drawing, answer words wiped; he approves each
        if background:
            self.backup.start()
            self.merger.start()
            self.pictures.start()                       # catch up: PDFs imported before this pass existed, or cut off by the limit
        self._active: set[str] = set()                  # sources being read right now: one read at a time per source
        self._pool = ThreadPoolExecutor(max_workers=2)  # at most two model reads at once, the rest wait

    # -- import
    def _his_choice(self, subject_ref, topic_id):
        """His subject (422 if unknown) and topic (422 unless it belongs to that subject)."""
        try:
            subj = self.store.subject(subject_ref)
        except StudyError:
            raise StudyError("no such subject")
        if not subj:
            raise StudyError("pick a subject first")
        if topic_id and not self.store.one("SELECT 1 FROM topics WHERE id=? AND subject_id=?", (topic_id, subj["id"])):
            raise StudyError("that topic is not in " + subj["name"])
        return subj

    def import_source(self, subject_ref, title, mime, data: bytes | None = None, text: str = "", topic_id: str | None = None):
        """Save an upload. With no subject it waits in the inbox for him to file it (nothing is read, nothing guessed);
        with a subject (the phone camera picks it first) it is read at once."""
        subj = self._his_choice(subject_ref, topic_id) if subject_ref else None
        if mime not in MIME_OK:
            raise StudyError("PDF, PowerPoint, picture (PNG/JPEG/WebP) or text only")
        if mime == "text/plain":
            data = (text or (data or b"").decode("utf-8", "replace")).encode()
        if not data:
            raise StudyError("that file is empty")
        fid = self.store.put_file(title or "upload", mime, data)
        kind = "pdf" if mime == "application/pdf" else "text" if mime == "text/plain" else "slides" if mime == PPTX else "photo"
        src = self.store.add_source(subj["id"] if subj else "", title or "Untitled source", kind, fid,
                                    "processing" if subj else "waiting", topic_id if subj else "")
        if subj:
            self._start(src["id"])
        else:
            self.changed("study")
        return self.store.source(src["id"])

    def file_source(self, sid: str, subject_ref: str, topic_id: str | None = None, flow: bool = False, mode: str | None = None) -> dict:
        """He files a waiting upload: subject (and maybe topic) set, then it is read. The second device to try gets 409."""
        src = self.store.source(sid)
        subj = self._his_choice(subject_ref, topic_id)
        chosen = mode or ("flow" if flow else "notes")
        if chosen not in ("notes", "flow", "exam", "board"):
            raise StudyError("bad import mode")
        meta = self.store.one("SELECT mime FROM files WHERE id=?", (src["file_id"],))
        mime = meta["mime"] if meta else ""
        if chosen in ("flow", "board") and mime != "application/pdf":
            raise StudyError("Only a PDF can go in as notebook pages." if chosen == "flow" else "Only a PDF can go in as a Freeform board.")
        if chosen == "exam" and not (mime == "application/pdf" or mime.startswith("image/")):
            raise StudyError("Only a PDF or photo can be imported as a graded exam paper.")
        with self.store.lock:
            cur = self.store.db.execute(
                "UPDATE sources SET subject_id=?, topic_id=?, status='processing', error=''"
                + (f", kind='{chosen}'" if chosen in ("flow", "exam", "board") else "")
                + " WHERE id=? AND status='waiting'",
                (subj["id"], topic_id or "", sid))
            self.store.db.commit()
            if cur.rowcount != 1:
                raise StudyError("already filed", 409)
        self.changed("study")
        self._start(sid)
        return self.store.source(sid)

    def file_waiting(self, subject_ref: str, topic_id: str | None = None) -> dict:
        """One pick for every upload still waiting: each gets this subject (and topic) and is read, two at a time in the
        background. Files already filed, reading, read or failed keep what they have."""
        subj = self._his_choice(subject_ref, topic_id)
        with self.store.lock:
            ids = [r[0] for r in self.store.db.execute("SELECT id FROM sources WHERE status='waiting' AND reviewed=0 ORDER BY created, rowid")]
            for sid in ids:
                self.store.db.execute("UPDATE sources SET subject_id=?, topic_id=?, status='processing', error='' WHERE id=? AND status='waiting'",
                                      (subj["id"], topic_id or "", sid))
            self.store.db.commit()
        self.changed("study")
        for sid in ids:
            self._start(sid)
        return {**self.inbox_view(), "filed": len(ids)}

    def finish_read(self) -> dict:
        """He is done with every file Cyph has read. Their drafts stay in Drafts; failed and unread files stay in the inbox."""
        self.store.run("UPDATE sources SET reviewed=1 WHERE status='ready' AND reviewed=0")
        self.changed("study")
        return self.inbox_view()

    def _receipt(self, s: dict) -> dict:
        st = self.store
        out = st.outputs(s["id"])
        note = st.one("SELECT t.name FROM notes n LEFT JOIN topics t ON t.id=n.topic_id WHERE n.source_id=? ORDER BY n.created LIMIT 1", (s["id"],))
        try:
            missing = json.loads(out.get("missing") or "[]")
        except ValueError:
            missing = []
        nb_info = None
        if s.get("kind") == "flow" and out.get("flow"):
            try:
                fl = json.loads(out["flow"])
                nb_info = {"id": fl["notebook_id"], "title": s["title"], "pages": len(fl["images"]),
                           "skipped": max(0, int(fl.get("total", 0)) - len(fl["images"]))}
            except (ValueError, TypeError, KeyError):
                nb_info = None
        exam_info = None
        if s.get("kind") == "exam" and out.get("exam"):
            try:
                exam_info = json.loads(out["exam"])
            except (ValueError, TypeError):
                exam_info = None
        board_info = None
        if s.get("kind") == "board" and out.get("board"):
            try:
                bd = json.loads(out["board"])
                board_info = {"id": bd["board_id"], "title": bd.get("title") or s["title"], "pages": bd["pages"],
                              "skipped": int(bd.get("skipped") or 0)}
            except (ValueError, TypeError, KeyError):
                board_info = None
        return {"summary": out.get("summary", ""), "drafts": st.one("SELECT COUNT(*) n FROM cards WHERE source_id=? AND state='draft'", (s["id"],))["n"],
                "questions": st.one("SELECT COUNT(*) n FROM questions WHERE source_id=? AND state='active'", (s["id"],))["n"],
                "topic": (note or {}).get("name") or "", "missing": missing if isinstance(missing, list) else [],
                "notebook": nb_info, "exam": exam_info, "board": board_info}

    def inbox_view(self) -> dict:
        """The one file he is looking at, the same on every device: the oldest one being read or read (not yet finished),
        else the oldest waiting one. queued counts the rest still to do."""
        st = self.store
        todo = st.q("SELECT * FROM sources WHERE reviewed=0 ORDER BY (status='waiting'), created, rowid")
        day = today().isoformat()
        done = st.one("SELECT COUNT(*) n FROM sources WHERE reviewed=1 AND substr(created,1,10)=?", (day,))["n"]
        if not todo:
            return {"current": None, "queued": 0, "done_today": done}
        s = todo[0]
        subj = st.one("SELECT name FROM subjects WHERE id=?", (s["subject_id"],)) if s["subject_id"] else None
        cur = {k: s[k] for k in ("id", "title", "kind", "status", "error", "subject_id", "topic_id")}
        cur["subject"] = subj["name"] if subj else ""
        if s["status"] == "ready":
            cur["receipt"] = self._receipt(s)
        return {"current": cur, "queued": len(todo) - 1, "done_today": done}

    def finish_source(self, sid: str) -> dict:
        """He is done with this file. Drafts he did not swipe stay in Drafts: nothing is approved for him."""
        s = self.store.source(sid)
        if s["status"] in ("waiting", "processing"):
            raise StudyError("file it and let it finish reading first", 409)
        self.store.run("UPDATE sources SET reviewed=1 WHERE id=?", (sid,))
        self.changed("study")
        return self.inbox_view()

    def _start(self, sid: str):
        if self.background:
            self._pool.submit(self.process, sid)
        else:
            self.process(sid)

    def retry(self, sid: str):
        """Read a failed (or finished) source again. A source already being read is left alone."""
        if self.store.source(sid)["status"] == "waiting":
            raise StudyError("file it first: pick its subject", 409)
        with self.store.lock:
            if sid in self._active:
                raise StudyError("that one is still being read", 409)
            self.store.run("UPDATE sources SET status='processing', error='' WHERE id=?", (sid,))
        self.changed("study")
        self._start(sid)
        return self.store.source(sid)

    def process(self, sid: str):
        with self.store.lock:
            if sid in self._active:
                return None
            self._active.add(sid)
        try:
            got = self._process(sid)
        finally:
            self._active.discard(sid)
        src = self.store.source(sid)
        f = self.store.one("SELECT mime FROM files WHERE id=?", (src["file_id"],)) if src and src.get("file_id") else None
        if src and src["status"] == "ready" and f and f["mime"] == "application/pdf":
            try:
                self.pictures.start()                    # its pictures become cards too (drafts)
            except Exception:
                log.warning("picture pass did not start")
        return got

    def _process(self, sid: str):
        st = self.store
        src = st.source(sid)
        try:
            if not src["subject_id"]:                   # file_source makes this unreachable; never guess one
                raise StudyError("pick a subject first")
            meta, data = st.get_file(src["file_id"])
            if src.get("kind") == "exam":
                from .exam_import import ExamImport
                return ExamImport(self).process(src, meta, data)
            if src.get("kind") == "board":
                from .flow_import import import_freeform_board
                return import_freeform_board(self, src, data)
            if src.get("kind") == "flow":
                from .flow_import import MAX_READ_PAGES, for_model
                fl = self.flow.pages_for(sid)
                miss = []
                n_img = len(fl["images"])
                if n_img > MAX_READ_PAGES:
                    miss.append(f"Pages {MAX_READ_PAGES + 1}-{n_img} are in your notebook but I didn't read them.")
                if fl["total"] > len(fl["images"]) + len(fl["failed"]):
                    miss.append(f"{fl['total'] - len(fl['images']) - len(fl['failed'])} pages after page 60 were left out.")
                for fp in fl["failed"]:
                    miss.append(f"Page {fp} couldn't be drawn.")
                st.set_output(sid, "missing", json.dumps(miss))
                parts = [{"mime": "image/jpeg", "data": for_model(st.get_file(fid)[1])} for fid in fl["images"][:MAX_READ_PAGES]]
                text = ""
                pg_list = ", ".join(str(p) for p in fl["pdf_pages"])
                prompt = IMPORT_PROMPT + f"\n\nThese are pictures of his handwritten notebook pages (a Flow export), in order, PDF pages {pg_list}."
            elif meta["mime"] == PPTX:                     # slides: the text in the prompt, the pictures as image parts
                from .pptx_read import read_pptx
                deck = read_pptx(data)
                parts, text = deck["images"], deck["text"]
                st.set_output(sid, "missing", json.dumps(deck["missing"]))
                prompt = IMPORT_PROMPT + ("\n\nThe attached pictures are the deck's pictures in order, each marked [Picture N] on its slide "
                                          'below. For a card image, "page" is the picture number N and "box" is within that picture.'
                                          + ("\n\nMaterial:\n" + text[:30000] if text else ""))
            elif meta["mime"] == "text/plain":
                parts, text = [], data.decode("utf-8", "replace")
                prompt = IMPORT_PROMPT + ("\n\nMaterial:\n" + text[:30000] if text else "")
            else:
                parts, text = [{"mime": meta["mime"], "data": data}], ""
                prompt = IMPORT_PROMPT
            names = [x["name"] for x in st.subjects()]
            known = st.one("SELECT name FROM subjects WHERE id=?", (src["subject_id"],))
            system = sysfor(known["name"]) if known else SYSTEM + " His subjects: " + ", ".join(names) + "."
            for _ in range(2):                          # the free model sometimes sends an unusable reply: one retry, never more
                got = parse_json(self.ai.generate(system, prompt, parts))
                if isinstance(got, dict) and str(got.get("clean_notes") or "").strip():
                    break
                log.info("import reply unusable, %s", "retrying" if _ == 0 else "giving up")
            else:
                raise StudyError("I could not read that material")
            for k in ("summary", "study_guide"):
                st.set_output(sid, k, str(got.get(k) or ""))
            st.set_output(sid, "key_terms", json.dumps(got.get("key_terms") or []))
            st.set_output(sid, "likely_questions", json.dumps(got.get("likely_questions") or []))
            st.set_output(sid, "clean_notes", str(got["clean_notes"]))
            title = str(got.get("title") or src["title"])
            pieces = chunk_text(str(got["clean_notes"]))
            try:
                embs = self.ai.embed(pieces)
            except StudyError:
                embs = None                             # notes are still saved; search falls back to words
            for old in st.q("SELECT id FROM notes WHERE source_id=?", (sid,)):      # a retry replaces, never duplicates
                st.remove_note(old["id"])
            st.drop_made(sid)
            note = st.add_note(src["subject_id"], title, str(got["clean_notes"]), "import", sid, got.get("topic"), embs)
            made = 0
            page_cache: dict[int, bytes] = {}
            figs = None
            for c in (got.get("cards") or [])[:AI_CARD_CEILING]:      # drafts: each one waits for his swipe (keep, edit or bin)
                if isinstance(c, dict) and str(c.get("front") or "").strip() and str(c.get("back") or "").strip():
                    card_img_id: str | None = None
                    img_spec = c.get("image")
                    if isinstance(img_spec, dict) and img_spec.get("box") and is_visual(img_spec):
                        try:
                            from .flow_import import crop_whole, source_figures, source_page_image
                            pg_num = max(1, int(img_spec.get("page") or 1))
                            if pg_num not in page_cache:
                                page_cache[pg_num] = source_page_image(st, sid, pg_num)
                            figs = source_figures(st, sid) if figs is None else figs
                            cropped = crop_whole(page_cache[pg_num], img_spec["box"], figs.get(pg_num, ()))
                            card_img_id = st.put_file(f"card-p{pg_num}.png", "image/png", cropped)
                        except Exception:
                            card_img_id = None
                    st.add_card(src["subject_id"], c["front"], c["back"], "draft", got.get("topic"), note["id"], image_id=card_img_id, source_id=sid)
                    made += 1
            if not made:                                 # notes but no cards (a long deck): ask once more, from the notes
                try:
                    self.draft_cards(note_id=note["id"], source_id=sid)
                except StudyError:
                    log.info("import drafted no cards")
            from .session import save_questions
            save_questions(st, src, got.get("questions") or [], got.get("topic"), meta, data)
            if src.get("topic_id"):                      # his topic wins over whatever the model said
                with st.lock:
                    for tbl in ("notes", "cards", "questions"):
                        st.db.execute(f"DELETE FROM topic_hints WHERE tbl=? AND ref IN (SELECT id FROM {tbl} WHERE source_id=?)", (tbl, sid))
                        st.db.execute(f"UPDATE {tbl} SET topic_id=? WHERE source_id=?", (src["topic_id"], sid))
                    st.db.commit()
            st.run("UPDATE sources SET status='ready', error='', title=? WHERE id=?", (title, sid))
            self.changed("study")
            tid = (st.one("SELECT topic_id FROM notes WHERE id=?", (note["id"],)) or {"topic_id": None})["topic_id"]
            if tid:                                      # Cyph's note for the chapter starts now, not when he opens it
                try:
                    self.chapters.queue(tid)               # waits its turn; the chapter shows "Queued" till then
                except Exception as e:
                    log.info("chapter note not queued: %s", type(e).__name__)
            return note
        except Exception as e:                           # a failed import is shown on the source, not raised
            msg = str(e) if isinstance(e, StudyError) else f"import failed ({type(e).__name__})"
            st.run("UPDATE sources SET status='failed', error=? WHERE id=?", (msg[:300], sid))
            self.changed("study")
            return None

    # -- notes
    def save_note(self, subject_ref, title, body, kind="typed", topic=None):
        subj = self.store.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject first")
        pieces = chunk_text(body)
        embs = self._embed_quiet(pieces)
        note = self.store.add_note(subj["id"], title, body, kind, None, topic, embs)
        self.changed("study")
        return note

    def update_note(self, nid, patch):
        body = patch.get("body")
        embs = self._embed_quiet(chunk_text(body)) if body else None
        out = self.store.edit_note(nid, patch, embs)
        self.changed("study")
        return out

    def _embed_quiet(self, pieces):
        try:
            return self.ai.embed(pieces) if pieces else None
        except StudyError:
            return None

    # -- search
    def search(self, query, subject_ref=None, k=5):
        query = str(query or "").strip()
        if not query:
            raise StudyError("ask for something")
        subj = self.store.subject(subject_ref)
        vec = None
        try:
            vec = self.ai.embed([query])[0]
        except StudyError:
            pass
        return self.store.search(vec, query, subj["id"] if subj else None, max(1, min(int(k), 20)))

    def reindex(self):
        """Embed every chunk that has no vector (after an outage or a model change). Returns how many were done."""
        rows = self.store.q("SELECT id, text FROM chunks WHERE embedding IS NULL")
        done = 0
        for i in range(0, len(rows), 64):
            batch = rows[i:i + 64]
            vecs = self.ai.embed([r["text"] for r in batch])
            for r, v in zip(batch, vecs):
                self.store.run("UPDATE chunks SET embedding=? WHERE id=?", (_vec(v), r["id"]))
                done += 1
        return done

    # -- cards
    def draft_cards(self, subject_ref=None, note_id=None, text="", n: int | None = None, topic=None, source_id=None):
        n = AI_CARD_CEILING if n is None else max(1, min(int(n), AI_CARD_CEILING))
        if note_id:
            note = self.store.note(note_id)
            text, subject_id, topic = note["body"], note["subject_id"], topic or note["topic"]
        else:
            subj = self.store.subject(subject_ref)
            if not subj or not str(text).strip():
                raise StudyError("give a note or some text")
            subject_id = subj["id"]
        prompt = (f"Write flashcards from this material: as many cards as the material needs, at most {n}. Each tests ONE fact or step, front is a question, back is "
                  'the short answer. ' + CARD_RULES + ' Reply with a JSON array of {"front": ..., "back": ...}.\n\nMaterial:\n' + str(text)[:12000])
        got = parse_json(self.ai.generate(SYSTEM, prompt))
        if not isinstance(got, list):
            raise StudyError("I could not make cards from that")
        out = []
        for c in got[:n]:
            if isinstance(c, dict) and str(c.get("front", "")).strip() and str(c.get("back", "")).strip():
                out.append(self.store.add_card(subject_id, c["front"], c["back"], "draft", topic, note_id,
                                               **({"source_id": source_id} if source_id else {})))
        if not out:
            raise StudyError("I could not make cards from that")
        self.changed("study")
        return out

    # -- tutoring: the hint ladder
    def tutor(self, question, subject_ref=None, step=0, history="", images=(), key=""):
        step = max(0, min(int(step), len(HINT_STEPS) - 1))
        question = str(question or "").strip()
        if not question and not images:
            raise StudyError("ask a question")
        if not question:
            question = "(the question is in the attached photo: read it first)"
        subj = self.store.subject(subject_ref)
        cites = self.search(question, subject_ref, 3) if self.store.q("SELECT 1 FROM chunks LIMIT 1") else []
        ctx = "\n\n".join(f"[{i + 1}] {c['title']}: {c['text']}" for i, c in enumerate(cites))
        stage = {"restate": "Restate what the question is really asking in one or two sentences and say what topic it tests. Do NOT hint at the method.",
                 "nudge": "Give ONE nudge: the idea or formula to think about. Do not do any working.",
                 "first_step": "Show only the first step of the working and then stop, asking him to do the next one.",
                 "solution": "Give the full worked solution, step by step, and name the topic."}[HINT_STEPS[step]]
        prompt = (f"Question from the student: {question}\n" + (f"Earlier hints:\n{history}\n" if history else "") +
                  (f"His own notes (cite as [n] when used):\n{ctx}\n" if ctx else "") + (f"\nThe verified answer is: {key}. Use it to stay correct, and NEVER state it before the solution stage.\n" if key else "") +
                  f"\nStage: {stage}\nKeep it under 120 words unless it is the solution.")
        reply = self.ai.generate(sysfor(subj["name"] if subj else ""), prompt, list(images))
        return {"step": step, "stage": HINT_STEPS[step], "text": reply, "last": step == len(HINT_STEPS) - 1,
                "cites": [{"n": i + 1, "note_id": c["note_id"], "title": c["title"]} for i, c in enumerate(cites)]}

    # -- Cyph beside the work: chat that can answer with a visual lesson
    def cyph(self, message, subject_ref=None, question="", topic="", history=None, want="auto"):
        """He answers what he is asked. When showing beats telling he returns a lesson (typed scenes the app plays as an
        animation). A question that is on the screen is never solved for him: he teaches with a different example."""
        from . import lessons
        message = str(message or "").strip()[:1200]
        if not message:
            raise StudyError("say something")
        question, topic = str(question or "").strip()[:1500], str(topic or "").strip()[:80]
        subj = self.store.subject(subject_ref)
        sid = subj["id"] if subj else None
        visual = want == "visual" or (want == "auto" and bool(lessons.WANTS_VISUAL.search(message)))
        # Cyph writes every lesson himself, for this question. Code only supplies numbers it has computed (facts he may rely on)
        # and is the safety net when the model fails.
        facts = lessons.facts_for(f"{message} {topic} {question}") if visual else ""
        hist = "\n".join(f"{'Student' if h.get('role') == 'user' else 'Cyph'}: {str(h.get('text', ''))[:600]}"
                         for h in (history or [])[-8:] if isinstance(h, dict))
        rules = ("You are Cyph, a warm, playful furry co-engineer helping a Singapore Sec 3 student beside his work. "
                 "Answer what he asked in at most 4 short sentences, plain words, maths as $LaTeX$. "
                 + ("The question on his screen is: " + question + "\nNEVER solve it or give its final answer; teach the idea with a different example, and say what to try next. " if question else "")
                 + "If a picture, animation or step-by-step build would teach this better than words, ALSO include a lesson. "
                 'Reply with JSON only: {"say": ..., "lesson": null or {"title": ..., "hook": one line, "scenes": [...], '
                 '"memory": {"mnemonic": a short hook, "tips": [...]}, "cards": [{"front": ..., "back": ...}], '
                 '"check": {"ask": ..., "options": [2-4 strings], "answer": index, "why": ...}}, "chips": [up to 3 short follow-ups he might tap]}. '
                 'Each scene has "type" and "say" (one line of narration) plus: ' + LESSON_SCENES)
        prompt = (f"Subject: {subj['name'] if subj else 'general'}" + (f", topic: {topic}" if topic else "") + "\n"
                  + (f"Conversation so far:\n{hist}\n" if hist else "") + f"Student: {message}\n"
                  + ("He wants it SHOWN. Write a lesson made for exactly what he asked (his words, his topic, his level), 5 to 8 scenes: "
                     "start from the idea, build a worked example step by step with numbers you have checked, point at the usual slip, end with a hook to remember it. "
                     "Use a different scene type for most scenes, never several callouts in a row. Give a real memory hook and a check question with one right option.\n" if visual else "")
                  + (f"Facts computed by code that you can rely on:\n{facts}\n" if facts else ""))
        try:
            got = parse_json(self.ai.generate(rules + " " + sysfor(subj["name"] if subj else ""), prompt))
        except Exception:
            got = None
        if not isinstance(got, dict) or (visual and not lessons.clean_lesson(got.get("lesson"))):
            lib = lessons.library_lesson(f"{message} {topic}") if visual else None      # the net: a checked lesson built by code
            if lib:
                return {"say": "My own lesson did not come together, so here is one I can vouch for.", "lesson": lib,
                        "chips": ["Test me on it", "Why does it work?", "Save it as cards"], "subject": sid}
            return {"say": "My brain tripped on that one. Ask me again?", "lesson": None, "chips": [], "subject": sid}
        les = lessons.clean_lesson(got.get("lesson")) if got.get("lesson") else None
        chips = [str(c).strip()[:40] for c in got["chips"][:3] if str(c).strip()] if isinstance(got.get("chips"), list) else []
        return {"say": str(got.get("say") or "").strip()[:900] or "Here you go.", "lesson": les, "chips": chips, "subject": sid}

    def method(self, question_id=None, question="", subject_ref=None, topic="", attempt="", card_id=None):
        """Show me the method: a pen lesson for his own question, or a flashcard (front = the question, back = the answer)."""
        from .method_teach import teach
        return teach(self, question_id, question, subject_ref, topic, attempt, card_id=card_id)

    def method_flag(self, question_id=None, question="", recipe="", lesson=None, reason=""):
        """"This didn't help": the question, the lesson he saw and why, kept for the test bank (tools/method_bank.py)."""
        st = self.store
        q = st.one("SELECT * FROM questions WHERE id=?", (question_id,)) if question_id else None
        text = str(q["text"] if q else question or "").strip()[:4000]
        if not text:
            raise StudyError("which question?")
        subj = st.one("SELECT name FROM subjects WHERE id=?", (q["subject_id"],)) if q else None
        top = st.one("SELECT name FROM topics WHERE id=?", (q["topic_id"],)) if q and q["topic_id"] else None
        st.run("INSERT INTO method_flags(id,question_id,question,subject,topic,answer,scheme,recipe,lesson,reason,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
               (new_id("mf"), question_id if q else None, text, subj["name"] if subj else "", top["name"] if top else "", str(q["answer"] or "") if q else "",
                str(q["scheme"] or "[]") if q else "[]", str(recipe or "")[:40], json.dumps(lesson, ensure_ascii=False)[:40000],
                str(reason or "").strip()[:500], now_iso()))
        return {"saved": True, "count": st.one("SELECT count(*) n FROM method_flags")["n"]}

    def save_lesson(self, subject_ref, topic, cards):
        """The cards of a lesson, saved as drafts: like every AI-made card they wait for his swipe."""
        subj = self.store.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject first")
        saved = []
        for c in list(cards or [])[:5]:
            if isinstance(c, dict) and str(c.get("front", "")).strip() and str(c.get("back", "")).strip():
                saved.append(self.store.add_card(subj["id"], c["front"], c["back"], state="draft", topic=topic or None))
        return {"saved": len(saved), "cards": saved}

    # -- practice and marking
    KIND_HELP = {"worked": "a worked-solution style question with a clear final answer",
                 "structured": "a structured question with parts (a), (b), (c) and mark allocations",
                 "sbq": "a source-based question: include a short source (quoted text) and 2-3 questions on it",
                 "essay": "an essay question of the kind set at O-Level",
                 "paper": "one question in the style of a past O-Level paper"}

    def practice(self, subject_ref, topic=None, kind="structured"):
        if kind not in PRACTICE_KINDS:
            raise StudyError("kind: " + ", ".join(PRACTICE_KINDS))
        subj = self.store.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject")
        if not topic:                                   # Cyph decides: the weakest topic, else any
            weak = self.store.weak_topics(subj["id"], 1)
            topic = weak[0]["name"] if weak else None
        notes = [n["body"][:1500] for n in self.store.q("SELECT body FROM notes WHERE subject_id=? ORDER BY updated DESC LIMIT 2", (subj["id"],))] if topic else []
        prompt = (f"Write {self.KIND_HELP[kind]} for {subj['name']}" + (f", topic: {topic}" if topic else "") +
                  ". Reply with JSON: {\"question\": ..., \"marks\": total marks, \"scheme\": the marking scheme (points that earn marks), \"topic\": topic name}."
                  + ("\nHis notes, for the level of detail:\n" + "\n---\n".join(notes) if notes else ""))
        got = parse_json(self.ai.generate(SYSTEM, prompt))
        if not isinstance(got, dict) or not str(got.get("question", "")).strip():
            raise StudyError("I could not set a question")
        pid = new_id("q")
        item = {"id": pid, "subject_id": subj["id"], "kind": kind, "question": str(got["question"]),
                "marks": max(1, min(100, _int(got.get("marks"), 4))), "scheme": str(got.get("scheme") or ""),
                "topic": str(got.get("topic") or topic or "General")}
        self.store.put_practice(item)
        return {k: v for k, v in item.items() if k != "scheme"}

    def mark(self, pid, answer, images=(), scheme_override=""):
        item = self.store.get_practice(pid)
        if not item:
            raise StudyError("that question has expired; ask for a new one", 404)
        answer = str(answer or "").strip()
        if not answer and not images:
            raise StudyError("write an answer first")
        scheme = scheme_override or item["scheme"]
        prompt = (f"Question ({item['marks']} marks): {item['question']}\nMarking scheme: {scheme}\nStudent answer: {answer or '(see the picture)'}\n"
                  'Mark it like an O-Level examiner. Reply JSON: {"score": marks awarded (number), "feedback": what earned and lost marks, in at most 80 words, "next": one thing to do next}.')
        got = parse_json(generate_fast(self.ai, "", SYSTEM, prompt, list(images)))
        if not isinstance(got, dict) or not isinstance(got.get("score"), (int, float)):
            raise StudyError("I could not mark that, try again")
        score = max(0.0, min(float(got["score"]), float(item["marks"])))
        att = self.store.add_attempt(item["subject_id"], item["topic"], item["kind"], item["question"], answer,
                                     score, item["marks"], str(got.get("feedback") or ""), scheme)
        self.store.drop_practice(pid)
        self.changed("study")
        return {"attempt": att, "score": score, "marks": item["marks"], "feedback": att["feedback"], "next": str(got.get("next") or "")}

    def mark_paper(self, subject_ref, question, answer, scheme, marks=4, topic=None, images=()):
        """Past paper question typed or photographed by him, marked against the scheme he uploaded (if any)."""
        subj = self.store.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject")
        pid = new_id("q")
        self.store.put_practice({"id": pid, "subject_id": subj["id"], "kind": "paper", "question": str(question)[:4000],
                                    "marks": max(1, int(marks)), "scheme": str(scheme or "Use the usual O-Level scheme for this question."),
                                    "topic": topic or "General"})
        return self.mark(pid, answer, images)

    # -- tests and revision blocks
    def plan_test(self, subject_ref, title, day, topics=(), blocks=(7, 3, 1), time="16:00", minutes=45):
        subj = self.store.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject")
        if self.planner is None:
            raise StudyError("the planner is not available", 503)
        try:
            when = date.fromisoformat(day)
        except ValueError:
            raise StudyError("dates look like 2026-11-20")
        topics = [t for t in (topics or []) if str(t).strip()] or [w["name"] for w in self.store.weak_topics(subj["id"], 3)]
        ev = self.planner.create({"title": f"{subj['name']} test: {title}", "date": day, "kind": "test", "project": "Study",
                                  "notes": ", ".join(topics)[:400]}, today())["event"]
        test = self.store.add_test(subj["id"], title, day, list(topics), ev["id"])
        made = []
        for b in blocks:
            d = when - timedelta(days=int(b))
            if d < today():
                continue
            focus = topics[len(made) % len(topics)] if topics else "everything"
            res = self.planner.create({"title": f"Revise {subj['name']}: {focus}", "date": d.isoformat(), "time": time,
                                       "duration_min": minutes, "kind": "block", "project": "Study"}, today())
            made.append({"id": res["event"]["id"], "date": d.isoformat(), "conflicts": res["conflicts"]})
        self.store.set_test_blocks(test["id"], made)
        self.changed("study")
        self.changed("plan")
        return {"test": self.store.test(test["id"]), "blocks": made}

    def remove_test(self, tid):
        t = self.store.test(tid)
        if self.planner is not None and t.get("plan_event_id"):
            self.planner.remove([t["plan_event_id"], *[b["id"] for b in t.get("blocks", [])]])
        self.store.remove_test(tid)
        self.changed("study")
        self.changed("plan")

    # -- the front page of Study
    def today(self):
        out = []
        for s in self.store.subjects():
            st = self.store.stats(s["id"])
            out.append({**s, "due": st["due"], "drafts": st["drafts"], "approved": st["approved"]})
        up = [t for t in self.store.tests() if t["date"] >= today().isoformat()]
        # one streak everywhere: the mission's (goal met or a session finished), not a count of card-review days
        stats = {**self.store.stats(), "streak": self.engine.streak()["days"]}
        return {"subjects": out, "stats": stats, "weak": self.store.weak_topics(None, 5), "tests": up[:5]}

    # -- notebook export
    def notebook_pdf(self, nid) -> bytes:
        nb = self.store.notebook(nid)
        imgs = [render_page(pg, self.store.page_image(pg)) for pg in (self.store.page(p["id"]) for p in nb["pages"])]
        buf = io.BytesIO()
        imgs[0].save(buf, "PDF", save_all=True, append_images=imgs[1:], resolution=100)
        return buf.getvalue()
