# Memory Retrieval Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send only the memory entries that matter to each Gemini message (about 1.5-2k tokens instead of about 6k) without ever losing a small detail.

**Architecture:** A new `cyph/memory_index.py` keeps a rebuildable cache of one embedding per memory entry and ranks entries per message (meaning + words + names, with a pinned core). `MemoryStore.snapshot` can use it in three modes (`off`, `shadow`, `on`); `shadow` is the default: the old prompt is still sent and what the new picker would have dropped is logged. A `memory_lookup` tool lets the model search everything. The Markdown files, curator, digest, archive and undo are untouched.

**Tech Stack:** Python 3, `google-genai` (already installed), pytest. Embedders (switch `CYPH_EMBED`): `gemini` (Gemini API embeddings, default, no extra install) or `gemma` (EmbeddingGemma 2, open weights, local, via `sentence-transformers`, optional install).

**Spec:** `docs/superpowers/specs/2026-11-18-memory-retrieval-design.md`

## Global Constraints

- The files `USER.md`, `MEMORY.md`, `people.md` stay the only source of truth; the cache `data/user/embeddings.json` is rebuildable and may be deleted at any time. Entries returned to a prompt always come from the files, never from the cache.
- Env flag `CYPH_MEMORY_RETRIEVAL` = `off` | `shadow` | `on`, default `shadow`, read with `cyph.keys.env_get`.
- Env flag `CYPH_EMBED` = `gemini` | `gemma`, default `gemini`. Reason: the server has 7.6 GB RAM with about 1.6 GB free and swap in use (it also hosts Haziq's Minecraft servers), so the torch install that EmbeddingGemma 2 needs is not default there. `gemma` is for machines that have room (the PC) and is verified there.
- EmbeddingGemma 2 facts (from its model card): model id `google/embeddinggemma-2`; load text-only with `SentenceTransformer("google/embeddinggemma-2", config_kwargs={"vision_config": None, "audio_config": None})` (about 270M parameters); 768 dimensions; use dtype `float32` or `bfloat16`, never `float16`; query text prefix `task: search result | query: `, document text prefix `title: none | text: `.
- Applies only to the `"full"` (Gemini) budget. The `"small"` (local model) path is unchanged.
- Total memory sent per message with retrieval on: `RETRIEVAL_BUDGET = 4500` characters on top of the pinned entries below (about 2.9k characters on the real memory), so about 7.4k characters or 1.9k tokens in all. (Ruling made while building: 7000 measured about 9.9k in all on the real 136-entry memory, short of the spec's 1.5-2k tokens.)
- Pinned (always included): the first `CORE_N = 6` entries of USER.md; every people.md entry whose name appears in the message; the last `RECENT_N = 2` entries of each file.
- If embedding fails or takes longer than `EMBED_TIMEOUT_S = 2.0`, behaviour is today's word-overlap `pick`. A reply never fails or waits on the embedder.
- No git commits unless Haziq asks. This repo has unrelated uncommitted work; touch only the files named here.
- Existing tests must still pass: `python tests/test_memory.py` prints no `FAIL:` line.

## Review Focus

- The embedder is down, slow or raises: the reply is built from the old picker. (Task 2, Task 3)
- A message naming two people ("Adam and Qaisarah"): both people.md entries arrive whole. (Task 2)
- A message with no content ("yes", "ok", an emoji only, non-English text): no crash, no embedding call for empty content, pinned entries still sent. (Task 2)
- An entry replaced or removed by the curator: its old vector is dropped, the new text is embedded next sync, a removed entry is never returned. (Task 1)
- `embeddings.json` missing, empty or corrupt: rebuilt silently, nothing raised. (Task 1)

---

### Task 1: Embedding cache

**Files:**
- Create: `cyph/memory_index.py`
- Test: `tests/test_memory_index.py`

**Interfaces:**
- Consumes: `cyph.memory.MemoryStore` (`.root`, `.entries(key)`, `FILES`).
- Produces (module `cyph.memory_index`):
  - `EMBED_MODEL = "gemini-embedding-001"` (verify it exists for the key with one `embed_content` call; use the current Gemini embedding model if not)
  - `RETRIEVAL_BUDGET = 7000`, `CORE_N = 6`, `RECENT_N = 2`, `EMBED_TIMEOUT_S = 2.0`
  - `Embedder = Callable[[list[str], str], list[list[float]]]` - `embed(texts, kind)` where `kind` is `"query"` or `"document"` (both backends embed the two differently); it has a string attribute `.model` naming the backend model, used in the cache.
  - `gemini_embedder(model: str = EMBED_MODEL) -> Embedder` (uses `keys.load_gemini_key`, `client.models.embed_content` with `task_type` `RETRIEVAL_QUERY` / `RETRIEVAL_DOCUMENT`, returns `[e.values for e in r.embeddings]`)
  - `gemma_embedder() -> Embedder` (imports `sentence_transformers` lazily; loads the text-only model once; adds the query / document prefixes above by hand; `normalize_embeddings=True`; raises a plain `RuntimeError` with an install hint if the library is missing)
  - `default_embedder() -> Embedder` chooses by `CYPH_EMBED`
  - `cosine(a: list[float], b: list[float]) -> float`
  - `class MemoryIndex: __init__(self, store: MemoryStore, embed: Embedder | None = None, timeout: float = EMBED_TIMEOUT_S)`; `sync(self) -> int`

- [ ] **Step 1: Write failing tests** in `tests/test_memory_index.py`. Add `test_default_embedder_follows_env` (`CYPH_EMBED=gemma` picks the gemma one, anything else the gemini one; neither is called) and `test_gemma_embedder_adds_prefixes` (monkeypatch a fake `SentenceTransformer` module: documents get `title: none | text: `, queries `task: search result | query: `). A `FakeEmbed` class (`.model = "fake"`, called as `embed(texts, kind)`) records every batch it receives and returns a deterministic vector per text; a `tmp_store` fixture builds a `MemoryStore(tmp_path)` with three user entries.
  - `test_sync_embeds_each_entry_once`: `sync()` returns 3; a second `sync()` returns 0 and `FakeEmbed` saw no new batch.
  - `test_changed_entry_is_reembedded_and_old_vector_dropped`: after `store.apply` replaces one entry, `sync()` returns 1; the cache file holds exactly 3 vectors.
  - `test_removed_entry_vector_is_dropped`: remove an entry; `sync()` returns 0; cache holds 2 vectors.
  - `test_corrupt_cache_is_rebuilt`: write `"{not json"` to `embeddings.json`; `sync()` returns 3 and does not raise.
  - `test_cache_for_another_model_is_ignored`: cache saved with `"model": "old"`; `sync()` re-embeds all 3.
  - `test_cosine`: `cosine([1,0],[1,0]) == pytest.approx(1)`; `cosine([1,0],[0,1]) == pytest.approx(0)`; zero vector gives `0.0`.

- [ ] **Step 2: Run to verify failure:** `python -m pytest tests/test_memory_index.py -v`. Expected: ImportError / FAIL.

- [ ] **Step 3: Implement** the names above in `cyph/memory_index.py`. Cache file layout `{"model": str, "vecs": {sha1(entry)[:16]: [floats]}}` at `store.root / "embeddings.json"`, written atomically (tmp file then `os.replace`), any read error treated as an empty cache. `sync` embeds missing entries in one batch call across all three files.

- [ ] **Step 4: Run to verify pass:** `python -m pytest tests/test_memory_index.py -v`. Expected: all PASS.

---

### Task 2: Ranking, pinned entries, lookup search

**Files:**
- Modify: `cyph/memory_index.py`
- Test: `tests/test_memory_index.py`

**Interfaces:**
- Consumes: Task 1's `MemoryIndex`, `cosine`, constants; `MemoryStore._words`, `MemoryStore.entries`.
- Produces:
  - `MemoryIndex.retrieve(self, query: str, budget: int = RETRIEVAL_BUDGET) -> dict[str, list[str]] | None` - maps file key (`"user"`, `"memory"`, `"people"`) to chosen entries in file order; `None` when embedding failed or timed out (caller falls back to the old picker).
  - `MemoryIndex.search(self, query: str, k: int = 12) -> list[tuple[str, str]]` - `(file key, entry)` best first; falls back to word-overlap ranking when embedding fails, so it never returns nothing just because the embedder is down.

- [ ] **Step 1: Write failing tests** (same file; `FakeEmbed` gets a `table` dict so chosen texts share a vector, e.g. `"what rank am I"` and `"Haziq plays Valorant, rank Radiant"` map to the same unit vector and the other entries to orthogonal ones):
  - `test_meaning_match_finds_radiant_entry`: with a small budget that cannot hold every entry, `retrieve("what rank am I")["user"]` contains the Valorant entry.
  - `test_named_person_entry_arrives_whole`: people.md has `"Adam: classmate in 3 Phoenix, plays Valorant, owes him a charger."`; `retrieve("did adam say anything")["people"]` contains that exact string.
  - `test_two_names_both_included`: same with Adam and Qaisarah in one message; both entries present.
  - `test_core_and_recent_always_included`: first 6 user entries and last 2 of each file are in the result even for an unrelated query.
  - `test_budget_respected_apart_from_pinned`: total characters of non-pinned entries <= budget.
  - `test_result_entries_come_from_files_in_file_order`: each file's list is a subsequence of `store.entries(key)`.
  - `test_embedder_error_returns_none`: embedder raises `RuntimeError` -> `retrieve(...)` is `None`.
  - `test_embedder_timeout_returns_none`: embedder sleeps 0.3s, index built with `timeout=0.05` -> `None`, returns in under 0.5s.
  - `test_empty_content_query_skips_embedding`: for `"yes"`, `"ok"`, `"😂"`, `"好的"` -> returns a dict with pinned entries, and `FakeEmbed` saw no query call.
  - `test_search_falls_back_to_words_when_embedder_down`: embedder raises; `search("valorant")` still returns the Valorant entry first.

- [ ] **Step 2: Run to verify failure:** `python -m pytest tests/test_memory_index.py -v`. Expected: the new tests FAIL (`retrieve` missing).

- [ ] **Step 3: Implement `retrieve` and `search`.** Score per entry = `cosine(query_vec, entry_vec) + 0.5 * (shared words / words in query)`; words via `MemoryStore._words`; weights are tunable constants named `W_WORDS`. Name match for people.md: the part before the first `:` split into words (also its lowercase nicknames, split on `/` and `,`), matched with `\b` against the lowercased query. Query embedding runs in a `concurrent.futures.ThreadPoolExecutor` worker with `future.result(timeout=self.timeout)`; any exception or timeout returns `None`. A query with no content words skips embedding and returns the pinned set only. Call `self.sync()` first inside the same guarded block.

- [ ] **Step 4: Run to verify pass:** `python -m pytest tests/test_memory_index.py -v`. Expected: all PASS.

---

### Task 3: Snapshot modes and the shadow log

**Files:**
- Modify: `cyph/memory.py` (`MemoryStore.snapshot`, lines 450-474)
- Modify: `cyph/memory_index.py` (add `retrieval_mode`, `shadow_report`, `__main__`)
- Test: `tests/test_memory_index.py`

**Interfaces:**
- Consumes: `MemoryIndex.retrieve` (Task 2).
- Produces:
  - `retrieval_mode() -> str` in `cyph.memory_index`: `env_get("CYPH_MEMORY_RETRIEVAL", "shadow")` lowercased; anything unknown is `"off"`.
  - `MemoryStore.snapshot(self, today=None, query="", budget="small", index=None, mode=None) -> str` - `mode` defaults to `retrieval_mode()`. When `index` is None, `budget != "full"` or mode is `off`: output identical to today's.
  - `shadow_report(root: Path) -> str` and `python -m cyph.memory_index` printing it for `DATA_DIR`.

- [ ] **Step 1: Write failing tests**
  - `test_off_matches_old_snapshot`: `snapshot(query=q, budget="full", index=idx, mode="off") == snapshot(query=q, budget="full")` (record the old output before editing).
  - `test_shadow_sends_old_text_and_logs`: output equals the old output; `shadow.jsonl` gains one line with keys `t, query, old_chars, new_chars, dropped`; `dropped` lists entries the old text had and the new picker left out; `query` is truncated to 200 characters.
  - `test_on_sends_smaller_text`: on a store whose entries total more than the budget, `mode="on"` output is shorter than the old one and contains the pinned entries.
  - `test_on_falls_back_when_embedder_down`: embedder raises; `mode="on"` output equals the old output.
  - `test_small_budget_ignores_index`: `budget="small"` with `index` and `mode="on"` equals the old small output.
  - `test_shadow_report_summarises`: after three shadow turns, `shadow_report(root)` mentions the turn count, average old and new characters, and the most often dropped entry.

- [ ] **Step 2: Run to verify failure:** `python -m pytest tests/test_memory_index.py -v`. Expected: new tests FAIL.

- [ ] **Step 3: Implement.** In `snapshot`, extract the schedule and daily-notes tail into a private helper shared by both paths. Files part: old path as today; for `index` + `full` + mode not `off`, ask `index.retrieve(query)`; `on` renders the result with the same headings and "(+N more entries on file, not shown here)" note; `shadow` renders old but appends one JSON line to `store.root / "shadow.jsonl"` (a logging failure is swallowed). Keep `from .memory_index import ...` inside the method to avoid an import cycle.

- [ ] **Step 4: Run to verify pass:** `python -m pytest tests/test_memory_index.py -v` and `python tests/test_memory.py`. Expected: PASS, and no `FAIL:` lines.

---

### Task 4: `memory_lookup` tool

**Files:**
- Modify: `cyph/core/toolbox.py` (`TOOLS` section near lines 40-48, `ToolBox.__init__` line 87, `tools()` line 94, `describe()` line 116)
- Test: `tests/test_core_toolbox_memory.py` (new; copy the setup style of the nearest existing toolbox test, found with `grep -l "ToolBox(" tests`)

**Interfaces:**
- Consumes: `MemoryIndex.search` (Task 2).
- Produces: `ToolBox(planner, now=None, proposals=None, arm=None, study=None, memory=None)` where `memory` is a `MemoryIndex`; tool `memory_lookup(query: str)` returns `{"matches": [{"file": "people", "text": "..."}], "summary": "N found"}`, or `{"error": "..."}` for an empty query.

- [ ] **Step 1: Write failing tests**
  - `test_memory_lookup_only_listed_with_memory`: tool names do not include `memory_lookup` when `memory=None`, and do when given.
  - `test_memory_lookup_returns_entries`: `run("memory_lookup", {"query": "rank"})` returns the Valorant entry from a fake index in `matches`.
  - `test_memory_lookup_empty_query_is_an_error_dict`: `{"query": "  "}` returns a dict with `"error"`, no exception.
  - `test_describe_memory_lookup`: `describe` returns a line starting `memory_lookup:`.

- [ ] **Step 2: Run to verify failure:** `python -m pytest tests/test_core_toolbox_memory.py -v`. Expected: FAIL.

- [ ] **Step 3: Implement** `MEMORY_LOOKUP_TOOL = _fn("memory_lookup", "Search everything he has told you (about him, people, your notes). Use when you are unsure before saying you do not remember.", {"query": _S}, ["query"])`, add it in `tools()` when `self.memory is not None`, add `_memory_lookup(self, a)`, and extend `describe`.

- [ ] **Step 4: Run to verify pass:** `python -m pytest tests/test_core_toolbox_memory.py -v`. Expected: PASS.

---

### Task 5: Wire it into the server and prove it

**Files:**
- Modify: `cyph/telegram.py` (line 349 `snapshot` call; the place where `store` is built; where `ToolBox(` is constructed - find with `grep -n "ToolBox(" cyph/*.py cyph/core/*.py`)
- Modify: `deploy/deploy_server.py` (add `"CYPH_MEMORY_RETRIEVAL"` to `OPTIONAL_SECRETS`)

**Interfaces:**
- Consumes: `MemoryIndex(store)`, `snapshot(..., index=...)`, `ToolBox(..., memory=...)`.

- [ ] **Step 1:** Build one `MemoryIndex(self.store)` where the store is created (guard: `None` when there is no store) and keep it as `self.index`. Pass `index=self.index` in the `snapshot(query=text, budget=..., index=...)` call at `cyph/telegram.py:349`, and `memory=self.index` where the `ToolBox` is built.
- [ ] **Step 2:** Run `python tests/test_memory.py`, `python -m pytest tests/test_memory_index.py tests/test_core_toolbox_memory.py -q`, and `python -m pytest tests -q -x --deselect <the three known Windows teardown failures>`. Expected: no new failures.
- [ ] **Step 3:** Deploy with `PYTHONIOENCODING=utf-8 python deploy/deploy_server.py code` then `... service`; check `... logs` shows no memory errors. Leave `CYPH_MEMORY_RETRIEVAL` unset (so `shadow`).
- [ ] **Step 4:** Send a few real messages to the bot (one naming a person, one asking something by meaning, one "ok"), then run `python -m cyph.memory_index` on the server's data dir. Expected: a report with turn count and old versus new characters. Show Haziq the report; switching to `on` is his call after a few days.
