"""The fixed syllabus list: topics with codes and levels, the AI picks only, unknown names go to Unfiled with a hint."""
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from cyph.core import syllabus
from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.planner import Planner
from cyph.core.study import StudyError, StudyService, StudyStore
from cyph.memory import MemoryStore


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = StudyStore(self.root / "study")
        self.math = self.store.subject("Math")["id"]
        self.chem = self.store.subject("Chemistry")["id"]

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()


class TestSyllabus(Base):
    def test_syllabus_file_is_well_formed(self):
        s = syllabus.load()
        self.assertEqual({k: len(v) for k, v in s.items()},
                         {"math": 21, "amath": 16, "physics": 21, "chemistry": 16, "english": 7, "ss": 4, "geog": 6})
        for sub, rows in s.items():
            for r in rows:
                self.assertTrue(r["code"].startswith(f"{sub}.{r['level'][0]}."), r)
        self.assertEqual(sum(r["level"] == "lower" for r in s["math"]), 9)

    def test_fresh_store_has_syllabus_topics_with_levels(self):
        rows = self.store.q("SELECT name, level, code FROM topics WHERE subject_id=?", (self.math,))
        self.assertEqual(len([r for r in rows if r["code"].startswith("math.")]), 21)
        self.assertEqual({r["level"] for r in rows if r["name"] == "Percentage"}, {"lower"})

    def test_unknown_name_goes_to_unfiled_with_hint(self):
        c = self.store.add_card(self.chem, "Q", "A", "draft", topic="Moles and stuff")
        self.assertEqual(self.store.one("SELECT code FROM topics WHERE id=?", (c["topic_id"],))["code"], "unfiled")
        self.assertEqual(self.store.unfiled(self.chem), [{"subject_id": self.chem, "name": "Moles and stuff", "count": 1}])

    def test_import_never_creates_topics(self):
        n = self.store.one("SELECT COUNT(*) n FROM topics")["n"]
        for name in ("Moles", "mole concept", "Chemical bonding", "Totally new thing"):
            self.store.add_card(self.chem, "Q", "A", "draft", topic=name)
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM topics")["n"], n + 1)   # +1 = the Unfiled topic itself

    def test_near_miss_names_land_on_the_syllabus_topic(self):
        mole = self.store.topic(self.chem, "Chemical calculations (mole concept)")
        for name in ("Moles", "mole concept", "Chemical calculations (mole)", "MOLE CONCEPT"):
            self.assertEqual(self.store.topic(self.chem, name), mole, name)
        self.assertEqual(self.store.topic(self.chem, "Chemical bonding"), self.store.topic(self.chem, "Chemical bonding and structure"))
        self.assertEqual(self.store.topic(self.chem, "Chemical"), self.store.topic(self.chem, "Totally new thing"))   # ambiguous: Unfiled
        self.assertEqual(self.store.one("SELECT code FROM topics WHERE id=?", (self.store.topic(self.chem, "Chemical"),))["code"], "unfiled")

    def test_file_unfiled_moves_rows(self):
        c = self.store.add_card(self.chem, "Q", "A", "draft", topic="Moles and stuff")
        tid = self.store.topic(self.chem, "Chemical calculations (mole concept)")
        self.assertEqual(self.store.file_unfiled(self.chem, "Moles and stuff", tid), 1)
        self.assertEqual(self.store.card(c["id"])["topic_id"], tid); self.assertEqual(self.store.unfiled(self.chem), [])

    def test_every_filing_path_records_a_hint(self):
        self.store.add_note(self.chem, "t", "body", topic="Gas laws")
        self.store.add_attempt(self.chem, "Gas laws", "quick", "q", "a", 1, 1, "")
        c = self.store.add_card(self.chem, "Q", "A", "draft", topic="Redox")
        self.store.edit_card(c["id"], {"topic": "Gas laws"})
        self.assertEqual(self.store.unfiled(self.chem), [{"subject_id": self.chem, "name": "Gas laws", "count": 3}])
        self.store.edit_card(c["id"], {"topic": "Redox"})        # filed again: its hint goes
        self.assertEqual(self.store.unfiled(self.chem)[0]["count"], 2)
        self.assertEqual(self.store.card(c["id"])["topic"], "Redox")

    def test_user_topic_is_allowed_and_level_editable(self):
        n = self.store.one("SELECT COUNT(*) n FROM topics")["n"]
        tid = self.store.topic(self.chem, "Gas laws", create=True)
        t = self.store.one("SELECT * FROM topics WHERE id=?", (tid,))
        self.assertTrue(t["code"].startswith("u.")); self.assertEqual(t["level"], "upper")
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM topics")["n"], n + 1)
        self.assertEqual(self.store.topic(self.chem, "gas law"), tid)       # once he has made it, the AI can pick it
        self.store.set_level(tid, "lower")
        self.assertEqual(self.store.one("SELECT level FROM topics WHERE id=?", (tid,))["level"], "lower")
        with self.assertRaises(StudyError):
            self.store.set_level(tid, "middle")
        with self.assertRaises(StudyError):
            self.store.set_level("nope", "upper")

    def test_old_free_text_topics_get_suggestions(self):
        self.store.run("INSERT INTO topics(id, subject_id, name, created) VALUES('tq', ?, 'Quadratics', '2026-01-01')", (self.math,))
        got = {m["id"]: m for m in self.store.topic_matches()}
        self.assertEqual(got["tq"]["suggest"]["name"], "Quadratic equations and functions")
        self.assertEqual(got["tq"]["subject_id"], self.math)
        self.store.run("INSERT INTO topics(id, subject_id, name, created) VALUES('tz', ?, 'Zebra crossings', '2026-01-01')", (self.math,))
        self.assertIsNone({m["id"]: m for m in self.store.topic_matches()}["tz"]["suggest"])
        self.assertFalse(any(m["name"] == "Percentage" for m in self.store.topic_matches()))     # syllabus topics are not listed

    def test_lower_topic_card_uses_85_retention(self):
        c = self.store.add_card(self.math, "Q", "A", "approved", topic="Percentage")
        self.assertEqual(self.store.retention(c), 0.85)
        c2 = self.store.add_card(self.math, "Q", "A", "approved", topic="Probability")
        self.assertEqual(self.store.retention(c2), 0.90)
        self.assertEqual(self.store.retention(self.store.add_card(self.math, "Q", "A", "approved")), 0.90)

    def test_library_splits_by_level(self):
        svc = StudyService(self.store, None, background=False)
        math = next(s for s in svc.engine.library()["subjects"] if s["id"] == self.math)
        self.assertIn("Percentage", [t["name"] for t in math["lower"]])
        self.assertIn("Probability", [t["name"] for t in math["upper"]])
        self.assertNotIn("Percentage", [t["name"] for t in math["upper"]])
        self.assertEqual(len(math["topics"]), 21)


class TestMigration(unittest.TestCase):
    def test_old_database_is_migrated_without_losing_anything(self):
        with tempfile.TemporaryDirectory() as d:
            st = StudyStore(Path(d))
            math, chem = st.subject("Math")["id"], st.subject("Chemistry")["id"]
            # make it look like a database from before the syllabus: no code/level values, free-text topics, no syllabus flags
            st.run("DELETE FROM kv WHERE k LIKE 'syllabus:%'")
            st.run("DELETE FROM topics WHERE subject_id=?", (chem,))
            st.run("UPDATE topics SET code='', level='upper'")
            st.run("INSERT INTO topics(id, subject_id, name, created) VALUES('tm', ?, 'Moles', '2026-01-01')", (chem,))
            st.run("INSERT INTO topics(id, subject_id, name, created) VALUES('ta', ?, 'acids, bases and salts', '2026-01-01')", (chem,))
            st.run("INSERT INTO topics(id, subject_id, name, created) VALUES('tn', ?, NULL, '2026-01-01')", (chem,))     # a bad row
            st.run("INSERT INTO cards(id, subject_id, topic_id, front, back, state, due) VALUES('c1', ?, 'tm', 'f', 'b', 'approved', '2026-01-01')", (chem,))
            st.run("INSERT INTO subjects VALUES('sx', NULL, '#fff', '2026-01-01')")                                      # an odd subject
            before = st.one("SELECT COUNT(*) n FROM topics")["n"]
            st.close()
            st = StudyStore(Path(d))
            self.assertEqual(st.one("SELECT topic_id FROM cards WHERE id='c1'")["topic_id"], "tm")                       # never moved
            self.assertTrue(st.one("SELECT 1 FROM topics WHERE id='tm'")); self.assertTrue(st.one("SELECT 1 FROM topics WHERE id='tn'"))
            ta = st.one("SELECT code, level FROM topics WHERE id='ta'")
            self.assertEqual(ta["code"], "chemistry.u.acids-bases-and-salts")                                           # same name: coded, not duplicated
            self.assertEqual(st.one("SELECT COUNT(*) n FROM topics WHERE subject_id=? AND code LIKE 'chemistry.%'", (chem,))["n"], 16)
            self.assertEqual(st.one("SELECT COUNT(*) n FROM topics")["n"], before + 15)
            self.assertEqual(st.one("SELECT level FROM topics WHERE subject_id=? AND name='Percentage'", (math,))["level"], "lower")
            self.assertEqual(next(m for m in st.topic_matches() if m["id"] == "tm")["suggest"]["name"], "Chemical calculations (mole concept)")
            n = st.one("SELECT COUNT(*) n FROM topics")["n"]
            st.close()
            st = StudyStore(Path(d))                                                                                     # a second start changes nothing
            self.assertEqual(st.one("SELECT COUNT(*) n FROM topics")["n"], n)
            st.close()


class TestSyllabusApi(Base):
    def setUp(self):
        super().setUp()
        self.svc = StudyService(self.store, None, planner=Planner(self.root / "s.json"), background=False)
        self.devices = DeviceStore(self.root / "devices.db")
        deps = Deps(devices=self.devices, planner=self.svc.planner, store=MemoryStore(self.root / "mem"), brain=None, log=lambda *a: None,
                    pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), study=self.svc)
        self.c = TestClient(create_app(deps))
        r = self.c.post("/pair", json={"code": self.devices.new_pair_code(), "name": "t"})
        self.h = {"Authorization": "Bearer " + r.json()["token"]}

    def tearDown(self):
        self.devices.close()
        super().tearDown()

    def test_routes(self):
        c, h = self.c, self.h
        self.store.add_card(self.chem, "Q", "A", "draft", topic="Gas laws")
        self.assertEqual(c.get("/study/syllabus/unfiled", headers=h).json()["unfiled"][0]["name"], "Gas laws")
        made = c.post("/study/topics", json={"subject": "Chemistry", "name": "Gas laws", "level": "upper"}, headers=h).json()
        self.assertTrue(made["code"].startswith("u."))
        self.assertEqual(c.post("/study/syllabus/unfiled", json={"subject": "Chemistry", "name": "Gas laws", "topic": made["id"]}, headers=h).json()["moved"], 1)
        self.assertEqual(c.get("/study/syllabus/unfiled", headers=h).json()["unfiled"], [])
        self.assertEqual(c.post(f"/study/topics/{made['id']}/level", json={"level": "lower"}, headers=h).json()["level"], "lower")
        self.assertEqual(c.post(f"/study/topics/{made['id']}/level", json={"level": "x"}, headers=h).status_code, 422)
        self.store.run("INSERT INTO topics(id, subject_id, name, created) VALUES('tq', ?, 'Quadratics', '2026-01-01')", (self.math,))
        m = next(x for x in c.get("/study/syllabus/matches", headers=h).json()["matches"] if x["id"] == "tq")
        self.assertEqual(c.post("/study/topics/tq/map", json={"to": m["suggest"]["id"]}, headers=h).json()["id"], m["suggest"]["id"])
        self.assertIsNone(self.store.one("SELECT 1 FROM topics WHERE id='tq'"))
        pct = self.store.topic(self.math, "Percentage")
        self.assertEqual(c.post(f"/study/topics/{pct}/map", json={"to": m["suggest"]["id"]}, headers=h).status_code, 422)   # syllabus topics stay


if __name__ == "__main__":
    unittest.main()
