"""What the chat model is shown of the conversation itself (the last HISTORY_MSGS messages).

Two problems this fixes, both seen on 2026-12-08:

- **No sense of what is old.** Only the newest message carried the time, so a crisis at 3am and a photo at 6pm read as
  one flat moment, and at 6pm he was still being comforted about 3am. `timeline` puts the time and age on each of HIS
  older messages and marks long gaps ("— 11 hours later —"). Cyph's own replies get no stamp: a model copies what is in
  its own turns, and it would start opening replies with times again (see clock.unstamp).
- **Cyph reading himself.** His replies are most of the window (87% of it that evening), and a model copies what fills
  its context: one apology line was in 17 of 30 replies. `quiet_echo` shows each sentence of his only once (his newest
  saying of it) and cuts his older replies short, so his own habits stop outweighing what Haziq actually said.
"""
from __future__ import annotations

import re

from .clock import now_local

GAP_S = 2 * 3600            # a pause this long between two messages is marked
KEEP_FULL = 4               # Cyph's newest replies shown whole
TRIM = 220                  # characters of an older reply of his
_SENT = re.compile(r"(?<=[.!?…])\s+")
_NORM = re.compile(r"[^a-z0-9]+")
MIN_SAME = 12               # sentences shorter than this ("Bro.", "Haha.") may repeat


def _clock(t: float) -> str:
    n = now_local(t)
    return f"{n.hour % 12 or 12}:{n:%M}{'am' if n.hour < 12 else 'pm'}"


def _age(s: float) -> str:
    if s < 120:
        return "just now"
    if s < 3600:
        return f"{round(s / 60)}m ago"
    if s < 2 * 86400:
        return f"{round(s / 3600)}h ago"
    return f"{round(s / 86400)} days ago"


def _gap(s: float) -> str:
    if s < 36 * 3600:
        h = round(s / 3600)
        return f"{h} hours later"
    return f"{round(s / 86400)} days later"


def when(t: float, now: float) -> str:
    """'3:34am, 15h ago', 'yesterday 10:13pm, 21h ago', 'Sat 5 Dec 9:00pm, 3 days ago'."""
    d, today = now_local(t).date(), now_local(now).date()
    day = "" if d == today else "yesterday " if (today - d).days == 1 else f"{now_local(t):%a} {d.day} {now_local(t):%b} "
    return f"{day}{_clock(t)}, {_age(now - t)}"


def _prefix(content, tag: str):
    if isinstance(content, str):
        return tag + content
    if isinstance(content, list):
        parts = [dict(p) for p in content]
        for p in parts:
            if p.get("type") == "text":
                p["text"] = tag + p.get("text", "")
                return parts
        return [{"type": "text", "text": tag.strip()}] + parts
    return content


def timeline(history: list[dict], now: float) -> list[dict]:
    """A copy without the "t" field, where each of his messages but the newest starts with when he sent it, and a
    message after a long pause says how long it was. The newest message is left for clock.stamp."""
    out, prev = [], None
    last = len(history) - 1
    for i, m in enumerate(history):
        t = m.get("t")
        msg = {k: v for k, v in m.items() if k != "t"}
        if t is not None and m.get("role") == "user" and i != last:
            tag = f"({when(float(t), now)}) "
            if prev is not None and float(t) - prev >= GAP_S:
                tag = f"— {_gap(float(t) - prev)} — " + tag
            msg["content"] = _prefix(msg.get("content"), tag)
        if t is not None:
            prev = float(t)
        out.append(msg)
    return out


def _paragraphs(text: str) -> list[list[str]]:
    return [[s for s in _SENT.split(p.strip()) if s] for p in re.split(r"\n\s*\n", text) if p.strip()]


def _join(paras: list[list[str]]) -> str:
    return "\n\n".join(" ".join(p) for p in paras if p)


def _cut(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    flat = [s for p in _paragraphs(text) for s in p]
    got = ""
    for s in flat:
        nxt = (got + " " + s).strip()
        if len(nxt) > limit - 1:
            break
        got = nxt
    return got or text[:limit].rsplit(" ", 1)[0].rstrip(" ,;:")          # no "…": he copies it and stops early


# "Tuesday 2:46pm, " / "7:50am on Tuesday, " inside his replies: the time-announcing habit, which he copies from himself
_DAY = r"(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day"
_TIME = r"\d{1,2}(?::\d\d)?\s?[ap]\.?m\.?"
_ANNOUNCE = re.compile(rf"\b(?:{_DAY},? {_TIME}|{_TIME} on {_DAY})(?:,? (?=[A-Za-z]))?", re.I)


def unannounce(text: str) -> str:
    """Cyph's reply without "Tuesday 2:46pm, "-style time announcements (a sentence left empty goes too)."""
    t, n = _ANNOUNCE.subn("", text)
    if not n:
        return text                                   # untouched: his casual lowercase stays as he wrote it
    t = re.sub(r"(^|[.!?]\s+|\n)[,\s]*([a-z])", lambda m: m.group(1) + m.group(2).upper(), t)
    t = re.sub(r"(^|\n)\s*[,.]\s*", r"\1", t)
    return re.sub(r"[ \t]{2,}", " ", t).strip()


_COPIED_DOTS = re.compile(r"(?<=[.!?])\s*(?:…|\.\.\.)\s*$")


def drop_dots(text: str) -> str:
    """Cyph's reply without "…" after a finished sentence (copied from shortened history). "hmm…" stays."""
    return _COPIED_DOTS.sub("", text)


def quiet_echo(history: list[dict], keep_full: int = KEEP_FULL, trim: int = TRIM) -> list[dict]:
    """A copy where a sentence Cyph said in several replies stays only in the newest of them, and his replies older than
    the newest `keep_full` are cut to about `trim` characters. His messages are never touched; nothing is removed, so the
    turns still alternate."""
    out = [dict(m) for m in history]
    mine = [i for i, m in enumerate(out) if m.get("role") == "assistant" and isinstance(m.get("content"), str)]
    for i in mine:
        out[i]["content"] = unannounce(out[i]["content"]) or out[i]["content"]
    seen: set[str] = set()
    for i in reversed(mine):                                     # newest first: the newest saying of a line is kept
        paras = []
        for p in _paragraphs(out[i]["content"]):
            keep = []
            for s in p:
                key = _NORM.sub(" ", s.lower()).strip()
                if len(key) >= MIN_SAME and key in seen:
                    continue
                if len(key) >= MIN_SAME:
                    seen.add(key)
                keep.append(s)
            paras.append(keep)
        text = _join(paras)
        out[i]["content"] = text or "Mm."
    for i in mine[:-keep_full] if keep_full else mine:
        out[i]["content"] = _cut(out[i]["content"], trim)
    return out
