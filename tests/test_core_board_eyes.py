"""What Cyph sees of a board: sharp close-ups, big boards a part at a time, and tagged pieces he can point at."""
from __future__ import annotations

import io

from PIL import Image

from cyph.core import board_eyes as E


def ink(iid, x, y, w=20, h=20, c="#0000ff", k="pen", lw=3):
    return {"id": iid, "kind": "stroke", "x": x, "y": y, "w": w, "h": h, "data": {"pts": [[0, 0], [w, h]], "c": c, "w": lw, "k": k}}


def word(name, x, y, n=5):
    return [ink(f"{name}{i}", x + i * 26, y) for i in range(n)]


def colours(png):
    return {c for _, c in Image.open(io.BytesIO(png)).convert("RGB").getcolors(1 << 22)}


def test_writing_on_one_line_is_one_piece_and_the_next_line_is_another():
    got = E.pieces(word("a", 100, 100) + word("b", 100, 160) + word("c", 900, 100))
    assert [sorted(p.ids) for p in got] == [[f"a{i}" for i in range(5)], [f"c{i}" for i in range(5)], [f"b{i}" for i in range(5)]]
    assert got[0].box == (100, 100, 224, 120)


def test_an_axis_or_a_divider_does_not_glue_the_writing_together():
    got = E.pieces(word("a", 100, 100) + word("b", 100, 400) + [ink("axis", 90, 0, 2, 900)])
    assert [p.ids for p in got if len(p.ids) > 1] == [[f"a{i}" for i in range(5)], [f"b{i}" for i in range(5)]]


def test_a_typed_box_and_a_picture_are_pieces_of_their_own():
    t = {"id": "t", "kind": "text", "x": 100, "y": 300, "w": 200, "h": 40, "data": {"text": "sin \u03b8"}}
    got = E.pieces(word("a", 100, 100) + [t])
    assert ["t"] in [p.ids for p in got]
    assert next(p for p in got if p.ids == ["t"]).text == "sin \u03b8"


def test_a_small_board_is_one_part():
    parts = E.sections(word("a", 100, 100) + word("b", 100, 400))
    assert len(parts) == 1 and len(parts[0].ids) == 10


def test_a_big_board_is_cut_where_there_is_space_and_nothing_is_left_out():
    items = [s for cx in range(3) for cy in range(2) for r in range(12) for s in word(f"p{cx}{cy}{r}", cx * 1900, cy * 1700 + r * 60, 30)]
    parts = E.sections(items)
    assert len(parts) == 6
    assert sorted(i for p in parts for i in p.ids) == sorted(i["id"] for i in items)
    for p in parts:
        assert len({i[1:3] for i in p.ids}) == 1                 # one block each: nothing cut through the middle
        assert p.box[2] - p.box[0] <= E.PART_W and p.box[3] - p.box[1] <= E.PART_H


def test_a_wall_of_writing_with_no_gaps_is_still_cut_and_never_into_too_many_parts():
    items = [ink(f"s{x}_{y}", x * 24, y * 24, 24, 24) for x in range(150) for y in range(100)]
    parts = E.sections(items)
    assert 1 < len(parts) <= E.MOST
    assert sum(len(p.ids) for p in parts) == len(items)
    assert len(E.sections(items, most=3)) <= 3


def test_a_close_up_is_sharp_and_shows_only_what_he_was_asked_about():
    near, far = ink("n", 5000, 3000, 40, 40, "#e6283c"), ink("f", 0, 0, 40, 40, "#0000ff")
    png = E.picture([near], (5000, 3000, 5040, 3040))
    assert min(Image.open(io.BytesIO(png)).size) >= 100
    assert (230, 40, 60) in colours(png) and (0, 0, 255) not in colours(png)
    assert (0, 0, 255) not in colours(E.picture([near, far], (4990, 2990, 5050, 3050)))     # off the edge of the view


def test_a_line_across_the_view_is_drawn_though_its_ends_are_outside():
    assert (0, 0, 255) in colours(E.picture([ink("axis", -500, 50, 2000, 0)], (0, 0, 200, 100)))


def test_pictures_on_the_board_are_really_drawn():
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), (10, 200, 30)).save(buf, "PNG")
    it = {"id": "i", "kind": "image", "x": 0, "y": 0, "w": 100, "h": 100, "data": {"file_id": "f1"}}
    assert (10, 200, 30) in colours(E.picture([it], (0, 0, 100, 100), files=lambda fid: buf.getvalue() if fid == "f1" else None))
    E.picture([it], (0, 0, 100, 100), files=lambda fid: None)                               # a lost file is a box, not a crash
    E.picture([it], (0, 0, 100, 100), files=lambda fid: b"junk")


def test_tags_mark_the_pieces():
    s = word("a", 0, 0)
    assert E.TAG not in colours(E.picture(s, (0, 0, 124, 20)))
    assert E.TAG in colours(E.picture(s, (0, 0, 124, 20), tags=[("T1", (0, 0, 124, 20))]))


def test_odd_items_do_not_break_him():
    odd = [{"id": "e", "kind": "stroke", "x": 5, "y": 5, "w": 0, "h": 0, "data": {}}, ink("dot", 10, 10, 0, 0),
           {"id": "s", "kind": "sticky", "x": 0, "y": 0, "w": None, "h": None, "data": {"text": "\u03c0 hi"}}]
    assert E.sections([]) == [] and E.pieces([]) == []
    parts = E.sections(odd)
    E.picture(odd, parts[0].box, tags=[("T1", (0, 0, 0, 0))])


def test_the_bottom_of_a_fraction_belongs_to_the_fraction():
    top, bottom = word("t", 100, 100, 6), ink("eight", 150, 132, 16, 22)
    got = E.pieces(top + [bottom] + word("next", 100, 175, 6))
    assert [sorted(p.ids) for p in got] == [sorted([s["id"] for s in top] + ["eight"]), [f"next{i}" for i in range(6)]]
    assert len(E.pieces(word("a", 100, 100) + word("b", 100, 132))) == 2             # a whole line close below is its own line


def test_a_big_picture_is_read_whole_not_just_where_he_wrote_on_it():
    pic = {"id": "pic", "kind": "image", "x": 0, "y": 0, "w": 800, "h": 1130, "data": {"file_id": "f"}}
    assert E.sections([pic, ink("a", 100, 100)])[0].box == (0, 0, 800, 1130)
