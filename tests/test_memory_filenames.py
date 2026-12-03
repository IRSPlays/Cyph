"""Edits the model aims at the wrong file name. It once copied the schema's "user|memory|people" as the file, and
every such edit was dropped without a trace (no new long-term memory for days)."""
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from cyph.digest import Digester
from cyph.memory import RULES, Curator, MemoryStore, file_key

CHAT = [("user", "my cousin Zed visits on fridays"), ("cyph", "Nice!")]
BAD = {"file": "user|memory|people", "action": "add", "text": "Haziq's cousin Zed visits on Fridays."}


class TestFileKey(unittest.TestCase):
    def test_accepts_the_names_a_model_might_write(self):
        for raw in ("user", "USER", " People ", "MEMORY.md", "people.md"):
            self.assertIn(file_key(raw), ("user", "memory", "people"), raw)

    def test_refuses_anything_else(self):
        for raw in ("user|memory|people", "", None, "notes", "user,people", 3):
            self.assertIsNone(file_key(raw), raw)

    def test_the_prompt_no_longer_shows_the_pipe_form(self):
        self.assertNotIn("user|memory|people", RULES)


class TestStoreNormalises(unittest.TestCase):
    def test_a_file_name_with_extension_or_case_is_applied(self):
        store = MemoryStore(Path(tempfile.mkdtemp()))
        res = store.apply([{"file": "USER.md", "action": "add", "text": "Haziq plays Valorant."}])
        self.assertEqual((len(res["applied"]), res["rejected"]), (1, []))
        self.assertEqual(store.entries("user"), ["Haziq plays Valorant."])


class TestMalformedAnswers(unittest.TestCase):
    """One odd answer from the model must never raise (it wedged the transcript and the digest in a retry loop)."""

    def setUp(self):
        self.store = MemoryStore(Path(tempfile.mkdtemp()))

    def test_a_list_where_the_file_word_belongs_is_one_refusal(self):
        res = self.store.apply([{"file": ["user"], "action": "add", "text": "x y z"},
                                {"file": "user", "action": "add", "text": "Haziq plays Valorant."}])
        self.assertEqual(len(res["applied"]), 1)
        self.assertEqual(len(res["rejected"]), 1)

    def test_a_bare_list_is_taken_as_the_ops(self):
        from cyph.memory import parse_json
        self.assertEqual(parse_json('[{"file": "user"}]'), {"ops": [{"file": "user"}]})
        self.assertEqual(parse_json('"nope"'), {})

    def test_curate_survives_a_list_answer(self):
        c = Curator(self.store, generate=lambda p: json.dumps([{"file": "user", "action": "add", "text": "Haziq likes tea."}]))
        res = c.curate(CHAT)
        self.assertEqual(self.store.entries("user"), ["Haziq likes tea."])
        self.assertEqual(len(res["applied"]), 1)

    def test_an_empty_consolidation_never_blanks_a_file(self):
        self.store.apply([{"file": "user", "action": "add", "text": "Haziq builds a robot arm."}])
        Curator(self.store, generate=lambda p: json.dumps({"entries": []})).consolidate("user")
        self.assertEqual(self.store.entries("user"), ["Haziq builds a robot arm."])


class TestRepair(unittest.TestCase):
    def setUp(self):
        self.store = MemoryStore(Path(tempfile.mkdtemp()))
        self.logs = []

    def curator(self, gen):
        return Curator(self.store, generate=gen, log=lambda lvl, msg: self.logs.append((lvl, msg)))

    def test_a_bad_file_is_asked_again_and_saved(self):
        calls = []

        def gen(prompt):
            calls.append(prompt)
            if len(calls) == 1:
                return json.dumps({"summary": "", "ops": [BAD]})
            return json.dumps({"ops": [{**BAD, "file": "people"}]})
        res = self.curator(gen).curate(CHAT)
        self.assertEqual(len(calls), 2)
        self.assertEqual(self.store.entries("people"), [BAD["text"]])
        self.assertEqual((len(res["applied"]), res["rejected"]), (1, []))

    def test_when_the_second_try_fails_too_it_is_said_out_loud(self):
        res = self.curator(lambda p: json.dumps({"summary": "", "ops": [BAD]})).curate(CHAT)
        self.assertEqual(len(res["rejected"]), 1)
        self.assertEqual([lvl for lvl, _ in self.logs], ["warn"])
        self.assertIn("unknown file", self.logs[0][1])
        self.assertNotIn("Zed", self.logs[0][1])          # reasons only, never what he said

    def test_a_broken_repair_does_not_raise(self):
        def gen(prompt):
            if "does not exist" in prompt:
                raise RuntimeError("Gemini is down")
            return json.dumps({"summary": "", "ops": [BAD]})
        res = self.curator(gen).curate(CHAT)
        self.assertEqual(len(res["rejected"]), 1)
        self.assertTrue(any("could not repair" in m for _, m in self.logs))

    def test_good_edits_cost_no_extra_call(self):
        calls = []

        def gen(prompt):
            calls.append(prompt)
            return json.dumps({"summary": "", "ops": [{**BAD, "file": "people"}]})
        self.curator(gen).curate(CHAT)
        self.assertEqual(len(calls), 1)


class TestDigestRepairs(unittest.TestCase):
    def test_the_nightly_review_repairs_and_reports(self):
        root = Path(tempfile.mkdtemp())
        store = MemoryStore(root / "mem")
        (store.root / "daily" / "2026-10-25.md").write_text("- 21:00 He talked about his cousin Zed.\n", encoding="utf-8")
        logs = []
        calls = []

        def gen(prompt):
            calls.append(prompt)
            ops = [BAD] if len(calls) == 1 else [{**BAD, "file": "people"}]
            return json.dumps({"summary": "", "ops": ops})
        log = lambda lvl, msg: logs.append((lvl, msg))  # noqa: E731
        res = Digester(store, Curator(store, generate=gen, log=log), state_path=root / "st.json", log=log).run(datetime(2026, 10, 25, 23, 0))
        self.assertEqual(store.entries("people"), [BAD["text"]])
        self.assertEqual(len(res["applied"]), 1)
        self.assertTrue(any("digest: 1 change(s)" in m for _, m in logs), logs)


if __name__ == "__main__":
    unittest.main()
