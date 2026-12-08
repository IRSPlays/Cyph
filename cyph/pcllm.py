"""The PC's own language model, used by the 24/7 server for chat while the PC is on.

The desktop app already keeps a reverse SSH tunnel up to the server (sync.Tunnel). Through it the PC offers, next to
"ask the desktop session", one more thing: POST /llm streams a chat completion from its local model (LFM3-VL-2B on the
RX 7600), GET /llm/health says whether that model is up. PcLlm is the server's client for it. PcFirst puts it in front of
Gemini: the PC when it can answer, Gemini otherwise, and never an error just because the PC went to sleep.

Both streams yield like local.LlmClient and router.GeminiClient: ("text", str) pieces, then ("tools", [calls]).
"""
from __future__ import annotations

import json
import re
import time

from .bridge import desktop_info
from .schedule import HINT as SCHEDULE_HINT

PC_LABEL = "LFM3-VL 2B"           # what the status chip shows for the PC's model
ASK_TIMEOUT_S = 150.0           # one whole answer from the PC's model
DOWN_FOR_S = 60.0                # after a failure, leave the PC alone this long
CHECK_EVERY_S = 5.0              # how often "is the model up?" is asked while all is well


# Messages that need one of the server's tools (plan, reminders, memory, the arm). Small models tend to SAY they did it
# without calling the tool, so these go to Gemini; the PC's model keeps conversation and photos.
NEEDS_TOOLS = re.compile(
    r"\b(remember|don'?t forget|forget (that|about)|note that|memory|memori[sz]e|add|put|move|delete|remove|cancel|"
    r"reschedule|plan|agenda|calendar|event|todo|to-do|task|alarm|snooze|"
    r"arm|gripper|grab|pick (it |that |this )?up|hand (me|it)|point (at|to)|wave|nod|e-?stop|track me|recenter|"
    r"look (at|left|right|up|down)|camera)\b", re.I)


# Questions about HIM or his things: the small model invents answers to these, so they go to Gemini too.
ABOUT_HIM = re.compile(
    r"\b(do you (know|remember|recall)|did i (say|tell|mention)|what did (i|we)|what('?s| is| are| was) (my|our|on)|"
    r"who is|who'?s|when (is|was|did|do)|how many|schedule|today|tomorrow|tonight|yesterday|this week|next week|"
    r"my (plan|day|week|schedule|gym|exam|test|class|homework|project)|remind)\b", re.I)

ECHO = re.compile(r"\[[^\]\n]*(Singapore time|\b20\d\d\b)[^\]\n]*\]\s*")      # a copied time bracket


def needs_tools(text: str) -> bool:
    return bool(NEEDS_TOOLS.search(text or "") or SCHEDULE_HINT.search(text or "") or ABOUT_HIM.search(text or ""))


# the small model, shown its own earlier "I'm Cypher" (that is Haziq's name, Cyph's is Cyph), keeps saying it
SELF_NAME = re.compile(r"\b(I'?m|I am|it'?s|this is|call me|my name is|name'?s)\s+Cypher\b", re.I)


def strip_echo(text: str) -> str:
    from .clock import unstamp
    return SELF_NAME.sub(lambda m: m.group(1) + " Cyph", unstamp(ECHO.sub("", text or "")))


class MoodFilter:
    """Keeps the one leading [mood] tag the face needs and drops the rest. A small model sometimes tags every paragraph
    or invents moods ([thought]); the app shows only the first tag's mood, and would print the others as text. Works on a
    stream: a tag may arrive split across pieces."""

    def __init__(self):
        from .core.prompts import MOODS
        self.moods = set(MOODS)
        self.default = "curious" if "curious" in self.moods else MOODS[0]
        self.seen_text = False        # anything but whitespace has been passed on
        self.has_tag = False
        self.buf = ""                 # a possible tag being collected, starting at "["
        self.skip_ws = False          # just dropped a tag: also drop the blank space that followed it

    def _tag(self, word: str) -> str:
        if not self.seen_text and not self.has_tag:
            self.has_tag = True
            self.seen_text = True
            return f"[{word if word in self.moods else self.default}]"
        self.skip_ws = True
        return ""                     # a later tag: dropped

    def feed(self, piece: str) -> str:
        out = ""
        for ch in piece:
            if self.skip_ws and not self.buf:
                if ch.isspace():
                    continue
                self.skip_ws = False
            if self.buf:
                if ch == "]" and len(self.buf) > 1:
                    out += self._tag(self.buf[1:].lower())
                    self.buf = ""
                elif ch.isalpha() and len(self.buf) < 20 or (ch == " " and len(self.buf) > 1 and len(self.buf) < 20):
                    self.buf += ch
                else:                  # not a tag after all: give the text back as it was
                    out += self.buf
                    self.buf = ""
                    self.seen_text = True
                    out += self.feed(ch)
            elif ch == "[":
                self.buf = "["
            else:
                if not ch.isspace():
                    self.seen_text = True
                out += ch
        return out

    def flush(self) -> str:
        out, self.buf = self.buf, ""
        return out


class PcLlm:
    def __init__(self, info_path, max_tokens: int = 1500, sampling: dict | None = None, log=lambda *_: None):
        self.info_path, self.max_tokens, self.log = info_path, max_tokens, log
        self.sampling = sampling or {"temperature": 0.2, "top_p": 1.0, "top_k": 50, "repeat_penalty": 1.1}
        self._ok_until = 0.0
        self._down_until = 0.0

    def available(self) -> bool:
        """The PC is on, its tunnel is up and its model answers. Asked at most every few seconds."""
        now = time.monotonic()
        if now < self._down_until:
            return False
        if now < self._ok_until:
            return True
        info = desktop_info(self.info_path)
        if not info:
            return False
        import httpx
        try:
            ok = httpx.get(f"http://127.0.0.1:{info['port']}/llm/health", timeout=2.0,
                           headers={"Authorization": "Bearer " + info["token"]}).status_code == 200
        except Exception:
            ok = False
        if ok:
            self._ok_until = now + CHECK_EVERY_S
        else:
            self._down_until = now + 15.0
        return ok

    def mark_down(self, why: str = ""):
        self._ok_until = 0.0
        self._down_until = time.monotonic() + DOWN_FOR_S
        self.log("warn", f"pc model: failed ({why}); Gemini answers for the next {int(DOWN_FOR_S)} s")

    async def stream(self, messages, tools):
        import httpx
        info = desktop_info(self.info_path)
        if not info:
            raise RuntimeError("the PC is not connected")
        body = {"model": "local", "messages": messages, "stream": True, "cache_prompt": True,
                "max_tokens": self.max_tokens, **self.sampling}
        if tools:
            body["tools"] = tools
        calls: dict[int, dict] = {}
        moods = MoodFilter()
        async with httpx.AsyncClient(timeout=httpx.Timeout(ASK_TIMEOUT_S, connect=4.0)) as cl:
            async with cl.stream("POST", f"http://127.0.0.1:{info['port']}/llm", json=body,
                                 headers={"Authorization": "Bearer " + info["token"]}) as r:
                if r.status_code != 200:
                    raise RuntimeError(f"the PC's model answered HTTP {r.status_code}")
                async for line in r.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        delta = json.loads(data)["choices"][0].get("delta", {})
                    except (ValueError, KeyError, IndexError):
                        continue
                    if delta.get("content"):
                        clean = moods.feed(delta["content"])
                        if clean:
                            yield "text", clean
                    for tc in delta.get("tool_calls") or []:
                        slot = calls.setdefault(tc.get("index", 0), {"id": tc.get("id"), "name": "", "arguments": ""})
                        fn = tc.get("function") or {}
                        slot["id"] = tc.get("id") or slot["id"]
                        slot["name"] += fn.get("name") or ""
                        slot["arguments"] += fn.get("arguments") or ""
        rest = moods.flush()
        if rest:
            yield "text", rest
        yield "tools", [calls[k] for k in sorted(calls)]


class PcFirst:
    """stream() like a model client: the PC's model when it is on and wanted, else (or if it fails before saying
    anything) the fallback. A failure after it already spoke is raised: the words are out and cannot be taken back, and
    the next message goes to the fallback because the PC is marked down."""

    def __init__(self, pc: PcLlm, fallback, wanted=lambda: True, log=lambda *_: None):
        self.pc, self.fallback, self.wanted, self.log = pc, fallback, wanted, log
        self.last = "gemini"                      # who answered the last stream: "pc" or "gemini"

    def available(self) -> bool:
        return self.fallback.available()

    def using_pc(self) -> bool:
        return bool(self.wanted()) and self.pc.available()

    async def stream(self, messages, tools):
        if self.using_pc():
            spoke = got = False
            try:
                async for kind, val in self.pc.stream(messages, tools):
                    if kind == "text" and val:
                        spoke = got = True
                    elif kind != "text" and val:
                        got = True
                    yield kind, val
                if got:
                    self.last = "pc"
                    return
                self.pc.mark_down("empty answer")      # it said nothing at all: let Gemini answer this one
            except Exception as e:
                self.pc.mark_down(type(e).__name__)
                if spoke:
                    raise
        self.last = "gemini"
        async for item in self.fallback.stream(messages, tools):
            yield item
