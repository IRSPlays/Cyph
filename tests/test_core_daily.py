"""One organised daily card list: wrong cards come back in the same sitting, then skip a day; new cards come in small chapter groups;
the day has a size; exact duplicates never show as new; a card that keeps failing stops repeating and gets help."""
import json
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path


from cyph.core.daily import BLOCK, DAY_CARDS, NEW_LIMIT, RELEARN_GAP, new_allowance
from cyph.core.planner import Planner
from cyph.core.study import StudyService, StudyStore, today


class FakeAI:
    reply = "ok"

    def embed(self, texts):
        return [[float(len(t))] for t in texts]

    def generate(self, system, prompt, parts=()):
        return self.reply


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.st = StudyStore(root / "study")
        self.ai = FakeAI()
        self.svc = StudyService(self.st, self.ai, planner=Planner(root / "schedule.json"), background=False)
        self.eng = self.svc.engine
        self.phys = self.st.subject("Physics")["id"]
        self.chem = self.st.subject("Chemistry")["id"]
        self.n = 0

    def tearDown(self):
        self.st.close()
        self.tmp.cleanup()

    def new(self, subject, topic, k=1, front=None):
        out = []
        for _ in range(k):
            self.n += 1
            out.append(self.st.add_card(subject, front or f"q{self.n}", "b", state="approved", topic=topic)["id"])
        return out

    def old(self, subject, topic, k=1, stability=5.0):
        """Cards answered 10 days ago and due today."""
        ids = self.new(subject, topic, k)
        last = (today() - timedelta(days=10)).isoformat()
        for c in ids:
            self.st.run("UPDATE cards SET due=?, stability=?, difficulty=5, last_review=?, reps=1 WHERE id=?", (today().isoformat(), stability, last, c))
            self.st.run("INSERT INTO reviews(card_id, grade, rating, at, interval) VALUES(?,?,?,?,?)", (c, 2, 3, last + "T10:00:00+08:00", 10))
        return ids

    def ids(self, subject=None):
        return [c["id"] for c in self.st.daily.cards(subject)]

    def due(self, cid):
        return self.st.card(cid)["due"]


class TestWrongCards(Base):
    def test_a_wrong_card_stays_for_today(self):
        c, = self.new(self.phys, "Kinematics")
        self.st.review(c, 1)
        self.assertEqual(self.due(c), today().isoformat())

    def test_wrong_then_right_skips_tomorrow(self):
        c, = self.new(self.phys, "Kinematics")
        self.st.review(c, 1)
        self.st.review(c, 3)
        self.assertEqual(self.due(c), (today() + timedelta(days=2)).isoformat())

    def test_the_buttons_say_so(self):
        c, = self.new(self.phys, "Kinematics")
        self.assertEqual(self.st.preview(self.st.card(c))["1"], 0)
        self.st.review(c, 1)
        self.assertGreaterEqual(self.st.preview(self.st.card(c))["2"], 2)

    def test_it_returns_a_few_cards_later_in_the_list(self):
        cs = self.old(self.phys, "Kinematics", 12)
        first = self.ids()[0]
        self.st.review(first, 1)
        self.assertEqual(self.ids().index(first), RELEARN_GAP)
        self.st.review(self.ids()[0], 3)
        self.assertEqual(self.ids().index(first), RELEARN_GAP - 1)
        self.assertEqual(len(self.ids()), len(cs) - 1)

    def test_in_a_session_it_returns_until_right(self):
        self.old(self.phys, "Kinematics", 10)
        v = self.eng.start("desk")
        cid, total = v["step"]["card"]["id"], v["total"]
        self.eng.answer(v["id"], {"rating": 1})
        v = self.eng.next(v["id"])
        self.assertEqual(v["total"], total + 1)
        seen = []
        while v["state"] == "open" and v["step"]["type"] == "card":
            seen.append(v["step"]["card"]["id"])
            self.eng.answer(v["id"], {"rating": 3})
            v = self.eng.next(v["id"])
        self.assertEqual(seen.index(cid), RELEARN_GAP)
        self.assertEqual(seen.count(cid), 1)
        if v["state"] == "open":
            v = self.eng.end(v["id"])
        self.assertEqual((v["summary"]["cards"], v["summary"]["good"]), (total, total - 1))

    def test_the_last_card_wrong_comes_straight_back(self):
        c, = self.old(self.phys, "Kinematics")
        v = self.eng.start("desk", minutes=5)
        self.eng.answer(v["id"], {"grade": 0})
        v = self.eng.next(v["id"])
        self.assertEqual((v["state"], v["step"]["card"]["id"]), ("open", c))

    def test_a_card_already_cleared_in_the_cards_tab_is_not_asked_again(self):
        self.old(self.phys, "Kinematics", 3)
        v = self.eng.start("desk", minutes=5)
        first = v["step"]["card"]["id"]
        self.st.review(first, 3)
        self.assertNotEqual(self.eng.view(v["id"])["step"]["card"]["id"], first)


class TestMixing(Base):
    def topics(self, cards):
        return [c["topic"] for c in cards]

    def test_new_cards_are_spread_through_the_reviews_from_the_start(self):
        self.new(self.phys, "Kinematics", 30)
        self.new(self.chem, "Atomic structure", 30)
        self.old(self.phys, "Dynamics", 3)
        self.old(self.chem, "Redox", 3)
        got = self.st.daily.cards()
        rev = [i for i, c in enumerate(got) if c["last_review"]]
        fresh = [c for c in got if not c["last_review"]]
        self.assertEqual((len(rev), len(fresh)), (6, NEW_LIMIT))
        self.assertLessEqual(min(i for i, c in enumerate(got) if not c["last_review"]), 1)     # a new card straight away
        gaps = [b - a for a, b in zip(rev, rev[1:])]
        self.assertTrue(all(5 <= g <= 8 for g in gaps), gaps)                                # reviews spread evenly, not in a block
        self.assertGreater(rev[-1], len(got) * 0.7)
        r = [got[i] for i in rev]
        self.assertTrue(all(a["topic"] != b["topic"] for a, b in zip(r, r[1:])))           # still mixed across chapters
        t = self.topics(fresh)
        for i in range(0, len(t), BLOCK):
            self.assertEqual(len(set(t[i:i + BLOCK])), 1)                                    # new ones still in chapter groups
        self.assertNotEqual(t[0], t[BLOCK])

    def test_a_chapter_finishes_before_the_next_starts(self):
        for name in ("Dynamics", "Pressure", "Kinematics", "Energy, work and power"):
            self.new(self.phys, name, 30)
        self.assertLessEqual(len(set(self.topics(self.st.daily.cards()))), 2)

    def test_a_started_chapter_goes_before_an_untouched_one(self):
        self.new(self.phys, "Kinematics", 30)
        self.new(self.phys, "Dynamics", 30)
        self.new(self.phys, "Pressure", 30)
        self.old(self.phys, "Pressure", 1)
        self.assertEqual([c["topic"] for c in self.st.daily.cards() if not c["last_review"]][0], "Pressure")

    def test_a_tested_chapter_goes_first(self):
        for name in ("Kinematics", "Dynamics", "Pressure"):
            self.new(self.phys, name, 30)
        self.st.add_test(self.phys, "Test", (today() + timedelta(days=5)).isoformat(), ["Pressure"])
        self.assertEqual(self.st.daily.cards()[0]["topic"], "Pressure")

    def test_the_list_holds_still_while_he_works_through_it(self):
        self.new(self.phys, "Kinematics", 40)
        self.new(self.chem, "Redox", 40)
        plan = self.ids()
        for c in plan[:8]:
            self.assertEqual(self.ids()[0], c)
            self.st.review(c, 3)
        self.assertEqual(self.ids(), plan[8:])

    def test_reviews_stay_mixed_while_he_works_through_them(self):
        self.old(self.phys, "Kinematics", 5, stability=1.0)
        self.old(self.chem, "Redox", 5, stability=50.0)
        seen = []
        for _ in range(10):
            c = self.st.daily.cards()[0]
            seen.append(c["topic"])
            self.st.review(c["id"], 3)
        self.assertTrue(all(a != b for a, b in zip(seen, seen[1:])))

    def test_one_subject_is_a_part_of_the_same_list(self):
        self.new(self.phys, "Kinematics", 40)
        self.new(self.chem, "Redox", 40)
        whole = self.st.daily.cards()
        self.assertEqual(self.ids(self.chem), [c["id"] for c in whole if c["subject_id"] == self.chem])


class TestSize(Base):
    def test_new_cards_drop_when_reviews_pile_up(self):
        self.assertEqual((new_allowance(0), new_allowance(DAY_CARDS)), (NEW_LIMIT, 0))
        self.assertEqual(NEW_LIMIT, 35)                       # his choice, 17 Dec 2026
        self.assertEqual(new_allowance(20), 35)                # 35 new still fit beside 20 reviews
        self.assertTrue(0 < new_allowance(40) < NEW_LIMIT)

    def test_a_backlog_never_fills_more_than_a_day(self):
        self.old(self.phys, "Kinematics", 150)
        self.new(self.phys, "Kinematics", 30)
        got = self.st.daily.cards()
        self.assertLessEqual(len(got), DAY_CARDS)
        self.assertTrue(all(c["last_review"] for c in got))

    def test_the_day_ends(self):
        self.new(self.phys, "Kinematics", 60)
        self.old(self.phys, "Kinematics", 5)
        n = 0
        while self.ids():
            self.st.review(self.ids()[0], 3)
            n += 1
        self.assertEqual(n, 40)
        b = self.eng.budget()
        self.assertEqual((b["today_left"], b["today_done"], b["new_left"]), (0, 40, 0))

    def test_counts_everywhere_are_todays_list(self):
        self.new(self.phys, "Kinematics", 60)
        self.assertEqual(self.st.stats()["due"], 35)
        self.assertEqual(self.st.stats(self.chem)["due"], 0)
        self.assertEqual(self.eng.budget()["today_left"], 35)

    def test_a_card_pulled_in_by_a_test_leaves_once_answered(self):
        c, = self.old(self.phys, "Kinematics", stability=3.0)
        self.st.run("UPDATE cards SET due=? WHERE id=?", ((today() + timedelta(days=20)).isoformat(), c))
        self.st.add_test(self.phys, "T", (today() + timedelta(days=6)).isoformat(), ["Kinematics"])
        self.assertEqual(self.ids(), [c])
        self.st.review(c, 2)
        self.assertEqual(self.ids(), [])


class TestDuplicates(Base):
    def test_the_same_question_is_new_once(self):
        a, = self.new(self.phys, "Kinematics", front="What is the SI unit of mass?")
        self.new(self.phys, "Kinematics", front="what is the  SI unit of mass")
        self.assertEqual(self.ids(), [a])

    def test_an_answered_one_hides_its_copy(self):
        a, = self.new(self.phys, "Kinematics", front="What is the SI unit of mass?")
        self.st.review(a, 3)
        self.new(self.phys, "Dynamics", front="What is the SI unit of mass?")
        self.assertEqual(self.ids(), [])

    def test_signs_make_a_different_question(self):
        self.new(self.phys, "Kinematics", front="Solve x + 1 = 2")
        self.new(self.phys, "Kinematics", front="Solve x - 1 = 2")
        self.assertEqual(len(self.ids()), 2)


class TestStuck(Base):
    def fail_days(self, cid, days):
        for d in days:
            at = (today() - timedelta(days=d)).isoformat()
            self.st.run("INSERT INTO reviews(card_id, grade, rating, at, interval) VALUES(?,?,?,?,?)", (cid, 0, 1, at + "T10:00:00+08:00", 1))

    def stuck_card(self):
        c, = self.old(self.phys, "Kinematics")
        self.fail_days(c, (9, 8, 7))
        self.assertTrue(self.st.review(c, 1)["stuck"])
        return c

    def test_wrong_on_three_days_still_repeats(self):
        c, = self.old(self.phys, "Kinematics")
        self.fail_days(c, (9, 8))
        self.assertFalse(self.st.review(c, 1)["stuck"])
        self.assertEqual(self.ids(), [c])

    def test_the_fourth_day_stops_it(self):
        c = self.stuck_card()
        self.assertEqual(self.ids(), [])
        self.assertEqual([x["id"] for x in self.svc.stuck.list()], [c])

    def test_a_session_does_not_bring_a_stuck_card_back(self):
        c, = self.old(self.phys, "Kinematics")
        self.fail_days(c, (9, 8, 7))
        v = self.eng.start("desk", minutes=5)
        self.eng.answer(v["id"], {"rating": 1})
        self.assertEqual(self.eng.next(v["id"])["state"], "done")

    def test_help_explains_and_offers_a_simpler_card(self):
        c = self.stuck_card()
        self.ai.reply = json.dumps({"explain": "Think of it like this.", "front": "Simple?", "back": "Yes"})
        got = self.svc.stuck.help(c)
        self.assertEqual((got["explain"], got["simpler"]), ("Think of it like this.", {"front": "Simple?", "back": "Yes"}))
        self.assertEqual(self.st.card(c)["front"], "q1")                    # offered, never swapped in by itself
        self.ai.reply = "broken"
        self.assertEqual(self.svc.stuck.help(c)["explain"], "Think of it like this.")      # kept: no second request

    def test_taking_the_simpler_card_starts_it_fresh(self):
        c = self.stuck_card()
        self.ai.reply = json.dumps({"explain": "E", "front": "Simple?", "back": "Yes"})
        self.svc.stuck.help(c)
        self.svc.stuck.settle(c, True)
        self.assertEqual((self.st.card(c)["front"], self.st.card(c)["back"]), ("Simple?", "Yes"))
        self.assertEqual((self.svc.stuck.list(), self.ids()), ([], [c]))
        self.assertFalse(self.st.review(c, 1)["stuck"])

    def test_keeping_the_card_puts_it_back(self):
        c = self.stuck_card()
        self.svc.stuck.settle(c, False)
        self.assertEqual((self.st.card(c)["front"], self.ids()), ("q1", [c]))


if __name__ == "__main__":
    unittest.main()
