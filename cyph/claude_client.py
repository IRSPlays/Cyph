"""Claude Haiku 5.5 as the server's chat brain, streamed like router.GeminiClient: ("text", piece) and finally ("tools", [calls]).

Goes through Anthropic's own API when ANTHROPIC_API_KEY is set, else Google Vertex with the service account (vertex-sa.json).
WithFallback puts Gemini behind it, so when Claude cannot answer (no access, quota, outage) the same request still gets an answer."""
from __future__ import annotations

import asyncio
import base64
import json
import time
from pathlib import Path

from .router import _data_url


def to_anthropic(messages: list[dict]):
    """(system_text, messages) for the Anthropic Messages API. Tool calls become tool_use blocks, their results tool_result
    blocks in the next user turn; consecutive turns of one role are merged (Claude wants them to alternate)."""
    system, out = "", []

    def add(role, blocks):
        if not blocks:
            return
        if out and out[-1]["role"] == role:
            out[-1]["content"].extend(blocks)
        else:
            out.append({"role": role, "content": list(blocks)})

    for m in messages:
        role, c = m.get("role"), m.get("content")
        if role == "system":
            system += (c if isinstance(c, str) else "") + "\n"
            continue
        if role == "tool":
            add("user", [{"type": "tool_result", "tool_use_id": m.get("tool_call_id") or "tool",
                          "content": c if isinstance(c, str) else json.dumps(c)}])
            continue
        blocks = []
        if isinstance(c, str) and c.strip():
            blocks.append({"type": "text", "text": c})
        elif isinstance(c, list):
            for p in c:
                if p.get("type") == "text" and p.get("text"):
                    blocks.append({"type": "text", "text": p["text"]})
                elif p.get("type") == "file":
                    kind = "document" if p["mime"] == "application/pdf" else "image"
                    data = p["data"] if isinstance(p["data"], str) else base64.b64encode(p["data"]).decode()
                    blocks.append({"type": kind, "source": {"type": "base64", "media_type": p["mime"], "data": data}})
                elif p.get("type") == "image_url":
                    d = _data_url((p.get("image_url") or {}).get("url", ""))
                    if d:
                        blocks.append({"type": "image", "source": {"type": "base64", "media_type": d[0], "data": base64.b64encode(d[1]).decode()}})
        if role == "assistant":
            for tc in m.get("tool_calls") or []:
                fn = tc.get("function") or {}
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except ValueError:
                    args = {}
                blocks.append({"type": "tool_use", "id": tc.get("id") or f"call_{time.time_ns()}", "name": fn.get("name"), "input": args})
        add("assistant" if role == "assistant" else "user", blocks)
    if out and out[0]["role"] != "user":
        out.insert(0, {"role": "user", "content": [{"type": "text", "text": "(start)"}]})
    return system.strip(), out


def to_anthropic_tools(tools: list[dict] | None):
    out = []
    for t in tools or []:
        fn = t.get("function") or {}
        schema = fn.get("parameters") or {}
        out.append({"name": fn.get("name"), "description": fn.get("description", ""),
                    "input_schema": schema if schema.get("properties") else {"type": "object", "properties": {}}})
    return out


class ClaudeClient:
    def __init__(self, model: str = "claude-haiku-5-5", max_tokens: int = 2500, budget=None, client=None):
        self.model, self.max_tokens, self.budget = model, max_tokens, budget
        self._client, self._injected, self._loop = client, client is not None, None

    def _cl(self):
        try:                                    # async clients are tied to the loop they first ran on; rebuild per loop
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        if not self._injected and loop is not None and self._loop is not None and loop is not self._loop:
            self._client = None
        if loop is not None:
            self._loop = loop
        if self._client is None:
            from .keys import env_get
            key = env_get("ANTHROPIC_API_KEY")
            if key:
                from anthropic import AsyncAnthropic
                self._client = AsyncAnthropic(api_key=key, timeout=90.0)
            else:
                sa = Path(__file__).resolve().parents[1] / "vertex-sa.json"
                if not sa.exists():
                    raise RuntimeError("no Claude access (ANTHROPIC_API_KEY or vertex-sa.json)")
                from anthropic import AsyncAnthropicVertex
                from google.oauth2 import service_account
                creds = service_account.Credentials.from_service_account_file(str(sa), scopes=["https://www.googleapis.com/auth/cloud-platform"])
                self._client = AsyncAnthropicVertex(region=env_get("CYPH_VERTEX_REGION", "global"), project_id=creds.project_id,
                                                    credentials=creds, timeout=90.0)
        return self._client

    def available(self) -> bool:
        try:
            self._cl()
            return True
        except Exception:
            return False

    async def stream(self, messages, tools):
        system, msgs = to_anthropic(messages)
        kw = {"model": self.model, "max_tokens": self.max_tokens, "messages": msgs}
        if system:
            kw["system"] = system
        tl = to_anthropic_tools(tools)
        if tl:
            kw["tools"] = tl
        if self.budget:
            self.budget.record()
        async with self._cl().messages.stream(**kw) as s:
            async for text in s.text_stream:
                if text:
                    yield "text", text
            final = await s.get_final_message()
        calls = [{"id": b.id, "name": b.name, "arguments": json.dumps(b.input or {})}
                 for b in final.content if getattr(b, "type", "") == "tool_use"]
        yield "tools", calls


class WithFallback:
    """Claude first; if it fails before saying anything, the same request goes to the secondary (Gemini)."""

    def __init__(self, primary, secondary, log=None):
        self.primary, self.secondary, self.log = primary, secondary, log
        self.model = getattr(secondary, "model", "")
        self.last = ""

    def available(self) -> bool:
        return self.primary.available() or self.secondary.available()

    async def stream(self, messages, tools):
        started = False
        if self.primary.available():
            try:
                async for item in self.primary.stream(messages, tools):
                    started = True
                    yield item
                self.last = "claude"
                return
            except Exception as e:
                if started:                      # half an answer cannot be taken back
                    raise
                if self.log:
                    try:
                        self.log(f"claude failed ({type(e).__name__}), using gemini")
                    except Exception:
                        pass
        self.last = "gemini"
        async for item in self.secondary.stream(messages, tools):
            yield item
