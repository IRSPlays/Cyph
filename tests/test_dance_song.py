"""Song mode (Ctrl+Shift+D in the app): the arm dances off a song's beat map, and the drop lands on its mapped beat.
Also: dance mode with no built-in beat stands still until music plays. Simulated arm and time.
Run: python -m pytest -q tests/test_dance_song.py"""
import json
import os

import pytest

from cyph.body import DT, Body, SimBackend
from cyph.core.arm import Rejected, check_command

SONG = os.path.join(os.path.dirname(__file__), "..", "cyph", "songs", "getdown.json")


def body():
    b = Body(SimBackend(), wild=1.5, seed=1)
    b._clock = lambda: b.T
    return b


def step(b):
    b._drain()
    b.frame = b._compose()
    b.T += DT


def song():
    with open(SONG, encoding="utf-8") as fh:
        return json.load(fh)


def test_the_map_is_sane():
    m = song()
    bs = m["beats"]
    assert all(b2 > b1 for b1, b2 in zip(bs, bs[1:]))
    assert 100 < m["bpm"] < 125
    assert abs(bs[m["drop_index"]] - m["drop"]) < 1e-3
    assert 4.0 <= m["drop"] - m["start"] <= 6.0
    assert len(m["kick"]) == len(m["snap"]) == 16


def test_the_drop_lands_on_its_beat_and_the_beats_follow_the_map():
    m = song()
    b = body()
    b.dance(True, 124, wait=True)
    step(b)
    t0 = b.T - m["start"]                       # the song is at its start point right now
    b.dance_song(m, t0)
    drop_t, last, seen = None, None, []
    for _ in range(int(14 / DT)):
        step(b)
        d = b._dance
        st = b.status()["dance"]
        if st["move"] == "drop" and last != "drop":
            drop_t = d["beat_at"] + d["move_start"] * 60 / d["bpm"] - t0           # its first beat, in song time
        last = st["move"]
        seen.append((b.T - t0, st["beats"], st["section"]))
        if b.T - b._dance["start"] > 1 and int(b.T / 4) != int((b.T - DT) / 4):
            b.dance(True, 124, wait=True)       # the app's keepalive
            b.dance_song(m, t0)
    assert drop_t == pytest.approx(m["drop"], abs=0.005)
    assert any(s == "build" for _, _, s in seen)
    # every mapped beat after the start is a whole beat on the arm's count
    shift = m["drop_beat"] - m["drop_index"]
    for t, beats, _ in seen:
        i = next((i for i, x in enumerate(m["beats"]) if abs(x - t) < DT / 2), None)
        if i is not None:
            assert beats == pytest.approx(i + shift, abs=0.05)


def test_waiting_for_music_stands_still_then_dances_when_it_comes():
    b = body()
    b.dance(True, 124, wait=True)
    fr = []
    for _ in range(int(3 / DT)):
        step(b)
        fr.append(b.frame)
    assert b.status()["dance"]["src"] == "wait"
    assert max(max(f[j] for f in fr[60:]) - min(f[j] for f in fr[60:]) for j in range(6)) < 3.0
    b.dance_clock(120, b.T)
    fr = []
    for _ in range(int(3 / DT)):
        step(b)
        fr.append(b.frame)
    assert b.status()["dance"]["src"] == "music"
    assert max(f[0] for f in fr) - min(f[0] for f in fr) > 10


def test_the_server_checks_song_commands():
    assert check_command({"cmd": "dance", "on": True, "wait": True, "song": "getdown", "pos": 12.6, "lag": 40}) == \
        {"cmd": "dance", "on": True, "wait": True, "song": "getdown", "pos": 12.6, "lag": 40.0}
    assert check_command({"cmd": "dance", "song": None}) == {"cmd": "dance", "song": None}
    for bad in ({"cmd": "dance", "song": "../x", "pos": 1}, {"cmd": "dance", "song": "getdown"},
                {"cmd": "dance", "on": True, "wait": 1}, {"cmd": "dance", "song": "getdown", "pos": -1}):
        with pytest.raises(Rejected):
            check_command(bad)
