import json
import unittest
from unittest.mock import patch

from cyph.core import answers, skillmap, syllabus

GOOD_ENTRY = {"id": "ok", "name": "Percentage", "topic": "math.l.percentage", "used_by": ["physics.u.pressure"], "words": ["percent"],
              "checks": [{"text": "18 of 72 in %?", "answer": 25}, {"text": "30 of 120 in %?", "answer": 25}, {"text": "34 of 40 in %?", "answer": 85}]}


class TestSkillData(unittest.TestCase):
    def tearDown(self):
        skillmap._raw.cache_clear()

    def test_every_code_is_a_real_syllabus_topic(self):
        codes = {t["code"] for rows in syllabus.load().values() for t in rows}
        for s in skillmap.load():
            self.assertIn(s["topic"], codes, s["id"])
            self.assertTrue(set(s["used_by"]) <= codes, s["id"])

    def test_eight_skills_three_number_checks_each(self):
        sk = skillmap.load()
        self.assertEqual([s["id"] for s in sk], ["rearranging", "signs", "ratio", "gradient", "differentiation", "indices", "percentage", "quadratics"])
        for s in sk:
            self.assertEqual(len(s["checks"]), 3)
            for c in s["checks"]:
                ok, _ = answers.check(str(c["answer"]), answers.key_from({"kind": "number", "values": [c["answer"]]}))
                self.assertIs(ok, True, c["text"])          # every key is markable by the same code that marks him

    def test_candidates_cross_into_physics_kinematics(self):
        self.assertEqual([s["id"] for s in skillmap.candidates("physics.u.kinematics")],
                         ["rearranging", "signs", "gradient", "differentiation", "quadratics"])
        self.assertEqual(skillmap.candidates(""), [])
        self.assertEqual(skillmap.candidates("unfiled"), [])

    def test_a_skill_is_never_its_own_topics_root(self):
        raw = {"skills": [{**GOOD_ENTRY, "id": "a", "topic": "math.u.inequalities", "used_by": ["math.u.inequalities", "physics.u.pressure"]}]}
        with patch.object(skillmap, "_raw", return_value=json.dumps(raw)):
            self.assertEqual(skillmap.candidates("math.u.inequalities"), [])
            self.assertEqual([s["id"] for s in skillmap.candidates("physics.u.pressure")], ["a"])

    def test_bad_entries_are_dropped(self):
        raw = {"skills": [{**GOOD_ENTRY, "id": "two", "checks": GOOD_ENTRY["checks"][:2]},
                          {**GOOD_ENTRY, "id": "word", "checks": [*GOOD_ENTRY["checks"][:2], {"text": "q", "answer": "five"}]},
                          {**GOOD_ENTRY, "id": "home", "topic": ""},
                          {**GOOD_ENTRY, "id": "ok"}]}
        with patch.object(skillmap, "_raw", return_value=json.dumps(raw)):
            self.assertEqual([s["id"] for s in skillmap.load()], ["ok"])

    def test_load_returns_a_fresh_copy(self):
        skillmap.load()[0]["used_by"].append("x")
        self.assertNotIn("x", skillmap.load()[0]["used_by"])

    def test_matching_uses_his_skill_words(self):
        c = skillmap.candidates("physics.u.kinematics")
        self.assertEqual([s["id"] for s in skillmap.matching("dividing through by 6", c)], ["signs"])
        self.assertEqual([s["id"] for s in skillmap.matching("rearranging the quadratic", c)], ["rearranging", "quadratics"])
        self.assertEqual(skillmap.matching("reading the graph axes", c), [])
        self.assertEqual(skillmap.matching("", c), [])

    def test_a_broken_file_is_an_empty_map(self):
        with patch.object(skillmap, "_raw", return_value="{not json"):
            self.assertEqual(skillmap.load(), [])


if __name__ == "__main__":
    unittest.main()
