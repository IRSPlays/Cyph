"""Cards he keeps getting wrong: they stop repeating, Cyph explains the fact another way and offers a simpler card. He decides."""

from __future__ import annotations

import json

from .study import SYSTEM, StudyError, generate_fast, now_iso, parse_json, sysfor, today

PROMPT = ("He has got this flashcard wrong on several different days, so repeating it is not working. Reply JSON:\n"
          '{"explain": 2 to 4 short sentences that make the fact make sense and give him a way to remember it,\n'
          ' "front": a simpler version of the question that asks for ONE thing, "back": its short answer}\n'
          "Keep it correct for O-Level and stay on the same fact. Write maths in LaTeX between $ signs.\n\nQ: ")


class StuckCards:
    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store

    def _view(self, r: dict) -> dict:
        h = json.loads(r["help"] or "{}")
        return {"id": r["id"], "front": r["front"], "back": r["back"], "topic": r["topic"] or "", "image_id": r["image_id"],
                "explain": h.get("explain", ""), "simpler": h.get("simpler")}

    def list(self) -> list[dict]:
        return [self._view(r) for r in self.st.q(
            "SELECT c.*, t.name AS topic, s.help AS help FROM stuck_cards s JOIN cards c ON c.id=s.card_id LEFT JOIN topics t ON t.id=c.topic_id "
            "WHERE s.resolved='' AND c.state='approved' ORDER BY s.at")]

    def _one(self, cid: str) -> dict:
        got = next((x for x in self.list() if x["id"] == cid), None)
        if not got:
            raise StudyError("that card is not stuck", 404)
        return got

    def help(self, cid: str) -> dict:
        got = self._one(cid)
        if got["explain"]:
            return got                                   # asked once: the answer is kept
        c = self.st.card(cid)
        subj = self.st.one("SELECT name FROM subjects WHERE id=?", (c["subject_id"],))
        raw = parse_json(generate_fast(self.svc.ai, "", sysfor(subj["name"]) if subj else SYSTEM, PROMPT + f"{c['front']}\nA: {c['back']}"))
        raw = raw if isinstance(raw, dict) else {}
        explain, front, back = (str(raw.get(k) or "").strip() for k in ("explain", "front", "back"))
        if not explain:
            raise StudyError("I could not explain that one just now, try again", 502)
        h = {"explain": explain[:1200], "simpler": {"front": front[:1500], "back": back[:3000]} if front and back else None}
        self.st.run("UPDATE stuck_cards SET help=? WHERE card_id=?", (json.dumps(h), cid))
        return self._one(cid)

    def settle(self, cid: str, simpler: bool) -> dict:
        """He has read it: the card comes back today, as the simpler one or as it was, and its wrong days start from zero."""
        got = self._one(cid)
        if simpler:
            if not got["simpler"]:
                raise StudyError("there is no simpler card yet", 409)
            self.st.edit_card(cid, got["simpler"])
        self.st.run("UPDATE cards SET due=? WHERE id=?", (today().isoformat(), cid))
        self.st.run("UPDATE stuck_cards SET resolved=? WHERE card_id=?", (now_iso(), cid))
        return {"ok": True}
