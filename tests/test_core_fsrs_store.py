"""Cards on FSRS inside the live store: migration, review, the one-time replay, preview and fitting."""
import unittest
from datetime import date

from fastapi.testclient import TestClient

from cyph.core import fsrs
from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyError, StudyStore
from cyph.memory import MemoryStore
from tests.test_core_study import Base


class TestFsrsStore(Base):
    def setUp(self):
        super().setUp()
        self.sid = self.chem

    def test_review_sets_due_from_fsrs(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        got = self.store.review(c["id"], 3, date(2026, 12, 1))
        self.assertEqual(got["due"], "2026-12-04"); self.assertAlmostEqual(got["stability"], 3.173, 3)
        self.assertEqual(got["last_review"], "2026-12-01")
        self.assertEqual((got["reps"], got["lapses"], got["interval"]), (1, 0, 3))
        row = self.store.one("SELECT grade, rating FROM reviews WHERE card_id=?", (c["id"],))
        self.assertEqual((row["grade"], row["rating"]), (2, 3))

    def test_second_review_uses_elapsed_days_and_counts_lapses(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        self.store.review(c["id"], 3, date(2026, 12, 1))
        got = self.store.review(c["id"], 1, date(2026, 12, 4))
        s, d = fsrs.step(*fsrs.init(3), 3, 1)
        self.assertAlmostEqual(got["stability"], s, 6); self.assertAlmostEqual(got["difficulty"], d, 6)
        self.assertEqual((got["reps"], got["lapses"]), (2, 1))
        self.assertEqual(got["due"], "2026-12-04")                   # wrong: it stays for today until he gets it right

    def test_a_test_date_no_longer_squashes_due(self):
        self.store.add_test(self.sid, "WA", "2026-12-03", [])
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        s = self.store.review(c["id"], 4, date(2026, 12, 1))
        self.assertGreater(s["due"], "2026-12-03")

    def test_rating_out_of_range_is_422(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        for bad in (5, 0, -1):
            with self.assertRaises(StudyError) as e: self.store.review(c["id"], bad)
            self.assertEqual(e.exception.code, 422)

    def test_legacy_reviews_replay_into_fsrs(self):   # rows written the old way, then a fresh store opens the db
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        self.store.run("INSERT INTO reviews(card_id, grade, at, interval) VALUES(?,?,?,?)", (c["id"], 2, "2026-11-01T20:00:00+08:00", 1))
        self.store.run("UPDATE reviews SET rating=NULL"); self.store.run("DELETE FROM kv WHERE k='fsrs:v1'")
        st2 = StudyStore(self.root / "study")
        card = st2.card(c["id"]); self.assertAlmostEqual(card["stability"], 3.173, 3); self.assertEqual(card["last_review"], "2026-11-01")
        self.assertEqual(st2.one("SELECT rating FROM reviews WHERE card_id=?", (c["id"],))["rating"], 3)
        self.assertEqual(card["due"], "2026-11-04")
        st2.close()

    def test_replay_keeps_old_columns_and_rows(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        self.store.run("INSERT INTO reviews(card_id, grade, at, interval) VALUES(?,?,?,?)", (c["id"], 0, "2026-11-01T20:00:00+08:00", 0))
        self.store.run("UPDATE cards SET ease=2.1, interval=7 WHERE id=?", (c["id"],))
        self.store.run("UPDATE reviews SET rating=NULL"); self.store.run("DELETE FROM kv WHERE k='fsrs:v1'")
        st2 = StudyStore(self.root / "study")
        card = st2.card(c["id"])
        self.assertEqual(card["ease"], 2.1)
        self.assertEqual(st2.one("SELECT COUNT(*) n FROM reviews")["n"], 1)
        st2.close()

    def test_replay_runs_once(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved"); self.store.review(c["id"], 3, date(2026, 12, 1))
        before = self.store.card(c["id"]); self.assertEqual(self.store.replay_fsrs(), 0)
        st2 = StudyStore(self.root / "study")
        self.assertEqual(st2.card(c["id"]), before)
        st2.close()

    def test_preview_orders_ratings(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        p = self.store.preview(self.store.card(c["id"]), date(2026, 12, 1))
        self.assertEqual(set(p), {"1", "2", "3", "4"})
        self.assertTrue(p["1"] <= p["2"] <= p["3"] <= p["4"])
        done = self.store.review(c["id"], 3, date(2026, 12, 1))
        later = self.store.preview(done, date(2026, 12, 4))
        self.assertTrue(later["1"] <= later["2"] <= later["3"] <= later["4"])

    def test_recall_is_none_for_new_cards(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved")
        self.assertIsNone(self.store.recall(self.store.card(c["id"])))
        done = self.store.review(c["id"], 3, date(2026, 12, 1))
        self.assertAlmostEqual(self.store.recall(done, date(2026, 12, 1)), 1.0)
        self.assertLess(self.store.recall(done, date(2026, 12, 10)), 0.9)

    def test_params_default_and_retention(self):
        self.assertEqual(self.store.params(), fsrs.W5)
        self.assertEqual(self.store.retention({}), 0.90)

    def test_maybe_fit_needs_1000_reviews(self):
        c = self.store.add_card(self.sid, "Q", "A", "approved"); self.store.review(c["id"], 3, date(2026, 12, 1))
        self.assertFalse(self.store.maybe_fit(date(2026, 12, 13)))
        self.assertIsNone(self.store.one("SELECT v FROM kv WHERE k='fsrs:w'"))


class TestFsrsApi(Base):
    def setUp(self):                                  # the same app as test_core_study.TestApi, without inheriting its tests
        super().setUp()
        self.devices = DeviceStore(self.root / "devices.db")
        class Hub:
            def publish(s, m): pass
        deps = Deps(devices=self.devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None,
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=Hub(), study=self.svc)
        self.client = TestClient(create_app(deps))
        r = self.client.post("/pair", json={"code": self.devices.new_pair_code(), "name": "t"})
        self.h = {"Authorization": "Bearer " + r.json()["token"]}

    def tearDown(self):
        self.devices.close()
        super().tearDown()

    def test_api_accepts_rating_and_legacy_grade(self):
        c, h = self.client, self.h
        card = self.store.add_card(self.chem, "Q", "A", "approved")
        self.assertEqual(c.post(f"/study/cards/{card['id']}/review", headers=h, json={"rating": 4}).status_code, 200)
        r = c.post(f"/study/cards/{card['id']}/review", headers=h, json={"grade": 0})
        self.assertEqual(r.status_code, 200)
        rows = self.store.q("SELECT rating FROM reviews WHERE card_id=? ORDER BY id", (card["id"],))
        self.assertEqual([x["rating"] for x in rows], [4, 1])
        for bad in ({"rating": 5}, {"grade": 3}, {}):
            self.assertEqual(c.post(f"/study/cards/{card['id']}/review", headers=h, json=bad).status_code, 422, bad)

    def test_due_rows_carry_next_intervals(self):
        card = self.store.add_card(self.chem, "Q", "A", "approved")
        rows = self.client.get("/study/due", headers=self.h).json()["cards"]
        self.assertEqual([r["id"] for r in rows], [card["id"]])
        self.assertEqual(set(rows[0]["next"]), {"1", "2", "3", "4"})


if __name__ == "__main__":
    unittest.main()
