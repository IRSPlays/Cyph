"""Today's cards: one list for the missions, the Cards tab and every count on every device.

Reviews are mixed across chapters and spread evenly through the day, with new cards between them from the start (his choice,
17 Dec 2026). New cards come in small groups from one chapter at a time, a few chapters a day, and a
chapter is finished before the next one starts. The day has a size, so new cards drop when reviews pile up. A card he gets wrong
comes back a few cards later. Exact duplicates are never handed out as new.

The list is worked out, never stored: cards first seen today still count as today's picks, so it holds still while he works through it
and is the same on the iPad, the phone and the PC."""

from __future__ import annotations

import re
from datetime import date, timedelta

DAY_CARDS = 85                 # cards shown in a day, repeats included: about 30 minutes
NEW_LIMIT = 35                 # never-seen cards a day at most (his choice, 17 Dec 2026; was 25)
LOWER_NEW_LIMIT = 5            # of which lower secondary at most
REVIEW_COST, NEW_COST = 1.25, 1.5     # showings per card, with the repeats of the ones he gets wrong
BLOCK = 5                      # new cards from one chapter in a row
CHAPTERS = 3                   # chapters new cards come from at once
PER_SUBJECT = 2                # of which one subject at most
RELEARN_GAP = 5                # other cards before a wrong one comes back
AFTER_WRONG = 2                # days until it returns once he got it right the same day
STUCK_DAYS = 4                 # wrong on this many different days: stop repeating it, help instead


def new_allowance(reviews: int) -> int:
    """New cards that still fit today beside this many reviews."""
    return max(0, min(NEW_LIMIT, int((DAY_CARDS - REVIEW_COST * reviews) / NEW_COST)))


def same_question(card: dict) -> tuple:
    """Two cards with this key ask the very same thing. Signs count: x + 1 is not x - 1."""
    front = re.sub(r"\s+", " ", card["front"]).strip().casefold().rstrip("?.!: ")
    return card["subject_id"], front, card["image_id"] or ""


def mixed(cards: list[dict], last_seen: dict) -> list[dict]:
    """One card from each chapter in turn, starting with the chapter he saw longest ago today."""
    groups: dict = {}
    for c in cards:
        groups.setdefault(c["topic_id"] or "", []).append(c)
    queues = [groups[k] for k in sorted(groups, key=lambda k: last_seen.get(k, 0))]       # a stable sort: unseen ones keep their order
    out = []
    while queues:
        out += [q.pop(0) for q in queues]
        queues = [q for q in queues if q]
    return out


def spread(reviews: list[dict], fresh: list[dict]) -> list[dict]:
    """Reviews spread evenly through the new cards, each list keeping its own order: whichever is further behind goes next."""
    out, i, j = [], 0, 0
    while i < len(reviews) or j < len(fresh):
        if j >= len(fresh) or (i < len(reviews) and i * len(fresh) <= j * len(reviews)):
            out.append(reviews[i])
            i += 1
        else:
            out.append(fresh[j])
            j += 1
    return out


class Daily:
    def __init__(self, store):
        self.st = store
        self.st.run("CREATE TABLE IF NOT EXISTS stuck_cards(card_id TEXT PRIMARY KEY, at TEXT, help TEXT DEFAULT '', resolved TEXT DEFAULT '')")

    @staticmethod
    def _on(on) -> date:
        from .study import today
        return on or today()

    # ---- wrong cards
    def wrong_on(self, cid: str, on: date) -> bool:
        return bool(self.st.one("SELECT 1 FROM reviews WHERE card_id=? AND rating=1 AND substr(at,1,10)=?", (cid, on.isoformat())))

    def mark_if_stuck(self, cid: str, at: str) -> bool:
        """Called after a wrong answer: True when the card has now failed on STUCK_DAYS different days since it was last helped."""
        row = self.st.one("SELECT resolved FROM stuck_cards WHERE card_id=?", (cid,))
        days = self.st.one("SELECT COUNT(DISTINCT substr(at,1,10)) n FROM reviews WHERE card_id=? AND rating=1 AND at>?",
                           (cid, row["resolved"] if row else ""))["n"]
        if days < STUCK_DAYS:
            return False
        self.st.run("INSERT OR REPLACE INTO stuck_cards(card_id, at, help, resolved) VALUES(?,?,'','')", (cid, at))
        return True

    def is_stuck(self, cid: str) -> bool:
        return bool(self.st.one("SELECT 1 FROM stuck_cards WHERE card_id=? AND resolved=''", (cid,)))

    # ---- tests coming up
    def _tests(self, on: date) -> list[dict]:
        lo, hi = on.isoformat(), (on + timedelta(days=7)).isoformat()
        return [t for t in self.st.tests() if lo <= t["date"] <= hi]

    # ---- what is due
    def due(self, subject_id=None, on: date | None = None) -> list[dict]:
        """Every answered card that is due, plus cards a test within 7 days pulls in (their predicted recall on the test day is under
        target). Upper secondary first, then pulled-in cards, then lowest recall. Nothing here writes a due date."""
        on = self._on(on)
        day = on.isoformat()
        stuck = {r["card_id"] for r in self.st.q("SELECT card_id FROM stuck_cards WHERE resolved=''")}
        rows = [c for c in self.st.due(subject_id, 100000, on) if c.get("last_review") and c["id"] not in stuck]
        seen, pulled = {c["id"] for c in rows} | stuck, set()
        for t in self._tests(on):
            if subject_id and t["subject_id"] != subject_id:
                continue
            for c in self.st.q("SELECT c.*, tp.name AS topic FROM cards c LEFT JOIN topics tp ON tp.id=c.topic_id WHERE c.state='approved' "
                               "AND c.subject_id=? AND c.due>? AND c.last_review<?", (t["subject_id"], day, day)):      # answered today: it has had its turn
                if c["id"] in seen:
                    continue
                r = self.st.recall(c, date.fromisoformat(t["date"]))
                if r is not None and r < self.st.retention(c):
                    rows.append(c)
                    seen.add(c["id"])
                    pulled.add(c["id"])
        level = {r["id"]: r["level"] for r in self.st.q("SELECT id, level FROM topics")}
        rows.sort(key=lambda c: (level.get(c["topic_id"]) == "lower", c["id"] not in pulled, self.st.recall(c, on) or 0.0))
        return rows

    # ---- what is new
    def _chapters(self, on: date) -> list[list[dict]]:
        """The never-seen cards as chapters, in the order he should meet them. Cards first seen today are still in there."""
        day = on.isoformat()
        first = {r["card_id"]: r["d"] for r in self.st.q("SELECT card_id, MIN(substr(at,1,10)) d FROM reviews GROUP BY card_id")}
        rows = self.st.q("SELECT c.*, t.name AS topic, t.level AS level, t.code AS code, t.rowid AS place FROM cards c "
                         "LEFT JOIN topics t ON t.id=c.topic_id WHERE c.state='approved' ORDER BY c.created, c.rowid")
        started, seen_questions, groups = set(), set(), {}
        for c in rows:                                   # an answered card speaks for its copies
            c["chapter"] = c["topic_id"] if c["topic_id"] and c["code"] != "unfiled" else f"{c['subject_id']}:{c['source_id'] or ''}"
            c["first"] = first.get(c["id"]) or (c["last_review"] or "")
            if c["first"] and c["first"] < day:
                started.add(c["chapter"])
                seen_questions.add(same_question(c))
        for c in sorted(rows, key=lambda c: not c["first"]):       # of two copies, the one he answered today is the one that counts
            if c["first"] and c["first"] < day:
                continue
            k = same_question(c)
            if k not in seen_questions:
                seen_questions.add(k)
                c["keep"] = True
        for c in rows:
            if c.get("keep"):
                groups.setdefault(c["chapter"], []).append(c)
        tested = {}
        for t in self._tests(on):
            names = {str(n).casefold() for n in t.get("topics") or []}
            for k, g in groups.items():
                if g[0]["subject_id"] == t["subject_id"] and (not names or str(g[0]["topic"] or "").casefold() in names):
                    tested[k] = min(tested.get(k, t["date"]), t["date"])
        def rank(k):
            c = groups[k][0]
            return (c["level"] == "lower", tested.get(k, "9999"), k not in started, c["code"] == "unfiled" or not c["topic_id"], c["place"] or 0)
        order = sorted(groups, key=rank)                 # test soon, then begun, then the syllabus order; what has no topic goes last
        by_subject: dict = {}
        for k in order:
            by_subject.setdefault(groups[k][0]["subject_id"], []).append(groups[k])
        out, queues = [], list(by_subject.values())      # the subjects take turns
        while queues:
            out += [q.pop(0) for q in queues]
            queues = [q for q in queues if q]
        return out

    def _picks(self, n: int, on: date) -> list[dict]:
        """The n new cards of the day in order: BLOCK from one chapter, then the next of the chapters that are open."""
        waiting, active, out, lower = self._chapters(on), [], [], 0
        while len(out) < n:
            while len(active) < CHAPTERS:
                subj = [g[0]["subject_id"] for g in active]
                nxt = next((g for g in waiting if subj.count(g[0]["subject_id"]) < PER_SUBJECT), None)
                if nxt is None:
                    break
                waiting.remove(nxt)
                active.append(list(nxt))
            if not active:
                break
            g = active.pop(0)
            take = min(BLOCK, n - len(out))
            if g[0]["level"] == "lower":
                take = min(take, LOWER_NEW_LIMIT - lower)
                if take <= 0:
                    continue
                take = min(take, len(g))
                lower += take
            out += g[:take]
            if g[take:]:
                active.append(g[take:])
        return out

    # ---- the list
    def _day(self, on: date) -> dict:
        day = on.isoformat()
        due = self.due(None, on)
        again = [c for c in due if c["last_review"] == day]          # got wrong today and not right yet
        waiting = [c for c in due if c["last_review"] != day]
        log = self.st.q("SELECT r.id, r.card_id, r.rating, c.topic_id FROM reviews r LEFT JOIN cards c ON c.id=r.card_id WHERE substr(r.at,1,10)=? ORDER BY r.id", (day,))
        done = {r["card_id"] for r in log}
        firsts = {r["card_id"] for r in self.st.q("SELECT card_id FROM reviews GROUP BY card_id HAVING MIN(substr(at,1,10))=?", (day,))}
        reviewed = len(done - firsts)
        room = max(0, int(DAY_CARDS / REVIEW_COST) - reviewed)
        reviews = mixed(waiting[:room], {r["topic_id"] or "": r["id"] for r in log})
        allowed = new_allowance(reviewed + len(reviews))
        fresh = [c for c in self._picks(allowed, on) if c["id"] not in done]
        fresh = fresh[:max(0, allowed - len(firsts))]                # new cards he met another way (a topic drill) count too
        out = spread(reviews, fresh)
        since = {}
        for i, r in enumerate(log):
            if r["rating"] == 1:
                since[r["card_id"]] = len(log) - 1 - i               # cards answered since he got it wrong
        for c in sorted(again, key=lambda c: -since.get(c["id"], RELEARN_GAP)):
            out.insert(max(0, RELEARN_GAP - since.get(c["id"], RELEARN_GAP)), c)
        return {"cards": out, "new": fresh, "allowed": allowed, "done": len(done - {c["id"] for c in again}), "later": max(0, len(waiting) - len(reviews))}

    def cards(self, subject_id=None, on: date | None = None) -> list[dict]:
        """What is left of today, in order. A subject is its part of the same list."""
        return [c for c in self._day(self._on(on))["cards"] if not subject_id or c["subject_id"] == subject_id]

    def new_cards(self, on: date | None = None) -> list[dict]:
        return self._day(self._on(on))["new"]

    def counts(self, on: date | None = None) -> dict:
        d = self._day(self._on(on))
        return {"today_left": len(d["cards"]), "today_done": d["done"], "new_left": len(d["new"]), "new_limit": d["allowed"], "later": d["later"]}
