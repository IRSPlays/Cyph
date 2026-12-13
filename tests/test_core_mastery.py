"""One mastery model: FSRS recall on the topic's cards + marked work (fading with a 30-day half-life). Self-report never counts."""
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path

from cyph.core.mastery import MARKED, label_for, topic_mastery
from cyph.core.study import StudyStore, today


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = StudyStore(Path(self.tmp.name) / "study")
        self.sid = self.store.subject("Chemistry")["id"]
        self.tname = "Chemical calculations (mole concept)"
        self.tid = self.store.topic(self.sid, self.tname)

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def age(self, attempt, days):
        at = (today() - timedelta(days=days)).isoformat() + "T12:00:00+08:00"
        self.store.run("UPDATE attempts SET at=? WHERE id=?", (at, attempt["id"]))


class TestMastery(Base):
    def test_topic_resolves_to_a_syllabus_row(self):
        self.assertIsNotNone(self.tid)
        self.assertEqual(self.store.one("SELECT name FROM topics WHERE id=?", (self.tid,))["name"], self.tname)

    def test_new_topic_has_no_score(self):
        m = topic_mastery(self.store, self.tid)
        self.assertEqual((m["label"], m["score"], m["recall"], m["marked"]), ("new", None, None, None))

    def test_self_report_kinds_never_count(self):
        for kind in ("debrief", "lesson", "plan", "paragraph"):
            self.store.add_attempt(self.sid, self.tname, kind, "p", "a", 0, 1, "")
        self.assertIsNone(topic_mastery(self.store, self.tid)["score"])

    def test_teacher_mark_outweighs_four_quick_taps(self):
        self.store.add_attempt(self.sid, self.tname, "teacher", "p", "", 10, 10, "")
        for _ in range(4):
            self.store.add_attempt(self.sid, self.tname, "quick", "p", "a", 0, 1, "")
        self.assertGreater(topic_mastery(self.store, self.tid)["marked"], 0.66)

    def test_hints_take_15_percent_off(self):
        self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 4, 4, "", hints=2)
        self.assertAlmostEqual(topic_mastery(self.store, self.tid)["marked"], 0.85)

    def test_recall_comes_from_fsrs(self):
        c = self.store.add_card(self.sid, "f", "b", state="approved", topic=self.tname)
        self.store.review(c["id"], 3)
        now = topic_mastery(self.store, self.tid)["recall"]
        later = topic_mastery(self.store, self.tid, on=today() + timedelta(days=60))["recall"]
        self.assertAlmostEqual(now, 1.0)
        self.assertLess(later, now)

    def test_unreviewed_cards_give_no_recall(self):
        self.store.add_card(self.sid, "f", "b", state="approved", topic=self.tname)
        self.assertIsNone(topic_mastery(self.store, self.tid)["recall"])

    def test_score_mixes_60_marked_40_recall(self):
        self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 4, 4, "")
        c = self.store.add_card(self.sid, "f", "b", state="approved", topic=self.tname)
        # stability 19/3 and 81 days elapsed gives R = (1 + 3) ** -0.5 = 0.5 exactly
        self.store.run("UPDATE cards SET stability=?, last_review=? WHERE id=?", (19 / 3, today().isoformat(), c["id"]))
        m = topic_mastery(self.store, self.tid, on=today() + timedelta(days=81))
        self.assertAlmostEqual(m["recall"], 0.5)
        self.assertAlmostEqual(m["marked"], 1.0)
        self.assertEqual(m["score"], 80)
        self.assertEqual(m["label"], "solid")

    def test_old_marks_fade_with_30_day_half_life(self):
        old = self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 0, 1, "")
        self.age(old, 60)
        self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 1, 1, "")
        self.assertAlmostEqual(topic_mastery(self.store, self.tid)["marked"], 0.8)

    def test_only_last_12_marked_attempts_count(self):
        for i in range(12):
            a = self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 0, 1, "")
            self.age(a, 1)
        for _ in range(12):
            self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 1, 1, "")
        self.assertAlmostEqual(topic_mastery(self.store, self.tid)["marked"], 1.0)

    def test_labels(self):
        self.assertEqual([label_for(s) for s in (None, 44, 45, 71, 72)], ["new", "weak", "okay", "okay", "solid"])

    def test_marked_weights(self):
        self.assertEqual(MARKED, {"quick": 0.5, "full": 1.0, "worked": 1.0, "structured": 1.0, "sbq": 1.0, "essay": 1.0,
                                  "paper": 1.0, "teacher": 4.0})


class TestCallersUseIt(Base):
    def test_topics_carry_the_mastery_weakness(self):
        self.store.add_attempt(self.sid, self.tname, "teacher", "p", "", 10, 10, "")
        self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 1, 4, "")
        row = next(t for t in self.store.topics(self.sid) if t["id"] == self.tid)
        self.assertAlmostEqual(row["weakness"], 0.15)

    def test_weak_topics_weakness_is_one_minus_score(self):
        self.store.add_attempt(self.sid, self.tname, "teacher", "p", "", 10, 10, "")
        self.store.add_attempt(self.sid, self.tname, "full", "p", "a", 1, 4, "")     # marked = (4 + 0.25) / 5 = 0.85 -> score 85
        w = {r["id"]: r for r in self.store.weak_topics(self.sid, limit=1000, include_ok=True)}
        self.assertAlmostEqual(w[self.tid]["weakness"], 0.15)

    def test_new_topics_have_zero_weakness(self):
        w = {r["id"]: r for r in self.store.weak_topics(self.sid, limit=1000, include_ok=True)}
        self.assertEqual(w[self.tid]["weakness"], 0)

    def test_debrief_alone_leaves_a_topic_out_of_weak_list(self):
        self.store.add_attempt(self.sid, self.tname, "debrief", "p", "a", 0, 1, "")
        self.assertNotIn(self.tid, [r["id"] for r in self.store.weak_topics(self.sid)])


if __name__ == "__main__":
    unittest.main()
