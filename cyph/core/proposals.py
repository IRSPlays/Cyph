"""Things Cyph would like to remember, waiting for the owner's yes. The model can only PROPOSE a memory from the app;
nothing reaches USER.md / MEMORY.md / people.md until a person accepts it on the Memory page."""
from __future__ import annotations

import json
import os
import secrets
import threading
import time
from pathlib import Path

from ..memory import ENTRY_MAX, FILES, MAX_ENTRY, MemoryStore, Rejected

MAX_PENDING = 20
# What a proposal is ABOUT decides the file, so the model cannot file a person under him by mistake.
ABOUT = {"him": "user", "project": "user", "place": "user", "person": "people", "pet": "people", "cyph": "memory"}
DEFAULT_ABOUT = {"user": "him", "people": "person", "memory": "cyph"}


class Proposals:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()

    def _read(self) -> list[dict]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return [p for p in data if isinstance(p, dict) and p.get("id") and p.get("file") in FILES] if isinstance(data, list) else []
        except (OSError, ValueError):
            return []

    def _write(self, items: list[dict]):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(items, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, self.path)

    def list(self) -> list[dict]:
        return self._read()

    def add(self, file: str = "", text: str = "", why: str = "", about: str = "", who: str = "") -> dict:
        """`about` (him, person, pet, project, place or cyph) picks the file; an old-style call with only `file` still works.
        `who` is the person's or pet's name. Raises Rejected for an unknown subject, or text the memory would refuse anyway
        (too long, a secret...)."""
        about = str(about or "").strip().lower()
        if about:
            if about not in ABOUT:
                raise Rejected(f"unknown subject {about!r}: use one of {', '.join(ABOUT)}")
            file = ABOUT[about]
        elif file in FILES:
            about = DEFAULT_ABOUT[file]
        else:
            raise Rejected(f"unknown file {file!r}")
        clean = MemoryStore.clean(text)
        if len(clean) > MAX_ENTRY:
            raise Rejected("too long")
        who = " ".join(str(who or "").split())[:60]
        if not who and file == "people" and ":" in clean[:41]:
            who = clean.split(":", 1)[0].strip()              # "Adam: ..." names its person
        with self.lock:
            items = self._read()
            if any(p["file"] == file and p["text"].lower() == clean.lower() for p in items):
                raise Rejected("already waiting")
            if len(items) >= MAX_PENDING:
                raise Rejected("too many are waiting for an answer")
            item = {"id": secrets.token_hex(4), "file": file, "about": about, "who": who, "text": clean,
                    "why": " ".join(str(why or "").split())[:200], "t": time.time()}
            self._write(items + [item])
        return item

    def pop(self, pid: str) -> dict | None:
        with self.lock:
            items = self._read()
            hit = next((p for p in items if p["id"] == pid), None)
            if hit:
                self._write([p for p in items if p["id"] != pid])
            return hit


def accept(store: MemoryStore, item: dict, source: str) -> dict:
    """Put an accepted proposal into memory. A person who already has a card ("Adam: ...") gets the new detail added to
    that card instead of a loose second line, as long as the card stays under the card limit (ENTRY_MAX)."""
    file, text, who = item["file"], item["text"], (item.get("who") or "").strip()
    if file == "people" and who:
        lead = f"{who}:"
        body = text[len(lead):].strip() if text.lower().startswith(lead.lower()) else text
        card = next((e for e in store.entries("people") if e.lower().startswith(lead.lower())), None)
        if card:
            merged = card.rstrip(" .") + ". " + body[:1].upper() + body[1:]
            if len(merged) <= ENTRY_MAX["people"]:
                return store.apply([{"file": "people", "action": "replace", "match": card, "text": merged}], source)
        text = f"{lead} {body}"
    return store.apply([{"file": file, "action": "add", "text": text}], source)
