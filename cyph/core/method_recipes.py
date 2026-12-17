"""The recipe book for "Show me the method": one playbook per kind of question.

Ember never has to invent how to teach a kind of question. The question's subject and topic narrow the book to a few
recipes; the prompt carries only those, each with when it applies, the usual steps, the figure to use, what the mark
scheme rewards, the usual slip, and a worked example in the exact lesson format. A test runs every example through the
lesson checker, so the shape Ember copies is always one the app can play.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Recipe:
    id: str
    subjects: tuple[str, ...]
    topics: tuple[str, ...]          # lower-case pieces of syllabus topic names
    cues: str                        # a regex over the question text
    when: str
    steps: str
    figure: str | None
    marks: str
    slip: str
    example: dict = field(compare=False)
    general: bool = False            # the subject's catch-all when nothing else fits


RECIPES: list[Recipe] = []


def R(**kw) -> None:
    kw["subjects"], kw["topics"] = tuple(kw["subjects"]), tuple(kw.get("topics", ()))
    RECIPES.append(Recipe(**kw))


# ------------------------------------------------------------------------------------------- the pen, written short

def W(i, text, tag=""):
    return {"do": "write", "id": i, "math": True, "text": text, **({"tag": tag} if tag else {})}


def T(i, text, tag=""):
    return {"do": "write", "id": i, "math": False, "text": text, **({"tag": tag} if tag else {})}


def M(on, part, colour=1, note="", style="circle"):
    return {"do": "mark", "on": on, "part": part, "style": style, "colour": colour, **({"note": note} if note else {})}


def U(on, part, colour=1, note=""):
    return M(on, part, colour, note, "underline")


def B(on, part, colour=1, note=""):
    return M(on, part, colour, note, "box")


def L(a, ap, b, bp, colour=1):
    return {"do": "link", "from": {"on": a, "part": ap}, "to": {"on": b, "part": bp}, "colour": colour}


def D(on, part, note=""):
    return {"do": "dim", "on": on, "part": part, **({"note": note} if note else {})}


def S(*figs):
    return [{"do": "show", "fig": f} for f in figs]


def step(name, say, *pen):
    flat = []
    for p in pen:
        flat += p if isinstance(p, list) else [p]
    return {"name": name, "say": say, "pen": flat}


def ex(question, steps, answer, figure=None, math=True):
    return {"question": question, "lesson": {"steps": steps, "figure": figure, "answer": {"text": answer, "math": math}}}


# =========================================================================================== E-Math

R(id="math.cross", subjects=["math", "amath"], cues=r"factoris|solve|=\s*0",
  topics=["quadratic equations and functions", "quadratic functions and equations", "algebraic manipulation", "polynomials"],
  when="Solve or factorise a quadratic that factorises with whole numbers.",
  steps="Split the x² term and the constant (cross method) -> check the diagonals give the middle term -> read the brackets along the rows -> set each bracket to zero.",
  figure="cross", marks="Correct factors (M1), both roots (A1 each).", slip="Getting the signs of the constants the wrong way round; the cross check catches it.",
  example=ex("Solve 3x² + 5x − 2 = 0.", [
      step("Split the ends", "Cross method. Split 3x squared into 3x and x, and minus 2 into minus 1 and plus 2.",
           W("q", "3x^2 + 5x - 2 = 0", "your equation"), M("q", "3x^2", 1, "3x · x"), M("q", "- 2", 2, "(−1)(+2)"), S("split")),
      step("Check the middle", "Multiply along the diagonals: 3x times 2 is 6x, x times minus 1 is minus x. 6x minus x is 5x, so the split works.",
           S("cross"), U("q", "5x", 3, "6x − x ✓")),
      step("Factorise and solve", "Read each bracket along a row, then set each bracket to zero.",
           W("f", "(3x - 1)(x + 2) = 0", "read along the rows"), S("factors"), W("x", r"x = \tfrac{1}{3} \quad\text{or}\quad x = -2"))],
      r"x = \tfrac{1}{3}\ \text{or}\ x = -2",
      {"kind": "cross", "title": "Cross method", "expr": "3x^2+5x-2", "left": ["3x", "x"], "right": ["-1", "+2"]}))

R(id="math.quadratic-formula", subjects=["math", "amath"], cues=r"formula|decimal place|d\.p\.|significant|s\.f\.|complet\w* the square",
  topics=["quadratic equations and functions", "quadratic functions and equations"],
  when="Solve a quadratic that does not factorise, or when the answer is asked to decimal places or significant figures.",
  steps="Name a, b and c with their signs -> substitute into the formula with brackets round negatives -> simplify under the root -> give both roots to the accuracy asked.",
  figure="graph", marks="Correct substitution (M1), each root to the accuracy asked (A1 each).", slip="Dropping the sign of b, or writing −4² instead of (−4)².",
  example=ex("Solve x² − 4x − 7 = 0, giving your answers to 2 decimal places.", [
      step("Name a, b and c", "It won't factorise nicely, so use the formula. Read a, b and c off the equation, signs included.",
           W("q", "x^2 - 4x - 7 = 0", "your equation"), M("q", "x^2", 1, "a = 1"), M("q", "- 4x", 2, "b = −4"), M("q", "- 7", 3, "c = −7"), S("f")),
      step("Into the formula", "Put them into the formula from your notes. Brackets around the negatives so the signs survive.",
           W("r", r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}", "from your notes"), W("s", r"x = \frac{4 \pm \sqrt{(-4)^2 - 4(1)(-7)}}{2(1)}"),
           M("s", "4", 2, "−b = 4")),
      step("Work it out", "Under the root is 16 plus 28, which is 44. Then do the plus and the minus separately.",
           W("d", r"x = \frac{4 \pm \sqrt{44}}{2}"), U("d", r"\sqrt{44}", 2, "16 + 28"),
           W("x", r"x = 5.32 \quad\text{or}\quad x = -1.32", "2 d.p."), S("r1", "r2"))],
      r"x = 5.32\ \text{or}\ x = -1.32",
      {"kind": "graph", "title": "y = x² − 4x − 7", "fns": [{"id": "f", "expr": "x^2-4*x-7"}], "x": [-3, 7],
       "features": [{"id": "r1", "type": "point", "x": -1.317, "label": "−1.32"}, {"id": "r2", "type": "point", "x": 5.317, "label": "5.32"}]}))

R(id="math.graph-features", subjects=["math", "amath"], cues=r"turning point|maximum|minimum|intercept|sketch|line of symmetry|vertex",
  topics=["graphs of functions", "quadratic equations and functions", "quadratic functions and equations"],
  when="Read a feature off a function: turning point, intercepts, line of symmetry, or sketch it.",
  steps="Line the function up with the form in his notes -> read the values off -> show them on the graph -> say max or min and why.",
  figure="graph", marks="Correct coordinates (B1 each), shape and labelled points on a sketch.", slip="Reading (x − 2) as h = −2 instead of h = 2.",
  example=ex("State the coordinates of the turning point of y = (x − 2)² − 9.", [
      step("Match the form", "This is completed-square form. Line it up with the form in your notes.",
           W("y", "y = (x - 2)^2 - 9", "your function"), W("g", "y = (x - h)^2 + k", "from your notes"),
           L("y", "2", "g", "h", 1), L("y", "- 9", "g", "+ k", 2), S("f")),
      step("Read it off", "So h is 2 and k is minus 9. The turning point is 2, minus 9.",
           W("t", r"\text{turning point} = (h,\ k) = (2,\ -9)"), S("tp")),
      step("Max or min?", "The squared bracket is never negative, so the curve opens upwards and the turning point is a minimum.",
           M("y", "^2", 3, "never negative"), W("m", r"\text{opens up} \Rightarrow \text{minimum point}"))],
      r"(2,\ -9)\ \text{(minimum)}",
      {"kind": "graph", "title": "y = (x − 2)² − 9", "fns": [{"id": "f", "expr": "(x-2)^2-9"}], "x": [-2, 6],
       "features": [{"id": "tp", "type": "point", "x": 2, "label": "(2, −9)"}]}))

R(id="math.inequality", subjects=["math", "amath"], cues=r"inequalit|[<>≤≥]|\\l(e|eq)|\\g(e|eq)|range of values",
  topics=["inequalities", "equations and inequalities"],
  when="Solve a linear inequality and show it on a number line.",
  steps="Collect the x terms -> divide, flipping the sign if dividing by a negative -> show the answer on a number line (filled dot for ≤ or ≥, open for < or >).",
  figure="numberline", marks="Correct inequality (A1), correct dots and direction on the line (B1).", slip="Forgetting to flip the sign when dividing by a negative.",
  example=ex("Solve 5 − 2x ≥ 11 and show it on a number line.", [
      step("Collect x", "Take 5 from both sides, so minus 2x is at least 6.",
           W("a", r"5 - 2x \geq 11", "your inequality"), W("b", r"-2x \geq 6"), M("b", "6", 1, "11 − 5")),
      step("Divide by −2", "Divide both sides by minus 2. Dividing by a negative flips the sign.",
           W("c", r"x \leq -3"), B("c", r"\leq", 2, "sign flips")),
      step("On the number line", "x is minus 3 or less: a filled dot at minus 3, because it can equal it, and an arrow to the left.",
           S("m", "r"))],
      r"x \leq -3",
      {"kind": "numberline", "title": "x ≤ −3", "min": -6, "max": 2, "marks": [{"id": "m", "x": -3, "label": "−3"}], "ranges": [{"id": "r", "to": -3}]}))

R(id="math.simultaneous", subjects=["math", "amath"], cues=r"simultaneous|solve.*\band\b|intersect",
  topics=["linear and simultaneous equations", "simultaneous equations"],
  when="Solve two equations together (linear pair, or a line and a curve in A-Math).",
  steps="Line them up and pick elimination or substitution (line and curve: make one letter the subject of the line) -> remove one letter -> solve -> substitute back for the other.",
  figure=None, marks="Eliminating or substituting correctly (M1), each value (A1), paired answers for a line and a curve.",
  slip="Substituting back into the wrong equation, or not pairing x and y values.",
  example=ex("Solve 2x + y = 7 and x − y = 2.", [
      step("Line them up", "The y terms are plus y and minus y, so adding the equations gets rid of y.",
           W("e1", "2x + y = 7", "equation 1"), W("e2", "x - y = 2", "equation 2"), M("e1", "+ y", 1, "opposite signs"), M("e2", "- y", 1)),
      step("Add them", "Add left to left and right to right: 3x equals 9, so x is 3.",
           W("s", "3x = 9"), W("x", "x = 3")),
      step("Back-substitute", "Put x equals 3 back into equation 1 to find y.",
           W("b", "2(3) + y = 7"), L("x", "3", "b", "3", 2), W("y", "y = 1"))],
      r"x = 3,\ y = 1"))

R(id="math.algebra", subjects=["math", "amath"], cues=r"subject|expand|simplif|express|factorise completely|in terms of", general=True,
  topics=["algebraic manipulation and formulae", "numbers and the four operations"],
  when="Rearrange, expand, simplify or factorise an expression; also the catch-all for any algebra.",
  steps="Say what the target is -> undo one layer at a time, doing the same to both sides -> finish with the target alone or the expression fully simplified.",
  figure=None, marks="Each correct layer undone (M1), final form (A1).", slip="Doing an operation to one term instead of the whole side.",
  example=ex("Make r the subject of V = ⅓πr²h.", [
      step("Get r² alone", "Undo what's around r squared, one layer at a time. First times both sides by 3 to clear the third.",
           W("v", r"V = \frac{1}{3}\pi r^2 h", "your formula"), B("v", "r^2", 1, "target"), W("a", r"3V = \pi r^2 h"), M("a", "3V", 2, "× 3 both sides")),
      step("Divide", "Then divide both sides by pi h.", W("b", r"r^2 = \frac{3V}{\pi h}")),
      step("Square root", "The last layer is the square, so square-root both sides.",
           W("c", r"r = \sqrt{\frac{3V}{\pi h}}"), U("c", r"\sqrt{\frac{3V}{\pi h}}", 3, "undo the square"))],
      r"r = \sqrt{\frac{3V}{\pi h}}"))

R(id="math.indices", subjects=["math"], cues=r"indices|index|standard form|power|\^|simplify",
  topics=["indices and standard form"],
  when="Simplify with the laws of indices, or work in standard form.",
  steps="Deal with brackets first (power hits everything inside) -> multiply numbers, add powers of the same base -> write the simplest form (standard form: A × 10ⁿ with 1 ≤ A < 10).",
  figure=None, marks="Each law used correctly (M1), simplified answer (A1).", slip="Multiplying the powers when the bases are multiplied (they add).",
  example=ex("Simplify (2x³)² × 3x⁻⁴.", [
      step("Bracket first", "The power outside the bracket hits everything inside: 2 squared is 4, and x cubed squared is x to the 6.",
           W("a", r"(2x^3)^2 \times 3x^{-4}", "your expression"), M("a", "(2x^3)^2", 1, "square both"), W("b", r"4x^6 \times 3x^{-4}")),
      step("Multiply: add powers", "Numbers multiply, 4 times 3 is 12. Same base, so add the powers: 6 plus minus 4 is 2.",
           W("r", r"a^m \times a^n = a^{m+n}", "from your notes"), W("c", r"12x^{6 + (-4)} = 12x^2"), U("c", "12", 2, "4 × 3"))],
      "12x^2"))

R(id="math.word-problem", subjects=["math"], cues=r"%|percent|ratio|speed|rate|interest|discount|profit|loss|km/h|share",
  topics=["percentage", "ratio and proportion", "rate and speed", "numbers and the four operations"],
  when="A word problem: percentages, ratio, rate, speed, money.",
  steps="Say in words what each number in the question is -> name the unknown and write one equation -> solve and answer the question in its units.",
  figure="flow", marks="Correct equation or method (M1), answer with units (A1).", slip="Taking the percentage of the wrong amount (the new price, not the original).",
  example=ex("A shirt costs $45 after a 25% discount. Find the original price.", [
      step("What $45 is", "A 25 percent discount means you pay 75 percent of the original price. So 45 dollars is 75 percent of it.",
           T("a", "price paid = 75% of the original", "after a 25% discount"), M("a", "75%", 1, "100% − 25%"), S("a")),
      step("Set it up", "Call the original price P. 0.75 times P is 45.", W("b", r"0.75 \times P = 45"), S("b")),
      step("Solve", "Divide both sides by 0.75. The original price was 60 dollars.", W("c", r"P = \frac{45}{0.75} = 60"), B("c", "60", 2))],
      "$60", {"kind": "flow", "title": "What happened to the price", "nodes": [{"id": "a", "text": "Original price P"}, {"id": "b", "text": "$45 paid", "via": "× 0.75 (pay 75%)"}]},
      math=False))

CIRCLE_SVG = ('<svg viewBox="0 0 300 260"><circle id="circ" cx="150" cy="130" r="100" fill="none" stroke="#93a284" stroke-width="2"/>'
              '<polyline id="atC" points="63,180 150,30 237,180" fill="none" stroke="#d9984a" stroke-width="2"/>'
              '<polyline id="atO" points="63,180 150,130 237,180" fill="none" stroke="#86c7e3" stroke-width="2"/>'
              '<text x="45" y="195" fill="#e6efd8">A</text><text x="243" y="195" fill="#e6efd8">B</text>'
              '<text x="145" y="22" fill="#e6efd8">C</text><text x="156" y="128" fill="#e6efd8">O</text></svg>')

R(id="math.geometry-reasons", subjects=["math"], cues=r"angle|circle|tangent|chord|polygon|parallel|reason|interior|exterior",
  topics=["angles, triangles and polygons", "properties of circles", "congruence and similarity"],
  when="Find an angle using angle facts or circle properties, giving reasons.",
  steps="Spot which fact links the angles (same arc, parallel lines, isosceles, polygon sum) -> write the rule -> work it out and write the reason in words.",
  figure="drawing", marks="Correct angle (A1) with the correct reason in words (B1); no reason, no mark.",
  slip="Leaving out the reason, or using a circle property on an angle that doesn't stand on the same arc.",
  example=ex("O is the centre of the circle. Angle ACB = 35°. Find angle AOB.", [
      step("Same arc", "Both angles open onto the same arc, AB. One sits at the circumference, one at the centre.",
           T("s", "∠ACB and ∠AOB both stand on arc AB"), U("s", "arc AB", 1), S("circ", "atC", "atO")),
      step("The rule", "From your notes: the angle at the centre is twice the angle at the circumference.",
           W("r", r"\angle AOB = 2 \times \angle ACB", "∠ at centre = 2 × ∠ at circumference")),
      step("Work it out", "So it's 2 times 35, which is 70 degrees. Write the reason in words for the mark.",
           W("w", r"\angle AOB = 2 \times 35^\circ = 70^\circ"), M("w", r"70^\circ", 2),
           T("why", "(∠ at centre = 2 × ∠ at circumference)", "the reason earns a mark"))],
      r"70^\circ", {"kind": "drawing", "title": "Circle, centre O", "svg": CIRCLE_SVG}))

R(id="math.trig", subjects=["math"], cues=r"\bsin|\bcos|\btan|right.angled|hypotenuse|pythagoras|elevation|depression|sine rule|cosine rule",
  topics=["pythagoras and trigonometry"],
  when="Find a side or angle in a triangle with Pythagoras, SOH CAH TOA, or the sine or cosine rule.",
  steps="Label the sides from the angle you know (opposite, adjacent, hypotenuse) -> pick the ratio or rule that uses what you have -> substitute, solve, round to 3 s.f.",
  figure="triangle", marks="Correct ratio or rule (M1), answer to 3 s.f. with units (A1).", slip="Labelling sides from the wrong angle, or the calculator in radians.",
  example=ex("Triangle ABC has a right angle at B. AB = 8 cm and angle A = 35°. Find BC.", [
      step("Label the sides", "Stand at angle A. BC is across from it, so it's the opposite. AB touches it, so it's the adjacent.",
           S("A", "AB", "BC"), T("l", "from angle A: BC is opposite, AB is adjacent"), M("l", "opposite", 1), M("l", "adjacent", 2)),
      step("Pick the ratio", "Opposite and adjacent together means TOA, the tan ratio.",
           W("r", r"\tan A = \frac{\text{opp}}{\text{adj}}", "TOA")),
      step("Solve", "Multiply both sides by 8. BC is 5.60 centimetres, to 3 significant figures.",
           W("s", r"\tan 35^\circ = \frac{BC}{8}"), W("a", r"BC = 8\tan 35^\circ = 5.60\ \text{cm}"), U("a", r"5.60\ \text{cm}", 3, "3 s.f."))],
      r"BC = 5.60\ \text{cm}",
      {"kind": "triangle", "title": "Triangle ABC", "vertices": ["A", "B", "C"], "angles": {"A": 35, "B": 90}, "sides": {"AB": "8 cm", "BC": "?"}}))

R(id="math.similarity", subjects=["math"], cues=r"similar|scale factor|enlargement|ratio of.*(area|volume)",
  topics=["congruence and similarity"],
  when="Find a length, area or volume in similar shapes.",
  steps="Match the corresponding sides -> work out the scale factor, big over small -> apply it (k for lengths, k² for areas, k³ for volumes).",
  figure="table", marks="Correct scale factor (M1), answer (A1).", slip="Using k instead of k² for areas.",
  example=ex("Two triangles are similar. Sides of 4 cm and 10 cm in the small one match 6 cm and x cm in the big one. Find x.", [
      step("Match the sides", "Pair up the sides that sit in the same position. 4 matches 6, and 10 matches x.",
           S("row1", "row2"), T("m", "4 cm ↔ 6 cm  and  10 cm ↔ x", "matching sides")),
      step("Scale factor", "Big over small gives the scale factor: 6 over 4 is 1.5.", W("k", r"k = \frac{6}{4} = 1.5")),
      step("Apply it", "Every big side is 1.5 times its small side, so x is 15 centimetres.",
           W("x", r"x = 10 \times 1.5 = 15\ \text{cm}"), S("x"), M("x", "15", 2))],
      r"x = 15\ \text{cm}",
      {"kind": "table", "title": "Matching sides", "head": ["Small triangle", "Big triangle"], "rows": [["4 cm", "6 cm"], ["10 cm", "x"]],
       "highlight": [{"id": "x", "row": 1, "col": 1}]}))

R(id="math.mensuration", subjects=["math"], cues=r"area|volume|surface|perimeter|cylinder|cone|sphere|prism|pyramid|sector|arc length|radian",
  topics=["mensuration"],
  when="Find an area, volume, surface area, arc length or sector area.",
  steps="Write the formula from his notes -> substitute with brackets, saying which number is which -> answer to 3 s.f. with the right unit.",
  figure=None, marks="Correct formula and substitution (M1), answer with units (A1).", slip="Using the diameter as the radius, or square units for a volume.",
  example=ex("Find the volume of a cylinder of radius 3 cm and height 10 cm.", [
      step("The formula", "Volume of a cylinder: pi r squared h.", W("f", r"V = \pi r^2 h", "from your notes")),
      step("Substitute", "Radius is 3 and height is 10. Brackets keep the squaring on the radius only.",
           W("s", r"V = \pi (3)^2 (10)"), M("s", "(3)^2", 1, "r = 3"), M("s", "(10)", 2, "h = 10")),
      step("Answer with units", "That's 90 pi, which is 283 cubic centimetres to 3 significant figures.",
           W("a", r"V = 90\pi = 283\ \text{cm}^3"), U("a", r"\text{cm}^3", 3, "volume → cubed"))],
      r"283\ \text{cm}^3"))

R(id="math.coord", subjects=["math", "amath"], cues=r"gradient|equation of the line|midpoint|distance|perpendicular|parallel|\(\s*-?\d+\s*,",
  topics=["coordinate geometry"],
  when="Gradient, length, midpoint or equation of a line from points.",
  steps="Write the formula -> substitute the two points -> use y − y₁ = m(x − x₁) or the formula asked -> tidy into the form asked.",
  figure="graph", marks="Gradient (B1), equation (M1 A1).", slip="Mixing the order of the points (y₂ − y₁ over x₁ − x₂).",
  example=ex("Find the equation of the line through (1, 3) and (4, 9).", [
      step("Gradient", "Rise over run between the two points: 9 minus 3 over 4 minus 1, which is 2.",
           W("g", r"m = \frac{y_2 - y_1}{x_2 - x_1}", "from your notes"), W("s", r"m = \frac{9 - 3}{4 - 1} = 2"), S("P", "Q")),
      step("Line through a point", "Use the point 1, 3 with gradient 2.", W("e", r"y - 3 = 2(x - 1)"), L("s", "2", "e", "2", 1)),
      step("Tidy up", "Expand and add 3 to both sides: y equals 2x plus 1.", W("y", "y = 2x + 1"), S("l"))],
      "y = 2x + 1",
      {"kind": "graph", "title": "The line through both points", "fns": [{"id": "l", "expr": "2*x+1"}], "x": [-1, 5],
       "features": [{"id": "P", "type": "point", "x": 1, "label": "(1, 3)"}, {"id": "Q", "type": "point", "x": 4, "label": "(4, 9)"}]}))

R(id="math.probability", subjects=["math"], cues=r"probabilit|chance|random|without replacement|at random|tree",
  topics=["probability"],
  when="Probability of combined events, with or without replacement.",
  steps="First pick on the tree -> second pick (without replacement: one fewer in the bag) -> multiply along a branch, add across branches.",
  figure="tree", marks="Correct branch probabilities (B1), multiply along (M1), answer as a fraction in lowest terms (A1).",
  slip="Keeping the same denominator for the second pick when it is not replaced.",
  example=ex("A bag has 3 red and 2 blue balls. Two are taken without replacement. Find P(both red).", [
      step("First pick", "3 of the 5 balls are red, so the first pick is red with probability 3 fifths.",
           S("stage1"), W("a", r"P(\text{1st red}) = \frac{3}{5}")),
      step("Second pick", "It isn't put back, so now there are 4 balls and only 2 are red.",
           S("stage2"), W("b", r"P(\text{2nd red} \mid \text{1st red}) = \frac{2}{4}"), M("b", r"\frac{2}{4}", 2, "one red gone")),
      step("Multiply along", "Along a branch you multiply: 3 fifths times 2 quarters is 3 tenths.",
           W("c", r"P(RR) = \frac{3}{5} \times \frac{2}{4} = \frac{3}{10}"), S("outcomes"), B("c", r"\frac{3}{10}", 3))],
      r"\frac{3}{10}",
      {"kind": "tree", "title": "Two picks, no replacement",
       "stages": [[{"label": "R", "p": "3/5"}, {"label": "B", "p": "2/5"}],
                  [[{"label": "R", "p": "2/4"}, {"label": "B", "p": "2/4"}], [{"label": "R", "p": "3/4"}, {"label": "B", "p": "1/4"}]]]}))

R(id="math.statistics", subjects=["math"], cues=r"mean|median|mode|frequency|quartile|standard deviation|cumulative|box.and.whisker",
  topics=["statistics"],
  when="Mean, median, quartiles or standard deviation from a list or frequency table.",
  steps="Add the column you need (fx, or cumulative frequency) -> total it -> apply the formula from his notes.",
  figure="table", marks="Σfx and Σf (M1), answer (A1).", slip="Dividing by the number of rows instead of the total frequency.",
  example=ex("Scores 1, 2, 3 have frequencies 4, 5, 1. Find the mean.", [
      step("Add an fx column", "Multiply each score by how often it happens. That's the fx column.",
           S("row1", "row2", "row3"), W("r", r"\text{mean} = \frac{\sum fx}{\sum f}", "from your notes")),
      step("Total both", "Add up the frequencies, 10, and the fx column, 17.", S("row4", "n", "sum"), W("t", r"\sum f = 10, \quad \sum fx = 17")),
      step("Divide", "Total of fx over total frequency: 17 over 10 is 1.7.", W("m", r"\text{mean} = \frac{17}{10} = 1.7"), M("m", "1.7", 2))],
      "1.7",
      {"kind": "table", "title": "Frequency table", "head": ["Score x", "Frequency f", "fx"],
       "rows": [["1", "4", "4"], ["2", "5", "10"], ["3", "1", "3"], ["Total", "10", "17"]],
       "highlight": [{"id": "n", "row": 3, "col": 1}, {"id": "sum", "row": 3, "col": 2}]}))

BEARING_SVG = ('<svg viewBox="0 0 300 220"><line id="nA" x1="80" y1="170" x2="80" y2="60" stroke="#93a284" stroke-width="2"/>'
               '<line id="ab" x1="80" y1="170" x2="218" y2="90" stroke="#d9984a" stroke-width="2.5"/>'
               '<line id="nB" x1="218" y1="90" x2="218" y2="10" stroke="#93a284" stroke-width="2"/>'
               '<path id="angA" d="M80 130 A40 40 0 0 1 115 150" fill="none" stroke="#86c7e3" stroke-width="2"/>'
               '<path id="angB" d="M218 60 A30 30 0 1 1 192 105" fill="none" stroke="#f08a73" stroke-width="2"/>'
               '<text x="66" y="188" fill="#e6efd8">A</text><text x="226" y="100" fill="#e6efd8">B</text>'
               '<text x="74" y="52" fill="#e6efd8">N</text><text x="212" y="8" fill="#e6efd8">N</text></svg>')

R(id="math.diagram", subjects=["math"], cues=r"bearing|vector|venn|\bset\b|overrightarrow|column vector|\\cap|\\cup|∩|∪",
  topics=["bearings", "vectors in two dimensions", "set language and notation"],
  when="Bearings, vectors or sets: questions that need a diagram drawn for them.",
  steps="Draw what the question describes (north lines, vector arrows or a Venn diagram) -> mark the known values -> use the rule that links them.",
  figure="drawing", marks="Correct use of the diagram (M1), answer in the form asked (three-figure bearing, column vector, set notation) (A1).",
  slip="Measuring a bearing anticlockwise or from the wrong point.",
  example=ex("The bearing of B from A is 060°. Find the bearing of A from B.", [
      step("North lines", "Bearings are measured clockwise from north. At A, the line to B is 60 degrees round from north.",
           S("nA", "ab", "angA"), T("a", "bearing of B from A = 060°"), U("a", "060°", 1)),
      step("Turn around", "Going back from B to A is the opposite direction, which is half a turn: add 180 degrees.",
           S("nB", "angB"), T("b", "from B, A is in exactly the opposite direction")),
      step("Add 180°", "60 plus 180 is 240. Always give bearings as three figures.",
           W("c", r"060^\circ + 180^\circ = 240^\circ"), B("c", r"240^\circ", 2))],
      r"240^\circ", {"kind": "drawing", "title": "North at A and at B", "svg": BEARING_SVG}))


# =========================================================================================== A-Math

R(id="amath.differentiate", subjects=["amath"], cues=r"differentiat|d[yx]/d[xt]|\\frac\{d|derivative|gradient function",
  topics=["differentiation and its applications"],
  when="Differentiate a function: chain rule (bracket to a power), product rule (u times v), quotient rule (u over v), trig, exp, ln.",
  steps="Spot the structure and name the rule -> write the rule from his notes -> apply it piece by piece -> tidy up.",
  figure=None, marks="Correct rule applied (M1), correct derivative (A1).", slip="Forgetting to multiply by the derivative of the inside.",
  example=ex("Differentiate y = (2x − 5)⁴ with respect to x.", [
      step("Spot the inside", "A bracket to a power means the chain rule. The inside is 2x minus 5 and the power is 4.",
           W("y", "y = (2x - 5)^4", "your function"), B("y", "2x - 5", 1, "inside"), M("y", "4", 2, "power")),
      step("The rule", "Power down, power minus one, then times the derivative of the inside.",
           W("r", r"\frac{dy}{dx} = n(\text{inside})^{n-1} \times \frac{d}{dx}(\text{inside})", "chain rule")),
      step("Put it together", "The inside differentiates to 2. Multiply the 4 by the 2 to tidy up.",
           W("d", r"\frac{dy}{dx} = 4(2x - 5)^3 \times 2"), L("y", "2x - 5", "d", r"\times 2", 1),
           W("t", r"\frac{dy}{dx} = 8(2x - 5)^3"), M("t", "8", 3, "4 × 2"))],
      r"\frac{dy}{dx} = 8(2x - 5)^3"))

R(id="amath.stationary", subjects=["amath"], cues=r"stationary|turning point|maximum|minimum|nature|second derivative|increasing|decreasing",
  topics=["differentiation and its applications"],
  when="Find stationary points and their nature, or where a function is increasing or decreasing.",
  steps="Differentiate -> set dy/dx = 0 and solve -> find y -> second derivative test for max or min.",
  figure="graph", marks="dy/dx (M1), x values (A1), y values (A1), nature with reason (B1).", slip="Stopping at x and not finding the y coordinates.",
  example=ex("Find the stationary points of y = x³ − 3x² and their nature.", [
      step("Differentiate", "Stationary points are where the gradient is zero, so differentiate first.",
           W("y", "y = x^3 - 3x^2", "your curve"), W("d", r"\frac{dy}{dx} = 3x^2 - 6x"), S("f")),
      step("Set it to zero", "Factorise and solve. x is 0 or 2, so y is 0 or minus 4.",
           W("z", "3x(x - 2) = 0"), W("x", r"x = 0 \quad\text{or}\quad x = 2"), S("p0", "p2")),
      step("Max or min", "Second derivative: negative means a maximum, positive means a minimum.",
           W("s", r"\frac{d^2y}{dx^2} = 6x - 6"), T("n", "x = 0: −6 < 0, maximum    x = 2: 6 > 0, minimum"), M("n", "maximum", 1), M("n", "minimum", 2))],
      r"(0,\ 0)\ \text{max},\ (2,\ -4)\ \text{min}",
      {"kind": "graph", "title": "y = x³ − 3x²", "fns": [{"id": "f", "expr": "x^3-3*x^2"}], "x": [-1.5, 3.5],
       "features": [{"id": "p0", "type": "point", "x": 0, "label": "max (0, 0)"}, {"id": "p2", "type": "point", "x": 2, "label": "min (2, −4)"}]}))

R(id="amath.integrate", subjects=["amath"], cues=r"integrat|\\int|∫|area (under|bounded|enclosed|of the region)",
  topics=["integration and its applications"],
  when="Integrate, or find an area under a curve.",
  steps="Set up the integral with its limits -> integrate term by term (power up, divide by the new power) -> top limit minus bottom limit.",
  figure="graph", marks="Integration (M1 A1), limits substituted (M1), answer (A1).", slip="Forgetting to divide by the new power, or subtracting the limits the wrong way round.",
  example=ex("Find the area under y = x² + 1 from x = 0 to x = 2.", [
      step("Set it up", "The area under the curve from 0 to 2 is the integral between those limits.",
           W("i", r"\text{Area} = \int_0^2 (x^2 + 1)\,dx"), S("f", "a", "b")),
      step("Integrate", "Add one to each power and divide by the new power.",
           W("j", r"= \left[\frac{x^3}{3} + x\right]_0^2"), M("j", r"\frac{x^3}{3}", 1, "power up, ÷ new power")),
      step("Top minus bottom", "Put in the top limit, subtract the bottom limit. That's 14 thirds square units.",
           W("k", r"= \left(\frac{8}{3} + 2\right) - 0 = \frac{14}{3}"), B("k", r"\frac{14}{3}", 2))],
      r"\frac{14}{3}\ \text{units}^2",
      {"kind": "graph", "title": "y = x² + 1", "fns": [{"id": "f", "expr": "x^2+1"}], "x": [-0.5, 2.5],
       "features": [{"id": "a", "type": "vline", "x": 0, "label": "x = 0"}, {"id": "b", "type": "vline", "x": 2, "label": "x = 2"}]}))

R(id="amath.trig-graph", subjects=["amath"], cues=r"amplitude|period|sketch|maximum value|minimum value|y\s*=\s*-?\d*\s*(sin|cos|tan)",
  topics=["trigonometric functions and identities"],
  when="Amplitude, period, maximum or minimum of y = a sin bx + c (or cos, tan), or sketching it.",
  steps="Line the function up with y = a sin bx + c from his notes -> read off what's asked (amplitude |a|, period 360°/b, max c + |a|, min c − |a|) -> show it on the graph.",
  figure="graph", marks="Each value correct (B1 each); a sketch needs the shape, period and max/min values labelled.",
  slip="Taking the period as 360° × b, or forgetting the + c shift for max and min.",
  example=ex("State the period and the maximum value of y = 2 cos 3x − 1.", [
      step("Match the form", "Line it up with the form in your notes: a is 2, b is 3 and c is minus 1.",
           W("y", r"y = 2\cos 3x - 1", "your function"), W("g", r"y = a\cos bx + c", "from your notes"),
           L("y", "2", "g", "a", 1), L("y", "3x", "g", "bx", 2), L("y", "- 1", "g", "+ c", 3), S("f")),
      step("Period", "b squeezes the graph. The period is 360 degrees over b, which is 120 degrees.",
           W("p", r"\text{period} = \frac{360^\circ}{b} = \frac{360^\circ}{3} = 120^\circ"), S("v")),
      step("Maximum", "The graph swings 2 above and below its midline at minus 1, so the maximum is 1.",
           W("x", r"\text{max} = c + |a| = -1 + 2 = 1"), S("m", "p"))],
      r"\text{period} = 120^\circ,\ \text{max} = 1",
      {"kind": "graph", "title": "y = 2 cos 3x − 1", "unit": "deg", "fns": [{"id": "f", "expr": "2*cos(3*x)-1"}], "x": [0, 360],
       "features": [{"id": "m", "type": "hline", "y": -1, "label": "midline y = −1"}, {"id": "p", "type": "point", "x": 0, "label": "max 1"},
                    {"id": "v", "type": "vline", "x": 120, "label": "one period"}]}))

R(id="amath.trig-equation", subjects=["amath"], cues=r"solve.*(sin|cos|tan|sec|cosec|cot)|0\s*°?\s*(≤|<|\\le)|basic angle|principal",
  topics=["trigonometric equations"],
  when="Solve a trig equation in a given range.",
  steps="Get the trig function alone -> find the basic angle -> pick the quadrants from the sign (ASTC) -> list every answer in the range.",
  figure="graph", marks="Basic angle (M1), each correct angle in range (A1 each).", slip="Giving only the calculator's answer and missing the second quadrant.",
  example=ex("Solve 2 sin x = 1 for 0° ≤ x ≤ 360°.", [
      step("Get sin x alone", "Divide by 2 so sin x is on its own.", W("e", r"2\sin x = 1"), W("s", r"\sin x = 0.5"), S("f", "h")),
      step("Basic angle", "The basic angle is inverse sine of 0.5, which is 30 degrees.", W("b", r"\alpha = \sin^{-1}(0.5) = 30^\circ")),
      step("Which quadrants", "Sine is positive in the first and second quadrants, so the answers are 30, and 180 minus 30, which is 150 degrees.",
           T("q", "sin is positive in quadrants 1 and 2"), M("q", "1 and 2", 1, "ASTC"),
           W("x", r"x = 30^\circ,\ 180^\circ - 30^\circ = 150^\circ"), S("a", "b"))],
      r"x = 30^\circ\ \text{or}\ 150^\circ",
      {"kind": "graph", "title": "y = sin x", "unit": "deg", "fns": [{"id": "f", "expr": "sin(x)"}], "x": [0, 360],
       "features": [{"id": "h", "type": "hline", "y": 0.5, "label": "y = 0.5"}, {"id": "a", "type": "point", "x": 30, "label": "30°"},
                    {"id": "b", "type": "point", "x": 150, "label": "150°"}]}))

R(id="amath.identity-proof", subjects=["amath"], cues=r"prove|show that|identity",
  topics=["trigonometric functions and identities"],
  when="Prove a trig identity.",
  steps="Start from the harder side -> rewrite in sin and cos -> combine into one fraction -> use sin² + cos² = 1 or another identity from his notes -> reach the other side.",
  figure=None, marks="Each correct line of working (M1), reaching the other side cleanly (A1).", slip="Working on both sides at once, or moving terms across the equals sign.",
  example=ex("Prove that tan x + cot x = 1/(sin x cos x).", [
      step("Start from the harder side", "Start with the side that has more going on, and work towards the other side.",
           W("l", r"\text{LHS} = \tan x + \cot x", "start here")),
      step("Sines and cosines", "Write everything in sine and cosine.", W("a", r"= \frac{\sin x}{\cos x} + \frac{\cos x}{\sin x}")),
      step("One fraction", "Common denominator sin x cos x. The top is sine squared plus cosine squared, which is 1.",
           W("b", r"= \frac{\sin^2 x + \cos^2 x}{\sin x \cos x}"), U("b", r"\sin^2 x + \cos^2 x", 1, "= 1")),
      step("Reach the other side", "That's the right-hand side, so the identity is proved.",
           W("c", r"= \frac{1}{\sin x \cos x} = \text{RHS}"), B("c", r"\text{RHS}", 2))],
      r"\text{LHS} = \text{RHS}"))

R(id="amath.logs", subjects=["amath"], cues=r"\blog|\bln\b|\blg\b|e\^|exponential|\d\^x|\^\{?x",
  topics=["exponential and logarithmic functions"],
  when="Solve or simplify with logs or exponentials.",
  steps="Combine logs with the laws (add → multiply, subtract → divide, power → front) -> change to index form -> solve -> reject values that make a log of a non-positive number.",
  figure=None, marks="Correct law (M1), index form (M1), answer with rejection stated (A1).", slip="Not rejecting a root that puts a negative inside the log.",
  example=ex("Solve log₂(x + 3) + log₂ x = 2.", [
      step("Combine the logs", "Same base, so adding logs means multiplying inside.",
           W("e", r"\log_2 (x + 3) + \log_2 x = 2", "your equation"), W("a", r"\log_2 [x(x + 3)] = 2"), M("a", "x(x + 3)", 1, "add logs → multiply")),
      step("Undo the log", "Log base 2 of something equals 2 means that something is 2 squared, which is 4.",
           W("b", r"x(x + 3) = 2^2 = 4"), L("a", "= 2", "b", "2^2", 2)),
      step("Solve and check", "x is 1 or minus 4. Minus 4 would put a negative inside the log, so reject it.",
           W("c", r"x^2 + 3x - 4 = 0 \Rightarrow (x + 4)(x - 1) = 0"), W("x", r"x = 1 \quad (x = -4 \text{ rejected})"),
           D("x", r"(x = -4 \text{ rejected})", "log of a negative"))],
      "x = 1"))

R(id="amath.surds", subjects=["amath"], cues=r"surd|√|\\sqrt|rationalis",
  topics=["surds"],
  when="Simplify surds or rationalise a denominator.",
  steps="Pick the conjugate (same terms, sign flipped) -> multiply top and bottom -> the bottom becomes a² − b² -> simplify.",
  figure=None, marks="Multiplying by the conjugate (M1), simplified answer (A1).", slip="Multiplying only the bottom by the conjugate.",
  example=ex("Rationalise 6/(3 − √3).", [
      step("Pick the conjugate", "To clear a root from the bottom, multiply top and bottom by the same thing with the sign flipped: 3 plus root 3.",
           W("q", r"\frac{6}{3 - \sqrt{3}}", "your expression"), B("q", r"3 - \sqrt{3}", 1, "flip the sign")),
      step("Multiply out", "The bottom becomes 9 minus 3, because the middle terms cancel.",
           W("a", r"= \frac{6(3 + \sqrt{3})}{(3 - \sqrt{3})(3 + \sqrt{3})} = \frac{6(3 + \sqrt{3})}{9 - 3}"), U("a", "9 - 3", 2, "a² − b²")),
      step("Simplify", "6 over 6 cancels, leaving 3 plus root 3.",
           W("b", r"= \frac{6(3 + \sqrt{3})}{6}"), W("c", r"= 3 + \sqrt{3}"), B("c", r"3 + \sqrt{3}", 3))],
      r"3 + \sqrt{3}"))

R(id="amath.polynomials", subjects=["amath"], cues=r"remainder|factor theorem|divided by|partial fraction|cubic|is a factor",
  topics=["polynomials and partial fractions"],
  when="Remainder or factor theorem, factorising a cubic, or partial fractions.",
  steps="Name the theorem or the partial-fraction form -> find the value to substitute (x − a = 0) or the form to match -> substitute or compare coefficients -> answer.",
  figure=None, marks="Correct substitution (M1), answer (A1).", slip="Substituting −3 for a divisor of x − 3.",
  example=ex("Find the remainder when x³ − 2x² + 4 is divided by x − 3.", [
      step("Name the theorem", "No long division needed. The remainder theorem says dividing by x minus a leaves f of a.",
           T("t", "remainder when f(x) is divided by (x − a) = f(a)", "remainder theorem"), W("f", r"f(x) = x^3 - 2x^2 + 4")),
      step("Find a", "Set the divisor to zero: x minus 3 is zero when x is 3.", W("a", r"x - 3 = 0 \Rightarrow a = 3"), M("a", "a = 3", 1)),
      step("Substitute", "3 cubed is 27, 2 times 9 is 18, plus 4. The remainder is 13.", W("s", r"f(3) = 27 - 18 + 4 = 13"), B("s", "13", 2))],
      "13"))

R(id="amath.binomial", subjects=["amath"], cues=r"binomial|expansion|term in|coefficient|independent of|\(\s*\d+\s*[+-]\s*\w+\s*\)\s*\^",
  topics=["binomial expansion"],
  when="A term or coefficient in a binomial expansion.",
  steps="Write the general term from his notes -> put in a, b and n -> choose r to get the power asked -> work out the term.",
  figure=None, marks="General term (M1), correct r (M1), answer (A1).", slip="Forgetting that the power on a is n − r.",
  example=ex("Find the term in x² in the expansion of (2 + x)⁵.", [
      step("General term", "For 2 plus x to the 5, a is 2, b is x and n is 5.",
           W("g", r"T_{r+1} = \binom{n}{r} a^{n-r} b^{r}", "from your notes"), W("h", r"T_{r+1} = \binom{5}{r} 2^{5-r} x^{r}")),
      step("Pick r", "We want x squared, so the power of x, r, must be 2.", M("h", "x^{r}", 1, "want x²"), W("r", "r = 2")),
      step("Work it out", "5 choose 2 is 10, and 2 cubed is 8. The term is 80 x squared.",
           W("t", r"\binom{5}{2} \cdot 2^{3} \cdot x^2 = 10 \times 8 \times x^2 = 80x^2"), B("t", "80x^2", 2))],
      "80x^2"))

R(id="amath.discriminant", subjects=["amath", "math"], cues=r"real roots|equal roots|no real|discriminant|b\^?2\s*-\s*4ac|meets|touches|tangent to|always positive|intersect",
  topics=["quadratic functions and equations", "equations and inequalities"],
  when="Nature of roots, or whether a line meets a curve, using b² − 4ac.",
  steps="Pick the condition (two real: > 0, equal: = 0, none: < 0) -> substitute a, b and c -> solve for the unknown.",
  figure="graph", marks="Correct condition (M1), substitution (M1), answer (A1).", slip="Using > 0 when the question says 'real roots' (that's ≥ 0).",
  example=ex("Find the values of k for which x² + kx + 9 = 0 has equal roots.", [
      step("Which condition", "Equal roots means the curve just touches the x-axis, so the discriminant is zero.",
           T("c", "equal roots ⇒ b² − 4ac = 0", "from your notes"), M("c", "= 0", 1)),
      step("Substitute", "a is 1, b is k and c is 9.", W("q", "x^2 + kx + 9 = 0"), W("d", "k^2 - 4(1)(9) = 0"), L("q", "k", "d", "k^2", 2)),
      step("Solve", "k squared is 36, so k is plus or minus 6. With k equal to 6 the curve touches the axis at minus 3.",
           W("s", r"k^2 = 36 \Rightarrow k = \pm 6"), B("s", r"\pm 6", 3), S("f", "t"))],
      r"k = \pm 6",
      {"kind": "graph", "title": "k = 6: y = x² + 6x + 9", "fns": [{"id": "f", "expr": "x^2+6*x+9"}], "x": [-7, 1],
       "features": [{"id": "t", "type": "point", "x": -3, "label": "touches at x = −3"}]}))

R(id="amath.linear-law", subjects=["amath"], cues=r"linear law|straight.line graph|\blg\b|plot.*against|y\s*=\s*a\s*b\s*\^?\s*x|y\s*=\s*a\s*x\s*\^?\s*n",
  topics=["linear law"],
  when="Turn a curve into a straight line (Y = mX + c) and read the constants off.",
  steps="Take lg (or rearrange) to get Y = mX + c -> match Y, X, gradient and intercept -> undo to find the constants.",
  figure="graph", marks="Correct Y and X (B1), gradient and intercept used (M1), each constant (A1).", slip="Reading the intercept as a instead of lg a.",
  example=ex("y = abˣ. A graph of lg y against x is a straight line with gradient 0.3 and intercept 0.5. Find a and b.", [
      step("Take lg", "Take lg of both sides to turn the curve into a straight line.",
           W("y", "y = ab^x", "your model"), W("l", r"\lg y = x\lg b + \lg a")),
      step("Match Y = mX + c", "Y is lg y and X is x. The gradient is lg b and the intercept is lg a.",
           W("m", "Y = mX + c"), L("l", r"\lg b", "m", "m", 1), L("l", r"\lg a", "m", "c", 2), S("f", "c")),
      step("Undo the lg", "Undo lg by raising 10 to the power. b is 2.00 and a is 3.16.",
           W("a", r"\lg b = 0.3 \Rightarrow b = 10^{0.3} = 2.00"), W("b", r"\lg a = 0.5 \Rightarrow a = 10^{0.5} = 3.16"))],
      r"a = 3.16,\ b = 2.00",
      {"kind": "graph", "title": "lg y against x", "fns": [{"id": "f", "expr": "0.3*x+0.5"}], "x": [0, 5],
       "features": [{"id": "c", "type": "point", "x": 0, "label": "intercept 0.5"}]}))

R(id="amath.kinematics", subjects=["amath"], cues=r"particle|velocity|acceleration|displacement|at rest|instantaneous|moves in a straight line",
  topics=["kinematics"],
  when="A particle moving in a straight line: displacement, velocity, acceleration.",
  steps="Say which way along s → v → a the question goes (differentiate down, integrate up) -> do it -> substitute the time, or set v = 0 for 'at rest'.",
  figure="flow", marks="Differentiating or integrating (M1), substitution (M1), answer with units (A1).", slip="Integrating without the constant, or keeping a negative time.",
  example=ex("v = 3t² − 12. Find the acceleration when t = 2 and when the particle is at rest.", [
      step("Which way", "Differentiate to go down the chain from s to v to a. Integrate to go back up.",
           S("s", "v", "a"), T("n", "s → v → a: differentiate")),
      step("Acceleration", "Differentiate v to get a equals 6t. At t equals 2 that's 12 metres per second squared.",
           W("v", "v = 3t^2 - 12", "given"), W("x", r"a = \frac{dv}{dt} = 6t"), W("b", r"t = 2: \ a = 12\ \text{m/s}^2")),
      step("At rest", "At rest means velocity is zero. 3t squared equals 12, so t is 2 seconds. Ignore the negative time.",
           T("r", "at rest ⇒ v = 0"), M("r", "v = 0", 1), W("z", r"3t^2 - 12 = 0 \Rightarrow t = 2\ \text{s}"))],
      r"a = 12\ \text{m/s}^2,\ t = 2\ \text{s}",
      {"kind": "flow", "title": "From your notes", "nodes": [{"id": "s", "text": "displacement s"}, {"id": "v", "text": "velocity v", "via": "differentiate"},
                                                           {"id": "a", "text": "acceleration a", "via": "differentiate"}]}))

PGRAM_SVG = ('<svg viewBox="0 0 320 220"><polygon id="pgram" points="60,170 240,170 280,60 100,60" fill="none" stroke="#93a284" stroke-width="2"/>'
             '<line id="bd" x1="240" y1="170" x2="100" y2="60" stroke="#d9984a" stroke-width="2.5"/>'
             '<text x="44" y="188" fill="#e6efd8">A</text><text x="244" y="188" fill="#e6efd8">B</text>'
             '<text x="284" y="56" fill="#e6efd8">C</text><text x="88" y="56" fill="#e6efd8">D</text></svg>')

R(id="amath.geometry-proof", subjects=["amath", "math"], cues=r"prove|show that|congruent|cyclic|tangent|midpoint theorem",
  topics=["proofs in plane geometry", "congruence and similarity"],
  when="A geometric proof: congruent or similar triangles, circle properties, parallel lines.",
  steps="List each pair of equal parts with its reason in brackets -> find the shared or extra fact -> name the test (SSS, SAS, ASA, RHS, AA) or theorem and conclude.",
  figure="drawing", marks="Each statement with its reason (B1), correct test (A1).", slip="Statements without reasons, or vertices in the wrong order.",
  example=ex("ABCD is a parallelogram. Prove that triangle ABD is congruent to triangle CDB.", [
      step("Pairs of sides", "List each pair of equal parts with its reason in brackets. Opposite sides of a parallelogram are equal.",
           S("pgram"), T("a", "AB = CD (opposite sides of a parallelogram)"), T("b", "AD = CB (opposite sides of a parallelogram)"),
           U("a", "(opposite sides of a parallelogram)", 1, "reason")),
      step("The shared side", "The diagonal BD belongs to both triangles, so it's a common side.",
           S("bd"), T("c", "BD = DB (common side)"), U("c", "(common side)", 1)),
      step("Name the test", "Three pairs of equal sides: the triangles are congruent by SSS. Write the vertices in matching order.",
           T("d", "△ABD ≡ △CDB (SSS)"), B("d", "(SSS)", 2, "3 sides"))],
      "△ABD ≡ △CDB (SSS)", {"kind": "drawing", "title": "Parallelogram ABCD", "svg": PGRAM_SVG}, math=False))

R(id="amath.perm-comb", subjects=["amath"], cues=r"how many ways|arrange|arrangement|choose|select|committee|permutation|combination|\bnPr|\bnCr",
  topics=["permutations and combinations"],
  when="Count arrangements or selections.",
  steps="Decide if order matters (arrange = permutation, choose = combination) -> handle the condition first (glue items together, fix a position) -> multiply the stages.",
  figure=None, marks="Correct method for the condition (M1), answer (A1).", slip="Forgetting the people inside a glued group can swap.",
  example=ex("In how many ways can 5 people sit in a row if 2 of them must sit together?", [
      step("Glue the pair", "Treat the two who sit together as one block. Now there are 4 things to arrange.",
           T("g", "pair = 1 block ⇒ 4 units"), U("g", "4 units", 1)),
      step("Arrange the units", "4 units in a row can be arranged in 4 factorial ways.", W("a", "4! = 24")),
      step("Swap inside the pair", "The two inside the block can swap, so times 2 factorial. That's 48.",
           W("b", r"4! \times 2! = 24 \times 2 = 48"), M("b", r"2!", 2, "inside the block"), B("b", "48", 3))],
      "48"))


# =========================================================================================== Physics

R(id="physics.formula", subjects=["physics"], general=True, cues=r"calculate|work out|determine|\bfind\b",
  topics=["physical quantities", "pressure", "energy, work and power", "thermal properties of matter"],
  when="Any physics calculation: given quantities, one formula, an answer with a unit.",
  steps="List what's given with units and what's wanted -> write the formula from his notes -> substitute and give the answer with its unit.",
  figure="table", marks="Formula (C1), substitution (C1), answer with unit (A1).", slip="Forgetting to convert units (cm² to m², g to kg) before substituting.",
  example=ex("A force of 600 N acts on an area of 0.03 m². Calculate the pressure.", [
      step("What you're given", "Write down what you know with units, and what you want: the pressure.",
           S("row1", "row2", "row3"), T("g", "given F and A, want p")),
      step("The formula", "Pressure is force over area.", W("f", r"p = \frac{F}{A}", "from your notes")),
      step("Substitute", "600 over 0.03 is 20 thousand pascals. The unit earns its own mark.",
           W("s", r"p = \frac{600}{0.03} = 20\,000\ \text{Pa}"), U("s", r"\text{Pa}", 2, "unit"), S("p"))],
      r"20\,000\ \text{Pa}",
      {"kind": "table", "title": "What you know", "head": ["Quantity", "Value"], "rows": [["F", "600 N"], ["A", "0.03 m²"], ["p", "?"]],
       "highlight": [{"id": "p", "row": 2, "col": 1}]}))

R(id="physics.forces", subjects=["physics"], cues=r"resultant|net force|F\s*=\s*ma|friction|accelerat|driving force|air resistance|newton",
  topics=["dynamics"],
  when="Forces on an object: resultant force, F = ma, balanced or unbalanced.",
  steps="Draw every force and say which cancel -> add or subtract along the line of motion to get the resultant -> use F = ma.",
  figure="forces", marks="Resultant force (C1), F = ma substitution (C1), answer with unit (A1).", slip="Using the driving force instead of the resultant in F = ma.",
  example=ex("A 1200 kg car has a driving force of 3000 N and resistance of 600 N. Find its acceleration.", [
      step("The forces", "Weight and the normal force cancel. Along the road it's 3000 newtons forward against 600 newtons of resistance.",
           S("w", "n", "d", "f")),
      step("Resultant", "Opposite directions subtract: the resultant is 2400 newtons forward.",
           W("r", r"F = 3000 - 600 = 2400\ \text{N}"), M("r", "3000", 1), M("r", "600", 2), S("r")),
      step("F = ma", "Acceleration is resultant force over mass: 2400 over 1200 is 2 metres per second squared.",
           W("m", r"a = \frac{F}{m} = \frac{2400}{1200} = 2\ \text{m/s}^2"), U("m", r"\text{m/s}^2", 3, "unit"))],
      r"2\ \text{m/s}^2",
      {"kind": "forces", "title": "Forces on the car", "body": "1200 kg",
       "forces": [{"id": "d", "dir": 0, "size": 3000, "label": "3000 N"}, {"id": "f", "dir": 180, "size": 600, "label": "600 N"},
                  {"id": "w", "dir": 270, "size": 12000, "label": "weight", "faint": True}, {"id": "n", "dir": 90, "size": 12000, "label": "normal", "faint": True}],
       "resultant": {"id": "r", "size": 2400}}))

BEAM_SVG = ('<svg viewBox="0 0 340 180"><line id="beam" x1="30" y1="90" x2="310" y2="90" stroke="#e6efd8" stroke-width="6"/>'
            '<polygon id="pivot" points="170,94 155,124 185,124" fill="#93a284"/>'
            '<line id="left" x1="90" y1="94" x2="90" y2="150" stroke="#d9984a" stroke-width="3"/>'
            '<line id="right" x1="290" y1="94" x2="290" y2="150" stroke="#86c7e3" stroke-width="3"/>'
            '<text x="72" y="170" fill="#d9984a">30 N</text><text x="284" y="170" fill="#86c7e3">F</text>'
            '<text x="108" y="80" fill="#e6efd8">0.40 m</text><text x="210" y="80" fill="#e6efd8">0.60 m</text></svg>')

R(id="physics.moments", subjects=["physics"], cues=r"moment|pivot|balance|equilibrium|lever|turning|centre of gravity|stability",
  topics=["turning effect of forces"],
  when="Moments about a pivot, balance, centre of gravity, stability.",
  steps="Say which way each force turns the object -> principle of moments: clockwise = anticlockwise -> moment = force × perpendicular distance -> solve.",
  figure="drawing", marks="Principle of moments stated or used (C1), substitution (C1), answer with unit (A1).", slip="Using the distance from the end instead of from the pivot.",
  example=ex("A uniform beam is pivoted at its centre. 30 N hangs 0.40 m to the left. Find the force F 0.60 m to the right that balances it.", [
      step("Which way it turns", "Each force tries to turn the beam about the pivot. One turns it clockwise, the other anticlockwise.",
           S("beam", "pivot", "left", "right"), T("t", "F turns it clockwise, 30 N turns it anticlockwise"), M("t", "clockwise", 1), M("t", "anticlockwise", 2)),
      step("Principle of moments", "Balanced means the moments are equal. Moment is force times perpendicular distance from the pivot.",
           W("p", r"\text{clockwise moment} = \text{anticlockwise moment}", "balanced"), W("e", r"F \times 0.60 = 30 \times 0.40")),
      step("Solve", "30 times 0.4 is 12, and 12 over 0.6 is 20 newtons.", W("s", r"F = \frac{12}{0.60} = 20\ \text{N}"), B("s", r"20\ \text{N}", 2))],
      r"F = 20\ \text{N}", {"kind": "drawing", "title": "The beam", "svg": BEAM_SVG}))

R(id="physics.motion-graph", subjects=["physics"], cues=r"speed.time|velocity.time|distance.time|graph|gradient|area under|decelerat",
  topics=["kinematics"],
  when="Read a speed-time or distance-time graph: acceleration, speed, distance.",
  steps="Describe each part of the graph -> gradient gives acceleration (or speed on distance-time) -> area under speed-time gives distance.",
  figure="motion", marks="Gradient or area method (C1), answer with unit (A1).", slip="Using area on a distance-time graph, or gradient for distance.",
  example=ex("A car accelerates from rest to 10 m/s in 5 s, then moves at 10 m/s for 10 s. Find its acceleration and the total distance.", [
      step("Read the graph", "For the first 5 seconds it speeds up from 0 to 10. Then it stays at 10 for 10 seconds.", S("s1", "s2")),
      step("Acceleration = gradient", "Acceleration is the gradient of the first part: 10 over 5 is 2.",
           W("a", r"a = \frac{10 - 0}{5 - 0} = 2\ \text{m/s}^2")),
      step("Distance = area", "Distance is the area under the graph: a triangle of 25 and a rectangle of 100, so 125 metres.",
           W("d", r"\tfrac{1}{2}(5)(10) + (10)(10) = 25 + 100 = 125\ \text{m}"), M("d", "25", 1, "triangle"), M("d", "100", 2, "rectangle"))],
      r"a = 2\ \text{m/s}^2,\ 125\ \text{m}",
      {"kind": "motion", "title": "Speed-time graph", "graph": "v-t",
       "segments": [{"id": "s1", "t0": 0, "t1": 5, "v0": 0, "v1": 10}, {"id": "s2", "t0": 5, "t1": 15, "v0": 10, "v1": 10}]}))

R(id="physics.circuits", subjects=["physics"], cues=r"resist|current|voltage|p\.d\.|potential difference|series|parallel|ohm|Ω|ammeter|voltmeter|kWh|power",
  topics=["d.c. circuits", "current of electricity", "practical electricity"],
  when="Circuits: resistance, current, voltage, power, energy cost.",
  steps="Combine resistances (series add; parallel 1/R = 1/R₁ + 1/R₂) -> current from V = IR -> voltage or power for the part asked.",
  figure="circuit", marks="Effective resistance (C1), current (C1), answer with unit (A1).", slip="Using the battery voltage across one resistor in a series circuit.",
  example=ex("A 12 V battery is connected to 2 Ω and 4 Ω resistors in series. Find the voltage across the 4 Ω resistor.", [
      step("Total resistance", "In series, resistances add: 2 plus 4 is 6 ohms.", S("b", "r1", "r2", "am"), W("r", r"R = 2 + 4 = 6\ \Omega")),
      step("Current", "The same current flows everywhere in series. 12 volts over 6 ohms is 2 amps.",
           W("i", r"I = \frac{V}{R} = \frac{12}{6} = 2\ \text{A}")),
      step("Voltage across 4 Ω", "The voltage across the 4 ohm resistor is current times its resistance: 8 volts.",
           W("v", r"V = IR = 2 \times 4 = 8\ \text{V}"), M("v", "4", 2, "the 4 Ω one"))],
      r"8\ \text{V}",
      {"kind": "circuit", "title": "Series circuit", "layout": "series",
       "parts": [{"id": "b", "kind": "battery", "label": "12 V"}, {"id": "r1", "kind": "resistor", "label": "2 Ω"},
                 {"id": "r2", "kind": "resistor", "label": "4 Ω"}, {"id": "am", "kind": "ammeter", "label": "A"}]}))

R(id="physics.light", subjects=["physics"], cues=r"lens|focal|image|refract|reflect|critical angle|ray|mirror|refractive index",
  topics=["light"],
  when="Lenses, reflection, refraction: ray diagrams and describing images.",
  steps="Draw the standard rays from the top of the object -> find where they cross -> describe the image (real or virtual, upright or inverted, size). For refraction use n = sin i / sin r.",
  figure="rays", marks="Correct rays (B1 each), image position (B1), description (B1).", slip="Drawing the parallel ray through F on the object's side.",
  example=ex("An object is 15 cm from a converging lens of focal length 10 cm. Describe the image.", [
      step("Draw two rays", "From the top of the object: one ray parallel to the axis bends through F, one ray through the centre goes straight.",
           S("object", "rays")),
      step("Where they meet", "Where they cross is the top of the image.", S("image", "focus"), T("i", "the rays cross 30 cm behind the lens")),
      step("Describe it", "It's on the other side so it's real, it's upside down, and it's bigger than the object.",
           T("d", "real, inverted, magnified"), B("d", "real, inverted, magnified", 2, "3 marks"))],
      "real, inverted, magnified", {"kind": "rays", "title": "Converging lens", "optic": "convex lens", "f": 10, "u": 15, "h": 2}, math=False))

R(id="physics.waves", subjects=["physics"], cues=r"wave|frequency|wavelength|amplitude|period|Hz|echo|speed of sound|transverse|longitudinal",
  topics=["general wave properties", "electromagnetic spectrum", "sound"],
  when="Waves and sound: v = fλ, period, echoes, the electromagnetic spectrum.",
  steps="Read what's given off the wave or the question -> write the wave equation -> substitute and answer with units (echo: halve the distance or time).",
  figure="wave", marks="Equation (C1), answer with unit (A1).", slip="For an echo, forgetting the sound travels there and back.",
  example=ex("A wave has frequency 50 Hz and wavelength 0.40 m. Find its speed.", [
      step("What you know", "Frequency is 50 hertz, and one full wave is 0.4 metres long.",
           S("wave", "wavelength"), T("g", "f = 50 Hz, λ = 0.40 m")),
      step("Wave equation", "Wave speed is frequency times wavelength.", W("e", r"v = f\lambda", "from your notes")),
      step("Substitute", "50 times 0.4 is 20 metres per second.", W("s", r"v = 50 \times 0.40 = 20\ \text{m/s}"), B("s", r"20\ \text{m/s}", 2))],
      r"20\ \text{m/s}", {"kind": "wave", "title": "One wavelength", "amplitude": 2, "wavelength": 0.4, "axis": "distance"}))

R(id="physics.explain", subjects=["physics"], general=True, cues=r"explain|why|describe|suggest|state and explain|in terms of",
  topics=["kinetic particle model of matter", "thermal processes", "thermal properties of matter", "static electricity", "magnetism",
          "electromagnetism", "electromagnetic induction", "radioactivity"],
  when="Explain a physics observation: a chain of cause and effect using the right science words.",
  steps="Start from what happens to the particles or field -> link each cause to its effect, one link at a time -> finish on the quantity the question asks about.",
  figure="flow", marks="One mark per correct link in the chain, using the exact keywords from his notes.", slip="Jumping from the start to the end and skipping a link.",
  example=ex("Using the kinetic particle model, explain why the pressure of a gas in a sealed container rises when it is heated.", [
      step("Start at the particles", "Start from what heating does to the particles: they gain kinetic energy and move faster.",
           S("h", "k"), T("a", "heated → particles gain kinetic energy, move faster"), U("a", "move faster", 1)),
      step("Link to collisions", "Faster particles hit the walls more often, and harder each time.",
           S("c"), T("b", "more frequent collisions with the walls, with greater force"), U("b", "more frequent", 2), U("b", "greater force", 2)),
      step("Finish with the quantity", "More force on the same area means a higher pressure. Each link is a mark, so don't skip one.",
           S("p", "r"), T("c", "greater force per unit area ⇒ higher pressure"), B("c", "higher pressure", 3))],
      "Particles gain kinetic energy and move faster, so they hit the walls more frequently and with greater force; the force per unit area, the pressure, increases.",
      {"kind": "flow", "title": "The chain", "nodes": [{"id": "h", "text": "Gas is heated"}, {"id": "k", "text": "Particles move faster (more KE)"},
                                                       {"id": "c", "text": "Hit the walls more often and harder"}, {"id": "p", "text": "Greater force per unit area"},
                                                       {"id": "r", "text": "Pressure rises"}]}, math=False))


# =========================================================================================== Chemistry

R(id="chem.mole", subjects=["chemistry"], cues=r"mole|mass of|volume of|dm3|dm³|concentration|\bM_?r\b|\bA_?r\b|yield|limiting|how many grams",
  topics=["chemical calculations"],
  when="Mole calculations: mass, moles, gas volume, concentration, yield.",
  steps="Turn what you're given into moles -> use the mole ratio from the balanced equation -> turn moles into what's asked.",
  figure="route", marks="Moles (M1), ratio (M1), answer with unit (A1).", slip="Skipping the mole ratio and going straight from mass to mass.",
  example=ex("4 g of hydrogen burns: 2H₂ + O₂ → 2H₂O. Calculate the mass of water formed.", [
      step("Mass to moles", "Turn the 4 grams of hydrogen into moles. Its Mr is 2, so that's 2 moles.",
           S("a", "b"), W("n", r"n(\mathrm{H_2}) = \frac{4}{2} = 2\ \text{mol}", "÷ Mr")),
      step("Use the ratio", "The equation says 2 hydrogen makes 2 water. 2 to 2 is 1 to 1, so 2 moles of water.",
           W("e", r"\mathrm{2H_2} + \mathrm{O_2} \rightarrow \mathrm{2H_2O}", "the equation"), B("e", r"\mathrm{2H_2}", 1, "2"), B("e", r"\mathrm{2H_2O}", 2, "2"), S("c")),
      step("Moles to mass", "Multiply by the Mr of water, 18. That's 36 grams.", W("m", r"m = 2 \times 18 = 36\ \text{g}"), M("m", "18", 2, "Mr of H₂O"), S("d"))],
      r"36\ \text{g}",
      {"kind": "route", "title": "The route from your notes",
       "nodes": [{"id": "a", "value": 4, "unit": "g H₂"}, {"id": "b", "value": 2, "unit": "mol H₂", "op": "÷", "by": 2},
                 {"id": "c", "value": 2, "unit": "mol H₂O", "op": "ratio", "by": "2:2"}, {"id": "d", "value": 36, "unit": "g H₂O", "op": "×", "by": 18}]}))

R(id="chem.equations", subjects=["chemistry"], cues=r"equation|balance|ionic|state symbol|word equation|half.equation",
  topics=["acids, bases and salts", "organic chemistry"],
  when="Write or balance an equation, or an ionic equation.",
  steps="Full equation with state symbols -> split aqueous compounds into ions -> dim the spectator ions on both sides -> what's left is the ionic equation.",
  figure=None, marks="Correct species (B1), balanced with state symbols (B1).", slip="Splitting solids, liquids or gases into ions.",
  example=ex("Write the ionic equation for the reaction between hydrochloric acid and sodium hydroxide.", [
      step("Full equation", "Start with the full equation, state symbols included.",
           W("f", r"\mathrm{HCl(aq)} + \mathrm{NaOH(aq)} \rightarrow \mathrm{NaCl(aq)} + \mathrm{H_2O(l)}", "with state symbols")),
      step("Split the aqueous ones", "Aqueous compounds split into their ions. Water is a liquid, so it stays together.",
           W("i", r"\mathrm{H^+} + \mathrm{Cl^-} + \mathrm{Na^+} + \mathrm{OH^-} \rightarrow \mathrm{Na^+} + \mathrm{Cl^-} + \mathrm{H_2O}")),
      step("Cross out spectators", "Sodium and chloride ions are on both sides unchanged. Cross them out, and what's left is the ionic equation.",
           D("i", r"\mathrm{Cl^-}", "on both sides"), D("i", r"\mathrm{Na^+}", "on both sides"),
           W("n", r"\mathrm{H^+(aq)} + \mathrm{OH^-(aq)} \rightarrow \mathrm{H_2O(l)}"), B("n", r"\mathrm{H_2O(l)}", 2))],
      r"\mathrm{H^+(aq)} + \mathrm{OH^-(aq)} \rightarrow \mathrm{H_2O(l)}"))

R(id="chem.bonding", subjects=["chemistry"], cues=r"dot.and.cross|bond|covalent|ionic|electron|shell|structure|melting point|conduct",
  topics=["chemical bonding and structure", "atomic structure"],
  when="Dot-and-cross diagrams, bonding type, structure and properties.",
  steps="Count each atom's outer electrons -> share pairs (covalent) or transfer electrons (ionic) until shells are full -> check every shell.",
  figure="dotcross", marks="Shared pairs or transferred electrons correct (B1), full outer shells including lone pairs (B1).", slip="Leaving out the lone pairs.",
  example=ex("Draw a dot-and-cross diagram for water, H₂O.", [
      step("Outer electrons", "Oxygen is in Group 16, so 6 outer electrons. Each hydrogen has 1.",
           S("o", "h1", "h2"), T("a", "O has 6 outer electrons, each H has 1")),
      step("Share pairs", "Oxygen needs 2 more and each hydrogen needs 1 more, so oxygen shares one pair with each hydrogen.",
           S("o-h1", "o-h2"), T("b", "O shares one pair with each H")),
      step("Check full shells", "Count again: oxygen ends with 8, each hydrogen with 2. Draw the two lone pairs on oxygen too.",
           T("c", "O: 6 + 2 = 8 ✓    H: 1 + 1 = 2 ✓"), M("c", "8", 1), M("c", "2 ✓", 2))],
      "Two O–H shared pairs, two lone pairs on O",
      {"kind": "dotcross", "title": "Water", "atoms": [{"id": "o", "symbol": "O", "outer": 6, "mark": "cross"}, {"id": "h1", "symbol": "H", "outer": 1, "mark": "dot"},
                                                     {"id": "h2", "symbol": "H", "outer": 1, "mark": "dot"}],
       "bonds": [{"a": "o", "b": "h1", "shared": 1}, {"a": "o", "b": "h2", "shared": 1}]}, math=False))

R(id="chem.energetics", subjects=["chemistry"], cues=r"exothermic|endothermic|enthalpy|ΔH|delta h|activation energy|energy profile|bond energ",
  topics=["chemical energetics"],
  when="Energy profiles, ΔH, activation energy, bond energies.",
  steps="Compare the reactant and product levels -> ΔH = products − reactants (bond energies: broken − made) -> activation energy from reactants to the peak.",
  figure="energy", marks="ΔH with sign and unit (B1), exothermic or endothermic with reason (B1).", slip="Measuring activation energy from the products.",
  example=ex("Reactants have 200 kJ/mol, products 110 kJ/mol and the peak is 250 kJ/mol. Find ΔH and the activation energy.", [
      step("Compare the levels", "The products sit 90 kilojoules below the reactants, so energy is given out.",
           S("reactants", "products"), T("a", "products are lower than reactants")),
      step("ΔH", "Enthalpy change is products minus reactants: minus 90. Negative means exothermic.",
           W("d", r"\Delta H = 110 - 200 = -90\ \text{kJ/mol}"), B("d", "-90", 1, "negative ⇒ exothermic"), S("dH")),
      step("Activation energy", "Activation energy is measured from the reactants up to the peak: 50 kilojoules.",
           W("e", r"E_a = 250 - 200 = 50\ \text{kJ/mol}"), S("peak", "ea"))],
      r"\Delta H = -90\ \text{kJ/mol (exothermic)},\ E_a = 50\ \text{kJ/mol}",
      {"kind": "energy", "title": "Energy profile", "reactants": {"label": "reactants", "level": 200}, "products": {"label": "products", "level": 110}, "peak": 250}))

R(id="chem.electrolysis", subjects=["chemistry"], cues=r"electroly|electrode|anode|cathode|discharg|inert|molten|electroplat",
  topics=["electrolysis"],
  when="What forms at each electrode, and why.",
  steps="List every ion, including H⁺ and OH⁻ from water if aqueous -> cathode: the less reactive cation is discharged -> anode: halide if concentrated, else OH⁻.",
  figure="electrolysis", marks="Product at each electrode (B1 each), with the reason (B1).", slip="Forgetting the H⁺ and OH⁻ from the water.",
  example=ex("Concentrated aqueous sodium chloride is electrolysed with inert electrodes. Name the products.", [
      step("Which ions", "List every ion, including H plus and OH minus from the water.",
           S("na", "h", "cl", "oh"), T("a", "ions: Na⁺, H⁺ (from water), Cl⁻, OH⁻ (from water)")),
      step("Cathode", "Positive ions go to the cathode. Hydrogen is lower in the reactivity series than sodium, so H plus is discharged: hydrogen gas.",
           S("cathode"), T("c", "cathode: H⁺ discharged (less reactive than Na)"), U("c", "H⁺ discharged", 1)),
      step("Anode", "At the anode, chloride is concentrated, so it's discharged instead of hydroxide: chlorine gas.",
           S("anode"), T("d", "anode: Cl⁻ discharged (concentrated)"), U("d", "Cl⁻ discharged", 2))],
      "Cathode: hydrogen gas; anode: chlorine gas",
      {"kind": "electrolysis", "title": "Electrolysis of concentrated NaCl(aq)", "electrolyte": "concentrated NaCl(aq)", "electrodes": "inert (carbon)",
       "ions": [{"id": "na", "symbol": "Na⁺", "to": "cathode"}, {"id": "h", "symbol": "H⁺", "to": "cathode", "discharged": True},
                {"id": "cl", "symbol": "Cl⁻", "to": "anode", "discharged": True}, {"id": "oh", "symbol": "OH⁻", "to": "anode"}],
       "products": {"cathode": "hydrogen gas", "anode": "chlorine gas"}}, math=False))

R(id="chem.qa", subjects=["chemistry"], cues=r"precipitate|ppt|test|identify|observation|litmus|limewater|aqueous (sodium hydroxide|ammonia)|flame|effervescence",
  topics=["qualitative analysis"],
  when="Identify an ion or gas from test observations.",
  steps="Pick out every clue in the observation (colour, soluble in excess, gas test) -> match it against the test table from his notes -> name the ion with its formula.",
  figure="table", marks="Correct ion (A1), matched to the observation (B1).", slip="Ignoring the 'in excess' part, which separates Zn²⁺ from other white precipitates.",
  example=ex("Aqueous sodium hydroxide gives a green precipitate, insoluble in excess. Identify the cation.", [
      step("Read the observation", "Two clues: the colour of the precipitate, and what happens in excess.",
           T("o", "green precipitate, insoluble in excess"), U("o", "green precipitate", 1), U("o", "insoluble in excess", 2)),
      step("Match the table", "In the table from your notes, only one cation gives a green precipitate.", S("row1", "row2", "row3", "row4", "hit")),
      step("Conclude", "So it's iron two. Write the name and the formula to be safe.", T("c", "cation: Fe²⁺ (iron(II))"), B("c", "Fe²⁺", 3))],
      "Fe²⁺ (iron(II) ion)",
      {"kind": "table", "title": "With aqueous sodium hydroxide", "head": ["Cation", "with NaOH(aq)", "in excess"],
       "rows": [["Cu²⁺", "light blue ppt", "insoluble"], ["Fe²⁺", "green ppt", "insoluble"], ["Fe³⁺", "red-brown ppt", "insoluble"], ["Zn²⁺", "white ppt", "soluble"]],
       "highlight": [{"id": "hit", "row": 1, "col": 1}]}, math=False))

R(id="chem.explain", subjects=["chemistry"], general=True, cues=r"explain|why|suggest|describe|state and explain|compare|in terms of",
  topics=["rate of reactions", "metals and reactivity", "kinetic particle theory", "the periodic table", "air and the environment",
          "organic chemistry", "experimental chemistry", "methods of purification"],
  when="Explain a chemistry observation or trend: a chain from cause to effect in the exact keywords.",
  steps="Name what changed -> link it to the particles (collisions, electrons, forces) -> finish on what the question asks (rate, reactivity, property).",
  figure="flow", marks="One mark per link, in the exact keywords from his notes.", slip="Saying 'more collisions' instead of 'more frequent effective collisions'.",
  example=ex("Explain why powdered calcium carbonate reacts faster with hydrochloric acid than lumps do.", [
      step("What changed", "Name what changed first: powder has a much larger surface area.",
           S("p", "s"), T("a", "powder has a larger surface area than lumps"), U("a", "larger surface area", 1)),
      step("Link to particles", "More acid particles can reach the solid at once, so there are more effective collisions per second.",
           S("e", "c"), T("b", "more particles exposed ⇒ more frequent effective collisions"), U("b", "more frequent effective collisions", 2)),
      step("Finish", "Finish on the rate. Every link earns its own mark.", S("r"), T("c", "so the rate of reaction is higher"), B("c", "rate of reaction is higher", 3))],
      "Larger surface area, so more particles are exposed and there are more frequent effective collisions, so the rate is faster.",
      {"kind": "flow", "title": "The chain", "nodes": [{"id": "p", "text": "Powder instead of lumps"}, {"id": "s", "text": "Larger surface area"},
                                                       {"id": "e", "text": "More particles exposed"}, {"id": "c", "text": "More frequent effective collisions"},
                                                       {"id": "r", "text": "Faster rate"}]}, math=False))

R(id="chem.redox", subjects=["chemistry"], cues=r"oxidi[sz]|reduc|oxidation state|oxidation number|redox|displacement|electron transfer|reducing agent",
  topics=["redox", "metals and reactivity"],
  when="Identify what is oxidised and reduced, using oxidation states or electrons.",
  steps="Write each element's oxidation state before and after -> up means oxidised (lost electrons) -> down means reduced (gained electrons).",
  figure="table", marks="Oxidation states (B1), oxidised and reduced species named (B1 each).", slip="Naming the product instead of the reactant that was oxidised.",
  example=ex("In Zn + Cu²⁺ → Zn²⁺ + Cu, which species is oxidised and which is reduced?", [
      step("Oxidation states", "Write the oxidation state of each element before and after.",
           W("e", r"\mathrm{Zn} + \mathrm{Cu^{2+}} \rightarrow \mathrm{Zn^{2+}} + \mathrm{Cu}", "the equation"), S("row1", "row2")),
      step("Which went up", "Zinc goes from 0 to plus 2. Up means oxidised: it lost electrons.", S("zn"), M("e", r"\mathrm{Zn}", 1, "0 → +2")),
      step("Which went down", "Copper goes from plus 2 to 0. Down means reduced: it gained electrons.",
           S("cu"), M("e", r"\mathrm{Cu^{2+}}", 2, "+2 → 0"), T("c", "Zn is oxidised, Cu²⁺ is reduced"))],
      "Zn is oxidised; Cu²⁺ is reduced",
      {"kind": "table", "title": "Oxidation states", "head": ["Species", "Before", "After", "Change"],
       "rows": [["Zn", "0", "+2", "oxidised"], ["Cu", "+2", "0", "reduced"]],
       "highlight": [{"id": "zn", "row": 0, "col": 3}, {"id": "cu", "row": 1, "col": 3}]}, math=False))


# =========================================================================================== English

R(id="english.impression", subjects=["english"], cues=r"impression|what do you learn|character|feel|attitude|mood|atmosphere",
  topics=["narrative comprehension", "non-narrative comprehension"],
  when="What impression a passage gives of a person, place or mood, with evidence.",
  steps="Underline the strongest words in the passage, noting what each suggests -> name one impression they share -> build the answer: impression first, then the quoted evidence.",
  figure=None, marks="Impression (1 mark), supported by evidence quoted from the text (1 mark).", slip="Retelling the story instead of naming an impression.",
  example=ex("From the line below, what impression do you get of Mr Tan? (2 marks)", [
      step("Find the evidence", "Look for the words that show how he acts. Barked and eyes narrowing are the strongest.",
           T("p", "Mr Tan barked orders at the new recruits, his eyes narrowing whenever anyone dared to slouch.", "the line"),
           U("p", "barked orders", 1, "harsh, like a dog"), U("p", "eyes narrowing", 2, "watching for faults")),
      step("Name the impression", "Both point the same way: he's strict and intimidating.",
           T("i", "strict and intimidating"), L("p", "barked orders", "i", "strict and intimidating", 1), L("p", "eyes narrowing", "i", "strict and intimidating", 2)),
      step("Build the answer", "Give the impression first, then the evidence in quotation marks. One impression, two details, two marks.",
           T("a", "Mr Tan is strict and intimidating: he 'barked orders' and his eyes narrowed whenever anyone 'dared to slouch'."),
           B("a", "strict and intimidating", 3))],
      "Mr Tan is strict and intimidating: he 'barked orders' and his eyes narrowed whenever anyone 'dared to slouch'.", math=False))

R(id="english.language", subjects=["english"], general=True,
  cues=r"word|phrase|suggest|language|writer use|effect|imagery|simile|metaphor|personification|why does the writer|meaning",
  topics=["narrative comprehension", "non-narrative comprehension"],
  when="What a word or phrase suggests, or the effect of the writer's language.",
  steps="Literal meaning -> what it suggests (connotation) -> its effect on the reader, in one answer sentence that quotes the word.",
  figure=None, marks="What the word suggests (1 mark), its effect in context (1 mark).", slip="Explaining the word with the same word.",
  example=ex("Explain what the word 'crawled' suggests about the traffic.", [
      step("Literal meaning", "First, what the word means on the surface: moving very slowly.",
           T("s", "The traffic crawled along Orchard Road.", "the line"), U("s", "crawled", 1), T("l", "literally: moved very slowly")),
      step("What it suggests", "Then what it suggests. Crawling is slow and effortful, so the jam feels painfully slow.",
           T("c", "like an insect or a baby: slow, effortful, frustrating"), U("c", "frustrating", 2)),
      step("Effect on the reader", "Answer with the word, what it suggests, and its effect on the reader.",
           T("a", "'Crawled' suggests the traffic was painfully slow, making the reader feel the drivers' frustration."), B("a", "painfully slow", 3))],
      "'Crawled' suggests the traffic was painfully slow, making the reader feel the drivers' frustration.", math=False))

R(id="english.summary", subjects=["english"], cues=r"summar|in your own words|points|paragraphs? \d",
  topics=["summary"],
  when="A summary: pick the relevant points and rewrite them in his own words.",
  steps="Pick each relevant point and ignore examples and repeats -> change the key words, keep the meaning -> join the points into fluent sentences within the limit.",
  figure="table", marks="Content: one mark per relevant point. Language: own words, fluent and concise.", slip="Copying whole phrases from the text.",
  example=ex("Summarise the reasons people volunteer, in your own words.", [
      step("Pick the points", "Go through the paragraphs and pull out each reason. Skip examples and repeated ideas.",
           S("row1", "row2", "row3"), T("a", "find each reason, ignore examples and repetition")),
      step("Own words", "Rewrite each point with your own words for the key words. Copying whole phrases loses language marks.",
           T("b", "change key words, keep the meaning"), U("b", "change key words", 1)),
      step("Join them up", "Join the points into fluent sentences, within the word limit.",
           T("c", "People volunteer because it makes their lives feel meaningful, lets them make friends with shared interests and helps their careers."),
           B("c", "makes their lives feel meaningful", 2))],
      "People volunteer because it makes their lives feel meaningful, lets them make friends with shared interests and helps their careers.",
      {"kind": "table", "title": "Text to own words", "head": ["From the text", "In my own words"],
       "rows": [["gives them a sense of purpose", "feel their lives have meaning"], ["meet like-minded people", "make friends with shared interests"],
                ["gain skills for future jobs", "learn things that help their careers"]]}, math=False))

R(id="english.situational", subjects=["english"], cues=r"email|letter|speech|report|proposal|article|blog|write|purpose|audience",
  topics=["situational writing", "continuous writing"],
  when="Plan a piece of writing: situational (purpose, audience, context) or continuous.",
  steps="Pin down purpose, audience and context -> choose the tone and register they need -> plan the paragraphs in order.",
  figure="table", marks="Task fulfilment (purpose and audience met), organisation, language and tone.", slip="An informal tone when writing to someone in authority.",
  example=ex("Write an email to your principal proposing a school recycling drive. How should you plan it?", [
      step("PAC first", "Before writing, pin down purpose, audience and context. They decide everything else.",
           S("row1"), T("p", "purpose: propose; audience: the principal; context: cutting waste")),
      step("Tone", "Writing to the principal means a formal, respectful tone, and proposing means you must persuade.",
           T("t", "formal, respectful and persuasive"), B("t", "formal, respectful and persuasive", 1)),
      step("Structure", "Plan the paragraphs: why you're writing, the proposal and its benefits, then a clear request.",
           T("s", "subject line → reason for writing → proposal and benefits → call to action"), U("s", "call to action", 2))],
      "A formal, persuasive email to the principal: state the purpose, explain the drive and its benefits, end with a clear request.",
      {"kind": "table", "title": "PAC", "head": ["Purpose", "Audience", "Context"], "rows": [["propose a recycling drive", "the principal", "school wants to cut waste"]]},
      math=False))

R(id="english.visual", subjects=["english"], cues=r"poster|advertisement|advert|visual|image|font|headline|attract|brochure|webpage|picture",
  topics=["visual text comprehension", "oral"],
  when="A visual text (poster, advert, webpage), or a picture to talk about in the oral.",
  steps="Name the exact feature you can see -> say its purpose -> say its effect on the intended audience.",
  figure=None, marks="Feature identified (1 mark), purpose or effect on the audience explained (1 mark).", slip="Naming a feature without saying what it does to the reader.",
  example=ex("How does the poster's headline attract the reader's attention? (2 marks)", [
      step("Name the feature", "Name exactly what you see: the size, the boldness and the colour of the headline.",
           T("f", "headline in huge bold red letters: 'LAST CHANCE!'", "the feature"), U("f", "huge bold red letters", 1)),
      step("Its purpose", "Then say what it's for. 'Last chance' in loud red creates urgency.",
           T("p", "creates urgency"), L("f", "'LAST CHANCE!'", "p", "creates urgency", 2)),
      step("Effect on the reader", "Feature, purpose, effect on the reader. That's the full answer.",
           T("a", "The huge bold red headline 'LAST CHANCE!' creates urgency, pushing readers to act before the offer ends."), B("a", "creates urgency", 3))],
      "The huge bold red headline 'LAST CHANCE!' creates urgency, pushing readers to act before the offer ends.", math=False))


# =========================================================================================== Humanities

R(id="hum.inference", subjects=["ss", "history"], cues=r"message|infer|what can you|cartoon|tell you about|suggest about",
  topics=["source-based skills"],
  when="Infer from a source, or give a cartoon's message.",
  steps="Read the details of the source -> infer what the author wants you to think -> prove the inference with a detail from the source.",
  figure="source", marks="Valid inference (L2), supported by a detail from the source (L3).", slip="Describing the source instead of inferring from it.",
  example=ex("Study Source A. What is the message of the cartoonist?", [
      step("Read the details", "Start with what you can see: people of different races sharing one umbrella labelled Singapore.",
           S("label", "provenance", "text"), T("d", "different races share one umbrella labelled 'Singapore'"), U("d", "share one umbrella", 1)),
      step("Infer the message", "Ask what the cartoonist wants you to think. The rain is hard times; the shared umbrella is unity.",
           T("m", "message: unity protects Singaporeans in hard times"), B("m", "unity protects Singaporeans", 2)),
      step("Prove it", "State the message, then prove it with a detail from the source.",
           T("a", "The cartoonist suggests unity protects Singaporeans in hard times, shown by different races sheltering under one 'Singapore' umbrella in the rain."),
           U("a", "shown by", 3))],
      "Unity protects Singaporeans in hard times, shown by different races sheltering under one 'Singapore' umbrella in the rain.",
      {"kind": "source", "title": "Source A", "label": "Source A", "provenance": "A cartoon published in a Singapore newspaper, 2015",
       "text": "People of different races hold one big umbrella labelled 'Singapore' in heavy rain."}, math=False))

R(id="hum.reliability", subjects=["ss", "history"], cues=r"reliab|useful|trust|surprised|purpose of|why was .* (published|drawn|written)|provenance",
  topics=["source-based skills"],
  when="How reliable or useful a source is, or why it was published.",
  steps="Who made it, when and why (provenance) -> cross-reference with another source or own knowledge -> a judgement with its reason.",
  figure="source", marks="Provenance used (L2), cross-reference (L3), supported judgement (L4).", slip="Saying 'it is biased' without explaining why or checking it.",
  example=ex("Study Source B. How reliable is it?", [
      step("Who, when, why", "Look at the provenance first: who made it, when, and why.",
           S("provenance"), T("w", "who: a minister; when: 2010; why: to win public support"), U("w", "to win public support", 1)),
      step("Cross-reference", "Then test the claim against another source or what you know.",
           S("text"), T("c", "check against another source or your own knowledge"), U("c", "another source", 2)),
      step("Judge", "End with a judgement and the reason for it.",
           T("j", "Not fully reliable: a minister praising his own policies may exaggerate, so check other sources."), B("j", "Not fully reliable", 3))],
      "Not fully reliable: a minister praising his own government's policies at a rally may exaggerate, so it must be checked against other sources.",
      {"kind": "source", "title": "Source B", "label": "Source B", "provenance": "A speech by a government minister at a National Day rally, 2010",
       "text": "Our policies have made every community feel included."}, math=False))

R(id="hum.explain", subjects=["ss", "history", "geog"], general=True, cues=r"explain|why|how far|discuss|to what extent|account for|do you agree",
  topics=["exploring citizenship and governance", "living in a diverse society", "being part of a globalised world", "tourism", "climate",
          "tectonics", "food resources", "health and disease"],
  when="An explain or essay question: one PEEL paragraph per point.",
  steps="Point in the question's words -> a specific piece of evidence -> explain how it proves the point -> link back to the question.",
  figure="peel", marks="Levels: a described point (L1), explained with evidence (L2), linked back and balanced for 'how far' (L3).",
  slip="General statements with no specific example.",
  example=ex("Explain why managing diversity can be a challenge.", [
      step("Point", "Start with a clear point that answers the question directly.",
           S("point"), T("p", "Different religious practices can cause tension.")),
      step("Evidence", "Back it with a specific example, not a general statement.",
           S("evidence"), T("e", "e.g. disagreements over noise from places of worship"), U("e", "places of worship", 1)),
      step("Explain and link", "Explain how the example proves your point, then link back to the question.",
           S("explain", "link"), T("x", "Misunderstandings can grow into conflict, so diversity makes social cohesion harder to keep."), U("x", "social cohesion", 2))],
      "Different religious practices can cause tension, for example over noise from places of worship; if misunderstood this can grow into conflict, so managing diversity is a challenge.",
      {"kind": "peel", "title": "One PEEL paragraph", "point": "Different religious practices can cause tension",
       "evidence": "e.g. disagreements over noise from places of worship", "explain": "Misunderstandings can grow into conflict if not managed",
       "link": "So diversity creates challenges for social cohesion"}, math=False))

R(id="geog.data", subjects=["geog"], cues=r"describe|trend|graph|table|figure|data|pattern|distribution|compare",
  topics=["geographical skills and investigations", "tourism", "climate", "food resources", "health and disease", "tectonics"],
  when="Describe a trend or pattern from a graph, table or map.",
  steps="State the overall trend -> quote figures with years and units (start and end) -> point out the fastest change or the anomaly.",
  figure="table", marks="Trend (1), data with units (1), anomaly or change in rate (1).", slip="Describing without quoting any figures.",
  example=ex("Describe the trend in tourist arrivals shown in the table.", [
      step("Overall trend", "Start with the overall trend: arrivals went up.",
           S("row1", "row2", "row3", "row4"), T("t", "overall trend: increased"), B("t", "increased", 1)),
      step("Quote the data", "Prove it with figures and years, start and end.",
           S("lo", "hi"), T("d", "from 11.6 million (2010) to 19.1 million (2019)"), U("d", "11.6 million (2010)", 2), U("d", "19.1 million (2019)", 2)),
      step("Rate of change", "Then say where it changed fastest. Data with units earns the marks.",
           T("r", "fastest rise 2010–2013 (+4.0 million)"), U("r", "+4.0 million", 3))],
      "Arrivals increased from 11.6 million in 2010 to 19.1 million in 2019, rising fastest between 2010 and 2013.",
      {"kind": "table", "title": "Tourist arrivals", "head": ["Year", "Arrivals (million)"],
       "rows": [["2010", "11.6"], ["2013", "15.6"], ["2016", "16.4"], ["2019", "19.1"]],
       "highlight": [{"id": "lo", "row": 0, "col": 1}, {"id": "hi", "row": 3, "col": 1}]}, math=False))


# =========================================================================================== picking recipes

def subject_key(name) -> str:
    n = re.sub(r"[^a-z]", "", str(name or "").lower())
    if n in ("amath", "amaths", "additionalmathematics", "additionalmaths", "addmaths", "addmath"):
        return "amath"
    if "math" in n:
        return "math"
    for key, words in (("chemistry", ("chem",)), ("physics", ("phy",)), ("english", ("eng", "el")), ("ss", ("socialstudies", "ss")),
                       ("geog", ("geog",)), ("history", ("hist",))):
        if any(n.startswith(w) for w in words):
            return key
    return n


def candidates(subject, topic="", question="", n: int = 3) -> list[Recipe]:
    """The few recipes this question could need, best first; always one of the subject's catch-alls among them."""
    key, t, q = subject_key(subject), str(topic or "").lower(), str(question or "")
    pool = [r for r in RECIPES if key in r.subjects] or [r for r in RECIPES if r.general]

    def score(r: Recipe) -> int:
        cues = len(re.findall(r.cues, q, re.I)) if q else 0
        return 4 * any(tp in t for tp in r.topics) + 2 * min(cues, 2) + r.general

    ranked = sorted(pool, key=score, reverse=True)
    top = [r for r in ranked if score(r) > 1][:n]
    if not any(r.general for r in top):
        top.append(next((r for r in ranked if r.general), ranked[0]))
    return top


def recipe_text(r: Recipe) -> str:
    return (f'Recipe "{r.id}": {r.when}\nSteps: {r.steps}\nFigure: {r.figure or "none, pen only"}\nWhat earns marks: {r.marks}\n'
            f'Common slip: {r.slip}\nWorked example, for the question "{r.example["question"]}":\n'
            + json.dumps(r.example["lesson"], ensure_ascii=False))
