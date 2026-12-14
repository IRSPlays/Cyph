"""Cyph's notes: one note per chapter (topic), written by the model from everything he imported for that chapter.
It is rewritten when he imports more, until he edits it; from then on his text is never touched and each new import
is added at the end as a marked section, which he can keep, edit or delete."""
from __future__ import annotations

import json
import logging
import threading

from .study import CARD_RULES, StudyError, now_iso, sysfor

log = logging.getLogger(__name__)

MAX_MATERIAL = 40000
PROMPT = ("Write ONE revision note for the chapter \"{topic}\" from all of the imported material below (lectures, "
          "worksheets, slides). Merge what repeats, keep every fact, definition, example and diagram description, invent "
          "nothing, and order it the way the chapter is taught, with markdown headings. " + CARD_RULES +
          " Reply with the markdown note only.\n\n")


class ChapterNotes:
    def __init__(self, svc):
        self.svc, self.st = svc, svc.store
        self.st.run("CREATE TABLE IF NOT EXISTS chapter_notes(topic_id TEXT PRIMARY KEY, subject_id TEXT, body TEXT, "
                    "edited INTEGER DEFAULT 0, sources TEXT DEFAULT '[]', updated TEXT)")
        self._busy: set[str] = set()
        self._lock = threading.Lock()

    def _imports(self, tid: str) -> list[dict]:
        return [dict(r) for r in self.st.q("SELECT id, title, body, subject_id FROM notes WHERE topic_id=? AND kind='import' "
                                            "AND source_id<>'' ORDER BY created", (tid,))]

    def list(self, subject_id: str | None = None) -> list[dict]:
        rows = self.st.q("SELECT t.id topic_id, t.name topic, s.id subject_id, s.name subject, s.color, COUNT(n.id) sources, "
                         "c.edited, c.updated FROM topics t JOIN subjects s ON s.id=t.subject_id "
                         "JOIN notes n ON n.topic_id=t.id AND n.kind='import' AND n.source_id<>'' "
                         "LEFT JOIN chapter_notes c ON c.topic_id=t.id "
                         "WHERE COALESCE(t.code,'')<>'unfiled' "            # Unfiled is not a chapter
                         + ("AND t.subject_id=? " if subject_id else "") + "GROUP BY t.id ORDER BY s.name, t.name",
                         (subject_id,) if subject_id else ())
        return [{**dict(r), "edited": bool(r["edited"]), "ready": r["updated"] is not None} for r in rows]

    def get(self, tid: str) -> dict:
        topic = self.st.one("SELECT id, name, subject_id FROM topics WHERE id=?", (tid,))
        if not topic:
            raise StudyError("no such chapter", 404)
        imports = self._imports(tid)
        row = self.st.one("SELECT * FROM chapter_notes WHERE topic_id=?", (tid,))
        have = json.loads(row["sources"]) if row else []
        new = [n for n in imports if n["id"] not in have]
        if row and row["edited"] and new:                       # his text stays; the new imports go at the end
            body = row["body"] + "".join(f"\n\n## New from {n['title']}\n\n{n['body']}" for n in new)
            self._save(tid, topic["subject_id"], body, True, have + [n["id"] for n in new])
        elif imports and (not row or new):
            if self.svc.background:
                self._start(tid, topic["name"], imports)
            else:
                self._write(tid, topic["name"], imports)
        row = self.st.one("SELECT * FROM chapter_notes WHERE topic_id=?", (tid,))
        writing = tid in self._busy
        return {"topic_id": tid, "topic": topic["name"], "state": "writing" if writing or not row else "ready",
                "body": row["body"] if row else "", "edited": bool(row and row["edited"]),
                "sources": [n["title"] for n in imports], "updated": row["updated"] if row else None}

    def _start(self, tid, name, imports):
        with self._lock:
            if tid in self._busy:
                return
            self._busy.add(tid)
        threading.Thread(target=self._write, args=(tid, name, imports), daemon=True, name="chapter-note").start()

    def _write(self, tid, name, imports):
        try:
            text, used = "", []
            for n in imports:
                part = f"### {n['title']}\n{n['body']}\n\n"
                if used and len(text) + len(part) > MAX_MATERIAL:
                    break
                text += part[:MAX_MATERIAL]
                used.append(n["id"])
            subj = self.st.one("SELECT name FROM subjects WHERE id=?", (imports[0]["subject_id"],))
            body = str(self.svc.ai.generate(sysfor(subj["name"] if subj else ""), PROMPT.replace("{topic}", name) + text) or "").strip()
            if not body:
                raise StudyError("the model wrote nothing")
            row = self.st.one("SELECT edited FROM chapter_notes WHERE topic_id=?", (tid,))
            if row and row["edited"]:
                return                                          # he edited it while it was being written: his wins
            self._save(tid, imports[0]["subject_id"], body, False, [n["id"] for n in imports])
            self.svc.changed("study")
        except Exception as e:
            log.warning("chapter note failed: %s", type(e).__name__)
            if not self.svc.background:
                raise
        finally:
            self._busy.discard(tid)

    def _save(self, tid, subject_id, body, edited, sources):
        self.st.run("INSERT OR REPLACE INTO chapter_notes(topic_id, subject_id, body, edited, sources, updated) VALUES(?,?,?,?,?,?)",
                    (tid, subject_id, body, int(edited), json.dumps(sources), now_iso()))

    def edit(self, tid: str, body: str) -> dict:
        topic = self.st.one("SELECT subject_id FROM topics WHERE id=?", (tid,))
        if not topic:
            raise StudyError("no such chapter", 404)
        row = self.st.one("SELECT sources FROM chapter_notes WHERE topic_id=?", (tid,))
        have = json.loads(row["sources"]) if row else [n["id"] for n in self._imports(tid)]
        self._save(tid, topic["subject_id"], str(body)[:200000], True, have)
        return self.get(tid)
