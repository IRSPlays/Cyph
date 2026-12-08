"""Memory knows what is old: daily notes in the prompt carry their age, and the curator writes rules as rules, never
what Cyph said, and no daily line that is already there."""
import json
import os
import sys
import tempfile
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.stdout.reconfigure(encoding="utf-8")

from cyph import memory as M

fails = 0


def check(cond, msg):
    global fails
    print(("ok:   " if cond else "FAIL: ") + msg)
    fails += 0 if cond else 1


root = Path(tempfile.mkdtemp())
store = M.MemoryStore(root)
(root / "daily").mkdir(exist_ok=True)
(root / "daily" / "2026-12-08.md").write_text("- 03:39 Haziq had a fight with his mom.\n- 07:06 His mom is okay with it now.\n",
                                              encoding="utf-8")
(root / "daily" / "2026-12-07.md").write_text("- 22:13 Haziq was angry at his family.\n", encoding="utf-8")
now = datetime(2026, 12, 8, 18, 49)
snap = store.snapshot(today=date(2026, 12, 8), now=now)
check("- 03:39 (15h ago) Haziq had a fight" in snap, "today's lines say how long ago they were")
check("- 07:06 (12h ago) His mom is okay" in snap, "...each of them")
check("- 22:13 (21h ago) Haziq was angry" in snap, "yesterday's lines too")
check("Yesterday" in snap and "Earlier today" in snap, "the day headings stay")
odd = M.MemoryStore(Path(tempfile.mkdtemp()))
(odd.root / "daily").mkdir(exist_ok=True)
(odd.root / "daily" / "2026-12-08.md").write_text("a line with no time\n", encoding="utf-8")
check("a line with no time" in odd.snapshot(today=date(2026, 12, 8), now=now), "a line without a time is kept as it is")

# ---- the curator --------------------------------------------------------------------------------------------------
check("never what Cyph" in M.RULES.lower() or "never record what cyph" in M.RULES.lower(), "rules: never record Cyph")
check("standing rule" in M.RULES.lower(), "rules: how he wants Cyph to behave is written as a standing rule")

seen = {}


def fake(prompt):
    seen["p"] = prompt
    return json.dumps({"summary": "Cyph apologized for announcing the time.", "ops": [
        {"file": "memory", "action": "add", "text": "Cyph promised Haziq he would stop announcing the time."},
        {"file": "user", "action": "add", "text": "Haziq is in KL with his family as of 2026-12-08."}]})


cur = M.Curator(store, generate=fake)
(root / "daily" / f"{date.today():%Y-%m-%d}.md").write_text("- 07:06 His mom is okay with it now.\n", encoding="utf-8")
res = cur.curate([("user", "im in kl now"), ("cyph", "I know you said stop announcing the time. Enjoy KL!")])
check("His mom is okay with it now." in seen["p"], "the curator sees today's notes so it does not write them again")
texts = [op.get("text", "") for op in res["applied"]] if res["applied"] and isinstance(res["applied"][0], dict) else \
    [str(a) for a in res["applied"]]
check(not any("promised" in t for t in texts), f"a 'Cyph promised' entry is refused: {texts}")
check(any("KL" in t for t in texts), "a real fact is still saved")
daily = (root / "daily" / f"{date.today():%Y-%m-%d}.md").read_text(encoding="utf-8")
check("apologized" not in daily, "a daily line about what Cyph did is not written")

print(f"\n{'all passed' if not fails else str(fails) + ' FAILED'}")
sys.exit(1 if fails else 0)
