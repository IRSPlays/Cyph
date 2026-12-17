"""A small picture of each board for its card in the gallery (his ask, 18 Dec 2026): what is really on it, drawn
once and kept until the board changes."""
from __future__ import annotations

import base64
import io

from PIL import Image

from cyph.core import board_preview as P
from cyph.core.study import StudyStore


def setup(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    return st, st.add_board(chem["id"], "Rates")


def img(out):
    assert out["mime"] == "image/jpeg"
    return Image.open(io.BytesIO(base64.b64decode(out["data"]))).convert("RGB")


def test_the_preview_shows_his_ink(tmp_path):
    st, bd = setup(tmp_path)
    st.put_items(bd["id"], [{"kind": "stroke", "x": 0, "y": 0, "w": 400, "h": 300,
                             "data": {"pts": [[0, 0], [400, 300]], "w": 8, "c": "#000000"}}])
    im = img(P.preview_of(st, bd["id"]))
    assert max(im.size) <= P.SIDE + 60
    w, h = im.size
    assert sum(im.getpixel((w // 2 + dx, h // 2 + dy))[0] for dx in (-2, 0, 2) for dy in (-2, 0, 2)) < 9 * 120   # the line is there
    assert im.getpixel((w - 4, 4))[0] > 230                                                                     # the rest is paper


def test_it_is_drawn_once_until_the_board_changes(tmp_path, monkeypatch):
    st, bd = setup(tmp_path)
    st.put_items(bd["id"], [{"kind": "sticky", "x": 0, "y": 0, "w": 200, "h": 200, "data": {"text": "Rate"}}])
    drawn = []
    real = P.eyes.picture
    monkeypatch.setattr(P.eyes, "picture", lambda *a, **k: drawn.append(1) or real(*a, **k))
    P.preview_of(st, bd["id"]); P.preview_of(st, bd["id"])
    assert len(drawn) == 1
    st.put_items(bd["id"], [{"kind": "sticky", "x": 300, "y": 0, "w": 200, "h": 200, "data": {"text": "Temperature"}}])
    P.preview_of(st, bd["id"])
    assert len(drawn) == 2


def test_an_empty_board_has_no_picture(tmp_path):
    st, bd = setup(tmp_path)
    assert P.preview_of(st, bd["id"]) == {"mime": "", "data": ""}


def test_the_gallery_asks_for_it_by_board(tmp_path):
    from fastapi.testclient import TestClient

    from cyph.core.app import Deps, create_app
    from cyph.core.devices import DeviceStore
    from cyph.core.limiter import Limiter
    from cyph.core.study import StudyService
    from cyph.memory import MemoryStore

    st, bd = setup(tmp_path)
    st.put_items(bd["id"], [{"kind": "sticky", "x": 0, "y": 0, "w": 200, "h": 150, "data": {"text": "Rate"}}])
    devices = DeviceStore(tmp_path / "devices.json")
    deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *x: None,
                pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=StudyService(st, None, background=False))
    c = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
    assert img(c.get(f"/study/boards/{bd['id']}/preview", headers=h).json()).size[0] > 100
    assert c.get("/study/boards/nope/preview", headers=h).status_code == 404
    assert c.get(f"/study/boards/{bd['id']}/preview").status_code == 401
