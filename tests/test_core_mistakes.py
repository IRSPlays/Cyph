import json
import unittest
from datetime import datetime

from cyph.clock import TZ
from cyph.core.study import StudyError, new_id, now_iso, today
from tests.test_core_dissect import SIGN, DissectBase
from tests.test_core_session import QUAD

ON = datetime(2026, 12, 10, 20, 0, tzinfo=TZ)


class TestPatterns(DissectBase):
    def test_weeks_and_trend(self):
        self.seed("Sign slip", self.math, 60, on=ON); self.seed("Sign slip", self.math, 20, on=ON)
        p = self.eng.mistakes.patterns(on=ON)[0]
        self.assertEqual(len(p["weeks"]), 8); self.assertEqual(sum(p["weeks"]), 1)   # 60 days is outside 8 weeks (56 days)
        self.assertEqual((p["count"], p["trend"]), (2, "fading"))
        self.seed("Sign slip", self.math, 3, on=ON)
        p = self.eng.mistakes.patterns(on=ON)[0]
        self.assertEqual((p["trend"], p["weeks"][7]), ("still", 1))

    def test_a_mistake_at_the_edge_of_the_window_lands_in_the_right_week(self):
        for d in (0, 7, 50, 56):
            self.seed("Sign slip", self.math, d, on=ON)
        self.assertEqual(self.eng.mistakes.patterns(on=ON)[0]["weeks"], [2, 0, 0, 0, 0, 0, 0, 2])

    def test_open_picture_mistakes_do_not_count(self):
        self.seed("Sign slip", self.math, 1, state="open", on=ON)
        self.assertEqual(self.eng.mistakes.patterns(on=ON), [])

    def test_one_pattern_spans_subjects(self):
        self.seed("Sign slip", self.math, 2, on=ON); self.seed("Sign slip", self.physics, 4, on=ON)
        p = self.eng.mistakes.patterns(on=ON)[0]
        self.assertEqual(sorted(p["subjects"]), ["Math", "Physics"])
        self.assertEqual(len(self.eng.mistakes.patterns(self.physics, on=ON)), 1)

    def test_example_is_the_latest_wrong_to_right(self):
        self.ai.dissect = SIGN; self.typed_mistake()
        p = self.eng.mistakes.patterns()[0]
        self.assertEqual((p["example"]["his"], p["example"]["right"]), ("(x+2)(x+3) = 0", "(x-2)(x-3) = 0"))
        self.assertEqual((p["label"], p["drill"]), ("Sign slip", {"state": "none", "id": None}))

    def test_still_comes_before_fading(self):
        self.seed("Units", self.math, 30, on=ON); self.seed("Sign slip", self.math, 2, on=ON)
        self.assertEqual([p["name"] for p in self.eng.mistakes.patterns(on=ON)], ["Sign slip", "Units"])

    def test_a_pattern_with_every_mistake_removed_is_hidden(self):
        self.seed("Sign slip", self.math, 2, on=ON); self.store.run("DELETE FROM mistakes")
        self.assertEqual(self.eng.mistakes.patterns(on=ON), [])
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM patterns")["n"], 1)


DRILL_QS = [{**QUAD, "ref": "", "marks": m, "text": t, "scheme": [{"point": "x = 2 or x = 3", "marks": m, "type": "B", "final": True}]}
            for m, t in ((1, "Factorise x^2 - 5x + 6."), (2, "Solve x^2 - 5x + 6 = 0 by factorising."), (1, "Which factors give -5x and +6?"))]
DRILL_CARDS = [{"front": "-5x and +6: the signs of the factors?", "back": "Both negative: (x-2)(x-3)"},
               {"front": "Check a factorisation how?", "back": "Expand it back out"}]


class TestDrills(DissectBase):
    def setUp(self):
        super().setUp()
        for d in (1, 4, 9):
            self.pid = self.seed("Sign slip", self.math, d, topic_id=self.topic)
        self.ai.drill = {"questions": DRILL_QS, "cards": DRILL_CARDS}
        self.ai.solve = "x = 2 or x = 3"

    def test_a_drill_is_three_verified_questions_on_his_topic_and_draft_cards(self):
        d = self.eng.mistakes.make_drill(self.pid)
        rows = [self.store.one("SELECT origin, topic_id FROM questions WHERE id=?", (q,)) for q in d["questions"]]
        self.assertEqual(len(rows), 3)
        self.assertEqual({(r["origin"], r["topic_id"]) for r in rows}, {("drill", self.topic)})
        self.assertEqual({self.store.one("SELECT state FROM cards WHERE id=?", (c,))["state"] for c in d["cards"]}, {"draft"})

    def test_drill_questions_never_leak_into_topic_practice_or_counts(self):
        self.eng.mistakes.make_drill(self.pid)
        picked = self.eng._questions_for(self.eng._topic(self.topic), 10, "desk")
        self.assertFalse(any(q["origin"] == "drill" for q in picked))
        self.assertEqual(next(t for t in self.eng.topics() if t["id"] == self.topic)["questions"], 0)

    def test_a_drill_that_cannot_fit_the_phone_leaves_his_open_session(self):
        open_sid = new_id("z")
        self.store.run("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)", (open_sid, today().isoformat(), "normal", "phone", "[]", 0, "open", now_iso(), None, "{}"))
        self.eng._ensure_quick = lambda q: False                        # no drill question can be cut down to taps
        with self.assertRaises(StudyError) as e: self.eng.start("phone", "drill", pattern_id=self.pid)
        self.assertEqual(e.exception.code, 409)
        self.assertEqual(self.store.one("SELECT state FROM sessions WHERE id=?", (open_sid,))["state"], "open")

    def test_a_failed_drill_is_502_and_his_open_session_survives(self):
        open_sid = new_id("z")                                          # an open session row, as Engine.start writes it
        self.store.run("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)", (open_sid, today().isoformat(), "normal", "desk", "[]", 0, "open", now_iso(), None, "{}"))
        self.ai.solve = "x = 99"
        with self.assertRaises(StudyError) as e: self.eng.start("desk", "drill", pattern_id=self.pid)
        self.assertEqual(e.exception.code, 502)
        self.assertEqual(self.store.one("SELECT state FROM sessions WHERE id=?", (open_sid,))["state"], "open")
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM drills")["n"], 0)

    def test_three_recent_hits_put_one_drill_in_a_30_minute_mission(self):
        p = self.eng.plan("desk", minutes=30)
        self.assertEqual([s["kind"] for s in p["steps"]].count("drill"), 1)
        self.assertEqual(p["drill"], self.pid)
        self.assertLessEqual(sum(s["min"] for s in p["steps"]), 30)

    def test_a_failed_drill_is_not_offered_again_today(self):
        self.ai.drill = "not json"
        with self.assertRaises(StudyError): self.eng.mistakes.make_drill(self.pid)
        self.assertIsNone(self.eng.mistakes.due_pattern())
        self.assertNotIn("drill", [s["kind"] for s in self.eng.plan("desk", minutes=30)["steps"]])

    def test_a_failed_drill_is_still_not_offered_after_a_restart(self):      # review M9
        self.ai.drill = "not json"
        with self.assertRaises(StudyError): self.eng.mistakes.make_drill(self.pid)
        from cyph.core.mistakes import Mistakes
        self.assertIsNone(Mistakes(self.eng).due_pattern())

    def test_a_drill_step_with_no_questions_is_dropped_from_the_mission(self):   # review M7
        self.ask()                                                       # one ordinary question that fits the phone
        self.eng._ensure_quick = lambda q: q["origin"] != "drill"       # no drill question can be cut down to taps
        self.eng.writing = lambda sid: False
        self.eng.start("phone", minutes=30)
        row = self.store.one("SELECT steps, info FROM sessions WHERE state='open'")
        self.assertTrue(any(x["type"] == "question" for x in json.loads(row["steps"])))
        self.assertNotIn("drill", [x["kind"] for x in json.loads(row["info"])["steps"]])

    def test_a_due_pattern_gets_its_drill_written_ahead_of_start(self):      # review M6
        self.store.run("DELETE FROM mistakes"); self.store.run("DELETE FROM patterns")
        self.ai.dissect = SIGN
        for _ in range(3):
            self.typed_mistake()
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM drills")["n"], 1)
        n = self.ai.drills
        self.eng.start("desk", minutes=30)
        self.assertEqual(self.ai.drills, n)                              # Start reused it: no model call while he waits

    def test_flagging_not_in_notes_bins_the_drill_questions_too(self):       # review M12
        d = self.eng.mistakes.make_drill(self.pid)
        self.eng.flag_question(d["questions"][0], "not_in_notes")
        self.assertEqual({self.store.one("SELECT state FROM questions WHERE id=?", (q,))["state"] for q in d["questions"]}, {"binned"})

    def test_a_done_drill_reads_done_and_is_not_due(self):
        d = self.eng.mistakes.make_drill(self.pid)
        for qid in d["questions"]:
            self.store.add_attempt(self.math, "Quadratics", "full", "q", "a", 1, 1, "", "", qid)
        self.assertEqual(self.eng.mistakes.patterns()[0]["drill"], {"state": "done", "id": d["id"]})
        self.assertIsNone(self.eng.mistakes.due_pattern())

    def test_a_binned_drill_question_does_not_keep_the_drill_open(self):
        d = self.eng.mistakes.make_drill(self.pid)
        self.store.run("UPDATE questions SET state='binned' WHERE id=?", (d["questions"][0],))
        for qid in d["questions"][1:]:
            self.store.add_attempt(self.math, "Quadratics", "full", "q", "a", 1, 1, "", "", qid)
        self.assertEqual(self.eng.mistakes.drill_state(self.pid), {"state": "done", "id": d["id"]})

    def test_a_drill_with_every_question_binned_is_written_fresh_on_the_pc(self):
        d = self.eng.mistakes.make_drill(self.pid)
        self.store.run(f"UPDATE questions SET state='binned' WHERE id IN ({','.join('?' * len(d['questions']))})", tuple(d["questions"]))
        self.eng.start("desk", "drill", pattern_id=self.pid)              # was: "None of that drill fits the phone" on the PC
        self.assertNotEqual(self.eng.mistakes.drill_state(self.pid)["id"], d["id"])

    def test_a_half_answered_drill_is_not_served_again(self):
        d = self.eng.mistakes.make_drill(self.pid)
        for qid in d["questions"]:                                     # he answered all of it, then a bin made it read open
            self.store.add_attempt(self.math, "Quadratics", "full", "q", "a", 1, 1, "", "", qid)
        self.assertNotEqual(self.eng.mistakes.make_drill(self.pid)["id"], d["id"])


LESSON = {"title": "Signs in factorising", "hook": "Add to b, multiply to c.", "why": "-5x needs two negative numbers.",
          "scenes": [{"type": "callout", "tone": "idea", "say": "Two numbers that multiply to +6 and add to -5.", "text": "Multiply to c, add to b."},
                     {"type": "callout", "tone": "mnemonic", "say": "Signs follow b.", "text": "Signs follow b."},
                     {"type": "expand", "say": "Check by expanding.", "lines": [{"tex": "(x-2)(x-3)", "note": "fixed"}, {"tex": "x^2-5x+6", "note": "matches"}]}],
          "analogy": None, "memory": {"mnemonic": "Signs follow b", "tips": []},
          "check": {"ask": "Factorise x^2 - 7x + 12.", "options": ["(x+3)(x+4)", "(x-3)(x-4)"], "answer": 1, "why": "Both negative."},
          "source": "Quadratics notes"}


class TestLessons(DissectBase):
    def setUp(self):
        super().setUp()
        self.typed_mistake()
        self.mid = self.store.one("SELECT id FROM mistakes ORDER BY at DESC")["id"]
        nid = self.store.add_note(self.math, "Quadratics notes", "Factorise: find two numbers that multiply to c and add to b.")["id"]
        self.store.run("UPDATE notes SET topic_id=? WHERE id=?", (self.topic, nid))

    def seed_mistake(self, his, right):
        m = self.store.one("SELECT * FROM mistakes WHERE id=?", (self.mid,))
        mid = new_id("m")
        self.store.run("INSERT INTO mistakes(id, subject_id, topic_id, pattern_id, etype, skill, line, his, right, why, question, lines, state, checked, at) "
                       "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (mid, m["subject_id"], m["topic_id"], m["pattern_id"], m["etype"], m["skill"], 2, his, right, "-7x needs two negatives.",
                        "Solve it.", "[]", "confirmed", "sympy", now_iso()))
        return mid

    def test_the_lesson_starts_from_what_he_wrote(self):
        self.ai.mlesson = LESSON
        L = self.eng.mistakes.lesson(self.mid)
        self.assertEqual([s["type"] for s in L["scenes"][:2]], ["compare", "callout"])
        self.assertEqual(L["scenes"][0]["left"]["items"], ["(x+2)(x+3) = 0"])
        self.assertIn("check", L); self.assertEqual(L["source"], "Quadratics notes")

    def test_cached_per_topic_and_type_but_personal_first_scene(self):
        self.ai.mlesson = LESSON; self.eng.mistakes.lesson(self.mid); n = self.ai.lessons
        other = self.seed_mistake(his="(x+1)(x+6) = 0", right="(x-1)(x-6) = 0")      # same topic, same etype
        L2 = self.eng.mistakes.lesson(other)
        self.assertEqual(self.ai.lessons, n)
        self.assertEqual(L2["scenes"][0]["left"]["items"], ["(x+1)(x+6) = 0"])
        self.assertEqual(L2["scenes"][1]["text"], "-7x needs two negatives.")

    def test_only_an_exact_analogy_is_kept(self):
        self.ai.mlesson = {**LESSON, "analogy": {"text": "Like a seesaw.", "exact": False}}
        self.assertFalse(any("seesaw" in s.get("text", "") for s in self.eng.mistakes.lesson(self.mid)["scenes"]))
        self.ai.mlesson = {**LESSON, "analogy": {"text": "Like a seesaw.", "exact": True}}
        L = self.eng.mistakes.lesson(self.mid, fresh=True)
        self.assertEqual(sum("seesaw" in s.get("text", "") for s in L["scenes"]), 1)
        self.assertIn("seesaw", L["scenes"][3]["text"])                 # right after the first cached scene

    def test_no_check_means_no_lesson_and_no_cache(self):
        self.ai.mlesson = {**LESSON, "check": None}
        with self.assertRaises(StudyError) as e: self.eng.mistakes.lesson(self.mid)
        self.assertEqual(e.exception.code, 502)
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistake_lessons")["n"], 0)

    def test_a_model_failure_is_502(self):
        self.ai.mlesson = "not json"
        with self.assertRaises(StudyError) as e: self.eng.mistakes.lesson(self.mid)
        self.assertEqual(e.exception.code, 502)

    def test_scenes_named_by_kind_still_build(self):
        # the real model (2026-12-14) named every scene's field "kind", and every lesson failed
        self.ai.mlesson = {**LESSON, "scenes": [{("kind" if k == "type" else k): v for k, v in s.items()} for s in LESSON["scenes"]]}
        L = self.eng.mistakes.lesson(self.mid)
        self.assertIn("expand", [s["type"] for s in L["scenes"]])

    def test_the_prompt_names_the_type_field(self):
        self.ai.mlesson = LESSON
        self.eng.mistakes.lesson(self.mid)
        sent = next(c for c in self.ai.calls if "Teach from his mistake" in c)
        self.assertIn('"type"', sent[sent.index("scenes"):])

    def test_a_failed_lesson_logs_the_type_only(self):
        def boom(*a, **k): raise ValueError("his step (x+2)(x+3) and the prompt text")
        self.ai.generate = boom
        with self.assertLogs("cyph.core.mistakes", "WARNING") as logs, self.assertRaises(StudyError):
            self.eng.mistakes.lesson(self.mid)
        self.assertIn("ValueError", "\n".join(logs.output))
        self.assertNotIn("(x+2)", "\n".join(logs.output))

    def test_no_known_right_step_uses_his_fix_or_leaves_the_side_out(self):   # review M2
        self.ai.mlesson = LESSON
        self.store.run("UPDATE mistakes SET right='' WHERE id=?", (self.mid,))
        first = self.eng.mistakes.lesson(self.mid)["scenes"][0]
        self.assertNotIn("", first.get("right", {}).get("items", ["x"]))
        self.assertFalse(first["type"] == "compare" and not first["right"]["items"])
        self.ai.judge = {"ok": True}
        self.eng.dissect.fix(self.mid, "(x-2)(x-3) = 0")
        first = self.eng.mistakes.lesson(self.mid)["scenes"][0]
        self.assertEqual(first["right"]["items"], ["(x-2)(x-3) = 0"])

    def test_a_made_up_source_is_not_cited(self):
        self.ai.mlesson = {**LESSON, "source": "Chapter 9 of a book"}
        self.assertEqual(self.eng.mistakes.lesson(self.mid)["source"], "")

    def test_no_topic_means_no_cache(self):
        self.store.run("UPDATE mistakes SET topic_id='' WHERE id=?", (self.mid,)); self.ai.mlesson = LESSON
        self.eng.mistakes.lesson(self.mid); self.eng.mistakes.lesson(self.mid)
        self.assertEqual(self.ai.lessons, 2)
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistake_lessons")["n"], 0)

    def test_his_projects_reach_the_prompt(self):
        self.eng.projects = lambda: "building a robot arm"; self.ai.mlesson = LESSON
        self.eng.mistakes.lesson(self.mid)
        self.assertIn("building a robot arm", self.ai.calls[-1])
        self.assertIn("Quadratics notes", self.ai.calls[-1])
        self.assertIn("O-Level syllabus", self.ai.calls[-1])

    def test_an_unknown_mistake_is_404(self):
        with self.assertRaises(StudyError) as e: self.eng.mistakes.lesson("nope")
        self.assertEqual(e.exception.code, 404)


class TestMistakeApi(DissectBase):
    def setUp(self):
        super().setUp()
        from fastapi.testclient import TestClient
        from cyph.core.app import Deps, create_app
        from cyph.core.devices import DeviceStore
        from cyph.core.limiter import Limiter
        from cyph.memory import MemoryStore
        self.devices = DeviceStore(self.root / "devices.db")
        class Hub:
            def publish(s, m): pass
        deps = Deps(devices=self.devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None, log=lambda *a: None,
                    pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=Hub(), study=self.svc)
        self.client = TestClient(create_app(deps))
        r = self.client.post("/pair", json={"code": self.devices.new_pair_code(), "name": "t"})
        self.h = {"Authorization": "Bearer " + r.json()["token"]}

    def tearDown(self):
        self.devices.close()
        super().tearDown()

    def test_fix_and_list_over_http(self):
        self.typed_mistake()
        mid = self.store.one("SELECT id FROM mistakes")["id"]
        r = self.client.post(f"/study/mistakes/{mid}/fix", json={"text": "(x-2)(x-3) = 0"}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text); self.assertTrue(r.json()["ok"])
        r = self.client.get("/study/mistakes", headers=self.h)
        self.assertEqual(r.json()["patterns"][0]["count"], 1)
        self.assertEqual(len(self.client.get("/study/mistakes?subject=Physics", headers=self.h).json()["patterns"]), 0)
        self.assertEqual(len(self.client.get("/study/mistakes?subject=Math", headers=self.h).json()["patterns"]), 1)

    def test_unknown_mistake_is_404(self):
        for path, body in (("fix", {"text": "x"}), ("confirm", {"ok": True}), ("lesson", {})):
            r = self.client.post(f"/study/mistakes/nope/{path}", json=body, headers=self.h)
            self.assertEqual((r.status_code, r.json()["detail"]), (404, "no such mistake"))

    def test_needs_a_token(self):
        self.assertEqual(self.client.get("/study/mistakes").status_code, 401)

    def test_drill_session_over_http(self):
        for d in (1, 4, 9):
            pid = self.seed("Sign slip", self.math, d, topic_id=self.topic)
        self.ai.drill = {"questions": DRILL_QS, "cards": DRILL_CARDS}
        self.ai.solve = "x = 2 or x = 3"
        r = self.client.post("/study/session", json={"device": "desk", "kind": "drill", "pattern": pid}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["types"], ["question"] * 3)


if __name__ == "__main__":
    unittest.main()
