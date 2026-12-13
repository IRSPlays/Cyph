"""The debrief ends with a receipt: drafts and "test me" flags only, never marks. Flags feed the next mission."""
import json
import tempfile
import unittest
from pathlib import Path

from cyph.core.planner import Planner
from cyph.core.study import StudyService, StudyStore

from tests.test_core_session import FakeAI as SessionAI

Q = {"ref": "Q1", "text": "Find the moles in 18 g of water.", "marks": 2, "scheme": "M=18; 1 mol", "key": "printed"}


class FakeAI(SessionAI):
    def generate(self, system, prompt, parts=()):
        if "what he learned at school today" in prompt and "moles and ionic bonding" in prompt:
            return json.dumps({"topics": [{"subject": "Chemistry", "topic": "Chemical calculations (mole concept)", "state": "shaky", "gap": "ratio"},
                                          {"subject": "Chemistry", "topic": "Chemical bonding and structure", "state": "missed", "gap": "dot-cross"},
                                          {"subject": "Chemistry", "topic": "Atomic structure", "state": "solid", "gap": ""}],
                               "cards": [{"subject": "Chemistry", "topic": "Chemical calculations (mole concept)", "front": f"F{i}", "back": f"B{i}"} for i in range(3)],
                               "ask": "", "reply": "Logged."})
        if "what he learned at school today" in prompt and "alchemy" in prompt:
            return json.dumps({"topics": [{"subject": "Chemistry", "topic": "Turning lead into gold", "state": "missed"},
                                          {"subject": "Alchemy", "topic": "Gold", "state": "missed"}], "cards": [], "ask": "", "reply": "Hm."})
        return super().generate(system, prompt, parts)


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = StudyStore(self.root / "study")
        self.ai = FakeAI()
        self.svc = StudyService(self.store, self.ai, planner=Planner(self.root / "schedule.json"), background=False)
        self.eng = self.svc.engine
        self.chem = self.store.subject("Chemistry")["id"]

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()


class TestReceipt(Base):
    def test_finished_debrief_makes_drafts_flags_and_no_marks(self):
        out = self.eng.debrief("We did moles and ionic bonding", finish=True)
        self.assertEqual(out["receipt"], {"drafts": 3, "flagged": ["Chemical calculations (mole concept)", "Chemical bonding and structure"],
                                          "marks_changed": 0})
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM attempts")["n"], 0)
        self.assertEqual(self.store.one("SELECT COUNT(*) n FROM cards WHERE state='approved'")["n"], 0)
        self.assertEqual({d["source_title"] for d in self.store.drafts()}, {"Debrief"})
        stored = json.loads(self.store.one("SELECT result FROM debriefs")["result"])
        self.assertEqual(stored["receipt"]["drafts"], 3)

    def test_unknown_debrief_topic_flags_nothing(self):
        out = self.eng.debrief("alchemy today", finish=True)
        self.assertEqual(out["receipt"]["flagged"], [])
        self.assertEqual(self.eng.flags(), [])

    def test_flag_is_not_duplicated(self):
        tid = self.store.topic(self.chem, "Redox")
        self.eng.flag_topic(tid, "debrief")
        self.eng.flag_topic(tid, "debrief again")
        self.assertEqual([(f["name"], f["reason"]) for f in self.eng.flags()], [("Redox", "debrief")])


class TestMission(Base):
    def test_flag_goes_into_next_mission_then_is_used(self):
        tid = self.store.topic(self.chem, "Chemical bonding and structure")
        self.store.add_note(self.chem, "Bonding", "Ionic bonds transfer electrons.", topic="Chemical bonding and structure")
        self.eng.debrief("We did moles and ionic bonding", finish=True)
        flagged = {f["topic_id"] for f in self.eng.flags()}
        self.assertIn(tid, flagged)
        self.assertEqual(self.eng._pick_topic()["id"], tid)
        s = self.eng.start("desk")
        self.assertNotIn(tid, {f["topic_id"] for f in self.eng.flags()})
        used = self.store.one("SELECT used FROM flags WHERE topic_id=?", (tid,))["used"]
        self.assertEqual(used, s["id"])


if __name__ == "__main__":
    unittest.main()
