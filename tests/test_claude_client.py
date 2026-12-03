import asyncio
import json
import unittest

from cyph.claude_client import ClaudeClient, WithFallback, to_anthropic, to_anthropic_tools


class Convert(unittest.TestCase):
    def test_tool_round_trip(self):
        msgs = [{"role": "system", "content": "be Cyph"}, {"role": "user", "content": "weather?"},
                {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "function": {"name": "wx", "arguments": '{"city":"SG"}'}}]},
                {"role": "tool", "tool_call_id": "c1", "content": "31C"}, {"role": "user", "content": "thanks"}]
        system, out = to_anthropic(msgs)
        self.assertEqual(system, "be Cyph")
        self.assertEqual([m["role"] for m in out], ["user", "assistant", "user"])
        self.assertEqual(out[1]["content"][0], {"type": "tool_use", "id": "c1", "name": "wx", "input": {"city": "SG"}})
        self.assertEqual([b["type"] for b in out[2]["content"]], ["tool_result", "text"])   # merged into one user turn

    def test_starts_with_a_user_turn(self):
        _, out = to_anthropic([{"role": "assistant", "content": "hi"}])
        self.assertEqual(out[0]["role"], "user")

    def test_tools(self):
        t = to_anthropic_tools([{"function": {"name": "a", "description": "d", "parameters": {"properties": {"x": {"type": "string"}}}}},
                                {"function": {"name": "b"}}])
        self.assertIn("x", t[0]["input_schema"]["properties"])
        self.assertEqual(t[1]["input_schema"], {"type": "object", "properties": {}})


class Dead:
    def available(self): return True
    async def stream(self, m, t):
        raise RuntimeError("quota")
        yield


class Good:
    model = "g"
    def available(self): return True
    async def stream(self, m, t):
        yield "text", "from gemini"
        yield "tools", []


async def collect(c):
    return [x async for x in c.stream([{"role": "user", "content": "hi"}], None)]


class Fallback(unittest.TestCase):
    def test_gemini_answers_when_claude_fails_first(self):
        logs = []
        c = WithFallback(Dead(), Good(), log=logs.append)
        self.assertEqual(asyncio.run(collect(c))[0], ("text", "from gemini"))
        self.assertEqual(c.last, "gemini")
        self.assertTrue(logs)

    def test_client_without_any_access_is_unavailable(self):
        cc = ClaudeClient()
        import cyph.claude_client as m
        from unittest import mock
        with mock.patch("cyph.keys.env_get", lambda n, d="": d), mock.patch.object(m.Path, "exists", lambda self: False):
            self.assertFalse(cc.available())


if __name__ == "__main__":
    unittest.main()
