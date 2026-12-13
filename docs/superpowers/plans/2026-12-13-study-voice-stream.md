# Streaming Voice (Phase 1, plan C of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cyph starts talking as soon as the first audio arrives, on PC, iPad and phone, in every voice mode (chat, debrief, lessons). No more waiting for a whole WAV, and no more browser `speechSynthesis` voice.

**Architecture:**
- **Server:** `speech.speak_stream()` yields raw PCM chunks as Cartesia sends them. A new route `POST /voice/tts/stream` returns them as a chunked HTTP body.
- **Client transport:** a new `Ipc.apiStream()` reads the stream. The web build (phone and iPad) uses fetch plus a `ReadableStream`. Tauri on the PC uses a new Rust command `api_stream` that pushes chunks through a `tauri::ipc::Channel`.
- **Playback:** one module `lib/voiceOut.ts` splits text into sentences, streams them one after another, and plays them. The PC and iPad use a WebAudio `PcmPlayer`. The phone uses the Android bridge: each ≥ 250 ms of PCM goes to `native.enqueue` as a small WAV.

**Tech Stack:** Python (FastAPI `StreamingResponse`, `websockets`), TypeScript/React with vitest, Rust (Tauri 2, reqwest 0.13 `Response::chunk`).

**Spec:** `docs/superpowers/specs/2026-12-12-study-system-design.md` (section 3.12; phase 1 item 7; section 7 "Streaming transport choice per client ... as long as audio starts on the first chunk")

**Independent of plans A and B.** Plan D uses `say()` from Task 3.

## Global Constraints

- Commit messages carry **no co-author line**. Stage files one at a time.
- `cyph/core/app.py` has uncommitted arm changes that are not part of this work. When you commit it, stage **only your hunk**:
  1. Run `git diff cyph/core/app.py`.
  2. Copy your hunk(s), with the file header, into a patch file in the scratchpad.
  3. Run `git apply --cached <patch>`.
  4. Check that `git diff --cached cyph/core/app.py` shows only your lines.

  Never `git add cyph/core/app.py`. The same rule applies to the other unrelated files: `cyph/arm_agent.py`, `cyph/body.py`, `cyph/core/arm.py`, `cyph/voice_host.py`, `tests/test_voice_host.py`.
- Audio format end to end: raw PCM, signed 16-bit little-endian, mono, **24 kHz** (`cartesia.OUT_RATE`). The response type is `audio/L16; rate=24000; channels=1`.
- Never log the spoken text or the audio. Log only the kind of failure (the pattern `d.log("warn", f"voice: ... ({type(e).__name__})")`).
- The Cartesia key stays on the server. Tests use a fake speech object, never the network.
- Spoken text still passes through `speech.speakable()` (500-character cut, no markdown or emoji).
- A Rust change needs `cargo test` in `app/src-tauri` and a rebuilt PC app. Say so in the hand-off; do not claim the PC path works until the rebuilt app has been run.

## Review Focus

1. **The listener goes away mid-sentence** (he taps stop, or changes page). Expect the server to stop reading Cartesia and release its voice gate, so the next request is not answered 429. Test: `test_gate_released_when_client_disconnects` (Task 1).
2. **A chunk with an odd byte count** (half a sample). Expect the player to carry the odd byte into the next chunk: no click, and no misaligned noise. Test: `carries an odd byte` (Task 2).
3. **Gaps between sentences on a slow network.** Expect the next sentence to be prefetched while the current one plays, with playback scheduled back to back. Test: `prefetches the next sentence` (Task 3).
4. **Cartesia errors halfway through.** Expect the audio already played to stand, the text to stay on screen, and no thrown exception in the UI. A toast appears only for 501 (voice not set up). Test: `keeps text when the stream fails` (Task 3).
5. **The phone in Doze or with the WebView in the background.** Expect the bridge queue to keep playing what was enqueued and later chunks to keep arriving (no new code for this). Check it by hand on the phone in Task 3, Step 6.

---

### Task 1: Server streams speech

**Files:**
- Modify: `cyph/core/speech.py` (new `speak_stream`; `speak` becomes a thin collector over it)
- Create: `cyph/core/voice_stream.py` (`add_voice_stream(app, d, auth, gate)`)
- Modify: `cyph/core/app.py` (one import and one call right after the `/voice/tts` route: `add_voice_stream(app, d, auth, voice_gate)`)
- Modify: `cyph/core/run.py` (`Speech.tts_stream`)
- Test: `tests/test_core_voice_stream.py`

**Interfaces:**
- Produces:
  - `async def speak_stream(key: str, text: str, voice: str = VOICES[0][0], speed: float = 1.0) -> AsyncIterator[bytes]`. It raises `SpeechError("nothing to say")` before the first yield. The websocket closes when the consumer stops iterating, because the generator's `finally` runs.
  - `speak(...)` returns the same WAV bytes as before, built from `speak_stream`.
  - `d.speech.tts_stream(text) -> AsyncIterator[bytes]` (the adapter in `run.py`)
  - `POST /voice/tts/stream {text}` returns a `StreamingResponse`, media type `audio/L16; rate=24000; channels=1`.
    - 501 if `d.speech` is None.
    - 429 if `gate["n"] >= 2`.
    - 422 "nothing to say" if `speakable(text)` is empty (checked before streaming starts).
    - The gate count goes up before streaming and down in the body generator's `finally`.

- [ ] **Step 1: Write the failing tests** (use the `AppCase` base and the `FakeSpeech` pattern from `tests/test_core_voice.py`)

```python
class StreamSpeech(FakeSpeech):
    def __init__(self, chunks=(b"\x01\x00" * 100, b"\x02\x00" * 100), fail_after=None):
        super().__init__(); self.chunks, self.fail_after, self.closed = list(chunks), fail_after, False
    async def tts_stream(self, text):
        try:
            for i, c in enumerate(self.chunks):
                if self.fail_after == i: raise SpeechError("speaking failed (500)")
                yield c
        finally: self.closed = True

def test_streams_raw_pcm(self):
    r = self.client.post("/voice/tts/stream", json={"text": "Hello there."}, headers=self.auth)
    self.assertEqual(r.status_code, 200); self.assertTrue(r.headers["content-type"].startswith("audio/L16"))
    self.assertEqual(r.content, b"\x01\x00" * 100 + b"\x02\x00" * 100)
def test_no_key_is_501_and_empty_text_is_422(self): ...
def test_gate_released_after_finish_and_after_failure(self): ...   # 3 sequential requests (one failing mid-stream) all get 200, never 429
def test_gate_released_when_client_disconnects(self): ...         # with client.stream(...) as r: read one chunk, close -> speech.closed is True, next request is 200
def test_logs_no_words(self): ...                                  # the log lines never contain the text
def test_speak_stream_rejects_empty_before_connecting(self): ...   # asyncio.run(anext(speak_stream("k", "**"))) raises SpeechError, no websocket opened (patch connect to fail the test if it is called)
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `python -m pytest tests/test_core_voice_stream.py -q`
Expected: FAIL with 404 on `/voice/tts/stream`

- [ ] **Step 3: Implement**

`speak_stream` reuses the request JSON from today's `speak()` (same model, voice, `output_format`, speed). It yields each decoded `chunk` and returns on `done`. The 40 s overall timeout becomes a per-message timeout of 15 s.

- [ ] **Step 4: Run the voice tests**

Run: `python -m pytest tests/test_core_voice_stream.py tests/test_core_voice.py -q`
Expected: all pass

- [ ] **Step 5: Commit** (app.py staged as a hunk patch, as Global Constraints say)

```bash
git add cyph/core/speech.py cyph/core/voice_stream.py cyph/core/run.py tests/test_core_voice_stream.py
git apply --cached <scratchpad>/app-voice-stream.patch
git diff --cached --stat
git commit -m "voice: stream speech as raw PCM chunks (POST /voice/tts/stream)"
```

---

### Task 2: Client transport and PCM helpers

**Files:**
- Create: `app/src/lib/pcm.ts`, `app/src/lib/pcm.test.ts`
- Modify: `app/src/lib/ipc.ts` (new `apiStream` in `Ipc`; the Tauri version uses `Channel`)
- Modify: `app/src/lib/webIpc.ts` (`apiStream` with fetch + reader, bearer token like `request`)
- Modify: `app/src/lib/mockIpc.ts` (`apiStream` emits 0.5 s of silence in 4 chunks)
- Modify: `app/src-tauri/src/commands.rs`, `app/src-tauri/src/net.rs`, `app/src-tauri/src/lib.rs` (register `api_stream`)

**Interfaces:**
- Produces:
  - `Ipc.apiStream(path: string, body: unknown, onChunk: (b: Uint8Array) => void, signal?: AbortSignal): Promise<void>`. It rejects with `{status, detail}` exactly like `api` does on a non-2xx response. Aborting resolves quietly.
  - Rust: `#[tauri::command] pub async fn api_stream(state, path: String, body: Option<Value>, on_chunk: tauri::ipc::Channel<Vec<u8>>) -> Result<(), ApiError>`. POST only. It applies the same path checks as `api`, plus an allowlist with the single path `/voice/tts/stream`. It loops `resp.chunk().await` and sends each chunk.
  - `pcm.ts`:
    - `RATE = 24000`
    - `wavB64(pcm: Uint8Array, rate = RATE): string`: base64 of a 44-byte header plus the data
    - `class PcmChunker { constructor(minMs: number); push(b: Uint8Array): Uint8Array[]; flush(): Uint8Array | null }`: emits even-length blocks of at least `minMs`, and keeps any odd trailing byte for the next push
    - `toFloat32(pcm: Uint8Array): Float32Array`
    - `sentences(text: string, firstMin = 20, nextMin = 60): string[]`: the sentence rule moved out of `phoneVoice.ts` (`SENT`, `FIRST_MIN`, `NEXT_MIN`). Short sentences merge into the next one, and markdown and `$…$` maths are removed, as `speakText` does today.

- [ ] **Step 1: Write the failing vitest tests**

```ts
describe("pcm", () => {
  it("writes a valid wav header", () => { const b = atob(wavB64(new Uint8Array(4))); expect(b.slice(0, 4)).toBe("RIFF"); expect(b.length).toBe(48); expect(b.charCodeAt(24) | (b.charCodeAt(25) << 8)).toBe(24000 & 0xffff); });
  it("carries an odd byte", () => { const c = new PcmChunker(0); expect(c.push(new Uint8Array(3))[0].length).toBe(2); expect(c.push(new Uint8Array(1))[0].length).toBe(2); });
  it("groups to at least minMs", () => { const c = new PcmChunker(250); expect(c.push(new Uint8Array(4800))).toEqual([]); expect(c.push(new Uint8Array(7200))[0].length).toBe(12000); });
  it("converts samples", () => { expect(Array.from(toFloat32(new Uint8Array([0x00, 0x80, 0xff, 0x7f])))).toEqual([-1, 32767 / 32768]); });
  it("splits sentences like the phone did", () => { expect(sentences("Hi. This is a much longer second sentence that goes on.")).toEqual(["Hi. This is a much longer second sentence that goes on."]); });
});
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `cd app && npx vitest run src/lib/pcm.test.ts`
Expected: FAIL (cannot resolve `./pcm`)

- [ ] **Step 3: Implement `pcm.ts`, the three `apiStream` versions and the Rust command**

In `ipc.ts`, the Tauri version builds `new Channel<number[]>()` (from `@tauri-apps/api/core`), sets `onmessage = (a) => onChunk(Uint8Array.from(a))` and calls `invoke("api_stream", { path, body, onChunk: channel })`. An abort sets a flag that drops later chunks.

- [ ] **Step 4: Run the checks**

Run: `cd app && npx vitest run src/lib/pcm.test.ts && npx tsc --noEmit`
Expected: tests pass and there are no type errors

Run: `cd app/src-tauri && cargo test`
Expected: all pass. Add a unit test for the allowlist: `/voice/tts/stream` passes; `/study/now` and `/../x` are rejected.

- [ ] **Step 5: Commit**

```bash
git add app/src/lib/pcm.ts app/src/lib/pcm.test.ts app/src/lib/ipc.ts app/src/lib/webIpc.ts app/src/lib/mockIpc.ts app/src-tauri/src/commands.rs app/src-tauri/src/net.rs app/src-tauri/src/lib.rs
git commit -m "voice: apiStream transport (fetch stream on web, Tauri channel on PC) and PCM helpers"
```

---

### Task 3: One voice out, used by every mode

**Files:**
- Create: `app/src/lib/voiceOut.ts`, `app/src/lib/voiceOut.test.ts`
- Modify: `app/src/lib/phoneVoice.ts` (`sayPart` and `speakText` use `streamTts`; sentence logic imported from `pcm.ts`)
- Modify: `app/src/ipad/study/Lesson.tsx`, `app/src/ui/Explainer.tsx` (replace `SpeechSynthesisUtterance` with `say()`)
- Modify: `app/src/ipad/study/Session.tsx` (the debrief reply is spoken with `say()` when voice is on)

**Interfaces:**
- Consumes: `Ipc.apiStream`, `PcmChunker`, `wavB64`, `toFloat32`, `sentences` (Task 2).
- Produces:
  - `interface PcmSink { push(b: Uint8Array): void; end(): Promise<void>; stop(): void }`
  - `class PcmPlayer implements PcmSink`: WebAudio at 24 kHz, starting with a 60 ms lead. Each block is scheduled at `max(ctx.currentTime + 0.02, nextAt)`.
  - `class NativeSink implements PcmSink`: uses `PcmChunker(250)` and `native.enqueue(wavB64(block))`
  - `sinkForDevice(): PcmSink` returns `NativeSink` when `native` exists, otherwise `PcmPlayer`
  - `streamTts(text: string, sink: PcmSink, signal?: AbortSignal): Promise<void>`
  - `say(text: string, o?: { signal?: AbortSignal; onStart?: () => void; onEnd?: () => void; onFirstAudioMs?: (ms: number) => void }): Promise<boolean>`. It splits the text into sentences. Sentence k+1's stream starts while sentence k plays (at most one prefetch), and chunks feed one sink in order. It resolves false when voice is unavailable (501) or the stream fails; text on screen is never affected. `onStart` fires on the first chunk. In dev, `onFirstAudioMs` is logged to the console as `voice: first audio <n> ms`.
  - `stopSaying(): void` aborts the current `say`

- [ ] **Step 1: Write the failing vitest tests** (fake `ipc.apiStream` and a fake sink; no real audio)

```ts
it("starts on the first chunk", async () => { /* apiStream emits 2 chunks; onStart called once, after chunk 1 */ });
it("prefetches the next sentence", async () => { /* 3 sentences; when sentence 1's stream ends, sentence 2's apiStream has already been called */ });
it("keeps order across sentences", async () => { /* sink receives s1 chunks then s2 chunks */ });
it("keeps text when the stream fails", async () => { /* apiStream rejects {status:502} on sentence 2 -> say resolves false, no throw */ });
it("stopSaying aborts", async () => { /* signal aborted, sink.stop called */ });
it("schedules PcmPlayer blocks back to back", () => { /* fake AudioContext: start times strictly increasing, gap 0 */ });
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `cd app && npx vitest run src/lib/voiceOut.test.ts`
Expected: FAIL (cannot resolve `./voiceOut`)

- [ ] **Step 3: Implement `voiceOut.ts` and switch the call sites**

`phoneVoice.ts` keeps its turn and pacing logic, because the karaoke-style pace is driven by `part.dur`. Each part's `dur` is now the sum of its streamed bytes / 48000, updated as chunks arrive.

- [ ] **Step 4: Run all app tests and the type check**

Run: `cd app && npx vitest run && npx tsc --noEmit`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add app/src/lib/voiceOut.ts app/src/lib/voiceOut.test.ts app/src/lib/phoneVoice.ts app/src/ipad/study/Lesson.tsx app/src/ui/Explainer.tsx app/src/ipad/study/Session.tsx
git commit -m "voice: one streaming voice for chat, debrief and lessons; speaks from the first chunk"
```

- [ ] **Step 6: Check it by hand on each device** (needs the server deployed with Task 1, the PC app rebuilt, and the APK reinstalled)

| Device | What to do | What passes |
|---|---|---|
| iPad (web) | Open a lesson with voice on | The console shows `voice: first audio` under 900 ms on the LAN |
| Phone (APK) | Ask in chat; lock the screen mid-answer | The answer keeps playing |
| PC (Tauri) | Debrief by voice | Audio starts before the reply text has finished |

Record the measured times in the hand-off. If any device was not checked, say which one.
