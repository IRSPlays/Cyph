"""The AI provider's own safety filter sometimes refuses ordinary school material. That is said plainly, and the same
request is not sent again and again."""
from __future__ import annotations

import httpx
import pytest

from cyph import openrouter
from cyph.core.study import OpenRouterStudyAI, StudyError

RAW = {"error": {"message": "Provider returned error", "code": 422,
                 "metadata": {"raw": '{"error":{"message":"input rejected by content safety screening"}}', "provider_name": "Nvidia"}}}


@pytest.mark.parametrize("status", [422, 200])
def test_a_refusal_is_said_plainly_and_not_repeated(monkeypatch, status):
    sent = []
    def answer(req):
        sent.append(1)
        return httpx.Response(status, json=RAW)
    monkeypatch.setattr(openrouter.time, "sleep", lambda s: None)
    ai = OpenRouterStudyAI()
    ai._or = openrouter.openrouter_generate(models=["m"], json_mode=False, key="k", transport=httpx.MockTransport(answer))
    with pytest.raises(StudyError) as e:
        ai.generate("s", "p", [])
    assert "safety filter" in str(e.value) and "RuntimeError" not in str(e.value) and e.value.code == 422
    assert len(sent) == 1


def test_other_failures_are_still_tried_again(monkeypatch):
    sent = []
    def answer(req):
        sent.append(1)
        return httpx.Response(500, json={"error": {"message": "down"}})
    monkeypatch.setattr(openrouter.time, "sleep", lambda s: None)
    with pytest.raises(RuntimeError):
        openrouter.openrouter_generate(models=["m"], key="k", transport=httpx.MockTransport(answer))("p")
    assert len(sent) == 3
