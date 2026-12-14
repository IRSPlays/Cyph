import unittest
from datetime import datetime

from cyph.clock import TZ
from tests.test_core_dissect import SIGN, DissectBase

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


if __name__ == "__main__":
    unittest.main()
