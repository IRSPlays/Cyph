"""Wave 2: quiet hours, Freeform boards, live ink relay, presence, and Cyph board agent."""
from __future__ import annotations

from datetime import datetime
import json

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.quiet import is_quiet, set_quiet_schedule
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


class FakeBoardAI:
    def generate(self, system, prompt, images=()):
        return json.dumps({"reply": "Your ionic lattice sticky looks accurate.", "sticky": "Add Na+ and Cl- charges!"})


def test_quiet_schedule_and_override(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    assert is_quiet(st, datetime(2026, 12, 14, 9, 0)) is True     # Mon 09:00
    assert is_quiet(st, datetime(2026, 12, 14, 16, 0)) is False   # Mon 16:00
    assert is_quiet(st, datetime(2026, 12, 13, 9, 0)) is False    # Sun 09:00
    set_quiet_schedule(st, {"enabled": False})
    assert is_quiet(st, datetime(2026, 12, 14, 9, 0)) is False
    st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("quiet_manual", "1"))
    assert is_quiet(st, datetime(2026, 12, 14, 21, 0)) is True


def test_board_batch_ask_presence_live_ink_and_quiet_routes(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    bd = st.add_board(chem["id"], "Bonding Map")
    svc = StudyService(st, FakeBoardAI(), background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    mem = MemoryStore(tmp_path / "mem.db")
    deps = Deps(devices=devices, planner=None, store=mem, brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}

    try:
        r_batch = client.post(f"/study/boards/{bd['id']}/items/batch", headers=h, json={
            "upserts": [
                {"id": "i1", "kind": "sticky", "x": 40, "y": 40, "w": 200, "h": 140, "data": {"text": "NaCl lattice"}},
                {"id": "i2", "kind": "stroke", "x": 0, "y": 0, "w": 100, "h": 50, "data": {"pts": [[10, 10], [80, 40]], "w": 3}},
            ],
            "deletes": [],
        })
        assert r_batch.status_code == 200
        assert r_batch.json()["upserted"] == 2
        assert len(r_batch.json()["board"]["items"]) == 2

        r_ask = client.post(f"/study/boards/{bd['id']}/ask", headers=h, json={"question": "Check my diagram", "add_sticky": True})
        assert r_ask.status_code == 200
        assert "ionic" in r_ask.json()["reply"].lower()
        assert r_ask.json()["sticky"]["kind"] == "sticky"
        assert len(st.board(bd["id"])["items"]) == 3

        r_pres = client.post("/study/presence", headers=h, json={"view": "board", "ref": bd["id"]})
        assert r_pres.status_code == 200
        assert len(client.get("/study/presence", headers=h).json()["devices"]) == 1

        r_ink = client.post("/study/live-ink", headers=h, json={"channel": f"board:{bd['id']}", "kind": "stroke", "payload": {"pts": [[0, 0], [10, 10]]}})
        assert r_ink.status_code == 200
        seq = r_ink.json()["seq"]
        assert client.get(f"/study/live-ink/board:{bd['id']}?after={seq - 1}", headers=h).json()["packets"][0]["seq"] == seq

        r_q = client.post("/study/quiet", headers=h, json={"enabled": False})
        assert r_q.status_code == 200
        assert r_q.json()["schedule"]["enabled"] is False
    finally:
        devices.close()


class ReadingAI:
    """Hands back what he wrote, and keeps the picture it was shown."""
    reply = '{"text": "sin \\u03b8 = 1/\\u221a2"}'

    def generate(self, system, prompt, images=()):
        self.images = list(images)
        return self.reply


def stroke(iid, x, y, pts, c="#e6283c", w=3):
    return {"id": iid, "kind": "stroke", "x": x, "y": y, "w": 100, "h": 40, "data": {"pts": pts, "c": c, "w": w, "k": "pen"}}


def board_with_ink(tmp_path, ai):
    st = StudyStore(tmp_path / "study.db")
    svc = StudyService(st, ai, background=False)
    bd = st.add_board(st.subject("Chemistry")["id"], "Trig")
    st.put_items(bd["id"], [stroke("a", 500, 300, [[0, 0], [100, 40]]), stroke("b", 620, 300, [[0, 40], [60, 0]]),
                            stroke("far", 7000, 4000, [[0, 0], [90, 90]], c="#0000ff")])
    return st, svc, bd


def test_turn_into_text_reads_only_the_chosen_ink(tmp_path):
    import io
    from PIL import Image
    from cyph.core.boards import BoardService
    ai = ReadingAI()
    st, svc, bd = board_with_ink(tmp_path, ai)
    assert BoardService(svc).read_ink(bd["id"], ["a", "b"]) == {"text": "sin \u03b8 = 1/\u221a2"}
    im = Image.open(io.BytesIO(ai.images[0]["data"])).convert("RGB")
    colours = {c for _, c in im.getcolors(1 << 20)}
    assert (230, 40, 60) in colours and (0, 0, 255) not in colours
    assert len(st.board(bd["id"])["items"]) == 3                     # the app swaps the ink for the text, so undo can bring it back


def test_turn_into_text_says_so_when_there_is_nothing_to_read(tmp_path):
    import pytest
    from cyph.core.boards import BoardService
    from cyph.core.study import StudyError
    ai = ReadingAI()
    st, svc, bd = board_with_ink(tmp_path, ai)
    with pytest.raises(StudyError):
        BoardService(svc).read_ink(bd["id"], ["nope"])
    ai.reply = '{"text": ""}'
    with pytest.raises(StudyError):
        BoardService(svc).read_ink(bd["id"], ["a"])


def test_a_batch_is_one_change_and_can_answer_without_the_whole_board(tmp_path):
    import pytest
    from cyph.core.boards import BoardService
    st, svc, bd = board_with_ink(tmp_path, ReadingAI())
    b = BoardService(svc)
    got = b.batch_items(bd["id"], [stroke("a", 1, 2, [[0, 0]])], ["b"], light=True)
    assert got == {"upserted": 1, "deleted": 1}
    with pytest.raises(Exception):
        b.batch_items(bd["id"], [{"kind": "nonsense"}], ["a"])
    assert {i["id"] for i in st.board(bd["id"])["items"]} == {"a", "far"}


def test_the_board_picture_cyph_sees_keeps_his_ink_colours(tmp_path):
    import io
    from PIL import Image
    from cyph.core.boards import BoardService
    st, svc, bd = board_with_ink(tmp_path, ReadingAI())
    im = Image.open(io.BytesIO(BoardService(svc).snapshot_png(bd["id"]))).convert("RGB")
    assert (0, 0, 255) in {c for _, c in im.getcolors(1 << 20)}
