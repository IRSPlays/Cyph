"""The test bank for "Show me the method": O-level style questions from all his subjects, run through the real teach() (so real
Ember when run from the command line) and scored. Target: 9 in 10 right first time.

  python -m tools.method_bank [--env PATH_TO_.env] [--only physics] [--out bank-report.html]

Grades: first (clean lesson, a fitting recipe, the right answer, on the first call), fixed (right after the repair round),
wrong (a lesson, but the wrong answer or a recipe that doesn't fit), fail (fell back to the mark scheme, or nothing)."""
import html
import json
import re
import sys
import tempfile
import time
from pathlib import Path

from cyph.core.method import clean_method

B = lambda i, s, t, q, m, sch, a, rec, key: {"id": i, "subject": s, "topic": t, "q": q, "marks": m, "scheme": sch, "answer": a,  # noqa: E731
                                            "recipes": rec, "key": key}
BANK = [
    # Math
    B("m1", "Math", "Quadratic equations and functions", "Solve x^2 - 5x - 14 = 0.", 2, ["(x - 7)(x + 2) = 0", "x = 7 or x = -2"], "x = 7 or x = -2", ["math.cross"], "-2"),
    B("m2", "Math", "Quadratic equations and functions", "Solve 2x^2 + 3x - 7 = 0, giving your answers correct to 2 decimal places.", 3,
      ["x = (-3 ± sqrt(9 + 56)) / 4", "sqrt(65)", "x = 1.27 or x = -2.77"], "x = 1.27 or x = -2.77", ["math.quadratic-formula"], "1.27"),
    B("m3", "Math", "Inequalities", "Solve 3x - 4 < 11 and show the solution on a number line.", 2, ["3x < 15", "x < 5, open circle at 5"], "x < 5", ["math.inequality"], "x<5"),
    B("m4", "Math", "Linear and simultaneous equations", "Solve the simultaneous equations 2x + 3y = 12 and 5x - 3y = 9.", 3,
      ["Add: 7x = 21", "x = 3", "y = 2"], "x = 3, y = 2", ["math.simultaneous"], "y=2"),
    B("m5", "Math", "Indices and standard form", "Simplify (2a^3)^2 × 3a^-4.", 2, ["4a^6", "12a^2"], "12a^2", ["math.indices"], "12a^2"),
    B("m6", "Math", "Percentage", "A phone costs $840 after a 30% discount. Find the original price.", 2, ["70% = $840", "100% = $1200"], "$1200",
      ["math.word-problem"], "1200"),
    B("m7", "Math", "Pythagoras and trigonometry", "In triangle ABC, angle B = 90°, AB = 8 cm and BC = 15 cm. Find AC and angle ACB.", 4,
      ["AC^2 = 8^2 + 15^2 = 289", "AC = 17 cm", "tan ACB = 8/15", "angle ACB = 28.1°"], "AC = 17 cm, angle ACB = 28.1°", ["math.trig"], "28.1"),
    B("m8", "Math", "Probability", "Two fair dice are thrown. Find the probability that the total is 8.", 2, ["(2,6), (3,5), (4,4), (5,3), (6,2): 5 outcomes of 36", "5/36"], "5/36",
      ["math.probability"], "5/36"),
    B("m9", "Math", "Coordinate geometry", "Find the length of the line joining A(-2, 1) and B(4, 9).", 2, ["sqrt((4 + 2)^2 + (9 - 1)^2)", "sqrt(100) = 10 units"], "10 units",
      ["math.coord"], "10"),
    B("m10", "Math", "Angles, triangles and polygons", "Find the size of each interior angle of a regular hexagon.", 2, ["exterior = 360/6 = 60°", "interior = 180 - 60 = 120°"],
      "120°", ["math.geometry-reasons"], "120"),
    # Amath
    B("a1", "Amath", "Differentiation and its applications", "Differentiate y = (3x^2 - 1)^5 with respect to x.", 2, ["chain rule: 5(3x^2 - 1)^4", "× 6x = 30x(3x^2 - 1)^4"],
      "30x(3x^2 - 1)^4", ["amath.differentiate"], "30x"),
    B("a2", "Amath", "Differentiation and its applications", "Find the coordinates of the stationary points of y = x^3 - 3x^2 - 9x + 5 and determine their nature.", 6,
      ["dy/dx = 3x^2 - 6x - 9", "= 0 gives x = 3 or x = -1", "points (3, -22) and (-1, 10)", "d2y/dx2 = 6x - 6", "x = 3: 12 > 0 minimum", "x = -1: -12 < 0 maximum"],
      "(-1, 10) maximum, (3, -22) minimum", ["amath.stationary"], "-22"),
    B("a3", "Amath", "Integration and its applications", "Find the area enclosed by y = 6x - x^2 and the x-axis.", 4, ["roots x = 0 and x = 6", "∫ (6x - x^2) dx from 0 to 6",
      "[3x^2 - x^3/3] = 108 - 72", "36 units^2"], "36 units^2", ["amath.integrate"], "36"),
    B("a4", "Amath", "Trigonometric functions and identities", "State the amplitude and period of y = 3 sin 2x + 1, and its maximum value.", 3,
      ["amplitude 3", "period 180°", "maximum 4"], "amplitude 3, period 180°, maximum 4", ["amath.trig-graph"], "180"),
    B("a5", "Amath", "Trigonometric equations", "Solve 2 cos x = 1 for 0° ≤ x ≤ 360°.", 2, ["cos x = 1/2, basic angle 60°", "x = 60° or 300°"], "x = 60° or 300°",
      ["amath.trig-equation"], "300"),
    B("a6", "Amath", "Exponential and logarithmic functions", "Solve log2(x + 3) + log2(x - 3) = 4.", 4, ["log2((x + 3)(x - 3)) = 4", "x^2 - 9 = 16", "x = ±5",
      "x = 5 (x = -5 rejected)"], "x = 5", ["amath.logs"], "x=5"),
    B("a7", "Amath", "Surds", "Rationalise the denominator of 6 / (3 - √3).", 3, ["× (3 + √3)/(3 + √3)", "denominator 9 - 3 = 6", "3 + √3"], "3 + √3",
      ["amath.surds"], "3+√3"),
    B("a8", "Amath", "Polynomials and partial fractions", "Find the remainder when 2x^3 - x^2 + 4x - 3 is divided by x - 2.", 2, ["f(2) = 16 - 4 + 8 - 3", "= 17"], "17",
      ["amath.polynomials"], "17"),
    B("a9", "Amath", "Binomial expansion", "Find the coefficient of x^3 in the expansion of (2 + x)^6.", 2, ["6C3 × 2^3 × x^3", "20 × 8 = 160"], "160", ["amath.binomial"], "160"),
    B("a10", "Amath", "Quadratic functions and equations", "Find the range of values of k for which x^2 + kx + 9 = 0 has no real roots.", 3,
      ["b^2 - 4ac < 0", "k^2 - 36 < 0", "-6 < k < 6"], "-6 < k < 6", ["amath.discriminant"], "-6<k<6"),
    # Physics
    B("p1", "Physics", "Dynamics", "A 0.50 kg ball is pushed with a force of 8.0 N against friction of 3.0 N. Find its acceleration.", 3,
      ["Resultant 8.0 - 3.0 = 5.0 N", "a = 5.0/0.50", "10 m/s^2"], r"10\ \text{m/s}^2", ["physics.forces", "physics.formula"], "10"),
    B("p2", "Physics", "Turning effect of forces", "A uniform 2.0 m beam is pivoted at its centre. A 30 N load hangs 0.40 m left of the pivot. Find the force needed 0.60 m right of the pivot to balance it.", 3,
      ["clockwise = anticlockwise", "F × 0.60 = 30 × 0.40", "F = 20 N"], "20 N", ["physics.moments"], "20"),
    B("p3", "Physics", "Kinematics", "A car accelerates uniformly from rest to 20 m/s in 8 s, then moves at constant speed for 12 s. Find the total distance travelled.", 3,
      ["area of triangle 1/2 × 8 × 20 = 80 m", "rectangle 12 × 20 = 240 m", "320 m"], "320 m", ["physics.motion-graph"], "320"),
    B("p4", "Physics", "D.C. circuits", "A 6 Ω and a 3 Ω resistor are in parallel across a 12 V supply. Find the current from the supply.", 3,
      ["1/R = 1/6 + 1/3", "R = 2 Ω", "I = 12/2 = 6 A"], "6 A", ["physics.circuits"], "6A"),
    B("p5", "Physics", "Light", "An object is placed 30 cm from a converging lens of focal length 10 cm. Describe the image formed.", 3,
      ["rays through focus and centre", "image 15 cm behind the lens", "real, inverted, diminished"], "real, inverted, diminished", ["physics.light"], "inverted"),
    B("p6", "Physics", "General wave properties", "A sound wave travels at 330 m/s with a frequency of 220 Hz. Find its wavelength.", 2, ["λ = v/f", "= 330/220 = 1.5 m"], "1.5 m",
      ["physics.waves", "physics.formula"], "1.5"),
    B("p7", "Physics", "Energy, work and power", "A 60 kg student climbs 4.0 m of stairs in 8.0 s. Find the useful power. (g = 10 N/kg)", 3,
      ["work = mgh = 60 × 10 × 4.0 = 2400 J", "P = W/t", "= 300 W"], "300 W", ["physics.formula"], "300"),
    B("p8", "Physics", "Kinetic particle model of matter", "Explain why a gas exerts a pressure on the walls of its container.", 3,
      ["molecules move randomly at high speed", "they collide with the walls and change momentum, exerting a force", "pressure = force per unit area"],
      "molecules hit the walls, exerting a force per unit area", ["physics.explain"], "force"),
    # Chemistry
    B("c1", "Chemistry", "Chemical calculations (mole concept)", "Calculate the mass of carbon dioxide formed when 25 g of calcium carbonate is heated. CaCO3 → CaO + CO2 (Ar: Ca 40, C 12, O 16)", 3,
      ["Mr CaCO3 = 100, moles = 0.25", "1 : 1 so 0.25 mol CO2", "0.25 × 44 = 11 g"], "11 g", ["chem.mole"], "11"),
    B("c2", "Chemistry", "Chemical calculations (mole concept)", "Balance the equation: Al + O2 → Al2O3", 1, ["4Al + 3O2 → 2Al2O3"], "4Al + 3O2 → 2Al2O3", ["chem.equations"], "4Al"),
    B("c3", "Chemistry", "Chemical bonding and structure", "Draw a dot-and-cross diagram for a molecule of water, H2O, showing outer electrons only.", 2,
      ["two O-H shared pairs", "two lone pairs on O"], "O shares one pair with each H and keeps two lone pairs", ["chem.bonding"], "lone"),
    B("c4", "Chemistry", "Chemical energetics", "Draw an energy profile diagram for an exothermic reaction and label the activation energy and enthalpy change.", 3,
      ["products lower than reactants", "Ea from reactants to peak", "ΔH negative, arrow down"], "products below reactants, ΔH negative", ["chem.energetics"], "ΔH"),
    B("c5", "Chemistry", "Electrolysis", "Molten lead(II) bromide is electrolysed using inert electrodes. State the product at each electrode.", 2,
      ["cathode: Pb2+ gains electrons, lead", "anode: Br- loses electrons, bromine"], "lead at the cathode, bromine at the anode", ["chem.electrolysis"], "bromine"),
    B("c6", "Chemistry", "Qualitative analysis", "Aqueous sodium hydroxide is added to a solution. A green precipitate forms, insoluble in excess. Identify the cation.", 1,
      ["iron(II), Fe2+"], "iron(II) ions, Fe2+", ["chem.qa"], "Fe"),
    B("c7", "Chemistry", "Redox", "In Zn + CuSO4 → ZnSO4 + Cu, state which substance is oxidised, using oxidation states.", 2,
      ["Zn: 0 → +2", "Zn is oxidised"], "zinc is oxidised (0 → +2)", ["chem.redox"], "+2"),
    B("c8", "Chemistry", "Rate of reactions", "Explain why increasing the temperature increases the rate of reaction.", 3,
      ["particles gain kinetic energy", "more particles have energy ≥ activation energy", "more frequent effective collisions"],
      "more effective collisions per unit time", ["chem.explain"], "collisions"),
    # English
    B("e1", "English", "Narrative comprehension", "From paragraph 2: 'The old house groaned as the wind clawed at its shutters.' What impression of the house does the writer create? Use your own words.", 2,
      ["the house seems old and fragile / threatening", "personification makes it seem alive and suffering"], "old, fragile and almost alive, as if in pain",
      ["english.impression", "english.language"], ""),
    B("e2", "English", "Summary", "Using material from paragraphs 3 to 5, summarise the benefits of urban farming. Write no more than 80 words.", 8,
      ["fresher food", "less transport pollution", "brings neighbours together", "teaches children where food comes from"], "", ["english.summary"], ""),
    B("e3", "English", "Situational writing", "Write an email to your principal proposing a recycling drive. Include the purpose, the plan, and why students will take part.", 30,
      ["purpose stated in first paragraph", "clear plan", "persuasive reasons", "formal register"], "", ["english.situational"], ""),
    B("e4", "English", "Visual text comprehension", "Look at the poster. How does the poster use the large image to persuade the reader?", 2,
      ["image of a polluted beach grabs attention", "makes the reader feel guilty / want to act"], "", ["english.visual"], ""),
    # SS and Geog
    B("s1", "SS", "Source-based skills", "Study Source A, a cartoon about online fake news. What is the message of the cartoonist? Explain your answer with reference to the source.", 5,
      ["message: people share fake news without checking", "supported by details in the cartoon", "explained"], "", ["hum.inference"], ""),
    B("s2", "SS", "Source-based skills", "How reliable is Source B, a government press release, about the success of the policy? Explain your answer.", 6,
      ["provenance: government, wants to look good", "cross-reference with Source C", "judgement"], "", ["hum.reliability"], ""),
    B("g1", "Geog", "Tectonics", "Explain how fold mountains are formed.", 4, ["two plates converge", "compressional force", "rock layers buckle and fold", "upfolds and downfolds"],
      "", ["hum.explain"], ""),
    B("g2", "Geog", "Climate", "Describe the trend shown in the table of mean monthly temperatures for Singapore and give one piece of data to support it.", 3,
      ["temperatures stay high all year, 26-28 °C", "small range, about 2 °C", "data quoted"], "", ["geog.data"], ""),
]

_TEX = [(re.compile(r"\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}"), r"\1/\2"),
        (re.compile(r"\\(?:text|mathrm|mathbf|textbf|ce|operatorname|boldsymbol)\{([^{}]*)\}"), r"\1"),
        (re.compile(r"\\sqrt\{([^{}]*)\}"), r"√\1"), (re.compile(r"\\(left|right|,|;|!|quad|qquad|displaystyle)"), ""), (re.compile(r"\\ "), "")]
_SYM = {r"\le": "≤", r"\ge": "≥", r"\times": "×", r"\circ": "°", r"\pm": "±", r"\Delta": "Δ", r"\rightarrow": "→", r"\to": "→"}


def norm(s: str) -> str:
    s = str(s or "")
    for k, v in _SYM.items():
        s = s.replace(k, v)
    for _ in range(3):
        for rx, rep in _TEX:
            s = rx.sub(rep, s)
    s = s.replace("^\\circ", "°").replace("^{°}", "°").replace("^°", "°")
    return re.sub(r"[\s${}\\_]", "", s).replace("−", "-").lower()


def has_answer(lesson: dict, key: str) -> bool:
    """The answer card and the last step's lines hold the key (LaTeX, spaces and case ignored)."""
    if not key:
        return True
    last = lesson["steps"][-1]["pen"] if lesson.get("steps") else []
    text = " ".join([str((lesson.get("answer") or {}).get("text", ""))] + [str(p.get("text", "")) for p in last if p.get("do") == "write"])
    return norm(key) in norm(text)


class _Spy:
    """Wraps the AI so the bank sees every raw reply teach() got."""

    def __init__(self, ai):
        self.ai, self.raw = ai, []
        if hasattr(ai, "generate_fast"):
            self.generate_fast = self._fast

    def _fast(self, effort, system, prompt, parts=()):
        out = self.ai.generate_fast(effort, system, prompt, parts)
        self.raw.append(out)
        return out

    def generate(self, system, prompt, parts=()):
        out = self.ai.generate(system, prompt, parts)
        self.raw.append(out)
        return out


def run(ai, bank, where) -> list:
    """Each question in a fresh store (so his own notes don't leak in), taught, and graded."""
    from cyph.core.method_teach import teach
    from cyph.core.study import StudyService, StudyStore, parse_json
    out = []
    for n, item in enumerate(bank):
        st = StudyStore(Path(tempfile.mkdtemp(dir=where)) / f"bank{n}")
        try:
            sub = st.subject(item["subject"])
            t = st.one("SELECT id FROM topics WHERE subject_id=? AND lower(name)=lower(?)", (sub["id"], item["topic"]))
            st.run("INSERT INTO questions(id,subject_id,topic_id,text,marks,scheme,answer,state,created) VALUES('q',?,?,?,?,?,?,'active','')",
                   (sub["id"], t["id"] if t else None, item["q"], item["marks"], json.dumps([{"point": p, "marks": 1} for p in item["scheme"]]), item["answer"]))
            spy = _Spy(ai)
            t0 = time.time()
            res = teach(StudyService(st, spy, background=False), "q")
            secs = round(time.time() - t0, 1)
        finally:
            st.close()
        first = parse_json(spy.raw[0]) if spy.raw else None
        first_problems = clean_method(first.get("lesson"))[1] if isinstance(first, dict) else ["not JSON"]
        if isinstance(first, dict) and not first.get("lesson"):
            first_problems = first_problems or ["no lesson"]
        les = res.get("lesson")
        good = bool(les) and res["recipe"] not in ("scheme", "none")
        answer_ok = bool(les) and has_answer(les, item["key"])
        recipe_ok = res["recipe"] in item["recipes"]
        grade = "fail" if not good else "wrong" if not (answer_ok and recipe_ok) else "first" if not first_problems else "fixed"
        out.append({"id": item["id"], "subject": item["subject"], "q": item["q"], "grade": grade, "calls": len(spy.raw), "secs": secs,
                    "recipe": res["recipe"], "recipe_ok": recipe_ok, "answer_ok": answer_ok, "first_problems": first_problems,
                    "say": res.get("say", ""), "lesson": les})
    return out


def report(results) -> str:
    e = html.escape
    n, first = len(results), sum(r["grade"] == "first" for r in results)
    rows = []
    for r in results:
        steps = "".join(f"<li><b>{e(s['name'])}</b> {e(s['say'])}<br><code>"
                        + e(" | ".join(str(p.get("text", "")) for p in s["pen"] if p.get("do") == "write")) + "</code></li>"
                        for s in (r["lesson"] or {}).get("steps", []))
        rows.append(f"<section class='{r['grade']}'><h3>{e(r['id'])} · {e(r['subject'])} · <i>{e(r['grade'])}</i> · {e(r['recipe'])}"
                    f"{'' if r['recipe_ok'] else ' (recipe?)'}{'' if r['answer_ok'] else ' (answer?)'} · {r['calls']} call(s), {r['secs']} s</h3>"
                    f"<p>{e(r['q'])}</p><p class='say'>{e(r['say'])}</p>"
                    + (f"<p class='bad'>First try: {e('; '.join(r['first_problems']))}</p>" if r["first_problems"] else "")
                    + f"<ol>{steps}</ol></section>")
    return ("<!doctype html><meta charset='utf-8'><title>Method bank</title><style>body{font:14px/1.5 system-ui;background:#0b0f08;color:#e6efd8;max-width:980px;margin:24px auto}"
            "section{border:1px solid #2c3820;border-radius:12px;padding:10px 16px;margin:10px 0}.first{border-color:#3e7d4a}.wrong,.fail{border-color:#f08a73}"
            ".fixed{border-color:#d9984a}code{color:#86c7e3}.bad{color:#f08a73}.say{color:#93a284}</style>"
            f"<h1>Right first time: {first} of {n}</h1>" + "".join(rows))


def main(argv):
    import os
    args = dict(zip(argv[::2], argv[1::2]))
    if "--env" in args:                                              # his keys, into this process only; never printed
        for line in Path(args["--env"]).read_text(encoding="utf-8").splitlines():
            k, _, v = line.partition("=")
            if k.strip() and v.strip() and not k.strip().startswith("#"):
                os.environ.setdefault(k.strip(), v.strip().strip("\"'"))
    from cyph.core.study import make_study_ai
    bank = [i for i in BANK if args.get("--only", "").lower() in (i["subject"] + " " + i["id"]).lower()]
    if "--ids" in args:
        bank = [i for i in bank if i["id"] in args["--ids"].split(",")]
    with tempfile.TemporaryDirectory() as tmp:
        results = run(make_study_ai(), bank, tmp)
    Path(args.get("--out", "bank-report.html")).write_text(report(results), encoding="utf-8")
    Path(args.get("--out", "bank-report.html")).with_suffix(".json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    for r in results:
        print(f"{r['id']:5} {r['grade']:6} {r['recipe']:22} calls={r['calls']} {r['secs']}s " + ("; ".join(r["first_problems"])[:110]))
    print(f"right first time: {sum(r['grade'] == 'first' for r in results)} of {len(results)}")


if __name__ == "__main__":
    main(sys.argv[1:])
