"""Shared quiet-hours / school-hours helper for iPad notes, boards, and nudges."""
from __future__ import annotations

from datetime import datetime, time
import json

from .study import StudyStore

DEFAULT_SCHEDULE = {
    "enabled": True,
    "days": [0, 1, 2, 3, 4],  # Mon-Fri
    "start": "07:30",
    "end": "14:00",
}


def _parse_hhmm(s: str, fallback: time) -> time:
    try:
        hh, mm = (int(x) for x in str(s).strip().split(":", 1))
        return time(max(0, min(23, hh)), max(0, min(59, mm)))
    except Exception:
        return fallback


def quiet_schedule(store: StudyStore) -> dict:
    raw = store._kv("quiet_schedule")
    if not raw:
        return dict(DEFAULT_SCHEDULE)
    try:
        got = json.loads(raw)
        return {**DEFAULT_SCHEDULE, **(got if isinstance(got, dict) else {})}
    except Exception:
        return dict(DEFAULT_SCHEDULE)


def set_quiet_schedule(store: StudyStore, patch: dict) -> dict:
    cur = quiet_schedule(store)
    nxt = {**cur}
    if "enabled" in patch:
        nxt["enabled"] = bool(patch["enabled"])
    if isinstance(patch.get("days"), list):
        nxt["days"] = [int(d) for d in patch["days"] if 0 <= int(d) <= 6]
    if "start" in patch:
        nxt["start"] = str(patch["start"])[:5]
    if "end" in patch:
        nxt["end"] = str(patch["end"])[:5]
    store.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("quiet_schedule", json.dumps(nxt)))
    return nxt


def is_quiet(store: StudyStore, now: datetime | None = None) -> bool:
    """True when Cyph should stay quiet (during configured school hours or manual override)."""
    if store._kv("quiet_manual") == "1":
        return True
    sched = quiet_schedule(store)
    if not sched.get("enabled", True):
        return False
    dt = now or datetime.now()
    if dt.weekday() not in (sched.get("days") or []):
        return False
    t = dt.time().replace(second=0, microsecond=0)
    st = _parse_hhmm(sched.get("start", "07:30"), time(7, 30))
    en = _parse_hhmm(sched.get("end", "14:00"), time(14, 0))
    return st <= t < en
