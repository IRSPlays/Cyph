"""Wave 3 Stage D: automatic nightly SQLite backups with rotation and integrity verification."""
from __future__ import annotations

import sqlite3

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.backup import StudyBackup
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


class DummyAI:
    def generate(self, system, prompt, images=()):
        return "{}"


def test_backup_creates_valid_sqlite_copy_and_rotates(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    st.add_card(chem["id"], "Formula of water?", "H2O", "approved")
    bk = StudyBackup(st, backup_dir=tmp_path / "backups", keep=2)

    r1 = bk.run_once(force=True)
    r2 = bk.run_once(force=True)
    r3 = bk.run_once(force=True)
    assert r1 and r2 and r3
    assert bk.status()["count"] == 2

    # Verify backup SQLite integrity
    latest_path = (tmp_path / "backups") / bk.status()["latest"]
    conn = sqlite3.connect(str(latest_path))
    rows = conn.execute("SELECT front FROM cards").fetchall()
    conn.close()
    assert ("Formula of water?",) in rows


def test_backup_api_routes(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    svc = StudyService(st, DummyAI(), background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    mem = MemoryStore(tmp_path / "mem.db")
    deps = Deps(devices=devices, planner=None, store=mem, brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "PC"}).json()["token"]}
    try:
        r_post = client.post("/study/backup", headers=h)
        assert r_post.status_code == 200
        assert r_post.json()["bytes"] > 0
        r_get = client.get("/study/backup", headers=h)
        assert r_get.status_code == 200
        assert r_get.json()["count"] >= 1
    finally:
        devices.close()
