import asyncio
import json
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path

from cyph.bridge import SharedChat
from cyph.clock import TZ
from cyph.core.planner import Planner
from cyph.core.toolbox import ToolBox
from cyph.memory import MemoryStore
from cyph.router import BrainMode
from cyph import telegram
from cyph.telegram import Brain

NOW = datetime(2026, 10, 23, 8, 41, tzinfo=TZ)


class FakeGemini:
    """Plays a script, one step per call: {"text": [pieces], "tools": [calls]}. Records what it was offered."""

    def __init__(self, script):
        self.script, self.seen = list(script), []

    def available(self):
        return True

    async def stream(self, messages, tools):
        self.seen.append((messages, tools))
        step = self.script.pop(0)
        for piece in step.get("text", []):
            yield "text", piece
        yield "tools", step.get("tools", [])


class TestAppChannel(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.planner = Planner(root / "schedule.json")
        self.shared = SharedChat(root / "chat.json")
        self.store = MemoryStore(root / "mem")

    def tearDown(self):
        self.tmp.cleanup()

    def brain(self, fake, **kw):
        return Brain(store=self.store, shared=self.shared, llm=fake, big=fake, router=None,
                     mode=BrainMode(Path(self.tmp.name) / "mode.json"),
                     toolbox=ToolBox(self.planner, now=lambda: NOW), **kw)

    def test_a_failed_answer_names_the_models_that_failed_not_gemini(self):
        class Down(FakeGemini):
            tried = ["Nemotron 3.5 VL", "Muse Ember"]

            async def stream(self, messages, tools):
                raise RuntimeError("openrouter HTTP 503")
                yield
        out = self.brain(Down([])).reply("is this nice?", channel="app")
        self.assertIn("Nemotron 3.5 VL and Muse Ember both failed just now", out)
        self.assertNotIn("Gemini", out)

    def test_a_failed_typed_message_says_answer_and_logs_the_error_code(self):
        class Down(FakeGemini):
            tried = ["Nemotron 3.5 VL", "Muse Ember"]

            def __init__(self, script):
                super().__init__(script)
                self.failed = []

            async def stream(self, messages, tools):
                self.failed += ["Nemotron 3.5 VL: openrouter HTTP 503"]
                raise RuntimeError("openrouter 429 on a paid model")
                yield
        logs = []
        out = self.brain(Down([]), log=lambda level, m: logs.append(m)).reply("hello", channel="app")
        self.assertIn("so I could not answer", out)
        self.assertNotIn("read that", out)
        self.assertIn("openrouter HTTP 503", " ".join(logs))

    def test_the_light_route_logs_why_the_backup_was_needed(self):
        fake = FakeGemini([{"text": ["ok"]}])
        fake.failed = ["Nemotron 3.5 VL: openrouter HTTP 503"]
        logs = []
        brain = self.brain(fake, log=lambda level, m: logs.append(m))
        self.assertEqual(asyncio.run(brain._collect([], False)), "ok")
        self.assertIn("openrouter HTTP 503", " ".join(logs))
        self.assertEqual(fake.failed, [])

    def test_copied_dots_are_taken_off_a_reply(self):
        out = self.brain(FakeGemini([{"text": ["[sad] Impossible to ignore.…"]}])).reply("it itches", channel="app")
        self.assertEqual(out, "[sad] Impossible to ignore.")
        self.assertEqual(self.shared.load(2)[-1]["content"], "Impossible to ignore.")

    def test_app_reply_uses_plan_tools_streams_and_keeps_mood_tags(self):
        call = {"id": "c1", "name": "plan_add",
                "arguments": json.dumps({"title": "Maths", "date": "tomorrow", "time": "09:00", "duration_min": 120})}
        fake = FakeGemini([{"text": ["[happy] On it. "], "tools": [call]}, {"text": ["[proud] Done, it's in."]}])
        deltas, events = [], []
        out = self.brain(fake).reply("put maths at 9 tomorrow", channel="app", on_text=deltas.append, on_event=events.append)
        self.assertEqual([e["title"] for e in self.planner.all()], ["Maths"])
        self.assertEqual("".join(deltas), "[happy] On it. [proud] Done, it's in.")
        self.assertEqual(out, "[happy] On it. [proud] Done, it's in.")
        self.assertEqual([(e["name"], e["ok"]) for e in events], [("plan_add", True)])
        self.assertIn("plan_add", events[0]["summary"])
        names = [t["function"]["name"] for t in fake.seen[0][1]]
        self.assertIn("plan_add", names)
        self.assertNotIn("write_file", names)                          # the app never gets the file tools
        self.assertIn("square brackets", fake.seen[0][0][0]["content"])  # the app's system prompt
        last = self.shared._read()[-1]
        self.assertEqual((last["role"], last["src"]), ("assistant", "app"))
        self.assertNotIn("[", last["content"])                         # the stored copy has no mood tags

    def test_telegram_channel_is_unchanged(self):
        fake = FakeGemini([{"text": ["[happy] hello there"]}])
        out = self.brain(fake).reply("hi")
        self.assertEqual(out, "hello there")                           # tags stripped, no tools offered
        self.assertIsNone(fake.seen[0][1])

    def test_app_reply_when_gemini_is_unavailable(self):
        fake = FakeGemini([])
        fake.available = lambda: False
        out = self.brain(fake).reply("hi", channel="app")
        self.assertTrue(out.startswith("[sad]"))

    def test_a_stalled_app_turn_times_out(self):
        class Stalled(FakeGemini):
            async def stream(self, messages, tools):
                await asyncio.sleep(10)
                yield "text", "too late"

        old = telegram.APP_TURN_TIMEOUT_S
        telegram.APP_TURN_TIMEOUT_S = 0.2
        try:
            t0 = time.monotonic()
            out = self.brain(Stalled([])).reply("hi", channel="app")
            self.assertLess(time.monotonic() - t0, 5)
        finally:
            telegram.APP_TURN_TIMEOUT_S = old
        self.assertEqual(out, "[sad] That took too long, so I stopped. Try again?")
        self.assertEqual(self.shared._read()[-1]["role"], "assistant")      # the turn was still recorded normally

    def test_tool_errors_are_logged_by_type_only(self):
        call = {"id": "c1", "name": "plan_add",
                "arguments": json.dumps({"title": "Maths", "date": "tomorrow", "time": "my-secret-diary-words"})}
        fake = FakeGemini([{"tools": [call]}, {"text": ["[sad] That failed."]}])
        lines = []
        self.brain(fake, log=lambda level, msg: lines.append(msg)).reply("x", channel="app")
        tool_lines = [l for l in lines if l.startswith("tool:")]
        self.assertEqual(len(tool_lines), 1)
        self.assertNotIn("secret", tool_lines[0])
        self.assertRegex(tool_lines[0], r"^tool: plan_add -> \w{1,30}$")

    def test_app_without_toolbox_never_falls_back_to_the_file_tools(self):
        class TrapAgent:                                               # the Telegram file tools: must never be touched
            used = False

            def __getattr__(self, name):
                TrapAgent.used = True
                raise AssertionError(f"agent.{name} used from the app channel")

        fake = FakeGemini([{"text": ["should not be asked"]}])
        brain = Brain(store=self.store, shared=self.shared, llm=fake, big=fake, router=None,
                      mode=BrainMode(Path(self.tmp.name) / "mode.json"), agent=TrapAgent(), toolbox=None)
        out = brain.reply("hi there, how are you", channel="app")
        self.assertTrue(out.startswith("[sad]"))
        self.assertFalse(TrapAgent.used)
        self.assertEqual(fake.seen, [])                                # Gemini was never called
        self.assertEqual(self.shared._read(), [])                      # nothing written to the shared chat


if __name__ == "__main__":
    unittest.main()


class FakePc:
    """Stands in for pcllm.PcFirst: the PC's model, wanted or not."""

    def __init__(self, fake, up=True):
        self.fake, self.up, self.last = fake, up, "gemini"
        self.pc = self                                                  # PcFirst.pc.available(): is the PC's model up?

    def using_pc(self):
        return self.up

    def available(self):
        return self.up

    async def stream(self, messages, tools):
        self.last = "pc"
        async for item in self.fake.stream(messages, tools):
            yield item


class TestPcChat(TestAppChannel):
    def test_conversation_goes_to_the_pc_model_while_the_pc_is_on(self):
        gemini = FakeGemini([])                                         # must not be touched
        pc = FakeGemini([{"text": ["[happy] Go outside. ", "Seriously."]}])
        brain = self.brain(gemini)
        brain.pc_chat = FakePc(pc)
        deltas = []
        out = brain.reply("yo im bored, what should i do", channel="app", on_text=deltas.append)
        self.assertEqual(out, "[happy] Go outside. Seriously.")
        self.assertEqual(gemini.seen, [])
        self.assertFalse(pc.seen[0][1])                                 # the small model is given NO tools (it only pretends to use them)

    def test_the_small_model_gets_no_time_bracket_no_tool_talk_and_questions_about_him_go_to_gemini(self):
        gemini = FakeGemini([{"text": ["[smug] Gemini."]}])
        pc = FakeGemini([{"text": ["[happy] Sure."]}])
        brain = self.brain(gemini)
        brain.pc_chat = FakePc(pc)
        brain.reply("i wanna make you a push to talk system", channel="app")
        msgs = pc.seen[0][0]
        self.assertNotIn("Singapore time]", json.dumps(msgs[-1]))        # the bracket stamp is what it copied into its answers
        self.assertIn("NO tools", msgs[0]["content"])
        self.assertNotIn("plan_list", msgs[0]["content"])
        brain.reply("do you remember what is on my schedule", channel="app")   # about him: Gemini, which has the tools
        self.assertEqual(len(pc.seen), 1)
        self.assertEqual(len(gemini.seen), 1)

    def test_a_copied_time_bracket_is_removed_from_the_small_models_answer(self):
        pc = FakeGemini([{"text": ["[happy] Hi! [Monday 2 November 2026, 6:48 pm Singapore time] Hello."]}])
        brain = self.brain(FakeGemini([]))
        brain.pc_chat = FakePc(pc)
        self.assertEqual(brain.reply("yo what's up", channel="app"), "[happy] Hi! Hello.")

    def test_the_status_says_who_answers_and_who_answered_last(self):
        brain = self.brain(FakeGemini([{"text": ["[smug] Gemini."]}]))
        self.assertEqual((brain.route_info()["chat"], brain.route_info()["last"]), ("cloud", ""))     # no PC wired
        brain.pc_chat = FakePc(FakeGemini([{"text": ["[happy] PC."]}]))
        info = brain.route_info()
        self.assertEqual((info["chat"], info["pc_up"], info["model"]), ("lfm3", True, "LFM3-VL 2B"))
        brain.reply("hello there my friend", channel="app")
        self.assertEqual(brain.route_info()["last"], "lfm3")
        brain.mode.set("gemini")
        self.assertEqual(brain.route_info()["chat"], "cloud")
        brain.pc_chat.up = False
        brain.mode.set("auto")
        self.assertEqual((brain.route_info()["chat"], brain.route_info()["pc_up"]), ("cloud", False))

    def test_a_request_that_needs_a_tool_goes_to_gemini_because_a_small_model_says_it_did_it_without_doing_it(self):
        call = {"id": "c1", "name": "plan_add",
                "arguments": json.dumps({"title": "Maths", "date": "tomorrow", "time": "09:00", "duration_min": 120})}
        gemini = FakeGemini([{"text": ["[happy] On it. "], "tools": [call]}, {"text": ["[proud] Done."]}])
        pc = FakeGemini([{"text": ["[happy] Added it!"]}])
        brain = self.brain(gemini)
        brain.pc_chat = FakePc(pc)
        out = brain.reply("put maths at 9 tomorrow", channel="app")
        self.assertEqual(out, "[happy] On it. [proud] Done.")
        self.assertEqual([e["title"] for e in self.planner.all()], ["Maths"])
        self.assertEqual(pc.seen, [])

    def test_mode_local_sends_even_those_to_the_pc_and_the_servers_tools_run(self):
        call = {"id": "c1", "name": "plan_add",
                "arguments": json.dumps({"title": "Maths", "date": "tomorrow", "time": "09:00", "duration_min": 120})}
        pc = FakeGemini([{"text": ["[happy] On it. "], "tools": [call]}, {"text": ["[proud] Done."]}])
        gemini = FakeGemini([])
        brain = self.brain(gemini)
        brain.pc_chat = FakePc(pc)
        brain.mode.set("local")
        self.assertEqual(brain.reply("put maths at 9 tomorrow", channel="app"), "[happy] On it. [proud] Done.")
        self.assertEqual([e["title"] for e in self.planner.all()], ["Maths"])
        self.assertEqual(gemini.seen, [])

    def test_gemini_when_the_pc_is_off_or_the_mode_says_gemini_or_a_pdf_is_attached(self):
        for label, up, mode, atts in (("pc off", False, "auto", ()), ("mode gemini", True, "gemini", ()),
                                      ("pdf", True, "auto", [{"mime": "application/pdf", "data": b"%PDF-1.4 x"}])):
            with self.subTest(label):
                gemini = FakeGemini([{"text": ["[smug] Gemini here."]}])
                pc = FakeGemini([{"text": ["[sad] PC here."]}])
                brain = self.brain(gemini)
                brain.pc_chat = FakePc(pc, up=up)
                brain.mode.set(mode)
                out = brain.reply("hello there", atts, channel="app") if atts else brain.reply("hello there", channel="app")
                self.assertIn("Gemini here", out)
                self.assertEqual(pc.seen, [])

    def test_the_app_still_answers_from_the_pc_when_gemini_has_no_quota(self):
        class Dry(FakeGemini):
            def available(self):
                return False
        pc = FakeGemini([{"text": ["[happy] Still here."]}])
        brain = self.brain(Dry([]))
        brain.pc_chat = FakePc(pc)
        self.assertIn("Still here", brain.reply("hi there, how are you", channel="app"))
