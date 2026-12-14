"""Every AI-made card is a draft until he swipes it: triage keeps (optionally edited) or bins. No deck cap."""
import unittest

from cyph.core.study import AI_CARD_CEILING, StudyError

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.memory import MemoryStore

from tests.test_core_study import Base


class TestDrafts(Base):
    def test_ceiling_is_a_per_call_safety_limit(self):
        self.assertEqual(AI_CARD_CEILING, 40)

    def test_import_makes_drafts_not_approved(self):
        self.svc.import_source("Chemistry", "ws.txt", "text/plain", text="CARDS20 moles worksheet")
        st = self.store.stats()
        self.assertEqual((st["drafts"], st["approved"]), (20, 0))       # the old cap of 12 is gone, and nothing is auto-approved

    def test_import_prompt_asks_for_as_many_cards_as_needed(self):
        self.svc.import_source("Chemistry", "ws.txt", "text/plain", text="CARDS20 moles worksheet")
        prompt = next(p for p, _ in self.ai.calls if "Turn the attached study material" in p)
        self.assertIn("as many cards as the material needs", prompt)
        self.assertNotIn("up to 12", prompt)

    def test_lesson_cards_are_drafts(self):
        got = self.svc.save_lesson(self.chem, "Mole concept", [{"front": "Q", "back": "A"}, {"front": "Q2", "back": "A2"}])
        self.assertEqual([c["state"] for c in got["cards"]], ["draft", "draft"])

    def test_draft_cards_default_has_no_small_cap(self):
        note = self.store.add_note(self.chem, "Moles", "A mole is 6.02e23 particles.")
        got = self.svc.draft_cards(note_id=note["id"])
        self.assertEqual([c["state"] for c in got], ["draft", "draft"])
        prompt = self.ai.calls[-1][0]
        self.assertIn("as many cards as the material needs", prompt)

    def test_drafts_oldest_first_with_source_title(self):
        a = self.store.add_card(self.chem, "Q1", "A1", "draft")
        b = self.store.add_card(self.chem, "Q2", "A2", "draft")
        self.store.add_card(self.chem, "Q3", "A3", "approved")
        rows = self.store.drafts()
        self.assertEqual([r["id"] for r in rows], [a["id"], b["id"]])
        self.assertEqual(rows[0]["source_title"], "Cyph")

    def test_triage_keep_with_edit_and_bin(self):
        c = self.store.add_card(self.chem, "Q", "A", "draft")
        kept = self.store.triage(c["id"], "keep", {"back": "B"})
        self.assertEqual((kept["state"], kept["back"]), ("approved", "B"))
        d = self.store.add_card(self.chem, "Q2", "A2", "draft")
        self.assertIsNone(self.store.triage(d["id"], "bin"))
        with self.assertRaises(StudyError):
            self.store.card(d["id"])

    def test_triage_non_draft_is_409(self):
        c = self.store.add_card(self.chem, "Q", "A", "approved")
        with self.assertRaises(StudyError) as e:
            self.store.triage(c["id"], "bin")
        self.assertEqual(e.exception.code, 409)
        d = self.store.add_card(self.chem, "Q", "A", "draft")
        with self.assertRaises(StudyError):
            self.store.triage(d["id"], "maybe")



class TestDraftRoutes(Base):
    def setUp(self):
        super().setUp()
        self.devices = DeviceStore(self.root / "devices.db")
        deps = Deps(devices=self.devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None,
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=self.svc)
        self.client = TestClient(create_app(deps))
        r = self.client.post("/pair", json={"code": self.devices.new_pair_code(), "name": "t"})
        self.h = {"Authorization": "Bearer " + r.json()["token"]}

    def tearDown(self):
        self.devices.close()
        super().tearDown()

    def test_drafts_route_counts_and_triage_route(self):
        c, h = self.client, self.h
        for i in range(3):
            self.store.add_card(self.chem, f"Q{i}", "A", "draft")
        got = c.get("/study/drafts", headers=h).json()
        self.assertEqual(got["count"], 3)
        cid = got["cards"][0]["id"]
        r = c.post(f"/study/cards/{cid}/triage", headers=h, json={"action": "keep", "front": "Edited"}).json()
        self.assertEqual((r["state"], r["front"]), ("approved", "Edited"))
        self.assertEqual(c.post(f"/study/cards/{cid}/triage", headers=h, json={"action": "bin"}).status_code, 409)
        self.assertEqual(c.get("/study/drafts", headers=h).json()["count"], 2)

    def test_approve_all_drafts_supports_subject_and_source_filters(self):
        c, h = self.client, self.h
        math = self.store.subject("Math")["id"]
        src_a = self.store.add_source(self.chem, "Notes A", "notes", None)
        src_b = self.store.add_source(self.chem, "Notes B", "notes", None)
        self.store.add_card(self.chem, "Q1", "A1", "draft", source_id=src_a["id"])
        self.store.add_card(self.chem, "Q2", "A2", "draft", source_id=src_a["id"])
        self.store.add_card(self.chem, "Q3", "A3", "draft", source_id=src_b["id"])
        self.store.add_card(math, "Q4", "A4", "draft")
        self.assertEqual(c.post("/study/cards/approve-all", json={}).status_code, 401)
        r1 = c.post("/study/cards/approve-all", headers=h, json={"source_id": src_a["id"]})
        self.assertEqual((r1.status_code, r1.json()), (200, {"approved": 2}))
        self.assertEqual(c.get("/study/drafts", headers=h).json()["count"], 2)
        r2 = c.post("/study/cards/approve-all", headers=h, json={"subject": "Chemistry"})
        self.assertEqual((r2.status_code, r2.json()), (200, {"approved": 1}))
        r3 = c.post("/study/cards/approve-all", headers=h, json={})
        self.assertEqual((r3.status_code, r3.json()), (200, {"approved": 1}))
        self.assertEqual(c.get("/study/drafts", headers=h).json()["count"], 0)


if __name__ == "__main__":
    unittest.main()
