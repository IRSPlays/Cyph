"""Importing a PDF onto a board the Freeform way: headings and paragraphs become text boxes he can edit, each diagram
becomes its own picture he can move and resize, and labels inside a diagram stay in the picture."""
from __future__ import annotations

import io

import pytest

from cyph.core.pdf_layout import merge_boxes, paragraphs, pdf_board_items

canvas = pytest.importorskip("reportlab.pdfgen.canvas")


def lecture_pdf() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, 842))
    c.setFont("Helvetica-Bold", 22)
    c.drawString(60, 780, "Rate of reactions")
    c.setFont("Helvetica", 12)
    c.drawString(60, 740, "The rate of a reaction is the change in the amount")
    c.drawString(60, 725, "of a reactant or product per unit time.")
    c.rect(150, 400, 300, 220)                     # a diagram: apparatus drawn with lines
    c.line(150, 400, 450, 620)
    c.line(150, 620, 450, 400)
    c.setFont("Helvetica", 10)
    c.drawString(260, 520, "gas syringe")          # a label inside it
    c.setFont("Helvetica", 12)
    c.drawString(60, 300, "Collect the gas and read the volume every 30 s.")
    c.showPage()
    c.save()
    return buf.getvalue()


def test_a_page_becomes_text_boxes_and_a_picture():
    items = pdf_board_items(lecture_pdf())["items"]
    texts = [i for i in items if i["kind"] == "text"]
    pics = [i for i in items if i["kind"] == "image"]
    assert texts[0]["data"]["text"] == "Rate of reactions" and texts[0]["data"]["bold"]
    assert texts[0]["data"]["size"] > texts[1]["data"]["size"]
    assert texts[1]["data"]["text"] == "The rate of a reaction is the change in the amount of a reactant or product per unit time."
    assert any("every 30 s" in t["data"]["text"] for t in texts)
    assert not any("gas syringe" in t["data"]["text"] for t in texts)          # stays in the picture
    assert len(pics) == 1 and pics[0]["png"][:4] == b"\x89PNG"
    assert texts[0]["y"] < texts[1]["y"] < pics[0]["y"] < texts[-1]["y"]          # same order as the page


def test_a_scanned_page_with_no_text_is_one_picture():
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (400, 560), (240, 240, 240)).save(buf, "PDF")
    items = pdf_board_items(buf.getvalue())["items"]
    assert [i["kind"] for i in items] == ["image"]


def test_lines_close_together_join_into_one_paragraph_and_a_gap_splits_them():
    l = lambda y, t, s=12: {"x0": 60, "y0": y, "x1": 400, "y1": y + s, "text": t, "size": s, "bold": False}
    got = paragraphs([l(100, "one"), l(115, "two"), l(160, "three")])
    assert [p["text"] for p in got] == ["one two", "three"]


def test_boxes_that_touch_merge_into_one():
    assert merge_boxes([(0, 0, 10, 10), (12, 0, 20, 10), (100, 100, 110, 110)], gap=5) == [(0, 0, 20, 10), (100, 100, 110, 110)]
