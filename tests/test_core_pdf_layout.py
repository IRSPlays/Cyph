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


def raw_pdf(content: bytes, xobj: bytes = b"") -> bytes:
    """A one-page PDF from a raw content stream (what Keynote, Freeform and macOS exports look like inside)."""
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>"]
    res = b"<< /Font << /F1 5 0 R >> " + (b"/XObject << /X1 6 0 R >>" if xobj else b"") + b" >>"
    objs.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources " + res + b" >>")
    objs.append(b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    if xobj:
        objs.append(b"<< /Type /XObject /Subtype /Form /BBox [0 0 600 800] /Length %d >>\nstream\n" % len(xobj) + xobj + b"\nendstream")
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs):
        offs.append(len(out))
        out += b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    return out + b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objs) + 1, x)


def test_text_scaled_by_its_matrix_keeps_its_real_size():
    items = pdf_board_items(raw_pdf(b"BT /F1 1 Tf 24 0 0 24 50 700 Tm (Big heading here) Tj ET BT /F1 12 Tf 50 600 Td (Normal text line) Tj ET"))["items"]
    head, body = [i for i in items if i["kind"] == "text"]
    assert head["data"]["text"] == "Big heading here"
    assert head["data"]["size"] > body["data"]["size"] * 1.6


def test_a_diagram_inside_a_form_is_placed_where_it_is_on_the_page():
    items = pdf_board_items(raw_pdf(b"q 1 0 0 1 300 100 cm /X1 Do Q BT /F1 12 Tf 50 750 Td (Title) Tj ET",
                                    xobj=b"0 0 m 100 100 l 0 100 l h S 0 0 100 100 re S"))["items"]
    pic = next(i for i in items if i["kind"] == "image")
    s = 1000 / 600
    assert abs(pic["x"] - 300 * s) < 15 and abs(pic["y"] - (800 - 200) * s) < 15


def test_a_paragraph_box_is_tall_enough_for_every_line():
    l = lambda y: {"x0": 60, "y0": y, "x1": 400, "y1": y + 12, "text": "a line of words", "size": 12, "bold": False}
    p = paragraphs([l(100 + 15 * k) for k in range(6)])[0]
    assert p["lines"] == 6


def test_two_columns_stay_two_paragraphs():
    l = lambda x, y, t: {"x0": x, "y0": y, "x1": x + 200, "y1": y + 12, "text": t, "size": 12, "bold": False}
    got = paragraphs([l(60, 100, "left one"), l(330, 100, "right one"), l(60, 115, "left two"), l(330, 115, "right two")])
    assert sorted(p["text"] for p in got) == ["left one left two", "right one right two"]
