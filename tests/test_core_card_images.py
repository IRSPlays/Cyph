"""Stage B3: automatic card diagram extraction + attaching/editing images on existing cards."""
from __future__ import annotations

import base64
import io
import json
from PIL import Image, ImageDraw
import pytest
from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.flow_import import crop_box, crop_whole, find_crop, source_page_image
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


TABLE = (150, 220, 1350, 700)


def _slide() -> Image.Image:
    """A white slide: a title, a two-column table with words in it, and a footer well below."""
    im = Image.new("RGB", (1500, 844), "white")
    d = ImageDraw.Draw(im)
    d.rectangle((150, 60, 900, 110), fill=(30, 30, 30))                                    # the title
    for i in range(6):
        d.rectangle((150, 220 + i * 80, 1350, 220 + i * 80 + 77), fill=(232, 200, 200) if i % 2 else (244, 232, 232))
        d.rectangle((180, 245 + i * 80, 500, 270 + i * 80), fill=(20, 20, 20))
        d.rectangle((760, 245 + i * 80, 1300, 270 + i * 80), fill=(20, 20, 20))
    d.line((700, 220, 700, 700), fill="white", width=3)
    d.rectangle((150, 790, 400, 810), fill=(90, 90, 90))                                   # the footer
    return im


def _bytes(im, kind="PNG") -> bytes:
    buf = io.BytesIO()
    im.save(buf, kind, quality=82)
    return buf.getvalue()


def test_a_rough_box_grows_until_the_table_is_whole():
    got = Image.open(io.BytesIO(crop_whole(_bytes(_slide(), "JPEG"), [350, 430, 750, 800])))       # through the middle of it
    w, h = TABLE[2] - TABLE[0], TABLE[3] - TABLE[1]
    assert w <= got.width <= w + 60 and h <= got.height <= h + 40                          # all of the table, not the title or the footer


def test_a_good_box_stays_and_a_photo_only_gets_a_margin():
    im = Image.open(io.BytesIO(crop_whole(_bytes(_slide()), [245, 90, 845, 910])))
    assert im.width < 1300 and im.height < 560
    noise = Image.effect_noise((800, 600), 90).convert("RGB")                             # a photo has no plain background to stop at
    got = Image.open(io.BytesIO(crop_whole(_bytes(noise), [400, 400, 600, 600])))
    assert 160 < got.width < 320 and 120 < got.height < 240


def test_specks_on_a_scanned_page_do_not_pull_the_crop_to_the_edges():
    im = _slide()
    for x in range(40, 1500, 130):
        im.putpixel((x, 703), (60, 60, 60))
        im.putpixel((x, 712), (60, 60, 60))
        im.putpixel((x, 721), (60, 60, 60))
        im.putpixel((x, 730), (60, 60, 60))
    got = Image.open(io.BytesIO(crop_whole(_bytes(im), [350, 430, 750, 800])))
    assert got.height <= TABLE[3] - TABLE[1] + 40


def test_card_rules_forbid_asking_what_the_picture_already_says():
    from cyph.core.picture_cards import PROMPT
    from cyph.core.exam_import import EXAM_PROMPT
    from cyph.core.study import IMPORT_PROMPT, PICTURE_RULE
    assert "shown with the question" in PICTURE_RULE
    assert all(PICTURE_RULE in p for p in (PROMPT, IMPORT_PROMPT, EXAM_PROMPT))


def test_an_old_crop_is_found_on_its_page():
    page = _slide()
    old = Image.open(io.BytesIO(crop_box(_bytes(page, "JPEG"), [350, 430, 750, 800])))
    assert find_crop(page, old) == (645, 295, 1200, 633)
    assert find_crop(page, Image.effect_noise((200, 100), 90).convert("RGB")) is None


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
    assert cropped.getpixel((cropped.width // 2, cropped.height // 2)) == (200, 80, 20)
    assert cropped.getpixel((2, 2)) == (20, 40, 60)                                       # and a little of the page around it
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
