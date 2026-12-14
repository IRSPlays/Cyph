"""The iPad shelf: every notebook and board sits under a subject and a topic, with his own name, and can be moved or renamed."""
from __future__ import annotations

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


def make(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    svc = StudyService(st, None, background=False)
    devices = DeviceStore(tmp_path / "devices.db")
    deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None,
                log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    c = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
    return st, chem, c, h, devices


def test_a_notebook_gets_a_topic_by_name_and_shows_it(tmp_path):
    st, chem, c, h, devices = make(tmp_path)
    try:
        nb = c.post("/study/notebooks", headers=h, json={"subject": chem["id"], "title": "Moles  practice", "topic": "Mole concept"}).json()
        assert nb["title"] == "Moles practice"
        assert nb["topic"] == "Mole concept" and nb["topic_id"]
        again = c.post("/study/notebooks", headers=h, json={"subject": chem["id"], "title": "Second", "topic": nb["topic_id"]}).json()
        assert again["topic_id"] == nb["topic_id"]                       # a topic id picks that topic, no duplicate
        listed = c.get("/study/notebooks", headers=h).json()["notebooks"]
        assert {n["topic"] for n in listed} == {"Mole concept"}
    finally:
        devices.close()


def test_an_old_notebook_has_no_topic_and_can_be_filed_and_renamed(tmp_path):
    st, chem, c, h, devices = make(tmp_path)
    try:
        nb = st.add_notebook(chem["id"], "Old one")
        assert (nb["topic_id"], nb["topic"]) == ("", "")
        got = c.patch(f"/study/notebooks/{nb['id']}", headers=h, json={"subject": chem["id"], "title": "Bonding", "topic": "Ionic bonding"}).json()
        assert (got["title"], got["topic"]) == ("Bonding", "Ionic bonding")
        assert c.patch(f"/study/notebooks/{nb['id']}", headers=h, json={"title": "   "}).status_code == 422   # a name cannot be blank
    finally:
        devices.close()


def test_moving_a_notebook_to_a_subject_keeps_old_patch_working(tmp_path):
    st, chem, c, h, devices = make(tmp_path)
    try:
        nb = st.add_notebook(None, "Loose")
        got = c.patch(f"/study/notebooks/{nb['id']}", headers=h, json={"subject": chem["id"]}).json()
        assert got["subject_id"] == chem["id"] and got["title"] == "Loose"
    finally:
        devices.close()


def test_boards_have_topics_too(tmp_path):
    st, chem, c, h, devices = make(tmp_path)
    try:
        b = c.post("/study/boards", headers=h, json={"subject": chem["id"], "title": "Lattice map", "topic": "Ionic bonding"}).json()
        assert b["topic"] == "Ionic bonding"
        row = c.get("/study/boards", headers=h).json()["boards"][0]
        assert (row["topic"], row["topic_id"]) == ("Ionic bonding", b["topic_id"])
        got = c.patch(f"/study/boards/{b['id']}", headers=h, json={"title": "Lattices", "topic": "Metallic bonding"}).json()
        assert (got["title"], got["topic"]) == ("Lattices", "Metallic bonding")
        assert st.add_board(chem["id"], "No topic")["topic"] == ""
        assert c.patch(f"/study/boards/{b['id']}", headers=h, json={}).status_code == 422     # nothing to change is refused
    finally:
        devices.close()
