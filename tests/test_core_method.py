"""Show me the method: the lesson Ember writes is checked here before the app ever sees it. Anything that would draw wrong is
dropped or sent back with a plain list of problems (spec: docs/superpowers/specs/2026-12-18-method-lesson-design.md)."""
from __future__ import annotations

from cyph.core.method import clean_method


def amplitude():
    return {"steps": [
        {"name": "Your function", "say": "Here's your function.",
         "pen": [{"do": "write", "id": "l1", "math": True, "tag": "your function", "text": "y = 3\\sin 2x + 1"}]},
        {"name": "Match the form", "say": "a is 3 and c is 1.",
         "pen": [{"do": "write", "id": "l2", "math": True, "text": "y = a\\sin bx + c"},
                 {"do": "link", "from": {"on": "l1", "part": "3"}, "to": {"on": "l2", "part": "a"}, "colour": 1},
                 {"do": "dim", "on": "l1", "part": "2x", "note": "not needed here"}]},
        {"name": "Read off |a|", "say": "The amplitude is 3.",
         "pen": [{"do": "write", "id": "l3", "math": True, "text": "\\text{amplitude} = |a| = 3"},
                 {"do": "mark", "on": "l1", "part": "3", "style": "circle", "colour": 1, "note": "a = 3"}]}],
        "figure": None, "answer": {"text": "3", "math": True}}


def test_a_good_lesson_comes_through_whole():
    out, problems = clean_method(amplitude())
    assert problems == []
    assert [s["name"] for s in out["steps"]] == ["Your function", "Match the form", "Read off |a|"]
    assert out["steps"][1]["pen"][1] == {"do": "link", "from": {"on": "l1", "part": "3"}, "to": {"on": "l2", "part": "a"}, "colour": 1}
    assert out["answer"] == {"text": "3", "math": True}


def test_a_mark_on_words_that_are_not_on_the_line_is_dropped_and_named():
    les = amplitude()
    les["steps"][2]["pen"][1]["part"] = "7"
    out, problems = clean_method(les)
    assert [p["do"] for p in out["steps"][2]["pen"]] == ["write"]
    assert problems == ['Step 3: the mark on line "l1" points at "7", which is not on that line.']


def test_a_mark_before_its_line_is_written_is_dropped():
    les = amplitude()
    les["steps"][0]["pen"].append({"do": "mark", "on": "l3", "part": "3", "style": "circle", "colour": 1})
    out, problems = clean_method(les)
    assert len(out["steps"][0]["pen"]) == 1
    assert problems == ['Step 1: the mark on line "l3" comes before that line is written.']


def test_a_maths_part_that_splits_a_group_is_dropped():
    les = amplitude()
    les["steps"][2]["pen"][1]["part"] = "\\sin 2"
    les["steps"][0]["pen"][0]["text"] = "y = 3\\sin{2x} + 1"
    les["steps"][2]["pen"][1]["part"] = "\\sin{2"
    out, problems = clean_method(les)
    assert problems == ['Step 3: the mark on line "l1" points at "\\sin{2", which cuts a {…} group in half.']


def test_too_many_or_too_few_steps():
    les = amplitude()
    les["steps"] = les["steps"][:1]
    out, problems = clean_method(les)
    assert out is None and problems == ["A lesson needs 2 to 5 steps; this one has 1."]
    les = amplitude()
    les["steps"] = les["steps"] * 2
    out, problems = clean_method(les)
    assert len(out["steps"]) == 5 and "A lesson needs 2 to 5 steps; this one has 6." in problems


def test_two_lines_with_one_id_keep_the_first():
    les = amplitude()
    les["steps"][2]["pen"][0]["id"] = "l1"
    out, problems = clean_method(les)
    assert [p["do"] for p in out["steps"][2]["pen"]] == ["mark"]
    assert problems == ['Step 3: line id "l1" is used twice; give every written line its own id.']


def test_unknown_actions_styles_and_colours_are_made_safe():
    les = amplitude()
    les["steps"][0]["pen"].append({"do": "explode"})
    les["steps"][2]["pen"][1].update(style="sparkle", colour=9)
    out, problems = clean_method(les)
    assert len(out["steps"][0]["pen"]) == 1
    assert out["steps"][2]["pen"][1]["style"] == "underline" and out["steps"][2]["pen"][1]["colour"] == 1
    assert problems == ['Step 1: "explode" is not a pen action (use write, mark, link, dim or show).']


def test_text_is_cut_to_size_and_a_step_needs_words():
    les = amplitude()
    les["steps"][0]["say"] = "x " * 400
    les["steps"][1]["say"] = ""
    out, problems = clean_method(les)
    assert len(out["steps"][0]["say"]) <= 320
    assert problems == ["Step 2 has nothing for Cyph to say."]


def test_no_lesson_at_all_is_fine():
    assert clean_method(None) == (None, [])


def test_the_figure_is_checked_and_show_must_name_one_of_its_parts():
    les = amplitude()
    les["figure"] = {"kind": "forces", "forces": [{"id": "p", "dir": 0, "size": 12}, {"id": "f", "dir": 180, "size": 4}],
                     "resultant": {"id": "r", "size": 9}}
    les["steps"][0]["pen"] += [{"do": "show", "fig": "p"}, {"do": "show", "fig": "wheel"}]
    out, problems = clean_method(les)
    assert out["figure"]["resultant"]["size"] == 8
    assert out["steps"][0]["pen"][1:] == [{"do": "show", "fig": "p"}]
    assert problems == ["The resultant force is 8 N, not 9 N.", 'Step 1: "wheel" is not a part of the figure (its parts are p, f, r).']


def test_show_with_no_figure_is_dropped():
    les = amplitude()
    les["steps"][0]["pen"].append({"do": "show", "fig": "p"})
    out, problems = clean_method(les)
    assert len(out["steps"][0]["pen"]) == 1 and problems == ['Step 1: "show" needs a figure, and this lesson has none.']
