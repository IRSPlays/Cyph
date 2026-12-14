"""Audio run-throughs: structured spoken revision chapters for hands-free listening."""
from __future__ import annotations

import json

from .study import StudyError, new_id, now_iso, parse_json, sysfor

LISTEN_PROMPT = """Create a concise spoken audio revision run-through for a student listening hands-free.
Reply with ONE JSON object:
{"title": short title,
 "chapters": [
   {"title": chapter title, "script": natural spoken explanation in 3-5 short sentences, no markdown tables or bullets}
 ]}
Include 3 to 5 chapters covering key definitions, common traps, and quick mental checks."""


class RunThroughEngine:
    """Generates and lists spoken audio run-throughs for weak spots or topics."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def generate(self, subject_ref: str, topic_id: str | None = None) -> dict:
        subj = self.st.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject first")
        topic_name = ""
        if topic_id:
            row = self.st.one("SELECT name FROM topics WHERE id=? AND subject_id=?", (topic_id, subj["id"]))
            if not row:
                raise StudyError("that topic is not in " + subj["name"])
            topic_name = row["name"]
        notes = self.st.q(
            "SELECT title, body FROM notes WHERE subject_id=?" + (" AND topic_id=?" if topic_id else "") + " ORDER BY created DESC LIMIT 4",
            (subj["id"], topic_id) if topic_id else (subj["id"],),
        )
        ctx = "\n\n".join(f"{n['title']}: {str(n['body'])[:500]}" for n in notes)
        prompt = LISTEN_PROMPT + f"\n\nSubject: {subj['name']}" + (f"\nTopic: {topic_name}" if topic_name else "") + (f"\nNotes:\n{ctx}" if ctx else "")
        raw = self.svc.ai.generate(sysfor(subj["name"]), prompt)
        got = parse_json(raw)
        chapters = [
            {"title": str(ch.get("title") or f"Part {i + 1}")[:80], "script": str(ch.get("script") or "").strip()}
            for i, ch in enumerate((got.get("chapters") if isinstance(got, dict) else None) or [])
            if isinstance(ch, dict) and str(ch.get("script") or "").strip()
        ]
        if not chapters:
            chapters = [{"title": topic_name or subj["name"], "script": str(raw or "Review your key definitions and practise one worked example.").strip()}]
        rt = {
            "id": new_id("rt"),
            "subject_id": subj["id"],
            "subject": subj["name"],
            "topic": topic_name,
            "title": str((got.get("title") if isinstance(got, dict) else None) or topic_name or f"{subj['name']} Run-through")[:80],
            "chapters": chapters,
            "created": now_iso(),
        }
        self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", (f"listen:{rt['id']}", json.dumps(rt)))
        self.svc.changed("study")
        return rt

    def list_all(self, subject_ref: str | None = None) -> list[dict]:
        sid = self.st.subject(subject_ref)["id"] if subject_ref else None
        rows = self.st.q("SELECT v FROM kv WHERE k LIKE 'listen:%' ORDER BY rowid DESC LIMIT 30")
        out = []
        for r in rows:
            try:
                item = json.loads(r["v"])
                if not sid or item.get("subject_id") == sid:
                    out.append(item)
            except Exception:
                continue
        return out
