"""The server using the PC's local model: bridge /llm proxy, PcLlm, PcFirst's fallback to Gemini, and the model fallback."""
import asyncio
import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from cyph import local
from cyph.bridge import BridgeServer
from cyph.pcllm import PcFirst, PcLlm


def sse(*deltas):
    out = b""
    for d in deltas:
        out += b"data: " + json.dumps({"choices": [{"delta": d}]}).encode() + b"\n\n"
    return out + b"data: [DONE]\n\n"


class FakeLlama(BaseHTTPRequestHandler):
    seen = []
    healthy = True
    reply = sse({"content": "[happy] Hi "}, {"content": "there"})

    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send_response(200 if FakeLlama.healthy else 503)
        self.end_headers()

    def do_POST(self):
        n = int(self.headers["Content-Length"])
        FakeLlama.seen.append(json.loads(self.rfile.read(n)))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(FakeLlama.reply)


class Gemini:
    def __init__(self):
        self.calls = 0

    def available(self):
        return True

    async def stream(self, messages, tools):
        self.calls += 1
        yield "text", "gemini says hi"
        yield "tools", []


async def collect(client, messages=None, tools=None):
    out, calls = "", None
    async for kind, val in client.stream(messages or [{"role": "user", "content": "hi"}], tools):
        if kind == "text":
            out += val
        else:
            calls = val
    return out, calls


class TestPcLlm(unittest.TestCase):
    def setUp(self):
        FakeLlama.seen, FakeLlama.healthy = [], True
        FakeLlama.reply = sse({"content": "[happy] Hi "}, {"content": "there"})
        self.llama = ThreadingHTTPServer(("127.0.0.1", 0), FakeLlama)
        self.llama.daemon_threads = True
        threading.Thread(target=self.llama.serve_forever, daemon=True).start()
        self.tmp = tempfile.TemporaryDirectory()
        self.info = Path(self.tmp.name) / "bridge.json"
        self.bridge = BridgeServer(lambda t: "x", info_path=self.info,
                                   llm_url=lambda: f"http://127.0.0.1:{self.llama.server_address[1]}")
        self.bridge.start()
        self.addCleanup(self.cleanup)

    def cleanup(self):
        self.bridge.stop()
        self.llama.shutdown()
        self.llama.server_close()
        self.tmp.cleanup()

    def test_the_server_gets_the_pcs_answer_through_the_bridge(self):
        pc = PcLlm(self.info)
        self.assertTrue(pc.available())
        text, calls = asyncio.run(collect(pc, tools=[{"type": "function", "function": {"name": "t"}}]))
        self.assertEqual(text, "[happy] Hi there")
        self.assertEqual(calls, [])
        sent = FakeLlama.seen[0]
        self.assertTrue(sent["stream"] and sent["tools"] and sent["messages"][0]["content"] == "hi")

    def test_tool_calls_are_assembled(self):
        FakeLlama.reply = sse({"tool_calls": [{"index": 0, "id": "c1", "function": {"name": "plan_add", "arguments": '{"ti'}}]},
                              {"tool_calls": [{"index": 0, "function": {"arguments": 'tle":"x"}'}}]})
        text, calls = asyncio.run(collect(PcLlm(self.info)))
        self.assertEqual((text, calls), ("", [{"id": "c1", "name": "plan_add", "arguments": '{"title":"x"}'}]))

    def test_nothing_gets_through_without_the_token(self):
        import httpx
        info = json.loads(self.info.read_text())
        base = f"http://127.0.0.1:{info['port']}"
        self.assertEqual(httpx.post(base + "/llm", json={"messages": []}).status_code, 401)
        self.assertEqual(httpx.get(base + "/llm/health").status_code, 401)
        self.assertEqual(FakeLlama.seen, [])

    def test_a_model_that_is_not_up_is_not_available(self):
        FakeLlama.healthy = False
        self.assertFalse(PcLlm(self.info).available())
        self.assertFalse(PcLlm(Path(self.tmp.name) / "missing.json").available())      # PC off: no tunnel info

    def test_a_model_only_host_is_not_mistaken_for_a_live_desktop_session(self):
        from cyph.bridge import desktop_alive
        host = BridgeServer(lambda t: "x", info_path=Path(self.tmp.name) / "host.json", llm_url=lambda: "http://127.0.0.1:1", session=False)
        host.start()
        self.addCleanup(host.stop)
        self.assertTrue(desktop_alive(self.info))                                      # a full session
        self.assertFalse(desktop_alive(Path(self.tmp.name) / "host.json"))             # only the model: no arm, camera or voice

    def test_pc_first_uses_the_pc_and_falls_back_to_gemini(self):
        g = Gemini()
        first = PcFirst(PcLlm(self.info), g)
        self.assertEqual(asyncio.run(collect(first))[0], "[happy] Hi there")
        self.assertEqual((first.last, g.calls), ("pc", 0))
        FakeLlama.healthy = False
        off = PcFirst(PcLlm(self.info), g)
        self.assertEqual(asyncio.run(collect(off))[0], "gemini says hi")
        self.assertEqual((off.last, g.calls), ("gemini", 1))
        gone = PcFirst(PcLlm(Path(self.tmp.name) / "missing.json"), g)                  # PC switched off
        self.assertEqual(asyncio.run(collect(gone))[0], "gemini says hi")

    def test_not_wanted_means_gemini_even_when_the_pc_is_up(self):
        g = Gemini()
        first = PcFirst(PcLlm(self.info), g, wanted=lambda: False)
        self.assertEqual(asyncio.run(collect(first))[0], "gemini says hi")
        self.assertEqual(FakeLlama.seen, [])

    def test_an_empty_answer_from_the_pc_is_answered_by_gemini(self):
        FakeLlama.reply = sse({"content": ""})
        g = Gemini()
        first = PcFirst(PcLlm(self.info), g)
        self.assertEqual(asyncio.run(collect(first))[0], "gemini says hi")

    def test_a_failure_before_any_word_falls_back_and_marks_the_pc_down(self):
        class Broken(PcLlm):
            async def stream(self, messages, tools):
                raise RuntimeError("boom")
                yield
        g, pc = Gemini(), Broken(self.info)
        first = PcFirst(pc, g)
        self.assertEqual(asyncio.run(collect(first))[0], "gemini says hi")
        self.assertFalse(pc.available())                                                # left alone for a while
        self.assertEqual(asyncio.run(collect(first))[0], "gemini says hi")

    def test_a_failure_after_words_were_sent_is_raised_not_hidden(self):
        class Half(PcLlm):
            async def stream(self, messages, tools):
                yield "text", "half an ans"
                raise RuntimeError("tunnel dropped")
        g = Gemini()
        with self.assertRaises(RuntimeError):
            asyncio.run(collect(PcFirst(Half(self.info), g)))
        self.assertEqual(g.calls, 0)


class TestModelFallback(unittest.TestCase):
    def test_a_missing_lfm3_download_falls_back_to_qwen_instead_of_breaking(self):
        gone = {**local.LLM_PROFILES["lfm3"], "gguf": Path("/nope/a.gguf"), "mmproj": Path("/nope/b.gguf")}
        with mock.patch.dict(local.LLM_PROFILES, {"lfm3": gone}):
            cfg = local.LocalConfig()
            self.assertEqual((cfg.llm, cfg.fell_back_from), ("qwen35", "lfm3"))
            self.assertEqual(local.LocalConfig(llm="qwen35").fell_back_from, "")

    def test_lfm3_is_the_default_when_its_files_exist(self):
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / "a.gguf", Path(d) / "b.gguf"
            a.write_bytes(b"x"), b.write_bytes(b"x")
            here = {**local.LLM_PROFILES["lfm3"], "gguf": a, "mmproj": b}
            with mock.patch.dict(local.LLM_PROFILES, {"lfm3": here}):
                cfg = local.LocalConfig()
                self.assertEqual((cfg.llm, cfg.label, cfg.image_tokens), ("lfm3", "lfm3-vl-2b", 640))
                self.assertEqual(cfg.sampling["repeat_penalty"], 1.1)


if __name__ == "__main__":
    unittest.main()


class TestMoodFilterAndToolGuard(unittest.TestCase):
    def run_filter(self, pieces):
        from cyph.pcllm import MoodFilter
        f = MoodFilter()
        return "".join(f.feed(p) for p in pieces) + f.flush()

    def test_keeps_the_first_valid_tag_and_drops_the_rest(self):
        got = self.run_filter(["[happy]\nI hear you.\n\n[thought]\nThat is heavy.\n\n[curious]\nWhat part?"])
        self.assertEqual(got, "[happy]\nI hear you.\n\nThat is heavy.\n\nWhat part?")

    def test_an_invented_first_mood_becomes_a_real_one(self):
        from cyph.core.prompts import MOODS
        got = self.run_filter(["[thinking] Hmm. ", "[thought] more"])
        self.assertTrue(got.startswith("[") and got.split("]")[0][1:] in MOODS, got)
        self.assertNotIn("thought", got)

    def test_a_tag_split_across_pieces_and_ordinary_brackets_survive(self):
        self.assertEqual(self.run_filter(["[ha", "ppy] hi ", "[1] and [a, b] ok"]), "[happy] hi [1] and [a, b] ok")
        self.assertEqual(self.run_filter(["no tag at all"]), "no tag at all")
        self.assertEqual(self.run_filter(["half open [hap"]), "half open [hap")

    def test_messages_that_need_a_tool_are_spotted(self):
        from cyph.pcllm import needs_tools
        for text in ("put maths revision tomorrow at 9am", "remember my cat is orange", "pick up the red pen",
                     "remind me on friday", "stop the arm", "move parade to 3pm", "e-stop"):
            self.assertTrue(needs_tools(text), text)
        for text in ("yo im bored what should i do", "honestly ive been feeling weird lately", "what is this?",
                     "why do i keep my lives separate"):
            self.assertFalse(needs_tools(text), text)
