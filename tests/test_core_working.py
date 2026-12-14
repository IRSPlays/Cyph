"""Written working is kept with the answer: the board picture he was marked on is saved and linked to the attempt."""
from tests.test_core_session import Base

JPEG = {"mime": "image/jpeg", "data": b"\xff\xd8working\xff\xd9"}


class TestWorkingIsKept(Base):
    def answer(self, body, images):
        self.load("Chemistry")
        v = self.run_to(self.eng.start("desk")["id"], "question")
        return self.eng.answer(v["id"], body, images)

    def test_the_board_picture_is_saved_with_the_attempt(self):
        r = self.answer({"answer": "", "work": 0}, [JPEG])
        self.assertTrue(r["work_id"])
        self.assertEqual(self.store.one("SELECT work_id FROM attempts WHERE id=?", (r["attempt"],))["work_id"], r["work_id"])
        self.assertEqual(self.store.get_file(r["work_id"])[1], JPEG["data"])
        self.assertEqual(next(a for a in self.store.attempts() if a["id"] == r["attempt"])["work_id"], r["work_id"])

    def test_a_typed_answer_keeps_no_picture(self):
        r = self.answer({"answer": "0.30 g"}, [])
        self.assertEqual(r.get("work_id", ""), "")

    def test_a_work_index_that_is_not_there_is_ignored(self):
        r = self.answer({"answer": "", "work": 3}, [JPEG])
        self.assertEqual(r.get("work_id", ""), "")

    def test_i_think_im_right_looks_at_the_kept_working_again(self):
        r = self.answer({"answer": "", "work": 0}, [JPEG])
        d = self.eng.dispute(r["attempt"])
        self.assertNotIn("can't see your picture", d["headline"])
        self.assertIn(JPEG["data"], [p.get("data") for p in self.ai.parts if isinstance(p, dict)])

    def test_the_question_coming_back_shows_the_last_working(self):
        r = self.answer({"answer": "", "work": 0}, [JPEG])
        q = self.store.one("SELECT * FROM questions WHERE id=(SELECT question_id FROM attempts WHERE id=?)", (r["attempt"],))
        self.assertEqual(self.eng._qview(q, "ipad")["last_work"], r["work_id"])

    def test_a_question_never_written_out_has_no_last_working(self):
        self.load("Chemistry")
        q = self.store.q("SELECT * FROM questions")[0]
        self.assertEqual(self.eng._qview(q, "ipad")["last_work"], "")
