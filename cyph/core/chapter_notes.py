"""Cyph's notes: one note per chapter (topic), written by the model from everything he imported for that chapter.
It is rewritten when he imports more, until he edits it; from then on his text is never touched and each new import
is added at the end as a marked section, which he can keep, edit or delete."""
from __future__ import annotations

import json
import logging
import re
import threading

from .study import CARD_RULES, StudyError, generate_note, now_iso, sysfor

log = logging.getLogger(__name__)

MAX_MATERIAL = 100000
PROMPT = ("Write ONE revision note for the chapter \"{topic}\" from all of the imported material below (lectures, "
          "worksheets, slides). Merge what repeats, keep every fact, definition, example and diagram description, invent "
          "nothing, and order it the way the chapter is taught, with markdown headings. " + CARD_RULES +
          " Reply with the markdown note only.\n\n")


def _first_lines(body: str, n: int = 160) -> str:
    """The note's first sentences as plain text, for its card: no headings, maths or markdown signs."""
    text = " ".join(ln for ln in body.splitlines() if not ln.lstrip().startswith(("#", "|", "---")))
    text = re.sub(r"\$\$.*?(\$\$|$)|\$[^$]*(\$|$)", "…", text)
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"(^|\s)(?:[-+>]|\d+\.)\s+", r"\1", re.sub(r"[*`#\[\]]", "", text))
    text = " ".join(text.split())
    return text if len(text) <= n else text[:n].rsplit(" ", 1)[0] + "…"


class ChapterNotes:
    def __init__(self, svc):
        self.svc, self.st = svc, svc.store
        self.st.run("CREATE TABLE IF NOT EXISTS chapter_notes(topic_id TEXT PRIMARY KEY, subject_id TEXT, body TEXT, "
                    "edited INTEGER DEFAULT 0, sources TEXT DEFAULT '[]', updated TEXT)")
        self._busy: set[str] = set()
        self._failed: dict[str, str] = {}      # chapters whose last write failed: not retried until he asks
        self._queue: list[str] = []            # chapters waiting their turn, oldest first (his ask, 18 Dec 2026)
        self._again: set[str] = set()          # chapters given a new import while being written: written again after
        self._working = False
        self._lock = threading.Lock()

    def _imports(self, tid: str) -> list[dict]:
        """His imports for the chapter, one per file (a retried import makes a new note for the same file)."""
        out, seen = [], set()
        for r in self.st.q("SELECT id, source_id, title, body, subject_id FROM notes WHERE topic_id=? AND kind='import' "
                           "AND source_id<>'' ORDER BY created", (tid,)):
            if r["source_id"] not in seen:
                seen.add(r["source_id"])
                out.append(dict(r))
        return out

    def list(self, subject_id: str | None = None) -> list[dict]:
        rows = self.st.q("SELECT t.id topic_id, t.name topic, s.id subject_id, s.name subject, s.color, COUNT(n.id) sources, "
                         "c.edited, c.updated, substr(c.body,1,1500) body FROM topics t JOIN subjects s ON s.id=t.subject_id "
                         "JOIN notes n ON n.topic_id=t.id AND n.kind='import' AND n.source_id<>'' "
                         "LEFT JOIN chapter_notes c ON c.topic_id=t.id "
                         "WHERE COALESCE(t.code,'')<>'unfiled' "            # Unfiled is not a chapter
                         + ("AND t.subject_id=? " if subject_id else "") + "GROUP BY t.id ORDER BY s.name, t.name",
                         (subject_id,) if subject_id else ())
        out = []
        for r in rows:
            d = dict(r)
            first = _first_lines(d.pop("body") or "")
            out.append({**d, "edited": bool(r["edited"]), "ready": r["updated"] is not None, "first": first,
                        "state": self._state(d["topic_id"], r["updated"] is not None)})
        return out

    def _state(self, tid: str, written: bool) -> str:
        if tid in self._busy:
            return "writing"
        if tid in self._queue:
            return "queued"
        return "ready" if written else ("failed" if tid in self._failed else "waiting")

    def queue(self, tid: str) -> None:
        """A new import for this chapter: its note joins the queue, one written at a time. A failed one is tried again."""
        with self._lock:
            self._failed.pop(tid, None)
            if tid in self._busy:
                self._again.add(tid)
                return
            if tid not in self._queue:
                self._queue.append(tid)
            if self._working:
                return
            self._working = True
        if self.svc.background:
            threading.Thread(target=self._drain, daemon=True, name="chapter-notes").start()
        else:
            self._drain()

    def _drain(self):
        while True:
            with self._lock:
                if not self._queue:
                    self._working = False
                    return
                tid = self._queue.pop(0)
                self._busy.add(tid)
            self.svc.changed("study")                   # "Queued" turns to "Writing…" on his list
            try:
                self._settle(tid)
            except Exception:
                pass                                    # recorded in _failed; shown as "failed"
            finally:
                with self._lock:
                    self._busy.discard(tid)
                    if tid in self._again:
                        self._again.discard(tid)
                        self._queue.append(tid)

    def _settle(self, tid: str) -> None:
        """Bring one chapter's note up to date: his edited text gets the new imports at the end; otherwise Cyph writes it."""
        topic = self.st.one("SELECT id, name, subject_id, code FROM topics WHERE id=?", (tid,))
        if not topic or (topic["code"] or "") == "unfiled":
            return
        imports = self._imports(tid)
        if not imports:
            return
        with self._lock:
            row = self.st.one("SELECT * FROM chapter_notes WHERE topic_id=?", (tid,))
            have = json.loads(row["sources"]) if row else []
            new = [n for n in imports if n["source_id"] not in have]
            if row and row["edited"]:
                if new:
                    body = row["body"] + "".join(f"\n\n## New from {n['title']}\n\n{n['body']}" for n in new)
                    self._save(tid, topic["subject_id"], body, True, have + [n["source_id"] for n in new])
                    self.svc.changed("study")
                return
        if row and not new:
            return
        self._write(tid, topic["name"], imports)

    def get(self, tid: str, retry: bool = False) -> dict:
        topic = self.st.one("SELECT id, name, subject_id, code FROM topics WHERE id=?", (tid,))
        if not topic or (topic["code"] or "") == "unfiled":
            raise StudyError("no such chapter", 404)
        imports = self._imports(tid)
        with self._lock:                                # two devices opening it at once append once
            row = self.st.one("SELECT * FROM chapter_notes WHERE topic_id=?", (tid,))
            have = json.loads(row["sources"]) if row else []
            new = [n for n in imports if n["source_id"] not in have]
            if row and row["edited"] and new:           # his text stays; the new imports go at the end
                body = row["body"] + "".join(f"\n\n## New from {n['title']}\n\n{n['body']}" for n in new)
                self._save(tid, topic["subject_id"], body, True, have + [n["source_id"] for n in new])
                new = []
        failed = self._failed.get(tid)
        if imports and (not row or new) and (retry or not failed) and tid not in self._busy and tid not in self._queue:
            self.queue(tid)
        row = self.st.one("SELECT * FROM chapter_notes WHERE topic_id=?", (tid,))
        if tid in self._busy:
            state = "writing"
        elif tid in self._queue:
            state = "queued"
        elif tid in self._failed and not row:
            state = "failed"
        elif not imports and not row:
            state = "empty"
        else:
            state = "ready" if row else "writing"
        return {"topic_id": tid, "topic": topic["name"], "state": state, "error": self._failed.get(tid, ""),
                "body": row["body"] if row else "", "edited": bool(row and row["edited"]),
                "sources": [n["title"] for n in imports], "updated": row["updated"] if row else None}

    def _write(self, tid, name, imports):
        try:
            text, used, left = "", [], []
            for n in imports:
                part = f"### {n['title']}\n{n['body']}\n\n"
                if used and len(text) + len(part) > MAX_MATERIAL:
                    left.append(n["title"])
                    continue
                text += part[:MAX_MATERIAL]
                used.append(n)
            subj = self.st.one("SELECT name FROM subjects WHERE id=?", (imports[0]["subject_id"],))
            body = str(generate_note(self.svc.ai, sysfor(subj["name"] if subj else ""), PROMPT.replace("{topic}", name) + text) or "").strip()
            if not body:
                raise StudyError("the model wrote nothing")
            if left:                                    # never silently: he can open those imports himself
                body += "\n\n_Not included (too long to fit in one note): " + ", ".join(left) + "._"
            with self._lock:
                row = self.st.one("SELECT edited FROM chapter_notes WHERE topic_id=?", (tid,))
                if row and row["edited"]:
                    return                              # he edited it while it was being written: his wins
                self._save(tid, imports[0]["subject_id"], body, False, [n["source_id"] for n in imports])
            self.svc.changed("study")
        except Exception as e:
            self._failed[tid] = ("Today's free AI requests are used up." if "429" in str(e) or getattr(e, "code", 0) == 429
                                 else "Cyph could not write this chapter just now.")
            log.warning("chapter note failed: %s", type(e).__name__)
            raise

    def _save(self, tid, subject_id, body, edited, sources):
        self.st.run("INSERT OR REPLACE INTO chapter_notes(topic_id, subject_id, body, edited, sources, updated) VALUES(?,?,?,?,?,?)",
                    (tid, subject_id, body, int(edited), json.dumps(sources), now_iso()))

    def edit(self, tid: str, body: str) -> dict:
        topic = self.st.one("SELECT subject_id FROM topics WHERE id=?", (tid,))
        if not topic:
            raise StudyError("no such chapter", 404)
        row = self.st.one("SELECT sources FROM chapter_notes WHERE topic_id=?", (tid,))
        have = json.loads(row["sources"]) if row else [n["source_id"] for n in self._imports(tid)]
        self._save(tid, topic["subject_id"], str(body)[:200000], True, have)
        return self.get(tid)
