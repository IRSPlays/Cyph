"""OpenRouter's free models in place of Gemini for chat and the background jobs (memory, summary, planner, Study).

OpenRouter speaks the OpenAI chat format, which is what Cyph's messages already are, so nothing is converted except
PDF parts. The free models have platform limits (checked 2026-12-02, openrouter.ai/docs/api/reference/limits):
20 requests a minute, and 50 a day for an account that never bought credits, 1000 a day once it bought 10 credits.
The daily count is shared by ALL free models, so trying another free model never gets round it; it only helps when
one provider is busy. When the day's requests are used up Cyph says so instead of answering with nothing.

The key is OPENROUTER_API_KEY (environment or cyph/.env). It is never logged."""
from __future__ import annotations

import json
import threading
import time
from datetime import datetime, timezone

from .keys import env_get

URL = "https://openrouter.ai/api/v1"
# Vision + tools first; Gemma 4 31B (also vision + tools) when NVIDIA's endpoint is busy or down.
CHAT_MODELS = ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-31b-it:free"]
LIGHT_MODELS = ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-26b-a4b-it:free"]
STUDY_MODELS = ["nvidia/nemotron-3.5-super-vl:free"]     # study: Nemotron 3.5 only, no fallback (his choice, 2026-12-15)
# What he waits on in Study (tutor, board, marking, notes check, stuck cards): the PAID Muse Ember 1.1 from Meta only, never
# Google Vertex; when Meta is down it is free Nemotron again (his choices, 2026-12-17). $0.07 / $0.35 per million tokens.
FAST_MODEL = "meta/muse-ember-1.1"
FAST_PROVIDER = {"order": ["meta"], "allow_fallbacks": False}
ASK_TIMEOUT_S = 90.0
JOB_TIMEOUT_S = 270.0      # a whole answer at once, with the thinking before it (a full page took 224 s at about 105 tokens a second)
CHAT_THINK_S = 40.0        # chat with no word yet after this long answers without more thinking: the app waits 75 s in all
# Cyph's chat thinks before he answers (CYPH_OR_REASONING=off turns it off). The thinking is kept out of the reply and
# spends its own tokens, so the answer gets room on top of it. Study and the background jobs think too (his choice,
# 2026-12-15: medium effort for everything; CYPH_OR_REASONING_EFFORT changes it for all of them).
REASONING_EXTRA_TOKENS = 16000
# Room for the answer itself. With the thinking on top, chat and the background jobs stay under the 32,768 that Gemma (the
# fallback) accepts; study asks Nemotron only, which allows 131,072.
CHAT_TOKENS = JOB_TOKENS = 8000
STUDY_TOKENS = 16000


def reasoning_from_env() -> bool:
    return (env_get("CYPH_OR_REASONING") or "on").strip().lower() not in ("0", "off", "false", "no")


def reasoning(on: bool = True, effort: str = "") -> dict:
    """The thinking part of a request, the same for chat, study and the background jobs unless one asks for less ("off": none;
    a number is a hard limit in tokens, the one setting that reliably makes it quicker)."""
    if not on or effort == "off":
        return {"enabled": False}
    if effort.isdigit():
        return {"max_tokens": int(effort), "exclude": True}
    return {"effort": effort or (env_get("CYPH_OR_REASONING_EFFORT") or "medium").strip().lower(), "exclude": True}


OUT_OF_REQUESTS = ("[sad] I have used up today's free thinking on OpenRouter, so I cannot answer until it resets "
                   "(8 am Singapore time). Nothing is lost: ask me again then.")
BLOCKED = ("[confused] The model's filter refused that message, so I have no answer. It is usually a false alarm "
           "on the wording: say it a different way and I will reply.")


SHORT_NAMES = {"nvidia/nemotron-3.5-super-vl": "Nemotron 3.5 VL", "google/gemma-4-31b-it": "Gemma 4 31B",
               "google/gemma-4-26b-a4b-it": "Gemma 4 26B", "meta/muse-ember-1.1": "Muse Ember"}


def short_name(model_id: str) -> str:
    """"nvidia/nemotron-3.5-super-vl:free" -> "Nemotron 3.5 VL", for the status lights. Unknown ids keep their own name."""
    base = (model_id or "").split(":")[0]
    if base in SHORT_NAMES:
        return SHORT_NAMES[base]
    return base.split("/")[-1].replace("-", " ").title() if base else ""


def load_key() -> str:
    return env_get("OPENROUTER_API_KEY") or env_get("OPENROUTER_KEY")


def models_from_env(name: str, default: list[str]) -> list[str]:
    """CYPH_OR_CHAT_MODELS / CYPH_OR_LIGHT_MODELS: a comma-separated list overrides the defaults."""
    raw = env_get(name)
    return [m.strip() for m in raw.split(",") if m.strip()] if raw else list(default)


class GivenUp(Exception):
    """Nobody wants this answer any more."""


_WANTED = threading.local()


def give_up_when(stopped=None):
    """Background requests made from this thread end early once `stopped()` is true. None: never."""
    _WANTED.stopped = stopped


def given_up() -> bool:
    f = getattr(_WANTED, "stopped", None)
    return bool(f and f())


class OutOfRequests(RuntimeError):
    """A 429 from OpenRouter: the free per-minute or per-day limit."""


class Refused(RuntimeError):
    """The provider's own safety filter turned the request down. The same request again gets the same answer."""


class _Limit:
    """Remembers a daily-limit 429 until OpenRouter's reset (00:00 UTC), so Cyph does not hammer it all day."""

    def __init__(self):
        self.until, self.daily = 0.0, False

    def hit(self, reset_ms: str | None, daily: bool):
        self.daily = daily
        if reset_ms and reset_ms.isdigit():
            self.until = int(reset_ms) / 1000.0
        elif daily:
            now = datetime.now(timezone.utc)
            self.until = datetime(now.year, now.month, now.day, tzinfo=timezone.utc).timestamp() + 86400
        else:
            self.until = time.time() + 30

    def blocked(self) -> bool:
        return time.time() < self.until


LIMIT = _Limit()                     # one per process: every client shares the account's limit


def to_openrouter(messages: list[dict]) -> list[dict]:
    """Cyph's messages are OpenAI-style already; only its PDF parts ({"type": "file", "mime", "data"}) change shape."""
    out = []
    for m in messages:
        c = m.get("content")
        if isinstance(c, list):
            parts = []
            for p in c:
                if p.get("type") == "file" and "data" in p:
                    parts.append({"type": "file", "file": {"filename": p.get("name") or "file.pdf",
                                  "file_data": f"data:{p.get('mime', 'application/pdf')};base64,{p['data']}"}})
                else:
                    parts.append(p)
            m = dict(m, content=parts)
        out.append(m)
    return out


def _headers(key: str) -> dict:
    return {"Authorization": "Bearer " + key, "Content-Type": "application/json", "X-Title": "Cyph"}


def _raise_for(r, body_text: str = "", free: bool = True):
    if r.status_code == 429 and not free:
        raise RuntimeError("openrouter 429 on a paid model")        # busy, not the free daily limit: leave LIMIT alone
    if r.status_code == 429:
        daily = "per-day" in body_text or "per day" in body_text or "free-models-per-day" in body_text
        LIMIT.hit(r.headers.get("X-RateLimit-Reset"), daily)
        raise OutOfRequests(f"openrouter 429 ({'daily' if daily else 'per-minute'} limit)")
    e = _error_for(r.status_code, body_text)
    if e:
        raise e


def _error_for(status: int, body_text: str):
    """What a reply that is not an answer means. NVIDIA's picture screening being down ("content safety screening is
    temporarily unavailable", 503) is an outage to retry elsewhere, not the filter turning the message down."""
    if "content safety" in body_text and "unavailable" not in body_text and (status != 200 or '"choices"' not in body_text):
        return Refused("openrouter: refused by the provider's safety filter")
    if status != 200:
        return RuntimeError(f"openrouter HTTP {status}")
    return None


def _has_picture(messages) -> bool:
    return any(isinstance(m.get("content"), list) and any(p.get("type") == "image_url" for p in m["content"] if isinstance(p, dict))
               for m in messages)


class OpenRouterClient:
    """Streams like router.GeminiClient: yields ("text", str) pieces and finally ("tools", [calls])."""

    def __init__(self, models: list[str] | None = None, max_tokens: int = CHAT_TOKENS, key: str | None = None,
                 reasoning: bool | None = None, transport=None):
        self.models = models or models_from_env("CYPH_OR_CHAT_MODELS", CHAT_MODELS)
        self.model = self.models[0]
        self.max_tokens, self._key = max_tokens, key
        self.reasoning = reasoning_from_env() if reasoning is None else reasoning
        self.transport = transport                 # tests pass an httpx.MockTransport
        self.sigs: dict = {}                       # unused; GeminiClient callers read it
        self.last_blocked = ""
        self.last_model = ""
        self.tried: list[str] = []                  # who this answer was asked of, for an honest "X failed" line

    def key(self) -> str:
        return self._key or load_key()

    def available(self) -> bool:
        return bool(self.key()) and not (LIMIT.blocked() and LIMIT.daily)

    def body(self, messages, tools, stream: bool = True) -> dict:
        b = {"model": self.models[0], "messages": to_openrouter(messages), "stream": stream,
             "max_tokens": self.max_tokens + (REASONING_EXTRA_TOKENS if self.reasoning else 0)}
        if len(self.models) > 1:
            b["models"] = self.models              # OpenRouter's own fallback: the next model if the first fails
        if tools:
            b["tools"] = tools
        b["reasoning"] = reasoning(self.reasoning)
        return b

    async def stream(self, messages, tools):
        """One answer. If the thinking used up the room or the time before a word came, ask again for just the answer.
        A picture goes to the first model alone (no Gemma), and if it cannot answer, to paid Muse Ember on Meta (his
        choice, 19 Dec 2026: NVIDIA's picture screening went down and Gemma was rate-limited)."""
        routes = [{"model": self.models[0]}, {"model": FAST_MODEL, "provider": FAST_PROVIDER}] if _has_picture(messages) else [None]
        self.tried = []
        for i, route in enumerate(routes):
            self.tried += [short_name(route["model"])] if route else [short_name(m) for m in self.models]
            said = False
            try:
                lost: list = []
                async for piece in self._stream(messages, tools, self.reasoning, lost, route):
                    said = said or piece[0] == "text"
                    yield piece
                if lost:
                    async for piece in self._stream(messages, tools, False, [], route):
                        yield piece
                return
            except Exception:
                if said or i == len(routes) - 1:
                    raise

    async def _stream(self, messages, tools, think: bool, lost: list, route: dict | None = None):
        import httpx
        key = self.key()
        if not key:
            raise RuntimeError("no OPENROUTER_API_KEY (environment or cyph/.env)")
        paid = bool(route) and route["model"] == FAST_MODEL
        if LIMIT.blocked() and LIMIT.daily and not paid:
            if route:                                  # a picture: Ember can still read it
                raise OutOfRequests("openrouter: today's free limit")
            yield "text", OUT_OF_REQUESTS
            yield "tools", []
            return
        calls: dict[int, dict] = {}
        said, finish, end, late = False, "", time.monotonic() + CHAT_THINK_S, False
        body = self.body(messages, tools)
        body["reasoning"] = reasoning(think)
        if route:
            body.pop("models", None)
            body.update(route)
        kw = {"transport": self.transport} if self.transport else {}
        async with httpx.AsyncClient(timeout=httpx.Timeout(ASK_TIMEOUT_S, connect=8.0), **kw) as cl:
            async with cl.stream("POST", URL + "/chat/completions", json=body,
                                 headers=_headers(key)) as r:
                if r.status_code != 200:
                    text = (await r.aread()).decode("utf-8", "replace")
                    try:
                        _raise_for(r, text, free=not paid)
                    except OutOfRequests:
                        if not LIMIT.daily or route:   # a per-minute limit, or a picture Ember can read: let the caller go on
                            raise
                        yield "text", OUT_OF_REQUESTS
                        yield "tools", []
                        return
                async for line in r.aiter_lines():
                    if think and not said and not calls and time.monotonic() > end:
                        late = True                # only keep-alive lines so far: he is thinking in circles
                        break
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except ValueError:
                        continue
                    if chunk.get("error"):         # an error after the stream started (provider died mid-answer)
                        if said:
                            break
                        raise RuntimeError(f"openrouter error {chunk['error'].get('code', '')}")
                    self.last_model = chunk.get("model") or self.last_model
                    for ch in chunk.get("choices") or []:
                        finish = ch.get("finish_reason") or finish
                        delta = ch.get("delta") or {}
                        if delta.get("content"):
                            said = True
                            yield "text", delta["content"]
                        for tc in delta.get("tool_calls") or []:
                            slot = calls.setdefault(tc.get("index", 0), {"id": tc.get("id"), "name": "", "arguments": ""})
                            fn = tc.get("function") or {}
                            slot["id"] = tc.get("id") or slot["id"]
                            slot["name"] += fn.get("name") or ""
                            slot["arguments"] += fn.get("arguments") or ""
        out = []
        for i in sorted(calls):
            c = calls[i]
            if c["name"]:
                c["id"] = c["id"] or f"orcall_{time.time_ns()}_{i}"
                out.append(c)
        if think and not said and not out and (late or finish == "length"):
            lost.append(True)
            return
        if not said and not out and finish == "content_filter":
            self.last_blocked = finish
            yield "text", BLOCKED
        yield "tools", out


def openrouter_generate(models: list[str] | None = None, json_mode: bool = True, max_tokens: int = JOB_TOKENS,
                        key: str | None = None, transport=None, provider: dict | None = None, attempts: int = 3):
    """generate(prompt) -> text, like memory.gemini_generate, for the background jobs (memory, summary, planner).
    `provider` pins who serves it; `attempts` 1 gives up at once (the caller has somewhere else to go)."""
    import httpx
    models = models or models_from_env("CYPH_OR_LIGHT_MODELS", LIGHT_MODELS)
    free = all(m.endswith(":free") for m in models)

    def generate(prompt: str, system: str = "", parts=(), effort: str = "") -> str:
        k = key or load_key()
        if not k:
            raise RuntimeError("no OPENROUTER_API_KEY (environment or cyph/.env)")
        if free and LIMIT.blocked() and LIMIT.daily:
            raise OutOfRequests("openrouter: today's free requests are used up")
        content = [{"type": "text", "text": prompt}] + list(parts) if parts else prompt
        msgs = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": content}]
        body = {"model": models[0], "messages": to_openrouter(msgs), "max_tokens": max_tokens + REASONING_EXTRA_TOKENS, "temperature": 0.2,
                "reasoning": reasoning(effort=effort)}
        if len(models) > 1:
            body["models"] = models
        if provider:
            body["provider"] = provider
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        kw = {"transport": transport} if transport else {}
        last = None
        for attempt in range(attempts):            # a busy provider or a per-minute limit is retried
            try:
                # read as it comes: blank bytes keep the line alive while a model thinks, so only a clock ends it
                end = time.monotonic() + JOB_TIMEOUT_S
                with httpx.Client(timeout=JOB_TIMEOUT_S, **kw) as cl, cl.stream("POST", URL + "/chat/completions", json=body, headers=_headers(k)) as s:
                    got = b""
                    for piece in s.iter_bytes():
                        got += piece
                        if given_up():
                            raise GivenUp()
                        if time.monotonic() > end:
                            raise httpx.ReadTimeout("openrouter: thought for too long", request=s.request)
                r = httpx.Response(s.status_code, headers={h: v for h, v in s.headers.items() if h.lower() not in ("content-encoding", "content-length", "transfer-encoding")},
                                   content=got, request=s.request)
                if r.status_code == 400 and "response_format" in body:
                    body.pop("response_format")    # a model that cannot promise JSON: the prompt still asks for it
                    continue
                _raise_for(r, r.text, free)
                j = r.json()
                if j.get("error") or not j.get("choices"):     # it failed after the 200 had gone out
                    code = (j.get("error") or {}).get("code")
                    if code == 429:
                        _raise_for(httpx.Response(429, request=r.request), r.text, free)
                    raise RuntimeError(f"openrouter error {code or 'no answer'}")
                ch = j["choices"][0]
                text = ((ch.get("message") or {}).get("content") or "").strip()
                if not text and ch.get("finish_reason") == "length":
                    last = RuntimeError("openrouter: all of the room went on thinking")
                    body["reasoning"] = reasoning(False)      # it thought in circles: this time, just the answer
                    continue
                return text
            except Refused:
                raise
            except OutOfRequests as e:
                last = e
                if LIMIT.daily:
                    raise
            except httpx.ReadTimeout as e:
                last = e
                body["reasoning"] = reasoning(False)
            except (httpx.HTTPError, RuntimeError, ValueError) as e:
                last = e
            if attempt < attempts - 1:
                time.sleep(3 * (attempt + 1))
        raise last or RuntimeError("openrouter failed")
    return generate


def usage(key: str | None = None) -> dict:
    """Today's free-model requests from OpenRouter itself: {"used", "limit", "remaining"} (empty if unknown)."""
    import httpx
    k = key or load_key()
    if not k:
        return {}
    try:
        r = httpx.get(URL + "/key", headers=_headers(k), timeout=10.0)
        return (r.json().get("data") or {}).get("free_model_daily_requests") or {}
    except Exception:
        return {}
