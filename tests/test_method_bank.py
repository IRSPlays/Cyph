"""The test bank for "Show me the method": real-style questions from every subject, each scored on whether Ember's lesson was
right first time (no problems, a fitting recipe, the right answer), fixed on the repair round, or fell back."""
import json

from cyph.core.method_recipes import RECIPES
from tools import method_bank as mb

FORCES = next(r for r in RECIPES if r.id == "physics.forces")
ITEM = {"id": "phy-1", "subject": "Physics", "topic": "Dynamics", "q": "A 1200 kg car has a driving force of 3000 N and resistance of 600 N. Find its acceleration.",
        "marks": 3, "scheme": ["Resultant 3000 - 600 = 2400 N", "a = 2400/1200", "2 m/s^2"], "answer": r"2\ \text{m/s}^2",
        "recipes": ["physics.forces", "physics.formula"], "key": "2"}
GOOD = {"recipe": "physics.forces", "say": "Resultant first.", "lesson": FORCES.example["lesson"], "chips": ["Why?"]}
BROKEN = {"recipe": "physics.forces", "say": "x", "lesson": {"steps": [
    {"name": "One", "say": "Circle it.", "pen": [{"do": "mark", "on": "nope", "part": "3000"}]},
    {"name": "Two", "say": "Write it.", "pen": [{"do": "write", "id": "a", "text": "F = 2400"}]}]}}


class Scripted:
    def __init__(self, *replies):
        self.replies = list(replies)

    def generate(self, system, prompt, parts=()):
        r = self.replies.pop(0) if self.replies else "no"
        return r if isinstance(r, str) else json.dumps(r)


def test_a_clean_lesson_with_the_right_answer_is_right_first_time(tmp_path):
    [r] = mb.run(Scripted(GOOD), [ITEM], tmp_path)
    assert r["grade"] == "first" and r["calls"] == 1 and r["first_problems"] == [] and r["answer_ok"] and r["recipe_ok"]


def test_a_lesson_fixed_on_the_repair_round_is_counted_as_fixed(tmp_path):
    [r] = mb.run(Scripted(BROKEN, GOOD), [ITEM], tmp_path)
    assert r["grade"] == "fixed" and r["calls"] == 2 and r["first_problems"]


def test_falling_back_to_the_mark_scheme_is_a_fail(tmp_path):
    [r] = mb.run(Scripted("no", "no"), [ITEM], tmp_path)
    assert r["grade"] == "fail" and r["recipe"] == "scheme"


def test_a_wrong_answer_or_recipe_is_not_right_first_time(tmp_path):
    wrong = dict(ITEM, key="7.5")
    [r] = mb.run(Scripted(GOOD), [wrong], tmp_path)
    assert r["grade"] == "wrong" and not r["answer_ok"]
    other = dict(ITEM, recipes=["chem.mole"])
    [r] = mb.run(Scripted(GOOD), [other], tmp_path)
    assert r["grade"] == "wrong" and not r["recipe_ok"]


def test_the_answer_check_ignores_latex_and_spacing():
    les = {"steps": [{"name": "a", "say": "", "pen": [{"do": "write", "id": "a", "text": r"a = \frac{2400}{1200} = 2\ \text{m/s}^2", "math": True}]}],
           "answer": {"text": r"x = -\tfrac{3}{2}", "math": True}}
    assert mb.has_answer(les, "2 m/s^2") and mb.has_answer(les, "-3/2") and not mb.has_answer(les, "5")


def test_the_bank_covers_every_subject_and_its_recipes_exist():
    ids = {r.id for r in RECIPES}
    assert len(mb.BANK) >= 40
    assert {i["subject"] for i in mb.BANK} >= {"Math", "Amath", "Physics", "Chemistry", "English", "SS", "Geog"}
    assert all(set(i["recipes"]) <= ids for i in mb.BANK)
    assert len({i["id"] for i in mb.BANK}) == len(mb.BANK)


def test_the_report_escapes_what_ember_wrote(tmp_path):
    [r] = mb.run(Scripted(dict(GOOD, say="<script>x</script>")), [ITEM], tmp_path)
    page = mb.report([r])
    assert "<script>x" not in page and "&lt;script&gt;" in page and "1 of 1" in page


def test_no_bank_question_is_a_recipe_worked_example():
    import re
    n = lambda s: re.sub(r"\W", "", str(s).lower())[:40]  # noqa: E731
    seen = {n(r.example.get("question", "")) for r in RECIPES}
    assert not [i["id"] for i in mb.BANK if n(i["q"]) in seen]


def test_the_answer_check_reads_chemistry_and_bold_letters():
    les = {"steps": [{"name": "a", "say": "", "pen": []}], "answer": {"text": r"4\mathrm{Al} + 3\mathrm{O_2} \rightarrow 2\ce{Al2O3} \mathbf{v}", "math": True}}
    assert mb.has_answer(les, "4Al + 3O2") and mb.has_answer(les, "2Al2O3") and mb.has_answer(les, "v")
