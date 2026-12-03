"""Realtime Mode: talk with Cyph with no button, through LFM3-Omni-2B running on this PC.

Omni hears the audio, answers in text and speech in one go, and the first sound comes back a fraction of a second after you
stop talking. It is llama.cpp's own `llama serve` with an OpenAI-Realtime-style WebSocket, so this file does not run a model:
it starts that server, feeds it your microphone (cut into turns by the same Silero VAD the hands-free voice used), plays what
comes back, and lets him see the screen.

What was measured on the RX 7600 (see docs/realtime.md): one slot and a small context (`-np 1 -c 8192`) with the audio parts on
the CPU (`--no-mmproj-offload`) give speech at ~3.6x realtime and ~0.2 s to the first sound. The server's defaults (4 slots, a
128k context) were ~8x slower. Omni takes no images in this mode, so the screen goes in as a short text description made by the
LFM3-VL model that is already running for chat.

Nothing is recorded or kept: audio goes to a server on 127.0.0.1 and is dropped; screen pictures are described and dropped.
The microphone is open only while Realtime Mode is on. It switches itself off after five quiet minutes.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

import numpy as np

OMNI_PORT = 8095
VL_PORT = 8093                                       # the LFM3-VL chat model (images), already running for the app
MODEL_DIR = Path(__file__).resolve().parents[1] / "models" / "lfm3-omni"
GGUF = "LFM3-Omni-2B-Q4_K_M.gguf"
MMPROJ = "mmproj-LFM3-Omni-2B-Q8_0.gguf"
FRAME = 512                                          # Silero frame at 16 kHz (32 ms)
FRAME_S = FRAME / 16000
END_SILENCE_S = 0.5                                  # this much quiet ends your turn (shorter feels quicker, too short cuts you off)
IDLE_OFF_S = 300.0                                   # nobody talks for this long: it switches itself off
RENEW_TOKENS = 5200                                  # the server's context is 8192; start a fresh conversation before it fills
SCREEN_EVERY_S = 6.0
SCREEN_CHANGE = 7.0                                  # mean pixel change on a tiny thumbnail that counts as "the screen changed"

INSTRUCTIONS = (
    "Respond with interleaved text and audio. Your name is Cyph. You are chatting out loud with Haziq, a friend. Reply to what he "
    "just said, directly and warmly, in one to three short, natural sentences, no lists, no markdown, no emoji. Never introduce "
    "yourself or say who you are unless he asks. If you do not know something, say so; never invent facts about him."
)


# With a voice of our own (Cartesia, a male one) Omni only writes the answer: text out is the fast mode (~0.3 s), no speech
# is generated, and the text is spoken sentence by sentence as it arrives.
INSTRUCTIONS_TEXT = (
    "Your name is Cyph. You are chatting out loud with Haziq, a friend. Reply to what he just said, directly and warmly, in one to three "
    "short, natural sentences, no lists, no markdown, no emoji. Never introduce yourself, never say who or what you are, and never repeat "
    "your name unless he asks. If you did not catch what he said, say \"Sorry, say that again?\". Only say what you really know; if you do not know "
    "something, or cannot see it, say so plainly, and never invent facts about him, his projects or his screen. "
    "Never describe or mention his screen unless he asks about it."
)


_SCREEN_EXTRA = re.compile(r"(screen|errors?|what am i (doing|working on)|what i'?m (doing|working on))", re.I)


def screen_asked(text: str) -> bool:
    """Is what he said about his screen?"""
    from .screen import wants_screen
    return bool(text) and (wants_screen(text) or bool(_SCREEN_EXTRA.search(text)))


NOT_SURE = "Hmm, I'm not sure about that one. Could you ask it another way?"
MODE_LINE = "Respond with interleaved text and audio. "


def chat_note(lines: str) -> str:
    """The text conversation so far, as background. (Omni takes any text in the conversation as the start of text-only answers, but
    in the own-voice mode that is what is wanted anyway; without it the screen note's mode line comes after.)"""
    return ("(Background only, Haziq did not say this. Earlier, in the text chat, you and Haziq said:\n" + lines + "\n"
            "Carry on from it if he refers to it. Do not recite it, and never comment on this note.)")


def screen_note(text: str, plain: bool = False) -> str:
    """What is on the screen, as a note in the conversation. Two things were found by trying: any text in the conversation makes
    Omni answer in text only, unless the note itself starts with the "interleaved text and audio" line (at the end it does not
    work); and the same facts in the session prompt or in a response's instructions are ignored (he made up the error).
    `plain`: Omni is answering in text only anyway, so the line is left out."""
    body = ("(Background only, Haziq did not say this. A live view of his screen currently shows: " + text.rstrip(".") + ". "
            "Use it ONLY if he asks about his screen, what he is doing or an error on it. Otherwise do not mention it, do not "
            "describe it and never comment on this note.)")
    return body if plain else MODE_LINE + body


def find_llama() -> str | None:
    """`llama.exe` (the llama.cpp front end with `serve`), next to llama-server or on PATH."""
    hit = shutil.which("llama")
    if hit:
        return hit
    srv = shutil.which("llama-server")
    if srv:
        cand = Path(srv).resolve().parent / ("llama.exe" if os.name == "nt" else "llama")
        if cand.exists():
            return str(cand)
    base = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
    for p in base.glob("ggml.llamacpp*/llama.exe") if base.exists() else []:
        return str(p)
    return None


def models_ready() -> bool:
    return (MODEL_DIR / GGUF).exists() and (MODEL_DIR / MMPROJ).exists()


class OmniServer:
    """`llama serve` with Omni, with the settings that made it fast (see the module note)."""

    def __init__(self, log=lambda *_: None, port=OMNI_PORT, exe=None):
        self.log, self.port, self.exe, self.proc = log, port, exe, None
        self.url = f"http://127.0.0.1:{port}"

    def healthy(self) -> bool:
        import httpx
        try:
            return httpx.get(self.url + "/health", timeout=1.5).status_code == 200
        except Exception:
            return False

    def start(self, timeout=90.0):
        if self.healthy():
            return
        exe = self.exe or find_llama()
        if not exe:
            raise RuntimeError("llama.cpp is not installed (winget install ggml.llamacpp)")
        if not models_ready():
            raise FileNotFoundError(f"the Omni model files are missing from {MODEL_DIR}")
        cmd = [exe, "serve", "-m", str(MODEL_DIR / GGUF), "--mmproj", str(MODEL_DIR / MMPROJ), "--device", "Vulkan0", "-ngl", "99",
               "--no-mmproj-offload", "-np", "1", "-c", "8192", "--reasoning", "off", "--no-webui",
               "--port", str(self.port), "--host", "127.0.0.1"]
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        self.proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if self.proc.poll() is not None:
                raise RuntimeError(f"the Omni server exited with code {self.proc.returncode}")
            if self.healthy():
                return
            time.sleep(0.4)
        self.stop()
        raise TimeoutError("the Omni server did not come up")

    def stop(self):
        p, self.proc = self.proc, None
        if p is not None and p.poll() is None:
            p.terminate()
            try:
                p.wait(5)
            except Exception:
                p.kill()


class Realtime:
    """One Realtime Mode session. Everything runs on the voice engine's event loop; `feed` is called for each mic chunk."""

    def __init__(self, play, clear, vad, set_hearing, set_speaking, barge_in=lambda: False, log=lambda *_: None,
                 server=None, connect=None, caption=None, grab=None, changed=lambda: None, speech=None, playing=lambda: False,
                 history=lambda: "", transcribe=None):
        self.transcribe = transcribe                  # (pcm16) -> text: with it the screen is only mentioned when the turn asks about it
        self._turn: list[np.ndarray] = []             # the audio of the turn being spoken (for that transcript)
        self._recent_firsts: list[str] = []           # the first sentences of his last answers (a copy of one is not said again)
        self._skip = self._first_seen = False
        self._new_answer = False                      # the next text delta starts a new answer (and replaces the one on screen)
        self.history = history                        # () -> the last few lines of the typed/phone chat, so a spoken chat continues it
        self.changed = changed                       # called when the phase changes (the engine opens or closes the mic)
        self.speech = speech                          # () -> a voice for one reply (say/close/abort); None = Omni speaks itself
        self.playing = playing                        # is the speaker still playing?
        self._sp = None
        self._chunker = None
        self._speak_task: asyncio.Task | None = None
        self.play, self.clear, self.vad = play, clear, vad
        self.set_hearing, self.set_speaking, self.barge_in, self.log = set_hearing, set_speaking, barge_in, log
        self.server = server or OmniServer(log)
        self._connect = connect                       # tests pass a fake socket factory
        self._caption = caption or self._caption_vl   # picture -> short text
        self._grab = grab or self._grab_screen        # () -> jpeg bytes | None
        self.phase = "off"                            # off | loading | live
        self.screen = False
        self.muted = False
        self.who = "quiet"                            # who is talking now: you | him | quiet
        self.text = ""                                # what he is saying (live)
        self.since = 0.0
        self.err = ""
        self.ended = ""
        self._ws = None
        self._out: asyncio.Queue | None = None
        self._tasks: list[asyncio.Task] = []
        self._buf = np.zeros(0, dtype=np.int16)
        self._pre: list[np.ndarray] = []
        self._talking = False
        self._hot = self._quiet = self._voiced = 0
        self._echo = 0.0
        self._responding = False
        self._last = time.monotonic()
        self._tokens = 0
        self._caption_text = ""
        self._last_sig = None
        self._starting = False
        self._gen = 0
        self._fresh = False

    # ---- state for the app ----------------------------------------------------------------------------------------
    def snapshot(self) -> dict:
        s = {"phase": self.phase, "screen": self.screen, "muted": self.muted, "who": self.who, "text": self.text[-400:],
             "since": round(self.since, 1)}
        if self.err:
            s["err"] = self.err
        if self.ended:
            s["ended"] = self.ended
        return s

    @property
    def active(self) -> bool:
        return self.phase != "off"

    @property
    def listening(self) -> bool:
        return self.phase == "live" and not self.muted

    # ---- start / stop ---------------------------------------------------------------------------------------------
    async def start(self):
        if self.phase != "off" or self._starting:
            return
        self._starting = True
        self._gen += 1
        gen = self._gen
        self.phase, self.err, self.ended, self.text, self.who = "loading", "", "", "", "quiet"
        loop = asyncio.get_running_loop()
        try:
            await loop.run_in_executor(None, self.server.start)
            if gen == self._gen:
                await self._open()
            if gen != self._gen:                          # End was pressed while it was still loading: do not come up
                ws, self._ws = self._ws, None
                if ws is not None:
                    await ws.close()
                self.server.stop()
                self._starting = False
                return
        except Exception as e:
            self.err = f"{type(e).__name__}: {e}"[:160]
            self.log("warn", f"realtime: could not start ({self.err})")
            await self.stop(keep_err=True)
            return
        finally:
            self._starting = False
        self.phase, self.since, self._last = "live", time.time(), time.monotonic()
        self.changed()
        self._tasks = [asyncio.create_task(self._send_loop()), asyncio.create_task(self._recv_loop()),
                       asyncio.create_task(self._screen_loop()), asyncio.create_task(self._watch())]
        self.log("info", "realtime: live")

    async def _open(self):
        self._out = asyncio.Queue()
        await self._reopen()

    async def _reopen(self):
        """A new socket and a fresh conversation (the first one, and each time the context is nearly full)."""
        if self._connect is not None:
            self._ws = await self._connect()
        else:
            import websockets
            self._ws = await websockets.connect(f"ws://127.0.0.1:{self.server.port}/v1/realtime", max_size=2 ** 24)
        await self._ws.recv()                         # session.created
        sess = {"instructions": INSTRUCTIONS, "max_output_tokens": 300}
        if self.speech is not None:
            sess = {"instructions": INSTRUCTIONS_TEXT, "max_output_tokens": 200, "output_modalities": ["text"]}
        await self._ws.send(json.dumps({"type": "session.update", "session": sess}))
        await self._ws.recv()                         # session.updated
        self._tokens = 0
        try:
            earlier = await asyncio.get_running_loop().run_in_executor(None, self.history)
        except Exception:
            earlier = ""
        if earlier:
            self._tokens += len(earlier) // 3 + 24
            self._put({"type": "conversation.item.create", "item": {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": ("" if self.speech is not None else MODE_LINE) + chat_note(earlier)}]}})
        if self._caption_text and self.transcribe is None:
            self._note(self._caption_text)

    async def stop(self, keep_err=False, why=""):
        self._gen += 1                                    # a start still loading notices and gives up
        if self.phase == "off" and not self._tasks:
            return
        self.phase = "off"
        for t in self._tasks:
            if t is not asyncio.current_task():
                t.cancel()
        self._tasks = []
        await self._drop_speech()
        ws, self._ws = self._ws, None
        if ws is not None:
            try:
                await ws.close()
            except Exception:
                pass
        self.server.stop()
        self.clear()
        self.set_hearing(False)
        self.set_speaking(False)
        self._talking, self._responding, self.who, self.screen, self.muted = False, False, "quiet", False, False
        self._buf = np.zeros(0, dtype=np.int16)
        self._pre = []
        self._caption_text = ""
        if why:
            self.ended = why
        if not keep_err:
            self.err = ""
        self.changed()
        self.log("info", "realtime: off" + (f" ({why})" if why else ""))

    def set(self, screen=None, muted=None):
        if screen is not None:
            if screen and not self.screen:
                self._fresh = True                        # just turned on: look at once, not after the next interval
            self.screen = bool(screen)
            if not self.screen:
                self._caption_text, self._last_sig = "", None
        if muted is not None:
            self.muted = bool(muted)
            if self.muted:
                self._end_turn(drop=True)

    # ---- microphone -> server -------------------------------------------------------------------------------------
    def _put(self, msg: dict):
        if self._out is not None:
            self._out.put_nowait(json.dumps(msg))

    async def _send_loop(self):
        while True:
            msg = await self._out.get()
            try:
                await self._ws.send(msg)
            except Exception as e:
                self.err = f"connection lost ({type(e).__name__})"
                return await self.stop(keep_err=True, why="the connection to Omni dropped")

    def feed(self, chunk: bytes):
        """One chunk of microphone audio (16 kHz, 16-bit). Cuts it into turns; a finished turn is sent and answered."""
        if not self.listening:
            return
        self._buf = np.concatenate([self._buf, np.frombuffer(chunk, dtype=np.int16)])
        while len(self._buf) >= FRAME:
            frame, self._buf = self._buf[:FRAME], self._buf[FRAME:]
            self._frame(frame)

    def _frame(self, frame: np.ndarray):
        speaking = self._responding
        if speaking and not self.barge_in():
            self._pre, self._hot = [], 0                  # no headphones: do not hear himself
            return
        prob = self.vad(frame)
        rms = float(np.sqrt(np.mean(frame.astype(np.float32) ** 2)))
        if speaking and not self._talking and prob < 0.5:
            self._echo += (rms - self._echo) * 0.1        # how loud his own voice bleeds into the mic
        if speaking:
            ok = prob > 0.85 and rms > max(700.0, 2.0 * self._echo)
            need = 8
        else:
            ok, need = prob > 0.5, 2
        if not self._talking:
            self._pre.append(frame)
            del self._pre[:-10]
            self._hot = self._hot + 1 if ok else 0
            if self._hot >= need:
                self._talking, self._quiet, self._voiced = True, 0, self._hot
                self.set_hearing(True)
                self.who = "you"
                self._last = time.monotonic()
                if speaking:
                    self._interrupt()
                self._send_audio(np.concatenate(self._pre))
                self._pre = []
            return
        self._send_audio(frame)
        self._voiced += 1 if prob > 0.5 else 0
        self._quiet = self._quiet + 1 if prob < 0.35 else 0
        if self._quiet >= int(END_SILENCE_S / FRAME_S):
            self._end_turn()

    def _send_audio(self, pcm: np.ndarray):
        self._turn.append(pcm)
        self._put({"type": "input_audio_buffer.append", "audio": base64.b64encode(pcm.astype(np.int16).tobytes()).decode()})
        self._tokens += int(len(pcm) / 16000 * 13)

    def _end_turn(self, drop=False):
        if not self._talking:
            return
        self._talking, self._hot = False, 0
        self.set_hearing(False)
        self._last = time.monotonic()
        try:
            self.vad.reset()
        except Exception:
            pass
        turn, self._turn = self._turn, []
        if drop or self._voiced * FRAME_S < 0.3:          # a click or a cough is not a turn
            self._put({"type": "input_audio_buffer.clear"})
            self.who = "quiet"
            return
        self.who = "quiet"
        self._new_answer = True
        self._responding = True
        self._skip = self._first_seen = False
        if self.speech is not None:
            from .local import Chunker
            self._sp, self._chunker = self.speech(), Chunker()     # connects to the voice while Omni is still thinking
        if self.screen and self._caption_text and self.transcribe is not None and turn:
            asyncio.ensure_future(self._screen_then_answer(np.concatenate(turn)))
            return
        self._put({"type": "input_audio_buffer.commit"})
        self._put(self._response_msg())

    async def _screen_then_answer(self, pcm: np.ndarray):
        """Screen share is on: find out what he asked, and only if it is about the screen does the screen go into the chat.
        (A screen note in every turn made him describe the screen all the time.)"""
        text = ""
        try:
            text = await asyncio.get_running_loop().run_in_executor(None, self.transcribe, pcm)
        except Exception as e:
            self.log("warn", f"realtime: could not read his turn ({type(e).__name__})")
        asks = screen_asked(text)
        self.log("info", f"realtime: heard {text[:80]!r}, screen {'yes' if asks else 'no'}")
        if not self._responding:                          # stopped or interrupted while we were reading it
            return
        if asks:
            self._note(self._caption_text)
        self._put({"type": "input_audio_buffer.commit"})
        self._put(self._response_msg())

    def _response_msg(self) -> dict:
        return {"type": "response.create"}

    def _interrupt(self):
        """He was talking and you spoke over him: he stops."""
        self.log("info", "realtime: barge-in")
        self._put({"type": "response.cancel"})
        self.clear()
        self._responding = False
        self.set_speaking(False)
        if self._sp is not None or self._speak_task is not None:
            asyncio.ensure_future(self._drop_speech())

    # ---- his own voice (text mode) ----------------------------------------------------------------------------------
    async def _drop_speech(self):
        sp, task, self._sp, self._chunker, self._speak_task = self._sp, self._speak_task, None, None, None
        if task is not None and task is not asyncio.current_task():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        if sp is not None:
            try:
                await sp.abort()
            except Exception:
                pass
        self.clear()

    def _is_repeat(self, piece: str) -> bool:
        """The small model, when it does not know, says the same thing again. Only the first sentence of an answer is compared with
        the first sentences of the last two: a copy is replaced by an honest "not sure"."""
        if self._first_seen:
            return False
        self._first_seen = True
        key = re.sub(r"[^a-z0-9]+", " ", piece.lower()).strip()
        if len(key) >= 20 and key in self._recent_firsts[-2:]:
            self.log("info", "realtime: same answer as just now, saying not-sure instead")
            return True
        self._recent_firsts.append(key)
        del self._recent_firsts[:-4]
        return False

    async def _say_piece(self, piece: str):
        sp = self._sp
        if sp is None:
            return
        if self.who != "him":
            self.who = "him"
            self.set_speaking(True)
        try:
            await sp.say(piece)
        except Exception as e:
            self.log("warn", f"realtime: voice failed ({type(e).__name__})")

    async def _finish_speech(self, sp, chunker):
        """Omni has written the whole answer: say the last words, then wait until the speaker has really finished."""
        try:
            rest = chunker.flush()
            if rest and not self._skip and self._is_repeat(rest):
                self._skip, self.text = True, NOT_SURE
            if self._skip:
                rest = NOT_SURE
            if rest:
                await self._say_piece(rest)
            await sp.close()
            while self.playing():
                await asyncio.sleep(0.1)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            self.log("warn", f"realtime: voice failed ({type(e).__name__})")
        self._responding = False
        if self.who == "him":
            self.who = "quiet"
        self.set_speaking(False)
        self._last = time.monotonic()
        self._sp = self._speak_task = None

    # ---- server -> speakers ---------------------------------------------------------------------------------------
    async def _recv_loop(self):
        said = False
        seen: dict[str, int] = {}
        while True:
            try:
                raw = await self._ws.recv()
            except Exception as e:
                self.err = f"connection lost ({type(e).__name__})"
                return await self.stop(keep_err=True, why="the connection to Omni dropped")
            try:
                ev = json.loads(raw)
            except ValueError:
                continue
            ty = ev.get("type", "")
            seen[ty] = seen.get(ty, 0) + 1
            if ty == "response.output_audio.delta":
                if not self._responding:                  # a stale tail after a barge-in
                    continue
                pcm = base64.b64decode(ev.get("delta", ""))
                if not said:
                    said = True
                    self.who = "him"
                    self.set_speaking(True)
                self.play(pcm)
                self._tokens += int(len(pcm) / 2 / 24000 * 13)
                self._last = time.monotonic()
            elif ty == "response.output_text.delta":
                if self._responding:
                    d = ev.get("delta", "")
                    self._tokens += 2
                    if self._skip:
                        continue
                    if self._new_answer:
                        self._new_answer, self.text = False, ""
                    self.text += d
                    if self._chunker is not None:
                        for piece in self._chunker.feed(d):
                            if self._is_repeat(piece):
                                self._skip, self.text = True, NOT_SURE
                                break
                            await self._say_piece(piece)
            elif ty in ("response.done", "response.cancelled"):
                self.log("info", f"realtime: {ty.split('.')[1]} (audio chunks {seen.get('response.output_audio.delta', 0)}, "
                                 f"text chunks {seen.get('response.output_text.delta', 0)})")
                if self.text:
                    self.log("info", f"realtime: said {self.text[:100]!r}")
                seen.clear()
                said = False
                if self._sp is not None and self._chunker is not None and self._responding and ty == "response.done":
                    # his voice keeps going after Omni is done: he stays "responding" until the speaker has finished
                    self._speak_task = asyncio.create_task(self._finish_speech(self._sp, self._chunker))
                    self._last = time.monotonic()
                    if self._tokens > RENEW_TOKENS and not self._talking:
                        await self._renew()
                    continue
                self._responding = False
                if self._sp is not None and self._speak_task is None:
                    asyncio.ensure_future(self._drop_speech())      # cancelled: what was already queued is not said
                if self.who == "him":
                    self.who = "quiet"
                self.set_speaking(False)
                self._last = time.monotonic()
                if self._tokens > RENEW_TOKENS and not self._talking:
                    await self._renew()
            elif ty == "error":
                msg = (ev.get("error") or {}).get("message", "")
                self.log("warn", f"realtime: server said: {msg[:120]}")

    async def _renew(self):
        """The context is nearly full: a fresh conversation (he forgets the last few minutes, keeps the screen note)."""
        self.log("info", "realtime: fresh conversation (context was filling)")
        try:
            await self._ws.close()
            await self._reopen()
        except Exception as e:
            self.err = f"connection lost ({type(e).__name__})"
            await self.stop(keep_err=True, why="the connection to Omni dropped")

    def _note(self, text: str):
        self._tokens += len(text) // 3 + 24
        self._put({"type": "conversation.item.create", "item": {"type": "message", "role": "user", "content": [
            {"type": "input_text", "text": screen_note(text, plain=self.speech is not None)}]}})

    # ---- the screen -------------------------------------------------------------------------------------------------
    def _grab_screen(self):
        from .screen import front_title, grab_jpeg, private_now
        if private_now():
            return None                                   # a password manager or bank in front: nothing is taken
        if front_title() == "Cyph":
            return None                                   # Cyph itself in front: the screen would just show his own words
        return grab_jpeg(768, 70, hide_cyph=True)

    @staticmethod
    def _sig(jpeg: bytes):
        import io
        from PIL import Image
        return np.asarray(Image.open(io.BytesIO(jpeg)).convert("L").resize((32, 18)), dtype=np.float32)

    def _caption_vl(self, jpeg: bytes) -> str:
        import httpx
        body = {"messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()}},
            {"type": "text", "text": "Describe what is on this screen in one or two short sentences: the app, and what the user is doing "
                                     "in it. Quote an error message exactly if there is one. Do not guess."}]}],
            "max_tokens": 70, "temperature": 0.1}
        r = httpx.post(f"http://127.0.0.1:{VL_PORT}/v1/chat/completions", json=body, timeout=25)
        r.raise_for_status()
        return (r.json()["choices"][0]["message"]["content"] or "").strip().replace("\n", " ")[:360]

    async def _screen_loop(self):
        loop = asyncio.get_running_loop()
        last = 0.0
        while True:
            await asyncio.sleep(min(0.5, SCREEN_EVERY_S))
            if not (self.screen and self.listening) or self._talking or self._responding:
                continue
            now = time.monotonic()
            if not self._fresh and now - last < SCREEN_EVERY_S:
                continue
            self._fresh, last = False, now
            try:
                jpeg = await loop.run_in_executor(None, self._grab)
                if not jpeg:
                    continue
                sig = await loop.run_in_executor(None, self._sig, jpeg)
                if self._last_sig is not None and float(np.mean(np.abs(sig - self._last_sig))) < SCREEN_CHANGE:
                    continue
                text = await loop.run_in_executor(None, self._caption, jpeg)
                self._last_sig = sig
            except Exception as e:
                self.log("warn", f"realtime: could not read the screen ({type(e).__name__})")
                continue
            if text and text != self._caption_text and self.phase == "live":
                self._caption_text = text
                self.log("info", f"realtime: screen is {text[:90]!r}")
                if self.transcribe is None:               # else it goes in only for a turn that asks about it
                    self._note(text)

    # ---- quiet for long enough: off ---------------------------------------------------------------------------------
    async def _watch(self):
        while True:
            await asyncio.sleep(2)
            if (not self._talking and not self._responding and time.monotonic() - self._last > IDLE_OFF_S):
                return await self.stop(why="it was quiet for five minutes")
