"""Live ink delta relay between iPad and PC views."""
from __future__ import annotations

from collections import defaultdict, deque
import threading
import time


class LiveInkHub:
    """In-memory ring buffer of recent live ink/cursor packets per channel (board:<id> or page:<id>)."""

    def __init__(self, maxlen: int = 200):
        self._lock = threading.Lock()
        self._channels: dict[str, deque[dict]] = defaultdict(lambda: deque(maxlen=maxlen))
        self._seq = 0

    def publish(self, channel: str, device: str, kind: str, payload: dict) -> dict:
        with self._lock:
            self._seq += 1
            pkt = {
                "seq": self._seq,
                "channel": channel,
                "device": device,
                "kind": kind,
                "payload": payload,
                "at": time.time(),
            }
            self._channels[channel].append(pkt)
            return pkt

    def since(self, channel: str, after: int = 0) -> list[dict]:
        with self._lock:
            return [p for p in self._channels.get(channel, ()) if p["seq"] > after]
