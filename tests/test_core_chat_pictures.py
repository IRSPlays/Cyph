"""A chat message with pictures, end to end: the real uvicorn TLS server and a real WebSocket client. A phone photo is
hundreds of KB of base64; when the server's frame limit was 64 KiB it closed the socket (1009) on every picture and the
app just saw Cyph go quiet."""
import asyncio
import base64
import json
import os
import shutil
import socket
import ssl
import tempfile
import unittest
from pathlib import Path

import httpx
import websockets

from cyph.bridge import SharedChat
from cyph.core import CoreConfig
from cyph.core.app import MAX_IMAGES
from cyph.core.devices import DeviceStore
from cyph.core.planner import Planner
from cyph.core.proposals import Proposals
from cyph.core.run import WS_MAX_SIZE, start
from cyph.memory import MemoryStore
from cyph.proactive import Proactive

APP_PIC_B64 = 1_200_000            # the most base64 the app sends per picture (app/src/lib/pics.ts MAX_B64)


class Brain:
    def __init__(self):
        self.seen = []

    def reply(self, text, attachments=(), channel="app", on_text=None, on_event=None):
        self.seen.append((text, [len(a["data"]) for a in attachments]))
        on_text("[happy] nice")
        return "[happy] nice"


def pic(b64_len):
    raw = os.urandom(b64_len // 4 * 3)
    return {"mime": "image/jpeg", "data": base64.b64encode(raw).decode()}


class TestChatPictures(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.brain = Brain()
        planner = Planner(self.root / "mem" / "schedule.json")
        self.handle = start(CoreConfig(enabled=True, port=self.port), store=MemoryStore(self.root / "mem"), brain=self.brain,
                            planner=planner, log=lambda *_: None, folder=self.root / "core",
                            shared=SharedChat(self.root / "chat.json"),
                            proactive=Proactive(planner, lambda t: None, config_path=self.root / "p.json", state_path=self.root / "ps.json"),
                            proposals=Proposals(self.root / "mem" / "proposals.json"))
        code = DeviceStore(self.root / "core" / "devices.db").new_pair_code()
        self.cert = str(self.root / "core" / "core.crt")
        with httpx.Client(base_url=f"https://127.0.0.1:{self.port}", verify=self.cert, timeout=10) as http:
            self.token = http.post("/pair", json={"code": code, "name": "Test phone"}).json()["token"]

    def tearDown(self):
        self.handle.stop()
        shutil.rmtree(self.root, ignore_errors=True)

    def say(self, frame: dict) -> list[dict]:
        """Everything the server sends back for one `say`, until its final answer, an error, or the socket closing."""
        async def go():
            ctx = ssl.create_default_context(cafile=self.cert)
            async with websockets.connect(f"wss://127.0.0.1:{self.port}/chat", ssl=ctx, max_size=None) as ws:
                await ws.send(json.dumps({"type": "auth", "token": self.token}))
                self.assertEqual(json.loads(await ws.recv())["type"], "ready")
                await ws.send(json.dumps(frame))
                got = []
                try:
                    while True:
                        m = json.loads(await asyncio.wait_for(ws.recv(), 10))
                        got.append(m)
                        if m["type"] in ("final", "error"):
                            return got
                except websockets.ConnectionClosed as e:
                    got.append({"type": "closed", "code": e.rcvd.code if e.rcvd else None})
                    return got
        return asyncio.run(go())

    def test_four_app_sized_pictures_reach_the_brain(self):
        got = self.say({"type": "say", "text": "what is this?", "images": [pic(APP_PIC_B64) for _ in range(MAX_IMAGES)]})
        self.assertEqual(got[-1]["type"], "final", got[-1])
        self.assertEqual(self.brain.seen, [("what is this?", [APP_PIC_B64 // 4 * 3] * MAX_IMAGES)])

    def test_a_picture_with_no_text_is_still_answered(self):
        got = self.say({"type": "say", "text": "", "images": [pic(400_000)]})
        self.assertEqual(got[-1]["type"], "final", got[-1])
        self.assertEqual(self.brain.seen[0][0], "What do you make of this?")

    def test_a_frame_over_the_limit_is_refused_by_the_server(self):
        got = self.say({"type": "say", "text": "x", "images": [pic(WS_MAX_SIZE + 1000)]})
        self.assertEqual(got[-1], {"type": "closed", "code": 1009})
        self.assertEqual(self.brain.seen, [])


if __name__ == "__main__":
    unittest.main()
