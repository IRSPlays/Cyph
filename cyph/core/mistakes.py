"""The mistake notebook (spec 3.5): his counted mistakes grouped into cross-subject patterns, each with an 8-week trend.

Only confirmed and fixed mistakes count anywhere: an open picture mistake waits for him to say Cyph read it right.
"""
from __future__ import annotations

import json
import logging
import math
from datetime import datetime, timedelta

from ..clock import TZ
from .dissect import COUNTED, ETYPES
from .study import QUESTION_SHAPE, StudyError, new_id, now_iso, parse_json, sysfor, today

log = logging.getLogger(__name__)

WEEKS = 8
RECENT_DAYS = 14            # no counted mistake in this many days: the pattern is fading
DRILL_DUE = 3               # this many counted mistakes in RECENT_DAYS: the pattern earns a fix-it drill
_IN = ",".join("?" * len(COUNTED))


class Mistakes:
    DRILL_PROMPT = ("Write 3 tiny questions that drill exactly this slip, so he practises the step he keeps getting wrong and nothing else. "
                    "Each is worth 1 or 2 marks, with a mark scheme and an answer key, and needs no diagram. Make the arithmetic clean and "
                    "double-check every answer. Also write at most 2 flashcards that would stop the slip.\n")

    def __init__(self, engine):
        self.engine, self.st = engine, engine.st
        self._failed: dict[str, str] = {}          # pattern id -> the day its drill could not be written (memory only)

    def patterns(self, subject_id: str | None = None, on: datetime | None = None) -> list[dict]:
        """Every pattern with at least one counted mistake (in `subject_id`, when given), still-happening ones first."""
        on = on or datetime.now(TZ)
        rows = self.st.q(f"SELECT m.*, s.name AS subject FROM mistakes m LEFT JOIN subjects s ON s.id=m.subject_id "
                         f"WHERE m.state IN ({','.join('?' * len(COUNTED))}) AND m.pattern_id IS NOT NULL ORDER BY m.at DESC",
                         COUNTED)
        by: dict[str, list[dict]] = {}
        for r in rows:
            by.setdefault(r["pattern_id"], []).append(r)
        out = []
        for pid, ms in by.items():
            if subject_id and not any(m["subject_id"] == subject_id for m in ms):
                continue
            p = self.st.one("SELECT * FROM patterns WHERE id=?", (pid,))
            if not p:
                continue
            weeks = [0] * WEEKS
            recent = 0
            for m in ms:
                try:
                    days = (on - datetime.fromisoformat(m["at"])).total_seconds() / 86400
                except (TypeError, ValueError):
                    continue
                if days < 0:
                    continue                                    # after `on`: not part of this view
                k = max(0, math.ceil(days / 7) - 1)             # bucket i covers days (7*(7-i), 7*(8-i)]; now is this week
                if k < WEEKS:
                    weeks[WEEKS - 1 - k] += 1
                if days <= RECENT_DAYS:
                    recent += 1
            latest = ms[0]
            subjects: list[str] = []
            for m in ms:
                if m["subject"] and m["subject"] not in subjects:
                    subjects.append(m["subject"])
            out.append({
                "id": pid, "name": p["name"], "etype": p["etype"], "label": ETYPES.get(p["etype"], ""), "subjects": subjects,
                "weeks": weeks, "count": len(ms), "recent": recent, "last": str(latest["at"])[:10],
                "trend": "still" if recent else "fading",
                "example": {"mistake": latest["id"], "question": str(latest["question"] or "")[:200], "his": latest["his"] or "",
                            "right": latest["right"] or ""},
                "drill": self.drill_state(pid),
            })
        out.sort(key=lambda x: (x["last"]), reverse=True)
        out.sort(key=lambda x: x["recent"], reverse=True)
        out.sort(key=lambda x: x["trend"] != "still")
        return out

    # ---- fix-it drills (spec 3.5, 3.9) -----------------------------------------------------------------
    def _latest_drill(self, pattern_id: str) -> dict | None:
        return self.st.one("SELECT * FROM drills WHERE pattern_id=? ORDER BY created DESC, rowid DESC LIMIT 1", (pattern_id,))

    def _drill_done(self, d: dict) -> bool:
        qids = json.loads(d["questions"] or "[]")
        return bool(qids) and all(self.st.one("SELECT 1 FROM attempts WHERE question_id=? AND at>=?", (q, d["created"])) for q in qids)

    def drill_state(self, pattern_id: str) -> dict:
        """done when every drill question has an attempt since the drill was written; ready otherwise; none with no drill."""
        d = self._latest_drill(pattern_id)
        if not d:
            return {"state": "none", "id": None}
        return {"state": "done" if self._drill_done(d) else "ready", "id": d["id"]}

    def _fail(self, pattern_id: str):
        self._failed[pattern_id] = today().isoformat()
        raise StudyError("I couldn't write a fix-it drill right now. Try again in a bit.", 502)

    def make_drill(self, pattern_id: str) -> dict:
        """3 tiny verified questions and at most 2 draft cards aimed at one pattern's slip. Reuses a drill that is still ready."""
        p = self.st.one("SELECT * FROM patterns WHERE id=?", (pattern_id,))
        if not p:
            raise StudyError("no such pattern", 404)
        d = self._latest_drill(pattern_id)
        if d and not self._drill_done(d):
            return {"id": d["id"], "pattern_id": pattern_id, "questions": json.loads(d["questions"] or "[]"), "cards": json.loads(d["cards"] or "[]")}
        ms = self.st.q(f"SELECT * FROM mistakes WHERE pattern_id=? AND state IN ({_IN}) ORDER BY at DESC LIMIT 3", (pattern_id, *COUNTED))
        if not ms:
            raise StudyError("there is nothing in that pattern to drill yet", 409)
        sid, tid = ms[0]["subject_id"], ms[0]["topic_id"]
        subject = self.engine._subj(sid)["name"]
        topic = self.engine._topic(tid)
        shown = [{"question": str(m["question"] or "")[:300], "his": m["his"] or "", "right": m["right"] or ""} for m in ms]
        prompt = (self.DRILL_PROMPT + f"Subject: {subject}\n" + (f"Topic: {topic['name']}\n" if topic else "")
                  + f"The slip: {p['name']} ({ETYPES.get(p['etype'], '')})\nHis recent mistakes (his step, then the right step): {json.dumps(shown)}\n"
                  + f'Reply JSON {{"questions": [3 items, each shaped as {QUESTION_SHAPE}], "cards": [{{"front": ..., "back": ...}}, at most 2]}}. '
                  + 'Set "key" to "cyph" and "ref" to "" on every question.')
        try:
            got = parse_json(self.engine.ai.generate(sysfor(subject), prompt))
        except Exception as e:                       # the type only: never the prompt
            log.warning("drill writer failed: %s", type(e).__name__)
            got = None
        qs = got.get("questions") if isinstance(got, dict) else None
        if not isinstance(qs, list) or not qs:
            self._fail(pattern_id)
        from .session import save_questions
        ids = save_questions(self.st, {"id": None, "subject_id": sid, "title": ""}, [q for q in qs[:3] if isinstance(q, dict)],
                             topic["name"] if topic else "General", origin="drill")
        for qid in ids:                              # save_questions files by name, which may miss: his mistake's topic is the one
            self.st.run("UPDATE questions SET topic_id=? WHERE id=?", (tid, qid))
        kept = [qid for qid in ids if self.engine._verified(qid)]
        if not kept:
            self._fail(pattern_id)
        cards = []
        raw_cards = got.get("cards") if isinstance(got.get("cards"), list) else []
        for c in raw_cards[:2]:
            if not isinstance(c, dict):
                continue
            try:
                card = self.st.add_card(sid, c.get("front"), c.get("back"), "draft", topic["name"] if topic else None)
            except StudyError:
                continue
            self.st.run("UPDATE cards SET topic_id=? WHERE id=?", (tid, card["id"]))
            cards.append(card["id"])
        did = new_id("d")
        self.st.run("INSERT INTO drills(id, pattern_id, questions, cards, created) VALUES(?,?,?,?,?)",
                    (did, pattern_id, json.dumps(kept), json.dumps(cards), now_iso()))
        self._failed.pop(pattern_id, None)
        return {"id": did, "pattern_id": pattern_id, "questions": kept, "cards": cards}

    def due_pattern(self, on: datetime | None = None) -> dict | None:
        """The pattern that has earned a fix-it drill: the most recent hits, no drill since its latest mistake, no failure today."""
        day = today().isoformat()
        best = None
        for p in self.patterns(on=on):
            if p["recent"] < DRILL_DUE or self._failed.get(p["id"]) == day:
                continue
            last = self.st.one(f"SELECT MAX(at) AS at FROM mistakes WHERE pattern_id=? AND state IN ({_IN})", (p["id"], *COUNTED))["at"]
            if self.st.one("SELECT 1 FROM drills WHERE pattern_id=? AND created>?", (p["id"], last or "")):
                continue
            if best is None or p["recent"] > best["recent"]:
                best = p
        return best
