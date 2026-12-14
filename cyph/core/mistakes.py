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
from .lessons import clean_lesson
from .study import LESSON_SCENES, QUESTION_SHAPE, StudyError, new_id, now_iso, parse_json, sysfor, today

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
        """Done when every question still in play has an attempt since the drill was written. A binned or deleted question can
        never be answered, so it does not hold the drill open; a drill with none left in play is done (a fresh one is written)."""
        qids = [q for q in json.loads(d["questions"] or "[]") if self.st.one("SELECT 1 FROM questions WHERE id=? AND state='active'", (q,))]
        return all(self.st.one("SELECT 1 FROM attempts WHERE question_id=? AND at>=?", (q, d["created"])) for q in qids)

    def drill_state(self, pattern_id: str) -> dict:
        """done when every drill question has an attempt since the drill was written; ready otherwise; none with no drill."""
        d = self._latest_drill(pattern_id)
        if not d:
            return {"state": "none", "id": None}
        return {"state": "done" if self._drill_done(d) else "ready", "id": d["id"]}

    def _fail(self, pattern_id: str):
        self.st.run("UPDATE patterns SET drill_failed=? WHERE id=?", (today().isoformat(), pattern_id))   # kept across restarts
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
        self.st.run("UPDATE patterns SET drill_failed='' WHERE id=?", (pattern_id,))
        return {"id": did, "pattern_id": pattern_id, "questions": kept, "cards": cards}

    def due_pattern(self, on: datetime | None = None) -> dict | None:
        """The pattern that has earned a fix-it drill: the most recent hits, no drill since its latest mistake, no failure today."""
        day = today().isoformat()
        best = None
        for p in self.patterns(on=on):
            if p["recent"] < DRILL_DUE:
                continue
            if (self.st.one("SELECT drill_failed FROM patterns WHERE id=?", (p["id"],)) or {}).get("drill_failed") == day:
                continue
            last = self.st.one(f"SELECT MAX(at) AS at FROM mistakes WHERE pattern_id=? AND state IN ({_IN})", (p["id"], *COUNTED))["at"]
            if self.st.one("SELECT 1 FROM drills WHERE pattern_id=? AND created>?", (p["id"], last or "")):
                continue
            if best is None or p["recent"] > best["recent"]:
                best = p
        return best

    def warm(self):
        """Write the due pattern's drill now, off his clock, so Start does not wait on the model. Never raises."""
        try:
            p = self.due_pattern()
        except Exception as e:
            log.warning("drill warm-up failed: %s", type(e).__name__)
            return
        if not p:
            return

        def go():
            try:
                self.make_drill(p["id"])
            except Exception as e:                     # recorded by _fail; Start will not offer it again today
                log.info("drill warm-up: %s", type(e).__name__)
        svc = self.engine.svc
        if svc.background:
            svc._pool.submit(go)
        else:
            go()

    # ------------------------------------------------------------------------------------------- mistake-led lessons
    LESSON_PROMPT = ("Teach from his mistake. He is a Secondary 3 student in Singapore. Explain why his step is wrong and the idea that "
                     "gets it right, in simple words. You may explain beyond his notes, but every fact the exam tests must match the O-Level "
                     "syllabus for this topic. Use a link to his own projects for the hook only if the link is real; otherwise leave it out.\n")
    LESSON_SHAPE = ('Reply JSON {"title", "hook", "why": one sentence on why his step is wrong, "scenes": 2-4 scenes (the idea, then a '
                    'picture or memory hook, then an "expand" worked example), "analogy": {"text", "exact": true only if it is exactly '
                    'right} or null, "memory": {"mnemonic", "tips"}, "check": {"ask", "options", "answer": index, "why"}, '
                    '"source": the title of the note you used, or ""}. Each scene is an object whose "type" field is one of these: ')

    def lesson(self, mid: str, fresh: bool = False) -> dict:
        """A lesson that starts from what he wrote: his line beside the right one and why it is wrong (built here from this
        mistake every time), then the model's teaching, cached per topic and mistake type."""
        m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
        if not m:
            raise StudyError("no such mistake", 404)
        tid, etype = m["topic_id"] or "", m["etype"] or ""
        topic = self.st.one("SELECT * FROM topics WHERE id=?", (tid,)) if tid else None
        notes = self.engine._notes_for(topic) if topic else []
        titles = [n["title"] for n in notes]
        body = None
        if tid and not fresh:
            row = self.st.one("SELECT body FROM mistake_lessons WHERE topic_id=? AND etype=?", (tid, etype))
            body = json.loads(row["body"]) if row else None
        if body is None:
            body = self._teach(m, topic, notes)
            if tid:
                self.st.run("INSERT OR REPLACE INTO mistake_lessons(topic_id, etype, body, created) VALUES(?,?,?,?)",
                            (tid, etype, json.dumps(body), now_iso()))
        why = (m["why"] or body.get("why") or "").strip()
        right = (m["right"] or "").strip()
        if not right:                                  # code moved the break: his own fixed line, when he has one
            rows = json.loads(m["lines"] or "[]")
            n = int(m["line"] or 0)
            right = str(rows[n - 1].get("fix") or "").strip() if 1 <= n <= len(rows) and isinstance(rows[n - 1], dict) else ""
        if right:
            scenes = [{"type": "compare", "say": "Here's what you wrote, next to what it should be.",
                       "left": {"title": "What you wrote", "items": [m["his"] or ""]}, "right": {"title": "What it should be", "items": [right]}}]
        else:
            scenes = [{"type": "callout", "tone": "warn", "say": "Here's the line that went wrong.", "text": f"You wrote: {m['his'] or ''}"}]
        if why:
            scenes.append({"type": "callout", "tone": "warn", "say": why, "text": why})
        root = self.engine.skills.view(mid)
        root_action = None
        if root and root["state"] == "confirmed":
            msg = f"You need {root['name']} first. Two minutes on that, then back to this."
            root_action = {"label": "Two minutes on " + root["name"], "kind": "topic", "id": root["topic_id"]}
            scenes.append({"type": "callout", "tone": "idea", "say": msg, "text": msg})
        root_idx = len(scenes) - 1 if root_action else -1
        taught = list(body["scenes"])
        an = body.get("analogy")
        if isinstance(an, dict) and an.get("exact") is True and str(an.get("text") or "").strip() and taught:
            text = str(an["text"]).strip()[:240]
            taught.insert(1, {"type": "callout", "tone": "idea", "say": text, "text": text})
        out = clean_lesson({**body, "scenes": scenes + taught, "made_by": "cyph"})
        if not out or "check" not in out:
            raise StudyError("I couldn't build that lesson, try again", 502)
        if root_action and 0 <= root_idx < len(out["scenes"]):
            out["scenes"][root_idx]["action"] = root_action
        src = str(body.get("source") or "").strip()
        if src not in titles:
            q = self.st.one("SELECT source_id FROM questions WHERE id=?", (m["question_id"],)) if m["question_id"] else None
            s = self.st.one("SELECT title FROM sources WHERE id=?", (q["source_id"],)) if q and q["source_id"] else None
            src = (s["title"] if s else "") or ""
        if topic:
            out["topic"] = topic["name"]
        return {**out, "source": src, "root": root}

    def _teach(self, m, topic, notes) -> dict:
        """The model's part of a mistake lesson, checked: it must clean to a playable lesson with his turn (a check)."""
        subject = (self.st.one("SELECT name FROM subjects WHERE id=?", (m["subject_id"],)) or {}).get("name", "")
        noted = "\n\n".join(f"[{n['title']}]\n{str(n['body'] or '')[:2500]}" for n in notes[:3]) or "(no notes on this topic)"
        projects = (self.engine.projects() or "").strip()[:1500]
        prompt = (self.LESSON_PROMPT +
                  f"Topic: {topic['name'] if topic else 'unknown'}\nMistake type: {ETYPES.get(m['etype'] or '', m['etype'] or '')}\n"
                  f"Question: {str(m['question'] or '')[:600]}\nHis step: {m['his']}\nThe right step: {m['right']}\n\n"
                  f"His notes:\n{noted}\n\n" + (f"His projects (hook only if the link is real):\n{projects}\n\n" if projects else "") +
                  self.LESSON_SHAPE + LESSON_SCENES)
        try:
            got = parse_json(self.engine.ai.generate(sysfor(subject), prompt))
        except Exception as e:                            # the model or its JSON failed: no lesson, nothing cached
            log.warning("mistake lesson failed: %s", type(e).__name__)
            got = None
        if not isinstance(got, dict) or not clean_lesson(got) or "check" not in (clean_lesson(got) or {}):
            raise StudyError("I couldn't build that lesson, try again", 502)
        return {k: got.get(k) for k in ("title", "hook", "why", "scenes", "analogy", "memory", "check", "source")}
