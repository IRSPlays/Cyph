import json
import unittest
from datetime import datetime, time, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from cyph.clock import TZ
from cyph.core.app import Deps, create_app
from cyph.core.devices import DeviceStore
from cyph.core.limiter import Limiter
from cyph.core.notes_check import AUTO_BATCH, POINTS_ASK, READ_ASK, NotesCheck
from cyph.core.study import StudyError, today
from cyph.memory import MemoryStore
from tests.test_core_study import Base, FakeAI


IONIC = "chemistry.u.chemical-bonding-and-structure"
INK = [{"c": "#1b2a4a", "w": 3, "pts": [[100, 141], [600, 141]]}, {"c": "#1b2a4a", "w": 3, "pts": [[100, 200], [500, 200]]}]
MORE_INK = [{"c": "#1b2a4a", "w": 3, "pts": [[100, 420], [550, 420]]}]


def _line(text, y, point, conf=0.9, wrong="", guess=""):
    return {"text": text, "box": [y, 84, y + 30, 600], "conf": conf, "point": point, "wrong": wrong, "guess": guess}


# points 1-5 ok, point 7 on line 4 (unsure, guess "lattice"), a wrong fact on line 7, points 6 and 8 never written
READ = {"lines": [_line("Ionic bond: transfer of electrons", 100, 1, conf=0.95), _line("metal loses e-, non-metal gains", 140, 2),
                  _line("oppositely charged ions attract", 180, 3), _line("giant lattiec of ions", 220, 7, conf=0.4, guess="lattice"),
                  _line("high melting point", 260, 4), _line("strong electrostatic forces", 300, 5, conf=0.85),
                  _line("conducts when solid", 340, None, wrong="only when molten or in solution")]}
READ_WITH_POINT_6_WRITTEN = {"lines": READ["lines"] + [_line("brittle: like ions repel when layers shift", 400, 6)]}


class CheckAI(FakeAI):
    """FakeAI that also answers the notes check prompts, routed by marker."""
    def __init__(self):
        super().__init__()
        self.points_prompts = []
        self.points_reply = json.dumps([{"point": f"Point {i}", "slide": 9 + i, "front": f"Q{i}?", "back": f"A{i}"} for i in range(1, 9)])
        self.read_prompts = []                       # every READ_ASK call: the topic pick and the reading
        self.read_parts = []
        self.read_reply = READ                       # a dict (sent as JSON) or a raw string
        self.topic_reply = {"topic": IONIC}

    def generate(self, system, prompt, parts=(), model=None):
        if POINTS_ASK in prompt:
            self.points_prompts.append(prompt)
            return self.points_reply
        if READ_ASK in prompt:
            self.read_prompts.append(prompt)
            self.read_parts.append(list(parts))
            reply = self.read_reply if '"lines"' in prompt else self.topic_reply
            return reply if isinstance(reply, str) else json.dumps(reply)
        return super().generate(system, prompt, parts)


class TestPageStore(Base):
    def test_old_databases_get_the_new_page_columns(self):
        cols = [r[1] for r in self.store.db.execute("PRAGMA table_info(pages)")]
        self.assertIn("kind", cols); self.assertIn("topic_id", cols)

    def test_a_blurt_page_keeps_its_kind_and_topic(self):
        nb = self.store.add_notebook(self.chem, "Blurts")
        tid = self.store.topic(self.chem, "Mole concept", create=True)
        pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid)
        p = self.store.page(pid)
        self.assertEqual((p["kind"], p["topic_id"]), ("blurt", tid))

    def test_page_hash_changes_with_the_ink(self):
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        a = self.store.page(pid)["hash"]
        self.store.save_page(pid, [{"c": "#e8e4d8", "w": 2, "pts": [[10, 10], [50, 50]]}])
        self.assertNotEqual(a, self.store.page(pid)["hash"])

    def test_render_page_is_page_sized_and_draws_ink(self):
        from cyph.core.study import render_page
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        self.store.save_page(pid, [{"c": "#e8e4d8", "w": 4, "pts": [[100, 110], [400, 110]]}])
        im = render_page(self.store.page(pid))
        self.assertEqual(im.size, (1000, 1414))
        self.assertEqual(im.getpixel((250, 110)), (34, 34, 34))     # off every rule line (80, 120, ...), the ink colour

    def test_a_highlight_never_hides_the_ink_under_it(self):
        from cyph.core.study import render_page
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        # the pen line first, then an orange highlight over it, as he would draw it
        self.store.save_page(pid, [{"c": "#e8e4d8", "w": 4, "pts": [[100, 110], [400, 110]]},
                                   {"c": "#d9984a", "w": 18, "k": "hl", "pts": [[100, 110], [400, 110]]}])
        im = render_page(self.store.page(pid))
        self.assertLess(sum(im.getpixel((250, 110))), 200)          # the ink stays dark
        r, g, b = im.getpixel((250, 104))                            # the highlight alone is a light tint, not opaque orange
        self.assertGreater(r + g + b, 600)

    def test_neon_ink_is_drawn_dark_on_white_like_the_ipad(self):
        from cyph.core.study import render_page
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        self.store.save_page(pid, [{"c": "#5dff7a", "w": 4, "pts": [[100, 110], [400, 110]]}])
        self.assertEqual(render_page(self.store.page(pid)).getpixel((250, 110)), (0x1f, 0x8a, 0x3a))

    def test_new_tables_exist_and_a_bad_kind_is_refused(self):
        from cyph.core.study import StudyError
        names = {r[0] for r in self.store.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({"page_checks", "topic_points"} <= names)
        nb = self.store.add_notebook(self.chem, "Chem")
        with self.assertRaises(StudyError):
            self.store.add_page(nb["id"], kind="essay")

    def test_hash_is_sha1_of_the_stored_strokes_json(self):
        import hashlib
        nb = self.store.add_notebook(self.chem, "Chem"); pid = nb["pages"][0]["id"]
        self.store.save_page(pid, [{"c": "#111111", "w": 2, "pts": [[1, 2], [3, 4]]}])
        raw = self.store.db.execute("SELECT strokes FROM pages WHERE id=?", (pid,)).fetchone()[0]
        self.assertEqual(self.store.page(pid)["hash"], hashlib.sha1(raw.encode()).hexdigest())


class CheckBase(Base):
    def setUp(self):
        super().setUp()
        self.ai = CheckAI()
        self.svc.ai = self.ai


class TestPoints(CheckBase):
    def test_points_come_from_the_topic_slides_with_slide_numbers(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.store.add_note(self.chem, "Bonding slides", "Slide 14: conducts when molten\nSlide 15: brittle", topic="Ionic bonding")
        pts = self.svc.checks.points(tid)
        self.assertEqual(len(pts), 8)
        self.assertEqual(pts[0]["i"], 1)
        self.assertEqual(pts[0]["slide"], 10)
        self.assertEqual(set(pts[0]), {"i", "point", "slide", "front", "back"})
        self.assertIn("Slide 14: conducts when molten", self.ai.points_prompts[-1])

    def test_points_are_cached_until_new_slides_arrive(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.svc.checks.points(tid); self.svc.checks.points(tid)
        self.assertEqual(len(self.ai.points_prompts), 1)
        self.store.add_note(self.chem, "More slides", "Slide 16: giant lattice", topic="Ionic bonding")
        self.svc.checks.points(tid)
        self.assertEqual(len(self.ai.points_prompts), 2)

    def test_too_few_points_is_an_error_not_an_empty_list(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.ai.points_reply = "[]"
        with self.assertRaises(StudyError):
            self.svc.checks.points(tid)

    def test_no_notes_asks_from_the_topic_alone_and_slides_are_none(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        pts = self.svc.checks.points(tid)
        self.assertTrue(all(p["slide"] is None for p in pts))

    def test_a_non_integer_slide_becomes_none_when_notes_exist(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.store.add_note(self.chem, "Bonding slides", "Slide 14: brittle", topic="Ionic bonding")
        rows = [{"point": f"P{i}", "slide": v, "front": "q", "back": "a"} for i, v in enumerate([True, "x", 14.5, None, 14])]
        self.ai.points_reply = json.dumps(rows)
        self.assertEqual([p["slide"] for p in self.svc.checks.points(tid)], [None, None, None, None, 14])

    def test_empty_points_are_dropped_and_the_list_is_clipped(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        rows = [{"point": "", "slide": 1, "front": "q", "back": "a"}] + [{"point": f"P{i}", "slide": i, "front": "q", "back": "a"} for i in range(20)]
        self.ai.points_reply = json.dumps(rows)
        pts = self.svc.checks.points(tid)
        self.assertEqual([p["i"] for p in pts], list(range(1, 13)))
        self.assertEqual(pts[0]["point"], "P0")

    def test_a_failed_build_is_not_cached(self):
        tid = self.store.topic(self.chem, "Ionic bonding", create=True)
        self.ai.points_reply = "not json"
        with self.assertRaises(StudyError):
            self.svc.checks.points(tid)
        self.ai.points_reply = CheckAI().points_reply
        self.assertEqual(len(self.svc.checks.points(tid)), 8)


class TestRun(CheckBase):
    def _ionic(self):
        tid = self.store.one("SELECT id FROM topics WHERE subject_id=? AND code=?", (self.chem, IONIC))["id"]
        self.store.add_note(self.chem, "Bonding slides", "Slide 14: conducts when molten\nSlide 15: brittle",
                            topic="Chemical bonding and structure")
        return tid

    def _page(self, strokes=None):
        self._ionic()
        nb = self.store.add_notebook(self.chem, "Chem")
        pid = nb["pages"][0]["id"]
        self.store.save_page(pid, INK if strokes is None else strokes)
        return pid

    def test_empty_page_is_not_sent_to_the_model(self):
        pid = self._page(strokes=[])
        self.assertEqual(self.svc.checks.run(pid)["state"], "empty")
        self.assertEqual(self.ai.read_prompts, [])

    def test_a_notebook_without_a_subject_asks_for_one(self):
        nb = self.store.add_notebook(None, "Loose"); pid = nb["pages"][0]["id"]
        self.store.save_page(pid, INK)
        self.assertEqual(self.svc.checks.run(pid)["state"], "needs_subject")

    def test_a_topic_outside_the_syllabus_is_not_created(self):
        self.ai.topic_reply = {"topic": "chemistry.u.made-up"}
        n = len(self.store.topics(self.chem))
        self.assertEqual(self.svc.checks.run(self._page())["state"], "needs_topic")
        self.assertEqual(len(self.store.topics(self.chem)), n)

    def test_marks_and_coverage(self):
        v = self.svc.checks.run(self._page())            # read_reply: points 1-5 ok, one line conf 0.4 guess "lattice", points 6 and 8 never written
        self.assertEqual((v["covered"], v["total"]), (5, 8))
        self.assertEqual([m["i"] for m in v["missing"]], [6, 8])        # point 7 sits on the unsure line: not missing, not covered
        unsure = next(l for l in v["lines"] if l["mark"] == "unsure")
        self.assertEqual(unsure["guess"], "lattice")
        self.assertEqual(v["cards"], 2)
        self.assertEqual([f["reason"] for f in self.svc.engine.flags()], ["gap in your notes"])

    def test_boxes_are_in_page_units(self):
        v = self.svc.checks.run(self._page())            # first line box [100, 84, 130, 600] (ymin, xmin, ymax, xmax)
        self.assertEqual(v["lines"][0]["box"], [84, 141.4, 600, 183.82])

    def test_confirming_the_reading_counts_the_point_without_a_model_call(self):
        pid = self._page(); self.svc.checks.run(pid); calls = len(self.ai.read_prompts)
        v = self.svc.checks.confirm(pid, n=4, text="giant lattice of ions")
        self.assertEqual(v["covered"], 6)
        self.assertEqual(len(self.ai.read_prompts), calls)

    def test_rechecking_after_filling_a_gap_makes_no_duplicates(self):
        pid = self._page(); self.svc.checks.run(pid)
        self.ai.read_reply = READ_WITH_POINT_6_WRITTEN
        self.store.save_page(pid, INK + MORE_INK)
        v = self.svc.checks.run(pid)
        self.assertEqual([m["i"] for m in v["missing"]], [8])
        self.assertEqual(v["cards"], 2)                  # the two from the first run, none new
        self.assertEqual(len(self.svc.engine.flags()), 1)

    def test_a_failed_read_writes_nothing(self):
        self.ai.read_reply = "not json"
        v = self.svc.checks.run(self._page())
        self.assertEqual(v["state"], "failed")
        self.assertEqual((v["cards"], self.store.stats()["drafts"], self.svc.engine.flags()), (0, 0, []))

    def test_a_blurt_page_uses_its_own_topic_and_says_from_memory(self):
        tid = self._ionic()
        nb = self.store.add_notebook(self.chem, "Blurts")
        pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid); self.store.save_page(pid, INK)
        v = self.svc.checks.run(pid)
        self.assertEqual(v["topic_id"], tid)
        self.assertIn("from memory", self.ai.read_prompts[-1])
        self.assertTrue(any(l["mark"] == "wrong" and l["fix"] for l in v["lines"]))

    # -- beyond the brief's list: the review focus cases
    def test_the_page_goes_as_a_png_with_the_syllabus_list_and_points(self):
        self.svc.checks.run(self._page())
        self.assertEqual([p["mime"] for p in self.ai.read_parts[-1]], ["image/png"])
        self.assertTrue(self.ai.read_parts[-1][0]["data"].startswith(b"\x89PNG"))
        self.assertIn(IONIC + ": Chemical bonding and structure", self.ai.read_prompts[0])
        self.assertIn("8. Point 8", self.ai.read_prompts[-1])

    def test_an_unreadable_page_is_done_with_no_lines_and_no_cards(self):
        self.ai.read_reply = {"lines": []}
        v = self.svc.checks.run(self._page())
        self.assertEqual((v["state"], v["lines"], v["missing"], v["cards"]), ("done", [], [], 0))
        self.assertEqual(v["total"], 8)
        self.assertEqual(self.svc.engine.flags(), [])

    def test_a_failed_model_call_is_failed_not_a_crash(self):
        def boom(*a, **k):
            raise StudyError("Gemini could not answer", 502)
        self.ai.generate = boom
        v = self.svc.checks.run(self._page())
        self.assertEqual((v["state"], v["error"]), ("failed", "Gemini could not answer"))

    def test_view_reports_the_subject_and_its_short_name_and_staleness(self):
        pid = self._page(); v = self.svc.checks.run(pid)
        self.assertEqual((v["subject"], v["short"], v["topic"], v["changed"]), ("Chemistry", "Chem", "Chemical bonding and structure", False))
        self.store.save_page(pid, INK + MORE_INK)
        self.assertTrue(self.svc.checks.view(pid)["changed"])

    def test_set_topic_takes_only_a_syllabus_topic_of_the_pages_subject(self):
        pid = self._page()
        mine = self.store.topic(self.chem, "My own topic", create=True)
        phys = self.store.one("SELECT id FROM topics WHERE code LIKE 'physics.%' LIMIT 1")["id"]
        for bad in (mine, phys, "t-nope"):
            with self.assertRaises(StudyError):
                self.svc.checks.set_topic(pid, bad)
        tid = self._ionic()
        v = self.svc.checks.set_topic(pid, tid)
        self.assertEqual((v["state"], v["topic_id"]), ("done", tid))
        self.assertFalse(any('"topic"' in p and '"lines"' not in p for p in self.ai.read_prompts))   # no topic pick needed

    def test_a_gap_draft_he_deleted_is_not_made_again(self):
        pid = self._page(); self.svc.checks.run(pid)
        for c in self.store.drafts():
            self.store.remove_card(c["id"])
        v = self.svc.checks.run(pid)
        self.assertEqual((v["cards"], self.store.stats()["drafts"]), (0, 0))

    def test_a_second_blurt_of_the_same_topic_makes_no_new_drafts(self):
        tid = self._ionic()
        nb = self.store.add_notebook(self.chem, "Blurts")
        for _ in range(2):
            pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid); self.store.save_page(pid, INK)
            self.svc.checks.run(pid)
        self.assertEqual(self.store.stats()["drafts"], 2)       # points 6 and 8, once for the topic

    def test_a_later_page_does_not_draft_what_an_earlier_page_covered(self):
        pid = self._page(); self.svc.checks.run(pid)             # points 1-5 solid; 6 and 8 drafted
        nb = self.store.one("SELECT notebook_id FROM pages WHERE id=?", (pid,))["notebook_id"]
        p2 = self.store.add_page(nb, "lined"); self.store.save_page(p2, MORE_INK)
        self.ai.read_reply = {"lines": [_line("brittle: like ions repel", 100, 6), _line("giant lattice", 140, 7), _line("soluble in water", 180, 8)]}
        self.svc.checks.run(p2)
        self.assertEqual(self.store.stats()["drafts"], 2)

    def test_a_gap_draft_he_edited_is_not_made_again(self):
        pid = self._page(); self.svc.checks.run(pid)
        for c in self.store.drafts():
            self.store.edit_card(c["id"], {"front": c["front"] + " (in my words)"})
        v = self.svc.checks.run(pid)
        self.assertEqual((v["cards"], self.store.stats()["drafts"]), (2, 2))

    def test_a_recheck_reuses_the_topic_of_the_last_done_check(self):
        pid = self._page()
        self.svc.checks.run(pid); self.svc.checks.run(pid)
        picks = [p for p in self.ai.read_prompts if '"lines"' not in p]
        self.assertEqual(len(picks), 1)

    def test_old_databases_get_the_fed_column(self):
        cols = [r[1] for r in self.store.db.execute("PRAGMA table_info(page_checks)")]
        self.assertIn("fed", cols)

    def test_a_crash_inside_a_check_is_logged_and_failed(self):
        def boom(*a, **k):
            raise RuntimeError("kaboom")
        self.ai.generate = boom
        with self.assertLogs("cyph.study", level="ERROR"):
            v = self.svc.checks.run(self._page())
        self.assertEqual(v["state"], "failed")

    def test_confirm_needs_a_line_that_exists(self):
        pid = self._page(); self.svc.checks.run(pid)
        with self.assertRaises(StudyError):
            self.svc.checks.confirm(pid, n=99, text="x")


class TestQueue(CheckBase):
    """When checks run: quiet in class, a queue on the pool, the page list, stale results."""
    _ionic, _page = TestRun._ionic, TestRun._page

    def _age(self, pid, seconds=180):
        """He stopped writing this page `seconds` ago."""
        at = (datetime.now(TZ) - timedelta(seconds=seconds)).isoformat(timespec="seconds")
        self.store.run("UPDATE pages SET updated=? WHERE id=?", (at, pid))

    def _backdate_check(self, pid, minutes):
        at = (datetime.now(TZ) - timedelta(minutes=minutes)).isoformat(timespec="seconds")
        self.store.run("UPDATE page_checks SET updated=? WHERE page_id=?", (at, pid))

    def _event(self, **kw):
        self.planner.create({"title": "Other", "date": today().isoformat(), "time": "08:00", "duration_min": 420, **kw})
    def setUp(self):
        super().setUp()
        self.planner.create({"title": "School", "date": today().isoformat(), "kind": "class", "time": "08:00", "duration_min": 420})

    def test_in_class_during_a_school_block_only(self):
        at = lambda h: datetime.combine(today(), time(h, 0), tzinfo=TZ)
        self.assertTrue(self.svc.checks.in_class(at(10)))
        self.assertFalse(self.svc.checks.in_class(at(16)))

    def test_no_automatic_checks_in_class(self):
        self._page()
        with patch.object(NotesCheck, "in_class", return_value=True):
            got = self.svc.checks.pages()
        self.assertTrue(got["quiet"])
        self.assertIsNone(got["pages"][0]["check"])
        self.assertEqual(self.ai.read_prompts, [])

    def test_after_school_new_pages_are_checked(self):
        self._age(self._page())
        with patch.object(NotesCheck, "in_class", return_value=False):
            got = self.svc.checks.pages()
        self.assertEqual(got["pages"][0]["check"]["state"], "done")
        self.assertIn("study", self.events)

    def test_asking_checks_even_in_class(self):
        pid = self._page()
        with patch.object(NotesCheck, "in_class", return_value=True):
            self.assertEqual(self.svc.checks.queue(pid)["state"], "done")

    def test_ink_added_during_a_check_marks_it_stale_and_requeues_later(self):
        pid = self._page()
        real = self.svc.checks._read                     # the method that calls the model
        def slow(*a, **k):
            self.store.save_page(pid, INK + MORE_INK)    # he keeps writing while Cyph reads
            return real(*a, **k)
        with patch.object(self.svc.checks, "_read", side_effect=slow):
            v = self.svc.checks.queue(pid)
        self.assertTrue(v["changed"])
        self._age(pid)
        with patch.object(NotesCheck, "in_class", return_value=False):
            self.svc.checks.pages()
        self.assertFalse(self.svc.checks.view(pid)["changed"])

    def test_a_page_already_queued_is_not_queued_twice(self):
        pid = self._page()
        self.svc.checks._save(pid, "queued", "", self.store.page(pid)["hash"])
        with patch.object(self.svc.checks, "run") as run:
            self.assertEqual(self.svc.checks.queue(pid)["state"], "queued")
        run.assert_not_called()

    def test_the_page_list_row_and_summary(self):
        pid = self._page()
        self.svc.checks.run(pid)
        with patch.object(NotesCheck, "in_class", return_value=True):
            row = self.svc.checks.pages()["pages"][0]
        self.assertEqual((row["page_id"], row["subject"], row["short"], row["idx"], row["kind"]), (pid, "Chemistry", "Chem", 1, "notes"))
        self.assertEqual(set(row["check"]), {"state", "topic", "covered", "total", "gaps", "unsure", "changed"})
        self.assertEqual((row["check"]["covered"], row["check"]["total"], row["check"]["gaps"], row["check"]["unsure"]), (5, 8, 2, 1))

    def test_at_most_a_batch_of_pages_is_queued_per_call(self):
        self._ionic()
        for i in range(AUTO_BATCH + 2):
            nb = self.store.add_notebook(self.chem, f"N{i}")
            self.store.save_page(nb["pages"][0]["id"], INK)
            self._age(nb["pages"][0]["id"])
        with patch.object(NotesCheck, "in_class", return_value=False):
            got = self.svc.checks.pages()
        self.assertEqual(sum(1 for p in got["pages"] if p["check"]), AUTO_BATCH)

    def test_old_pages_are_listed_only_inside_the_window(self):
        pid = self._page()
        self.store.run("UPDATE pages SET updated=? WHERE id=?", ("2020-01-01T00:00:00+08:00", pid))
        with patch.object(NotesCheck, "in_class", return_value=False):
            self.assertEqual(self.svc.checks.pages()["pages"], [])

    # -- review fixes
    def test_in_class_ignores_finished_untimed_and_lookalike_events(self):
        at = datetime.combine(today(), time(10, 0), tzinfo=TZ)
        checks = self.svc.checks
        for status in ("done", "skipped"):          # the fixture's School block is the only event, so edit it
            ev = self.planner.range(today(), 1)[0]
            self.planner.update(ev["id"], {"status": status})
            self.assertFalse(checks.in_class(at), status)
            self.planner.update(ev["id"], {"status": "planned"})
        self.assertTrue(checks.in_class(at))
        self.planner.remove([self.planner.range(today(), 1)[0]["id"]])
        self._event(title="School assembly", kind="class", time=None)
        self.assertFalse(checks.in_class(at))
        self._event(title="Scholarship talk", kind="event")
        self.assertFalse(checks.in_class(at))
        self._event(title="CCA", kind="event")
        self.assertTrue(checks.in_class(at))

    def test_a_cancelled_school_event_is_not_class(self):
        from cyph.core import planner as pl
        at = datetime.combine(today(), time(10, 0), tzinfo=TZ)
        occ = [dict(self.planner.range(today(), 1)[0], status="cancelled")]
        with patch.object(pl.Planner, "range", return_value=occ):
            self.assertFalse(self.svc.checks.in_class(at))

    def test_no_planner_is_not_class(self):
        self.svc.planner = None
        self.assertFalse(self.svc.checks.in_class())

    def test_a_stuck_queued_row_is_rerun_by_queue_and_by_pages(self):
        pid = self._page()
        h = self.store.page(pid)["hash"]
        self.svc.checks._save(pid, "queued", "", h)
        self._backdate_check(pid, 30)
        self.assertEqual(self.svc.checks.queue(pid)["state"], "done")
        self.svc.checks._save(pid, "reading", "", h)
        self._backdate_check(pid, 30)
        self._age(pid)
        with patch.object(NotesCheck, "in_class", return_value=False):
            got = self.svc.checks.pages()
        self.assertEqual(got["pages"][0]["check"]["state"], "done")

    def test_a_fresh_queued_row_is_left_alone(self):
        pid = self._page()
        self.svc.checks._save(pid, "queued", "", self.store.page(pid)["hash"])
        self._age(pid)
        with patch.object(NotesCheck, "in_class", return_value=False):
            got = self.svc.checks.pages()
        self.assertEqual(got["pages"][0]["check"]["state"], "queued")
        self.assertEqual(self.ai.read_prompts, [])

    def test_a_blurt_is_never_auto_checked_while_he_is_still_recalling(self):
        tid = self._ionic()
        nb = self.store.add_notebook(self.chem, "Blurts")
        pid = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid); self.store.save_page(pid, INK)
        self._age(pid, 600)                             # a long pause to think
        with patch.object(NotesCheck, "in_class", return_value=False):
            self.assertIsNone(self.svc.checks.pages()["pages"][0]["check"])
        self.assertEqual(self.ai.read_prompts, [])
        self.assertEqual(self.svc.checks.queue(pid)["state"], "done")   # Done still checks it

    def test_a_page_he_just_wrote_is_not_auto_checked_but_asking_checks_it(self):
        pid = self._page()                              # saved just now
        with patch.object(NotesCheck, "in_class", return_value=False):
            self.assertIsNone(self.svc.checks.pages()["pages"][0]["check"])
            self.assertEqual(self.ai.read_prompts, [])
            self.assertEqual(self.svc.checks.queue(pid)["state"], "done")
        pid2 = self._page()
        self._age(pid2, 180)
        with patch.object(NotesCheck, "in_class", return_value=False):
            row = next(r for r in self.svc.checks.pages()["pages"] if r["page_id"] == pid2)
        self.assertEqual(row["check"]["state"], "done")


if __name__ == "__main__":
    unittest.main()


class TestRoutes(CheckBase):
    _ionic, _page = TestRun._ionic, TestRun._page

    def setUp(self):
        super().setUp()
        self.devices = DeviceStore(self.root / "devices.db")

        class Hub:
            def publish(s, m): pass

        class Brain:
            def reply(s, text, attachments=(), channel="tg", on_text=None, on_event=None, mode="", subject=""):
                return ""
        deps = Deps(devices=self.devices, planner=self.planner, store=MemoryStore(self.root / "mem"), brain=Brain(),
                    log=lambda *a: None, pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=Hub(), study=self.svc)
        self.client = TestClient(create_app(deps))
        r = self.client.post("/pair", json={"code": self.devices.new_pair_code(), "name": "t"})
        self.h = {"Authorization": "Bearer " + r.json()["token"]}

    def tearDown(self):
        self.client.close()
        self.devices.close()
        super().tearDown()

    def test_check_a_page_over_http_and_confirm_a_word(self):
        pid = self._page()
        v = self.client.post(f"/study/pages/{pid}/check", headers=self.h).json()
        self.assertEqual(v["state"], "done")
        v = self.client.post(f"/study/checks/{pid}/confirm", json={"n": 4, "text": "giant lattice of ions"}, headers=self.h).json()
        self.assertEqual(v["covered"], 6)

    def test_confirm_takes_n_as_a_number_only(self):
        pid = self._page(); self.client.post(f"/study/pages/{pid}/check", headers=self.h)
        r = self.client.post(f"/study/checks/{pid}/confirm", json={"n": "4", "text": "giant lattice of ions"}, headers=self.h)
        self.assertEqual(r.json()["covered"], 6)
        r = self.client.post(f"/study/checks/{pid}/confirm", json={"n": "x", "text": "a"}, headers=self.h)
        self.assertEqual(r.status_code, 422)

    def test_view_and_list_and_topic(self):
        pid = self._page()
        self.assertEqual(self.client.get(f"/study/checks/{pid}", headers=self.h).json()["state"], "unchecked")
        self.assertEqual(self.client.get("/study/checks/nope", headers=self.h).status_code, 404)
        got = self.client.get("/study/checks?days=1", headers=self.h).json()
        self.assertEqual(got["pages"][0]["page_id"], pid)
        tid = self._ionic()
        r = self.client.patch(f"/study/checks/{pid}", json={"topic_id": tid}, headers=self.h)
        self.assertEqual(r.json()["state"], "done")
        self.assertEqual(self.client.patch(f"/study/checks/{pid}", json={"topic_id": "zzz"}, headers=self.h).status_code, 404)

    def test_list_needs_a_token(self):
        self.assertEqual(self.client.get("/study/checks").status_code, 401)

    def test_a_blurt_page_goes_in_the_subjects_blurts_notebook(self):
        tid = self._ionic()
        a = self.client.post("/study/blurts", json={"topic_id": tid}, headers=self.h).json()
        b = self.client.post("/study/blurts", json={"topic_id": tid}, headers=self.h).json()
        self.assertEqual(a["notebook_id"], b["notebook_id"])
        self.assertEqual(a["page"]["kind"], "blurt")
        self.assertEqual((a["page"]["background"], a["page"]["topic_id"]), ("blank", tid))
        nbs = [n for n in self.store.notebooks(self.chem) if n["title"] == "Blurts"]
        self.assertEqual(len(nbs), 1)
        self.assertEqual(len(nbs[0]["pages"]), 2)                 # the new notebook's first page was reused, not left empty

    def test_a_blurt_for_an_unknown_topic_is_404(self):
        self.assertEqual(self.client.post("/study/blurts", json={"topic_id": "nope"}, headers=self.h).status_code, 404)

    def test_today_carries_the_notes_line(self):
        self._page()
        n = self.client.get("/study/now", headers=self.h).json()["notes"]
        self.assertEqual((n["pages"], n["unchecked"], n["subjects"]), (1, 1, ["Chem"]))
        self.assertEqual(self.ai.read_prompts, [])                # Today never queues a check

    def test_todays_notes_line_skips_yesterday_and_blurts(self):
        old = self._page()
        y = (datetime.now(TZ) - timedelta(days=1)).replace(hour=20).isoformat(timespec="seconds")
        self.store.run("UPDATE pages SET updated=? WHERE id=?", (y, old))
        tid = self.store.one("SELECT id FROM topics WHERE subject_id=? AND code=?", (self.chem, IONIC))["id"]
        nb = self.store.add_notebook(self.chem, "Blurts")
        b = self.store.add_page(nb["id"], "blank", kind="blurt", topic_id=tid); self.store.save_page(b, INK)
        n = self.client.get("/study/now", headers=self.h).json()["notes"]
        self.assertEqual((n["pages"], n["unchecked"], n["gaps"], n["subjects"]), (0, 0, 0, []))
