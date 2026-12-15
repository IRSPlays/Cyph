"""A board exported from Apple Freeform: ink comes back as strokes, the rest as pictures and text boxes."""
from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image, ImageDraw

from cyph.core.freeform_pdf import freeform_items, is_freeform
from cyph.core.study import StudyStore

canvas = pytest.importorskip("reportlab.pdfgen.canvas")
from reportlab.lib.utils import ImageReader                                    # noqa: E402


def ink_png(size=(1600, 800)):
    im = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.line((100, 100, 1500, 100), fill=(230, 40, 60, 255), width=12)
    d.line((100, 400, 1500, 400), fill=(0, 0, 0, 255), width=12)
    return im


def board_pdf(creator="Freeform", ink=True) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(842, 595))
    c.setCreator(creator)
    if ink:
        c.drawImage(ImageReader(ink_png()), 100, 300, 400, 200, mask="auto")           # 4 pixels to a point: a 3pt pen
    c.setFillColorRGB(0.3, 0.7, 1)
    c.setStrokeColorRGB(0.3, 0.7, 1)
    p = c.beginPath(); p.moveTo(600, 100); p.lineTo(700, 100); p.lineTo(600, 220); p.close()
    c.drawPath(p, fill=1)
    c.drawImage(ImageReader(Image.fromarray(np.random.default_rng(1).integers(0, 255, (90, 120, 3), np.uint8))), 620, 350, 120, 90)
    c.setFillColorRGB(0, 0, 0)
    c.setFont("Helvetica", 14)
    c.drawString(100, 60, "typed in Freeform")
    c.showPage(); c.save()
    return buf.getvalue()


def test_ink_becomes_strokes_and_the_rest_stays_separate():
    got = freeform_items(board_pdf())["items"]
    kinds = [i["kind"] for i in got]
    assert kinds.count("stroke") == 2 and kinds.count("image") == 2 and kinds.count("text") == 1
    red = next(i for i in got if i["kind"] == "stroke" and i["data"]["c"] == "#e6283c")
    assert abs(red["data"]["w"] - 3 * 1000 / 842) < 0.6                        # a 3pt pen; a page is never under 1000 wide
    assert min(p[0] for p in red["data"]["pts"]) == 0 and red["w"] > 300
    assert next(i for i in got if i["kind"] == "text")["data"]["text"] == "typed in Freeform"


def test_positions_follow_the_page():
    got = freeform_items(board_pdf())["items"]
    black = next(i for i in got if i["kind"] == "stroke" and i["data"]["c"] == "#000000")
    red = next(i for i in got if i["kind"] == "stroke" and i["data"]["c"] == "#e6283c")
    text = next(i for i in got if i["kind"] == "text")
    s = red["w"] / 350                                                         # 1400 of 1600 pixels over 400 points
    assert abs((black["y"] - red["y"]) - 75 * s) < 3
    assert red["y"] < black["y"] < text["y"]


def test_a_shape_is_a_see_through_picture_of_its_own():
    shape = next(i for i in freeform_items(board_pdf())["items"] if i["kind"] == "image" and i["data"].get("clear"))
    im = Image.open(io.BytesIO(shape["png"]))
    assert im.mode == "RGBA" and im.getpixel((im.width - 3, 3))[3] == 0        # the empty corner of the triangle
    assert im.getpixel((8, im.height - 8))[2] > 200


def test_only_freeform_and_textless_ink_pages_are_read_this_way():
    assert is_freeform(board_pdf())
    assert not is_freeform(board_pdf(creator="PowerPoint"))


def test_thousands_of_items_go_in_at_once(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    bd = st.add_board(st.subject("Chemistry")["id"], "Big")
    n = st.put_items(bd["id"], [{"kind": "stroke", "x": i, "y": 0, "w": 5, "h": 5, "data": {"pts": [[0, 0], [5, 5]]}} for i in range(5000)])
    assert n == 5000 and len(st.board(bd["id"])["items"]) == 5000
    with pytest.raises(Exception):
        st.put_items(bd["id"], [{"kind": "stroke", "x": 1, "data": {}}, {"kind": "nonsense"}])
    assert len(st.board(bd["id"])["items"]) == 5000                            # all or nothing


def test_another_apps_vector_handwriting_is_not_taken_for_freeform():
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(842, 595))
    for i in range(40):
        c.line(40 + i * 18, 100, 48 + i * 18, 130)
    c.showPage(); c.save()
    assert not is_freeform(buf.getvalue())


def test_very_many_shapes_become_a_few_pictures():
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(842, 595))
    c.setCreator("Freeform")
    for i in range(400):
        c.rect(20 + (i % 25) * 32, 20 + (i // 25) * 34, 6, 6, fill=1)
    c.showPage(); c.save()
    assert 1 <= len(freeform_items(buf.getvalue())["items"]) <= 60


def test_a_picture_off_the_page_is_skipped():
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(842, 595))
    c.setCreator("Freeform")
    c.drawImage(ImageReader(ink_png()), 100, 300, 400, 200, mask="auto")
    c.drawImage(ImageReader(ink_png()), 900, 300, 400, 200, mask="auto")
    c.rect(-300, 20, 100, 100, fill=1)
    c.showPage(); c.save()
    assert [i["kind"] for i in freeform_items(buf.getvalue())["items"]] == ["stroke", "stroke"]
