"""FSRS-5 spaced-repetition scheduler. Pure Python, no numpy.

State per card is (stability S in days, difficulty D in 1..10). A rating is
1 Again, 2 Hard, 3 Good, 4 Easy.
"""

from __future__ import annotations

import math
from datetime import datetime

from cyph.clock import TZ

W5 = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
      1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621]
DECAY = -0.5
FACTOR = 19 / 81
MIN_S = 0.01
MAX_INTERVAL = 36500
MIN_FIT_REVIEWS = 1000


def retrievability(elapsed_days: float, s: float) -> float:
    return (1 + FACTOR * elapsed_days / s) ** DECAY


def _clamp_d(d: float) -> float:
    return min(10.0, max(1.0, d))


def init(rating: int, w=W5) -> tuple[float, float]:
    s = max(MIN_S, w[rating - 1])
    d = _clamp_d(w[4] - math.exp(w[5] * (rating - 1)) + 1)
    return s, d


def step(s, d, elapsed_days: float, rating: int, w=W5) -> tuple[float, float]:
    if s is None or d is None:
        return init(rating, w)
    r = retrievability(max(0.0, elapsed_days), s)
    d1 = d + (-w[6] * (rating - 3)) * (10 - d) / 9
    d0_easy = w[4] - math.exp(w[5] * 3) + 1
    new_d = _clamp_d(w[7] * d0_easy + (1 - w[7]) * d1)
    if elapsed_days < 1:
        new_s = s * math.exp(w[17] * (rating - 3 + w[18]))
    elif rating == 1:
        forget = w[11] * d ** -w[12] * ((s + 1) ** w[13] - 1) * math.exp(w[14] * (1 - r))
        new_s = min(s, forget)
    else:
        gain = math.exp(w[8]) * (11 - d) * s ** -w[9] * (math.exp(w[10] * (1 - r)) - 1)
        if rating == 2:
            gain *= w[15]
        elif rating == 4:
            gain *= w[16]
        new_s = s * (1 + gain)
    return max(MIN_S, new_s), new_d


def interval(s: float, retention: float = 0.9) -> int:
    days = round(s / FACTOR * (retention ** (1 / DECAY) - 1))
    return min(MAX_INTERVAL, max(1, days))


def _local(iso: str) -> datetime:
    t = datetime.fromisoformat(iso)
    return t.replace(tzinfo=TZ) if t.tzinfo is None else t.astimezone(TZ)


def _gaps(history):
    """[(whole local days since the previous review, rating)], first review has gap None."""
    out, prev = [], None
    for iso, rating in history:
        day = _local(iso).date()
        out.append((None if prev is None else (day - prev).days, rating))
        prev = day
    return out


def replay(history, w=W5):
    """Rebuild a card's FSRS state from (iso_datetime, rating) pairs, oldest first."""
    if not history:
        return None
    s = d = None
    lapses = 0
    for i, (gap, rating) in enumerate(_gaps(history)):
        s, d = step(s, d, gap or 0, rating, w)
        if i and rating == 1:
            lapses += 1
    return {"stability": s, "difficulty": d,
            "last_review": _local(history[-1][0]).date().isoformat(),
            "reps": len(history), "lapses": lapses}


def _loss(seqs, w) -> float:
    total, n = 0.0, 0
    try:
        for seq in seqs:
            s = d = None
            for gap, rating in seq:
                if s is not None and gap >= 1:
                    p = min(1 - 1e-6, max(1e-6, retrievability(gap, s)))
                    total -= math.log(p if rating > 1 else 1 - p)
                    n += 1
                s, d = step(s, d, gap, rating, w)
    except (OverflowError, ValueError, ZeroDivisionError):
        return math.inf
    return total / n if n else math.inf


def _valid(w) -> bool:
    return all(x > 0.001 for x in w) and 0 <= w[7] <= 1 and 0 <= w[9] <= 1


def fit(cards, w=W5) -> list[float]:
    """Tune the 19 parameters to this learner's reviews by coordinate search."""
    if sum(len(c) for c in cards) < MIN_FIT_REVIEWS:
        return w
    seqs = [[(g or 0, r) for g, r in _gaps(c)] for c in cards if c]
    best = list(w)
    best_loss = _loss(seqs, best)
    if math.isinf(best_loss):
        return w
    for _ in range(3):
        for i in range(len(best)):
            for mode, amount in (("mul", 0.2), ("add", 0.1), ("add", 0.05)):
                for sign in (1, -1):
                    cand = list(best)
                    cand[i] = best[i] * (1 + sign * amount) if mode == "mul" else best[i] + sign * amount
                    if not _valid(cand):
                        continue
                    loss = _loss(seqs, cand)
                    if loss < best_loss:
                        best, best_loss = cand, loss
    return best
