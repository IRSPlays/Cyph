"""The phone's hearing and speaking over the Core API: auth, size, errors, and that nothing about the words is logged."""
import base64
import unittest

from cyph.core.speech import speakable
from tests.test_core_app import AppCase


class FakeSpeech:
    def __init__(self):
        self.heard = []

    def stt(self, pcm):
        self.heard.append(len(pcm))
        return "what time is it"

    async def tts(self, text):
        return b"RIFFfake" + text.encode()


class TestVoiceRoutes(AppCase):
    def b64(self, n):
        return base64.b64encode(b"\x01\x00" * n).decode()

    def test_needs_a_login_and_a_key(self):
        self.assertEqual(self.client.post("/voice/stt", json={"pcm": self.b64(10)}).status_code, 401)
        self.assertEqual(self.client.post("/voice/tts", json={"text": "hi"}).status_code, 401)
        h = self.headers()
        self.assertEqual(self.client.post("/voice/stt", json={"pcm": self.b64(10)}, headers=h).status_code, 501)
        self.assertEqual(self.client.get("/voice", headers=h).json(), {"stt": False, "tts": False})

    def test_a_recording_becomes_text_and_an_answer_becomes_audio(self):
        self.deps.speech = FakeSpeech()
        h = self.headers()
        self.assertEqual(self.client.get("/voice", headers=h).json(), {"stt": True, "tts": True})
        r = self.client.post("/voice/stt", json={"pcm": self.b64(16000)}, headers=h)       # 1 s, 64 KiB+ as base64
        self.assertEqual((r.status_code, r.json()), (200, {"text": "what time is it"}))
        r = self.client.post("/voice/tts", json={"text": "[happy] hello"}, headers=h)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(base64.b64decode(r.json()["wav"]).startswith(b"RIFF"))

    def test_a_30_second_recording_fits_but_other_routes_stay_small(self):
        self.deps.speech = FakeSpeech()
        h = self.headers()
        r = self.client.post("/voice/stt", json={"pcm": self.b64(16000 * 30)}, headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        r = self.client.post("/voice/tts", json={"text": "x" * 70000}, headers=h)
        self.assertEqual(r.status_code, 413)
        r = self.client.post("/voice/stt", json={"pcm": "A" * 1_700_000}, headers=h)
        self.assertEqual(r.status_code, 413)

    def test_bad_audio_and_failures_are_plain_errors_and_log_no_words(self):
        class Broken(FakeSpeech):
            def stt(self, pcm):
                raise RuntimeError("secret words here")

            async def tts(self, text):
                raise RuntimeError("secret words here")
        self.deps.speech = Broken()
        h = self.headers()
        self.assertEqual(self.client.post("/voice/stt", json={"pcm": "not base64!!"}, headers=h).status_code, 400)
        self.assertEqual(self.client.post("/voice/stt", json={"pcm": self.b64(10)}, headers=h).status_code, 502)
        self.assertEqual(self.client.post("/voice/tts", json={"text": "hi"}, headers=h).status_code, 502)
        self.assertNotIn("secret", " ".join(m for _, m in self.logs))


class TestSpeakable(unittest.TestCase):
    def test_strips_what_a_voice_must_not_read(self):
        self.assertEqual(speakable("[happy] Hey **there**! 😀 See [this](http://x.y)."), "Hey there! See this.")
        self.assertEqual(speakable("[sad]"), "")
        long = "One sentence here. " * 60
        out = speakable(long)
        self.assertLessEqual(len(out), 500)
        self.assertTrue(out.endswith("."))


if __name__ == "__main__":
    unittest.main()
