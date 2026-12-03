"""Memory store and curator: caps, duplicates, secrets, replace/remove, consolidation, snapshot (no network)."""
import json
import re
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from cyph import memory as M
from cyph.memory import Curator, MemoryStore, render_transcript

fails = 0


def check(cond, msg):
    global fails
    print(("ok:   " if cond else "FAIL: ") + msg)
    fails += 0 if cond else 1


st = MemoryStore(tempfile.mkdtemp())
r = st.apply([{"file": "user", "action": "add", "text": "Haziq is in Secondary 3."},
              {"file": "user", "action": "add", "text": "haziq is in secondary 3"},
              {"file": "user", "action": "add", "text": "His key is AIzaSyA1234567890abcdefghijklmnopqrstu"},
              {"file": "user", "action": "add", "text": "password is hunter2"},
              {"file": "nope", "action": "add", "text": "x"},
              {"file": "user", "action": "add", "text": "x" * (M.MAX_ENTRY + 20)}])
check(len(r["applied"]) == 1, f"only the real fact is stored ({len(r['applied'])})")
why = [w for _, w in r["rejected"]]
check("already known" in why and "looks like a secret" in why and any("too long" in w for w in why),
      f"duplicates, secrets and essays are refused ({why})")

st.apply([{"file": "user", "action": "add", "text": "Haziq likes Valorant."},
          {"file": "user", "action": "add", "text": "Haziq hosts a Minecraft server."}])
r = st.apply([{"file": "user", "action": "replace", "match": "valorant", "text": "Haziq now prefers Battlefield."}])
check(st.entries("user")[1] == "Haziq now prefers Battlefield.", "replace swaps the one matching entry")
r = st.apply([{"file": "user", "action": "remove", "match": "haziq"}])
check(r["rejected"] and "3 entries match" in r["rejected"][0][1], "an ambiguous match changes nothing")
st.apply([{"file": "user", "action": "remove", "match": "minecraft"}])
check(len(st.entries("user")) == 2, "remove drops the one entry")
log = [json.loads(line) for line in (st.root / "changes.log").read_text().splitlines()]
check(any(x["action"] == "replace" and "Valorant" in x["old"] for x in log), "every edit is logged with the old text")

# cap: a full file refuses an add, and the curator squeezes it once and retries
full = MemoryStore(tempfile.mkdtemp())
i = 0
while full.usage("people")[0] < full.usage("people")[1] - 120:
    full.apply([{"file": "people", "action": "add",
                 "text": f"Friend number {i} is called Person{i} and plays {'a' * 20}{i}."}])
    i += 1
used, cap = full.usage("people")
check(used <= cap and used > cap * 0.9, f"the cap holds ({used}/{cap})")
calls = []
lossy = [True]


def gen(prompt):
    calls.append(prompt)
    if "Rewrite this list" in prompt:
        listed = prompt.split("\n\n", 1)[1].split("\n\nYour last answer")[0]
        ids = sorted({int(n) for n in re.findall(r"Person(\d+)", listed)})   # the files are tidied a chunk at a time
        if lossy[0] and "Your last answer dropped" not in prompt:
            ids = ids[:5]                                     # a summary that forgets people
        chunks, cur = [], ""
        for k in ids:
            part = f"Friend number {k} called Person{k} plays {'a' * 20}{k}; "   # shorter, but keeps every detail
            if len(cur) + len(part) > 420:
                chunks.append(cur.strip())
                cur = ""
            cur += part
        chunks.append(cur.strip())
        return json.dumps({"entries": chunks})
    return json.dumps({"summary": "Met a friend.", "ops": [
        {"file": "people", "action": "add", "text": "Zed is his cousin who visits on Fridays. He lives in Jurong, studies nursing "
                                                    "and plays Minecraft with Haziq most weekends."}]})


Curator(full, generate=gen).curate([("user", "my cousin Zed visits on fridays"), ("cyph", "Nice!")])
check(any("Zed" in e for e in full.entries("people")) and len(full.entries("people")) < i,
      "a full file is consolidated (second try, after being told what the first dropped), then the new fact fits")
check(all(f"Person{k}" in " ".join(full.entries("people")) for k in (0, 17, i - 1)),
      "...and every person is still in it: the forgetful first answer was refused")
rewrites = [json.loads(x) for x in (full.root / "changes.log").read_text().splitlines()
            if json.loads(x)["action"] == "rewrite"]
check(rewrites and "Friend number" in rewrites[0]["old"][0], "the old text of a consolidation is kept in the log")
arch = full.archived("people")
check(len(arch) >= i and any("Person3 " in a["text"] for a in arch), f"every merged-away entry is kept in the archive ({len(arch)})")
check(len(list((full.root / "snapshots").glob("people-*.md"))) >= 1, "a dated copy of the file was taken before the rewrite")

# a summary that keeps forgetting leaves the file exactly as it was
stuck = MemoryStore(tempfile.mkdtemp())
for k in range(40):
    stuck.apply([{"file": "user", "action": "add", "text": f"Haziq met Kenji{k} on 2026-0{1 + k % 9}-1{k % 9}."}])
before = stuck.entries("user")
Curator(stuck, generate=lambda p: json.dumps({"entries": ["Haziq met some people."]})).consolidate("user")
check(stuck.entries("user") == before, "a rewrite that drops names and dates changes nothing")

# non-English text is not mistaken for a duplicate of nothing
ml = MemoryStore(tempfile.mkdtemp())
r1 = ml.apply([{"file": "user", "action": "add", "text": "他喜欢吃麻辣香锅和火锅"}])
r2 = ml.apply([{"file": "user", "action": "add", "text": "他在新加坡的中学读书，今年三年级"}])
check(len(r1["applied"]) == 1 and len(r2["applied"]) == 1, f"entries in Chinese are stored ({r1['rejected']} {r2['rejected']})")

# a replace and a remove keep the old text in the archive
ar = MemoryStore(tempfile.mkdtemp())
ar.apply([{"file": "user", "action": "add", "text": "Haziq plays Valorant on the Singapore server."}])
ar.apply([{"file": "user", "action": "replace", "match": "valorant", "text": "Haziq switched to Battlefield 6."}])
ar.apply([{"file": "user", "action": "remove", "match": "battlefield"}])
check([a["text"] for a in ar.archived("user")] == ["Haziq plays Valorant on the Singapore server.", "Haziq switched to Battlefield 6."],
      "replaced and removed entries are archived, not destroyed")

# a file bigger than the prompt budget: what he just said decides what is shown
big = MemoryStore(tempfile.mkdtemp())
for k in range(60):
    big.apply([{"file": "people", "action": "add", "text": f"Friend{k}: a classmate who {'talks about robots ' * 4}number {k}."}])
big.apply([{"file": "people", "action": "add", "text": "Qaisarah: the parade commander on Tuesdays, strict but fair."}])
shown, left = big.pick("people", "what do you think of Qaisarah", 1200)
check(left > 0 and any("Qaisarah" in e for e in shown) and sum(len(e) + 3 for e in shown) <= 1200,
      f"an entry about the name he said is kept when the file is too big for the prompt ({len(shown)} shown, {left} left)")
check("more entries on file" in big.snapshot(query="x", budget="small") or big.usage("people")[0] <= 4000, "the prompt says some are not shown")

n = len(calls)
Curator(full, generate=gen).curate([("user", "hi")])
check(len(calls) == n, "a trivial chat costs no Gemini call")
fenced = "```json\n" + json.dumps({"summary": "", "ops": []}) + "\n```"
check(M.parse_json(fenced) == {"summary": "", "ops": []}, "fenced JSON parses")

st.append_daily("Worked on the arm.")
snap = st.snapshot()
check("About Haziq" in snap and "Earlier today" in snap and "Secondary 3" in snap,
      "snapshot has the files and today's note")
text = render_transcript([("user", "[happy] hello"), ("event", "someone waved"), ("cyph", "[nod] hi")])
check(text == "Haziq: hello\n(camera event: someone waved)\nCyph: hi", f"transcript drops tags ({text!r})")
# recall: a name that is only in OLDER daily notes (not in long-term memory, not in the 2-day window) is found
from datetime import date, timedelta
import tempfile as _tf
from pathlib import Path as _P
rs = MemoryStore(_P(_tf.mkdtemp()) / "mem")
d_old = date.today() - timedelta(days=5)
(rs.root / "daily").mkdir(parents=True, exist_ok=True)
(rs.root / "daily" / f"{d_old:%Y-%m-%d}.md").write_text(
    "- 21:50 Haziq felt drained by a clingy classmate named Adam who crossed his boundaries.\n"
    "- 22:10 Haziq ate dinner.\n", encoding="utf-8")
r = rs.recall("Don't u remember Adam?")
check("Adam" in r and "crossed his boundaries" in r and "dinner" not in r, f"older note about a named person is recalled ({r!r})")
check(rs.recall("what is the weather today") == "", "no names, nothing recalled")
check(rs.recall("Sunday Haziq Cypher Hey") == "", "stopwords and his own names are not treated as people")
rs.apply([{"file": "people", "action": "add", "text": "Adam is a classmate who crossed Haziq's boundaries."}], "test")
check(rs.recall("Adam again") == "", "once the person is in long-term memory it is not recalled twice")

# restore from the archive
rs2 = MemoryStore(tempfile.mkdtemp())
rs2.apply([{"file": "user", "action": "add", "text": "Haziq plays Valorant on the Singapore server."}])
rs2.apply([{"file": "user", "action": "replace", "match": "valorant", "text": "Haziq switched to Battlefield 6."}])
item = rs2.archived("user")[0]
rs2.restore_archived("user", item["n"])
check("Haziq plays Valorant on the Singapore server." in rs2.entries("user"), "a restored entry is back in its file")
check(rs2.archived("user") == [] or all(a["n"] != item["n"] for a in rs2.archived("user")), "...and no longer listed as archived")
try:
    rs2.restore_archived("user", item["n"])
    check(False, "restoring twice is refused")
except M.Rejected:
    check(True, "restoring twice is refused")
check(any(x["why"] == "restored" for x in map(json.loads, (rs2.root / "archive" / "USER.md.jsonl").read_text().splitlines())),
      "the archive notes the restore and keeps the original line")

# repeated entries are merged into one that keeps both details
mg = MemoryStore(tempfile.mkdtemp())
mg.apply([{"file": "user", "action": "add", "text": "Haziq hosts a Minecraft server for his class."},
          {"file": "user", "action": "add", "text": "Haziq likes Valorant."},
          {"file": "user", "action": "add", "text": "Haziq runs a Minecraft server for his class, on port 25565."}])


def merger(prompt):
    return json.dumps({"merges": [{"from": [1, 3], "into": "Haziq hosts a Minecraft server for his class, on port 25565."}]})


check(Curator(mg, generate=merger).merge_repeats("user") == 1, "a repeated fact is merged")
ents = mg.entries("user")
check(len(ents) == 2 and any("25565" in e and "class" in e for e in ents), f"...into one entry with both details ({ents})")
check(len(mg.archived("user")) == 2, "...and both originals are archived")
check(mg.log(1)[0]["action"] == "rewrite", "...and logged")
check({a["text"] for a in mg.archived("user")} == {"Haziq hosts a Minecraft server for his class.", "Haziq runs a Minecraft server for his class, on port 25565."},
      "...the archive holds the exact original wording")

# a merge that drops a detail is refused (after one stronger retry), and nothing changes
lo = MemoryStore(tempfile.mkdtemp())
lo.apply([{"file": "user", "action": "add", "text": "Haziq hosts a Minecraft server for his class."},
          {"file": "user", "action": "add", "text": "Haziq runs a Minecraft server for his class, on port 25565."}])
n_calls = []


def forgetful(prompt):
    n_calls.append(prompt)
    return json.dumps({"merges": [{"from": [1, 2], "into": "Haziq hosts a Minecraft server."}]})


check(Curator(lo, generate=forgetful).merge_repeats("user") == 0, "a merge that forgets the port number is refused")
check(len(lo.entries("user")) == 2 and len(n_calls) == 2 and "25565" in n_calls[1], "...nothing changed, and the retry named what was lost")

# nothing alike: the model is not even asked; different people are never merged
ask_n = []
un = MemoryStore(tempfile.mkdtemp())
un.apply([{"file": "user", "action": "add", "text": "Haziq likes Valorant."}, {"file": "user", "action": "add", "text": "He studies maths on Mondays."}])
check(Curator(un, generate=lambda p: ask_n.append(p) or "{}").merge_repeats("user") == 0 and not ask_n, "unlike entries cost no model call")
pe = MemoryStore(tempfile.mkdtemp())
pe.apply([{"file": "people", "action": "add", "text": "Adam: a classmate in Phoenix 1 who plays Valorant with Haziq."},
          {"file": "people", "action": "add", "text": "Adel: a classmate in Phoenix 1 who plays Valorant with Haziq."}])
both = json.dumps({"merges": [{"from": [1, 2], "into": "Adam and Adel: classmates in Phoenix 1 who play Valorant with Haziq."}]})
check(Curator(pe, generate=lambda p: both).merge_repeats("people") == 0 and len(pe.entries("people")) == 2,
      "two different people are never merged")

# one card per person: every "Danky ..." line becomes one card, and a card that drops a detail is refused
dk = MemoryStore(tempfile.mkdtemp())
for t in ["Danky: Haziq's soulmate and close furry friend; they hang out in VRChat.",
          "Danky gave Cypher a friendship bracelet during their November 2026 meetup.",
          "Danky: cried tears of joy when three local furries drew his fursona.",
          "Gabuu: furry friend who wants to move to Singapore."]:
    dk.apply([{"file": "people", "action": "add", "text": t}])
card = ("Danky: Haziq's soulmate and close furry friend; they hang out in VRChat. He gave Cypher a friendship bracelet "
        "during their November 2026 meetup, and cried tears of joy when three local furries drew his fursona.")
asked = []
check(Curator(dk, generate=lambda p: asked.append(p) or json.dumps({"into": card})).merge_subjects("people") == 1,
      "all the lines about one person become one card")
check(len(asked) == 1 and "Gabuu" not in asked[0], "only the person with several lines is asked about")
ents = dk.entries("people")
check(len(ents) == 2 and ents[0] == card and ents[1].startswith("Gabuu"), "one Danky card, Gabuu untouched")
check(len(dk.archived("people")) == 3, "the three old Danky lines are in the archive")

dk2 = MemoryStore(tempfile.mkdtemp())
for t in ["Danky: soulmate who hangs out in VRChat and loves pixel art.", "Danky cried tears of joy at a street drawing."]:
    dk2.apply([{"file": "people", "action": "add", "text": t}])
thin = json.dumps({"into": "Danky: soulmate who hangs out in VRChat."})
check(Curator(dk2, generate=lambda p: thin).merge_subjects("people") == 0 and len(dk2.entries("people")) == 2,
      "a card that loses detail (the tears, the drawing, the pixel art) is refused")
check(len(MemoryStore.clean("Danky likes cats. " * 150, M.ENTRY_MAX["people"])) > 2500, "a person's card may be long")

print("\nALL MEMORY TESTS PASSED" if not fails else f"\n{fails} FAILURES")
sys.exit(1 if fails else 0)
