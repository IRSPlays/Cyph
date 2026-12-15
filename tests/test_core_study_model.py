"""Study writing, marking and cards use Nemotron 3.5 only: no fallback to another model, and no Gemini for writing."""
import json

import httpx

from cyph import openrouter
from cyph.core.study import OpenRouterStudyAI


def test_study_asks_nemotron_only(monkeypatch):
    sent = []

    def handler(req):
        import json
        sent.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}], "model": "nvidia/nemotron-3.5-super-vl:free"})

    real = openrouter.openrouter_generate
    monkeypatch.setattr(openrouter, "openrouter_generate", lambda **kw: real(key="k", transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(openrouter, "load_key", lambda: "k")
    ai = OpenRouterStudyAI()
    assert ai.generate("sys", "hello") == "ok"
    assert sent[0]["model"] == "nvidia/nemotron-3.5-super-vl:free"
    assert "models" not in sent[0]                 # no fallback list: never Gemma


def _gen(handler, **kw):
    return openrouter.openrouter_generate(key="k", transport=httpx.MockTransport(handler), **kw)


def test_every_background_and_study_job_thinks_at_medium_effort():
    import json
    sent = []

    def handler(req):
        sent.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    assert _gen(handler, max_tokens=8192, json_mode=False)("hello") == "ok"
    assert _gen(handler)("hello") == "ok"
    for b, room in zip(sent, (8192, openrouter.JOB_TOKENS)):
        assert b["reasoning"] == {"effort": "medium", "exclude": True}
        assert b["max_tokens"] == room + openrouter.REASONING_EXTRA_TOKENS     # thinking never eats the answer's room


def test_an_answer_lost_to_thinking_is_asked_again_without_it(monkeypatch):
    import json
    waits = []
    monkeypatch.setattr(openrouter.time, "sleep", waits.append)

    def handler(req):
        if json.loads(req.content)["reasoning"].get("effort"):
            return httpx.Response(200, json={"choices": [{"message": {"content": None}, "finish_reason": "length"}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]})

    assert _gen(handler)("hello") == "ok"
    assert waits == []                             # nothing is busy, so there is nothing to wait for


GEMMA_MOST = 32768          # what the fallback model will accept; asking for more is refused outright


def test_there_is_room_to_think_and_still_answer_in_full():
    import json
    sent = []

    def handler(req):
        sent.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    _gen(handler)("hello")
    chat = openrouter.OpenRouterClient(key="k", reasoning=True).body([{"role": "user", "content": "hi"}], [])
    for b in (sent[0], chat):
        assert 24000 <= b["max_tokens"] <= GEMMA_MOST
    assert openrouter.REASONING_EXTRA_TOKENS >= 16000 and openrouter.STUDY_TOKENS >= 16000


def test_study_uses_the_bigger_room(monkeypatch):
    got = {}
    monkeypatch.setattr(openrouter, "openrouter_generate", lambda **kw: got.update(kw) or (lambda *a, **k: "ok"))
    OpenRouterStudyAI()
    assert got["max_tokens"] == openrouter.STUDY_TOKENS


def test_a_job_that_thinks_past_the_time_limit_is_answered_without_thinking(monkeypatch):
    import json
    monkeypatch.setattr(openrouter.time, "sleep", lambda s: None)

    def handler(req):
        if json.loads(req.content)["reasoning"].get("effort"):
            raise httpx.ReadTimeout("slow", request=req)
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    assert _gen(handler)("hello") == "ok"


def test_a_job_kept_alive_with_blank_bytes_still_ends_on_time(monkeypatch):
    """OpenRouter sends whitespace while a model thinks, so a limit on silence alone never comes: one look ran 20 minutes."""
    import json
    import time
    monkeypatch.setattr(openrouter, "JOB_TIMEOUT_S", 0.3)
    real = time.sleep
    monkeypatch.setattr(openrouter.time, "sleep", lambda s: None)

    class Dots(httpx.SyncByteStream):
        def __iter__(self):
            for _ in range(60):
                real(0.05)
                yield b" "
            yield json.dumps({"choices": [{"message": {"content": "late"}}]}).encode()

    def handler(req):
        if json.loads(req.content)["reasoning"].get("effort"):
            return httpx.Response(200, stream=Dots())
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    t = time.monotonic()
    assert _gen(handler)("hello") == "ok"
    assert time.monotonic() - t < 1.5


def _chat(first):
    """Run one chat turn. `first` is the reply to a request that thinks; one without thinking says "ok"."""
    import asyncio
    import json
    sent = []

    def handler(req):
        b = json.loads(req.content)
        sent.append(b)
        if b["reasoning"].get("effort"):
            return first()
        return httpx.Response(200, text='data: {"choices": [{"delta": {"content": "ok"}, "finish_reason": "stop"}]}\n\ndata: [DONE]\n\n')

    async def go():
        c = openrouter.OpenRouterClient(models=["m"], key="k", reasoning=True, transport=httpx.MockTransport(handler))
        return [x async for x in c.stream([{"role": "user", "content": "hi"}], [])]
    return asyncio.run(go()), sent


def test_chat_that_spends_its_room_thinking_answers_without_thinking():
    out, sent = _chat(lambda: httpx.Response(200, text='data: {"choices": [{"delta": {"content": ""}, "finish_reason": "length"}]}\n\ndata: [DONE]\n\n'))
    assert out == [("text", "ok"), ("tools", [])] and len(sent) == 2


def test_chat_kept_waiting_by_keepalives_answers_without_thinking(monkeypatch):
    import asyncio
    import time
    monkeypatch.setattr(openrouter, "CHAT_THINK_S", 0.3)

    class Dots(httpx.AsyncByteStream):
        async def __aiter__(self):
            for _ in range(60):
                await asyncio.sleep(0.05)
                yield b": OPENROUTER PROCESSING\n\n"

    t = time.monotonic()
    out, sent = _chat(lambda: httpx.Response(200, stream=Dots()))
    assert out == [("text", "ok"), ("tools", [])] and len(sent) == 2
    assert time.monotonic() - t < 1.5


def test_an_error_inside_a_good_looking_answer_is_tried_again(monkeypatch):
    monkeypatch.setattr(openrouter.time, "sleep", lambda s: None)
    replies = [{"error": {"code": 502, "message": "provider died"}}, {"choices": []}, {"choices": [{"message": {"content": "ok"}}]}]
    assert _gen(lambda req: httpx.Response(200, json=replies.pop(0)))("hello") == "ok"


def test_a_busy_minute_is_not_called_the_end_of_the_day(monkeypatch):
    import pytest
    from cyph.core import study
    monkeypatch.setattr(openrouter, "LIMIT", openrouter._Limit())
    ai = study.OpenRouterStudyAI()

    def busy(*a, **k):
        raise openrouter.OutOfRequests("per-minute")
    ai._or = busy
    with pytest.raises(study.StudyError) as e:
        ai.generate("s", "p")
    assert "minute" in str(e.value) and "8 am" not in str(e.value)
    openrouter.LIMIT.daily = True
    with pytest.raises(study.StudyError) as e:
        ai.generate("s", "p")
    assert "8 am" in str(e.value)


def test_one_question_can_think_less_than_the_rest(monkeypatch):
    from cyph import openrouter
    import httpx
    monkeypatch.setattr(openrouter.LIMIT, "until", 0.0)
    seen = []

    def answer(req):
        seen.append(json.loads(req.content)["reasoning"])
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]})
    ai = OpenRouterStudyAI()
    ai._or = openrouter.openrouter_generate(models=["m"], json_mode=False, key="k", transport=httpx.MockTransport(answer))
    ai.generate_at("low", "s", "p")
    ai.generate_at("off", "s", "p")
    ai.generate("s", "p")
    assert seen == [{"effort": "low", "exclude": True}, {"enabled": False}, {"effort": "medium", "exclude": True}]


def test_a_number_for_the_effort_is_a_hard_limit_on_thinking():
    assert openrouter.reasoning(True, "2500") == {"max_tokens": 2500, "exclude": True}
