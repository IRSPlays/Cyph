"""Memory retrieval layer: embedding cache, ranking, snapshot modes, shadow log (no network, no real model)."""
import hashlib
import json
import os
import sys
import time
import types

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from cyph import memory_index as MI
from cyph.memory import MemoryStore
from cyph.memory_index import MemoryIndex, cosine


class FakeEmbed:
    """Deterministic embedder. `table` maps an exact text to a chosen vector; everything else gets a hash vector."""
    model = "fake"

    def __init__(self, table=None, delay=0.0, fail=False):
        self.table, self.delay, self.fail = table or {}, delay, fail
        self.calls = []                                     # (kind, [texts])

    def __call__(self, texts, kind):
        self.calls.append((kind, list(texts)))
        if self.delay:
            time.sleep(self.delay)
        if self.fail:
            raise RuntimeError("embedder down")
        out = []
        for t in texts:
            if t in self.table:
                out.append(list(self.table[t]))
            else:
                h = hashlib.sha1(t.encode("utf-8")).digest()
                out.append([0.0, 0.0, 0.0, 0.0] + [(b - 127.5) / 127.5 for b in h[:4]])
        return out

    def seen(self, kind):
        return [c for c in self.calls if c[0] == kind]


@pytest.fixture
def store(tmp_path):
    st = MemoryStore(tmp_path)
    st.apply([{"file": "user", "action": "add", "text": "Haziq is a Secondary 3 student in Phoenix 1."},
              {"file": "user", "action": "add", "text": "Haziq plays Valorant, rank Radiant, mostly Jett."},
              {"file": "user", "action": "add", "text": "Haziq hosts a Minecraft server for his class."}])
    return st


def cache_vecs(st):
    return json.loads((st.root / "embeddings.json").read_text(encoding="utf-8"))["vecs"]


# ---- Task 1: the cache ------------------------------------------------------------------------------------------
def test_sync_embeds_each_entry_once(store):
    emb = FakeEmbed()
    idx = MemoryIndex(store, emb)
    assert idx.sync() == 3
    n = len(emb.calls)
    assert idx.sync() == 0
    assert len(emb.calls) == n
    assert all(kind == "document" for kind, _ in emb.calls)


def test_changed_entry_is_reembedded_and_old_vector_dropped(store):
    idx = MemoryIndex(store, FakeEmbed())
    idx.sync()
    store.apply([{"file": "user", "action": "replace", "match": "minecraft", "text": "Haziq hosts two Minecraft servers."}])
    assert idx.sync() == 1
    assert len(cache_vecs(store)) == 3


def test_removed_entry_vector_is_dropped(store):
    idx = MemoryIndex(store, FakeEmbed())
    idx.sync()
    store.apply([{"file": "user", "action": "remove", "match": "minecraft"}])
    assert idx.sync() == 0
    assert len(cache_vecs(store)) == 2


@pytest.mark.parametrize("junk", ["{not json", "", "[]", '{"model": "fake", "vecs": 5}'])
def test_corrupt_cache_is_rebuilt(store, junk):
    (store.root / "embeddings.json").write_text(junk, encoding="utf-8")
    assert MemoryIndex(store, FakeEmbed()).sync() == 3


def test_cache_for_another_model_is_ignored(store):
    MemoryIndex(store, FakeEmbed()).sync()
    data = json.loads((store.root / "embeddings.json").read_text(encoding="utf-8"))
    data["model"] = "old"
    (store.root / "embeddings.json").write_text(json.dumps(data), encoding="utf-8")
    assert MemoryIndex(store, FakeEmbed()).sync() == 3


def test_cosine():
    assert cosine([1, 0], [1, 0]) == pytest.approx(1)
    assert cosine([1, 0], [0, 1]) == pytest.approx(0)
    assert cosine([0, 0], [1, 0]) == 0.0


def test_default_embedder_follows_env(monkeypatch):
    monkeypatch.setattr(MI, "gemma_embedder", lambda: "GEMMA")
    monkeypatch.setattr(MI, "gemini_embedder", lambda *a, **k: "GEMINI")
    monkeypatch.setenv("CYPH_EMBED", "gemma")
    assert MI.default_embedder() == "GEMMA"
    monkeypatch.setenv("CYPH_EMBED", "whatever")
    assert MI.default_embedder() == "GEMINI"
    monkeypatch.delenv("CYPH_EMBED", raising=False)
    assert MI.default_embedder() == "GEMINI"


def test_gemma_embedder_adds_prefixes(monkeypatch):
    seen = []

    class FakeST:
        def __init__(self, name, **kw):
            seen.append(("load", name, kw))

        def encode(self, texts, **kw):
            seen.append(("encode", list(texts), kw))
            return [[1.0, 0.0] for _ in texts]

    monkeypatch.setitem(sys.modules, "sentence_transformers", types.SimpleNamespace(SentenceTransformer=FakeST))
    emb = MI.gemma_embedder()
    emb(["what rank am I"], "query")
    emb(["Haziq plays Valorant"], "document")
    assert seen[0][1] == "google/embeddinggemma-2"
    assert seen[0][2]["config_kwargs"] == {"vision_config": None, "audio_config": None}
    enc = [s for s in seen if s[0] == "encode"]
    assert enc[0][1] == ["task: search result | query: what rank am I"]
    assert enc[1][1] == ["title: none | text: Haziq plays Valorant"]
    assert all(e[2].get("normalize_embeddings") is True for e in enc)


# ---- Task 2: ranking, pinned entries, lookup search -------------------------------------------------------------------
TARGET = "Haziq plays Valorant, rank Radiant, mostly Jett."
UNIT = [1.0, 0, 0, 0, 0, 0, 0, 0]


def big_store(tmp_path):
    """12 user entries (target at index 8: not in the first 6, not in the last 2), 3 people, 3 notes."""
    st = MemoryStore(tmp_path)
    words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima"]
    user = [f"Haziq trivia {w} {w} {w} about nothing." for w in words]
    user[8] = TARGET
    st._write("user", user)
    st._write("people", ["Adam: classmate in 3 Phoenix, plays Valorant, owes him a charger.",
                         "Qaisarah: parade commander for Tuesday events.",
                         "Mochi: his cat, orange, hates the vacuum cleaner."])
    st._write("memory", ["Cyph note one about sonar.", "Cyph note two about lamps.", "Cyph note three about tea."])
    return st


def test_meaning_match_finds_radiant_entry(tmp_path):
    st = big_store(tmp_path)
    emb = FakeEmbed({"what tier is he": UNIT, TARGET: UNIT})
    got = MemoryIndex(st, emb).retrieve("what tier is he", budget=60)
    assert TARGET in got["user"]


def test_named_person_entry_arrives_whole(tmp_path):
    st = big_store(tmp_path)
    got = MemoryIndex(st, FakeEmbed()).retrieve("did adam say anything about the charger", budget=0)
    assert "Adam: classmate in 3 Phoenix, plays Valorant, owes him a charger." in got["people"]


def test_two_names_both_included(tmp_path):
    st = big_store(tmp_path)
    got = MemoryIndex(st, FakeEmbed()).retrieve("Adam and Qaisarah were both there", budget=0)
    assert any(e.startswith("Adam:") for e in got["people"])
    assert any(e.startswith("Qaisarah:") for e in got["people"])


def test_core_and_recent_always_included(tmp_path):
    st = big_store(tmp_path)
    got = MemoryIndex(st, FakeEmbed()).retrieve("completely unrelated zebra question", budget=0)
    user = st.entries("user")
    assert got["user"] == user[:6] + user[-2:]
    assert got["memory"] == st.entries("memory")[-2:]
    assert got["people"] == st.entries("people")[-2:]


def test_budget_respected_apart_from_pinned(tmp_path):
    st = big_store(tmp_path)
    got = MemoryIndex(st, FakeEmbed()).retrieve("some zebra question about nothing", budget=100)
    pinned = set(st.entries("user")[:6] + st.entries("user")[-2:])
    for k in ("memory", "people"):
        pinned |= set(st.entries(k)[-2:])
    extra = [e for k in got for e in got[k] if e not in pinned]
    assert sum(len(e) + 3 for e in extra) <= 100


def test_result_entries_come_from_files_in_file_order(tmp_path):
    st = big_store(tmp_path)
    got = MemoryIndex(st, FakeEmbed()).retrieve("what tier is he and who is adam", budget=300)
    for k, ents in got.items():
        src = st.entries(k)
        assert all(e in src for e in ents)
        assert [src.index(e) for e in ents] == sorted(src.index(e) for e in ents)


def test_embedder_error_returns_none(tmp_path):
    assert MemoryIndex(big_store(tmp_path), FakeEmbed(fail=True)).retrieve("what tier is he") is None


def test_embedder_timeout_returns_none(tmp_path):
    idx = MemoryIndex(big_store(tmp_path), FakeEmbed(delay=0.3), timeout=0.05)
    t = time.time()
    assert idx.retrieve("what tier is he") is None
    assert time.time() - t < 0.5


@pytest.mark.parametrize("q", ["yes", "ok", "😂", "好的", ""])
def test_empty_content_query_skips_embedding(tmp_path, q):
    st = big_store(tmp_path)
    emb = FakeEmbed()
    got = MemoryIndex(st, emb).retrieve(q)
    assert got is not None and got["user"][:6] == st.entries("user")[:6]
    assert emb.seen("query") == [] and emb.calls == []


def test_search_falls_back_to_words_when_embedder_down(tmp_path):
    st = big_store(tmp_path)
    hits = MemoryIndex(st, FakeEmbed(fail=True)).search("valorant")
    assert hits[0][1] in (TARGET, "Adam: classmate in 3 Phoenix, plays Valorant, owes him a charger.")
    assert {h[1] for h in hits[:2]} == {TARGET, "Adam: classmate in 3 Phoenix, plays Valorant, owes him a charger."}


def test_search_meaning_first(tmp_path):
    st = big_store(tmp_path)
    emb = FakeEmbed({"what tier is he": UNIT, TARGET: UNIT})
    assert MemoryIndex(st, emb).search("what tier is he", k=3)[0] == ("user", TARGET)


# ---- Task 3: snapshot modes and the shadow log ------------------------------------------------------------------------
def wait_for(path, lines=1, secs=3.0):
    end = time.time() + secs
    while time.time() < end:
        try:
            if len([x for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]) >= lines:
                return True
        except OSError:
            pass
        time.sleep(0.02)
    return False


Q = "what tier is he and who is adam"


def test_off_matches_old_snapshot(tmp_path):
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    assert st.snapshot(query=Q, budget="full", index=idx, mode="off") == st.snapshot(query=Q, budget="full")


def test_shadow_sends_old_text_and_logs(tmp_path, monkeypatch):
    monkeypatch.setattr(MI, "RETRIEVAL_BUDGET", 100)
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    old = st.snapshot(query=Q, budget="full")
    assert st.snapshot(query=Q * 20, budget="full", index=idx, mode="shadow") == st.snapshot(query=Q * 20, budget="full")
    assert wait_for(st.root / "shadow.jsonl")
    rec = json.loads((st.root / "shadow.jsonl").read_text(encoding="utf-8").splitlines()[0])
    assert {"t", "query", "old_chars", "new_chars", "dropped"} <= set(rec)
    assert len(rec["query"]) <= 200
    assert rec["new_chars"] < rec["old_chars"]
    assert rec["dropped"] and all(d in old for d in rec["dropped"])


def test_on_sends_smaller_text(tmp_path, monkeypatch):
    monkeypatch.setattr(MI, "RETRIEVAL_BUDGET", 100)
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    old = st.snapshot(query=Q, budget="full")
    new = st.snapshot(query=Q, budget="full", index=idx, mode="on")
    assert len(new) < len(old)
    assert st.entries("user")[0] in new and "Adam: classmate" in new
    assert "more entries on file, not shown here" in new


def test_on_falls_back_when_embedder_down(tmp_path, monkeypatch):
    monkeypatch.setattr(MI, "RETRIEVAL_BUDGET", 100)
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed(fail=True))
    assert st.snapshot(query=Q, budget="full", index=idx, mode="on") == st.snapshot(query=Q, budget="full")


def test_small_budget_ignores_index(tmp_path, monkeypatch):
    monkeypatch.setattr(MI, "RETRIEVAL_BUDGET", 100)
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    assert st.snapshot(query=Q, budget="small", index=idx, mode="on") == st.snapshot(query=Q, budget="small")


def test_mode_comes_from_env(monkeypatch):
    monkeypatch.delenv("CYPH_MEMORY_RETRIEVAL", raising=False)
    assert MI.retrieval_mode() == "shadow"
    monkeypatch.setenv("CYPH_MEMORY_RETRIEVAL", "ON")
    assert MI.retrieval_mode() == "on"
    monkeypatch.setenv("CYPH_MEMORY_RETRIEVAL", "banana")
    assert MI.retrieval_mode() == "off"


def test_shadow_report_summarises(tmp_path, monkeypatch):
    monkeypatch.setattr(MI, "RETRIEVAL_BUDGET", 100)
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    for n in range(3):
        st.snapshot(query=f"zebra question number {n} about nothing", budget="full", index=idx, mode="shadow")
    assert wait_for(st.root / "shadow.jsonl", lines=3)
    rep = MI.shadow_report(st.root)
    assert "3 turns" in rep and "old" in rep and "new" in rep and "dropped" in rep


# ---- review fixes ------------------------------------------------------------------------------------------------------
def test_tool_index_only_when_on(monkeypatch):
    idx = object()
    for mode, want in (("on", idx), ("shadow", None), ("off", None)):
        monkeypatch.setenv("CYPH_MEMORY_RETRIEVAL", mode)
        assert MI.tool_index(idx) is want
    assert MI.tool_index(None) is None


def test_bad_vectors_in_cache_never_break_retrieve(tmp_path):
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    idx.sync()
    data = json.loads((st.root / "embeddings.json").read_text(encoding="utf-8"))
    keys = list(data["vecs"])
    data["vecs"][keys[0]] = "abc"
    data["vecs"][keys[1]] = [1.0, "x"]
    data["vecs"][keys[2]] = [1.0, 2.0]                      # wrong size
    (st.root / "embeddings.json").write_text(json.dumps(data), encoding="utf-8")
    got = idx.retrieve("zebra question about nothing", budget=200)
    assert got is not None
    assert all(len(cache_vecs(st)[k]) == 8 for k in keys[:3])      # rebuilt


def test_embedder_failure_trips_a_cooldown(tmp_path):
    emb = FakeEmbed(fail=True)
    idx = MemoryIndex(big_store(tmp_path), emb, cooldown=0.2)
    assert idx.retrieve("zebra question about nothing") is None
    n = len(emb.calls)
    assert idx.retrieve("another zebra question") is None
    assert len(emb.calls) == n                               # not asked again during the cooldown
    time.sleep(0.25)
    emb.fail = False
    assert idx.retrieve("a third zebra question") is not None


def test_retrieve_never_raises(tmp_path, monkeypatch):
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())

    def busy(_k):
        raise OSError("busy")
    monkeypatch.setattr(st, "entries", busy)
    assert idx.retrieve("zebra question about nothing") is None


@pytest.mark.parametrize("q,start", [("what does Jo like", "Jo:"), ("who is Li", "Li:")])
def test_two_letter_names_are_pinned(tmp_path, q, start):
    st = big_store(tmp_path)
    st._write("people", ["Jo: sits behind him in class.", "Li: his cousin in Johor."] + st.entries("people"))
    got = MemoryIndex(st, FakeEmbed()).retrieve(q, budget=0)
    assert any(e.startswith(start) for e in got["people"])


def test_search_finds_a_two_letter_name(tmp_path):
    st = big_store(tmp_path)
    st._write("people", ["Jo: sits behind him in class."] + st.entries("people"))
    hits = MemoryIndex(st, FakeEmbed(fail=True)).search("Jo")
    assert any(t.startswith("Jo:") for _k, t in hits)


def test_removed_entry_never_returned(tmp_path):
    st = big_store(tmp_path)
    idx = MemoryIndex(st, FakeEmbed())
    idx.retrieve("something about juliet trivia", budget=5000)
    st.apply([{"file": "user", "action": "remove", "match": "juliet"}])
    got = idx.retrieve("something about juliet trivia", budget=5000)
    assert not any("juliet" in e for ents in got.values() for e in ents)
    assert not any("juliet" in t for _k, t in idx.search("juliet trivia"))


def test_short_embedder_answer_is_an_error(tmp_path):
    class Short:
        model = "short"

        def __call__(self, texts, kind):
            return []
    with pytest.raises(RuntimeError):
        MemoryIndex(big_store(tmp_path), Short()).sync()


def test_off_really_ignores_the_index(tmp_path, monkeypatch):
    monkeypatch.setattr(MI, "RETRIEVAL_BUDGET", 100)
    st = big_store(tmp_path)
    emb = FakeEmbed()
    idx = MemoryIndex(st, emb)
    out = st.snapshot(query=Q, budget="full", index=idx, mode="off")
    assert out == st.snapshot(query=Q, budget="full") and emb.calls == []
