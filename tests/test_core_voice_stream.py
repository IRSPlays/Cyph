"""Speech as a stream of raw PCM: audio starts on the first chunk, the voice gate is always released, no words are logged."""
import asyncio
import unittest
from unittest import mock

from cyph.core.speech import SpeechError, speak_stream
from cyph.core.voice_stream import MEDIA, pcm_body
from tests.test_core_app import AppCase
from tests.test_core_voice import FakeSpeech


class StreamSpeech(FakeSpeech):
    def __init__(self, chunks=(b"\x01\x00" * 100, b"\x02\x00" * 100), fail_after=None):
        super().__init__()
        self.chunks, self.fail_after, self.closed, self.texts = list(chunks), fail_after, False, []

    async def tts_stream(self, text):
        self.texts.append(text)
        try:
            for i, c in enumerate(self.chunks):
                if self.fail_after == i:
                    raise SpeechError("speaking failed (500) secret words")
                yield c
        finally:
            self.closed = True


class TestStream(AppCase):
    def setUp(self):
        super().setUp()
        self.h = self.headers()

    def post(self, text="Hello there."):
        return self.client.post("/voice/tts/stream", json={"text": text}, headers=self.h)

    def test_streams_raw_pcm(self):
        self.deps.speech = StreamSpeech()
        r = self.post()
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.headers["content-type"].startswith("audio/L16"))
        self.assertEqual(MEDIA, "audio/L16; rate=24000; channels=1")
        self.assertEqual(r.content, b"\x01\x00" * 100 + b"\x02\x00" * 100)

    def test_needs_login(self):
        self.assertEqual(self.client.post("/voice/tts/stream", json={"text": "hi"}).status_code, 401)

    def test_no_key_is_501_and_empty_text_is_422(self):
        self.assertEqual(self.post().status_code, 501)
        self.deps.speech = StreamSpeech()
        r = self.post("[happy] **")
        self.assertEqual((r.status_code, r.json()["detail"]), (422, "nothing to say"))
        self.assertEqual(self.deps.speech.texts, [])

    def test_failure_before_any_audio_is_502(self):
        self.deps.speech = StreamSpeech(fail_after=0)
        self.assertEqual(self.post().status_code, 502)
        self.assertTrue(self.deps.speech.closed)

    def test_gate_released_after_finish_and_after_failure(self):
        for fail in (None, 1, None, 0, None):
            self.deps.speech = StreamSpeech(fail_after=fail)
            r = self.post()
            self.assertNotEqual(r.status_code, 429)
            if fail == 1:                                  # the audio already sent stands
                self.assertEqual((r.status_code, r.content), (200, b"\x01\x00" * 100))
        self.assertEqual(self.post().status_code, 200)

    def test_gate_released_when_client_disconnects(self):
        self.deps.speech = StreamSpeech(chunks=[b"\x01\x00" * 100] * 50)
        with self.client.stream("POST", "/voice/tts/stream", json={"text": "Hello there."}, headers=self.h) as r:
            next(r.iter_bytes())
        self.assertTrue(self.deps.speech.closed)
        self.assertEqual(self.post().status_code, 200)

    def test_logs_no_words(self):
        self.deps.speech = StreamSpeech(fail_after=1)
        self.post("Hello there, secret words.")
        self.deps.speech = StreamSpeech(fail_after=0)
        self.post("Hello there, secret words.")
        self.assertTrue(self.logs)
        self.assertNotIn("secret", " ".join(m for _, m in self.logs))


class TestBody(unittest.TestCase):
    def test_body_closed_early_releases_gate_and_closes_speech(self):
        sp, gate, logs = StreamSpeech(chunks=[b"\x01\x00"] * 10), {"n": 1}, []

        async def run():
            gen = sp.tts_stream("x")
            first = await gen.__anext__()
            body = pcm_body(first, gen, gate, lambda *a: logs.append(a))
            self.assertEqual(await body.__anext__(), b"\x01\x00")
            await body.__anext__()
            await body.aclose()                              # what Starlette does when the listener goes away
        asyncio.run(run())
        self.assertEqual((gate["n"], sp.closed), (0, True))


class TestSpeakStream(unittest.TestCase):
    def test_speak_stream_rejects_empty_before_connecting(self):
        with mock.patch("websockets.asyncio.client.connect", side_effect=AssertionError("must not connect")):
            with self.assertRaises(SpeechError):
                asyncio.run(speak_stream("k", "**").__anext__())


if __name__ == "__main__":
    unittest.main()
