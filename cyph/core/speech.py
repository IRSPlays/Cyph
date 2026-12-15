"""Hearing and speaking for a device with no voice of its own (the phone): Cartesia Ink-2 turns what it recorded into text,
Cartesia Sonic turns his answer into audio. The same services and the same voice as the PC, and no numpy: the 24/7 server
has none. The key stays on the server; nothing here is stored or logged (not the audio, not the words)."""
from __future__ import annotations

import asyncio
import base64
import io
import json
import re
import uuid
import wave

from ..cartesia import OUT_RATE, SAMPLE_RATE, TTS_MODEL, TTS_URL, X_API, ws_url
from ..maths_words import say_maths
from ..voice_cfg import VOICES

MAX_RECORD_S = 30
MAX_PCM = SAMPLE_RATE * 2 * MAX_RECORD_S          # bytes of 16-bit mono at 16 kHz
MAX_SPOKEN_CHARS = 500
FINALIZE_TIMEOUT_S = 8.0

_TAG = re.compile(r"\[[A-Za-z ]{2,16}\]")
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")


class SpeechError(RuntimeError):
    pass


def speakable(text: str, limit: int = MAX_SPOKEN_CHARS) -> str:
    """What a voice should read: no mood tags, markdown, links, emoji or code; cut at a sentence end if it is long."""
    t = re.sub(r"```.*?```", " ", text or "", flags=re.S)
    t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)
    t = say_maths(_TAG.sub(" ", t))
    t = re.sub(r"`([^`]*)`", r"\1", _EMOJI.sub("", t))
    t = re.sub(r"^\s*([#>*\-+]|\d+[.)])\s+", "", t, flags=re.M)
    t = re.sub(r"[*_#~|]+", "", t)
    t = re.sub(r"\s+", " ", t.translate({0x2018: "'", 0x2019: "'", 0x201C: '"', 0x201D: '"', 0x2013: "-", 0x2014: ", "})).strip()
    if len(t) > limit:
        cut = t[:limit]
        end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        t = cut[:end + 1] if end > limit // 3 else cut.rsplit(" ", 1)[0]
    return t if re.search(r"\w", t) else ""


def transcribe(key: str, pcm: bytes) -> str:
    """16 kHz mono 16-bit little-endian audio -> text. Blocking (run it in a thread)."""
    from websockets.sync.client import connect
    if not pcm or len(pcm) > MAX_PCM:
        raise SpeechError("that recording is empty or too long")
    try:
        with connect(ws_url(), additional_headers={X_API: key}, open_timeout=5, close_timeout=1, max_size=2 ** 20) as ws:
            for i in range(0, len(pcm), 6400):
                ws.send(pcm[i:i + 6400])
            ws.send("finalize")
            text = ""
            while True:
                msg = ws.recv(timeout=FINALIZE_TIMEOUT_S)
                if isinstance(msg, bytes):
                    continue
                d = json.loads(msg)
                kind = d.get("type")
                if kind == "transcript" and d.get("is_final", True):
                    text += d.get("text", "")
                elif kind == "flush_done":
                    break
                elif kind == "error":
                    raise SpeechError(f"hearing failed ({d.get('status_code')})")
            try:
                ws.send("close")
            except Exception:
                pass
            return " ".join(text.split())
    except SpeechError:
        raise
    except Exception as e:
        raise SpeechError(f"hearing failed ({type(e).__name__})")


TTS_MSG_TIMEOUT_S = 15.0


async def speak_stream(key: str, text: str, voice: str = VOICES[0][0], speed: float = 1.0):
    """text -> raw PCM chunks (24 kHz mono s16le) as Cartesia sends them. "nothing to say" is raised before any connection;
    the socket closes as soon as the consumer stops iterating (this generator's async-with exits)."""
    text = speakable(text)
    if not text:
        raise SpeechError("nothing to say")
    from websockets.asyncio.client import connect
    try:
        async with connect(TTS_URL, additional_headers={X_API: key}, open_timeout=6, max_size=2 ** 22) as ws:
            await ws.send(json.dumps({
                "model_id": TTS_MODEL, "transcript": text + " ", "voice": {"mode": "id", "id": voice}, "language": "en",
                "context_id": uuid.uuid4().hex, "continue": False, "max_buffer_delay_ms": 0,
                "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": OUT_RATE},
                "generation_config": {"speed": speed}}))
            while True:
                d = json.loads(await asyncio.wait_for(ws.recv(), TTS_MSG_TIMEOUT_S))
                kind = d.get("type")
                if kind == "chunk" and d.get("data"):
                    yield base64.b64decode(d["data"])
                elif kind == "done":
                    return
                elif kind == "error":
                    raise SpeechError(f"speaking failed ({d.get('status_code')})")
    except SpeechError:
        raise
    except Exception as e:
        raise SpeechError(f"speaking failed ({type(e).__name__})")


async def speak(key: str, text: str, voice: str = VOICES[0][0], speed: float = 1.0) -> bytes:
    """text -> a WAV (24 kHz mono 16-bit) in his voice: the stream, collected."""
    pcm = bytearray()
    async for chunk in speak_stream(key, text, voice, speed):
        pcm.extend(chunk)
    if not pcm:
        raise SpeechError("no audio came back")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(OUT_RATE)
        w.writeframes(bytes(pcm))
    return buf.getvalue()
