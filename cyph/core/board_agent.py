"""Cyph reading & annotating a Freeform study board."""
from __future__ import annotations

import json

from .boards import BoardService
from .study import generate_fast, parse_json, sysfor

BOARD_PROMPT = """Look at this student's study board snapshot and text items.
Answer their question clearly and concisely. If helpful, include ONE short sticky note to place on the board.
Reply with ONE JSON object:
{"reply": concise answer for the student (under 100 words),
 "sticky": optional short sticky text (max 140 chars) or ""}"""


class BoardAgent:
    """Lets Cyph inspect a board and answer or drop a sticky note."""

    def __init__(self, svc):
        self.svc = svc
        self.st = svc.store
        self.boards = BoardService(svc)

    def ask(self, bid: str, question: str = "", add_sticky: bool = False) -> dict:
        bd = self.st.board(bid)
        png = self.boards.snapshot_png(bid)
        texts = [
            f"[{it['kind']}] {it['data'].get('text', '')}"
            for it in (bd.get("items") or [])
            if isinstance(it.get("data"), dict) and it["data"].get("text")
        ]
        subj = self.st.one("SELECT name FROM subjects WHERE id=?", (bd.get("subject_id") or "",))
        system = sysfor(subj["name"] if subj else "")
        q = str(question or "What should I check or add next on this board?").strip()
        prompt = BOARD_PROMPT + f"\n\nBoard title: {bd['title']}\nQuestion: {q}\nText items:\n" + "\n".join(texts[:30])
        raw = generate_fast(self.svc.ai, "", system, prompt, [{"mime": "image/png", "data": png}])
        parsed = parse_json(raw)
        reply = (parsed.get("reply") if isinstance(parsed, dict) else None) or str(raw or "").strip()
        sticky_item = None
        sticky_txt = str(parsed.get("sticky") or "").strip() if isinstance(parsed, dict) else ""
        if add_sticky and sticky_txt:
            items = bd.get("items") or []
            max_x = max((float(it.get("x", 0)) + float(it.get("w", 0)) for it in items), default=80.0)
            sticky_item = self.st.put_item(bid, {
                "kind": "sticky",
                "x": max_x + 32,
                "y": 80,
                "w": 210,
                "h": 150,
                "data": {"text": sticky_txt[:140], "color": "#c9f2c4", "from": "cyph"},
            })
            self.svc.changed("study")
        return {"reply": reply, "sticky": sticky_item}
