"""Retrieval over the memory files: send the entries that matter to a message, never lose the rest.

The Markdown files stay the only source of truth. This module keeps a cache (data/user/embeddings.json, rebuildable, safe to
delete) with one embedding per entry, and ranks entries for a message by meaning, shared words and names. Anything that goes
wrong here (no embedder, slow, corrupt cache) returns "no answer" and the caller falls back to MemoryStore.pick.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from pathlib import Path
from collections import Counter
from datetime import datetime
from typing import Callable

from .memory import FILES, MemoryStore
from .memory import _STOP as _STOP_WORDS

EMBED_MODEL = "gemini-embedding-001"
GEMMA_MODEL = "google/embeddinggemma-2"
RETRIEVAL_BUDGET = 14000            # characters on top of the pinned entries (~2.9k chars): ~17k in all, ~4k tokens.
                                    # Was 8000 and he forgot things; 60000 buried every answer in recited memories
CORE_N = 6                          # the first entries of USER.md always go in (who he is)
RECENT_N = 2                        # the newest entries of each file always go in
EMBED_TIMEOUT_S = 2.0
COOLDOWN_S = 60.0                   # after the embedder fails or times out, do not ask it again for this long
W_WORDS = 0.5                       # weight of shared words next to cosine similarity
# recency (as in Generative Agents: relevance + recency): an entry written today gets up to W_RECENT more, halving every
# HALF_LIFE_DAYS. Small next to a real match (cosine is 0..1), so it settles ties between related entries in favour of
# what is true now ("mom is okay with it" over "parents were hostile") without pushing out what matters.
W_RECENT = 0.15
HALF_LIFE_DAYS = 7.0
_BATCH = 100

Embedder = Callable[[list, str], list]      # embed(texts, kind) with kind "query" or "document"


# ---- embedders ------------------------------------------------------------------------------------------------------
def gemini_embedder(model: str = EMBED_MODEL) -> Embedder:
    from google import genai
    from google.genai import types
    from .keys import load_gemini_key
    key = load_gemini_key()
    if not key:
        raise RuntimeError("no Gemini key (set GEMINI_API_KEY or cyph/.env)")
    client = genai.Client(api_key=key)

    def embed(texts, kind):
        task = "RETRIEVAL_QUERY" if kind == "query" else "RETRIEVAL_DOCUMENT"
        r = client.models.embed_content(model=model, contents=list(texts),
                                        config=types.EmbedContentConfig(task_type=task, output_dimensionality=768))
        return [list(e.values) for e in r.embeddings]
    embed.model = f"gemini:{model}:768"            # the size is part of the name: a cache of another size is not reused
    embed.client = client
    return embed


def gemma_embedder() -> Embedder:
    """EmbeddingGemma 2, local, text-only (about 270M parameters). Needs `pip install sentence-transformers`."""
    try:
        from sentence_transformers import SentenceTransformer
    except ImportError as e:
        raise RuntimeError("EmbeddingGemma needs: pip install -U sentence-transformers") from e
    model = SentenceTransformer(GEMMA_MODEL, config_kwargs={"vision_config": None, "audio_config": None})

    def embed(texts, kind):
        pre = "task: search result | query: " if kind == "query" else "title: none | text: "
        out = model.encode([pre + t for t in texts], normalize_embeddings=True)
        return [[float(x) for x in v] for v in out]
    embed.model = f"gemma:{GEMMA_MODEL}"
    return embed


def default_embedder() -> Embedder:
    from .keys import env_get
    return gemma_embedder() if env_get("CYPH_EMBED", "gemini").strip().lower() == "gemma" else gemini_embedder()


def cosine(a, b) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na, nb = sum(x * x for x in a) ** 0.5, sum(y * y for y in b) ** 0.5
    return dot / (na * nb) if na and nb else 0.0


def _hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


# ---- the index ------------------------------------------------------------------------------------------------------
class MemoryIndex:
    def __init__(self, store: MemoryStore, embed: Embedder | None = None, timeout: float = EMBED_TIMEOUT_S,
                 cooldown: float = COOLDOWN_S):
        self.store, self._embed, self.timeout, self.cooldown = store, embed, timeout, cooldown
        self._down_until = 0.0
        self.lock = threading.RLock()
        self._pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="memidx")

    @property
    def path(self) -> Path:
        return self.store.root / "embeddings.json"

    def embedder(self) -> Embedder:
        if self._embed is None:
            self._embed = default_embedder()
        return self._embed

    def _load(self) -> tuple[dict, bool]:
        """(vectors by entry hash, whether the file on disk was valid and for this embedder)."""
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            vecs = data["vecs"]
            if data.get("model") == getattr(self.embedder(), "model", "") and isinstance(vecs, dict):
                good = {h: v for h, v in vecs.items() if isinstance(v, list) and v
                        and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v)}
                dim = Counter(len(v) for v in good.values()).most_common(1)
                good = {h: v for h, v in good.items() if dim and len(v) == dim[0][0]}      # a vector of the wrong size is rebuilt
                return good, len(good) == len(vecs)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass
        return {}, False

    def _save(self, vecs: dict):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"model": getattr(self.embedder(), "model", ""), "vecs": vecs}), encoding="utf-8")
        os.replace(tmp, self.path)

    def _entries(self) -> list[tuple[str, str]]:
        return [(k, e) for k in FILES for e in self.store.entries(k)]

    def sync(self) -> int:
        """Embed the entries that have no vector yet and drop vectors of entries that are gone. Returns how many were
        embedded. Raises whatever the embedder raises (callers that must not fail catch it)."""
        with self.lock:
            vecs, valid = self._load()
            wanted = {_hash(e): e for _k, e in self._entries()}
            missing = [h for h in wanted if h not in vecs]
            stale = [h for h in vecs if h not in wanted]
            for i in range(0, len(missing), _BATCH):
                chunk = missing[i:i + _BATCH]
                got = self.embedder()([wanted[h] for h in chunk], "document")
                if len(got) != len(chunk):
                    raise RuntimeError(f"embedder returned {len(got)} vectors for {len(chunk)} entries")
                for h, v in zip(chunk, got):
                    vecs[h] = [float(x) for x in v]
            for h in stale:
                del vecs[h]
            if missing or stale or not valid:
                self._save(vecs)
            return len(missing)

    # ---- ranking ----------------------------------------------------------------------------------------------
    _NAMEWORD = re.compile(r"[^\W_]{2,}")                  # two letters is enough for a name (Jo, Li); accents and other scripts count
    _WORD2 = re.compile(r"[^\W_]{2,}")

    def _names(self, entry: str) -> list[str]:
        """The names a people.md entry answers to: the words before its first colon ("Adam Tan (Tiger): ...")."""
        head = entry.split(":", 1)[0] if ":" in entry else ""
        return [w.lower() for w in self._NAMEWORD.findall(head)]

    def _words2(self, text: str) -> set[str]:
        """Words of two letters or more (the store's own _words wants three, which loses "Jo" and "PC")."""
        return {w for w in self._WORD2.findall((text or "").lower()) if w not in _STOP_WORDS}

    def _pinned(self, query: str, ents: dict) -> set[tuple[str, int]]:
        pins: set[tuple[str, int]] = set()
        for i in range(min(CORE_N, len(ents["user"]))):
            pins.add(("user", i))
        for k, lst in ents.items():
            for i in range(max(0, len(lst) - RECENT_N), len(lst)):
                pins.add((k, i))
        low = (query or "").lower()
        for i, e in enumerate(ents["people"]):
            if any(re.search(rf"\b{re.escape(n)}\b", low) for n in self._names(e)):
                pins.add(("people", i))
        return pins

    def _render(self, ents: dict, chosen: set) -> dict[str, list[str]]:
        return {k: [e for i, e in enumerate(lst) if (k, i) in chosen] for k, lst in ents.items()}

    def _semantic(self, query: str):
        """(query vector, vectors by entry hash). Raises on any embedder problem."""
        with self.lock:                                   # one reader at a time: sync() replaces the file under this lock
            self.sync()
            qv = [float(x) for x in self.embedder()([query], "query")[0]]
            vecs, _ok = self._load()
        return qv, vecs

    def _ask(self, query: str):
        """The semantic answer, or None. A failure or a timeout switches the embedder off for `cooldown` seconds, so a
        hung service costs one wait, not one per message."""
        if time.time() < self._down_until:
            return None
        try:
            return self._pool.submit(self._semantic, query).result(timeout=self.timeout)
        except (Exception, FutureTimeout):
            self._down_until = time.time() + self.cooldown
            return None

    def _scores(self, query: str, ents: dict, qwords: set, semantic, now: float | None = None):
        qv, vecs = semantic if semantic else (None, {})
        times, now = self.store.written_times(), time.time() if now is None else now
        out = []
        for k, lst in ents.items():
            for i, e in enumerate(lst):
                s = W_WORDS * len(qwords & self._words2(e)) / max(1, len(qwords))
                t = times.get(e)
                if t is not None:
                    s += W_RECENT * 0.5 ** (max(0.0, now - t) / 86400 / HALF_LIFE_DAYS)
                v = vecs.get(_hash(e))
                if qv is not None and v and len(v) == len(qv):
                    s += cosine(qv, v)
                out.append((s, k, i))
        return out

    def retrieve(self, query: str, budget: int = RETRIEVAL_BUDGET, now: float | None = None) -> dict[str, list[str]] | None:
        """The entries of each file that go into a prompt for `query`, in file order; None when the embedder could not
        answer in time (the caller then uses MemoryStore.pick). A query with no content words ("ok") skips embedding."""
        try:
            ents = {k: self.store.entries(k) for k in FILES}
            chosen = self._pinned(query, ents)
            if not self.store._words(query):                 # nothing to look up ("ok", an emoji): the pinned entries only
                return self._render(ents, chosen)
            semantic = self._ask(query)
            if semantic is None:
                return None
            qwords = self._words2(query)
            used = 0
            for s, k, i in sorted(self._scores(query, ents, qwords, semantic, now), key=lambda t: -t[0]):
                if (k, i) in chosen:
                    continue
                cost = len(ents[k][i]) + 3
                if used + cost <= budget:
                    chosen.add((k, i))
                    used += cost
            return self._render(ents, chosen)
        except Exception:                                    # whatever goes wrong here, the caller uses the old picker
            return None

    def search(self, query: str, k: int = 12) -> list[tuple[str, str]]:
        """(file key, entry) best first, across all three files, for the memory_lookup tool. Falls back to shared words
        when the embedder is down, so a lookup never comes back empty just because of that."""
        ents = {key: self.store.entries(key) for key in FILES}
        qwords = self._words2(query)
        if not qwords:
            return []
        semantic = self._ask(query)
        ranked = sorted(self._scores(query, ents, qwords, semantic), key=lambda t: -t[0])
        return [(key, ents[key][i]) for s, key, i in ranked[:k] if s > 0]


# ---- switch and shadow log --------------------------------------------------------------------------------------------
def retrieval_mode() -> str:
    """CYPH_MEMORY_RETRIEVAL: "on" (default since 2026-12-08, after 1200+ shadow runs), "shadow" or "off"; anything
    else is off."""
    from .keys import env_get
    m = env_get("CYPH_MEMORY_RETRIEVAL", "on").strip().lower()
    return m if m in ("off", "shadow", "on") else "off"


def tool_index(index):
    """The index to give the memory_lookup tool: only when retrieval is on, so shadow and off leave the request to Gemini
    exactly as it was."""
    return index if retrieval_mode() == "on" else None


def _chars(picks: dict) -> int:
    return sum(len(e) + 3 for ents in picks.values() for e in ents)


def shadow_log(store: MemoryStore, index: MemoryIndex, query: str, picks: dict):
    """Shadow mode: record what the new picker would have dropped compared with the old selection `picks`
    ({key: (entries, left)}). Runs in a thread, never raises, never touches the prompt."""
    try:
        old = {k: v[0] for k, v in picks.items()}
        got = index.retrieve(query, RETRIEVAL_BUDGET)
        rec = {"t": datetime.now().isoformat(timespec="seconds"), "query": (query or "")[:200], "old_chars": _chars(old)}
        if got is None:
            rec.update(failed=True, new_chars=None, dropped=[])
        else:
            rec.update(new_chars=_chars(got), dropped=[e for k, ents in old.items() for e in ents if e not in got[k]])
        with open(store.root / "shadow.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:
        pass


def shadow_report(root) -> str:
    """A plain summary of shadow.jsonl: how much the new picker would save and what it most often leaves out."""
    recs = []
    try:
        for line in (Path(root) / "shadow.jsonl").read_text(encoding="utf-8").splitlines():
            try:
                recs.append(json.loads(line))
            except ValueError:
                pass
    except OSError:
        return "No shadow log yet."
    if not recs:
        return "No shadow log yet."
    ok = [r for r in recs if not r.get("failed") and r.get("new_chars") is not None]
    out = [f"{len(recs)} turns ({len(recs) - len(ok)} where the embedder failed and the old picker would have been used)."]
    if ok:
        old = sum(r["old_chars"] for r in ok) / len(ok)
        new = sum(r["new_chars"] for r in ok) / len(ok)
        out.append(f"Average memory per message: old {old:.0f} chars, new {new:.0f} chars ({100 * (1 - new / max(1, old)):.0f}% less).")
        top = Counter(d for r in ok for d in r["dropped"]).most_common(10)
        if top:
            out.append("Most often dropped (check none of these is a detail he would expect Cyph to know):")
            out += [f"  {n}x  {d[:90]}" for d, n in top]
        else:
            out.append("Nothing was dropped.")
    return "\n".join(out)


if __name__ == "__main__":
    from .memory import DATA_DIR
    print(shadow_report(DATA_DIR))
