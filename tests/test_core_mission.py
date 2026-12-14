"""Tonight's mission: sized to his minutes, a goal counted in work done, a streak with one freeze a week, nudge times."""
import json
import unittest
from datetime import date, datetime, timedelta

from fastapi.testclient import TestClient

from cyph.clock import TZ
from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.session import DEFAULT_MINUTES, GOAL_TARGET, streak_of
from cyph.core.study import today
from cyph.memory import MemoryStore

from tests.test_core_session import Base


class TestStreak(unittest.TestCase):
    def test_streak_freeze_once_per_week(self):
        met = {"2026-12-07", "2026-12-08", "2026-12-10", "2026-12-11", "2026-12-12"}   # 12-09 missed (Wed)
        self.assertEqual(streak_of(met, date(2026, 12, 13)), {"days": 5, "frozen": ["2026-12-09"], "today_met": False})
        met.discard("2026-12-11")                       # 12-11 frozen, then 12-09 is a 2nd miss in the same ISO week -> breaks
        self.assertEqual(streak_of(met, date(2026, 12, 13)), {"days": 2, "frozen": ["2026-12-11"], "today_met": False})

    def test_today_met_counts_and_a_new_week_gets_a_new_freeze(self):
        met = {"2026-12-14", "2026-12-12", "2026-12-10"}                 # 12-13 (Sun, wk 50) and 12-11 (Fri, wk 50) missed
        self.assertEqual(streak_of(met, date(2026, 12, 14)), {"days": 2, "frozen": ["2026-12-13"], "today_met": True})
        self.assertEqual(streak_of(set(), date(2026, 12, 14)), {"days": 0, "frozen": [], "today_met": False})


class Mission(Base):
    def cards(self, n, due_days_ago=1):
        out = []
        for i in range(n):
            c = self.store.add_card(self.chem, f"Q{i}", f"A{i}", "approved", "Titration")
            day = (today() - timedelta(days=due_days_ago)).isoformat()
            self.store.run("UPDATE cards SET stability=5, difficulty=5, last_review=?, due=? WHERE id=?",
                           ((today() - timedelta(days=10)).isoformat(), day, c["id"]))
            out.append(c)
        return out


class TestGoal(Mission):
    def test_defaults(self):
        self.assertEqual((DEFAULT_MINUTES, GOAL_TARGET), ({"desk": 30, "phone": 10}, 30))

    def test_goal_counts_work_not_minutes(self):
        for c in self.cards(6):
            self.store.review(c["id"], 3)
        for _ in range(2):
            self.store.add_attempt(self.chem, "Limiting reagent", "full", "q", "a", 1, 2, "")
        self.store.add_attempt(self.chem, "Limiting reagent", "debrief", "q", "a", 1, 1, "")    # self-report is not work done
        self.assertEqual(self.eng.goal(), {"done": 12, "target": 30, "met": False})
        self.eng.kv("goal", 12)
        self.assertTrue(self.eng.goal()["met"])


class TestStreakCountsFinishedSessions(Mission):
    """The goal (30 units) was never met in real use, so the streak sat at 0 while he finished missions; and Home showed a
    second, cards-only streak. A finished session now counts the day, and every screen gets the one streak."""
    def session(self, day, state):
        self.store.run("INSERT INTO sessions(id,day,kind,device,steps,pos,state,started,finished,info) VALUES(?,?,?,?,?,?,?,?,?,?)",
                       (f"s{day}{state}", day.isoformat(), "normal", "desk", "[]", 0, state, day.isoformat() + "T20:00:00+08:00", "", "{}"))

    def test_a_finished_session_counts_the_day_under_the_goal(self):
        self.session(today() - timedelta(days=1), "done")
        self.session(today(), "done")
        s = self.eng.streak()
        self.assertEqual((s["days"], s["today_met"]), (2, True))

    def test_a_session_left_with_nothing_answered_does_not_count(self):
        self.session(today(), "ended")
        self.assertEqual(self.eng.streak()["days"], 0)

    def test_home_and_today_show_the_same_streak(self):
        for c in self.cards(2):
            self.store.review(c["id"], 3)                # cards reviewed today, goal not met, nothing finished
        self.session(today() - timedelta(days=1), "done")
        self.assertEqual(self.svc.today()["stats"]["streak"], self.eng.streak()["days"])
        self.assertEqual(self.svc.today()["stats"]["streak"], 1)


class TestSizing(Mission):
    def test_tiny_minutes_gives_cards_only(self):
        self.load("Chemistry")
        self.cards(5)
        p = self.eng.plan("desk", minutes=3)
        self.assertEqual([s["kind"] for s in p["steps"]], ["cards"])
        self.assertGreaterEqual(p["steps"][0]["count"], 3)
        self.assertIsNone(p["topic"])

    def test_minutes_resize_the_path(self):
        self.load("Chemistry")
        self.cards(40)
        small = self.eng.plan("desk", minutes=10)
        self.assertLessEqual(sum(s["min"] for s in small["steps"]), 10)
        big = self.eng.plan("desk", minutes=40)
        self.assertIn("questions", [s["kind"] for s in big["steps"]])
        count = lambda p: sum(s["count"] for s in p["steps"] if s["kind"] == "cards")
        self.assertGreater(count(big), count(small))
        self.assertEqual(len(big["cards"]), count(big))
        for s in big["steps"]:
            self.assertIn(s["device"], ("any", "desk"))

    def test_start_takes_minutes(self):
        self.load("Chemistry")
        self.cards(40)
        self.eng.start("desk", minutes=3)
        steps = json.loads(self.store.one("SELECT steps FROM sessions")["steps"])
        self.assertEqual({x["type"] for x in steps}, {"card"})
        self.assertLessEqual(len(steps), 3 * 60 // 22)


class TestNudges(Mission):
    def test_nudges_avoid_plan_blocks(self):
        self.load("Chemistry")
        d = today()
        self.planner.add({"title": "NCDCC", "date": d.isoformat(), "time": "19:30", "duration_min": 110})
        got = self.eng.nudges(d, days=1)
        self.assertEqual([(n["key"], n["at"][11:16]) for n in got], [(f"study:{d.isoformat()}:usual", "21:25")])
        self.assertEqual((got[0]["kind"], got[0]["title"]), ("nudge", "Mission ready"))
        self.assertRegex(got[0]["text"], r"^\d+ min: ")

    def test_usual_and_late_on_a_free_evening(self):
        self.load("Chemistry")
        d = today() + timedelta(days=1)
        got = self.eng.nudges(today(), days=2)
        mine = [(n["key"], n["at"][11:16], n["title"]) for n in got if n["key"].startswith(f"study:{d.isoformat()}")]
        self.assertEqual(mine, [(f"study:{d.isoformat()}:usual", "20:00", "Mission ready"), (f"study:{d.isoformat()}:late", "21:30", "Still time")])
        self.assertEqual(datetime.fromisoformat(got[-1]["at"]).tzinfo is not None, True)

    def test_no_nudge_when_goal_met_today(self):
        self.load("Chemistry")
        self.eng.kv("goal", 1)
        c = self.cards(1)[0]
        self.store.review(c["id"], 3)
        keys = [n["key"] for n in self.eng.nudges(today(), days=2)]
        self.assertFalse(any(k.startswith(f"study:{today().isoformat()}") for k in keys))
        self.assertTrue(any(k.startswith(f"study:{(today() + timedelta(days=1)).isoformat()}") for k in keys))


class TestFitFailure(Mission):
    def test_a_failing_refit_is_logged_and_today_still_loads(self):
        self.load("Chemistry")
        self.cards(3)
        def boom(on):
            raise ValueError("bad review row")
        self.store.maybe_fit = boom
        with self.assertLogs("cyph.study", level="WARNING") as logs:
            n = self.eng.now("desk")
        self.assertEqual(n["state"], "ready")
        self.assertIn("bad review row", logs.output[0])


class TestNowRoute(Mission):
    def tearDown(self):
        if getattr(self, "devices", None):
            self.devices.close()                     # before the temp folder goes (Windows keeps open files locked)
        super().tearDown()

    def test_now_carries_goal_streak_budget(self):
        self.load("Chemistry")
        self.cards(40)
        devices = DeviceStore(self.root / "devices.db")
        self.devices = devices
        deps = Deps(devices=devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None,
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=self.svc)
        c = TestClient(create_app(deps))
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "t"}).json()["token"]}
        n = c.get("/study/now?minutes=10", headers=h).json()
        for k in ("goal", "streak", "budget", "flags", "minutes_default"):
            self.assertIn(k, n)
        self.assertLessEqual(n["minutes"], 10)
        self.assertEqual(n["minutes_default"], 30)
        self.assertEqual(c.post("/study/goal", headers=h, json={"target": 20}).json()["target"], 20)
        self.assertEqual(len(c.get("/study/nudges", headers=h).json()["nudges"]) >= 1, True)
        self.assertEqual(c.post("/study/session", headers=h, json={"device": "desk", "minutes": 3}).status_code, 200)


if __name__ == "__main__":
    unittest.main()
