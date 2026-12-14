"""Device presence tracker across PC, iPad, and Phone study views."""
from __future__ import annotations

import threading
import time


class PresenceTracker:
    """Tracks what board, notebook page, or session each paired device currently has open."""

    def __init__(self, ttl_seconds: float = 90.0):
        self._lock = threading.Lock()
        self._ttl = ttl_seconds
        self._devices: dict[str, dict] = {}

    def heartbeat(self, device_id: str, name: str, view: str, ref: str = "") -> dict:
        now = time.time()
        rec = {"device_id": device_id, "name": name, "view": view, "ref": ref, "at": now}
        with self._lock:
            self._devices[device_id] = rec
        return rec

    def active(self) -> list[dict]:
        cutoff = time.time() - self._ttl
        with self._lock:
            self._devices = {k: v for k, v in self._devices.items() if v["at"] >= cutoff}
            return sorted(self._devices.values(), key=lambda x: x["at"], reverse=True)
