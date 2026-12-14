"""Wave 3 Stage A: Pen-to-PC recognition and SVG graph plotter."""
from __future__ import annotations

import json

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.graphs import plot_svg
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


class FakePenAI:
    def generate(self, system, prompt, images=()):
        return json.dumps({"text": "y = x^2 - 4", "latex": "y = x^2 - 4", "graph": "x**2 - 4"})


def test_plot_svg_renders_valid_svg():
    svg = plot_svg("x**2 - 4", -5, 5, "Parabola")
    assert svg.startswith("<svg")
    assert "<polyline" in svg
    assert "Parabola" in svg


def test_pen_recognise_and_graph_routes(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    svc = StudyService(st, FakePenAI(), background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    mem = MemoryStore(tmp_path / "mem.db")
    deps = Deps(devices=devices, planner=None, store=mem, brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "PC"}).json()["token"]}
    try:
        r = client.post("/study/pen/recognise", headers=h, json={"strokes": [{"pts": [[10, 10], [80, 90]], "w": 3}]})
        assert r.status_code == 200
        body = r.json()
        assert body["latex"] == "y = x^2 - 4"
        assert "<svg" in body["svg"]

        rec = client.get("/study/pen/recent", headers=h)
        assert rec.status_code == 200
        assert len(rec.json()["items"]) == 1

        g = client.post("/study/pen/graph", headers=h, json={"expr": "sin(x)", "x_min": -6, "x_max": 6})
        assert g.status_code == 200
        assert "<polyline" in g.json()["svg"]
    finally:
        devices.close()
