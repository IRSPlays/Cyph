"""The planner picks cards: daily new-card budget, upper secondary first, tests pull cards in, the backlog is shown and never rewritten."""
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path

from cyph.core.planner import Planner
from cyph.core.daily import LOWER_NEW_LIMIT, NEW_LIMIT
from cyph.core.study import StudyService, StudyStore, today


class FakeAI:
    def embed(self, texts):
        return [[float(len(t))] for t in texts]

    def generate(self, system, prompt, parts=()):
        return "ok"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = StudyStore(self.root / "study")
        self.svc = StudyService(self.store, FakeAI(), planner=Planner(self.root / "schedule.json"), background=False)
        self.eng = self.svc.engine
        self.math = self.store.subject("Math")["id"]
        self.phys = self.store.subject("Physics")["id"]

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def card(self, subject, topic, due=None, stability=None, last=None):
        c = self.store.add_card(subject, f"f{self.store.one('SELECT COUNT(*) n FROM cards')['n']}", "b", state="approved", topic=topic)
        if due or stability:
            self.store.run("UPDATE cards SET due=?, stability=?, difficulty=5, last_review=? WHERE id=?",
                           (due or today().isoformat(), stability or 5.0, last or (today() - timedelta(days=10)).isoformat(), c["id"]))
        return c["id"]


class TestBudget(Base):
    def test_limits(self):
        self.assertEqual((NEW_LIMIT, LOWER_NEW_LIMIT), (35, 5))

    def test_backlog_is_visible_and_untouched(self):
        old = (today() - timedelta(days=40)).isoformat()
        for _ in range(500):
            self.card(self.phys, "Kinematics", due=old)
        before = {r["id"]: r["due"] for r in self.store.q("SELECT id, due FROM cards")}
        self.eng.start("desk")
        b = self.eng.budget()
        self.assertEqual((b["due"], b["overdue"]), (500, 500))
        self.assertEqual(b["review_minutes"], -(-500 * 22 // 60))
        self.assertEqual({r["id"]: r["due"] for r in self.store.q("SELECT id, due FROM cards")}, before)
        self.assertFalse(hasattr(self.eng, "_spread_backlog"))

    def test_new_today_counts_first_reviews_only(self):
        a = self.card(self.phys, "Kinematics")
        b = self.card(self.phys, "Kinematics")
        self.store.review(a, 3)
        self.store.review(a, 3)
        self.store.run("INSERT INTO reviews(card_id, grade, rating, at, interval) VALUES(?,?,?,?,?)",
                       (b, 2, 3, (today() - timedelta(days=3)).isoformat() + "T10:00:00+08:00", 3))
        self.store.review(b, 3)
        self.assertEqual(self.store.stats()["new_today"], 1)
        self.assertEqual(self.eng.budget()["new_today"], 1)


class TestDueOrder(Base):
    def test_upper_before_lower(self):
        lower = self.card(self.math, "Percentage", due=today().isoformat(), stability=1.0)    # weaker recall, but lower sec
        upper = self.card(self.phys, "Kinematics", due=today().isoformat(), stability=50.0)
        ids = [c["id"] for c in self.eng._due_cards()]
        self.assertEqual(ids, [upper, lower])

    def test_lowest_recall_first_within_a_level(self):
        strong = self.card(self.phys, "Kinematics", due=today().isoformat(), stability=50.0)
        weak = self.card(self.phys, "Kinematics", due=today().isoformat(), stability=1.0)
        self.assertEqual([c["id"] for c in self.eng._due_cards()], [weak, strong])

    def test_test_pulls_cards_in_without_editing_due(self):
        later = (today() + timedelta(days=20)).isoformat()
        c = self.card(self.phys, "Kinematics", due=later, stability=3.0, last=(today() - timedelta(days=1)).isoformat())
        self.assertNotIn(c, [x["id"] for x in self.eng._due_cards()])
        self.store.add_test(self.phys, "Kinematics test", (today() + timedelta(days=5)).isoformat(), ["Kinematics"])
        got = self.eng._due_cards()
        self.assertIn(c, [x["id"] for x in got])
        self.assertEqual(self.store.one("SELECT due FROM cards WHERE id=?", (c,))["due"], later)

    def test_a_card_safe_on_test_day_is_not_pulled_in(self):
        c = self.card(self.phys, "Kinematics", due=(today() + timedelta(days=200)).isoformat(), stability=400.0, last=today().isoformat())
        self.store.add_test(self.phys, "Kinematics test", (today() + timedelta(days=5)).isoformat(), ["Kinematics"])
        self.assertNotIn(c, [x["id"] for x in self.eng._due_cards()])


class TestNewCards(Base):
    def test_new_cards_respect_daily_limits(self):
        for _ in range(10):                      # the lower sec cards are oldest, so only the cap stops them taking the day
            self.card(self.math, "Percentage")
        for _ in range(40):
            self.card(self.phys, "Kinematics")
        got = self.store.daily.new_cards()
        lower = [c for c in got if c["topic_id"] == self.store.topic(self.math, "Percentage")]
        self.assertEqual((len(got), len(lower)), (35, 5))
        for c in got:
            self.store.review(c["id"], 3)
        self.assertEqual(self.eng.budget()["new_left"], 0)
        self.assertEqual(self.store.daily.new_cards(), [])

    def test_new_cards_go_after_due_cards_in_the_plan(self):
        due = self.card(self.phys, "Kinematics", due=today().isoformat(), stability=2.0)
        fresh = self.card(self.phys, "Kinematics")
        p = self.eng.plan("desk")
        self.assertEqual(p["cards"][:2], [due, fresh])


if __name__ == "__main__":
    unittest.main()
