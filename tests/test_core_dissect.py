import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from cyph.clock import TZ
from cyph.core import syllabus
from cyph.core.dissect import _box, balanced, first_break, ordinal, step_ok, week_count
from cyph.core.planner import Planner
from cyph.core.study import StudyError, StudyService, StudyStore, new_id, now_iso
from tests.test_core_session import QUAD, ROOTS, Base, FakeAI


class TestChecks(unittest.TestCase):
    def test_a_sign_slip_in_factorising_is_the_break(self):
        self.assertIs(step_ok("x^2 - 5x + 6 = 0", "(x-2)(x-3) = 0"), True)
        self.assertIs(step_ok("x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0"), False)
        self.assertEqual(first_break(["x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0", "x = -2 or x = -3"]), 2)

    def test_dividing_through_keeps_the_equation(self):
        self.assertIs(step_ok("6t^2 - 18t + 12 = 0", "t^2 - 3t + 2 = 0"), True)
        self.assertIs(step_ok("6t^2 - 18t + 12 = 0", "t^2 - 3t - 2 = 0"), False)

    def test_extra_roots_are_not_proof_of_a_slip(self):
        self.assertIsNone(step_ok("x = 2", "x^2 = 4"))          # squaring adds -2: superset
        self.assertIs(step_ok("x^2 = 4", "x = 2"), False)        # lost -2

    def test_untrusted_or_heavy_text_is_not_judged(self):
        for bad in ("__import__('os')", "exec(1)", "x^9 - 1 = 0", "so the answer is", "a" * 81):
            self.assertIsNone(step_ok("x = 1", bad))
        self.assertIsNone(first_break(["moles of Mg = 4.8/24", "= 0.2 mol"]))

    def test_heavy_lines_are_refused_fast(self):
        import time
        for heavy in ("pi.n(99999999)", "(a+b+c+d+e+f+g+h+i)^4(j+k+l+m+n+o+p+q+r)^4", "(a+b+c+d+e+f+g+h+i)^4(j+k+l+m+n+o+p+q+r)^4 = 0",
                      "x.expand()", "(x+1)^4(x+2)^4", "pi.n(99999999) = x"):
            t0 = time.monotonic()
            other = "x = 1" if "=" in heavy else "a"                   # same shape both sides, so the line is really parsed
            self.assertIsNone(step_ok(other, heavy), heavy)
            self.assertIsNone(step_ok(heavy, other), heavy)
            self.assertLess(time.monotonic() - t0, 2.0, heavy)
        self.assertIs(step_ok("2.5x = 5", "x = 2"), True)              # a decimal point is still fine

    def test_only_real_roots_count(self):
        self.assertIs(step_ok("x^4 - 1 = 0", "x = 1 or x = -1"), True)      # the complex roots are not his to find

    def test_rounding_to_the_written_places_is_not_a_slip(self):
        self.assertIs(step_ok("3x = 1", "x = 0.33"), True)
        self.assertIs(step_ok("1/3", "0.333"), True)
        self.assertIs(step_ok("1/3", "0.34"), False)

    def test_atom_balance(self):
        self.assertIs(balanced("Mg + 2HCl -> MgCl2 + H2"), True)
        self.assertIs(balanced("Mg + HCl → MgCl2 + H2"), False)
        self.assertIs(balanced("Ca(OH)2 (aq) + 2HCl (aq) -> CaCl2 (aq) + 2H2O (l)"), True)
        self.assertIsNone(balanced("x = 2"))

    def test_ordinals(self):
        self.assertEqual([ordinal(n) for n in (1, 2, 3, 4, 11, 12, 13, 21, 22)], ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"])

    def test_new_tables_exist(self):
        with tempfile.TemporaryDirectory() as d:
            st = StudyStore(Path(d))
            names = {r[0] for r in st.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            st.close()
        self.assertTrue({"mistakes", "patterns", "drills", "mistake_lessons"} <= names)


SIGN = {"line": 2, "his": "(x+2)(x+3) = 0", "right": "(x-2)(x-3) = 0", "why": "-5x needs -2 and -3.", "etype": "sign", "skill": "factorising",
        "pattern": "", "pattern_name": "Sign slip"}
PIC = {**SIGN, "lines": [{"text": "x^2-5x+6=0", "conf": 0.95, "box": [100, 50, 200, 900]},
                         {"text": "(x+2)(x+3)=0", "conf": 0.7, "box": [250, 50, 350, 900]}], "his": "(x+2)(x+3)=0"}
WRONG = "x^2 - 5x + 6 = 0\n(x+2)(x+3) = 0\nx = -2 or x = -3"
ALL_WRONG = [{"i": i, "got": False} for i in range(3)]


class DissectAI(FakeAI):
    """FakeAI plus the dissect, judge, drill and mistake-lesson calls. Each value is a dict (sent as JSON) or a raw string."""
    MARKERS = (("Find the first wrong step", "dissect", "dissects"), ("Is his corrected line right", "judge", "judges"),
               ("Write 3 tiny questions", "drill", "drills"), ("Teach from his mistake", "mlesson", "lessons"))

    def __init__(self):
        super().__init__()
        self.dissect = self.judge = self.drill = self.mlesson = None
        self.dissects = self.judges = self.drills = self.lessons = 0

    def generate(self, system, prompt, parts=()):
        for marker, field, counter in self.MARKERS:          # before delegating: FakeAI matches "Teach "
            if marker in prompt:
                self.calls.append(prompt)
                self.parts = list(parts)
                setattr(self, counter, getattr(self, counter) + 1)
                v = getattr(self, field)
                return v if isinstance(v, str) else json.dumps(v)
        return super().generate(system, prompt, parts)


class DissectBase(Base):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = StudyStore(self.root / "study")
        self.store.run("DELETE FROM topics")
        self.ai = DissectAI()
        self.planner = Planner(self.root / "schedule.json")
        self.svc = StudyService(self.store, self.ai, planner=self.planner, background=False)
        self.eng = self.svc.engine
        self.chem = self.store.subject("Chemistry")["id"]
        for sub, name in (("Chemistry", "Limiting reagent"), ("Chemistry", "Titration"), ("Physics", "Moments")):
            self.store.topic(self.store.subject(sub)["id"], name, create=True)
        self.math = self.store.subject("Math")["id"]
        self.physics = self.store.subject("Physics")["id"]
        quad = next(r for r in syllabus.load()["math"] if r["name"] == "Quadratic equations and functions")
        self.store.run("INSERT INTO topics(id, subject_id, name, created, code, level) VALUES(?,?,?,?,?,?)",
                       (new_id("t"), self.math, quad["name"], now_iso(), quad["code"], quad["level"]))
        self.topic = self.store.topic(self.math, "Quadratic equations and functions")

    def ask(self, spec=QUAD, **extra):
        from cyph.core.session import save_questions
        qid = save_questions(self.store, {"id": None, "subject_id": self.math, "title": ""}, [{**spec, **extra}], "Quadratics", origin="cyph")[0]
        self.store.run("UPDATE questions SET topic_id=? WHERE id=?", (self.topic, qid))
        return self.store.one("SELECT * FROM questions WHERE id=?", (qid,))

    def mark(self, q, answer, marks=None, final=None):
        self.ai.marks, self.ai.final = marks or ROOTS, final
        return self.eng._mark_full(q, {"name": "Quadratics"}, answer, [], 0)

    def typed_mistake(self):
        self.ai.dissect = SIGN
        return self.mark(self.ask(), WRONG, marks=[{"i": 0, "got": True}, {"i": 1, "got": False}, {"i": 2, "got": False}], final="x = -2 or x = -3")

    def picture_mistake(self):
        self.ai.marks, self.ai.final = ALL_WRONG, "x = -2 or x = -3"
        return self.eng._mark_full(self.ask(), {"name": "Quadratics"}, "", [{"mime": "image/jpeg", "data": b"ink"}], 0)

    def seed(self, pattern_name, subject_id, days_ago, state="confirmed", on=None, topic_id=None):
        p = self.store.one("SELECT id FROM patterns WHERE name=?", (pattern_name,))
        pid = p["id"] if p else new_id("p")
        if not p:
            self.store.run("INSERT INTO patterns(id, name, etype, created) VALUES(?,?,?,?)", (pid, pattern_name, "sign", now_iso()))
        at = ((on or datetime.now(TZ)) - timedelta(days=days_ago)).isoformat(timespec="seconds")
        self.store.run("INSERT INTO mistakes(id, subject_id, topic_id, pattern_id, etype, skill, line, his, right, why, question, lines, state, "
                       "checked, at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (new_id("m"), subject_id, topic_id, pid, "sign", "factorising", 2, "(x+2)(x+3) = 0", "(x-2)(x-3) = 0", "sign", "Solve it.",
                        "[]", state, "sympy", at))
        return pid


class TestBoxes(unittest.TestCase):
    def test_a_box_must_run_top_left_to_bottom_right(self):                   # review M10
        self.assertIsNone(_box([500, 500, 100, 100]))
        self.assertIsNone(_box([100, 500, 100, 900]))
        self.assertEqual(_box([100, 50, 200, 900]), [100, 50, 200, 900])


class TestDissect(DissectBase):
    def test_a_right_answer_is_not_dissected(self):
        r = self.mark(self.ask(), "(x-2)(x-3)=0\nx = 2 or x = 3", final="x = 2 or x = 3")
        self.assertNotIn("dissect", r); self.assertEqual(self.ai.dissects, 0)

    def test_an_unsure_marking_is_not_dissected(self):
        r = self.mark(self.ask(), WRONG, marks=[{"i": 0, "got": None}, {"i": 1, "got": False}, {"i": 2, "got": False}])
        self.assertNotIn("dissect", r)

    def test_a_dispute_remark_is_not_dissected(self):
        self.ai.dissect = SIGN; self.ai.marks, self.ai.final = ALL_WRONG, "x = -2 or x = -3"
        r = self.eng._mark_full(self.ask(), {"name": "Quadratics"}, WRONG, [], 0, recheck=True)
        self.assertNotIn("dissect", r); self.assertEqual(self.ai.dissects, 0)

    def test_code_finds_an_earlier_break_than_the_model(self):
        self.ai.dissect = {**SIGN, "line": 3, "his": "x = -2 or x = -3", "etype": "concept"}
        d = self.mark(self.ask(), WRONG, marks=ALL_WRONG, final="x = -2 or x = -3")["dissect"]
        self.assertEqual((d["line"], d["checked"], d["etype"]), (2, "sympy", "arithmetic"))
        self.assertEqual([l["ok"] for l in d["lines"]], [True, False, None])
        self.assertIsNone(d["confirm"])
        self.assertTrue(d["say"].startswith("Here's where it went wrong: **line 2**."))

    def test_a_step_code_proves_right_is_never_blamed(self):
        self.ai.dissect = {**SIGN, "line": 2}
        r = self.mark(self.ask(), "x^2 - 5x + 6 = 0\n(x-2)(x-3) = 0\nx = 2 or x = 4", marks=ALL_WRONG, final="x = 2 or x = 4")
        self.assertEqual((r["dissect"]["line"], r["dissect"]["checked"]), (3, "sympy"))     # moved to the proven break
        r = self.mark(self.ask(), "x^2 - 5x + 6 = 0\n(x-2)(x-3) = 0\nso x is 2 and 3 cm", marks=ALL_WRONG, final="2 and 3 cm")
        self.assertIsNone(r["dissect"])                                                     # nothing provable: no blame

    def test_the_same_slip_three_times_says_third_this_week(self):
        self.ai.dissect = SIGN
        for _ in range(3):
            d = self.mark(self.ask(), WRONG, marks=[{"i": 0, "got": True}, {"i": 1, "got": False}, {"i": 2, "got": False}], final="x = -2 or x = -3")["dissect"]
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM patterns")["n"], 1)
        self.assertEqual(d["pattern"]["week"], 3)
        self.assertIn("That's the sign slip again, 3rd time this week.", d["say"])
        self.assertIn("Fix it and you get x = 2 or x = 3.", d["say"])

    def test_a_wrong_unit_needs_no_model_call(self):
        q = self.ask({**QUAD, "text": "A side is 12 cm. State it.", "answer": "12 cm", "marks": 1,
                      "scheme": [{"point": "12 cm", "marks": 1, "type": "A", "final": True}],
                      "answers": {"kind": "number", "values": [12], "text": "12 cm", "unit": "cm"}})
        d = self.mark(q, "12 m", marks=[{"i": 0, "got": False}], final="12 m")["dissect"]
        self.assertEqual((d["etype"], d["checked"], self.ai.dissects), ("units", "units", 0))
        # answers.check says "The unit should be cm, not m." for this spec

    def test_picture_working_asks_about_the_flagged_line_and_keeps_the_text(self):
        self.ai.dissect = PIC
        d = self.picture_mistake()["dissect"]
        self.assertEqual(d["confirm"], {"text": "(x+2)(x+3)=0", "conf": 0.7}); self.assertEqual(d["state"], "open")
        self.assertEqual(d["lines"][1]["box"], [250, 50, 350, 900])
        a = self.store.one("SELECT answer FROM attempts WHERE id=(SELECT attempt_id FROM mistakes WHERE id=?)", (d["mistake"],))
        self.assertEqual(a["answer"], "x^2-5x+6=0\n(x+2)(x+3)=0")
        self.assertEqual(d["pattern"]["week"], 1)          # counted in the line he sees, not yet in patterns

    def test_a_line_only_the_model_could_judge_is_checked_by_model(self):
        self.ai.dissect = {**SIGN, "line": 2, "his": "moles = 4.8/24", "etype": "method"}
        d = self.mark(self.ask(), "mass of Mg is 4.8 g\nmoles = 4.8/24\nso 0.4 mol", marks=ALL_WRONG, final="0.4 mol")["dissect"]
        self.assertEqual((d["line"], d["checked"]), (2, "model"))

    def test_a_broken_reply_or_line_out_of_range_keeps_the_mark(self):
        for bad in ("not json", {**SIGN, "line": 9}, {**SIGN, "line": 0}):
            self.ai.dissect = bad
            r = self.mark(self.ask(), WRONG, marks=ALL_WRONG, final="x = -2 or x = -3")
            self.assertIsNone(r["dissect"]); self.assertEqual(r["score"], 0)
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistakes")["n"], 0)

    def test_week_count_is_rolling_and_counts_only_confirmed(self):
        pid = self.seed("Sign slip", self.math, 2); self.seed("Sign slip", self.math, 6); self.seed("Sign slip", self.math, 8)
        self.seed("Sign slip", self.math, 1, state="open")
        self.assertEqual(week_count(self.store, pid), 2)


class TestConfirmFix(DissectBase):
    def test_yes_confirms_the_reading(self):
        self.ai.dissect = PIC
        d = self.picture_mistake()["dissect"]
        self.assertEqual(self.eng.dissect.confirm(d["mistake"], True)["dissect"]["state"], "confirmed")

    def test_fixing_the_reading_to_good_working_drops_the_mistake(self):
        self.ai.dissect = PIC; d = self.picture_mistake()["dissect"]
        self.ai.dissect = {"line": 0}
        r = self.eng.dissect.confirm(d["mistake"], False, "(x-2)(x-3)=0")
        self.assertIsNone(r["dissect"]); self.assertIn("I THINK I'M RIGHT", r["say"])
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistakes")["n"], 0)

    def test_a_failed_recheck_is_502_and_keeps_the_row(self):
        self.ai.dissect = PIC; d = self.picture_mistake()["dissect"]
        self.ai.dissect = "not json"
        with self.assertRaises(StudyError) as e: self.eng.dissect.confirm(d["mistake"], False, "(x+2)(x+3)=0")
        self.assertEqual(e.exception.code, 502)
        self.assertEqual(self.store.one("SELECT state FROM mistakes WHERE id=?", (d["mistake"],))["state"], "open")

    def test_fix_line_is_judged_in_code_and_keeps_the_score(self):
        r0 = self.typed_mistake()
        bad = self.eng.dissect.fix(r0["dissect"]["mistake"], "(x+3)(x+2) = 0")
        good = self.eng.dissect.fix(r0["dissect"]["mistake"], "(x-2)(x-3) = 0")
        self.assertFalse(bad["ok"]); self.assertTrue(good["ok"]); self.assertEqual(good["dissect"]["state"], "fixed")
        self.assertEqual(self.store.one("SELECT score FROM attempts WHERE id=?", (r0["attempt"],))["score"], r0["score"])
        self.assertEqual(self.ai.judges, 0)

    def test_a_won_dispute_on_a_picture_remarks_the_read_text_and_removes_the_mistake(self):
        self.ai.dissect = PIC; r0 = self.picture_mistake()
        self.ai.marks, self.ai.final = [{"i": i, "got": True} for i in range(3)], "x = 2 or x = 3"
        self.eng.dispute(r0["attempt"])
        self.assertIn("(x+2)(x+3)=0", self.ai.calls[-1])               # the re-mark saw his read lines, not "(picture)"
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM mistakes")["n"], 0)
        self.assertEqual(self.ai.dissects, 1)                           # the re-mark itself was not dissected

    def test_disputing_an_unread_picture_does_not_remark_the_word_picture(self):   # review M4
        self.ai.dissect = "not json"; r0 = self.picture_mistake()               # dissect failed: the answer is still "(picture)"
        n = len(self.ai.calls)
        r = self.eng.dispute(r0["attempt"])
        self.assertFalse(r["changed"]); self.assertIn("chat", r["headline"])
        self.assertEqual(len(self.ai.calls), n)                                # no re-mark of "(picture)"

    def test_confirm_without_text_is_refused(self):
        self.ai.dissect = PIC; d = self.picture_mistake()["dissect"]
        with self.assertRaises(StudyError): self.eng.dissect.confirm(d["mistake"], False, "")

    def test_copying_the_line_before_is_not_a_fix(self):                      # review M1
        mid = self.typed_mistake()["dissect"]["mistake"]
        r = self.eng.dissect.fix(mid, "x^2 - 5x + 6 = 0")
        self.assertFalse(r["ok"]); self.assertIn("line 1", r["say"])
        self.assertEqual(self.store.one("SELECT state FROM mistakes WHERE id=?", (mid,))["state"], "confirmed")

    def test_a_fix_with_no_known_right_step_asks_the_judge(self):             # review M1/M2
        mid = self.typed_mistake()["dissect"]["mistake"]
        self.store.run("UPDATE mistakes SET right='' WHERE id=?", (mid,))
        self.ai.judge = {"ok": True}
        r = self.eng.dissect.fix(mid, "(x-2)(x-3) = 0")
        self.assertEqual(self.ai.judges, 1); self.assertTrue(r["ok"])

    def test_a_fixed_line_shows_what_he_wrote(self):                          # review M2
        mid = self.typed_mistake()["dissect"]["mistake"]
        d = self.eng.dissect.fix(mid, "(x-2)(x-3) = 0")["dissect"]
        self.assertEqual(d["lines"][1]["fix"], "(x-2)(x-3) = 0")
        self.assertNotIn("fix", d["lines"][0])

    def test_confirm_only_works_on_an_open_reading(self):                     # review M3
        mid = self.typed_mistake()["dissect"]["mistake"]                       # typed: already confirmed
        for ok, text in ((True, ""), (False, "(x-2)(x-3)=0")):
            with self.assertRaises(StudyError) as e: self.eng.dissect.confirm(mid, ok, text)
            self.assertEqual(e.exception.code, 409)
        self.assertEqual(self.ai.dissects, 1)

    def test_a_typed_last_line_with_photos_of_the_working_reads_the_photos(self):   # review M5
        self.ai.dissect = PIC; self.ai.marks, self.ai.final = ALL_WRONG, "x = -2 or x = -3"
        r = self.eng._mark_full(self.ask(), {"name": "Quadratics"}, "x = -2 or x = -3", [{"mime": "image/jpeg", "data": b"ink"}], 0)
        d = r["dissect"]
        self.assertEqual(d["state"], "open"); self.assertEqual(d["lines"][1]["text"], "(x+2)(x+3)=0")
        self.assertIn("x = -2 or x = -3", self.ai.calls[-1])                   # the typed line still reaches the model

    def test_long_typed_working_with_a_photo_stays_typed(self):
        self.ai.dissect = SIGN; self.ai.marks, self.ai.final = ALL_WRONG, "x = -2 or x = -3"
        d = self.eng._mark_full(self.ask(), {"name": "Quadratics"}, WRONG, [{"mime": "image/jpeg", "data": b"ink"}], 0)["dissect"]
        self.assertEqual(d["state"], "confirmed")

    def test_a_stored_step_shows_the_live_dissection(self):
        self.ai.dissect = PIC; r0 = self.picture_mistake()
        step = {"type": "question", "question": self.store.one("SELECT question_id FROM mistakes")["question_id"], "result": r0}
        self.eng.dissect.confirm(r0["dissect"]["mistake"], True)
        self.assertEqual(self.eng._stepview({"device": "pc"}, step)["result"]["dissect"]["state"], "confirmed")
        self.store.run("DELETE FROM mistakes")
        self.assertIsNone(self.eng._stepview({"device": "pc"}, step)["result"]["dissect"])

if __name__ == "__main__":
    unittest.main()
