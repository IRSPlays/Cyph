"""OpenRouter client against a fake server (httpx.MockTransport): streaming text and tool calls, the free-tier 429,
a filtered answer, PDF parts, and the background generate()."""
import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import httpx

from cyph import openrouter as O

fails = 0


def check(ok, label):
    global fails
    print(("ok:   " if ok else "FAIL: ") + label)
    fails += 0 if ok else 1


def sse(*chunks):
    return "".join("data: " + json.dumps(c) + "\n\n" for c in chunks) + "data: [DONE]\n\n"


def delta(**d):
    return {"model": "nvidia/nemotron-3.5-super-vl:free", "choices": [{"delta": d, "finish_reason": None}]}


seen = {}


def handler_for(body_text, status=200, headers=None):
    def h(req):
        seen["body"] = json.loads(req.content)
        seen["auth"] = req.headers.get("authorization")
        return httpx.Response(status, text=body_text, headers=headers or {"content-type": "text/event-stream"})
    return h


async def run(client, msgs, tools=None):
    out = []
    async for kind, val in client.stream(msgs, tools):
        out.append((kind, val))
    return out


def reset():
    O.LIMIT.until = 0.0


# streamed text and a tool call split over chunks
reset()
body = sse(delta(content="Hel"), delta(content="lo"),
           delta(tool_calls=[{"index": 0, "id": "c1", "function": {"name": "add_task", "arguments": '{"ti'}}]),
           delta(tool_calls=[{"index": 0, "function": {"arguments": 'tle": "x"}'}}]),
           {"choices": [{"delta": {}, "finish_reason": "tool_calls"}]})
c = O.OpenRouterClient(key="k", reasoning=False, transport=httpx.MockTransport(handler_for(body)))
out = asyncio.run(run(c, [{"role": "user", "content": "hi"}],
                      [{"type": "function", "function": {"name": "add_task", "parameters": {}}}]))
check("".join(v for k, v in out if k == "text") == "Hello", "text streams")
check(out[-1] == ("tools", [{"id": "c1", "name": "add_task", "arguments": '{"title": "x"}'}]), "a tool call is put back together")
check(seen["auth"] == "Bearer k", "the key goes in the Authorization header")
check(seen["body"]["model"] == O.CHAT_MODELS[0] and "models" not in seen["body"], "free Nemotron first, no Gemma")
check(seen["body"]["reasoning"] == {"enabled": False} and seen["body"]["tools"], "reasoning off, tools sent")
on = O.OpenRouterClient(key="k", reasoning=True, max_tokens=2500).body([{"role": "user", "content": "hi"}], [])
check(on["reasoning"] == {"effort": "medium", "exclude": True} and on["max_tokens"] == 2500 + O.REASONING_EXTRA_TOKENS,
      "reasoning on: thinking kept out of the reply, with room for the answer on top")

# a PDF part changes shape; images pass through
msgs = O.to_openrouter([{"role": "user", "content": [{"type": "text", "text": "read"},
                                                      {"type": "file", "mime": "application/pdf", "data": "QUJD"},
                                                      {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,x"}}]}])
parts = msgs[0]["content"]
check(parts[1] == {"type": "file", "file": {"filename": "file.pdf", "file_data": "data:application/pdf;base64,QUJD"}}
      and parts[2]["type"] == "image_url", "PDF parts become OpenRouter files, images are unchanged")

# the free daily limit or a per-minute limit: paid Ember answers typed chat (his choice, 22 Dec 2026)
def ember_text(req):
    b = json.loads(req.content)
    asked.append(b)
    if b["model"] == O.FAST_MODEL:
        return httpx.Response(200, text=sse({"model": O.FAST_MODEL, "choices": [{"delta": {"content": "Ember here."}, "finish_reason": None}]}),
                              headers={"content-type": "text/event-stream"})
    return httpx.Response(429, json={"error": {"message": "Rate limit exceeded: free-models-per-day"}},
                          headers={"X-RateLimit-Reset": str(int((time.time() + 3600) * 1000))})


hi = [{"role": "user", "content": "hi"}]
reset()
asked = []
c = O.OpenRouterClient(key="k", transport=httpx.MockTransport(ember_text))
out = asyncio.run(run(c, hi))
check([v for k, v in out if k == "text"] == ["Ember here."], "out of free requests: Ember answers")
check(c.available(), "still available: Ember is paid, the free limit does not stop it")
asked.clear()
asyncio.run(run(c, hi))
check([b["model"] for b in asked] == [O.FAST_MODEL], "no free request is sent while the daily limit is hit")

reset()
asked = []
c = O.OpenRouterClient(key="k", transport=httpx.MockTransport(
    lambda r: ember_text(r) if json.loads(r.content)["model"] == O.FAST_MODEL else
    httpx.Response(429, json={"error": {"message": "Rate limit exceeded: free-models-per-min"}})))
out = asyncio.run(run(c, hi))
check([v for k, v in out if k == "text"] == ["Ember here."], "a per-minute limit: Ember answers")
check(O.LIMIT.until - time.time() < 60, "and the free model only pauses briefly")

# a filtered answer explains itself
reset()
c = O.OpenRouterClient(key="k", transport=httpx.MockTransport(handler_for(
    sse({"choices": [{"delta": {}, "finish_reason": "content_filter"}]}))))
out = asyncio.run(run(c, [{"role": "user", "content": "hi"}]))
check([v for k, v in out if k == "text"] == [O.BLOCKED], "a filtered answer says so instead of '...'")

# no key: not available
check(not O.OpenRouterClient(key="", models=["m"]).available() or bool(O.load_key()), "no key: not available")

# background generate(): JSON mode, and a retry without it when a model refuses response_format
reset()
bodies = []


def gen(req):
    b = json.loads(req.content)
    bodies.append(b)
    if "response_format" in b:
        return httpx.Response(400, json={"error": {"message": "response_format unsupported"}})
    return httpx.Response(200, json={"choices": [{"message": {"content": ' {"ops": []} '}}]})


g = O.openrouter_generate(key="k", transport=httpx.MockTransport(gen))
check(g("curate") == '{"ops": []}', "generate returns the text")
check("response_format" in bodies[0] and "response_format" not in bodies[1], "retries without JSON mode when refused")
check(bodies[0]["model"] == O.LIGHT_MODELS[0], "background jobs use the light list")

# a picture: Nemotron only (Gemma skipped); when NVIDIA's picture screening is down, paid Ember reads it instead
reset()
pic = [{"role": "user", "content": [{"type": "text", "text": "is this nice?"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]}]
DOWN = json.dumps({"error": {"message": "Provider returned error", "code": 503, "metadata": {"raw": json.dumps(
    {"error": {"message": "content safety screening is temporarily unavailable"}}), "provider_name": "Nvidia"}}})
check(not isinstance(O._error_for(503, DOWN), O.Refused), "screening being down is an outage, not a refusal")
check(isinstance(O._error_for(400, '{"error": {"message": "blocked by content safety"}}'), O.Refused), "a real safety refusal still is one")
bodies = []


def ember_after_down(req):
    b = json.loads(req.content)
    bodies.append(b)
    if b["model"] == O.FAST_MODEL:
        return httpx.Response(200, text=sse({"model": O.FAST_MODEL, "choices": [{"delta": {"content": "Bold, and it works."}, "finish_reason": None}]}),
                              headers={"content-type": "text/event-stream"})
    return httpx.Response(503, text=DOWN)


c = O.OpenRouterClient(key="k", transport=httpx.MockTransport(ember_after_down))
out = asyncio.run(run(c, pic))
check("".join(v for k, v in out if k == "text") == "Bold, and it works.", "Ember answers the picture when Nemotron can't")
check(bodies[0]["model"] == O.CHAT_MODELS[0] and "models" not in bodies[0], "a picture goes to Nemotron alone, no Gemma")
check(bodies[1]["model"] == O.FAST_MODEL and bodies[1].get("provider") == O.FAST_PROVIDER and "models" not in bodies[1], "then to Ember on Meta")
check(c.tried == ["Nemotron 3.5 VL", "Muse Ember"], "it remembers who it asked")
bodies.clear()
c = O.OpenRouterClient(key="k", transport=httpx.MockTransport(lambda r: bodies.append(json.loads(r.content)) or httpx.Response(503, text=DOWN)))
try:
    asyncio.run(run(c, pic))
    check(False, "both down raises")
except RuntimeError:
    check(c.tried == ["Nemotron 3.5 VL", "Muse Ember"], "both down raises, naming both")
# words only: the same two, and why the first one failed is kept for the log
bodies.clear()
c = O.OpenRouterClient(key="k", transport=httpx.MockTransport(ember_after_down))
out = asyncio.run(run(c, [{"role": "user", "content": "hi"}]))
check("".join(v for k, v in out if k == "text") == "Bold, and it works.", "Ember answers typed chat when Nemotron can't")
check([b["model"] for b in bodies] == [O.CHAT_MODELS[0], O.FAST_MODEL], "Nemotron then Ember, never Gemma")
check(c.tried == ["Nemotron 3.5 VL", "Muse Ember"] and c.failed == ["Nemotron 3.5 VL: openrouter HTTP 503"],
      f"the error code is kept: {c.failed}")
check(not any("gemma" in m for m in O.CHAT_MODELS), "Gemma is out of chat")

print("\nALL OPENROUTER TESTS PASSED" if not fails else f"\n{fails} FAILURES")
sys.exit(1 if fails else 0)
