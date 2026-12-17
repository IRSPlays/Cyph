"""Show me the method: Ember gets his real question, its model answer and mark scheme, his notes and the few recipes that fit,
and writes the pen lesson. Code checks it, gives Ember one chance to fix what it got wrong, and falls back to the mark scheme."""
import json

import pytest
from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.method_recipes import RECIPES, recipe_text
from cyph.core.study import StudyError, StudyService, StudyStore
from cyph.memory import MemoryStore

FORCES = next(r for r in RECIPES if r.id == "physics.forces")
GOOD = {"recipe": "physics.forces", "say": "Let's find the resultant first.", "lesson": FORCES.example["lesson"],
        "chips": ["Why subtract?", "Another one"]}
BROKEN = {"recipe": "physics.forces", "say": "x", "lesson": {"steps": [
    {"name": "One", "say": "Circle it.", "pen": [{"do": "mark", "on": "nope", "part": "3000"}]},
    {"name": "Two", "say": "Write it.", "pen": [{"do": "write", "id": "a", "text": "F = 2400"}]}]}}


class Scripted:
    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    def generate(self, system, prompt, parts=()):
        self.calls.append((system, prompt))
        r = self.replies.pop(0) if self.replies else "no"
        return r if isinstance(r, str) else json.dumps(r)


@pytest.fixture
def make(tmp_path):
    made = []

    def go(*replies, scheme=None, answer=r"2\ \text{m/s}^2"):
        st = StudyStore(tmp_path / f"s{len(made)}")
        phy = st.subject("Physics")["id"]
        t = st.one("SELECT id FROM topics WHERE subject_id=? AND lower(name)='dynamics'", (phy,))
        tid = t["id"] if t else "t1"
        if not t:
            st.run("INSERT INTO topics(id,subject_id,name,created) VALUES('t1',?,'Dynamics','')", (phy,))
        st.run("INSERT INTO notes(id,subject_id,topic_id,title,body,kind,created,updated) VALUES('n1',?,?,'Forces',"
               "'Resultant force = sum of forces along the line. F = ma uses the RESULTANT.','import','','')", (phy, tid))
        sch = [{"point": "Resultant 3000 - 600 = 2400 N", "marks": 1}, {"point": "a = 2400/1200", "marks": 1},
               {"point": "2 m/s^2", "marks": 1, "final": True}] if scheme is None else scheme
        st.run("INSERT INTO questions(id,subject_id,topic_id,text,marks,scheme,answer,state,created) VALUES('q1',?,?,?,3,?,?,'active','')",
               (phy, tid, "A 1200 kg car has a driving force of 3000 N and resistance of 600 N. Find its acceleration.", json.dumps(sch), answer))
        ai = Scripted(*replies)
        svc = StudyService(st, ai, background=False)
        made.append(st)
        return svc, ai

    yield go
    for st in made:
        st.close()


def test_a_good_lesson_comes_back_after_one_call(make):
    svc, ai = make(GOOD)
    out = svc.method("q1", attempt="a = 3000/1200 = 2.5")
    assert len(ai.calls) == 1
    assert out["recipe"] == "physics.forces"
    assert [s["name"] for s in out["lesson"]["steps"]] == ["The forces", "Resultant", "F = ma"]
    assert out["lesson"]["figure"]["kind"] == "forces"
    assert out["chips"] == ["Why subtract?", "Another one"]
    assert out["say"] == "Let's find the resultant first."


def test_ember_sees_his_question_the_answer_his_notes_his_attempt_and_the_recipes(make):
    svc, ai = make(GOOD)
    svc.method("q1", attempt="a = 3000/1200 = 2.5")
    system, prompt = ai.calls[0]
    assert "driving force of 3000 N" in prompt
    assert "Resultant 3000 - 600 = 2400 N" in prompt               # the mark scheme
    assert r"2\ \text{m/s}^2" in prompt                            # the model answer
    assert "F = ma uses the RESULTANT" in prompt                    # his notes for the topic
    assert "a = 3000/1200 = 2.5" in prompt                          # what he wrote
    assert recipe_text(FORCES) in prompt                            # the recipe that fits, with its worked example
    assert "Physics" in system


def test_a_broken_lesson_gets_one_repair_round_that_lists_its_problems(make):
    svc, ai = make(BROKEN, GOOD)
    out = svc.method("q1")
    assert len(ai.calls) == 2
    assert 'Step 1: the mark on line "nope" comes before that line is written.' in ai.calls[1][1]
    assert out["lesson"]["steps"][0]["name"] == "The forces"


def test_it_never_asks_more_than_twice(make):
    svc, ai = make(BROKEN, BROKEN, GOOD)
    out = svc.method("q1")
    assert len(ai.calls) == 2
    assert out["lesson"]["steps"][1]["pen"] == [{"do": "write", "id": "a", "math": False, "text": "F = 2400"}]   # the bad mark is dropped


def test_when_ember_fails_twice_the_mark_scheme_becomes_the_lesson(make):
    svc, ai = make("not json", "still not")
    out = svc.method("q1")
    assert out["recipe"] == "scheme"
    steps = out["lesson"]["steps"]
    assert len(steps) == 3
    assert steps[0]["pen"][0]["text"] == "Resultant 3000 - 600 = 2400 N"
    assert out["lesson"]["answer"]["text"] == r"2\ \text{m/s}^2"


def test_a_long_mark_scheme_is_folded_into_five_steps(make):
    svc, ai = make("x", "x", scheme=[{"point": f"point {i}", "marks": 1} for i in range(8)])
    steps = svc.method("q1")["lesson"]["steps"]
    assert len(steps) == 5
    assert sum(len(s["pen"]) for s in steps) == 8


def test_no_lesson_and_no_scheme_says_so_plainly(make):
    svc, ai = make("x", "x", scheme=[])
    out = svc.method("q1")
    assert out["lesson"] is None and out["say"]


def test_a_question_he_types_works_without_a_stored_one(make):
    svc, ai = make(GOOD)
    out = svc.method(None, question="A car of 1200 kg has 3000 N forward and 600 N back. Acceleration?", subject_ref="Physics")
    assert out["lesson"] and "3000 N forward" in ai.calls[0][1]


def test_no_question_at_all_is_refused(make):
    svc, _ = make(GOOD)
    with pytest.raises(StudyError):
        svc.method(None, question="  ")


def test_the_api_route(tmp_path, make):
    svc, _ = make(GOOD)
    devices = DeviceStore(tmp_path / "devices.db")
    deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *a: None,
                pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
    try:
        r = client.post("/study/method", json={"question_id": "q1", "attempt": "2.5"}, headers=h)
        assert r.status_code == 200 and r.json()["recipe"] == "physics.forces"
        assert client.post("/study/method", json={"question": ""}, headers=h).status_code == 422
    finally:
        devices.close()


def test_this_didnt_help_is_kept_for_the_bank(make):
    svc, _ = make()
    les = FORCES.example["lesson"]
    out = svc.method_flag("q1", "", "physics.forces", les, "It skipped the resultant step")
    assert out["saved"] and out["count"] == 1
    row = svc.store.one("SELECT * FROM method_flags")
    assert (row["question_id"], row["recipe"], row["reason"]) == ("q1", "physics.forces", "It skipped the resultant step")
    assert "driving force" in row["question"] and json.loads(row["lesson"])["steps"]
    assert row["subject"] == "Physics" and row["answer"] and json.loads(row["scheme"])


def test_a_flag_needs_a_question_and_keeps_its_size_in_check(make):
    svc, _ = make()
    with pytest.raises(StudyError):
        svc.method_flag(None, "", "x", None, "")
    svc.method_flag(None, "typed question " * 1000, "x" * 500, {"big": "y" * 100000}, "r" * 5000)
    row = svc.store.one("SELECT * FROM method_flags")
    assert len(row["question"]) <= 4000 and len(row["recipe"]) <= 40 and len(row["lesson"]) <= 40000 and len(row["reason"]) <= 500


def test_the_flag_route(tmp_path, make):
    svc, _ = make()
    devices = DeviceStore(tmp_path / "devices.db")
    deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *a: None,
                pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
    client = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + client.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
    try:
        r = client.post("/study/method/flag", json={"question_id": "q1", "recipe": "physics.forces", "lesson": FORCES.example["lesson"], "reason": "too fast"}, headers=h)
        assert r.status_code == 200 and r.json()["saved"]
        assert client.post("/study/method/flag", json={"question": ""}, headers=h).status_code == 422
    finally:
        devices.close()


def test_a_flashcard_is_taught_from_its_front_and_back(make):
    svc, ai = make(GOOD)
    st = svc.store
    phy = st.subject("Physics")["id"]
    card = st.add_card(phy, "A 2 kg trolley is pulled by a resultant force of 6 N. Find its acceleration.", "a = F/m = 6/2 = 3 m/s^2", "approved", "Dynamics")
    out = svc.method(card_id=card["id"])
    prompt = ai.calls[0][1]
    assert "HIS QUESTION:\nA 2 kg trolley" in prompt and "MODEL ANSWER: a = F/m = 6/2 = 3 m/s^2" in prompt
    assert "Subject: Physics" in prompt and "Topic: Dynamics" in prompt and "Resultant force = sum" in prompt   # his notes on the card's topic
    assert out["lesson"] and out["recipe"] == "physics.forces"
    with pytest.raises(StudyError):
        svc.method(card_id="nope")
