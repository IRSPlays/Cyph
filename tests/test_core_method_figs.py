"""The figures beside a method lesson: Ember gives the facts, code works out every number and checks Ember's."""
from __future__ import annotations

import pytest

from cyph.core.method_figs import KINDS, clean_figure


def fig(kind, **kw):
    return clean_figure({"kind": kind, "title": "t", **kw})


def test_a_graph_is_sampled_from_the_expression_in_degrees():
    out, problems = fig("graph", fns=[{"id": "f", "expr": "3*sin(2*x)+1"}], x=[0, 360], unit="deg",
                        features=[{"id": "m", "type": "midline", "y": 1}, {"id": "p", "type": "point", "x": 45, "label": "peak"}])
    assert problems == []
    pts = dict((round(x), y) for x, y in out["fns"][0]["points"])
    assert pts[45] == pytest.approx(4) and pts[135] == pytest.approx(-2)
    assert out["features"][1]["y"] == pytest.approx(4)                     # code put the point on the curve
    assert set(out["parts"]) == {"f", "m", "p"}


def test_a_graph_it_cannot_read_is_named():
    out, problems = fig("graph", fns=[{"id": "f", "expr": "import os"}], x=[0, 10])
    assert out is None and problems == ['The graph "f" has an expression code can\'t read: "import os". Write it like 3*sin(2*x)+1.']


def test_the_cross_must_give_back_the_question():
    good, problems = fig("cross", expr="2x^2-5x-3", left=["2x", "x"], right=["+1", "-3"])
    assert problems == []
    assert good["products"] == ["2x × (−3) = −6x", "x × (+1) = +x"] and good["sum"] == "−6x + x = −5x ✓"
    bad, problems = fig("cross", expr="2x^2-5x-3", left=["2x", "x"], right=["-1", "+3"])
    assert bad is None and problems == ["The cross gives 2x² + 5x − 3, not 2x² − 5x − 3. Check the signs."]


def test_the_resultant_force_is_added_up_by_code():
    out, problems = fig("forces", body="2.0 kg", forces=[{"id": "p", "dir": 0, "size": 12, "label": "12 N"},
                                                        {"id": "f", "dir": 180, "size": 4, "label": "4.0 N"}],
                        resultant={"id": "r", "size": 9, "label": "9 N"})
    assert out["resultant"]["size"] == pytest.approx(8) and out["resultant"]["dir"] == pytest.approx(0)
    assert problems == ["The resultant force is 8 N, not 9 N."]


def test_each_hop_of_a_mole_route_is_checked():
    out, problems = fig("route", nodes=[{"id": "a", "value": 25, "unit": "g CaCO₃"}, {"id": "b", "value": 0.25, "unit": "mol CaCO₃", "op": "÷", "by": 100},
                                        {"id": "c", "value": 0.25, "unit": "mol CO₂", "op": "ratio", "by": "1:1"},
                                        {"id": "d", "value": 12, "unit": "g CO₂", "op": "×", "by": 44}])
    assert problems == ["The route goes wrong at d: 0.25 × 44 is 11, not 12."]


def test_an_energy_profile_works_out_its_own_enthalpy_change():
    out, problems = fig("energy", reactants={"label": "A + B", "level": 100}, products={"label": "C", "level": 40}, peak=160)
    assert out["dH"] == -60 and out["sign"] == "exothermic" and out["ea"] == 60 and problems == []


def test_probability_branches_must_add_to_one():
    out, problems = fig("tree", stages=[[{"label": "R", "p": "2/5"}, {"label": "B", "p": "2/5"}]])
    assert problems == ["The branches of stage 1 add up to 4/5, not 1."]
    out, problems = fig("tree", stages=[[{"label": "R", "p": "2/5"}, {"label": "B", "p": "3/5"}], [{"label": "R", "p": "1/4"}, {"label": "B", "p": "3/4"}]])
    assert problems == [] and out["outcomes"][0] == {"path": "R, R", "p": "1/10"}


def test_a_lens_works_out_where_the_image_is():
    out, problems = fig("rays", optic="convex lens", f=10, u=30, h=4)
    assert out["v"] == pytest.approx(15) and out["image_h"] == pytest.approx(-2) and out["image"] == "real, inverted, diminished"


def test_ions_go_to_the_right_electrode():
    out, problems = fig("electrolysis", electrolyte="CuSO₄(aq)", ions=[{"symbol": "Cu²⁺", "to": "anode"}, {"symbol": "SO₄²⁻", "to": "anode"}])
    assert out["ions"][0]["to"] == "cathode"
    assert problems == ["Cu²⁺ is positive, so it goes to the cathode."]


def test_a_triangles_angles_must_add_to_180():
    out, problems = fig("triangle", vertices=["A", "B", "C"], angles={"A": 50, "B": 60, "C": 80})
    assert problems == ["The angles add up to 190°, not 180°."]


def test_ember_drawings_keep_only_shapes_and_text():
    svg = ('<svg viewBox="0 0 100 100"><script>alert(1)</script><rect id="box" x="1" y="1" width="9" height="9" onclick="x()"/>'
           '<a href="http://x"><text id="t" x="5" y="5" style="fill:red">hi</text></a><image href="http://x/y.png"/></svg>')
    out, problems = fig("drawing", svg=svg)
    assert "script" not in out["svg"] and "onclick" not in out["svg"] and "href" not in out["svg"] and "style" not in out["svg"]
    assert '<rect id="box"' in out["svg"] and ">hi</text>" in out["svg"]
    assert set(out["parts"]) == {"box", "t"}


def test_an_unknown_kind_is_dropped_with_a_reason():
    out, problems = clean_figure({"kind": "hologram"})
    assert out is None and problems == ['"hologram" is not a figure kind. Use one of: ' + ", ".join(KINDS) + "."]


@pytest.mark.parametrize("kind,kw", [
    ("numberline", {"min": -5, "max": 5, "marks": [{"id": "a", "x": 2, "label": "2"}], "ranges": [{"id": "r", "from": 2, "to": 5, "open_from": True}]}),
    ("table", {"head": ["Test", "Result"], "rows": [["NaOH", "blue ppt"]], "highlight": [{"id": "h", "row": 0, "col": 1}]}),
    ("circuit", {"layout": "series", "parts": [{"id": "c", "kind": "cell", "label": "6 V"}, {"id": "r", "kind": "resistor", "label": "3 Ω"}]}),
    ("motion", {"graph": "v-t", "segments": [{"id": "s1", "t0": 0, "t1": 4, "v0": 0, "v1": 8}]}),
    ("wave", {"amplitude": 2, "wavelength": 4, "axis": "distance"}),
    ("dotcross", {"atoms": [{"id": "h1", "symbol": "H", "outer": 1}, {"id": "cl", "symbol": "Cl", "outer": 7}], "bonds": [{"a": "h1", "b": "cl", "shared": 1}]}),
    ("particles", {"states": ["solid", "liquid"], "change": "melting"}),
    ("source", {"label": "Source A", "provenance": "A cartoon published in Britain, 1938", "text": "…"}),
    ("peel", {"point": "P", "evidence": "E", "explain": "X", "link": "L"}),
    ("timeline", {"events": [{"id": "a", "when": "1942", "label": "Fall of Singapore"}, {"id": "b", "when": "1945", "label": "Japan surrenders"}]}),
    ("flow", {"nodes": [{"id": "a", "text": "Heat"}, {"id": "b", "text": "Evaporates"}], "loop": False}),
])
def test_every_kind_cleans_a_good_figure_without_complaint(kind, kw):
    out, problems = fig(kind, **kw)
    assert out is not None and problems == [] and out["kind"] == kind and out["parts"]


def test_tree_branches_keep_the_fraction_as_written_and_can_differ_after_each_pick():
    out, problems = fig("tree", stages=[[{"label": "R", "p": "3/5"}, {"label": "B", "p": "2/5"}],
                                        [[{"label": "R", "p": "2/4"}, {"label": "B", "p": "2/4"}], [{"label": "R", "p": "3/4"}, {"label": "B", "p": "1/4"}]]])
    assert problems == []
    assert out["stages"][1][0][0]["p"] == "2/4"
    assert [o["p"] for o in out["outcomes"]] == ["3/10", "3/10", "3/10", "1/10"]


def test_every_figure_kind_has_a_shape_line_for_ember():
    from cyph.core.method_figs import FIG_SHAPES, KINDS
    assert set(FIG_SHAPES) == set(KINDS)
    assert all(len(v) > 20 for v in FIG_SHAPES.values())
