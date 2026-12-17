import io
import os
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import pypdfium2 as pdfium  # noqa: F401
from PIL import Image, ImageDraw

from cyph.core import flow_import
from cyph.core.flow_import import EMPTY, LOCKED, MODEL_SIDE, NONE_DRAWN, PDFIUM_LOCK, RENDER_H, RENDER_W, UNREADABLE, for_model, pdf_pages
from cyph.core.notes_check import NotesCheck
from cyph.core.session import page_png
from cyph.core.study import StudyError, render_page
from tests.test_core_notes_check import INK, CheckAI
from tests.test_core_study import Base


def pdf_of(n, size=(300, 420), resolution=72):
    w, h = size
    pages = []
    for _ in range(n):
        im = Image.new("RGB", size, "white")
        ImageDraw.Draw(im).rectangle((0, 0, w, h // 10), fill="black")
        pages.append(im)
    buf = io.BytesIO()
    pages[0].save(buf, "PDF", save_all=True, append_images=pages[1:], resolution=resolution)
    return buf.getvalue()


def raw_pdf(objs, trailer=b""):
    out, offs = bytearray(b"%PDF-1.4\n"), []
    for i, body in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root 1 0 R " % (len(objs) + 1) + trailer + b">>\nstartxref\n%d\n%%%%EOF\n" % x
    return bytes(out)


CATALOG = b"<< /Type /Catalog /Pages 2 0 R >>"
ONE_PAGE = [CATALOG, b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>", b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"]


def locked_pdf():
    hx = lambda n: os.urandom(n).hex().encode()
    enc = b"<< /Filter /Standard /V 1 /R 2 /O <" + hx(32) + b"> /U <" + hx(32) + b"> /P -4 >>"
    return raw_pdf(ONE_PAGE + [enc], b"/Encrypt 4 0 R /ID [<" + hx(16) + b"> <" + hx(16) + b">] ")


def empty_pdf():
    return raw_pdf([CATALOG, b"<< /Type /Pages /Kids [] /Count 0 >>"])


def fail_on(k, real):
    def draw(doc, i):
        if i == k:
            raise RuntimeError("bad page")
        return real(doc, i)
    return draw


class TestPdfPages(unittest.TestCase):
    def test_an_image_only_pdf_renders_every_page(self):
        got = pdf_pages(pdf_of(3))
        self.assertEqual((len(got["pages"]), got["total"], got["failed"]), (3, 3, []))
        im = Image.open(io.BytesIO(got["pages"][0]))
        self.assertEqual((im.format, im.size), ("JPEG", (1500, 2100)))
        self.assertLess(sum(im.getpixel((750, 100))), 100)

    def test_more_pages_than_the_cap_are_counted_not_rendered(self):
        got = pdf_pages(pdf_of(62, size=(40, 56)))
        self.assertEqual((len(got["pages"]), got["total"]), (60, 62))

    def test_giant_and_tall_pages_are_scaled_into_bounds(self):
        for size, res in (((3000, 200), 10), ((300, 4000), 72)):
            im = Image.open(io.BytesIO(pdf_pages(pdf_of(1, size=size, resolution=res))["pages"][0]))
            self.assertLessEqual(im.size[0], RENDER_W)
            self.assertLessEqual(im.size[1], RENDER_H)

    def test_locked_empty_and_junk_fail_with_his_words(self):
        for data, msg in ((locked_pdf(), LOCKED), (empty_pdf(), UNREADABLE), (b"hello", UNREADABLE), (b"%PDF-1.4 truncated", UNREADABLE)):
            with self.assertRaises(StudyError) as e:
                pdf_pages(data)
            self.assertEqual(str(e.exception), msg)

    def test_a_page_that_will_not_draw_is_listed_and_none_drawn_is_an_error(self):
        with patch.object(flow_import, "_draw", fail_on(1, flow_import._draw)):
            self.assertEqual(pdf_pages(pdf_of(3))["failed"], [2])
        with patch.object(flow_import, "_draw", side_effect=RuntimeError("bad")):
            with self.assertRaises(StudyError) as e:
                pdf_pages(pdf_of(2))
        self.assertEqual(str(e.exception), NONE_DRAWN)

    def test_pdfium_work_never_overlaps(self):
        live, peak, real = [0], [0], flow_import._draw

        def spy(doc, i):
            live[0] += 1
            peak[0] = max(peak[0], live[0])
            time.sleep(0.02)
            try:
                return real(doc, i)
            finally:
                live[0] -= 1

        with patch.object(flow_import, "_draw", spy), ThreadPoolExecutor(2) as ex:
            a, b = ex.submit(pdf_pages, pdf_of(3)), ex.submit(pdf_pages, pdf_of(3))
            self.assertEqual((len(a.result()["pages"]), len(b.result()["pages"])), (3, 3))
        self.assertEqual(peak[0], 1)

    def test_page_png_waits_for_the_same_lock(self):
        done = threading.Event()
        t = threading.Thread(target=lambda: (page_png("application/pdf", pdf_of(1), 1), done.set()))
        with PDFIUM_LOCK:
            t.start()
            self.assertFalse(done.wait(0.3))
        self.assertTrue(done.wait(5))
        t.join()

    def test_the_model_copy_is_small(self):
        page = pdf_pages(pdf_of(1))["pages"][0]
        self.assertEqual(max(Image.open(io.BytesIO(for_model(page))).size), MODEL_SIDE)


PNG_BYTES = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"


class FlowAI(CheckAI):
    def generate(self, system, prompt, parts=()):
        if "Flow export" in prompt:
            self.flow_parts = list(parts)
            self.flow_prompt = prompt
            import json
            return json.dumps({
                "topic": "Chemical bonding and structure",
                "summary": "Ionic bonding notes.",
                "clean_notes": "Metal transfers electrons to non-metal.",
                "cards": [{"front": "What is an ionic bond?", "back": "Electrostatic attraction between oppositely charged ions."},
                          {"front": "Why do ionic solids have high mp?", "back": "Strong electrostatic forces in giant lattice."}],
                "questions": [],
            })
        return super().generate(system, prompt, parts)


class TestFlow(Base):
    def setUp(self):
        super().setUp()
        self.ai = FlowAI()
        self.svc.ai = self.ai

    def file_flow(self, data, title="Bonding (Flow)"):
        src = self.svc.import_source(None, title, "application/pdf", data)
        return self.svc.file_source(src["id"], self.chem, flow=True)

    def first_page(self, s):
        return self.svc._receipt(s)["notebook"]["id"] and self.store.notebook(self.svc._receipt(s)["notebook"]["id"])["pages"][0]["id"]

    def test_a_flow_pdf_becomes_pages_with_pictures_and_drafts(self):
        s = self.file_flow(pdf_of(3))
        r = self.svc._receipt(s)
        self.assertEqual((s["status"], r["notebook"]["pages"], r["drafts"]), ("ready", 3, 2))
        pages = self.store.notebook(r["notebook"]["id"])["pages"]
        self.assertTrue(all(p["image_id"] for p in pages))
        self.assertEqual([p["mime"] for p in self.ai.flow_parts], ["image/jpeg"] * 3)
        self.assertLessEqual(max(Image.open(io.BytesIO(self.ai.flow_parts[0]["data"])).size), 1000)
        self.assertEqual(self.store.cards(state="approved"), [])

    def test_render_page_draws_the_picture_it_is_given(self):
        pg = self.store.page(self.first_page(self.file_flow(pdf_of(1))))
        self.assertLess(sum(render_page(pg, self.store.page_image(pg)).getpixel((150, 40))), 200)
        self.assertGreater(sum(render_page(pg).getpixel((150, 40))), 600)

    def test_a_tall_page_fits_whole_and_centred(self):
        pg = self.store.page(self.first_page(self.file_flow(pdf_of(1, size=(300, 1200)))))
        im = render_page(pg, self.store.page_image(pg))
        self.assertLess(sum(im.getpixel((500, 60))), 200)
        self.assertGreater(sum(im.getpixel((100, 60))), 600)

    def test_the_notebook_pdf_and_the_check_get_the_picture(self):
        pid = self.first_page(self.file_flow(pdf_of(1)))
        self.assertEqual(self.svc.checks.queue(pid)["state"], "done")
        sent = Image.open(io.BytesIO(self.ai.read_parts[-1][0]["data"]))
        self.assertLess(sum(sent.convert("RGB").getpixel((150, 40))), 200)
        out = pdf_pages(self.svc.notebook_pdf(self.store.page(pid)["notebook_id"]))
        first = Image.open(io.BytesIO(out["pages"][0]))
        self.assertLess(sum(first.getpixel((300, 80))), 200)

    def test_imported_pages_wait_out_of_the_list_until_he_writes(self):
        pid = self.first_page(self.file_flow(pdf_of(2)))
        with patch.object(NotesCheck, "in_class", return_value=False), patch.object(NotesCheck, "_idle", return_value=True):
            self.assertEqual(self.svc.checks.pages()["pages"], [])
            self.assertEqual(self.ai.read_prompts, [])
            self.store.save_page(pid, INK)
            self.assertEqual([p["page_id"] for p in self.svc.checks.pages()["pages"]], [pid])

    def test_only_a_pdf_can_be_flow(self):
        src = self.svc.import_source(None, "photo", "image/png", PNG_BYTES)
        with self.assertRaises(StudyError):
            self.svc.file_source(src["id"], self.chem, flow=True)
        self.assertEqual(self.store.source(src["id"])["status"], "waiting")

    def test_bad_pdfs_fail_and_make_no_notebook(self):
        for data, msg in ((locked_pdf(), LOCKED), (empty_pdf(), UNREADABLE)):
            s = self.file_flow(data)
            self.assertEqual((s["status"], s["error"]), ("failed", msg))
        with patch.object(flow_import, "_draw", side_effect=RuntimeError("bad")):
            s = self.file_flow(pdf_of(2))
        self.assertEqual((s["status"], s["error"]), ("failed", NONE_DRAWN))
        self.assertEqual(self.store.notebooks(), [])

    def test_over_the_read_and_page_caps_are_said(self):
        r = self.svc._receipt(self.file_flow(pdf_of(62, size=(40, 56))))
        self.assertEqual((r["notebook"]["pages"], r["notebook"]["skipped"]), (60, 2))
        self.assertIn("Pages 21-60 are in your notebook but I didn't read them.", r["missing"])
        self.assertIn("2 pages after page 60 were left out.", r["missing"])
        self.assertEqual(len(self.ai.flow_parts), 20)

    def test_a_failed_page_keeps_pdf_numbers_straight(self):
        with patch.object(flow_import, "_draw", fail_on(1, flow_import._draw)):
            r = self.svc._receipt(self.file_flow(pdf_of(3)))
        self.assertIn("Page 2 couldn't be drawn.", r["missing"])
        self.assertIn("PDF pages 1, 3.", self.ai.flow_prompt)
        self.assertEqual(r["notebook"]["pages"], 2)

    def test_retry_reuses_the_notebook(self):
        s = self.file_flow(pdf_of(2))
        self.svc.retry(s["id"])
        self.assertEqual(len(self.store.notebooks()), 1)

    def test_undo_keeps_a_notebook_he_wrote_in(self):
        a = self.file_flow(pdf_of(1), "A")
        b = self.file_flow(pdf_of(1), "B")
        self.store.save_page(self.first_page(b), INK)
        self.assertFalse(self.store.remove_source(a["id"])["kept_notebook"])
        self.assertTrue(self.store.remove_source(b["id"])["kept_notebook"])
        self.assertEqual([n["title"] for n in self.store.notebooks()], ["B"])

    def test_moving_the_import_moves_its_notebook(self):
        s = self.file_flow(pdf_of(1))
        phys = self.store.subject("Physics")["id"]
        self.store.move_source(s["id"], phys)
        self.assertEqual(self.store.notebook(self.svc._receipt(self.store.source(s["id"]))["notebook"]["id"])["subject_id"], phys)

    def test_board_import_turns_a_lecture_page_into_text_boxes_and_pictures(self):
        try:
            from tests.test_core_pdf_layout import lecture_pdf
        except Exception:
            self.skipTest("reportlab is not installed")
        src = self.svc.import_source(None, "rates.pdf", "application/pdf", lecture_pdf())
        self.svc.file_source(src["id"], self.chem, mode="board")
        bd = self.store.board(self.store.boards(self.chem)[0]["id"])
        kinds = [it["kind"] for it in bd["items"]]
        self.assertIn("text", kinds)
        self.assertIn("image", kinds)
        heading = next(it for it in bd["items"] if it["kind"] == "text")
        self.assertEqual(heading["data"]["text"], "Rate of reactions")
        pic = next(it for it in bd["items"] if it["kind"] == "image")
        self.assertEqual(self.store.get_file(pic["data"]["file_id"])[0]["mime"], "image/png")

    def test_a_freeform_export_arrives_as_pen_strokes_on_a_board(self):
        try:
            from tests.test_core_freeform_pdf import board_pdf
        except Exception:
            self.skipTest("reportlab is not installed")
        src = self.svc.import_source(None, "Chapter 10.pdf", "application/pdf", board_pdf())
        self.svc.file_source(src["id"], self.chem, mode="board")
        bd = self.store.board(self.store.boards(self.chem)[0]["id"])
        kinds = [it["kind"] for it in bd["items"]]
        self.assertEqual((kinds.count("stroke"), kinds.count("image"), kinds.count("text")), (2, 2, 1))
        self.assertTrue(all(it["data"]["file_id"] for it in bd["items"] if it["kind"] == "image"))
        self.assertEqual(self.store.notebooks(), [])

    def test_a_board_import_that_fails_half_way_leaves_no_empty_board(self):
        try:
            from tests.test_core_freeform_pdf import board_pdf
        except Exception:
            self.skipTest("reportlab is not installed")
        src = self.svc.import_source(None, "Chapter 10.pdf", "application/pdf", board_pdf())
        def boom(*a, **k):
            raise RuntimeError("disk full")
        self.store.put_items = boom
        try:
            self.svc.file_source(src["id"], self.chem, mode="board")
        except RuntimeError:
            pass
        self.assertEqual(self.store.boards(self.chem), [])

    def test_a_board_import_is_filed_under_the_topic_he_chose(self):
        tid = self.store.topic(self.chem, "Rate of reactions", create=True)
        src = self.svc.import_source(None, "freeform-chem.pdf", "application/pdf", pdf_of(2))
        self.svc.file_source(src["id"], self.chem, topic_id=tid, mode="board")
        self.assertEqual(self.store.boards(self.chem)[0]["topic_id"], tid)          # sorted in the gallery, not "No topic yet"

    def test_freeform_board_import_never_touches_notes_or_chunks(self):
        src = self.svc.import_source(None, "freeform-chem.pdf", "application/pdf", pdf_of(3))
        filed = self.svc.file_source(src["id"], self.chem, mode="board")
        self.assertEqual(filed["status"], "ready")
        self.assertEqual(filed["kind"], "board")
        self.assertEqual(self.store.notes(self.chem), [])
        self.assertEqual(self.store.q("SELECT * FROM chunks"), [])
        boards = self.store.boards(self.chem)
        self.assertEqual(len(boards), 1)
        bd = self.store.board(boards[0]["id"])
        self.assertEqual(len(bd["items"]), 3)
        self.assertTrue(all(it["kind"] == "image" and it["data"]["file_id"] for it in bd["items"]))   # scanned: a picture each
        rec = self.svc._receipt(filed)
        self.assertEqual(rec["board"]["id"], bd["id"])
        self.assertEqual(rec["board"]["pages"], 3)
