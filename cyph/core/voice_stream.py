"""POST /voice/tts/stream: his answer as raw PCM, sent as Cartesia makes it, so a device starts speaking on the first chunk.
The shared voice gate (at most two at once) is taken before streaming and always given back: when the stream ends, fails,
or the listener goes away. Nothing about the words or the audio is logged, only the kind of failure."""
from __future__ import annotations

from fastapi import Depends, HTTPException
from pydantic import BaseModel
from starlette.responses import StreamingResponse

from ..cartesia import OUT_RATE
from .speech import speakable

MEDIA = f"audio/L16; rate={OUT_RATE}; channels=1"


class StreamIn(BaseModel):
    text: str


def _releaser(gate: dict):
    done = {"v": False}

    def release():
        if not done["v"]:
            done["v"] = True
            gate["n"] -= 1
    return release


async def pcm_body(first: bytes, gen, gate: dict, log, release=None):
    """The response body: the chunk already read, then the rest. A failure mid-way ends the stream (what was sent stands)."""
    release = release or _releaser(gate)
    try:
        yield first
        async for chunk in gen:
            yield chunk
    except Exception as e:
        log("warn", f"voice: stream broke off ({type(e).__name__})")
    finally:
        try:
            await gen.aclose()
        finally:
            release()


class _Gated(StreamingResponse):
    """Gives the gate back even if the body never started (the listener left before the first byte went out)."""
    def __init__(self, *a, release, **kw):
        super().__init__(*a, **kw)
        self._release = release

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._release()


def add_voice_stream(app, d, auth, gate: dict):
    @app.post("/voice/tts/stream")
    async def voice_tts_stream(body: StreamIn, dev: dict = Depends(auth)):
        if d.speech is None:
            raise HTTPException(501, "speaking is not set up on the server")
        text = body.text[:4000]
        if not speakable(text):
            raise HTTPException(422, "nothing to say")
        if gate["n"] >= 2:
            raise HTTPException(429, "still speaking the last one")
        gate["n"] += 1
        release = _releaser(gate)
        gen = d.speech.tts_stream(text)
        try:
            first = await gen.__anext__()                # an error before any audio is still a proper status code
        except Exception as e:
            try:
                await gen.aclose()
            finally:
                release()
            if not isinstance(e, StopAsyncIteration):
                d.log("warn", f"voice: speaking failed ({type(e).__name__})")
            raise HTTPException(502, "could not speak that")
        return _Gated(pcm_body(first, gen, gate, d.log, release), media_type=MEDIA, release=release,
                      headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
