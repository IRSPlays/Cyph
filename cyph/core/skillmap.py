"""The skill map (spec 3.6): a small, hand-made list of Math and A-Math skills and the Physics, Chem and A-Math topics that
use them. A dissected mistake whose skill matches one of these may really be a gap in that earlier skill. The AI never adds
a skill or a link: everything lives in skillmap.json, and the model may only pick among skills code has already matched.
"""
from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path

log = logging.getLogger("cyph.study")

PATH = Path(__file__).with_name("skillmap.json")
ROOT_STATES = ("", "asked", "confirmed", "cleared", "skipped")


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
