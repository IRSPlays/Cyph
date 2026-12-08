"""A sense of time for the models: the current date, time and how long since Haziq last spoke.

The line is attached to the newest user message of each request (never stored in the history), so the
cached system prompt and the earlier conversation stay identical and the model server can reuse them.
"""
from __future__ import annotations

import copy
import re
import time
from datetime import datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("Asia/Singapore")
except Exception:                                   # no tz database on this machine: Singapore is a fixed UTC+8
    TZ = timezone(timedelta(hours=8), "SGT")

TIME_RULE = """You are given the current date and time with every message, in square brackets at its start.
Trust it; never guess the date or the time of day. Work out "today", "tomorrow", "in two days" and how long
ago something was from it, and say times the way a person would. Do not read the bracket aloud.
Never open a reply with the date or the time, and only mention them when he asks or they matter to the answer.
His earlier messages start with when he sent them in round brackets, e.g. "(3:34am, 15h ago)", and a long pause is
marked "— 11 hours later —". Use them to know what is old: something from hours ago is over or has moved on unless he
brings it up again, so do not keep comforting or congratulating him about it. Never write these marks yourself.
Answer his newest message; do not re-tell what you already said in earlier replies."""


# a reply that opens with the time, e.g. "4:13 PM on Monday, December 7th, 2026." (copied from the bracket); once
# a few are in the history the model copies them, so they are taken out of what is stored and of what it is shown
_DAY = r"(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day"
_LEAD = re.compile(
    r"(?:It'?s |It is )?\d{1,2}[:.]\d\d\s*(?:[AaPp]\.?[Mm]\.?)?"         # the clock time
    r"(?=[^.!?\n]{0,60}(?:" + _DAY + r"|\b20\d\d\b))"                     # ...with a weekday or a year after it
    r"[^.!?\n]{0,60}[.!]?[ \t]*")
# where such a sentence may sit: the very start, after a mood tag, or after one short opening line ("Good morning, Cypher.")
_TAG = re.compile(r"\s*(?:\[[a-z_]+\]\s*)?")
_GREETING = re.compile(r"[^.!?\n\[]{1,40}[.!?][ \t]+")


# the marks context.timeline puts on his messages ("— 4 hours later — (7:06am, 12h ago) "), if a reply copies them
_MARK = re.compile(r"(?:—[^—\n]{1,30}—\s*)?\((?:yesterday |[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} )?\d{1,2}:\d\d[ap]m, "
                   r"[^)\n]{1,20}\)[ \t]*")


def unstamp(text: str) -> str:
    """text without a time-and-date sentence at its start (or after its mood tag / opening greeting)."""
    if not text:
        return text
    tag_end = _TAG.match(text).end()
    mark = _MARK.match(text, tag_end)
    if mark:
        text = text[:tag_end] + text[mark.end():]
    g = _GREETING.match(text, tag_end)
    for start in [tag_end] + ([g.end()] if g else []):
        m = _LEAD.match(text, start)
        if m:
            before, after = text[:start], text[m.end():]
            if not before[tag_end:].strip():          # nothing but the tag before it: drop the blank line it leaves too
                after = after.lstrip()
            return (before + after).rstrip() or text
    return text


def now_local(epoch: float | None = None) -> datetime:
    return datetime.fromtimestamp(time.time() if epoch is None else epoch, TZ)


def ago(seconds: float) -> str:
    s = int(seconds)
    if s < 90:
        return "a moment"
    if s < 3600:
        return f"{round(s / 60)} minutes"
    if s < 86400:
        h = s / 3600
        return f"{h:.0f} hour{'s' if round(h) != 1 else ''}" if h >= 1.5 else "about an hour"
    d = round(s / 86400)
    return f"{d} day{'s' if d != 1 else ''}"


def describe(epoch: float | None = None, prev: float | None = None) -> str:
    n = now_local(epoch)
    out = f"{n:%A} {n.day} {n:%B %Y}, {n.hour % 12 or 12}:{n:%M} {'am' if n.hour < 12 else 'pm'} Singapore time"
    if prev:
        gap = (epoch if epoch is not None else time.time()) - prev
        if gap >= 120:
            out += f"; his last message was {ago(gap)} ago"
    return out


def stamp(messages: list[dict], epoch: float | None = None, prev: float | None = None) -> list[dict]:
    """A copy of messages whose newest user message starts with the time. The originals are untouched."""
    out = list(messages)
    for i in range(len(out) - 1, -1, -1):
        if out[i].get("role") != "user":
            continue
        m = copy.copy(out[i])
        tag = f"[{describe(epoch, prev)}] "
        c = m.get("content")
        if isinstance(c, str):
            m["content"] = tag + c
        elif isinstance(c, list):
            parts = [dict(p) for p in c]
            for p in parts:
                if p.get("type") == "text":
                    p["text"] = tag + p.get("text", "")
                    break
            else:
                parts.insert(0, {"type": "text", "text": tag.strip()})
            m["content"] = parts
        out[i] = m
        break
    return out
