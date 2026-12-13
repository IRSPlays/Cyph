"""The fixed topic list: every subject's syllabus topics with a code and a level (lower or upper secondary).
The AI may only pick from this list; it never invents topics. A name that matches nothing goes to the subject's Unfiled topic."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).with_name("syllabus.json")
LEVELS = ("lower", "upper")


def subject_key(name: str) -> str:
    """The syllabus key for a subject name: "A-Math" and "amath" are one subject."""
    return str(name or "").strip().lower().replace("-", "").replace(" ", "")


@lru_cache(maxsize=1)
def _load() -> str:
    return PATH.read_text(encoding="utf-8")


def load() -> dict[str, list[dict]]:
    """{subject key: [{"code", "name", "level"}]}. A fresh copy each call; an unreadable file is an empty list, not a crash."""
    try:
        raw = json.loads(_load())
    except (OSError, ValueError):
        return {}
    out: dict[str, list[dict]] = {}
    for sub, rows in (raw.items() if isinstance(raw, dict) else ()):
        good = [{"code": str(r["code"]), "name": str(r["name"]), "level": r.get("level") if r.get("level") in LEVELS else "upper"}
                for r in (rows if isinstance(rows, list) else ()) if isinstance(r, dict) and r.get("code") and r.get("name")]
        if good:
            out[subject_key(sub)] = good
    return out
