"""Tracing flattened handwriting (what a Freeform PDF holds) back into pen strokes."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw

from cyph.core.ink_trace import trace


def sheet(draw, size=(400, 300)):
    im = Image.new("RGBA", size, (0, 0, 0, 0))
    draw(ImageDraw.Draw(im))
    return np.asarray(im)


def length(s):
    return sum(math.dist(a, b) for a, b in zip(s["pts"], s["pts"][1:]))


def test_a_drawn_line_comes_back_as_one_stroke_with_its_colour_and_width():
    got = trace(sheet(lambda d: d.line((50, 60, 350, 60), fill=(230, 40, 60, 255), width=8)))
    assert len(got) == 1
    s = got[0]
    assert s["c"] == "#e6283c" and abs(s["w"] - 8) < 1.6 and s["k"] == "pen"
    assert abs(length(s) - 300) < 14
    assert all(abs(y - 60) < 1.5 for _, y in s["pts"])
    assert len(s["pts"]) <= 4                                  # a straight line needs no more


def test_two_lines_that_cross_stay_two_strokes():
    def x(d):
        d.line((50, 50, 250, 250), fill=(0, 0, 0, 255), width=6)
        d.line((250, 50, 50, 250), fill=(0, 0, 0, 255), width=6)
    got = [s for s in trace(sheet(x)) if length(s) > 20]
    assert len(got) == 2 and all(length(s) > 250 for s in got)


def test_a_closed_loop_is_kept_closed():
    got = trace(sheet(lambda d: d.ellipse((100, 80, 220, 200), outline=(20, 90, 200, 255), width=6)))
    assert len(got) == 1
    assert math.dist(got[0]["pts"][0], got[0]["pts"][-1]) < 6 and length(got[0]) > 320


def test_a_dot_is_kept():
    got = trace(sheet(lambda d: d.ellipse((100, 100, 109, 109), fill=(0, 0, 0, 255))))
    assert len(got) == 1 and 5 < got[0]["w"] < 13


def test_touching_lines_in_two_colours_keep_their_own_colours():
    def two(d):
        d.line((40, 100, 200, 100), fill=(220, 30, 30, 255), width=6)
        d.line((200, 100, 360, 100), fill=(30, 60, 220, 255), width=6)
    cols = {s["c"] for s in trace(sheet(two)) if length(s) > 60}
    assert len(cols) == 2


def test_a_see_through_wide_band_is_a_highlighter():
    def hl(d):
        d.line((40, 200, 360, 200), fill=(255, 220, 60, 90), width=26)
        for y in (40, 60, 80, 100):
            d.line((40, y, 360, y), fill=(0, 0, 0, 255), width=5)
    got = trace(sheet(hl))
    assert [s["k"] for s in got].count("hl") == 1 and [s["k"] for s in got].count("pen") == 4


def test_a_picture_is_not_ink():
    assert trace(np.full((200, 200, 4), 255, np.uint8)) is None
    assert trace(np.zeros((50, 50, 4), np.uint8)) == []


def soft(draw, size=(200, 150), up=4):
    """Drawn big and shrunk, so the edges are soft the way a real export's are."""
    im = Image.new("RGBA", (size[0] * up, size[1] * up), (0, 0, 0, 0))
    draw(ImageDraw.Draw(im), up)
    return np.asarray(im.resize(size, Image.LANCZOS))


def test_a_tiny_loop_stays_a_loop():
    """The degree sign in 60: a 10 pixel ring with a 4 pixel pen."""
    got = trace(soft(lambda d, u: d.ellipse((50 * u, 50 * u, 64 * u, 64 * u), outline=(0, 0, 0, 255), width=4 * u)))
    assert len(got) == 1
    xs, ys = zip(*got[0]["pts"])
    assert max(xs) - min(xs) > 7.5 and max(ys) - min(ys) > 7.5 and len(got[0]["pts"]) >= 6


def test_a_loop_on_a_stem_keeps_both_sides():
    """A small 'b' or 'e': the loop's sides are short, and neither is a bridge to throw away."""
    def b(d, u):
        d.line((60 * u, 30 * u, 60 * u, 72 * u), fill=(0, 0, 0, 255), width=4 * u)
        d.ellipse((58 * u, 56 * u, 74 * u, 74 * u), outline=(0, 0, 0, 255), width=4 * u)
    got = trace(soft(b))
    assert max(x for s in got for x, _ in s["pts"]) > 70
    assert sum(length(s) for s in got) > 68


def test_pale_ink_is_as_wide_as_dark_ink():
    def two(d, u):
        d.line((20 * u, 40 * u, 180 * u, 40 * u), fill=(230, 60, 80, 255), width=5 * u)
        d.line((20 * u, 90 * u, 180 * u, 90 * u), fill=(230, 60, 80, 130), width=5 * u)
    w = sorted(s["w"] for s in trace(soft(two)))
    assert len(w) == 2 and w[1] - w[0] < 0.8


def redraw(strokes, size, up=4):
    im = Image.new("L", (size[0] * up, size[1] * up), 0)
    d = ImageDraw.Draw(im)
    for s in strokes:
        p, r = [(x * up, y * up) for x, y in s["pts"]], s["w"] * up / 2
        d.line(p, fill=255, width=round(2 * r), joint="curve")
        for x, y in p:
            d.ellipse((x - r, y - r, x + r, y + r), fill=255)
    return np.asarray(im.resize(size, Image.LANCZOS), float)


def test_small_numbers_look_the_same_after_tracing():
    """6, 8, 3 and e about 18 pixels tall with a 4 pixel pen: what is redrawn covers the same ink, in the same place."""
    def digits(d, u):
        L = lambda p: d.line([(x * u, y * u) for x, y in p], fill=(0, 0, 0, 255), width=4 * u, joint="curve")
        O = lambda x, y, w, h: d.ellipse((x * u, y * u, (x + w) * u, (y + h) * u), outline=(0, 0, 0, 255), width=4 * u)
        O(20, 40, 14, 14); L([(22, 47), (23, 38), (30, 30)])                                  # 6
        O(50, 28, 12, 12); O(49, 37, 14, 14)                                                  # 8
        L([(80, 30), (90, 30), (84, 38), (91, 43), (88, 51), (79, 51)])                       # 3
        L([(110, 42), (122, 42), (121, 35), (114, 33), (109, 40), (111, 49), (121, 50)])      # e
    src = soft(digits)
    a, b = src[..., 3].astype(float), redraw(trace(src), (200, 150))
    assert np.abs(a - b).sum() / a.sum() < 0.22


def test_a_loop_that_is_almost_filled_in_is_still_a_loop():
    """The tiny 6 in his Chapter 10 export: its counter is a 2 pixel dip in the ink, never clear."""
    def six(d, u):
        d.ellipse((40 * u, 40 * u, 49 * u, 49 * u), outline=(0, 0, 0, 255), width=round(4 * u))
        d.line((41.5 * u, 45 * u, 43 * u, 28 * u), fill=(0, 0, 0, 255), width=round(3.4 * u))
    src = soft(six)
    assert src[43:46, 43:46, 3].min() > 25                                             # really is almost filled in
    got = trace(src)
    xs = [x for s in got for x, y in s["pts"] if y > 39]
    assert max(xs) - min(xs) > 3 and max(len(s["pts"]) for s in got) >= 5              # a ring, not a blot


def test_a_filled_in_loop_keeps_its_bulk():
    def blob(d, u):
        d.line((45 * u, 25 * u, 45 * u, 50 * u), fill=(0, 0, 0, 255), width=3 * u)
        d.ellipse((43 * u, 44 * u, 53 * u, 54 * u), fill=(0, 0, 0, 255))
    src = soft(blob)
    got = trace(src)
    assert max(s["w"] for s in got) > 7 and min(s["w"] for s in got) < 4.2
    a, b = src[..., 3].astype(float), redraw(got, (200, 150))
    assert np.abs(a - b).sum() / a.sum() < 0.28


def test_a_huge_picture_is_read_in_strips_not_all_at_once():
    import tracemalloc

    class Strips:                                   # 30 megapixels, drawn only as they are asked for
        shape = (5000, 6000, 4)

        def __getitem__(self, rows):
            a, b, _ = rows.indices(self.shape[0])
            px = np.zeros((b - a, 6000, 4), np.uint8)
            for y in range(a, b):
                if 100 <= y < 4900:
                    px[y - a, 3000:3012] = (200, 0, 0, 255)
            return px

    tracemalloc.start()
    got = trace(Strips())
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    assert len(got) == 1 and got[0]["c"] == "#c80000" and abs(got[0]["w"] - 12) < 1.5
    ys = [p[1] for p in got[0]["pts"]]
    assert min(ys) < 115 and max(ys) > 4885         # one stroke, not one for each strip
    assert peak < 60e6, f"{peak / 1e6:.0f} MB"
