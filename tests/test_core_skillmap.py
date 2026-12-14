import json
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from cyph.core import answers, skillmap, syllabus
from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.skillmap import ROOT_ASK
from cyph.core.study import StudyError, new_id, now_iso
from cyph.memory import MemoryStore
from tests.test_core_dissect import SIGN, DissectAI, DissectBase
from tests.test_core_mistakes import LESSON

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


class SkillAI(DissectAI):
    def __init__(self):
        super().__init__()
        self.root = None
        self.roots = 0

    def generate(self, system, prompt, parts=()):
        if ROOT_ASK in prompt:
            self.calls.append(prompt)
            self.roots += 1
            if isinstance(self.root, Exception):
                raise self.root
            return self.root if isinstance(self.root, str) else json.dumps(self.root)
        return super().generate(system, prompt, parts)

    def generate_light(self, system, prompt, parts=()):
        return self.generate(system, prompt, parts)


class SkillBase(DissectBase):
    def setUp(self):
        super().setUp()
        self.ai = SkillAI()
        self.svc.ai = self.ai
        self.store.run("DELETE FROM kv WHERE k LIKE 'syllabus:%'")
        self.store.seed()

    def code_topic(self, code: str) -> str:
        prefix = code.split(".", 1)[0]
        sid = next(s["id"] for s in self.store.subjects() if syllabus.subject_key(s["name"]) == prefix)
        row = self.store.one("SELECT id FROM topics WHERE subject_id=? AND code=?", (sid, code))
        assert row, f"missing seeded topic {code}"
        return row["id"]

    def mistake(self, code, skill, etype="sign", state="confirmed", days_ago=0, root="", root_state="", root_at=""):
        prefix = code.split(".", 1)[0]
        sid = next(s["id"] for s in self.store.subjects() if syllabus.subject_key(s["name"]) == prefix)
        tid = self.code_topic(code)
        pid = new_id("p")
        self.store.run("INSERT INTO patterns(id, name, etype, created) VALUES(?,?,?,?)", (pid, "Sign slip", etype, now_iso()))
        qid = new_id("q")
        qtxt = "A particle moves so that s = 2t³ − 9t² + 12t…"
        self.store.run("INSERT INTO questions(id, subject_id, topic_id, origin, text, marks, state, created) VALUES(?,?,?,?,?,?,?,?)",
                       (qid, sid, tid, "source", qtxt, 3, "active", now_iso()))
        aid = new_id("a")
        self.store.run("INSERT INTO attempts(id, subject_id, topic_id, kind, prompt, answer, score, max, at, question_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
                       (aid, sid, tid, "full", qtxt, "t² − 3t − 2 = 0", 1, 3, now_iso(), qid))
        mid = new_id("m")
        self.store.run("INSERT INTO mistakes(id, attempt_id, question_id, subject_id, topic_id, pattern_id, etype, skill, line, his, right, why, "
                       "question, lines, read, conf, state, checked, at, root, root_state, root_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (mid, aid, qid, sid, tid, pid, etype, skill, 2, "t² − 3t − 2 = 0", "t² − 3t + 2 = 0", "+12 ÷ 6 is +2",
                        qtxt, "[]", "t² − 3t − 2 = 0", 1.0, state, "sympy", now_iso(), root, root_state, root_at))
        return mid

    def typed_mistake_in(self, code: str):
        self.ai.dissect = {**SIGN, "skill": "dividing through by 6"}
        tid = self.code_topic(code)
        sid = self.store.one("SELECT subject_id FROM topics WHERE id=?", (tid,))["subject_id"]
        q = self.ask()
        self.store.run("UPDATE questions SET subject_id=?, topic_id=? WHERE id=?", (sid, tid, q["id"]))
        s = self.eng.start("desk", "topic", tid)
        while s.get("step") and s["step"]["type"] == "card":
            self.eng.answer(s["id"], {"rating": 3})
            s = self.eng.next(s["id"])
        return self.eng.answer(s["id"], {"answer": "x^2 - 5x + 6 = 0\n(x+2)(x+3) = 0\nx = -2 or x = -3"})


class TestTrace(SkillBase):
    def test_one_matching_skill_is_asked_without_a_model_call(self):
        mid = self.mistake("physics.u.kinematics", "dividing through by 6")
        self.assertEqual(self.eng.skills.trace(mid), "signs")
        v = self.eng.skills.view(mid)
        self.assertEqual((v["state"], v["subject"], v["level"]), ("asked", "Math", "lower"))
        self.assertEqual(v["ask"], "Expand −3(x − 4). What is the constant term?")
        self.assertNotIn("answer", v)
        self.assertEqual(self.ai.roots, 0)

    def test_two_matches_let_the_model_pick_only_between_them(self):
        mid = self.mistake("physics.u.kinematics", "rearranging the quadratic")
        self.ai.root = {"skill": "quadratics"}
        self.assertEqual(self.eng.skills.trace(mid), "quadratics")
        self.assertIn("rearranging: Rearranging formulae", self.ai.calls[-1])
        self.assertNotIn("gradient", self.ai.calls[-1])

    def test_a_model_failure_or_an_outside_id_is_no_root(self):
        for bad in ("not json", {"skill": "gradient"}, {"skill": ""}, RuntimeError("down")):
            mid = self.mistake("physics.u.kinematics", "rearranging the quadratic"); self.ai.root = bad
            self.assertIsNone(self.eng.skills.trace(mid))
            row = self.store.one("SELECT root, root_state FROM mistakes WHERE id=?", (mid,))
            self.assertEqual((row["root"], row["root_state"]), ("", ""))
        self.assertEqual(self.eng.flags(), [])

    def test_no_root_for_its_own_topic_units_open_rows_or_no_words(self):
        cases = [self.mistake("math.u.quadratic-equations-and-functions", "factorising"),
                 self.mistake("physics.u.kinematics", "dividing through by 6", etype="units"),
                 self.mistake("physics.u.kinematics", "dividing through by 6", state="open"),
                 self.mistake("physics.u.kinematics", "reading the graph axes")]
        self.assertEqual([self.eng.skills.trace(m) for m in cases], [None] * 4)
        self.assertEqual(self.ai.roots, 0)

    def test_a_recent_verdict_is_reused_not_asked_again(self):
        self.mistake("physics.u.kinematics", "dividing through", root="signs", root_state="confirmed", root_at=now_iso())
        mid = self.mistake("amath.u.kinematics", "expanding brackets")
        self.eng.skills.trace(mid)
        self.assertEqual(self.eng.skills.view(mid)["state"], "confirmed")

    def test_trace_twice_asks_once(self):
        mid = self.mistake("physics.u.kinematics", "rearranging the quadratic"); self.ai.root = {"skill": "quadratics"}
        self.eng.skills.trace(mid); self.eng.skills.trace(mid)
        self.assertEqual(self.ai.roots, 1)
        self.assertEqual(self.store.one("SELECT root_q FROM mistakes WHERE id=?", (mid,))["root_q"], 0)

    def test_a_miss_is_logged_with_phrase_and_topic(self):
        mid = self.mistake("physics.u.kinematics", "reading the graph axes")
        with self.assertLogs("cyph.study", level="INFO") as log:
            self.eng.skills.trace(mid)
        self.assertTrue(any("'reading the graph axes'" in m and "physics.u.kinematics" in m for m in log.output))

    def test_checks_rotate(self):
        a = self.mistake("physics.u.kinematics", "dividing through"); self.eng.skills.trace(a)
        b = self.mistake("amath.u.kinematics", "dividing through"); self.eng.skills.trace(b)
        self.assertNotEqual(self.eng.skills.view(a)["ask"], self.eng.skills.view(b)["ask"])

    def test_a_typed_dissection_carries_its_root(self):
        d = self.typed_mistake_in("physics.u.kinematics")["dissect"]
        self.assertEqual(d["root"]["skill"], "signs")


class TestAnswer(SkillBase):
    def setUp(self):
        super().setUp()
        self.mid = self.mistake("physics.u.kinematics", "dividing through by 6")
        self.eng.skills.trace(self.mid)

    def test_a_wrong_answer_confirms_flags_and_records_marked_work(self):
        v = self.eng.skills.answer(self.mid, "-12")["root"]
        self.assertEqual(v["state"], "confirmed")
        home = self.code_topic("math.l.algebraic-manipulation-and-formulae")
        self.assertEqual([(f["topic_id"], f["reason"]) for f in self.eng.flags()], [(home, "root of a Physics mistake")])
        a = self.store.one("SELECT kind, score, max, topic_id FROM attempts WHERE kind='quick'")
        self.assertEqual((a["kind"], a["score"], a["max"], a["topic_id"]), ("quick", 0, 1, home))

    def test_a_right_answer_clears_and_blames_nothing(self):
        self.assertEqual(self.eng.skills.answer(self.mid, "12")["root"]["state"], "cleared")
        self.assertEqual(self.eng.flags(), [])
        self.assertEqual(self.eng.skills.traced(), [])

    def test_not_one_number_changes_nothing(self):
        for junk in ("idk", "", "2 or 3 maybe", "12 or -12", "12, 13"):
            with self.assertRaises(StudyError) as e: self.eng.skills.answer(self.mid, junk)
            self.assertEqual(e.exception.code, 422)
        self.assertEqual(self.eng.skills.view(self.mid)["state"], "asked")
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM attempts WHERE kind='quick'")["n"], 0)

    def test_answering_twice_or_after_skip_is_409(self):
        self.eng.skills.answer(self.mid, "12")
        with self.assertRaises(StudyError) as e: self.eng.skills.answer(self.mid, "-12")
        self.assertEqual(e.exception.code, 409)
        other = self.mistake("chemistry.u.chemical-calculations-mole-concept", "mole ratio"); self.eng.skills.trace(other)
        self.assertIsNone(self.eng.skills.skip(other)["root"])
        with self.assertRaises(StudyError) as e: self.eng.skills.answer(other, "0.6")
        self.assertEqual(e.exception.code, 409)
        self.assertIsNone(self.eng.skills.view(other))

    def test_unanswered_checks_wait_on_today(self):
        rc = self.eng.now("desk")["root_checks"]
        self.assertEqual([(r["mistake_id"], r["state"], r["ask"]) for r in rc],
                         [(self.mid, "asked", "Expand −3(x − 4). What is the constant term?")])
        self.assertNotIn("answer", rc[0])
        self.eng.skills.answer(self.mid, "12")
        self.assertEqual(self.eng.now("desk")["root_checks"], [])

    def test_a_confirmed_lower_sec_root_is_traced_for_weak_spots(self):
        self.eng.skills.answer(self.mid, "-12")
        t = self.eng.skills.traced()
        self.assertEqual([(x["skill"], x["from"], x["level"]) for x in t], [("signs", "Physics", "lower")])
        self.assertEqual(self.eng.now("desk")["roots"], t)

    def test_the_lesson_says_you_need_the_root_first(self):
        self.eng.skills.answer(self.mid, "-12"); self.ai.mlesson = LESSON
        L = self.eng.mistakes.lesson(self.mid)
        self.assertEqual(L["scenes"][2]["text"], "You need Signs when expanding and dividing first. Two minutes on that, then back to this.")
        self.assertEqual(L["scenes"][2]["action"], {"label": "Two minutes on Signs when expanding and dividing", "kind": "topic",
                                                    "id": self.code_topic("math.l.algebraic-manipulation-and-formulae")})
        self.assertEqual(L["root"]["skill"], "signs")


class TestRootApi(SkillBase):
    def setUp(self):
        super().setUp()
        self.devices = DeviceStore(self.root / "devices.db")
        deps = Deps(devices=self.devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None,
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=self.svc)
        self.client = TestClient(create_app(deps))
        r = self.client.post("/pair", json={"code": self.devices.new_pair_code(), "name": "t"})
        self.h = {"Authorization": "Bearer " + r.json()["token"]}
        self.mid = self.mistake("physics.u.kinematics", "dividing through by 6")
        self.eng.skills.trace(self.mid)

    def tearDown(self):
        self.client.close()
        self.devices.close()
        super().tearDown()

    def test_answer_over_http(self):
        r = self.client.post(f"/study/mistakes/{self.mid}/root", headers=self.h, json={"text": "-12"})
        self.assertEqual((r.status_code, r.json()["root"]["state"]), (200, "confirmed"))
        g = self.client.get(f"/study/mistakes/{self.mid}/root", headers=self.h)
        self.assertEqual((g.status_code, g.json()["root"]["state"]), (200, "confirmed"))

    def test_not_a_number_is_422_over_http(self):
        self.assertEqual(self.client.post(f"/study/mistakes/{self.mid}/root", headers=self.h, json={"text": "idk"}).status_code, 422)

    def test_skip_over_http(self):
        r = self.client.post(f"/study/mistakes/{self.mid}/root", headers=self.h, json={"skip": True})
        self.assertEqual((r.status_code, r.json()), (200, {"root": None}))

    def test_root_needs_a_token(self):
        self.assertEqual(self.client.post(f"/study/mistakes/{self.mid}/root", json={"text": "12"}).status_code, 401)
        self.assertEqual(self.client.get(f"/study/mistakes/{self.mid}/root").status_code, 401)


if __name__ == "__main__":
    unittest.main()
