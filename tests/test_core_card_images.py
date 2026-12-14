"""Stage B3: automatic card diagram extraction + attaching/editing images on existing cards."""
from __future__ import annotations

import base64
import io
import json
from PIL import Image
import pytest
from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.flow_import import crop_box, source_page_image
from cyph.core.limiter import Limiter
from cyph.core.study import StudyError, StudyService, StudyStore
from cyph.memory import MemoryStore


def _png_bytes(w=1000, h=1000, color=(20, 40, 60), patch_box=(100, 100, 500, 600), patch_color=(220, 40, 40)) -> bytes:
    im = Image.new("RGB", (w, h), color)
    ymin, xmin, ymax, xmax = patch_box
    x0, y0 = round(xmin * w / 1000), round(ymin * h / 1000)
    x1, y1 = round(xmax * w / 1000), round(ymax * h / 1000)
    for y in range(y0, y1):
        for x in range(x0, x1):
            im.putpixel((x, y), patch_color)
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def _pdf_from_image(im_bytes: bytes) -> bytes:
    pil = Image.open(io.BytesIO(im_bytes)).convert("RGB")
    out = io.BytesIO()
    pil.save(out, "PDF")
    return out.getvalue()


class FakeAI:
    def __init__(self, reply: dict):
        self.reply = reply

    def generate(self, system, prompt, images=()):
        return json.dumps(self.reply)

    def embed(self, texts):
        return [[0.1, 0.2, 0.3] for _ in texts]


def test_crop_box_crops_0_1000_coordinates():
    raw = _png_bytes(1000, 1000, patch_box=(100, 200, 500, 700), patch_color=(250, 10, 10))
    cropped = crop_box(raw, [100, 200, 500, 700])
    im = Image.open(io.BytesIO(cropped))
    assert im.size == (500, 400)
    assert im.getpixel((10, 10)) == (250, 10, 10)


def test_crop_box_rejects_invalid_boxes():
    raw = _png_bytes(200, 200)
    with pytest.raises(StudyError):
        crop_box(raw, [500, 100, 400, 600])
    with pytest.raises(StudyError):
        crop_box(raw, [100, 100])


def test_import_extracts_card_image_crop(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    png = _png_bytes(800, 600, patch_box=(200, 200, 700, 800), patch_color=(200, 80, 20))
    ai = FakeAI({
        "title": "Ionic bonding",
        "kind": "notes",
        "subject": "Chemistry",
        "topic": "Chemical bonding",
        "clean_notes": "NaCl forms an ionic lattice.",
        "summary": "Ionic lattice.",
        "key_terms": [],
        "study_guide": "",
        "cards": [
            {"front": "What structure is shown here?", "back": "Sodium chloride ionic lattice.", "image": {"page": 1, "box": [200, 200, 700, 800]}},
            {"front": "What ions form NaCl?", "back": "Na+ and Cl-."},
        ],
        "questions": [],
    })
    svc = StudyService(st, ai, background=False)
    src = svc.import_source(chem["id"], "bonding.png", "image/png", png)
    cards = st.cards(chem["id"])
    with_img = [c for c in cards if c["front"].startswith("What structure")]
    without_img = [c for c in cards if c["front"].startswith("What ions")]
    assert len(with_img) == 1 and with_img[0]["image_id"]
    assert len(without_img) == 1 and not without_img[0]["image_id"]
    got = st.get_file(with_img[0]["image_id"])
    assert got is not None and got[0]["mime"] == "image/png"
    cropped = Image.open(io.BytesIO(got[1]))
    assert cropped.getpixel((10, 10)) == (200, 80, 20)
    assert src["id"]


def test_source_page_image_and_card_image_api(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    png = _png_bytes(600, 800, patch_box=(100, 100, 400, 500), patch_color=(30, 180, 90))
    pdf = _pdf_from_image(png)
    fid = st.put_file("notes.pdf", "application/pdf", pdf)
    src = st.add_source(chem["id"], "notes.pdf", "pdf", fid, "ready")
    card = st.add_card(chem["id"], "Name the structure", "Covalent network", "approved")

    page_bytes = source_page_image(st, src["id"], 1)
    assert Image.open(io.BytesIO(page_bytes)).size[0] > 0

    svc = StudyService(st, FakeAI({}), background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    mem = MemoryStore(tmp_path / "mem.db")
    deps = Deps(devices=devices, planner=None, store=mem, brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "t"}).json()["token"]}

    try:
        # 1. Fetch source page PNG
        r_pg = client.get(f"/study/sources/{src['id']}/page/1", headers=h)
        assert r_pg.status_code == 200
        assert r_pg.json()["mime"] == "image/png"

        # 2. Attach cropped image from source to existing card
        r_crop = client.post(f"/study/cards/{card['id']}/image", headers=h, json={"source_id": src["id"], "page": 1, "box": [100, 100, 400, 500]})
        assert r_crop.status_code == 200
        img1 = r_crop.json()["image_id"]
        assert img1

        # 3. Replace with uploaded PNG
        b64 = base64.b64encode(_png_bytes(100, 100)).decode()
        r_up = client.post(f"/study/cards/{card['id']}/image", headers=h, json={"mime": "image/png", "data": b64})
        assert r_up.status_code == 200
        img2 = r_up.json()["image_id"]
        assert img2 and img2 != img1
        assert st.get_file(img1) is None  # old unreferenced card image cleaned up

        # 4. Remove image via PATCH empty string
        r_clr = client.patch(f"/study/cards/{card['id']}", headers=h, json={"image_id": ""})
        assert r_clr.status_code == 200
        assert not r_clr.json()["image_id"]
        assert st.get_file(img2) is None
    finally:
        devices.close()
