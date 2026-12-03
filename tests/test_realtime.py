"""Realtime Mode: turns are cut from the microphone, sent to Omni, and its speech is played, with barge-in, mute and auto-off.
A fake socket and a fake VAD stand in for the server and Silero."""
import asyncio
import base64
import json
import unittest

import numpy as np

from cyph import realtime
from cyph.realtime import FRAME, Realtime


class FakeServer:
    port = 1
    started = stopped = 0

    def start(self):
        self.started += 1

    def stop(self):
        self.stopped += 1


class FakeSocket:
    def __init__(self):
        self.sent, self.inbox, self.closed = [], asyncio.Queue(), False
        self.inbox.put_nowait(json.dumps({"type": "session.created"}))
        self.inbox.put_nowait(json.dumps({"type": "session.updated"}))

    async def send(self, msg):
        self.sent.append(json.loads(msg))

    async def recv(self):
        return await self.inbox.get()

    async def close(self):
        self.closed = True

    def push(self, **ev):
        self.inbox.put_nowait(json.dumps(ev))

    def types(self):
        return [m["type"] for m in self.sent]


class FakeVad:
    resets = 0

    def __call__(self, frame):
        return 0.95 if int(np.abs(frame).max()) > 1000 else 0.0

    def reset(self):
        self.resets += 1


LOUD = (np.ones(FRAME, dtype=np.int16) * 3000).tobytes()
QUIET = np.zeros(FRAME, dtype=np.int16).tobytes()


def audio_chunk(n=2400):
    return base64.b64encode(np.ones(n, dtype=np.int16).tobytes()).decode()


class RealtimeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        realtime.SCREEN_EVERY_S = 0.02
        self.sock = FakeSocket()
        self.played, self.cleared, self.hearing = [], [], []
        self.barge = False
        self.rt = Realtime(play=self.played.append, clear=lambda: self.cleared.append(1), vad=FakeVad(), set_hearing=self.hearing.append,
                           set_speaking=lambda on: None, barge_in=lambda: self.barge, server=FakeServer(),
                           connect=self._connect, caption=lambda j: "a code editor", grab=lambda: b"jpeg")
        await self.rt.start()

    async def asyncTearDown(self):
        realtime.SCREEN_EVERY_S = 6.0
        await self.rt.stop()

    async def _connect(self):
        return self.sock

    async def settle(self):
        for _ in range(6):
            await asyncio.sleep(0)

    def say(self, loud_frames=20, quiet_s=0.6):
        for _ in range(loud_frames):
            self.rt.feed(LOUD)
        for _ in range(int(quiet_s / realtime.FRAME_S) + 2):
            self.rt.feed(QUIET)

    async def test_goes_live_and_configures_the_session(self):
        self.assertEqual(self.rt.phase, "live")
        self.assertEqual(self.rt.server.started, 1)
        await self.settle()
        self.assertEqual(self.sock.types(), ["session.update"])
        self.assertIn("interleaved text and audio", self.sock.sent[0]["session"]["instructions"])

    async def test_a_spoken_turn_is_streamed_committed_and_answered(self):
        self.say()
        await self.settle()
        t = self.sock.types()
        self.assertEqual(t[1], "input_audio_buffer.append")                 # the audio goes while you talk
        self.assertEqual(t[-2:], ["input_audio_buffer.commit", "response.create"])
        self.assertEqual(self.hearing, [True, False])
        self.sock.push(type="response.output_text.delta", delta="Hello")
        self.sock.push(type="response.output_audio.delta", delta=audio_chunk())
        await self.settle()
        self.assertEqual(self.rt.who, "him")
        self.assertEqual(len(self.played), 1)
        self.assertEqual(self.rt.text, "Hello")
        self.sock.push(type="response.done")
        await self.settle()
        self.assertEqual(self.rt.who, "quiet")

    async def test_a_click_is_not_a_turn(self):
        self.rt.feed(LOUD * 2)                                              # 64 ms of noise
        for _ in range(30):
            self.rt.feed(QUIET)
        await self.settle()
        self.assertNotIn("input_audio_buffer.commit", self.sock.types())
        self.assertIn("input_audio_buffer.clear", self.sock.types())

    async def test_half_duplex_without_barge_in_ignores_the_mic_while_he_talks(self):
        self.say()
        self.sock.push(type="response.output_audio.delta", delta=audio_chunk())
        await self.settle()
        n = len(self.sock.sent)
        self.say()                                                          # he is talking: this is not heard
        await self.settle()
        self.assertEqual(len(self.sock.sent), n)

    async def test_barge_in_stops_him(self):
        self.barge = True
        self.say()
        self.sock.push(type="response.output_audio.delta", delta=audio_chunk())
        await self.settle()
        for _ in range(12):                                                 # loud and sustained over his voice
            self.rt.feed(LOUD)
        await self.settle()
        self.assertIn("response.cancel", self.sock.types())
        self.assertTrue(self.cleared)
        before = len(self.played)
        self.sock.push(type="response.output_audio.delta", delta=audio_chunk())   # a stale tail is dropped
        await self.settle()
        self.assertEqual(len(self.played), before)

    async def test_muted_means_nothing_is_heard(self):
        self.rt.set(muted=True)
        self.say()
        await self.settle()
        self.assertEqual(self.sock.types(), ["session.update"])

    async def test_screen_note_goes_in_with_the_mode_line_first(self):
        self.rt._sig = lambda jpeg: np.zeros((18, 32), dtype=np.float32)
        self.rt.set(screen=True)
        await asyncio.sleep(0.2)
        items = [m for m in self.sock.sent if m["type"] == "conversation.item.create"]
        self.assertTrue(items)
        text = items[0]["item"]["content"][0]["text"]
        self.assertTrue(text.startswith("Respond with interleaved text and audio."))     # at the end it would flip him to text only
        self.assertIn("a code editor", text)

    async def test_switches_itself_off_after_quiet(self):
        self.rt._last -= realtime.IDLE_OFF_S + 5
        await asyncio.sleep(2.3)
        self.assertEqual(self.rt.phase, "off")
        self.assertIn("quiet", self.rt.ended)
        self.assertEqual(self.rt.server.stopped, 1)

    async def test_stop_clears_everything(self):
        self.rt.set(screen=True)
        await self.rt.stop()
        self.assertEqual(self.rt.phase, "off")
        self.assertFalse(self.rt.screen)
        self.assertTrue(self.sock.closed)
        self.assertTrue(self.cleared)


class ScreenOnlyWhenAsked(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.sock, self.heard = FakeSocket(), ["how are you doing"]

        async def connect():
            return self.sock
        self.rt = Realtime(play=lambda b: None, clear=lambda: None, vad=FakeVad(), set_hearing=lambda on: None, set_speaking=lambda on: None,
                           server=FakeServer(), connect=connect, speech=None, transcribe=lambda pcm: self.heard[0],
                           caption=lambda j: "a code editor", grab=lambda: b"jpeg")
        await self.rt.start()
        self.rt._sig = lambda jpeg: np.zeros((18, 32), dtype=np.float32)
        realtime.SCREEN_EVERY_S = 0.02
        self.rt.set(screen=True)
        await asyncio.sleep(0.3)

    async def asyncTearDown(self):
        realtime.SCREEN_EVERY_S = 6.0
        await self.rt.stop()

    def say(self):
        for _ in range(20):
            self.rt.feed(LOUD)
        for _ in range(int(0.6 / realtime.FRAME_S) + 2):
            self.rt.feed(QUIET)

    def notes(self):
        return [m for m in self.sock.sent if m["type"] == "conversation.item.create"]

    async def test_no_note_just_because_the_screen_changed(self):
        self.assertEqual(self.notes(), [])

    async def test_a_turn_about_the_screen_brings_the_note_before_the_answer(self):
        self.heard[0] = "is there an error on my screen"
        self.say()
        await asyncio.sleep(0.3)
        self.assertEqual(len(self.notes()), 1)
        t = self.sock.types()
        self.assertLess(t.index("conversation.item.create"), t.index("response.create"))

    async def test_an_ordinary_turn_gets_no_note(self):
        self.say()
        await asyncio.sleep(0.3)
        self.assertEqual(self.notes(), [])
        self.assertIn("response.create", self.sock.types())


class FakeSpeech:
    def __init__(self):
        self.said, self.closed, self.aborted = [], False, False

    async def say(self, text, last=False):
        self.said.append(text)

    async def close(self):
        self.closed = True

    async def abort(self):
        self.aborted = True


class OwnVoice(unittest.IsolatedAsyncioTestCase):
    """With a voice of our own Omni writes text only and that text is spoken sentence by sentence."""

    async def asyncSetUp(self):
        self.sock, self.voices, self.cleared, self.pl = FakeSocket(), [], [], [False]

        async def connect():
            return self.sock

        def make():
            self.voices.append(FakeSpeech())
            return self.voices[-1]
        self.rt = Realtime(play=lambda b: None, clear=lambda: self.cleared.append(1), vad=FakeVad(), set_hearing=lambda on: None,
                           set_speaking=lambda on: None, barge_in=lambda: True, server=FakeServer(), connect=connect,
                           speech=make, playing=lambda: self.pl[0])
        await self.rt.start()

    async def asyncTearDown(self):
        await self.rt.stop()

    async def settle(self, n=8):
        for _ in range(n):
            await asyncio.sleep(0)

    def say(self):
        for _ in range(20):
            self.rt.feed(LOUD)
        for _ in range(int(0.6 / realtime.FRAME_S) + 2):
            self.rt.feed(QUIET)

    async def test_session_asks_for_text_only(self):
        await self.settle()
        s = self.sock.sent[0]["session"]
        self.assertEqual(s["output_modalities"], ["text"])
        self.assertNotIn("interleaved", s["instructions"])

    async def test_the_answer_is_spoken_by_the_voice_not_omni(self):
        self.say()
        await self.settle()
        self.assertEqual(len(self.voices), 1)
        self.sock.push(type="response.output_text.delta", delta="The capital of France is Paris. It is lovely")
        self.sock.push(type="response.output_text.delta", delta=" in spring.")
        self.sock.push(type="response.output_audio.delta", delta=audio_chunk())      # never played
        self.sock.push(type="response.done")
        await self.settle(20)
        self.assertEqual(" ".join(self.voices[0].said), "The capital of France is Paris. It is lovely in spring.")
        self.assertTrue(self.voices[0].closed)
        self.assertEqual(self.rt.text, "The capital of France is Paris. It is lovely in spring.")

    async def test_he_stays_responding_until_the_speaker_is_done(self):
        self.pl[0] = True
        self.say()
        self.sock.push(type="response.output_text.delta", delta="Hello there.")
        self.sock.push(type="response.done")
        await asyncio.sleep(0.25)
        self.assertTrue(self.rt._responding)
        self.pl[0] = False
        await asyncio.sleep(0.25)
        self.assertFalse(self.rt._responding)
        self.assertEqual(self.rt.who, "quiet")

    async def test_barge_in_aborts_the_voice(self):
        self.pl[0] = True
        self.say()
        self.sock.push(type="response.output_text.delta", delta="Hello there.")
        self.sock.push(type="response.done")
        await self.settle(20)
        for _ in range(12):
            self.rt.feed(LOUD)
        await self.settle(20)
        self.assertTrue(self.voices[0].aborted)
        self.assertIn("response.cancel", self.sock.types())

    async def test_the_text_chat_so_far_is_the_first_thing_he_is_told(self):
        sock = FakeSocket()

        async def connect():
            return sock
        rt = Realtime(play=lambda b: None, clear=lambda: None, vad=FakeVad(), set_hearing=lambda on: None, set_speaking=lambda on: None,
                      server=FakeServer(), connect=connect, speech=lambda: FakeSpeech(), history=lambda: "Haziq: my exam is on Friday")
        await rt.start()
        for _ in range(8):
            await asyncio.sleep(0)
        items = [m for m in sock.sent if m["type"] == "conversation.item.create"]
        await rt.stop()
        self.assertEqual(len(items), 1)
        text = items[0]["item"]["content"][0]["text"]
        self.assertIn("my exam is on Friday", text)
        self.assertFalse(text.startswith("Respond"))                          # own voice: text only anyway

    async def test_the_same_first_sentence_twice_becomes_not_sure(self):
        for i in range(2):
            self.say()
            await self.settle()
            self.sock.push(type="response.output_text.delta", delta="I do not have that information right now. Sorry.")
            self.sock.push(type="response.done")
            await self.settle(30)
            await asyncio.sleep(0.25)
        self.assertEqual(self.voices[0].said[0], "I do not have that information right now.")
        self.assertIn("not sure", " ".join(self.voices[1].said))
        self.assertNotIn("information", " ".join(self.voices[1].said))

    async def test_screen_note_has_no_mode_line(self):
        self.assertFalse(realtime.screen_note("an editor", plain=True).startswith("Respond"))


class EndWhileLoading(unittest.IsolatedAsyncioTestCase):
    async def test_end_pressed_while_it_loads_means_it_never_comes_up(self):
        import threading
        gate = threading.Event()

        class Slow(FakeServer):
            def start(self):
                gate.wait(5)
        sock = FakeSocket()

        async def connect():
            return sock
        rt = Realtime(play=lambda b: None, clear=lambda: None, vad=FakeVad(), set_hearing=lambda on: None, set_speaking=lambda on: None,
                      server=Slow(), connect=connect)
        task = asyncio.ensure_future(rt.start())
        await asyncio.sleep(0.05)
        self.assertEqual(rt.phase, "loading")
        await rt.stop()                                   # End
        gate.set()
        await task
        self.assertEqual(rt.phase, "off")
        self.assertFalse(rt._tasks)


class StartFailure(unittest.IsolatedAsyncioTestCase):
    async def test_a_server_that_will_not_start_is_reported(self):
        class Broken(FakeServer):
            def start(self):
                raise RuntimeError("llama.cpp is not installed")
        rt = Realtime(play=lambda b: None, clear=lambda: None, vad=FakeVad(), set_hearing=lambda on: None, set_speaking=lambda on: None,
                      server=Broken())
        await rt.start()
        self.assertEqual(rt.phase, "off")
        self.assertIn("not installed", rt.err)
        self.assertEqual(rt.snapshot()["phase"], "off")


if __name__ == "__main__":
    unittest.main()
