"""Study writing, marking and cards use Nemotron 3.5 only: no fallback to another model, and no Gemini for writing."""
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
