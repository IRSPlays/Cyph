"""Topic mastery: one model for every screen.

score = 60% marked work + 40% FSRS recall (either alone when only one exists). Marked work is the weighted mean of the last 12
marked attempts, each weighted by its kind and halved every 30 days; hints take 15% off. Self-report (debrief, lesson checks,
plan self-checks, paragraph self-ticks) is not a MARKED kind, so it never moves mastery. No extra "untouched" decay: FSRS recall
already falls as time passes.
"""
from __future__ import annotations

from datetime import date

MARKED = {"quick": 0.5, "full": 1.0, "worked": 1.0, "structured": 1.0, "sbq": 1.0, "essay": 1.0, "paper": 1.0, "teacher": 4.0}
HALF_LIFE = 30.0
LAST = 12


def label_for(score: int | None) -> str:
    if score is None:
        return "new"
    return "weak" if score < 45 else "okay" if score < 72 else "solid"


def _age(iso, on: date) -> float:
    try:
        return max(0.0, (on - date.fromisoformat(str(iso)[:10])).days)
    except ValueError:
        return 0.0


def _marked(st, tid: str, on: date) -> float | None:
    kinds = tuple(MARKED)
    rows = st.q(f"SELECT score, max, hints, kind, at FROM attempts WHERE topic_id=? AND max>0 AND kind IN ({','.join('?' * len(kinds))}) "
                f"ORDER BY at DESC LIMIT {LAST}", (tid, *kinds))
    num = den = 0.0
    for a in rows:
        w = MARKED[a["kind"]] * 0.5 ** (_age(a["at"], on) / HALF_LIFE)
        num += w * min(1.0, a["score"] / a["max"]) * (0.85 if a["hints"] else 1.0)
        den += w
    return num / den if den else None


def _recall(st, tid: str, on: date) -> float | None:
    cards = st.q("SELECT * FROM cards WHERE topic_id=? AND state='approved' AND stability IS NOT NULL AND last_review IS NOT NULL", (tid,))
    vals = [r for r in (st.recall(c, on) for c in cards) if r is not None]
    return sum(vals) / len(vals) if vals else None


def topic_mastery(st, tid: str, on: date | None = None) -> dict:
    from cyph.core.study import today
    on = on or today()
    marked, recall = _marked(st, tid, on), _recall(st, tid, on)
    have = [(w, v) for w, v in ((0.6, marked), (0.4, recall)) if v is not None]
    score = round(100 * sum(w * v for w, v in have) / sum(w for w, _ in have)) if have else None
    return {"score": score, "label": label_for(score), "recall": recall, "marked": marked}
