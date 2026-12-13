import random
import time
import unittest
from datetime import date, timedelta

from cyph.core import fsrs


class TestFsrs(unittest.TestCase):
    def test_recall_is_90_percent_after_one_stability(self):
        self.assertAlmostEqual(fsrs.retrievability(5.0, 5.0), 0.9, places=6)

    def test_init_good_and_again(self):
        s, d = fsrs.init(3)
        self.assertAlmostEqual(s, 3.173, 3)
        self.assertAlmostEqual(d, 5.2824, 3)
        s, d = fsrs.init(1)
        self.assertAlmostEqual(s, 0.40255, 4)
        self.assertAlmostEqual(d, 7.1949, 3)

    def test_interval_equals_stability_at_90(self):
        self.assertEqual(fsrs.interval(3.173), 3)
        self.assertEqual(fsrs.interval(0.01), 1)
        self.assertEqual(fsrs.interval(1e9), 36500)

    def test_lower_retention_gives_longer_interval(self):
        self.assertGreater(fsrs.interval(10, 0.85), fsrs.interval(10, 0.9))

    def test_grades_order_after_a_review(self):
        s, d = fsrs.init(3)
        nxt = [fsrs.step(s, d, 3, r)[0] for r in (1, 2, 3, 4)]
        self.assertLess(nxt[0], s)
        self.assertTrue(nxt[1] < nxt[2] < nxt[3])

    def test_same_day_review_uses_short_term_formula(self):
        s, d = fsrs.init(3)
        s2, _ = fsrs.step(s, d, 0, 3)
        self.assertGreater(s2, 0)
        self.assertGreaterEqual(fsrs.interval(s2), 1)

    def test_difficulty_stays_in_1_to_10(self):
        s, d = fsrs.init(1)
        for _ in range(30):
            s, d = fsrs.step(s, d, 1, 1)
        self.assertLessEqual(d, 10)
        s, d = fsrs.init(4)
        for _ in range(30):
            s, d = fsrs.step(s, d, 5, 4)
        self.assertGreaterEqual(d, 1)

    def test_replay_counts_lapses(self):
        got = fsrs.replay([("2026-11-01T20:00:00+08:00", 3),
                           ("2026-11-04T20:00:00+08:00", 1),
                           ("2026-11-05T20:00:00+08:00", 3)])
        self.assertEqual((got["reps"], got["lapses"], got["last_review"]), (3, 1, "2026-11-05"))
        self.assertIsNone(fsrs.replay([]))

    def test_fit_needs_1000_reviews(self):
        self.assertEqual(fsrs.fit([[("2026-11-01T20:00:00+08:00", 3)]]), fsrs.W5)

    def test_fit_with_enough_reviews_is_valid_and_fast(self):
        rng = random.Random(7)
        cards = []
        for _ in range(100):
            day = date(2026, 1, 1)
            hist = []
            for _ in range(11):
                hist.append((day.isoformat() + "T20:00:00+08:00", 3 if rng.random() < 0.8 else 1))
                day += timedelta(days=rng.randint(1, 12))
            cards.append(hist)
        t = time.time()
        w = fsrs.fit(cards)
        self.assertLess(time.time() - t, 3.0)
        self.assertEqual(len(w), 19)
        self.assertTrue(all(x > 0.001 for x in w))
        self.assertTrue(0 <= w[7] <= 1 and 0 <= w[9] <= 1)
        self.assertEqual(fsrs.W5[0], 0.40255)  # default list never mutated


if __name__ == "__main__":
    unittest.main()
