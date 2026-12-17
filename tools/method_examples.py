"""Writes every recipe's worked example, cleaned by the checker exactly as the server would send it, for the iPad player's tests."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cyph.core.method import clean_method                 # noqa: E402
from cyph.core.method_figs import clean_figure            # noqa: E402
from cyph.core.method_recipes import RECIPES               # noqa: E402

# Kinds no worked example uses yet, so the player still has one of each to draw.
EXTRA = [{"kind": "timeline", "title": "Road to independence", "events": [{"id": "e1", "when": "1963", "label": "Merger with Malaysia"},
                                                                           {"id": "e2", "when": "1965", "label": "Independence"}]},
         {"kind": "particles", "title": "Melting", "states": ["solid", "liquid"], "change": "melting"}]

OUT = Path(__file__).resolve().parent.parent / "app/src/ipad/study/method/examples.json"


def build() -> list[dict]:
    lessons = [{"id": r.id, "question": r.example["question"], "lesson": clean_method(r.example["lesson"])[0]} for r in RECIPES]
    return lessons + [{"id": "figure." + f["kind"], "question": "", "lesson": {"steps": [], "figure": clean_figure(f)[0], "answer": None}} for f in EXTRA]


if __name__ == "__main__":
    OUT.write_text(json.dumps(build(), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {len(RECIPES)} lessons to {OUT}")
