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
