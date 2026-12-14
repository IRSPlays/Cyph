import io
import json
import unittest
from PIL import Image

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.flow_import import pdf_pages
from cyph.core.limiter import Limiter
from cyph.core.study import StudyError
from cyph.memory import MemoryStore
from tests.test_core_flow import pdf_of
from tests.test_core_notes_check import INK
from tests.test_core_session import Base, FakeAI

CARD_ASK = "Make one flashcard from this circled handwriting"
GOOD = {"read": "giant lattice of ions", "conf": 0.9, "front": "What structure does NaCl have?", "back": "A giant ionic lattice"}


class InkAI(FakeAI):
    def __init__(self):
        super().__init__()
        self.card = None
        self.card_parts = []
        self.cards_asked = 0

    def generate(self, system, prompt, parts=()):
        if CARD_ASK in prompt:
            self.calls.append(prompt)
            self.card_parts = list(parts)
            self.cards_asked += 1
            if isinstance(self.card, Exception):
                raise self.card
            return self.card if isinstance(self.card, str) else json.dumps(self.card)
        return super().generate(system, prompt, parts)


class InkBase(Base):
    def setUp(self):
        super().setUp()
        self.ai = InkAI()
        self.svc.ai = self.ai


class TestInkCard(InkBase):
    def setUp(self):
        super().setUp()
        nb = self.store.add_notebook(self.chem, "Chem")
        self.pid = nb["pages"][0]["id"]
        self.store.save_page(self.pid, [{"c": "#1f2a44", "w": 3, "pts": [[100, 100], [400, 100]], "k": "pen"}])

    def test_a_circle_becomes_one_draft_with_its_reading(self):
        self.ai.card = GOOD
        got = self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
        self.assertEqual((got["card"]["state"], got["read"]), ("draft", "giant lattice of ions"))
        self.assertEqual(got["card"]["source_id"], "ink:" + self.pid)

    def test_the_crop_not_the_page_is_sent(self):
        self.ai.card = GOOD
        self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
        im = Image.open(io.BytesIO(self.ai.card_parts[-1]["data"]))
        self.assertEqual(im.size, (388, 108))

    def test_empty_paper_and_tiny_or_bad_boxes_make_no_call(self):
        for box in ([600, 600, 900, 900], [100, 100, 110, 110], [0, 0, "x", 5], [1, 2, 3], [0, 0, float("nan"), 5], [0, 0, float("inf"), 9]):
            with self.assertRaises(StudyError):
                self.svc.inkcards.propose(self.pid, box)
        self.assertEqual(self.ai.cards_asked, 0)

    def test_a_flow_page_has_no_strokes_but_still_makes_a_card(self):
        nb = self.store.add_notebook(self.chem, "Flow")
        pid = nb["pages"][0]["id"]
        fid = self.store.put_file("p1.jpg", "image/jpeg", pdf_pages(pdf_of(1))["pages"][0])
        self.store.run("UPDATE pages SET image_id=? WHERE id=?", (fid, pid))
        self.ai.card = GOOD
        self.svc.inkcards.propose(pid, [0, 0, 600, 140])
        crop = Image.open(io.BytesIO(self.ai.card_parts[-1]["data"])).convert("RGB")
        self.assertLess(sum(crop.getpixel((100, 60))), 200)

    def test_no_subject_asks_for_one(self):
        nb = self.store.add_notebook(None, "Loose")
        pid = nb["pages"][0]["id"]
        self.store.save_page(pid, INK)
        with self.assertRaises(StudyError) as e:
            self.svc.inkcards.propose(pid, [80, 70, 420, 130])
        self.assertEqual(str(e.exception), "Which subject is this notebook?")

    def test_a_bad_reply_is_502_and_no_card(self):
        for bad in ("not json", {**GOOD, "back": "  "}, RuntimeError("down")):
            self.ai.card = bad
            with self.assertRaises(StudyError) as e:
                self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
            self.assertEqual(e.exception.code, 502)
        self.assertEqual(self.store.stats()["drafts"], 0)

    def test_the_same_circle_twice_is_one_card(self):
        self.ai.card = GOOD
        a = self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
        b = self.svc.inkcards.propose(self.pid, [80, 70, 420, 130])
        self.assertEqual(a["card"]["id"], b["card"]["id"])

    def test_over_http(self):
        devices = DeviceStore(self.root / "devices.db")
        deps = Deps(devices=devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None,
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=self.svc)
        client = TestClient(create_app(deps))
        try:
            r = client.post("/pair", json={"code": devices.new_pair_code(), "name": "t"})
            h = {"Authorization": "Bearer " + r.json()["token"]}
            self.ai.card = GOOD
            res = client.post(f"/study/pages/{self.pid}/card", json={"box": [80, 70, 420, 130]}, headers=h)
            self.assertEqual(res.status_code, 200)
            self.assertEqual(client.post(f"/study/pages/{self.pid}/card", json={"box": [1, 2, 3]}, headers=h).status_code, 422)
            self.assertEqual(client.post(f"/study/pages/{self.pid}/card", json={"box": [80, 70, 420, 130]}).status_code, 401)
        finally:
            client.close()
            devices.close()
