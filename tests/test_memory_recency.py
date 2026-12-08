"""Memory entries know their age: when each was written (from changes.log), newer ones win a tie in retrieval, and the
prompt says how old a recent one is. Retrieval is on unless switched off."""
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.stdout.reconfigure(encoding="utf-8")

from cyph import memory_index as MI
from cyph.memory import MemoryStore
from cyph.memory_index import MemoryIndex

fails = 0


def check(cond, msg):
    global fails
    print(("ok:   " if cond else "FAIL: ") + msg)
    fails += 0 if cond else 1


NOW = datetime(2026, 12, 8, 18, 49)


def logged(st, text, when, action="add", fname="USER.md"):
    with open(st.root / "changes.log", "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": when.isoformat(timespec="seconds"), "source": "chat", "file": fname,
                            "action": action, "old": None, "new": text}) + "\n")


# ---- when each entry was written -----------------------------------------------------------------------------------
st = MemoryStore(Path(tempfile.mkdtemp()))
OLD = "Haziq's parents were hostile about the fursuit."
NEW = "Haziq's mom said she is okay with him and Danky."
UNKNOWN = "Haziq lives in Singapore."
st._write("user", [UNKNOWN] + [f"Haziq filler fact {w} {w}." for w in "abcdefgh"] + [OLD, NEW])
logged(st, OLD, NOW - timedelta(days=40))
logged(st, NEW, NOW - timedelta(hours=12))
logged(st, NEW + " old version", NOW - timedelta(days=90))
times = st.written_times()
check(abs(times[NEW] - (NOW - timedelta(hours=12)).timestamp()) < 1, "an entry's time comes from changes.log")
check(UNKNOWN not in times, "an entry never logged has no time")
st.apply([{"file": "user", "action": "add", "text": "Haziq got a new keyboard today."}])
check("Haziq got a new keyboard today." in st.written_times(), "a new entry is seen without a restart")

# ---- the prompt says how old a recent entry is ----------------------------------------------------------------------
snap = st.snapshot(budget="deep", now=NOW)
check(f"{NEW} (noted 12h ago)" in snap, "a recent entry says how old it is")
check(f"{OLD} (noted" not in snap, "an entry older than two weeks carries no note")
check(f"{UNKNOWN} (noted" not in snap, "an entry of unknown age carries no note")

# ---- newer wins a tie in retrieval ----------------------------------------------------------------------------------
UNIT = [1.0, 0, 0, 0, 0, 0, 0, 0]


class Emb:
    model = "fake"

    def __call__(self, texts, kind):
        return [list(UNIT) if ("mom" in t or "parents" in t or "family" in t) else [0, 1.0, 0, 0, 0, 0, 0, 0]
                for t in texts]


st2 = MemoryStore(Path(tempfile.mkdtemp()))
A = "Haziq's parents were angry about the fursuit and his family argued."
B = "Haziq's mom accepted the fursuit and his family is calm now."
st2._write("user", [f"Haziq core fact {i}." for i in range(6)] + [A, B] + [f"Haziq later fact {i}." for i in range(2)])
logged(st2, A, NOW - timedelta(days=60))
logged(st2, B, NOW - timedelta(hours=3))
idx = MemoryIndex(st2, Emb())
got = idx.retrieve("how is my family about it", budget=len(B) + 5, now=NOW.timestamp())
check(got is not None and B in got["user"] and A not in got["user"], f"the newer of two equal matches is chosen: {got and got['user']}")
st2._write("user", [f"Haziq core fact {i}." for i in range(6)] + [B, A] + [f"Haziq later fact {i}." for i in range(2)])
got = idx.retrieve("how is my family about it", budget=len(B) + 5, now=NOW.timestamp())
check(got is not None and B in got["user"], "...whatever the file order")

# ---- retrieval is on unless switched off ----------------------------------------------------------------------------
os.environ.pop("CYPH_MEMORY_RETRIEVAL", None)
check(MI.retrieval_mode() == "on", "retrieval is on by default")
os.environ["CYPH_MEMORY_RETRIEVAL"] = "shadow"
check(MI.retrieval_mode() == "shadow", "it can still be set to shadow")
os.environ.pop("CYPH_MEMORY_RETRIEVAL", None)

print(f"\n{'all passed' if not fails else str(fails) + ' FAILED'}")
sys.exit(1 if fails else 0)
