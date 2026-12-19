"""Picture check: each picture card's picture is cut again to just the drawing, with the words that give the answer
wiped, and waits for him to say Use new / Keep old / Bin / Try again. Nothing on a card changes until he does."""
from __future__ import annotations

import io
import json

import numpy as np
import pytest
from PIL import Image, ImageDraw

from cyph.core.picture_fix import PictureFixer, cut_out, find_drawings
from cyph.core.study import StudyService, StudyStore

LABEL = (700, 300, 900, 330)          # "used to measure depth": gives the answer away
AXIS = (420, 560, 470, 590)           # "10": a number the drawing needs
HEADING = (100, 60, 700, 100)


def page() -> Image.Image:
    """A slide: a pink frame round the edge, a heading, a drawing on the left (a ring and an arrow) with a label and an axis
    number beside it, and a second drawing far off on the right."""
    im = Image.new("RGB", (1200, 900), "white")
    d = ImageDraw.Draw(im)
    d.rectangle((20, 20, 1180, 880), outline=(230, 120, 140), width=5)
    d.rectangle(HEADING, fill=(30, 30, 30))
    d.ellipse((200, 250, 500, 550), outline=(0, 0, 0), width=8)
    d.line((350, 400, 690, 315), fill=(0, 0, 0), width=5)
    d.rectangle(LABEL, fill=(20, 20, 20))
    d.rectangle(AXIS, fill=(20, 20, 20))
    d.polygon([(950, 600), (1100, 600), (1025, 800)], fill=(40, 90, 200))
    return im


TEXTS = [{"box": HEADING, "text": "1.3 Measuring"}, {"box": LABEL, "text": "used to measure depth"}, {"box": AXIS, "text": "10"}]


def ocr(_im):
    return [dict(t) for t in TEXTS]


def png(im: Image.Image) -> bytes:
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def test_two_drawings_are_found_apart_and_the_frame_does_not_join_them():
    found = find_drawings(page(), TEXTS)
    ring = [b for b in found if b[0] <= 210 and b[1] <= 260 and b[2] >= 490 and b[3] >= 540]
    tri = [b for b in found if b[0] <= 960 and b[2] >= 1090 and b[3] >= 790]
    assert ring and tri
    assert all(b[2] - b[0] < 900 for b in found)                     # nothing spans the slide
    assert not any(b[0] <= 210 and b[2] >= 1090 for b in found)       # the two never merge


def test_the_cut_wipes_the_chosen_words_and_keeps_the_rest():
    pic = cut_out(page(), (180, 230, 920, 600), {1}, TEXTS)
    a = np.asarray(pic)
    dark = (a.max(2) < 60)
    h, w = dark.shape
    # the label sat right of the arrow tip (x 700-900): once it is wiped, the trim stops at the tip (x 690)
    assert pic.size[0] < 560 and pic.size[1] < 380
    assert dark.sum() > 2000                                         # the ring, the arrow and the axis number are still there
    keep = cut_out(page(), (180, 230, 920, 600), set(), TEXTS)
    assert keep.size[0] > 680                                        # not wiped: the label stays in


class FakeAI:
    """Answers by which question it is asked; each kind takes its replies in turn, the last one repeating."""
    def __init__(self, **replies):
        self.replies = {k: list(v) for k, v in replies.items()}
        self.asked = []

    def _next(self, kind):
        q = self.replies[kind]
        return q.pop(0) if len(q) > 1 else q[0]

    def generate(self, system, prompt, images=()):
        for kind, mark in (("pick", "numbered"), ("wipe", "TEXT PIECES"), ("rewrite", "NEW front"), ("check", "answerable")):
            if mark in prompt:
                self.asked.append(kind)
                return json.dumps(self._next(kind))
        raise AssertionError("unexpected prompt")


def setup(tmp_path, ai, front="In the diagram on page 1, what is the tail used for?", back="To measure depth"):
    st = StudyStore(tmp_path)
    svc = StudyService(st, ai, background=False)
    s = st.subject("Physics")
    src = st.add_source(s["id"], "Chapter 1", "photo", st.put_file("slide.png", "image/png", png(page())), "ready")
    old = st.put_file("card-p1.png", "image/png", png(page()))
    card = st.add_card(s["id"], front, back, "approved", image_id=old, source_id=src["id"])
    st.run("INSERT INTO reviews(card_id, grade, at, interval) VALUES(?,?,?,?)", (card["id"], 2, "2026-12-01", 3))
    return st, PictureFixer(svc, ocr=ocr), card


def ring_of(found):
    return next(i for i, b in enumerate(found, 1) if b[0] <= 210 and b[2] >= 490)


GOOD = {"ok": True, "answerable": True, "problems": []}


def pick(n=None, front="What is the tail used for?"):
    return {"verdict": "keep", "why": "the instrument", "parts": [n or ring_of(find_drawings(page(), TEXTS))], "front": front}


def test_a_proposal_waits_and_the_card_is_untouched(tmp_path):
    st, fx, card = setup(tmp_path, FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[GOOD]))
    fx.propose(card["id"])
    assert st.card(card["id"])["image_id"] == card["image_id"]
    [p] = fx.pending()
    assert p["card_id"] == card["id"] and p["old_image_id"] == card["image_id"] and p["image_id"] != card["image_id"]
    assert p["front"] == "What is the tail used for?" and p["back"] == "To measure depth"
    assert p["old_front"] == card["front"] and p["verdict"] == "keep"
    new = Image.open(io.BytesIO(st.get_file(p["image_id"])[1]))
    assert new.size[0] < 800                                         # just the drawing, not the slide


def test_use_new_swaps_picture_and_words_and_keeps_his_reviews(tmp_path):
    st, fx, card = setup(tmp_path, FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[GOOD]))
    p = fx.propose(card["id"])
    fx.decide(p["id"], "use")
    c = st.card(card["id"])
    assert c["image_id"] == p["image_id"] and c["front"] == "What is the tail used for?" and c["state"] == "approved"
    assert st.one("SELECT COUNT(*) n FROM reviews WHERE card_id=?", (card["id"],))["n"] == 1
    assert fx.pending() == []


def test_keep_old_leaves_the_card_and_drops_the_new_picture(tmp_path):
    st, fx, card = setup(tmp_path, FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[GOOD]))
    p = fx.propose(card["id"])
    fx.decide(p["id"], "keep")
    c = st.card(card["id"])
    assert c["image_id"] == card["image_id"] and c["front"] == card["front"]
    assert st.get_file(p["image_id"]) is None
    assert fx.pending() == []


def test_bin_suspends_the_card_so_it_can_come_back(tmp_path):
    st, fx, card = setup(tmp_path, FakeAI(pick=[{"verdict": "bin", "why": "a photo of a sprinter", "parts": [], "front": ""}], wipe=[{"wipe": []}], check=[GOOD]))
    p = fx.propose(card["id"])
    assert p["verdict"] == "bin" and p["image_id"] is None
    fx.decide(p["id"], "bin")
    assert st.card(card["id"])["state"] == "suspended"


def test_try_again_makes_a_fresh_proposal(tmp_path):
    ai = FakeAI(pick=[pick(front="First go?"), pick(front="Second go?")], wipe=[{"wipe": [1]}], check=[GOOD])
    st, fx, card = setup(tmp_path, ai)
    p = fx.propose(card["id"])
    q = fx.decide(p["id"], "retry")
    [w] = fx.pending()
    assert w["id"] == q["id"] != p["id"] and w["front"] == "Second go?"


def test_the_best_of_three_tries_is_kept(tmp_path):
    bad = {"ok": False, "answerable": True, "problems": ["a heading is in it"]}
    ai = FakeAI(pick=[pick(front="Try one?"), pick(front="Try two?")], wipe=[{"wipe": [1]}], check=[bad, GOOD])
    st, fx, card = setup(tmp_path, ai)
    p = fx.propose(card["id"])
    assert p["front"] == "Try two?" and p["problems"] == []
    assert ai.asked.count("pick") == 2                               # it stopped once a try passed


def test_a_try_that_never_passes_still_waits_with_its_problems_shown(tmp_path):
    bad = {"ok": False, "answerable": True, "problems": ["a note gives the answer"]}
    ai = FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[bad])
    st, fx, card = setup(tmp_path, ai)
    p = fx.propose(card["id"])
    assert ai.asked.count("pick") == 3
    assert p["problems"] == ["a note gives the answer"]


def test_a_label_card_gets_a_new_front_and_back(tmp_path):
    cant = {"ok": True, "answerable": False, "problems": ["the distance was only a label"]}
    rw = {"front": "The tail slides out of the end. What is it used to measure?", "back": "Depth"}
    ai = FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[cant, GOOD], rewrite=[rw])
    st, fx, card = setup(tmp_path, ai)
    p = fx.propose(card["id"])
    assert p["front"] == rw["front"] and p["back"] == "Depth" and p["rewrote"]
    fx.decide(p["id"], "use")
    assert st.card(card["id"])["back"] == "Depth"


def test_a_rewrite_that_invents_a_number_is_refused(tmp_path):
    cant = {"ok": True, "answerable": False, "problems": ["no values shown"]}
    rw = {"front": "The green path has parts of 4 km and 6 km. What distance is travelled?", "back": "10 km"}
    ai = FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[cant], rewrite=[rw])
    st, fx, card = setup(tmp_path, ai, front="What is the distance via the green path?", back="10 km")
    p = fx.propose(card["id"])
    assert "4 km" not in p["front"] and not p["rewrote"]
    assert any("answer" in x.lower() for x in p["problems"])


def test_every_picture_card_gets_one_proposal_and_a_second_run_adds_none(tmp_path):
    st, fx, card = setup(tmp_path, FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[GOOD]))
    st.add_card(card["subject_id"], "No picture here?", "Right", "approved")
    fx.run()
    fx.run()
    assert len(fx.pending()) == 1
    assert fx.status()["waiting"] == 1


def test_the_picture_check_routes(tmp_path):
    from fastapi.testclient import TestClient
    from cyph.core.app import Deps, create_app
    from cyph.core.devices import DeviceStore
    from cyph.core.limiter import Limiter
    from cyph.memory import MemoryStore
    st, fx, card = setup(tmp_path, FakeAI(pick=[pick()], wipe=[{"wipe": [1]}], check=[GOOD]))
    svc = fx.svc
    svc.picture_check.ocr = ocr
    devices = DeviceStore(tmp_path / "devices.db")
    deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *a: None,
                pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "t"}).json()["token"]}
    try:
        assert client.post("/study/picture-check/run", headers=h).json()["waiting"] == 1
        [p] = client.get("/study/picture-check", headers=h).json()["fixes"]
        assert p["card_id"] == card["id"] and p["old_image_id"] == card["image_id"]
        r = client.post(f"/study/picture-check/{p['id']}", headers=h, json={"action": "use"})
        assert r.status_code == 200 and r.json()["status"] == "used"
        assert st.card(card["id"])["image_id"] == p["image_id"]
        assert client.post(f"/study/picture-check/{p['id']}", headers=h, json={"action": "nope"}).status_code in (409, 422)
    finally:
        st.close()
