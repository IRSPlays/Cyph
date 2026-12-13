import json
import unittest

from cyph.core.notes_check import POINTS_ASK
from cyph.core.study import StudyError
from tests.test_core_study import Base, FakeAI


class CheckAI(FakeAI):
    """FakeAI that also answers the notes check prompts, routed by marker."""
    def __init__(self):
        super().__init__()
        self.points_prompts = []
        self.points_reply = json.dumps([{"point": f"Point {i}", "slide": 9 + i, "front": f"Q{i}?", "back": f"A{i}"} for i in range(1, 9)])

    def generate(self, system, prompt, parts=(), model=None):
        if POINTS_ASK in prompt:
            self.points_prompts.append(prompt)
            return self.points_reply
        return super().generate(system, prompt, parts)


class TestPageStore(Base):
    def test_old_databases_get_the_new_page_columns(self):
        cols = [r[1] for r in self.store.db.execute("PRAGMA table_info(pages)")]
        self.assertIn("kind", cols); self.assertIn("topic_id", cols)

    def test_a_blurt_page_keeps_its_kind_and_topic(self):
        nb = self.store.add_notebook(self.chem, "Blurts")
        tid = self.store.topic(self.chem, "Mole concept", create=True)
        pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid)
        p = self.store.page(pid)
        self.assertEqual((p["kind"], p["topic_id"]), ("blurt", tid))

    def test_page_hash_changes_with_the_ink(self):
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        a = self.store.page(pid)["hash"]
        self.store.save_page(pid, [{"c": "#e8e4d8", "w": 2, "pts": [[10, 10], [50, 50]]}])
        self.assertNotEqual(a, self.store.page(pid)["hash"])

    def test_render_page_is_page_sized_and_draws_ink(self):
        from cyph.core.study import render_page
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        self.store.save_page(pid, [{"c": "#e8e4d8", "w": 4, "pts": [[100, 110], [400, 110]]}])
        im = render_page(self.store.page(pid))
        self.assertEqual(im.size, (1000, 1414))
        self.assertEqual(im.getpixel((250, 110)), (34, 34, 34))     # off every rule line (80, 120, ...), the ink colour

    def test_new_tables_exist_and_a_bad_kind_is_refused(self):
        from cyph.core.study import StudyError
        names = {r[0] for r in self.store.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({"page_checks", "topic_points"} <= names)
        nb = self.store.add_notebook(self.chem, "Chem")
        with self.assertRaises(StudyError):
            self.store.add_page(nb["id"], kind="essay")

    def test_hash_is_sha1_of_the_stored_strokes_json(self):
        import hashlib
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        self.store.save_page(pid, [{"c": "#111111", "w": 2, "pts": [[1, 2], [3, 4]]}])
        raw = self.store.db.execute("SELECT strokes FROM pages WHERE id=?", (pid,)).fetchone()[0]
        self.assertEqual(self.store.page(pid)["hash"], hashlib.sha1(raw.encode()).hexdigest())


class CheckBase(Base):
    def setUp(self):
        super().setUp()
        self.ai = CheckAI()
        self.svc.ai = self.ai


class TestPoints(CheckBase):
    def test_points_come_from_the_topic_slides_with_slide_numbers(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.store.add_note(self.chem, "Bonding slides", "Slide 14: conducts when molten\nSlide 15: brittle", topic="Ionic bonding")
        pts = self.svc.checks.points(tid)
        self.assertEqual(len(pts), 8)
        self.assertEqual(pts[0]["i"], 1)
        self.assertEqual(pts[0]["slide"], 10)
        self.assertEqual(set(pts[0]), {"i", "point", "slide", "front", "back"})
        self.assertIn("Slide 14: conducts when molten", self.ai.points_prompts[-1])

    def test_points_are_cached_until_new_slides_arrive(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.svc.checks.points(tid); self.svc.checks.points(tid)
        self.assertEqual(len(self.ai.points_prompts), 1)
        self.store.add_note(self.chem, "More slides", "Slide 16: giant lattice", topic="Ionic bonding")
        self.svc.checks.points(tid)
        self.assertEqual(len(self.ai.points_prompts), 2)

    def test_too_few_points_is_an_error_not_an_empty_list(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.ai.points_reply = "[]"
        with self.assertRaises(StudyError):
            self.svc.checks.points(tid)

    def test_no_notes_asks_from_the_topic_alone_and_slides_are_none(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        pts = self.svc.checks.points(tid)
        self.assertTrue(all(p["slide"] is None for p in pts))

    def test_a_non_integer_slide_becomes_none_when_notes_exist(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.store.add_note(self.chem, "Bonding slides", "Slide 14: brittle", topic="Ionic bonding")
        rows = [{"point": f"P{i}", "slide": v, "front": "q", "back": "a"} for i, v in enumerate([True, "x", 14.5, None, 14])]
        self.ai.points_reply = json.dumps(rows)
        self.assertEqual([p["slide"] for p in self.svc.checks.points(tid)], [None, None, None, None, 14])

    def test_empty_points_are_dropped_and_the_list_is_clipped(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        rows = [{"point": "", "slide": 1, "front": "q", "back": "a"}] + [{"point": f"P{i}", "slide": i, "front": "q", "back": "a"} for i in range(20)]
        self.ai.points_reply = json.dumps(rows)
        pts = self.svc.checks.points(tid)
        self.assertEqual([p["i"] for p in pts], list(range(1, 13)))
        self.assertEqual(pts[0]["point"], "P0")

    def test_a_failed_build_is_not_cached(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.ai.points_reply = "not json"
        with self.assertRaises(StudyError):
            self.svc.checks.points(tid)
        self.ai.points_reply = CheckAI().points_reply
        self.assertEqual(len(self.svc.checks.points(tid)), 8)


if __name__ == "__main__":
    unittest.main()
