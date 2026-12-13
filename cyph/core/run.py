"""Start the API in a background thread, with TLS, inside the server process."""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from pathlib import Path

from ..memory import FILES

WS_MAX_SIZE = 8 * 1024 * 1024      # bytes in one WebSocket message: four pictures at the app's size budget fit with room


@dataclass
class Handle:
    server: object
    thread: threading.Thread
    fingerprint: str
    port: int
    devices: object = None
    watcher: object = None

    def stop(self):
        if self.watcher is not None:
            self.watcher.stop()
        self.server.should_exit = True
        self.thread.join(timeout=5)
        if self.devices is not None and not self.thread.is_alive():   # release devices.db once nothing serves it
            self.devices.close()


def _web_root():
    """The built web app (app/dist), when it has been built: the iPad opens it in Safari from this server."""
    got = Path(__file__).resolve().parents[2] / "app" / "dist"
    return got if (got / "index.html").is_file() else None


def make_config(app, cfg, cert, key):
    """uvicorn settings. The limits apply before any auth: at most 32 connections/tasks at once, idle keep-alive
    connections dropped after 5 s, and WebSocket frames over WS_MAX_SIZE refused by uvicorn itself. The frame limit has
    to fit a chat message with up to four pictures (the app keeps each under ~1.2 MB of base64); at 64 KiB every picture
    closed the socket with 1009 and the app just saw Cyph go quiet. Before auth at most MAX_PENDING sockets can hold
    a frame this size."""
    import uvicorn
    return uvicorn.Config(app, host=cfg.host, port=cfg.port, ssl_certfile=str(cert), ssl_keyfile=str(key),
                          log_level="warning", access_log=False,
                          limit_concurrency=32, timeout_keep_alive=5, ws_max_size=WS_MAX_SIZE)


def speech_for_server(log):
    """Hearing and speaking for the phone, when this machine has a Cartesia key; else None (the routes answer 501)."""
    from ..cartesia import load_cartesia_key
    from . import speech
    key = load_cartesia_key()
    if not key:
        return None

    class Speech:
        def stt(self, pcm):
            return speech.transcribe(key, pcm)

        async def tts(self, text):
            return await speech.speak(key, text)

        def tts_stream(self, text):
            return speech.speak_stream(key, text)

    log("info", "core: voice for the phone is on (Cartesia)")
    return Speech()


def start(cfg, *, store, brain, planner, log, folder, shared=None, proactive=None, notify=None, proposals=None, study=None,
          ready_timeout: float = 10.0) -> Handle:
    import uvicorn
    from .app import Deps, create_app
    from .devices import DeviceStore
    from .limiter import Limiter
    from .tls import ensure_cert
    from .watch import Hub, Watcher
    folder = Path(folder)
    cert, key, fp = ensure_cert(folder)
    devices = DeviceStore(folder / "devices.db")
    hub = Hub()
    deps = Deps(devices=devices, planner=planner, store=store, brain=brain, log=log,
                pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300),
                hub=hub, shared=shared, proactive=proactive, notify=notify, proposals=proposals, study=study,
                speech=speech_for_server(log), web_root=_web_root(), cert_path=cert)
    if study is not None:
        study.changed = lambda what: hub.publish({"type": "changed", "what": what})
    topics = {"plan": [planner.path], "day_notes": [planner.notes_path],
              "memory": [store.path(k) for k in FILES], "memory_log": [store.root / "changes.log"]}
    if shared is not None:
        topics["chat"] = [shared.path]
    if proactive is not None:
        topics["settings"] = [proactive.config_path]
    if proposals is not None:
        topics["proposals"] = [proposals.path]
    watcher = Watcher(hub, topics, log=log)
    app = create_app(deps)
    tb = getattr(brain, "toolbox", None)
    if tb is not None and hasattr(tb, "arm"):
        tb.arm = app.state.arm                                # Cyph's chat can give the arm jobs
    config = make_config(app, cfg, cert, key)
    server = uvicorn.Server(config)
    server.install_signal_handlers = lambda: None            # only the main thread may install them
    thread = threading.Thread(target=server.run, name="cyph-core", daemon=True)
    thread.start()
    deadline = time.time() + ready_timeout
    while not server.started and thread.is_alive() and time.time() < deadline:
        time.sleep(0.05)
    if not server.started:
        Handle(server, thread, fp, cfg.port, devices).stop()
        raise RuntimeError(f"the core API did not start on {cfg.host}:{cfg.port} (port already in use?)")
    port = server.servers[0].sockets[0].getsockname()[1]
    watcher.start()
    log("info", f"core API listening on {cfg.host}:{port} (certificate sha256 {fp[:16]}...)")
    return Handle(server, thread, fp, port, devices, watcher)
