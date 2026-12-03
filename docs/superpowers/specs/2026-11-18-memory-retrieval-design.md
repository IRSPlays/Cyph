# Memory retrieval layer: remember everything, send only what matters

## Intent
Cyph's memory (USER.md, MEMORY.md, people.md) works: Haziq reports no forgotten small details. But every Gemini message
carries up to ~23,000 characters (~6k tokens) of memory, and what is left out when a file is bigger than its prompt budget
is chosen by shared words only. USER.md is at 99% of its 20,000-character cap, so this gets worse as it grows. Goal: fewer
tokens per message with no loss of small details, and better recall when his words do not match the stored words
("what rank am I?" vs "plays Valorant, Radiant").

## Goals
- Per-turn memory cost falls from ~6k to ~1.5-2k tokens.
- An entry that matters to the message is found by meaning and by exact name/word.
- A person he names always brings their whole people.md entry.
- Switching is proven safe before it happens (shadow mode).

## Non-goals
- No change to the files, caps, curator, digest, archive, undo or the Memory page. The files stay the source of truth.
- No database migration.
- No change to the local (small-model) budget behaviour unless it is a free win.

## Anti-goals (failure even if it "works")
- Any entry he would expect Cyph to know being absent from the prompt when it is relevant.
- A memory prompt that depends on the embedding service being up.
- Added latency a user can feel in a reply.

## Constraints
- Server runs the Cyph Core API and Telegram bot; Gemini key already available (`keys.load_gemini_key`).
- Entries are single lines (<=450 chars); there are ~100 now, so a scan over all of them is cheap.
- Secrets never go in memory and must not go to the embedder either (entries are already screened by `MemoryStore.clean`).

## Approaches
- **A (chosen): retrieval layer over the existing files.** Files untouched; a new ranker picks entries per message.
- B: replace files with a facts database. Cleanest long term, but migrates 89+ entries and rewrites the Memory page,
  digest, curator, undo and archive. More risk to the details he cares about.
- C: tune budgets and ranking only. Cheapest, but still lexical, so it keeps the "Radiant" miss and saves fewer tokens.
Haziq picked A.

## Design (A)
1. **Embedding cache.** One side file, `data/user/embeddings.json`: entry hash -> vector. Only new or changed entries are
   embedded (a tiny batch call); entries removed from the files are dropped from the cache. Rebuildable from the files at
   any time, so it can be deleted safely.
2. **Picker** (replaces the body of `MemoryStore.pick` when enabled). For the message text, score every entry:
   `score = cosine(query, entry) + keyword overlap + name match`. Always include, regardless of score:
   - a core set: the first N entries of USER.md (identity, oldest basics), kept small;
   - any people.md entry whose name appears in the message;
   - the most recently added few entries.
   Then fill the remaining budget by score. Budget target ~1.5-2k tokens in total across the three files.
3. **Fallback.** If the query embedding fails or times out (short timeout, run in parallel with other prompt work), use
   today's word-overlap `pick` unchanged. Never block or fail a reply on it.
4. **Lookup tool.** Add a "look up memory" tool so the model can search the full files when unsure, instead of saying it
   does not remember. Results come from the same ranker with a larger budget.
5. **Shadow mode first.** A flag (`CYPH_MEMORY_RETRIEVAL=shadow|on|off`, default `shadow`). In shadow the old full snapshot
   is still sent, and the new picker's choice is logged: which entries it would have dropped and its token saving. Switch
   to `on` only after Haziq reviews a few days of the log.

## Left to the builder
- Which Gemini embedding model and vector size to use (use the current one available to the key).
- Exact core size and weights of the score terms, tuned against the shadow log.
- Where the lookup tool is registered for each front end (Telegram, desktop voice, local model).
- Tests: picker keeps a named person's entry; "Radiant"-style meaning match; fallback when the embedder raises; cache
  rebuild after file edit; shadow mode logs without changing the prompt.
