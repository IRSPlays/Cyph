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


del Base      # its own tests run in test_core_session
