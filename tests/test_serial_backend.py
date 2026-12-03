"""SerialBackend must never let two threads talk to the serial port at once.

On the real arm, overlapping requests made each thread swallow the other's reply (a 0.5 s "controller timed out" and a
1.5 s freeze), and a status read during the unlocked reconnect crashed Python outright (Windows access violation in
pyserial). Run: python -m pytest -q tests/test_serial_backend.py"""
import threading
import time
from types import SimpleNamespace

import pytest

from cyph import body as B


class FakeArm:
    """Stands in for ArmClient. Every call takes a moment; two calls in flight at once is the bug."""
    overlaps = 0
    _busy = 0
    _guard = threading.Lock()
    fail_next_stream = False
    fail_next_ping = False

    def __init__(self, port):
        self.closed = False

    def _call(self, ret=None):
        with FakeArm._guard:
            FakeArm._busy += 1
            if FakeArm._busy > 1:
                FakeArm.overlaps += 1
        time.sleep(0.004)
        with FakeArm._guard:
            FakeArm._busy -= 1
        return ret

    def ping(self):
        if FakeArm.fail_next_ping:
            FakeArm.fail_next_ping = False
            self._call()
            raise B.TimeoutError_("no valid response from controller")
        return self._call({})

    def status(self):
        return self._call(SimpleNamespace(uptime_ms=1000, positions_deg=[135.0] * 6, targets_deg=[135.0] * 6,
                                          outputs_enabled=True, moving=False, stream_free=30))

    def stream_point(self, frame, dt):
        if FakeArm.fail_next_stream:
            FakeArm.fail_next_stream = False
            self._call()
            raise B.TimeoutError_("no valid response from controller")
        return self._call(30)

    def torque(self, on):
        return self._call()

    def stop(self):
        return self._call()

    def close(self):
        self.closed = True


@pytest.fixture
def backend(monkeypatch):
    monkeypatch.setattr(B, "ArmClient", FakeArm)
    monkeypatch.setattr(B.time, "sleep", lambda s: None if s > 0.05 else _real_sleep(s))   # skip the 1.5 s back-off
    FakeArm.overlaps = 0
    FakeArm.fail_next_stream = False
    FakeArm.fail_next_ping = False
    return B.SerialBackend("COMX")


_real_sleep = time.sleep


def _hammer(fn, stop):
    while not stop.is_set():
        try:
            fn()
        except B.BackendError:
            pass


def test_torque_and_stop_never_overlap_a_stream_send(backend):
    stop = threading.Event()
    t = threading.Thread(target=_hammer, args=(lambda: (backend.torque(True), backend.stop()), stop), daemon=True)
    t.start()
    for _ in range(60):
        backend.send([135.0] * 6)
    stop.set()
    t.join()
    assert FakeArm.overlaps == 0


def test_status_read_never_overlaps_the_reconnect_after_a_timeout(backend):
    stop = threading.Event()
    t = threading.Thread(target=_hammer, args=(backend.read, stop), daemon=True)
    t.start()
    for _ in range(5):
        FakeArm.fail_next_stream = FakeArm.fail_next_ping = True     # really gone: the ping fails too
        with pytest.raises(B.BackendError):
            backend.send([135.0] * 6)          # times out, closes, reconnects (ping + status)
        backend.send([135.0] * 6)
    stop.set()
    t.join()
    assert FakeArm.overlaps == 0


def test_one_lost_reply_is_shrugged_off_when_the_controller_still_answers(backend):
    """A single missing reply from a controller that is still running must not freeze the arm for 1.5 s, close the
    port, or raise (raising snaps the arm back to centre): a ping proves it is alive, and the stream carries on."""
    FakeArm.fail_next_stream = True
    arm = backend.arm
    backend.send([135.0] * 6)                  # must not raise
    assert backend.arm is arm and not arm.closed
    assert backend.glitches == 1
    backend.send([135.0] * 6)
