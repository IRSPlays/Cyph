"""Wave 3 Stage C: audio run-throughs for hands-free revision."""
from __future__ import annotations

import json

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


class FakeListenAI:
    def generate(self, system, prompt, images=()):
        return json.dumps({
            "title": "Mole Concept Audio Briefing",
            "chapters": [
                {"title": "Avogadro Constant", "script": "One mole contains 6.02 times ten to the twenty-three particles."},
                {"title": "Molar Mass Trap", "script": "Always sum relative atomic masses for the whole formula before dividing."},
            ],
        })


def test_listen_generate_and_list_routes(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    svc = StudyService(st, FakeListenAI(), background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    mem = MemoryStore(tmp_path / "mem.db")
    deps = Deps(devices=devices, planner=None, store=mem, brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "PC"}).json()["token"]}
    try:
        r = client.post("/study/listen", headers=h, json={"subject": chem["id"]})
        assert r.status_code == 200
        assert len(r.json()["chapters"]) == 2
        got = client.get(f"/study/listen?subject={chem['id']}", headers=h)
        assert got.status_code == 200
        assert len(got.json()["runthroughs"]) == 1
    finally:
        devices.close()
