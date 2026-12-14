"""The inbox reads PowerPoint: slide text, tables, speaker notes, pictures; charts and SmartArt are noted, not dropped silently.
Decks are built here with python-pptx, so nothing binary is committed."""
import io
import struct
import unittest
import zlib

from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches

from cyph.core.pptx_read import PPTX, read_pptx
from cyph.core.study import StudyError

from tests.test_core_study import Base


def png(w=4, h=4, rgb=(200, 30, 30)) -> bytes:
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def deck(slides=(), pictures=0, chart_on=0, table=None) -> bytes:
    prs = Presentation()
    blank, titled = prs.slide_layouts[6], prs.slide_layouts[1]
    for title, body, notes in slides:
        s = prs.slides.add_slide(titled)
        s.shapes.title.text = title
        s.placeholders[1].text = body
        if notes:
            s.notes_slide.notes_text_frame.text = notes
    for i in range(pictures):
        s = prs.slides.add_slide(blank)
        s.shapes.add_picture(io.BytesIO(png(rgb=(10 * i, 100, 100))), Inches(1), Inches(1))
    if table:
        s = prs.slides.add_slide(blank)
        t = s.shapes.add_table(len(table), len(table[0]), Inches(1), Inches(1), Inches(4), Inches(2)).table
        for r, row in enumerate(table):
            for c, val in enumerate(row):
                t.cell(r, c).text = val
    while chart_on and len(prs.slides) < chart_on:
        s = prs.slides.add_slide(blank)
        if len(prs.slides) == chart_on:
            cd = CategoryChartData()
            cd.categories = ["a", "b"]
            cd.add_series("s", (1, 2))
            s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1), Inches(4), Inches(3), cd)
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


class TestRead(unittest.TestCase):
    def test_text_and_notes(self):
        got = read_pptx(deck(slides=[("Moles", "n = m/M", "say: practise 3")]))
        self.assertIn("Slide 1: Moles", got["text"])
        self.assertIn("n = m/M", got["text"])
        self.assertIn("Notes: say: practise 3", got["text"])
        self.assertEqual(got["slides"], 1)

    def test_table_cells_are_text(self):
        got = read_pptx(deck(table=[["Ion", "Charge"], ["Na", "+1"]]))
        for word in ("Ion", "Charge", "Na", "+1"):
            self.assertIn(word, got["text"])

    def test_picture_only_deck_sends_images(self):
        got = read_pptx(deck(pictures=2))
        self.assertEqual(len(got["images"]), 2)
        self.assertEqual(got["images"][0]["mime"], "image/png")
        self.assertTrue(got["images"][0]["data"].startswith(b"\x89PNG"))
        self.assertEqual(got["missing"], [])

    def test_max_images(self):
        self.assertEqual(len(read_pptx(deck(pictures=5), max_images=3)["images"]), 3)

    def test_pictures_past_the_cap_are_listed_as_missing(self):
        r = read_pptx(deck(pictures=5), max_images=3)            # pictures land on slides 1-5
        self.assertEqual(r["missing"], ["Slides 4-5: pictures past the first 3 I could not read"])
        self.assertEqual(read_pptx(deck(pictures=4), max_images=3)["missing"], ["Slide 4: pictures past the first 3 I could not read"])
        self.assertEqual(read_pptx(deck(pictures=3), max_images=3)["missing"], [])

    def test_charts_are_noted(self):
        self.assertEqual(read_pptx(deck(chart_on=3))["missing"], ["Slide 3: a chart I could not read"])

    def test_corrupt_pptx_fails_cleanly(self):
        for bad in (b"%PDF-1.4 not a deck", deck(slides=[("A", "b", "")])[:300]):
            with self.assertRaises(StudyError) as e:
                read_pptx(bad)
            self.assertEqual(str(e.exception), "that PowerPoint could not be opened")


class TestPictureNumbers(unittest.TestCase):
    def test_each_picture_is_numbered_on_its_slide(self):
        got = read_pptx(deck(slides=[("Moles", "n = m/M", "")], pictures=2))
        self.assertIn("Slide 2:", got["text"])
        self.assertLess(got["text"].index("Slide 2:"), got["text"].index("[Picture 1]"))
        self.assertLess(got["text"].index("[Picture 1]"), got["text"].index("Slide 3:"))
        self.assertLess(got["text"].index("Slide 3:"), got["text"].index("[Picture 2]"))

    def test_a_long_deck_keeps_sixteen_pictures(self):
        self.assertEqual(len(read_pptx(deck(pictures=12))["images"]), 12)


class TestImport(Base):
    def test_cards_point_at_slide_pictures_by_their_number(self):
        self.svc.import_source("Chemistry", "L1", PPTX, deck(slides=[("Moles", "A mole is 6.02e23", "")], pictures=1))
        prompt = next(p for p, n in self.ai.calls if "Turn the attached study material" in p)
        self.assertIn("[Picture N]", prompt)
        self.assertIn('"page" is the picture number', prompt)

    def test_import_reads_a_deck_into_drafts(self):
        src = self.svc.import_source("Chemistry", "L1", PPTX, deck(slides=[("Moles", "A mole is 6.02e23", "")], pictures=1))
        self.assertEqual((src["status"], src["kind"]), ("ready", "slides"))
        prompt, nparts = next((p, n) for p, n in self.ai.calls if "Turn the attached study material" in p)
        self.assertIn("Slide 1: Moles", prompt)
        self.assertEqual(nparts, 1)                         # the picture goes as an image part, the deck itself never does
        self.assertEqual(self.store.one("SELECT body FROM source_outputs WHERE source_id=? AND kind='missing'", (src["id"],))["body"], "[]")

    def test_corrupt_deck_source_is_failed_not_processing(self):
        src = self.svc.import_source("Chemistry", "bad", PPTX, b"%PDF-1.4 not a deck")
        self.assertEqual((src["status"], src["error"]), ("failed", "that PowerPoint could not be opened"))


if __name__ == "__main__":
    unittest.main()
