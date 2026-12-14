"""A second pass over every imported PDF, page by page as pictures, adding cards that need a diagram, graph or
structure. New cards are drafts; a PDF is done once; nothing is asked twice."""
from __future__ import annotations

import io
import json

from fastapi.testclient import TestClient
from PIL import Image

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


def pdf(pages=2) -> bytes:
    ims = [Image.new("RGB", (400, 560), (255, 255, 255 - 40 * i)) for i in range(pages)]
    buf = io.BytesIO()
    ims[0].save(buf, "PDF", save_all=True, append_images=ims[1:])
    return buf.getvalue()


class FakeAI:
    def __init__(self):
        self.calls = []

    def embed(self, texts):
        return [[0.0] for _ in texts]

    def generate(self, system, prompt, parts=()):
        self.calls.append((prompt, len(parts)))
        return json.dumps({"cards": [
            {"front": "Label the apparatus used to collect a gas over water.", "back": "Delivery tube, beehive shelf, gas jar.", "image": {"page": 2, "box": [100, 100, 600, 900]}},
            {"front": "What is a catalyst?", "back": "A substance that speeds up a reaction and is chemically unchanged."},           # no picture: not this pass
            {"front": "What is rate of reaction?", "back": "Already a card.", "image": {"page": 1, "box": [0, 0, 500, 500]}},  # already a card
        ]})


def setup(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = FakeAI()
    svc = StudyService(st, ai, background=False)
    fid = st.put_file("rates.pdf", "application/pdf", pdf())
    src = st.add_source(chem["id"], "Rates lecture", "notes", fid, status="ready")
    note = st.add_note(chem["id"], "Rates lecture", "notes", "import", src["id"], "Rate of reactions")
    st.add_card(chem["id"], "What is rate of reaction?", "Change in amount per unit time.", "approved", "Rate of reactions")
    return st, chem, svc, ai, src, note


def test_each_pdf_is_read_as_pictures_and_only_picture_cards_are_added_as_drafts(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    got = svc.pictures.run()
    assert got == {"sources": 1, "made": 1}
    prompt, nparts = ai.calls[0]
    assert nparts == 2                                         # both pages, as pictures the model can see
    assert "What is rate of reaction?" in prompt              # he already has this: do not repeat it
    assert "keyword" in prompt.lower()
    new = st.one("SELECT * FROM cards WHERE front LIKE 'Label the apparatus%'")
    assert new["state"] == "draft" and new["image_id"] and new["source_id"] == src["id"]
    assert new["topic_id"] == note["topic_id"]
    assert st.one("SELECT COUNT(*) n FROM cards WHERE front='What is a catalyst?'")["n"] == 0


def test_a_pdf_is_only_done_once(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    svc.pictures.run()
    assert svc.pictures.run() == {"sources": 0, "made": 0}
    assert len(ai.calls) == 1


def test_the_app_starts_the_pass_and_shows_how_it_went(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    devices = DeviceStore(tmp_path / "devices.db")
    try:
        deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *x: None,
                    pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
        c = TestClient(create_app(deps))
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
        assert c.post("/study/cards/pictures", headers=h).status_code == 200
        s = c.get("/study/cards/pictures", headers=h).json()
        assert s["running"] is False and s["made"] == 1 and s["done"] == 1
    finally:
        devices.close()
