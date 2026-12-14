"""Cards that say the same thing merge into one, at midnight, without losing a single keyword, and every merge can be undone."""
from __future__ import annotations

import json
from datetime import datetime

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.card_merge import CardMerger, keywords
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import IMPORT_PROMPT, TZ, StudyError, StudyService, StudyStore
from cyph.memory import MemoryStore


class FakeAI:
    """Says every pair it is shown is the same fact, and writes the merge it was given."""
    def __init__(self, merged=None, same=True):
        self.merged, self.same, self.prompts = merged, same, []

    def embed(self, texts):
        raise StudyError("no embeddings here")         # the word match alone must find a re-uploaded chapter

    def generate(self, system, prompt, parts=()):
        self.prompts.append(prompt)
        n = prompt.count("PAIR ")
        front, back = self.merged or ("What is dynamic equilibrium?", "When the forward and reverse reactions happen at the same rate in a closed system.")
        return json.dumps({"pairs": [{"i": i, "same": self.same, "front": front, "back": back} for i in range(n)]})


def setup(tmp_path, **kw):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = FakeAI(**kw)
    svc = StudyService(st, ai, background=False)
    a = st.add_card(chem["id"], "What is dynamic equilibrium?", "Forward and reverse reactions happen at the same rate in a closed system.", "approved")
    b = st.add_card(chem["id"], "Define dynamic equilibrium.", "The forward and reverse reactions go at the same rate, in a closed system.", "approved")
    st.run("UPDATE cards SET reps=5, due='2027-01-20', stability=30 WHERE id=?", (b["id"],))
    return st, chem, svc, ai, a, b


def test_two_cards_of_the_same_fact_become_one_keeping_the_practised_schedule(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path)
    got = svc.merger.run()
    assert got["merged"] == 1
    left = st.cards(chem["id"])
    assert [c["id"] for c in left] == [b["id"]]                              # b has 5 reviews: it is the one kept
    assert left[0]["reps"] == 5 and left[0]["due"] == "2027-01-20"
    assert left[0]["back"].startswith("When the forward and reverse")
    assert "keyword" in ai.prompts[0].lower() and "LaTeX" in ai.prompts[0]


def test_a_merge_that_drops_a_keyword_is_refused(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path, merged=("What is dynamic equilibrium?", "Forward and backward go at the same speed."))
    assert svc.merger.run()["merged"] == 0                                  # "reverse", "reactions", "closed", "system" are gone
    assert len(st.cards(chem["id"])) == 2


def test_cards_that_are_not_the_same_fact_stay_apart(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path, same=False)
    assert svc.merger.run()["merged"] == 0
    assert len(st.cards(chem["id"])) == 2


def test_cards_of_different_subjects_or_different_facts_are_never_shown_as_a_pair(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem, phys = st.subject("Chemistry"), st.subject("Physics")
    ai = FakeAI()
    svc = StudyService(st, ai, background=False)
    st.add_card(chem["id"], "What is dynamic equilibrium?", "Forward and reverse reactions at the same rate in a closed system.", "approved")
    st.add_card(phys["id"], "What is dynamic equilibrium?", "Forward and reverse reactions at the same rate in a closed system.", "approved")
    st.add_card(chem["id"], "What is an isotope?", "Atoms of the same element with different numbers of neutrons.", "approved")
    assert svc.merger.run()["merged"] == 0
    assert ai.prompts == []                                                  # nothing close enough to ask about


def test_undo_puts_both_cards_back_exactly(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path)
    before = {c["id"]: dict(c) for c in st.cards(chem["id"])}
    svc.merger.run()
    shown = svc.merger.recent()
    assert len(shown) == 1 and shown[0]["gone"]["front"] == "What is dynamic equilibrium?"
    svc.merger.undo(shown[0]["id"])
    after = {c["id"]: dict(c) for c in st.cards(chem["id"])}
    assert after.keys() == before.keys()
    for cid in before:
        assert (after[cid]["front"], after[cid]["back"], after[cid]["reps"], after[cid]["due"]) == \
               (before[cid]["front"], before[cid]["back"], before[cid]["reps"], before[cid]["due"])
    assert svc.merger.recent() == []
    try:
        svc.merger.undo(shown[0]["id"])
        raise AssertionError("a merge can be undone once")
    except StudyError:
        pass


def test_it_runs_once_a_night_just_after_midnight(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path)
    m: CardMerger = svc.merger
    at = lambda h, d=15: datetime(2026, 12, d, h, 5, tzinfo=TZ)
    assert not m.tick(at(13))                                                # midday: not his merge time
    assert m.tick(at(0))
    assert not m.tick(at(1))                                                 # once a night
    assert m.tick(at(0, 16))


def test_card_prompts_keep_the_exact_scientific_words(tmp_path):
    assert "keyword" in IMPORT_PROMPT.lower() and "LaTeX" in IMPORT_PROMPT
    st, chem, svc, ai, a, b = setup(tmp_path)
    ai.generate = lambda system, prompt, parts=(): (ai.prompts.append(prompt), "[]")[1]
    try:
        svc.draft_cards(chem["id"], text="Ions in aqueous solution conduct electricity.")
    except StudyError:
        pass
    assert "keyword" in ai.prompts[-1].lower()


def test_keywords_ignore_small_words_but_keep_units_and_formulae():
    k = keywords("The mass is 0.30 g of \\ce{H2} at r.t.p. in a closed system")
    assert {"mass", "0.30", "h2", "closed", "system"} <= k
    assert "the" not in k and "is" not in k


def test_the_app_lists_and_undoes_merges(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path)
    devices = DeviceStore(tmp_path / "devices.db")
    try:
        deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *x: None,
                    pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
        c = TestClient(create_app(deps))
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
        assert c.post("/study/merges/run", headers=h).json()["merged"] == 1
        got = c.get("/study/merges", headers=h).json()["merges"]
        assert len(got) == 1
        assert c.post(f"/study/merges/{got[0]['id']}/undo", headers=h).status_code == 200
        assert len(st.cards(chem["id"])) == 2
    finally:
        devices.close()


def test_the_merge_never_asks_gemini(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path)
    asked = []
    ai.embed = lambda texts: (asked.append(texts), [[1.0]] * len(texts))[1]
    svc.merger.run()
    assert asked == []                                                       # word matching only; Nemotron confirms


def test_the_night_also_catches_up_on_picture_cards(tmp_path):
    st, chem, svc, ai, a, b = setup(tmp_path)
    started = []
    svc.pictures.start = lambda: started.append(1)
    assert svc.merger.tick(datetime(2026, 12, 15, 0, 5, tzinfo=TZ))
    assert started == [1]                                   # PDFs cut off by yesterday's request limit get their turn
