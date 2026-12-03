"""The PC arm agent's side of dance mode: commands in, the PC's music clock into the arm, the state out.
No audio device, no server: a fake listener. Run: python -m pytest -q tests/test_arm_agent_dance.py"""
import pytest

from cyph.arm_agent import Agent
from cyph.beat import Clock
from cyph.body import DT, Body, SimBackend


class FakeListener:
    def __init__(self):
        self.running, self.clock, self.device = False, None, "Headphones (CMF Buds 2 Plus)"

    def start(self):
        self.running = True

    def stop(self):
        self.running, self.clock = False, None


def setup():
    b = Body(SimBackend(), wild=1.5, seed=1)
    b._clock = lambda: b.T
    a = Agent(b, host="127.0.0.1:1", fp="", token="")
    a._music = FakeListener()
    a._clock = lambda: b.T
    return a, b


def run(b, secs):
    for _ in range(int(round(secs / DT))):
        b._drain()
        b.frame = b._compose()
        b.T += DT


def test_dance_on_listens_to_the_music_and_off_stops_listening():
    a, b = setup()
    assert a.apply({"cmd": "dance", "on": True, "bpm": 124.0, "music": True}) == "dance on"
    assert a._music.running
    run(b, 0.5)
    a._music.clock = Clock(bpm=138.0, beat_at=b.T - 0.05, conf=0.9, playing=True)
    a.dance_tick()
    run(b, 0.2)
    d = a.state()["dance"]
    assert d["on"] and d["src"] == "music" and d["bpm"] == pytest.approx(138.0)
    assert d["device"] == "Headphones (CMF Buds 2 Plus)" and d["conf"] == pytest.approx(0.9)
    assert a.apply({"cmd": "dance", "on": False}) == "dance off"
    assert not a._music.running
    run(b, 0.1)
    assert not a.state()["dance"]["on"]


def test_without_music_it_dances_on_the_built_in_beat():
    a, b = setup()
    a.apply({"cmd": "dance", "on": True, "bpm": 124.0, "music": False})
    assert not a._music.running
    run(b, 1.0)
    assert a.state()["dance"]["src"] == "beat"


def test_moves_and_the_keepalive():
    a, b = setup()
    a.apply({"cmd": "dance", "on": True, "bpm": 124.0})
    run(b, 0.5)
    assert a.apply({"cmd": "dance", "move": "fever"}) == "dance move fever"
    run(b, 0.1)
    assert a.state()["dance"]["move"] == "fever"
    a.apply({"cmd": "dance", "on": True, "bpm": 124.0})          # keepalive: no restart, no second listener
    assert a.state()["dance"]["on"]


def test_listening_stops_when_the_arm_stops_dancing_by_itself():
    a, b = setup()
    a.apply({"cmd": "dance", "on": True, "bpm": 124.0, "music": True})
    run(b, 0.2)
    b.estop()
    run(b, 0.1)
    a.dance_tick()
    assert not a._music.running
