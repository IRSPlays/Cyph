"""The mistake notebook (spec 3.5): his counted mistakes grouped into cross-subject patterns, each with an 8-week trend.

Only confirmed and fixed mistakes count anywhere: an open picture mistake waits for him to say Cyph read it right.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta

from ..clock import TZ
from .dissect import COUNTED, ETYPES

WEEKS = 8
RECENT_DAYS = 14            # no counted mistake in this many days: the pattern is fading


class Mistakes:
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
                "drill": {"state": "none", "id": None},
            })
        out.sort(key=lambda x: (x["last"]), reverse=True)
        out.sort(key=lambda x: x["recent"], reverse=True)
        out.sort(key=lambda x: x["trend"] != "still")
        return out
