"""Cards that test the same fact (the same chapter uploaded twice, a worksheet and the notes it came from) merge into one,
just after midnight, while he sleeps. Code finds the pairs, the model confirms each pair and writes the one card, and code
refuses any merge that lost a keyword from either answer: in science a missing word is a wrong answer. The card he has
practised more is the one kept, with its schedule. The other is archived whole, so every merge can be undone."""
from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, timedelta

from ..clock import TZ
from .study import CARD_RULES, StudyError, new_id, now_iso, parse_json, sysfor

log = logging.getLogger(__name__)

STOP = set("""about above after again also among an and any are because been before being below between both but can
cannot could define describe does doing down during each either explain from give have having here how into its itself just
more most name none only other over same such state than that their them then there these they this those through under
until very what when where which while whom whose why will with would your""".split()) - {"same"}
SIMILAR = 0.5            # share of the keywords two cards have in common before the model is asked about them
NEAR = 0.92              # the same, by meaning, when embeddings are available
MAX_PAIRS = 40           # pairs asked about in one night
BATCH = 10               # pairs per model call
NIGHT_UNTIL = 5          # it runs on the first wake from midnight to 5 am, once a night

_TEX = re.compile(r"\\[a-zA-Z]+")
_TOKEN = re.compile(r"[a-z0-9][a-z0-9.+\-]*")


def keywords(text: str) -> set[str]:
    """The words an examiner would look for: anything with a digit (values, formulae), and every word of four letters or
    more that is not a small connecting word. Plurals count as their singular."""
    out = set()
    for t in _TOKEN.findall(_TEX.sub(" ", str(text or "")).lower()):
        t = t.rstrip(".+-")
        if not t:
            continue
        if any(ch.isdigit() for ch in t):
            out.add(t)
        elif len(t) >= 4 and t not in STOP:
            out.add(t[:-1] if len(t) > 4 and t.endswith("s") and not t.endswith("ss") else t)
    return out


def _jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def _cos(a, b) -> float:
    na = sum(x * x for x in a) ** 0.5
    nb = sum(x * x for x in b) ** 0.5
    return sum(x * y for x, y in zip(a, b)) / (na * nb) if na and nb else 0.0


PROMPT = ("Each PAIR below is two flashcards from his deck. For each, decide if they test the SAME fact with the same answer "
          "(worded differently is fine; a different fact, a different case or a different step is NOT the same). For a pair that "
          "is the same, write ONE card: one clear question, and an answer that keeps every keyword, name, value and unit from "
          "BOTH answers, word for word. " + "{rules}" + "\nReply with JSON only: "
          '{{"pairs": [{{"i": pair number, "same": true or false, "front": the one question, "back": the one answer}}]}}.\n\n')


class CardMerger:
    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store
        self.st.run("CREATE TABLE IF NOT EXISTS card_merges(id TEXT PRIMARY KEY, keeper_id TEXT, gone_id TEXT, keeper_before TEXT, "
                    "gone_row TEXT, at TEXT, undone INTEGER DEFAULT 0)")
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    # -- when
    def tick(self, now: datetime | None = None) -> bool:
        """Runs the merge on the first wake after midnight, once a night. True when it ran."""
        now = now or datetime.now(TZ)
        day = now.date().isoformat()
        if now.hour >= NIGHT_UNTIL or self.st._kv("merge:day") == day:
            return False
        self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("merge:day", day))
        try:
            got = self.run()
            log.info("night merge: %s cards merged", got["merged"])
        except Exception as e:                       # the type only: never a card's text in the log
            log.warning("night merge failed: %s", type(e).__name__)
        return True

    def start(self, every: float = 600.0) -> None:
        if self._thread and self._thread.is_alive():
            return

        def loop():
            while not self._stop.wait(every):
                self.tick()

        self._thread = threading.Thread(target=loop, daemon=True, name="card-merge")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    # -- what
    def _refused(self) -> set[str]:
        try:
            return set(json.loads(self.st._kv("merge:no") or "[]"))
        except ValueError:
            return set()

    def pairs(self) -> list[tuple[dict, dict]]:
        """The closest pairs in each subject, each card in one pair at most, none the model already said are different."""
        cards = self.st.q("SELECT * FROM cards WHERE state IN ('draft','approved') ORDER BY created")
        no = self._refused()
        keys = {c["id"]: keywords(c["front"] + " " + c["back"]) for c in cards}
        vecs = {}
        try:
            got = self.svc.ai.embed([c["front"] + "\n" + c["back"] for c in cards]) if cards else []
            vecs = {c["id"]: v for c, v in zip(cards, got)} if len(got) == len(cards) else {}
        except Exception:
            vecs = {}                                 # no embeddings tonight: the keyword match still finds re-uploads
        scored = []
        by_subject: dict = {}
        for c in cards:
            by_subject.setdefault(c["subject_id"], []).append(c)
        for group in by_subject.values():
            for i, a in enumerate(group):
                for b in group[i + 1:]:
                    if "|".join(sorted((a["id"], b["id"]))) in no:
                        continue
                    s = _jaccard(keys[a["id"]], keys[b["id"]])
                    if vecs and s < SIMILAR and _cos(vecs[a["id"]], vecs[b["id"]]) >= NEAR:
                        s = SIMILAR
                    if s >= SIMILAR:
                        scored.append((s, a, b))
        scored.sort(key=lambda x: -x[0])
        used, out = set(), []
        for _, a, b in scored:
            if a["id"] in used or b["id"] in used:
                continue
            used |= {a["id"], b["id"]}
            out.append((a, b))
            if len(out) >= MAX_PAIRS:
                break
        return out

    def run(self) -> dict:
        pairs = self.pairs()
        merged, refused = 0, self._refused()
        for at in range(0, len(pairs), BATCH):
            batch = pairs[at:at + BATCH]
            subj = self.st.one("SELECT name FROM subjects WHERE id=?", (batch[0][0]["subject_id"],))
            text = PROMPT.format(rules=CARD_RULES) + "\n".join(
                f"PAIR {i}:\nA. Q: {a['front']}\n   A: {a['back']}\nB. Q: {b['front']}\n   A: {b['back']}\n" for i, (a, b) in enumerate(batch))
            got = parse_json(self.svc.ai.generate(sysfor(subj["name"] if subj else ""), text))
            rows = got.get("pairs") if isinstance(got, dict) else None
            for r in rows if isinstance(rows, list) else []:
                if not isinstance(r, dict) or not isinstance(r.get("i"), int) or not 0 <= r["i"] < len(batch):
                    continue
                a, b = batch[r["i"]]
                key = "|".join(sorted((a["id"], b["id"])))
                if r.get("same") is not True:
                    refused.add(key)                  # asked once: never again
                    continue
                front, back = str(r.get("front") or "").strip(), str(r.get("back") or "").strip()
                need = keywords(a["back"]) | keywords(b["back"])
                if not front or not back or not need <= keywords(front + " " + back):
                    continue                          # a keyword went missing: both cards stay as they are
                self._merge(a, b, front, back)
                merged += 1
        self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("merge:no", json.dumps(sorted(refused))))
        return {"merged": merged, "asked": len(pairs)}

    def _merge(self, a: dict, b: dict, front: str, back: str):
        rank = lambda c: (c["reps"] or 0, c["state"] == "approved", -datetime.fromisoformat(c["created"]).timestamp() if c["created"] else 0)
        keep, gone = (a, b) if rank(a) >= rank(b) else (b, a)
        before = {k: keep[k] for k in ("front", "back", "image_id", "state")}
        state = "approved" if "approved" in (a["state"], b["state"]) else keep["state"]
        self.st.run("UPDATE cards SET front=?, back=?, image_id=?, state=? WHERE id=?",
                    (front[:1500], back[:3000], keep["image_id"] or gone["image_id"], state, keep["id"]))
        self.st.run("DELETE FROM cards WHERE id=?", (gone["id"],))      # its reviews stay, for an undo
        self.st.run("INSERT INTO card_merges(id, keeper_id, gone_id, keeper_before, gone_row, at) VALUES(?,?,?,?,?,?)",
                    (new_id("m"), keep["id"], gone["id"], json.dumps(before), json.dumps(dict(gone)), now_iso()))

    # -- what he sees
    def recent(self, days: int = 7) -> list[dict]:
        since = (datetime.now(TZ) - timedelta(days=days)).isoformat(timespec="seconds")
        out = []
        for m in self.st.q("SELECT * FROM card_merges WHERE undone=0 AND at>=? ORDER BY at DESC", (since,)):
            kept = self.st.one("SELECT id, front, back FROM cards WHERE id=?", (m["keeper_id"],))
            gone = json.loads(m["gone_row"])
            out.append({"id": m["id"], "at": m["at"], "kept": dict(kept) if kept else None,
                        "gone": {"front": gone.get("front", ""), "back": gone.get("back", "")}})
        return out

    def undo(self, mid: str) -> dict:
        m = self.st.one("SELECT * FROM card_merges WHERE id=? AND undone=0", (mid,))
        if not m:
            raise StudyError("that merge is already undone", 404)
        before, gone = json.loads(m["keeper_before"]), json.loads(m["gone_row"])
        self.st.run("UPDATE cards SET front=?, back=?, image_id=?, state=? WHERE id=?",
                    (before["front"], before["back"], before["image_id"], before["state"], m["keeper_id"]))
        cols = [r["name"] for r in self.st.q("PRAGMA table_info(cards)")]
        keep = [c for c in cols if c in gone]
        if not self.st.one("SELECT 1 FROM cards WHERE id=?", (gone["id"],)):
            self.st.run(f"INSERT INTO cards({','.join(keep)}) VALUES({','.join('?' * len(keep))})", tuple(gone[c] for c in keep))
        self.st.run("UPDATE card_merges SET undone=1 WHERE id=?", (mid,))
        refused = self._refused() | {"|".join(sorted((m["keeper_id"], m["gone_id"])))}     # he split them: never merge them again
        self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("merge:no", json.dumps(sorted(refused))))
        return {"ok": True}
