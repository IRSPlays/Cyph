"""Cyph's notes: one note per chapter, written from everything he imported for it. He can edit it; once he has, new
imports are added as a marked section and his text is never rewritten."""
from __future__ import annotations

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyService, StudyStore
from cyph.memory import MemoryStore


class FakeAI:
    def __init__(self):
        self.prompts = []

    def embed(self, texts):
        return [[0.0] for _ in texts]

    def generate(self, system, prompt, parts=()):
        self.prompts.append(prompt)
        return f"# Rate of reactions\n\nCombined note {len(self.prompts)}."


def setup(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = FakeAI()
    svc = StudyService(st, ai, background=False)
    st.add_note(chem["id"], "Lecture 1", "Dynamic equilibrium: forward and reverse rates are equal.", "import", "s1", "Rate of reactions")
    st.add_note(chem["id"], "Worksheet", "Le Chatelier's principle: the position of equilibrium shifts to oppose a change.", "import", "s2", "Rate of reactions")
    st.add_note(chem["id"], "My own page", "handwritten", "notes", "", "Rate of reactions")      # not an import
    return st, chem, svc, ai


def topic_id(st):
    return st.one("SELECT id FROM topics WHERE name='Rate of reactions'")["id"]


def test_a_chapter_is_written_from_every_import_for_it(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    got = svc.chapters.get(topic_id(st))
    assert got["state"] == "ready" and got["body"].startswith("# Rate of reactions")
    assert "Dynamic equilibrium" in ai.prompts[0] and "Le Chatelier" in ai.prompts[0]
    assert "handwritten" not in ai.prompts[0]                    # his own pages are My notes, not Cyph's
    assert "keyword" in ai.prompts[0].lower()
    assert svc.chapters.get(topic_id(st))["body"] == got["body"] and len(ai.prompts) == 1     # written once, kept


def test_the_list_shows_chapters_that_have_imports(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    st.add_note(chem["id"], "Mine", "only mine", "notes", "", "Not a real chapter")
    rows = svc.chapters.list(chem["id"])
    assert [(r["topic"], r["sources"]) for r in rows] == [("Rate of reactions", 2)]
    assert ai.prompts == []                                      # listing never asks the model


def test_the_list_carries_each_chapters_first_lines_as_plain_text(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    assert svc.chapters.list(chem["id"])[0]["first"] == ""       # not written yet
    tid = topic_id(st)
    svc.chapters.edit(tid, "# Rate of reactions\n\n## What rate means\n\nThe **rate** is $\\frac{a}{t}$, the `change` per [time](x).\n- fastest first\n\n" + "word " * 100)
    first = svc.chapters.list(chem["id"])[0]["first"]
    assert first.startswith("The rate is") and "change per time. fastest first" in first
    assert not set("#*$`[") & set(first) and len(first) <= 161
    assert "body" not in svc.chapters.list(chem["id"])[0]


def test_a_new_import_rewrites_a_chapter_he_has_not_edited(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    tid = topic_id(st)
    svc.chapters.get(tid)
    st.add_note(chem["id"], "Lecture 2", "Kc expression.", "import", "s3", "Rate of reactions")
    got = svc.chapters.get(tid)
    assert got["body"].endswith("Combined note 2.") and "Kc expression" in ai.prompts[1]


def test_his_edits_are_kept_and_new_imports_are_added_as_a_section(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    tid = topic_id(st)
    svc.chapters.get(tid)
    svc.chapters.edit(tid, "My version of the chapter.")
    st.add_note(chem["id"], "Lecture 2", "Kc expression.", "import", "s3", "Rate of reactions")
    got = svc.chapters.get(tid)
    assert got["body"].startswith("My version of the chapter.")
    assert "## New from Lecture 2" in got["body"] and "Kc expression." in got["body"]
    assert got["edited"] and len(ai.prompts) == 1                # no rewrite
    assert svc.chapters.get(tid)["body"].count("## New from Lecture 2") == 1


def test_the_app_lists_reads_and_saves_chapters(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    devices = DeviceStore(tmp_path / "devices.db")
    try:
        deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *x: None,
                    pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)
        c = TestClient(create_app(deps))
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
        rows = c.get(f"/study/chapters?subject={chem['id']}", headers=h).json()["chapters"]
        tid = rows[0]["topic_id"]
        assert c.get(f"/study/chapters/{tid}", headers=h).json()["state"] == "ready"
        assert c.put(f"/study/chapters/{tid}", json={"body": "Edited."}, headers=h).json()["edited"] is True
        assert c.get(f"/study/chapters/{tid}", headers=h).json()["body"] == "Edited."
        assert c.get("/study/chapters/nope", headers=h).status_code == 404
        asked, real = [], svc.chapters.get
        svc.chapters.get = lambda t, retry=False: asked.append(retry) or real(t, retry)
        c.get(f"/study/chapters/{tid}?retry=true", headers=h)
        assert asked == [True]                                     # "Try again" reaches the writer
    finally:
        devices.close()


def test_a_failed_write_says_so_and_does_not_ask_again_until_he_retries(tmp_path):
    st, chem, svc, ai, = setup(tmp_path)[:4]
    def boom(system, prompt, parts=()):
        ai.prompts.append(prompt)
        raise RuntimeError("429")
    ai.generate = boom
    tid = topic_id(st)
    try:
        svc.chapters.get(tid)
    except Exception:
        pass
    got = svc.chapters.get(tid)
    assert got["state"] == "failed" and len(ai.prompts) == 1          # no new call on every poll
    ai.generate = lambda system, prompt, parts=(): "# Rate of reactions\n\nok"
    assert svc.chapters.get(tid, retry=True)["state"] == "ready"


def test_a_chapter_with_no_imports_is_empty_not_writing(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    tid = st.topic(chem["id"], "Redox")
    assert svc.chapters.get(tid)["state"] == "empty" and ai.prompts == []


def test_reimporting_the_same_file_is_not_added_twice_to_an_edited_chapter(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    tid = topic_id(st)
    svc.chapters.get(tid)
    svc.chapters.edit(tid, "Mine.")
    st.add_note(chem["id"], "Lecture 2", "Kc expression.", "import", "s3", "Rate of reactions")
    svc.chapters.get(tid)
    old = st.one("SELECT id FROM notes WHERE source_id='s3'")["id"]
    st.remove_note(old)                                               # a retry of the import: same file, new note
    st.add_note(chem["id"], "Lecture 2", "Kc expression.", "import", "s3", "Rate of reactions")
    assert svc.chapters.get(tid)["body"].count("## New from Lecture 2") == 1


def test_unfiled_is_not_a_chapter(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    unf = st.unfiled_topic(chem["id"])
    try:
        svc.chapters.get(unf)
        raise AssertionError("Unfiled opened as a chapter")
    except Exception as e:
        assert getattr(e, "code", None) == 404


def test_material_too_long_to_include_is_named(tmp_path, monkeypatch):
    import cyph.core.chapter_notes as cn
    monkeypatch.setattr(cn, "MAX_MATERIAL", 80)
    st, chem, svc, ai = setup(tmp_path)
    got = svc.chapters.get(topic_id(st))
    assert "Worksheet" in got["body"].split("\n")[-1] and "too long" in got["body"]


def test_cyphs_note_is_written_as_soon_as_an_import_finishes(tmp_path):
    """His choice, 18 Dec 2026: the chapter note is ready when he opens it, not started then."""
    import json

    class ImportAI(FakeAI):
        def generate(self, system, prompt, parts=()):
            if prompt.startswith("Write ONE revision note"):
                return super().generate(system, prompt, parts)
            return json.dumps({"title": "Lecture 3", "topic": "Rate of reactions", "clean_notes": "Catalysts lower activation energy.",
                               "cards": [], "questions": []})

    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = ImportAI()
    svc = StudyService(st, ai, background=False)
    svc.import_source(chem["id"], "lecture3.txt", "text/plain", text="Catalysts lower activation energy.")
    tid = topic_id(st)
    row = st.one("SELECT body FROM chapter_notes WHERE topic_id=?", (tid,))
    assert row and row["body"].startswith("# Rate of reactions")              # written before he opened anything
    assert "Catalysts lower activation energy" in ai.prompts[-1]


class SlowAI(FakeAI):
    """Holds each note until the test lets it go, and counts how many are written at once."""
    def __init__(self):
        import threading
        super().__init__()
        self.go, self.started, self.now, self.most = threading.Semaphore(0), threading.Semaphore(0), 0, 0

    def generate(self, system, prompt, parts=()):
        self.now += 1
        self.most = max(self.most, self.now)
        self.started.release()
        self.go.acquire(timeout=10)
        self.now -= 1
        return super().generate(system, prompt, parts)


def _wait(cond, secs=10):
    import time
    end = time.time() + secs
    while time.time() < end and not cond():
        time.sleep(0.02)
    assert cond()


def test_imports_queue_their_chapter_notes_and_the_list_shows_it(tmp_path):
    """His ask, 18 Dec 2026: each import waits its turn for Cyph's note, and he can see it is queued."""
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = SlowAI()
    svc = StudyService(st, ai, background=True)
    st.add_note(chem["id"], "Lecture 1", "Rates.", "import", "s1", "Rate of reactions")
    st.add_note(chem["id"], "Lecture 2", "Salts.", "import", "s2", "Acids, bases and salts")
    rates, salts = topic_id(st), st.one("SELECT id FROM topics WHERE name='Acids, bases and salts'")["id"]
    told = []
    svc.changed = lambda *a: told.append(a)
    svc.chapters.queue(rates)
    assert ai.started.acquire(timeout=10)
    assert told                                                  # his list hears that it started writing
    svc.chapters.queue(salts)
    states = {r["topic"]: r["state"] for r in svc.chapters.list(chem["id"])}
    assert states == {"Rate of reactions": "writing", "Acids, bases and salts": "queued"}
    assert svc.chapters.get(salts)["state"] == "queued"
    ai.go.release(); ai.go.release()
    _wait(lambda: all(r["state"] == "ready" for r in svc.chapters.list(chem["id"])))
    assert ai.most == 1                                          # one at a time


def test_an_import_that_lands_while_its_chapter_is_written_is_in_the_note_after(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = SlowAI()
    svc = StudyService(st, ai, background=True)
    st.add_note(chem["id"], "Lecture 1", "Rates.", "import", "s1", "Rate of reactions")
    tid = topic_id(st)
    svc.chapters.queue(tid)
    assert ai.started.acquire(timeout=10)
    st.add_note(chem["id"], "Lecture 2", "Catalysts.", "import", "s2", "Rate of reactions")
    svc.chapters.queue(tid)
    ai.go.release(); ai.go.release()
    _wait(lambda: len(ai.prompts) == 2 and svc.chapters.get(tid)["state"] == "ready")
    assert "Catalysts." in ai.prompts[-1]


def test_a_new_import_tries_a_failed_chapter_again(tmp_path):
    st, chem, svc, ai = setup(tmp_path)
    tid = topic_id(st)
    svc.chapters._failed[tid] = "Cyph could not write this chapter just now."
    svc.chapters.queue(tid)
    assert svc.chapters.get(tid)["state"] == "ready"
