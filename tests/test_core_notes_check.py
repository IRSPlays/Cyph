import unittest

from tests.test_core_study import Base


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


if __name__ == "__main__":
    unittest.main()
