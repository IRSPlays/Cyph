import unittest
from datetime import datetime

from cyph.clock import TZ
from cyph.core.study import StudyError, new_id, now_iso, today
from tests.test_core_dissect import SIGN, DissectBase
from tests.test_core_session import QUAD

ON = datetime(2026, 12, 10, 20, 0, tzinfo=TZ)


class TestPatterns(DissectBase):
    def test_weeks_and_trend(self):
        self.seed("Sign slip", self.math, 60, on=ON); self.seed("Sign slip", self.math, 20, on=ON)
        p = self.eng.mistakes.patterns(on=ON)[0]
        self.assertEqual(len(p["weeks"]), 8); self.assertEqual(sum(p["weeks"]), 1)   # 60 days is outside 8 weeks (56 days)
        self.assertEqual((p["count"], p["trend"]), (2, "fading"))
        self.seed("Sign slip", self.math, 3, on=ON)
        p = self.eng.mistakes.patterns(on=ON)[0]
        self.assertEqual((p["trend"], p["weeks"][7]), ("still", 1))

    def test_a_mistake_at_the_edge_of_the_window_lands_in_the_right_week(self):
        for d in (0, 7, 50, 56):
            self.seed("Sign slip", self.math, d, on=ON)
        self.assertEqual(self.eng.mistakes.patterns(on=ON)[0]["weeks"], [2, 0, 0, 0, 0, 0, 0, 2])

    def test_open_picture_mistakes_do_not_count(self):
        self.seed("Sign slip", self.math, 1, state="open", on=ON)
        self.assertEqual(self.eng.mistakes.patterns(on=ON), [])

    def test_one_pattern_spans_subjects(self):
        self.seed("Sign slip", self.math, 2, on=ON); self.seed("Sign slip", self.physics, 4, on=ON)
        p = self.eng.mistakes.patterns(on=ON)[0]
        self.assertEqual(sorted(p["subjects"]), ["Math", "Physics"])
        self.assertEqual(len(self.eng.mistakes.patterns(self.physics, on=ON)), 1)

    def test_example_is_the_latest_wrong_to_right(self):
        self.ai.dissect = SIGN; self.typed_mistake()
        p = self.eng.mistakes.patterns()[0]
        self.assertEqual((p["example"]["his"], p["example"]["right"]), ("(x+2)(x+3) = 0", "(x-2)(x-3) = 0"))
        self.assertEqual((p["label"], p["drill"]), ("Sign slip", {"state": "none", "id": None}))

    def test_still_comes_before_fading(self):
        self.seed("Units", self.math, 30, on=ON); self.seed("Sign slip", self.math, 2, on=ON)
        self.assertEqual([p["name"] for p in self.eng.mistakes.patterns(on=ON)], ["Sign slip", "Units"])

    def test_a_pattern_with_every_mistake_removed_is_hidden(self):
        self.seed("Sign slip", self.math, 2, on=ON); self.store.run("DELETE FROM mistakes")
        self.assertEqual(self.eng.mistakes.patterns(on=ON), [])
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM patterns")["n"], 1)


DRILL_QS = [{**QUAD, "ref": "", "marks": m, "text": t, "scheme": [{"point": "x = 2 or x = 3", "marks": m, "type": "B", "final": True}]}
            for m, t in ((1, "Factorise x^2 - 5x + 6."), (2, "Solve x^2 - 5x + 6 = 0 by factorising."), (1, "Which factors give -5x and +6?"))]
DRILL_CARDS = [{"front": "-5x and +6: the signs of the factors?", "back": "Both negative: (x-2)(x-3)"},
               {"front": "Check a factorisation how?", "back": "Expand it back out"}]


class TestDrills(DissectBase):
    def setUp(self):
        super().setUp()
        for d in (1, 4, 9):
            self.pid = self.seed("Sign slip", self.math, d, topic_id=self.topic)
        self.ai.drill = {"questions": DRILL_QS, "cards": DRILL_CARDS}
        self.ai.solve = "x = 2 or x = 3"

    def test_a_drill_is_three_verified_questions_on_his_topic_and_draft_cards(self):
        d = self.eng.mistakes.make_drill(self.pid)
        rows = [self.store.one("SELECT origin, topic_id FROM questions WHERE id=?", (q,)) for q in d["questions"]]
        self.assertEqual(len(rows), 3)
        self.assertEqual({(r["origin"], r["topic_id"]) for r in rows}, {("drill", self.topic)})
        self.assertEqual({self.store.one("SELECT state FROM cards WHERE id=?", (c,))["state"] for c in d["cards"]}, {"draft"})

    def test_drill_questions_never_leak_into_topic_practice_or_counts(self):
        self.eng.mistakes.make_drill(self.pid)
        picked = self.eng._questions_for(self.eng._topic(self.topic), 10, "desk")
        self.assertFalse(any(q["origin"] == "drill" for q in picked))
        self.assertEqual(next(t for t in self.eng.topics() if t["id"] == self.topic)["questions"], 0)

    def test_a_drill_that_cannot_fit_the_phone_leaves_his_open_session(self):
        open_sid = new_id("z")
        self.store.run("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)", (open_sid, today().isoformat(), "normal", "phone", "[]", 0, "open", now_iso(), None, "{}"))
        self.eng._ensure_quick = lambda q: False                        # no drill question can be cut down to taps
        with self.assertRaises(StudyError) as e: self.eng.start("phone", "drill", pattern_id=self.pid)
        self.assertEqual(e.exception.code, 409)
        self.assertEqual(self.store.one("SELECT state FROM sessions WHERE id=?", (open_sid,))["state"], "open")

    def test_a_failed_drill_is_502_and_his_open_session_survives(self):
        open_sid = new_id("z")                                          # an open session row, as Engine.start writes it
        self.store.run("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)", (open_sid, today().isoformat(), "normal", "desk", "[]", 0, "open", now_iso(), None, "{}"))
        self.ai.solve = "x = 99"
        with self.assertRaises(StudyError) as e: self.eng.start("desk", "drill", pattern_id=self.pid)
        self.assertEqual(e.exception.code, 502)
        self.assertEqual(self.store.one("SELECT state FROM sessions WHERE id=?", (open_sid,))["state"], "open")
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM drills")["n"], 0)

    def test_three_recent_hits_put_one_drill_in_a_30_minute_mission(self):
        p = self.eng.plan("desk", minutes=30)
        self.assertEqual([s["kind"] for s in p["steps"]].count("drill"), 1)
        self.assertEqual(p["drill"], self.pid)
        self.assertLessEqual(sum(s["min"] for s in p["steps"]), 30)

    def test_a_failed_drill_is_not_offered_again_today(self):
        self.ai.drill = "not json"
        with self.assertRaises(StudyError): self.eng.mistakes.make_drill(self.pid)
        self.assertIsNone(self.eng.mistakes.due_pattern())
        self.assertNotIn("drill", [s["kind"] for s in self.eng.plan("desk", minutes=30)["steps"]])

    def test_a_done_drill_reads_done_and_is_not_due(self):
        d = self.eng.mistakes.make_drill(self.pid)
        for qid in d["questions"]:
            self.store.add_attempt(self.math, "Quadratics", "full", "q", "a", 1, 1, "", "", qid)
        self.assertEqual(self.eng.mistakes.patterns()[0]["drill"], {"state": "done", "id": d["id"]})
        self.assertIsNone(self.eng.mistakes.due_pattern())


if __name__ == "__main__":
    unittest.main()
