"""Wave 3 Stage B: timed exam mode, syllabus coverage, and real marks tracking."""
from __future__ import annotations

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


class DummyAI:
    def generate(self, system, prompt, images=()):
        return "{}"


def test_exam_mode_coverage_and_real_marks(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    tid = st.topic(chem["id"], "Mole concept")
    st.run(
        "INSERT INTO questions(id,subject_id,topic_id,source_id,origin,ref,text,marks,scheme,answer,numeric,unit,key,quick,figure,state,created) "
        "VALUES('q1',?,?,?,?,?,?,2,'[]','2 mol',2,'mol','2 mol','','','active','2026-12-14')",
        (chem["id"], tid, "", "source", "Q1", "Find moles in 36 g of H2O."),
    )
    svc = StudyService(st, DummyAI(), background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    mem = MemoryStore(tmp_path / "mem.db")
    deps = Deps(devices=devices, planner=None, store=mem, brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "PC"}).json()["token"]}
    try:
        r_start = client.post("/study/exams/start", headers=h, json={"subject": chem["id"], "minutes": 30, "limit": 5})
        assert r_start.status_code == 200
        pid = r_start.json()["id"]
        assert len(r_start.json()["questions"]) == 1

        r_sub = client.post(f"/study/exams/{pid}/submit", headers=h, json={"answers": {"q1": "2 mol"}})
        assert r_sub.status_code == 200
        assert r_sub.json()["score"] == 2.0

        r_cov = client.get(f"/study/coverage?subject={chem['id']}", headers=h)
        assert r_cov.status_code == 200
        assert r_cov.json()["covered"] >= 1

        r_add = client.post("/study/real-marks", headers=h, json={"subject": chem["id"], "title": "WA2", "score": 34, "max": 40})
        assert r_add.status_code == 200
        r_marks = client.get(f"/study/real-marks?subject={chem['id']}", headers=h)
        assert r_marks.status_code == 200
        assert r_marks.json()["avg_pct"] == 85
    finally:
        devices.close()
