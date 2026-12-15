"""A second pass over every imported PDF, page by page as pictures, adding cards that need a diagram, graph or
structure. New cards are drafts; a PDF is done once; nothing is asked twice."""
from __future__ import annotations

import io
import json

from fastapi.testclient import TestClient
from PIL import Image

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


def pdf(pages=2) -> bytes:
    ims = [Image.new("RGB", (400, 560), (255, 255, 255 - 40 * i)) for i in range(pages)]
    buf = io.BytesIO()
    ims[0].save(buf, "PDF", save_all=True, append_images=ims[1:])
    return buf.getvalue()


class FakeAI:
    def __init__(self):
        self.calls = []

    def embed(self, texts):
        return [[0.0] for _ in texts]

    def generate(self, system, prompt, parts=()):
        self.calls.append((prompt, len(parts)))
        return json.dumps({"cards": [
            {"front": "Label the apparatus used to collect a gas over water.", "back": "Delivery tube, beehive shelf, gas jar.", "image": {"picture": 2, "box": [100, 100, 600, 900]}},
            {"front": "What is a catalyst?", "back": "A substance that speeds up a reaction and is chemically unchanged."},           # no picture: not this pass
            {"front": "What is rate of reaction?", "back": "Already a card.", "image": {"picture": 1, "box": [0, 0, 500, 500]}},  # already a card
        ]})


def setup(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = FakeAI()
    svc = StudyService(st, ai, background=False)
    fid = st.put_file("rates.pdf", "application/pdf", pdf())
    src = st.add_source(chem["id"], "Rates lecture", "notes", fid, status="ready")
    note = st.add_note(chem["id"], "Rates lecture", "notes", "import", src["id"], "Rate of reactions")
    st.add_card(chem["id"], "What is rate of reaction?", "Change in amount per unit time.", "approved", "Rate of reactions")
    return st, chem, svc, ai, src, note


def test_each_pdf_is_read_as_pictures_and_only_picture_cards_are_added_as_drafts(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    got = svc.pictures.run()
    assert got == {"sources": 1, "made": 1}
    prompt, nparts = ai.calls[0]
    assert nparts == 2                                         # both pages, as pictures the model can see
    assert "What is rate of reaction?" in prompt              # he already has this: do not repeat it
    assert "keyword" in prompt.lower()
    new = st.one("SELECT * FROM cards WHERE front LIKE 'Label the apparatus%'")
    assert new["state"] == "draft" and new["image_id"] and new["source_id"] == src["id"]
    assert new["topic_id"] == note["topic_id"]
    assert st.one("SELECT COUNT(*) n FROM cards WHERE front='What is a catalyst?'")["n"] == 0


def test_a_pdf_is_only_done_once(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    svc.pictures.run()
    assert svc.pictures.run() == {"sources": 0, "made": 0}
    assert len(ai.calls) == 1


def test_the_app_starts_the_pass_and_shows_how_it_went(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    devices = DeviceStore(tmp_path / "devices.db")
    try:
        deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *x: None,
                    pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
        c = TestClient(create_app(deps))
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
        assert c.post("/study/cards/pictures", headers=h).status_code == 200
        s = c.get("/study/cards/pictures", headers=h).json()
        assert s["running"] is False and s["made"] == 1 and s["done"] == 1
    finally:
        devices.close()


def test_pictures_are_counted_within_each_message_so_later_pages_are_not_lost(tmp_path, monkeypatch):
    import cyph.core.picture_cards as pc
    monkeypatch.setattr(pc, "PAGES_PER_CALL", 1)
    st, chem, svc, ai, src, note = setup(tmp_path)
    n = iter(range(10))
    def one_each(system, prompt, parts=()):
        ai.calls.append((prompt, len(parts)))
        return json.dumps({"cards": [{"front": f"Label diagram {next(n)}", "back": "Parts.", "image": {"picture": 1, "box": [0, 0, 900, 900]}}]})
    ai.generate = one_each
    assert svc.pictures.run()["made"] == 2                     # page 2 came as picture 1 of its own message
    assert "Picture 1 is page 2" in ai.calls[1][0]
    names = sorted(st.get_file(r["image_id"])[0]["name"] for r in st.q("SELECT image_id FROM cards WHERE front LIKE 'Label diagram%'"))
    assert names == ["card-p1.png", "card-p2.png"]


class ImportAI(FakeAI):
    def generate(self, system, prompt, parts=()):
        self.calls.append((prompt, len(parts)))
        return json.dumps({"title": "Rates", "kind": "notes", "subject": "Chemistry", "topic": "Rate of reactions",
                           "clean_notes": "Rate is change per unit time.", "summary": "", "key_terms": [], "study_guide": "",
                           "cards": [{"front": "Define rate.", "back": "Change per unit time."}], "questions": []})


def test_every_finished_pdf_import_starts_the_picture_pass(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    svc = StudyService(st, ImportAI(), background=False)
    started = []
    svc.pictures.start = lambda: started.append(1)
    svc.import_source(chem["id"], "rates.pdf", "application/pdf", pdf())
    assert started == [1]
    svc.import_source(chem["id"], "notes.txt", "text/plain", text="Rate is change per unit time.")
    assert started == [1]                                      # only PDFs have pages to look at


def test_a_pdf_arriving_during_a_pass_is_done_by_a_second_round(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    svc.background = True
    rounds = []
    real = svc.pictures.run
    def run_once():
        rounds.append(1)
        if len(rounds) == 1:
            svc.pictures.start()                               # a new import finishes while this pass runs
        return real()
    svc.pictures.run = run_once
    svc.pictures.running = False
    svc.pictures._loop()
    assert len(rounds) == 2


def test_when_the_free_requests_run_out_the_pass_stops(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    fid = st.put_file("more.pdf", "application/pdf", pdf())
    st.add_source(chem["id"], "More", "notes", fid, status="ready")
    def out(system, prompt, parts=()):
        ai.calls.append((prompt, len(parts)))
        raise RuntimeError("openrouter 429 rate limited")
    ai.generate = out
    svc.pictures.run()
    assert len(ai.calls) == 1                                  # not one wasted request per PDF
    assert svc.pictures.status()["done"] == 0                  # both are tried again next time


def test_the_server_catches_up_on_old_pdfs_when_it_starts(tmp_path):
    import time
    st, chem, svc, ai, src, note = setup(tmp_path)
    svc2 = StudyService(st, ai, background=True)            # the server starting up
    for _ in range(100):
        if svc2.pictures.status()["done"] == 1 and not svc2.pictures.running:
            break
        time.sleep(0.05)
    assert svc2.pictures.status()["done"] == 1
    assert st.one("SELECT COUNT(*) n FROM cards WHERE front LIKE 'Label the apparatus%'")["n"] == 1


def test_cards_cut_too_tight_before_are_cut_again_once_and_his_own_pictures_are_left(tmp_path):
    from cyph.core.flow_import import crop_box, pdf_pages
    from test_core_card_images import _slide
    st = StudyStore(tmp_path / "study.db")
    chem, ai = st.subject("Chemistry"), FakeAI()
    buf = io.BytesIO()
    _slide().save(buf, "PDF")
    src = st.add_source(chem["id"], "Salts", "notes", st.put_file("salts.pdf", "application/pdf", buf.getvalue()), status="ready")
    tight = crop_box(pdf_pages(buf.getvalue())["pages"][0], [350, 430, 750, 800])
    add = lambda front, name: st.add_card(chem["id"], front, "b", "draft", None, None, image_id=st.put_file(name, "image/png", tight), source_id=src["id"])
    cut, his = add("What is insoluble?", "card-p1.png"), add("Mine", "photo.png")
    svc = StudyService(st, ai, background=False)
    svc.pictures.run()
    size = lambda c: Image.open(io.BytesIO(st.get_file(st.one("SELECT image_id FROM cards WHERE id=?", (c["id"],))["image_id"])[1])).size
    old = Image.open(io.BytesIO(tight)).size
    assert size(cut)[0] > 2 * old[0] - 50 and size(cut)[1] > old[1] + 100 and size(his) == old
    now = st.one("SELECT image_id FROM cards WHERE id=?", (cut["id"],))["image_id"]
    svc.pictures.run()
    assert st.one("SELECT image_id FROM cards WHERE id=?", (cut["id"],))["image_id"] == now       # once


def test_only_visuals_become_pictures_never_a_table_or_text(tmp_path):
    st, chem, svc, ai, src, note = setup(tmp_path)
    card = lambda front, kind: {"front": front, "back": "b", "image": {"picture": 1, "kind": kind, "box": [100, 100, 600, 900]}}
    def reply(system, prompt, parts=()):
        ai.calls.append((prompt, len(parts)))
        return json.dumps({"cards": [card("Solubility?", "table"), card("Wording?", "Text"), card("Label the cell.", "diagram")]})
    ai.generate = reply
    assert svc.pictures.run()["made"] == 1
    assert st.one("SELECT front FROM cards WHERE image_id IS NOT NULL")["front"] == "Label the cell."
    assert "never a table" in ai.calls[0][0]


def test_an_import_keeps_a_table_card_but_without_the_picture(tmp_path):
    from test_core_card_images import _png_bytes
    st = StudyStore(tmp_path / "study.db")
    chem, ai = st.subject("Chemistry"), FakeAI()
    ai.generate = lambda system, prompt, parts=(): json.dumps({"title": "Salts", "kind": "notes", "subject": "Chemistry", "topic": "Salts",
        "clean_notes": "Salts.", "summary": "", "key_terms": [], "study_guide": "", "questions": [],
        "cards": [{"front": "Which chlorides are insoluble?", "back": "AgCl, PbCl2", "image": {"page": 1, "kind": "table", "box": [100, 100, 600, 900]}}]})
    StudyService(st, ai, background=False).import_source(chem["id"], "salts.png", "image/png", _png_bytes(300, 300))
    assert [(c["front"], c["image_id"]) for c in st.cards(chem["id"])] == [("Which chlorides are insoluble?", None)]


def test_table_pictures_come_off_old_drafts_once_and_kept_cards_are_left(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem, ai = st.subject("Chemistry"), FakeAI()
    png = io.BytesIO()
    Image.new("RGB", (60, 40), "white").save(png, "PNG")
    add = lambda front, name, state="draft": st.add_card(chem["id"], front, "b", state, None, None, image_id=st.put_file(name, "image/png", png.getvalue()))
    table, graph = add("Table?", "card-p1.png"), add("Graph?", "card-p2.png")
    kept, his = add("Kept?", "card-p1.png", "approved"), add("His?", "photo.png")
    svc = StudyService(st, ai, background=False)
    def out(system, prompt, parts=()):
        raise RuntimeError("openrouter 429 rate limited")
    ai.generate = out
    svc.pictures.run()                                         # no requests left: tried again next time
    def reply(system, prompt, parts=()):
        ai.calls.append((prompt, len(parts)))
        return json.dumps({"kinds": ["table", "graph"]})
    ai.generate = reply
    svc.pictures.run()
    svc.pictures.run()
    assert [n for _, n in ai.calls] == [2]
    pic = lambda c: st.one("SELECT image_id FROM cards WHERE id=?", (c["id"],))["image_id"]
    assert pic(table) is None and pic(graph) and pic(kept) and pic(his)
