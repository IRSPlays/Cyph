import os
import unittest
from unittest import mock

from cyph.core import study


class FakeBlock:
    type = "text"
    def __init__(self, t): self.text = t


class FakeVertex:
    def __init__(self, text="hello", boom=None):
        self.calls, self.text, self.boom = [], text, boom
        self.messages = self
    def create(self, **kw):
        self.calls.append(kw)
        if self.boom:
            raise self.boom
        return mock.Mock(content=[FakeBlock(self.text)])


class ClaudeStudy(unittest.TestCase):
    def ai(self, **kw):
        a = study.ClaudeStudyAI(project="p", **kw)
        a.api_key = ""
        a._vx = FakeVertex(**kw.pop("vx", {})) if False else FakeVertex()
        return a

    def test_claude_answers_first(self):
        a = self.ai()
        self.assertEqual(a.generate("sys", "hi"), "hello")
        self.assertEqual(a.last_backend, "claude")
        self.assertEqual(a._vx.calls[0]["model"], "claude-haiku-5-5")
        self.assertEqual(a._vx.calls[0]["system"], "sys")

    def test_pictures_and_pdfs_go_as_blocks(self):
        a = self.ai()
        a.generate("s", "p", [{"data": b"x", "mime": "image/png"}, {"data": b"y", "mime": "application/pdf"}])
        kinds = [b["type"] for b in a._vx.calls[0]["messages"][0]["content"]]
        self.assertEqual(kinds, ["image", "document", "text"])

    def test_falls_back_to_gemini_when_claude_fails(self):
        a = self.ai()
        a._vx = FakeVertex(boom=RuntimeError("403 denied"))
        with mock.patch.object(study.GeminiStudyAI, "generate", return_value="from gemini"):
            self.assertEqual(a.generate("s", "p"), "from gemini")
        self.assertEqual(a.last_backend, "gemini")

    def test_no_project_or_key_means_gemini(self):
        vals = {"CYPH_STUDY_MODEL": "claude-haiku-5-5"}
        with mock.patch.object(study, "env_get", lambda n, d="": vals.get(n, d)), mock.patch.object(study, "_SA", study.Path("nope.json")):
            self.assertIs(type(study.make_study_ai()), study.GeminiStudyAI)

    def test_project_and_model_pick_claude(self):
        vals = {"CYPH_STUDY_MODEL": "claude-haiku-5-5", "CYPH_VERTEX_PROJECT": "p"}
        with mock.patch.object(study, "env_get", lambda n, d="": vals.get(n, d)):
            self.assertIs(type(study.make_study_ai()), study.ClaudeStudyAI)


if __name__ == "__main__":
    unittest.main()


class Express(unittest.TestCase):
    def test_key_goes_in_a_header_and_the_url_has_no_key(self):
        a = study.ClaudeStudyAI(project="")
        a.api_key = "SECRETKEY"
        seen = {}
        class R:
            status_code = 200
            def json(self): return {"content": [{"type": "text", "text": "hi"}]}
        def post(url, **kw):
            seen.update(url=url, **kw); return R()
        with mock.patch("httpx.post", post), mock.patch.object(study, "_SA", study.Path("nope.json")):
            self.assertEqual(a.generate("s", "p"), "hi")
        self.assertNotIn("SECRETKEY", seen["url"])
        self.assertEqual(seen["headers"]["x-goog-api-key"], "SECRETKEY")
        self.assertIn("publishers/anthropic/models/claude-haiku-5-5:rawPredict", seen["url"])
        self.assertEqual(seen["json"]["anthropic_version"], "vertex-2023-10-16")
