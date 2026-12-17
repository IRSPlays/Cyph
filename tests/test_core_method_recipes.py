"""The recipe book: one playbook per kind of question, each with a worked example Ember copies the shape of."""
from __future__ import annotations

import json
import pathlib

import pytest

from cyph.core.method import clean_method
from cyph.core.method_recipes import RECIPES, candidates, recipe_text, subject_key

SYLLABUS = json.loads((pathlib.Path(__file__).parents[1] / "cyph" / "core" / "syllabus.json").read_text(encoding="utf8"))


@pytest.mark.parametrize("r", RECIPES, ids=lambda r: r.id)
def test_every_worked_example_passes_the_checker_untouched(r):
    out, problems = clean_method(r.example["lesson"])
    assert problems == []
    assert (out["figure"] or {}).get("kind") == r.figure
    assert out["answer"] is not None


def test_recipe_ids_are_unique():
    ids = [r.id for r in RECIPES]
    assert len(ids) == len(set(ids))


@pytest.mark.parametrize("subject", ["math", "amath", "physics", "chemistry", "english", "ss", "geog"])
def test_every_syllabus_topic_has_a_recipe(subject):
    mine = [r for r in RECIPES if subject in r.subjects]
    missing = [t["name"] for t in SYLLABUS[subject] if not any(any(tp in t["name"].lower() for tp in r.topics) for r in mine)]
    assert missing == []


@pytest.mark.parametrize("subject,topic,question,first", [
    ("A-Math", "Trigonometric functions and identities", "Find the amplitude of y = 3 sin 2x + 1.", "amath.trig-graph"),
    ("Chemistry", "Chemical calculations (mole concept)", "Calculate the mass of carbon dioxide produced when 25 g of CaCO3 is heated.", "chem.mole"),
    ("Physics", "Dynamics", "A 2.0 kg box is pulled with 12 N against 4.0 N of friction. Find its acceleration.", "physics.forces"),
    ("English", "Narrative comprehension", "What impression do you get of the old house? (2 marks)", "english.impression"),
    ("E-Math", "Quadratic equations and functions", "Solve 2x² − 5x − 3 = 0.", "math.cross"),
    ("A-Math", "Differentiation and its applications", "Differentiate y = (3x² + 1)⁵ with respect to x.", "amath.differentiate"),
    ("Physics", "D.C. circuits", "Find the current through the 4 Ω resistor.", "physics.circuits"),
    ("Social Studies", "Source-based skills", "How reliable is Source B?", "hum.reliability"),
])
def test_the_right_recipe_comes_first(subject, topic, question, first):
    got = candidates(subject, topic, question)
    assert got[0].id == first
    assert 1 <= len(got) <= 4


def test_a_question_nothing_matches_still_gets_its_subjects_general_recipe():
    got = candidates("Physics", "", "Hmm?")
    assert got and all("physics" in r.subjects for r in got) and any(r.general for r in got)


def test_subject_names_as_he_writes_them():
    assert [subject_key(s) for s in ("A-Math", "Additional Mathematics", "E Math", "Mathematics", "Chem", "Physics", "English Language", "Social Studies", "Geography", "History")] == \
        ["amath", "amath", "math", "math", "chemistry", "physics", "english", "ss", "geog", "history"]


def test_recipe_text_carries_the_example_as_json():
    r = candidates("A-Math", "Trigonometric functions and identities", "amplitude of y = 2 cos x")[0]
    text = recipe_text(r)
    assert r.id in text and r.steps in text and r.slip in text
    assert json.dumps(r.example["lesson"], ensure_ascii=False) in text


def test_the_app_has_every_worked_example_as_the_checker_cleans_it():
    """The iPad player is tested on exactly these lessons; run `python tools/method_examples.py` after changing a recipe."""
    from pathlib import Path
    from tools.method_examples import build
    saved = json.loads((Path(__file__).parent.parent / "app/src/ipad/study/method/examples.json").read_text(encoding="utf-8"))
    assert saved == build()
