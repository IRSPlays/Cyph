"""The inbox files nothing by itself: he picks the subject (and maybe a topic) for every file; one file at a time; a receipt."""
import base64
import json
import unittest

from fastapi.testclient import TestClient

from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.study import StudyError, StudyStore
from cyph.memory import MemoryStore

from tests.test_core_session import Base


class TestFiling(Base):
    def test_upload_without_subject_waits_and_reads_nothing(self):
        s = self.svc.import_source(None, "a.pdf", "application/pdf", b"%PDF-1.4 x")
        self.assertEqual((s["status"], s["subject_id"]), ("waiting", ""))
        self.assertEqual(self.ai.calls, [])

    def test_never_guesses_a_subject(self):
        self.ai.subject = "physics"
        s = self.svc.import_source(None, "a.txt", "text/plain", text="limiting reagent worksheet")
        self.svc.file_source(s["id"], "Chemistry")
        self.assertEqual(self.store.source(s["id"])["subject_id"], self.chem)
        self.assertEqual({c["subject_id"] for c in self.store.cards()}, {self.chem})

    def test_chosen_topic_is_forced(self):
        tid = self.store.topic(self.chem, "Redox", create=True)
        s = self.svc.import_source(None, "a.txt", "text/plain", text="limiting reagent worksheet")
        self.svc.file_source(s["id"], "Chemistry", tid)
        self.assertEqual({n["topic_id"] for n in self.store.q("SELECT topic_id FROM notes WHERE source_id=?", (s["id"],))}, {tid})
        self.assertEqual({c["topic_id"] for c in self.store.drafts()}, {tid})
        self.assertEqual({q["topic_id"] for q in self.store.q("SELECT topic_id FROM questions WHERE source_id=?", (s["id"],))}, {tid})

    def test_subject_given_up_front_reads_at_once(self):
        s = self.svc.import_source("Chemistry", "a.txt", "text/plain", text="limiting reagent worksheet")
        self.assertEqual(s["status"], "ready")

    def test_one_at_a_time(self):
        a = self.svc.import_source(None, "a.txt", "text/plain", text="one")
        b = self.svc.import_source(None, "b.txt", "text/plain", text="two")
        v = self.svc.inbox_view()
        self.assertEqual((v["current"]["id"], v["queued"]), (a["id"], 1))
        self.svc.file_source(a["id"], "Chemistry")
        r = self.svc.inbox_view()["current"]["receipt"]
        self.assertEqual((r["drafts"], r["questions"], r["topic"], r["missing"]), (2, 1, "Limiting reagent", []))
        self.assertEqual(r["summary"], "Limiting reagents.")
        nxt = self.svc.finish_source(a["id"])
        self.assertEqual((nxt["current"]["id"], nxt["queued"], nxt["done_today"]), (b["id"], 0, 1))
        self.assertEqual(self.store.stats()["drafts"], 2)            # finishing approves nothing

    def test_file_twice_is_409(self):
        s = self.svc.import_source(None, "a.txt", "text/plain", text="one")
        self.svc.file_source(s["id"], "Chemistry")
        with self.assertRaises(StudyError) as e:
            self.svc.file_source(s["id"], "Physics")
        self.assertEqual((e.exception.code, str(e.exception)), (409, "already filed"))
        self.assertEqual(sum(1 for c in self.ai.calls if "Turn the attached study material" in str(c)), 1)

    def test_topic_from_other_subject_is_422(self):
        phys_topic = self.store.topic(self.store.subject("Physics")["id"], "Moments")
        s = self.svc.import_source(None, "a.txt", "text/plain", text="one")
        for args in (("Chemistry", phys_topic), ("Alchemy", None)):
            with self.assertRaises(StudyError) as e:
                self.svc.file_source(s["id"], *args)
            self.assertEqual(e.exception.code, 422)
        self.assertEqual(self.store.source(s["id"])["status"], "waiting")

    def test_retry_keeps_his_choice(self):
        tid = self.store.topic(self.chem, "Titration")
        real = self.ai.generate
        state = {"n": 0}

        def flaky(system, prompt, parts=()):
            if "Turn the attached study material" in prompt and state["n"] == 0:
                state["n"] += 1
                raise StudyError("model down", 502)
            return real(system, prompt, parts)
        self.ai.generate = flaky
        s = self.svc.import_source(None, "a.txt", "text/plain", text="one")
        self.svc.file_source(s["id"], "Chemistry", tid)
        self.assertEqual(self.store.source(s["id"])["status"], "failed")
        self.ai.subject = "physics"
        self.svc.retry(s["id"])
        got = self.store.source(s["id"])
        self.assertEqual((got["status"], got["subject_id"], got["topic_id"]), ("ready", self.chem, tid))

    def test_old_sources_are_not_in_the_queue_after_migration(self):
        s = self.svc.import_source("Chemistry", "a.txt", "text/plain", text="one")
        self.store.run("ALTER TABLE sources DROP COLUMN reviewed")       # as a database from before this change
        self.store.run("ALTER TABLE sources DROP COLUMN topic_id")
        self.store.close()
        self.store = StudyStore(self.root / "study")
        self.assertEqual(self.store.source(s["id"])["reviewed"], 1)      # old imports were already seen: none floods the queue
        self.svc.store = self.store
        self.assertIsNone(self.svc.inbox_view()["current"])

    def test_waiting_survives_a_restart(self):
        s = self.svc.import_source(None, "a.txt", "text/plain", text="one")
        self.store.close()
        self.store = StudyStore(self.root / "study")
        self.assertEqual(self.store.source(s["id"])["status"], "waiting")

    def test_inbox_rows_carry_receipt_fields(self):
        s = self.svc.import_source("Chemistry", "a.txt", "text/plain", text="one")
        row = next(r for r in self.eng.inbox() if r["id"] == s["id"])
        self.assertEqual((row["reviewed"], row["missing"]), (0, []))
        self.assertIn("topic_id", row)


class TestFlakyReply(Base):
    """The free model sometimes sends a reply that cannot be used (5 of 11 real slide decks on 2026-12-14). One retry."""
    def test_one_unusable_reply_is_retried(self):
        real, n = self.ai.generate, []
        def flaky(system, prompt, parts=()):
            if "Turn the attached study material" in prompt:
                n.append(1)
                if len(n) == 1:
                    return '{"title": "Chem WS 7", "clean_notes": '        # cut off
            return real(system, prompt, parts)
        self.ai.generate = flaky
        s = self.svc.import_source("Chemistry", "a.txt", "text/plain", text="limiting reagent worksheet")
        self.assertEqual((self.store.source(s["id"])["status"], len(n)), ("ready", 2))

    def test_two_unusable_replies_fail_without_a_third_call(self):
        n = []
        def bad(system, prompt, parts=()):
            n.append(1)
            return "sorry, I can't"
        self.ai.generate = bad
        s = self.svc.import_source("Chemistry", "a.txt", "text/plain", text="x")
        self.assertEqual((self.store.source(s["id"])["status"], self.store.source(s["id"])["error"], len(n)), ("failed", "I could not read that material", 2))


class TestNoCards(Base):
    """The real model read a 12 kB Periodic Table deck into good notes and no cards (2026-12-14). Then ask for cards once."""
    def setUp(self):
        super().setUp()
        real, self.calls = self.ai.generate, []
        def gen(system, prompt, parts=()):
            if "Turn the attached study material" in prompt:
                got = json.loads(real(system, prompt, parts)); got["cards"] = []
                return json.dumps(got)
            if "Write flashcards from this material" in prompt:
                self.calls.append(prompt)
                return json.dumps(self.cards)
            return real(system, prompt, parts)
        self.ai.generate = gen

    def test_an_import_with_no_cards_drafts_them_from_its_notes(self):
        self.cards = [{"front": "Group 1 name?", "back": "Alkali metals"}, {"front": "Group 17 name?", "back": "Halogens"}]
        tid = self.store.topic(self.chem, "Redox", create=True)
        s = self.svc.import_source(None, "a.txt", "text/plain", text="limiting reagent worksheet")
        self.svc.file_source(s["id"], "Chemistry", tid)
        self.assertEqual(len(self.calls), 1)
        self.assertIn("limiting reagent is used up first", self.calls[0])        # from the notes Cyph wrote
        rows = self.store.q("SELECT state, topic_id, source_id FROM cards WHERE source_id=?", (s["id"],))
        self.assertEqual({(r["state"], r["topic_id"]) for r in rows}, {("draft", tid)})
        self.assertEqual(len(rows), 2)
        self.assertEqual(self.svc.inbox_view()["current"]["receipt"]["drafts"], 2)

    def test_a_failed_card_call_still_leaves_the_notes(self):
        self.cards = "not json"
        s = self.svc.import_source("Chemistry", "a.txt", "text/plain", text="limiting reagent worksheet")
        self.assertEqual(self.store.source(s["id"])["status"], "ready")
        self.assertEqual(self.store.q("SELECT id FROM cards WHERE source_id=?", (s["id"],)), [])


class TestFileAll(Base):
    """Ten files from one subject are one pick, not ten (he asked: "don't let me choose one by one")."""
    def test_one_pick_files_every_waiting_upload(self):
        ids = [self.svc.import_source(None, f"{n}.txt", "text/plain", text=f"limiting reagent {n}")["id"] for n in "abc"]
        v = self.svc.file_waiting("Chemistry")
        self.assertEqual(v["filed"], 3)
        self.assertEqual({self.store.source(i)["subject_id"] for i in ids}, {self.chem})
        self.assertEqual({self.store.source(i)["status"] for i in ids}, {"ready"})
        self.assertEqual(sum(1 for c in self.ai.calls if "Turn the attached study material" in str(c)), 3)

    def test_it_leaves_filed_and_failed_files_alone(self):
        done = self.svc.import_source(None, "done.txt", "text/plain", text="one")
        self.svc.file_source(done["id"], "Physics")
        wait = self.svc.import_source(None, "wait.txt", "text/plain", text="two")
        self.svc.file_waiting("Chemistry")
        self.assertEqual(self.store.source(done["id"])["subject_id"], self.store.subject("Physics")["id"])
        self.assertEqual(self.store.source(wait["id"])["subject_id"], self.chem)
        self.assertEqual(self.svc.file_waiting("Chemistry")["filed"], 0)

    def test_done_with_everything_read_approves_nothing(self):
        for n in "ab":
            self.svc.import_source(None, f"{n}.txt", "text/plain", text=f"limiting reagent {n}")
        self.svc.file_waiting("Chemistry")
        later = self.svc.import_source(None, "later.txt", "text/plain", text="three")                     # still to pick
        v = self.svc.finish_read()
        self.assertEqual((v["current"]["id"], v["queued"], v["done_today"]), (later["id"], 0, 2))
        self.assertEqual(self.store.stats()["drafts"], 4)                 # every draft still waits for his swipe


class TestRoutes(Base):
    def tearDown(self):
        if getattr(self, "devices", None):
            self.devices.close()                     # before the temp folder goes (Windows keeps open files locked)
        super().tearDown()

    def test_routes(self):
        devices = DeviceStore(self.root / "devices.db")
        self.devices = devices
        deps = Deps(devices=devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=None,
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=self.svc)
        c = TestClient(create_app(deps))
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "t"}).json()["token"]}
        s = c.post("/study/inbox", headers=h, json={"title": "a.txt", "mime": "text/plain", "text": "one"}).json()
        self.assertEqual(s["status"], "waiting")
        self.assertEqual(c.get("/study/inbox/current", headers=h).json()["current"]["id"], s["id"])
        tid = self.store.topic(self.chem, "Titration")
        f = c.post(f"/study/sources/{s['id']}/file", headers=h, json={"subject": "Chemistry", "topic": tid}).json()
        self.assertEqual((f["status"], f["topic_id"]), ("ready", tid))
        self.assertEqual(c.post(f"/study/sources/{s['id']}/file", headers=h, json={"subject": "Chemistry"}).status_code, 409)
        self.assertIsNone(c.post(f"/study/sources/{s['id']}/done", headers=h).json()["current"])
        c.post("/study/inbox", headers=h, json={"title": "b.txt", "mime": "text/plain", "text": "two"})
        c.post("/study/inbox", headers=h, json={"title": "c.txt", "mime": "text/plain", "text": "three"})
        self.assertEqual(c.post("/study/inbox/file-all", headers=h, json={"subject": "Chemistry"}).json()["filed"], 2)
        self.assertIsNone(c.post("/study/inbox/done-all", headers=h).json()["current"])


if __name__ == "__main__":
    unittest.main()
