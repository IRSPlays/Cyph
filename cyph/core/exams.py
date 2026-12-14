"""Timed exam mode, syllabus coverage matrix, and real-marks tracking."""
from __future__ import annotations

import json

from .study import StudyError, new_id, now_iso


class ExamEngine:
    """Timed mock papers, syllabus coverage percentages, and real teacher/exam marks."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def start_paper(self, subject_ref: str, minutes: int = 45, limit: int = 10, topic_id: str | None = None) -> dict:
        subj = self.st.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject first")
        sql = "SELECT q.*, t.name AS topic FROM questions q LEFT JOIN topics t ON t.id=q.topic_id WHERE q.subject_id=? AND q.state='active'"
        args: list = [subj["id"]]
        if topic_id:
            sql += " AND q.topic_id=?"
            args.append(topic_id)
        qs = self.st.q(sql + " ORDER BY RANDOM() LIMIT ?", (*args, max(1, min(30, int(limit)))))
        if not qs:
            raise StudyError("no active questions in this subject yet", 404)
        pid = new_id("ex")
        paper = {
            "id": pid,
            "subject_id": subj["id"],
            "subject": subj["name"],
            "minutes": max(5, min(180, int(minutes))),
            "total_marks": sum(int(q.get("marks") or 1) for q in qs),
            "started": now_iso(),
            "questions": [
                {"id": q["id"], "ref": q.get("ref") or "", "topic": q.get("topic") or "", "text": q["text"], "marks": int(q.get("marks") or 1)}
                for q in qs
            ],
        }
        self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", (f"exam:{pid}", json.dumps(paper)))
        return paper

    def submit_paper(self, pid: str, answers: dict[str, str]) -> dict:
        raw = self.st._kv(f"exam:{pid}")
        if not raw:
            raise StudyError("no such exam paper", 404)
        paper = json.loads(raw)
        total_score = 0.0
        total_max = 0
        items = []
        for q in paper["questions"]:
            row = self.st.one("SELECT * FROM questions WHERE id=?", (q["id"],))
            marks = int(q["marks"] or 1)
            total_max += marks
            ans = str(answers.get(q["id"]) or "").strip()
            key = str((row or {}).get("answer") or (row or {}).get("key") or "").strip()
            sc = 0.0
            if ans and key:
                sc = float(marks) if ans.lower() == key.lower() or key.lower() in ans.lower() else 0.0
            elif ans:
                sc = round(marks * 0.5, 1)
            total_score += sc
            self.st.run(
                "INSERT INTO attempts(id,subject_id,topic_id,kind,prompt,answer,score,max,feedback,scheme,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (new_id("a"), paper["subject_id"], (row or {}).get("topic_id") or "", "exam_sim", q["text"][:1000], ans[:1000], sc, float(marks), "", key[:1000], now_iso()),
            )
            items.append({"id": q["id"], "ref": q["ref"], "score": sc, "max": marks, "yours": ans, "key": key})
        self.svc.changed("study")
        return {"id": pid, "score": total_score, "max": total_max, "items": items}

    def coverage(self, subject_ref: str | None = None) -> dict:
        sid = self.st.subject(subject_ref)["id"] if subject_ref else None
        topics = self.st.topics(sid)
        rows = []
        for t in topics:
            tid = t["id"]
            cards = self.st.one("SELECT COUNT(*) n FROM cards WHERE topic_id=? AND state='approved'", (tid,))["n"]
            notes = self.st.one("SELECT COUNT(*) n FROM notes WHERE topic_id=?", (tid,))["n"]
            qs = self.st.one("SELECT COUNT(*) n FROM questions WHERE topic_id=? AND state='active'", (tid,))["n"]
            atts = self.st.q("SELECT score, max FROM attempts WHERE topic_id=?", (tid,))
            mx = sum(float(a["max"] or 0) for a in atts)
            mastery = round(sum(float(a["score"] or 0) for a in atts) / mx * 100) if mx > 0 else None
            covered = (cards + notes + qs) > 0
            rows.append({
                "id": tid,
                "subject_id": t["subject_id"],
                "name": t["name"],
                "level": t.get("level") or "upper",
                "cards": cards,
                "notes": notes,
                "questions": qs,
                "attempts": len(atts),
                "mastery": mastery,
                "covered": covered,
            })
        tot = len(rows)
        cov_n = sum(1 for r in rows if r["covered"])
        return {"topics": rows, "covered": cov_n, "total": tot, "pct": round(cov_n / tot * 100) if tot else 0}

    def real_marks(self, subject_ref: str | None = None) -> dict:
        sid = self.st.subject(subject_ref)["id"] if subject_ref else None
        sql = ("SELECT a.id, a.subject_id, s.name AS subject, a.topic_id, t.name AS topic, a.prompt AS title, a.score, a.max, a.at "
               "FROM attempts a LEFT JOIN subjects s ON s.id=a.subject_id LEFT JOIN topics t ON t.id=a.topic_id "
               "WHERE a.kind='teacher'")
        args: list = []
        if sid:
            sql += " AND a.subject_id=?"
            args.append(sid)
        rows = self.st.q(sql + " ORDER BY a.at DESC LIMIT 100", tuple(args))
        tot_s = sum(float(r["score"] or 0) for r in rows)
        tot_m = sum(float(r["max"] or 0) for r in rows)
        return {"marks": rows, "avg_pct": round(tot_s / tot_m * 100) if tot_m > 0 else None}

    def log_real_mark(self, subject_ref: str, title: str, score: float, max_score: float, topic_id: str | None = None) -> dict:
        subj = self.st.subject(subject_ref)
        if not subj:
            raise StudyError("pick a subject first")
        if max_score <= 0 or score < 0 or score > max_score:
            raise StudyError("invalid score")
        aid = new_id("a")
        self.st.run(
            "INSERT INTO attempts(id,subject_id,topic_id,kind,prompt,answer,score,max,feedback,scheme,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (aid, subj["id"], topic_id or "", "teacher", str(title or "Exam paper")[:200], "", float(score), float(max_score), "", "", now_iso()),
        )
        self.svc.changed("study")
        return {"id": aid, "subject": subj["name"], "title": title, "score": float(score), "max": float(max_score)}
