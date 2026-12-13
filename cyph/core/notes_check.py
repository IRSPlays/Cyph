"""My notes check: Cyph reads a handwritten page and marks it against the topic's points (from his slides)."""
from __future__ import annotations

import json

UNSURE = 0.6            # a line read with less confidence than this gets the "?" and is never counted either way
MIN_POINTS = 3
MAX_POINTS = 12
POINTS_ASK = "List the points"
READ_ASK = "Read this handwritten page"

POINTS_SYSTEM = "You turn a school topic's slides into a short list of the points a student must know. Reply with JSON only."


class NotesCheck:
    def __init__(self, svc):
        self.svc = svc

    @property
    def store(self):
        return self.svc.store

    # -- the topic's points, cached against the set of slides they were built from
    def points(self, topic_id: str) -> list[dict]:
        from .study import StudyError, parse_json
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
        data = parse_json(self.svc.ai.generate(POINTS_SYSTEM, prompt))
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
