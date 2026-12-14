"""Stage C: Graded exam paper diagnostic import (whole paper, never touches notes or chunks)."""
from __future__ import annotations

import io
import json
from PIL import Image

from cyph.core.study import StudyService, StudyStore


def _exam_pdf() -> bytes:
    im = Image.new("RGB", (600, 800), (245, 245, 240))
    buf = io.BytesIO()
    im.save(buf, "PDF")
    return buf.getvalue()


class FakeExamAI:
    def __init__(self, reply: dict):
        self.reply = reply
        self.calls = []

    def generate(self, system, prompt, images=()):
        self.calls.append((prompt, len(images)))
        return json.dumps(self.reply)

    def embed(self, texts):
        raise AssertionError("exam import must never embed into chunks")


def test_exam_import_logs_attempts_mistakes_flags_questions_never_notes(tmp_path):
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")
    ai = FakeExamAI({
        "title": "Mid-Year Chem Paper 2",
        "score": 28,
        "max": 40,
        "summary": "Lost marks on mole ratio conversions and ionic bonding definitions.",
        "items": [
            {
                "ref": "Q2(a)",
                "topic": "Mole concept",
                "text": "Calculate the number of moles in 18 g of water.",
                "marks": 2,
                "score": 1,
                "his": "18 / 16 = 1.125 mol",
                "right": "18 / 18 = 1.0 mol",
                "why": "Used Ar of oxygen instead of Mr of H2O.",
                "etype": "careless",
            },
            {
                "ref": "Q4(b)",
                "topic": "Chemical bonding",
                "text": "Explain why NaCl conducts electricity when molten.",
                "marks": 2,
                "score": 0,
                "his": "Delocalised electrons move.",
                "right": "Ions are free to move and carry charge.",
                "why": "Confused metallic bonding electrons with mobile ions.",
                "etype": "concept",
            },
        ],
        "cards": [
            {"front": "Why does molten NaCl conduct electricity?", "back": "Its Na+ and Cl- ions are free to move."}
        ],
    })
    svc = StudyService(st, ai, background=False)
    src = svc.import_source(None, "midyear.pdf", "application/pdf", _exam_pdf())
    assert src["status"] == "waiting"

    filed = svc.file_source(src["id"], chem["id"], mode="exam")
    assert filed["error"] == ""
    assert filed["status"] == "ready"
    assert filed["kind"] == "exam"

    # NEVER writes to notes or chunks
    assert st.notes(chem["id"]) == []
    assert st.q("SELECT * FROM chunks") == []

    # Logs teacher attempts, mistakes, patterns, questions (origin='exam'), flags, draft cards
    attempts = st.q("SELECT * FROM attempts WHERE subject_id=?", (chem["id"],))
    assert len(attempts) == 2
    assert all(a["kind"] == "teacher" for a in attempts)

    mistakes = st.q("SELECT * FROM mistakes WHERE subject_id=?", (chem["id"],))
    assert len(mistakes) == 2
    assert {m["etype"] for m in mistakes} == {"careless", "concept"}

    qs = st.q("SELECT * FROM questions WHERE source_id=?", (src["id"],))
    assert len(qs) == 2
    assert all(q["origin"] == "exam" for q in qs)

    flags = st.q("SELECT * FROM flags")
    assert len(flags) >= 1

    cards = st.cards(chem["id"], state="draft")
    assert len(cards) == 1

    inbox = svc.inbox_view()
    rec = inbox["current"]["receipt"]
    assert rec["exam"]["score"] == 28
    assert rec["exam"]["max"] == 40
    assert rec["exam"]["mistakes"] == 2
    assert rec["drafts"] == 1
