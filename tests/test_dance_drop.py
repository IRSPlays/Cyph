"""The whole chain on songs with a breakdown, a build-up and a drop: the beat tracker hears it, the arm sways through
the breakdown, winds up through the build, and starts the headbang ON the drop (predicted, not reacted to).
Synthetic audio with known structure (tests/edm_song.py), simulated time.
Run: python -m pytest -q tests/test_dance_drop.py"""
import pytest

from cyph.beat import SR, BeatTracker
from cyph.body import DT, Body, SimBackend
from tests.edm_song import edm


def play(x, bpm=124.0):
    """Runs the song through the tracker and the arm. Returns (the drop starts as (time, how it was found)), the
    sections seen as (time, section), and the logs."""
    b = Body(SimBackend(), wild=1.5, seed=1)
    b._clock = lambda: b.T
    logs = []
    b._log = lambda level, text: logs.append((round(b.T - t0, 2), text))
    bt = BeatTracker()
    t0 = b.T
    b.dance(True, bpm)
    drops, sections, last_move = [], [], None
    step = int(DT * SR)
    for i in range(len(x) // step):
        bt.feed(x[i * step:(i + 1) * step], t0 + (i + 1) * DT)
        if i % 12 == 0:                                          # the agent's tick, ~4 a second
            b.dance(True, bpm)
            c = bt.estimate()
            if c is not None and c.playing:
                b.dance_clock(c.bpm, c.beat_at, c.energy, c.kick, c.snap, c.level, c.punch, c.cues)
        b._drain()
        b.frame = b._compose()
        b.T += DT
        d = b._dance
        beats = (b.T - d["beat_at"]) * d["bpm"] / 60
        mv = d["move"] if d["move"] and beats < d["move_end"] else None
        if mv == "drop" and last_move != "drop":
            drops.append(d["beat_at"] + d["move_start"] * 60 / d["bpm"] - t0)       # when its first beat is
        last_move = mv
        sections.append((b.T - t0, d.get("section")))
    return drops, sections, logs


@pytest.mark.parametrize("break_bars,build_bars", [(8, 4), (16, 4), (8, 8), (4, 4), (16, 8)])
def test_the_drop_is_called_on_its_beat(break_bars, build_bars):
    x, bk, dr = edm(break_bars=break_bars, build_bars=build_bars)
    drops, sections, logs = play(x)
    assert drops, logs
    assert drops[0] == pytest.approx(dr, abs=0.06), (drops, dr, logs)       # on the beat, not after it
    assert any("called the drop" in t for _, t in logs), logs
    assert not any("false alarm" in t for _, t in logs), logs


def test_without_the_silence_it_is_still_on_the_beat():
    x, bk, dr = edm(gap=False)
    drops, _, logs = play(x)
    assert drops and drops[0] == pytest.approx(dr, abs=0.06), (drops, dr, logs)


def test_a_breakdown_with_no_build_up_still_drops_when_the_kicks_return():
    x, bk, dr = edm(roll=False, riser=False, gap=False)
    drops, _, logs = play(x)
    assert drops and dr - 0.1 <= drops[0] <= dr + 1.5, (drops, dr, logs)     # late, but it drops


def test_a_build_up_that_never_drops_is_called_off():
    x, bk, dr = edm(drop=False)
    drops, sections, logs = play(x)
    assert any("false alarm" in t for _, t in logs), logs
    assert sections[-1][1] in ("build", "chill"), sections[-1]


def test_no_drop_is_called_before_the_build_up_ends():
    x, bk, dr = edm(break_bars=16, build_bars=8)
    drops, sections, logs = play(x)
    assert all(t >= dr - 0.06 for t in drops), (drops, dr, logs)
    first_chill = next(t for t, s in sections if s == "chill")
    assert bk <= first_chill < bk + 2.0
