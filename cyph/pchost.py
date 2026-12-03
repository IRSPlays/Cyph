"""Hosts the PC's language model for the 24/7 server while the desktop app runs.

llama-server (LFM3-VL-2B on the RX 7600) + a loopback bridge that offers only the model (no voice session behind it) +
the reverse SSH tunnel that writes bridge_pc.json on the server. The server's PcFirst then answers chats from this PC
and falls back to Gemini whenever any part of that is down. Everything here is best effort: a failure is logged and
never touches the arm, camera or voice.

Set CYPH_NO_PC_LLM=1 to keep the GPU free (for a game, say).
"""
from __future__ import annotations

import os
import threading

from .bridge import DATA, desktop_alive

INFO = DATA / "bridge_llm.json"


def _no_session(*_a, **_k):
    raise RuntimeError("no live voice session on this host")


class PcHost:
    def __init__(self, log=lambda *_: None, llm: str = "lfm3"):
        self.log, self.llm = log, llm
        self.server = self.bridge = self.tunnel = None
        self._thread = None
        self._stopping = threading.Event()

    def start(self) -> bool:
        """Begin in the background (loading the model takes a while). False when it is not wanted or possible."""
        if os.environ.get("CYPH_NO_PC_LLM"):
            self.log("info", "pc model: off (CYPH_NO_PC_LLM)")
            return False
        from .sync import load_config
        if not load_config():
            self.log("info", "pc model: no server configured, nothing to host for")
            return False
        if desktop_alive():
            self.log("info", "pc model: a full desktop session is open and already offers its model")
            return False
        self._thread = threading.Thread(target=self._run, name="cyph-pc-model", daemon=True)
        self._thread.start()
        return True

    def _run(self):
        try:
            from .bridge import BridgeServer
            from .local import LlamaServer, LocalConfig
            from .sync import SshRunner, Tunnel, load_config
            scfg = load_config()
            cfg = LocalConfig(llm=self.llm)
            self.server = LlamaServer(cfg, self.log)
            self.server.start()
            if self._stopping.is_set():
                return
            self.log("info", f"pc model: {cfg.label} is up on {self.server.url}")
            self.bridge = BridgeServer(_no_session, info_path=INFO, log=self.log, llm_url=lambda: self.server.url,
                                       session=False)
            port = self.bridge.start()
            self.tunnel = Tunnel(SshRunner(scfg), int(scfg.get("tunnel_port", 47800)), None, self.log)
            self.tunnel.start(port, self.bridge.token)
        except Exception as e:                      # model files missing, no GPU, llama-server too old...
            self.log("warn", f"pc model: not hosting ({type(e).__name__}: {e}); the server uses Gemini")

    def stop(self):
        self._stopping.set()
        for part in (self.tunnel, self.bridge, self.server):
            try:
                if part:
                    part.stop()
            except Exception:
                pass
