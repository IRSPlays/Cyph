"""LaTeX said out loud. Replies carry maths as $...$ so the screen can draw it; a voice gets the same maths in words."""
from __future__ import annotations

import re

_SPAN = re.compile(r"\$\$(.+?)\$\$|\\\[(.+?)\\\]|\\\((.+?)\\\)|\$([^$\n]+)\$", re.S)
_MONEY = re.compile(r"^\s|\s$|^\d[\d,.]*\s+[A-Za-z]{2,}")          # the same test the app uses: "$5 and $10" is not maths
_WORDS = {"times": "times", "cdot": "times", "div": "divided by", "pm": "plus or minus", "leq": "is at most", "le": "is at most", "geq": "is at least",
          "ge": "is at least", "neq": "is not equal to", "ne": "is not equal to", "lt": "is less than", "gt": "is more than", "approx": "is about",
          "sin": "sine", "cos": "cosine", "tan": "tan", "circ": "degrees", "Rightarrow": "so", "implies": "so", "to": "to", "rightarrow": "to",
          "therefore": "therefore", "infty": "infinity", "degree": "degrees"}
_SIGNS = {"=": " equals ", "+": " plus ", "\u2212": "-", "\u00d7": " times ", "*": " times ", "\u00b0": " degrees ", "<": " is less than ", ">": " is more than "}


def _words(m: str) -> str:
    m = re.sub(r"\\(?:left|right|[,;!: ])", " ", m)
    m = re.sub(r"\\(?:ce|text|mathrm|mathbf|textbf|operatorname)\s*\{([^{}]*)\}", r" \1 ", m)
    m = re.sub(r"\^\s*\{?\s*\\circ\s*\}?", " degrees ", m)
    for _ in range(5):                                               # from the inside out
        was = m
        m = re.sub(r"\^\s*(?:\{\s*2\s*\}|2(?!\d))", " squared ", m)
        m = re.sub(r"\^\s*(?:\{\s*3\s*\}|3(?!\d))(?=\s*[a-z])", " cubed ", m)
        m = re.sub(r"\^\s*(?:\{([^{}]*)\}|(\w))", lambda k: f" to the power {k[1] or k[2]} ", m)
        m = re.sub(r"_\s*(?:\{([^{}]*)\}|(\w))", lambda k: f" {k[1] or k[2]} ", m)
        m = re.sub(r"\\sqrt\s*\{([^{}]*)\}", r" the square root of \1 ", m)
        m = re.sub(r"\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}", r" \1 over \2 ", m)
        if m == was:
            break
    m = re.sub(r"\\([A-Za-z]+)", lambda k: f" {_WORDS.get(k[1], '' if 'frac' in k[1] or k[1].startswith('math') else k[1])} ", m)
    for a, b in _SIGNS.items():
        m = m.replace(a, b)
    m = re.sub(r"(?<![A-Za-z])-|-(?![A-Za-z])", " minus ", m)
    return re.sub(r"\s+", " ", re.sub(r"[\\{}$&]", " ", m)).strip()


def say_maths(text: str) -> str:
    """`text` with every formula in words; money and everything else as it was."""
    def one(k: re.Match) -> str:
        if k[4] is not None and _MONEY.search(k[4]):
            return k[0]
        return _words(next(g for g in k.groups() if g is not None))
    return _SPAN.sub(one, text or "")
