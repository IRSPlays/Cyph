"""The skill map (spec 3.6): a small, hand-made list of Math and A-Math skills and the Physics, Chem and A-Math topics that
use them. A dissected mistake whose skill matches one of these may really be a gap in that earlier skill. The AI never adds
a skill or a link: everything lives in skillmap.json, and the model may only pick among skills code has already matched.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

from ..clock import TZ
from . import answers, syllabus
from .dissect import COUNTED
from .study import StudyError, generate_light, now_iso, parse_json

log = logging.getLogger("cyph.study")

PATH = Path(__file__).with_name("skillmap.json")
ROOT_STATES = ("", "asked", "confirmed", "cleared", "skipped")
ROOT_ASK = "Which earlier skill broke"
NO_ROOT_TYPES = ("units", "sigfigs", "misread", "command")
ROOT_REASON = "root of a {subject} mistake"
REUSE_DAYS = 7


@lru_cache(maxsize=1)
def _raw() -> str:
    return PATH.read_text(encoding="utf-8")


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _ok(e) -> bool:
    checks = e.get("checks") if isinstance(e, dict) else None
    return (isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"] and isinstance(e.get("topic"), str) and e["topic"]
            and isinstance(checks, list) and len(checks) >= 3
            and all(isinstance(c, dict) and isinstance(c.get("text"), str) and c["text"] and _num(c.get("answer")) for c in checks))


def load() -> list[dict]:
    """The skills, a fresh copy each call. A broken file is an empty map and a log line; a bad entry is dropped."""
    try:
        raw = json.loads(_raw())
    except (OSError, ValueError) as e:
        log.warning("skill map unreadable: %s", type(e).__name__)
        return []
    out = []
    for e in (raw.get("skills") if isinstance(raw, dict) else None) or []:
        if not _ok(e):
            log.warning("skill map entry dropped: %s", e.get("id") if isinstance(e, dict) else "?")
            continue
        out.append({"id": e["id"], "name": str(e.get("name") or e["id"]), "topic": e["topic"],
                    "used_by": [str(c) for c in e.get("used_by") or []], "words": [str(w).lower() for w in e.get("words") or []],
                    "checks": [{"text": c["text"], "answer": c["answer"]} for c in e["checks"]]})
    return out


def candidates(code: str) -> list[dict]:
    """Skills that topic `code` rests on: it is in their used_by and is not their own home topic."""
    if not code or code == "unfiled":
        return []
    return [s for s in load() if code in s["used_by"] and s["topic"] != code]


def matching(text: str, skills: list[dict]) -> list[dict]:
    """The skills whose words occur in his mistake's free-text skill, in file order."""
    t = str(text or "").lower()
    return [s for s in skills if t and any(w and w in t for w in s["words"])]


class SkillMap:
    """Traces a dissected mistake to an earlier Math/A-Math skill and checks it with one quick question."""

    def __init__(self, eng):
        self.eng, self.st = eng, eng.st

    def topic_for(self, code: str) -> tuple[str, str] | None:
        if not code or "." not in code:
            return None
        prefix = code.split(".", 1)[0]
        sid = next((s["id"] for s in self.st.subjects() if syllabus.subject_key(s["name"]) == prefix), None)
        if not sid:
            return None
        row = self.st.one("SELECT id FROM topics WHERE subject_id=? AND code=?", (sid, code))
        return (sid, row["id"]) if row else None

    def _by_id(self, skill_id: str) -> dict | None:
        return next((s for s in load() if s["id"] == skill_id), None)

    def trace(self, mid: str) -> str | None:
        try:
            m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
            if not m or m["state"] not in COUNTED:
                return None
            if (m["root_state"] or "") != "":
                return m["root"] or None
            if (m["etype"] or "") in NO_ROOT_TYPES:
                return None
            t = self.st.one("SELECT code, name FROM topics WHERE id=?", (m["topic_id"],)) if m["topic_id"] else None
            code = (t["code"] if t else "") or ""
            cands = candidates(code)
            if not cands:
                return None
            hit = matching(m["skill"], cands)
            if not hit:
                log.info("skill map: no match for %r in %s", str(m["skill"] or "")[:80], code)
                return None
            if len(hit) == 1:
                chosen = hit[0]
            else:
                subj = self.eng._subj(m["subject_id"])["name"]
                opts = "\n".join(f"- {s['id']}: {s['name']}" for s in hit)
                prompt = (f"{ROOT_ASK} in this mistake? Pick one skill id from the list, or empty string if none fits.\n"
                          f"Question: {str(m['question'] or '')[:600]}\nHis step: {m['his']}\nRight step: {m['right']}\n"
                          f"Why: {m['why']}\nSkill note: {m['skill']}\nOptions:\n{opts}\nReply JSON: {{\"skill\": id or \"\"}}")
                got = parse_json(generate_light(self.eng.ai, f"You are Cyph, tutoring {subj}.", prompt))
                sid_pick = str(got.get("skill") or "").strip() if isinstance(got, dict) else ""
                chosen = next((s for s in hit if s["id"] == sid_pick), None)
                if not chosen:
                    return None
            home = self.topic_for(chosen["topic"])
            if not home:
                return None
            cutoff = (datetime.now(TZ) - timedelta(days=REUSE_DAYS)).isoformat()
            prev = self.st.one("SELECT root_state, root_at FROM mistakes WHERE id!=? AND root=? AND root_state IN ('confirmed','cleared') "
                               "AND root_at>=? ORDER BY root_at DESC LIMIT 1", (mid, chosen["id"], cutoff))
            if prev:
                self.st.run("UPDATE mistakes SET root=?, root_state=?, root_at=? WHERE id=?",
                            (chosen["id"], prev["root_state"], prev["root_at"], mid))
                return chosen["id"]
            n_ever = self.st.one("SELECT COUNT(*) n FROM mistakes WHERE root=? AND root_q>=0", (chosen["id"],))["n"]
            q_idx = n_ever % len(chosen["checks"])
            self.st.run("UPDATE mistakes SET root=?, root_state='asked', root_q=? WHERE id=?",
                        (chosen["id"], q_idx, mid))
            return chosen["id"]
        except Exception as e:
            log.warning("skill map trace failed: %s", type(e).__name__)
            return None

    def view(self, mid: str) -> dict | None:
        m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
        if not m or not m["root"] or m["root_state"] == "skipped":
            return None
        sk = self._by_id(m["root"])
        if not sk:
            return None
        home = self.topic_for(sk["topic"])
        if not home:
            return None
        home_sid, home_tid = home
        home_subj = self.eng._subj(home_sid)["name"]
        home_topic = self.st.one("SELECT name, level FROM topics WHERE id=?", (home_tid,))
        from_topic = self.st.one("SELECT name FROM topics WHERE id=?", (m["topic_id"],)) if m["topic_id"] else None
        q_idx = int(m["root_q"] or 0)
        ask = sk["checks"][q_idx]["text"] if m["root_state"] == "asked" and 0 <= q_idx < len(sk["checks"]) else None
        return {
            "skill": sk["id"],
            "name": sk["name"],
            "subject": home_subj,
            "topic_id": home_tid,
            "topic": home_topic["name"] if home_topic else sk["name"],
            "level": (home_topic["level"] if home_topic else "lower") or "lower",
            "state": m["root_state"],
            "ask": ask,
            "from_topic": from_topic["name"] if from_topic else "",
        }

    def answer(self, mid: str, text: str) -> dict:
        m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
        if not m:
            raise StudyError("no such mistake", 404)
        if m["root_state"] != "asked":
            raise StudyError("that check is already answered", 409)
        sk = self._by_id(m["root"])
        home = self.topic_for(sk["topic"]) if sk else None
        if not sk or not home:
            raise StudyError("that check is already answered", 409)
        t = str(text or "").strip()[:60]
        nums = re.findall(r"-?\d+(?:\.\d+)?", t.replace("−", "-"))
        if len(nums) > 1:
            raise StudyError("Just the number, please.", 422)
        q_idx = int(m["root_q"] or 0)
        chk = sk["checks"][q_idx]
        ok, _ = answers.check(t, answers.key_from({"kind": "number", "values": [chk["answer"]]}))
        if ok is None:
            raise StudyError("Just the number, please.", 422)
        home_sid, home_tid = home
        home_topic = self.st.one("SELECT name FROM topics WHERE id=?", (home_tid,))
        aid = self.st.add_attempt(home_sid, home_topic["name"], "quick", chk["text"], t, 1 if ok else 0, 1, "", "")["id"]
        self.st.run("UPDATE attempts SET topic_id=? WHERE id=?", (home_tid, aid))
        new_state = "cleared" if ok else "confirmed"
        at = now_iso()
        self.st.run("UPDATE mistakes SET root_state=?, root_at=? WHERE id=?", (new_state, at, mid))
        if not ok:
            subj_name = self.eng._subj(m["subject_id"])["name"]
            self.eng.flag_topic(home_tid, ROOT_REASON.format(subject=subj_name))
        self.eng.svc.changed("study")
        return {"root": self.view(mid)}

    def skip(self, mid: str) -> dict:
        m = self.st.one("SELECT * FROM mistakes WHERE id=?", (mid,))
        if not m:
            raise StudyError("no such mistake", 404)
        if m["root_state"] != "asked":
            raise StudyError("that check is already answered", 409)
        self.st.run("UPDATE mistakes SET root_state='skipped', root_at=? WHERE id=?", (now_iso(), mid))
        self.eng.svc.changed("study")
        return {"root": None}

    def traced(self, days: int = 56) -> list[dict]:
        cutoff = (datetime.now(TZ) - timedelta(days=days)).isoformat()
        rows = self.st.q("SELECT root, subject_id, root_at FROM mistakes WHERE root!='' AND root_state='confirmed' AND root_at>=? "
                         "ORDER BY root_at DESC", (cutoff,))
        seen, out = set(), []
        for r in rows:
            sk = self._by_id(r["root"])
            home = self.topic_for(sk["topic"]) if sk else None
            if not sk or not home:
                continue
            _, tid = home
            if tid in seen:
                continue
            seen.add(tid)
            t = self.st.one("SELECT name, level FROM topics WHERE id=?", (tid,))
            out.append({"topic_id": tid, "name": t["name"] if t else sk["name"], "skill": sk["id"],
                        "from": self.eng._subj(r["subject_id"])["name"], "level": (t["level"] if t else "lower") or "lower"})
        return out

    def pending(self, limit: int = 3) -> list[dict]:
        rows = self.st.q("SELECT id FROM mistakes WHERE root!='' AND root_state='asked' ORDER BY at DESC LIMIT ?", (limit,))
        out = []
        for r in rows:
            v = self.view(r["id"])
            if v:
                out.append({"mistake_id": r["id"], **v})
        return out
