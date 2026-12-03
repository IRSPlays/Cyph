"""Visual lessons: what the model may send is cleaned, what code builds is right, and a question on screen is not solved."""
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cyph.core import lessons as L                      # noqa: E402
from cyph.core.study import StudyError, StudyService, StudyStore   # noqa: E402


class Clean(unittest.TestCase):
    def test_unknown_scene_types_and_junk_are_dropped(self):
        got = L.clean_lesson({"title": "T", "scenes": [{"type": "script", "say": "x"}, {"type": "callout", "text": "ok"}, "junk", None]})
        self.assertEqual([s["type"] for s in got["scenes"]], ["callout"])

    def test_nothing_usable_is_none(self):
        self.assertIsNone(L.clean_lesson({"scenes": [{"type": "table"}]}))
        self.assertIsNone(L.clean_lesson("text"))

    def test_sizes_are_bounded(self):
        got = L.clean_lesson({"scenes": [{"type": "callout", "text": "a" * 5000, "say": "b" * 5000}] * 30})
        self.assertLessEqual(len(got["scenes"]), L.MAX_SCENES)
        self.assertLessEqual(len(got["scenes"][0]["text"]), 300)
        self.assertLessEqual(len(got["scenes"][0]["say"]), 260)

    def test_check_needs_a_valid_answer_index(self):
        base = {"scenes": [{"type": "callout", "text": "t"}]}
        self.assertNotIn("check", L.clean_lesson({**base, "check": {"ask": "q", "options": ["a", "b"], "answer": 5}}))
        self.assertIn("check", L.clean_lesson({**base, "check": {"ask": "q", "options": ["a", "b"], "answer": 1}}))

    def test_the_model_cannot_claim_it_was_built_by_code(self):
        got = L.clean_lesson({"made_by": "code", "scenes": [{"type": "callout", "text": "t"}]})
        self.assertEqual(got["made_by"], "code")                       # only lessons.binomial sets this, and it is not read from the model
        got = L.clean_lesson({"scenes": [{"type": "callout", "text": "t"}]})
        self.assertEqual(got["made_by"], "cyph")


class Plot(unittest.TestCase):
    def test_a_plain_expression_is_sampled(self):
        pts = L.plot_points("x^2 - 4x + 3", 0, 4, 4)
        self.assertEqual(pts, [[0.0, 3.0], [1.0, 0.0], [2.0, -1.0], [3.0, 0.0], [4.0, 3.0]])

    def test_anything_else_is_refused(self):
        for bad in ("__import__('os').system('x')", "x.__class__", "open('f')", "lambda: 1"):
            self.assertEqual(L.plot_points(bad, 0, 1), [], bad)


class Binomial(unittest.TestCase):
    def test_every_term_is_right_for_many_inputs(self):
        import sympy as sp
        x = sp.symbols("x")
        for a, b, n in ((1, 2, 4), (1, -2, 3), (2, 3, 5), (3, -1, 6), (1, 1, 7), (5, 2, 2)):
            les = L.binomial(a, b, n)
            exp = sp.Poly(sp.expand((a + b * x) ** n), x).all_coeffs()[::-1]
            table = next(s for s in les["scenes"] if s["type"] == "table")
            got = [int(re.match(r"-?\d+", r[4]).group()) for r in table["rows"]]
            self.assertEqual(got, [int(c) for c in exp], (a, b, n))
            ck = les["check"]
            self.assertEqual(int(ck["options"][ck["answer"]]), int(exp[2]), (a, b, n))
            self.assertEqual(len(set(ck["options"])), len(ck["options"]))
            self.assertEqual(les["made_by"], "code")

    def test_the_example_is_not_the_one_on_screen(self):
        self.assertEqual(L.sibling("(1 - 2x)^5"), (1, 3, 4))
        self.assertEqual(L.sibling("(1 + 2x)^4")[2], 3)

    def test_library_matches_the_topic_words(self):
        self.assertEqual(L.library_lesson("how do I remember binomial expansion")["topic"], "Binomial expansion")
        self.assertIsNone(L.library_lesson("what is a mole"))


class FakeAI:
    def __init__(self, reply):
        self.reply, self.calls = reply, []

    def generate(self, system, prompt, parts=()):
        self.calls.append((system, prompt))
        return self.reply

    def embed(self, texts):
        return [[0.0] * 26 for _ in texts]


class Chat(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = StudyStore(Path(self.tmp.name) / "study")
        self.sub = self.store.subject("Amath")

    def tearDown(self):
        try:
            self.store.close()
            self.tmp.cleanup()
        except OSError:
            pass                                                          # Windows keeps the sqlite file open a moment

    def svc(self, reply="{}"):
        self.ai = FakeAI(reply)
        return StudyService(self.store, self.ai, background=False)

    def test_he_writes_the_lesson_himself_even_for_a_topic_code_knows(self):
        reply = json.dumps({"say": "Here.", "lesson": {"title": "Mine", "scenes": [{"type": "callout", "text": "made for you"}]}})
        s = self.svc(reply)
        r = s.cyph("how do I remember binomial expansion?", self.sub["id"])
        self.assertEqual(r["lesson"]["title"], "Mine")
        self.assertEqual(r["lesson"]["made_by"], "cyph")
        self.assertIn("Pascal's triangle row 4", self.ai.calls[0][1])          # code hands him computed facts

    def test_code_is_the_net_when_the_model_fails(self):
        r = self.svc("not json").cyph("how do I remember binomial expansion?", self.sub["id"])
        self.assertEqual(r["lesson"]["made_by"], "code")

    def test_facts_given_to_him_are_not_the_question_on_screen(self):
        s = self.svc(json.dumps({"say": "ok", "lesson": None}))
        s.cyph("show me how", self.sub["id"], question="Expand $(1-2x)^5$", topic="Binomial expansion")
        self.assertNotIn("(1 - 2x)^{5}", self.ai.calls[0][1])

    def test_another_topic_goes_to_the_model_and_is_cleaned(self):
        reply = json.dumps({"say": "Here.", "lesson": {"title": "Moles", "scenes": [{"type": "callout", "text": "6.02e23"}, {"type": "evil", "x": 1}]}, "chips": ["more", ""]})
        s = self.svc(reply)
        r = s.cyph("explain moles to me", self.sub["id"])
        self.assertEqual([x["type"] for x in r["lesson"]["scenes"]], ["callout"])
        self.assertEqual(r["chips"], ["more"])
        self.assertEqual(r["lesson"]["made_by"], "cyph")

    def test_the_prompt_forbids_solving_the_question_on_screen(self):
        s = self.svc(json.dumps({"say": "ok", "lesson": None}))
        s.cyph("help", self.sub["id"], question="Find x if 2x = 6")
        self.assertIn("NEVER solve it", self.ai.calls[0][0])

    def test_a_garbled_reply_still_answers(self):
        r = self.svc("not json at all").cyph("explain moles", self.sub["id"])
        self.assertIsNone(r["lesson"])
        self.assertTrue(r["say"])

    def test_empty_message_is_refused(self):
        with self.assertRaises(StudyError):
            self.svc().cyph("  ", self.sub["id"])

    def test_cards_of_a_lesson_are_kept_approved(self):
        s = self.svc()
        r = s.save_lesson(self.sub["id"], "Binomial expansion", L.binomial()["cards"])
        self.assertEqual(r["saved"], 3)
        self.assertTrue(all(c["state"] == "approved" for c in r["cards"]))


if __name__ == "__main__":
    unittest.main()
