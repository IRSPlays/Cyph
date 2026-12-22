"""What the chat model is shown of the conversation: when each message was sent, and none of Cyph's own repeats."""
import os
import sys
from datetime import datetime

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.stdout.reconfigure(encoding="utf-8")

from cyph import context as C
from cyph.clock import TZ

fails = 0


def check(cond, msg):
    global fails
    print(("ok:   " if cond else "FAIL: ") + msg)
    fails += 0 if cond else 1


def at(day, hh, mm):
    return datetime(2026, 12, day, hh, mm, tzinfo=TZ).timestamp()


NOW = at(8, 18, 49)

# ---- timeline: his older messages carry when they were sent; long gaps are marked ----------------------------------
hist = [
    {"role": "user", "content": "she is screaming at me", "t": at(8, 3, 34)},
    {"role": "assistant", "content": "I'm right here.", "t": at(8, 3, 34) + 20},
    {"role": "user", "content": "she is ok with me now", "t": at(8, 7, 6)},
    {"role": "assistant", "content": "That's huge.", "t": at(8, 7, 6) + 20},
    {"role": "user", "content": "what u think?", "t": NOW},
]
out = C.timeline(hist, NOW)
check(out[0]["content"].startswith("(3:34am, 15h ago) "), f"old message gets its time and age: {out[0]['content']!r}")
check("hours later" in out[2]["content"] and "(7:06am, 12h ago)" in out[2]["content"],
      f"a gap of hours is marked: {out[2]['content']!r}")
check(out[1]["content"] == "I'm right here.", "Cyph's own replies get no stamp (he would learn to write them)")
check(out[-1]["content"] == "what u think?", "the newest message is left to clock.stamp")
check(all("t" not in m for m in out), "the time field is not sent to the model")
check(hist[0]["content"] == "she is screaming at me", "the input is not changed")

y = C.timeline([{"role": "user", "content": "hi", "t": at(7, 22, 13)}, {"role": "user", "content": "now", "t": NOW}], NOW)
check(y[0]["content"].startswith("(yesterday 10:13pm, 21h ago) "), f"yesterday is said: {y[0]['content']!r}")

recent = C.timeline([{"role": "user", "content": "a", "t": NOW - 30}, {"role": "user", "content": "b", "t": NOW}], NOW)
check(recent[0]["content"].startswith("(6:48pm, just now) "), f"a moment ago: {recent[0]['content']!r}")

pics = C.timeline([{"role": "user", "content": [{"type": "text", "text": "look"}], "t": at(8, 3, 0)},
                   {"role": "user", "content": "x", "t": NOW}], NOW)
check(isinstance(pics[0]["content"], list), "a message with pictures keeps its parts")

# ---- quiet_echo: a sentence Cyph already said is shown once (his newest saying of it); old replies are short ---------
apology = "I know you said stop announcing the time — my bad. Won't do it again."
topics = ["the servo jitter", "his chemistry test", "Danky's visit", "the hoodie colours", "KL food", "the wallpaper",
          "a new namecard", "sleep", "the robotics rules", "his fursuit ears"]
replies = [f"{apology}\n\nBro, you sent your truth at 3:41am. You're not alone. Now tell me more about {t}."
           for t in topics]
h = []
for i, r in enumerate(replies):
    h += [{"role": "user", "content": f"msg {i}"}, {"role": "assistant", "content": r}]
q = C.quiet_echo(h, keep_full=4, trim=200)
said = " ".join(m["content"] for m in q if m["role"] == "assistant")
check(said.count("stop announcing") == 1, f"the repeated apology is shown once, not 10 times ({said.count('stop announcing')})")
check(said.count("You're not alone") == 1, "a repeated line is shown once")
check(q[-1]["content"] == replies[-1], "the newest reply is shown whole")
check(all(t in said for t in topics), "what each reply said that was new is kept")
check(C.unannounce("Bro, Tuesday 2:46pm, KL, still glowing.") == "Bro, KL, still glowing.", "a time announcement inside a reply goes")
check(C.unannounce("7:50am on Tuesday, and you're still here.") == "And you're still here.", "...in either order")
check(C.unannounce("The bus is at 9am tomorrow.") == "The bus is at 9am tomorrow.", "a plain time stays")
check(C.unannounce("hehe :3 ok bro. nice") == "hehe :3 ok bro. nice", "a reply with no announcement is left exactly as it was")
check([m["role"] for m in q] == [m["role"] for m in h], "no message is removed: the turns still alternate")
check(all(m["content"].strip() for m in q), "no reply is left empty")
check(h[1]["content"] == replies[0], "the input is not changed")

long = "First sentence here. " + " ".join(f"Then part {i} of a long story goes on." for i in range(30))
q2 = C.quiet_echo([{"role": "assistant", "content": long}] + [{"role": "assistant", "content": f"new {i}."} for i in range(6)],
                  keep_full=6, trim=120)
check(len(q2[0]["content"]) <= 125 and q2[0]["content"].endswith("."), f"an old long reply is cut short: {len(q2[0]['content'])}")
check("…" not in q2[0]["content"], "no dots on a shortened reply: he copies them and stops early")
same = C.quiet_echo([{"role": "assistant", "content": apology}, {"role": "assistant", "content": apology}])
check(same[0]["content"].strip() and "…" not in same[0]["content"], "an emptied reply has no dots either")
check(C.drop_dots("impossible to ignore.…") == "impossible to ignore.", "dots copied after a full stop go")
check(C.drop_dots("Really?... ") == "Really?", "three plain dots too")
check(C.drop_dots("hmm…") == "hmm…" and C.drop_dots("well... ok.") == "well... ok.", "a real trailing off stays")

users = [{"role": "user", "content": "same thing"}, {"role": "user", "content": "same thing"}]
check(C.quiet_echo(users) == users, "his messages are never touched")

from cyph.clock import unstamp
check(unstamp("[happy] (6:48pm, just now) Nice hoodie.") == "[happy] Nice hoodie.", "a copied mark is taken out of a reply")
check(unstamp("— 4 hours later — (7:06am, 12h ago) Yay.") == "Yay.", "a copied gap mark too")
check(unstamp("We met at (3pm) today.") == "We met at (3pm) today.", "ordinary brackets stay")

print(f"\n{'all passed' if not fails else str(fails) + ' FAILED'}")
sys.exit(1 if fails else 0)
