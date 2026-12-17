"""START never hangs on the model: the lesson is written while he does his cards, and tapping twice opens one session."""
import threading
import time
from tests.test_core_session import Base, FakeAI


class SlowLesson(FakeAI):
    def __init__(self):
        super().__init__()
        self.go, self.bad = threading.Event(), False

    def generate(self, system, prompt, parts=()):
        if "in under three minutes" in prompt:
            self.go.wait(10)
            if self.bad:
                self.calls.append(prompt)
                return "{}"
        return super().generate(system, prompt, parts)

    def lessons(self):
        return sum("in under three minutes" in c for c in self.calls)


class TestStartFast(Base):
    def setUp(self):
        super().setUp()
        self.load("Chemistry")
        self.slow = SlowLesson()
        self.svc.ai = self.slow
        self.svc.background = True

    def tearDown(self):
        self.slow.go.set()
        for t in threading.enumerate():
            if t.name.startswith("study-ready"):
                t.join(10)
        self.svc.background = False
        super().tearDown()

    def test_start_does_not_wait_for_the_lesson(self):
        t = time.time()
        v = self.eng.start("phone")
        self.assertLess(time.time() - t, 3)
        self.assertEqual(v["types"], ["card", "card", "lesson", "question"])
        self.slow.go.set()
        v = self.run_to(v["id"], "lesson")
        self.assertEqual(v["step"]["lesson"]["options"], ["A", "B", "neither"])
        self.assertEqual(self.slow.lessons(), 1)                 # the one written in the background, not a second

    def test_a_lesson_that_could_not_be_written_is_skipped(self):
        self.slow.bad = True
        self.slow.go.set()
        v = self.eng.start("phone")
        self.assertEqual(self.run_to(v["id"], "question")["step"]["type"], "question")

    def test_tapping_start_again_while_it_opens_gives_the_same_session(self):
        real, got = self.eng.plan, []

        def plan(*a, **k):
            time.sleep(.4)
            return real(*a, **k)
        self.eng.plan = plan
        ts = [threading.Thread(target=lambda: got.append(self.eng.start("desk")["id"])) for _ in range(4)]
        [t.start() for t in ts]
        [t.join(20) for t in ts]
        self.assertEqual((len(got), len(set(got))), (4, 1))
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM sessions")["n"], 1)
        self.assertNotEqual(self.eng.start("desk")["id"], got[0])     # a later start is a new one, as before

    def test_opening_today_gets_the_topic_ready_once(self):
        self.slow.go.set()
        for _ in range(3):
            self.eng.now("phone")
        for t in threading.enumerate():
            if t.name.startswith("study-ready"):
                t.join(10)
        self.assertEqual(self.slow.lessons(), 1)
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM lessons")["n"], 1)




class TestDayReadyAtMidnight(Base):
    """The day's lesson and questions are written at 12:05 am, so START finds them there."""
    def setUp(self):
        super().setUp()
        self.load("Chemistry")

    def at(self, hh, mm):
        from datetime import datetime
        from cyph.core.study import TZ, today
        return datetime.combine(today(), datetime.min.time(), TZ).replace(hour=hh, minute=mm)

    def test_nothing_before_five_past_midnight_then_once_a_day(self):
        self.assertFalse(self.eng.prepare_day(self.at(0, 4)))
        self.assertIsNone(self.svc.store.one("SELECT 1 FROM lessons"))
        self.assertTrue(self.eng.prepare_day(self.at(0, 6)))
        self.assertIsNotNone(self.svc.store.one("SELECT 1 FROM lessons"))
        asked = len(self.svc.ai.calls)
        self.assertFalse(self.eng.prepare_day(self.at(9, 0)))          # already done today
        self.svc.background = True
        try:
            self.eng.now("desk")                                       # Today does not write it a second time
        finally:
            self.svc.background = False
        self.assertEqual(len(self.svc.ai.calls), asked)

    def test_the_clock_keeps_checking_and_never_dies_on_an_error(self):
        seen = []

        def prep(at=None):
            seen.append(1)
            raise RuntimeError("model down")
        self.eng.prepare_day = prep
        stop = self.eng.keep_days_ready(every=0.01)
        time.sleep(0.2)
        stop.set()
        self.assertGreater(len(seen), 2)


del Base      # its own tests run in test_core_session
