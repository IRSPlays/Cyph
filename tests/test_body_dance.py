"""Dance mode on the arm: a beat-locked routine, moves on demand, the PC's music as the clock, and the safety rules.
Simulated arm, simulated time. Run: python -m pytest -q tests/test_body_dance.py"""
import pytest

from cyph.body import (BASE_ACCEL, DANCE_ACCEL, DANCE_BASE_ACCEL, DANCE_KEEPALIVE_S, DANCE_STEP, DANCE_TOTAL, DANCE_MOVES, DT, LIMITS, MAX_STEP, STEP_ACCEL, Body, SimBackend,
                       dance_pose)


def body():
    b = Body(SimBackend(), wild=1.5, seed=1)
    b._clock = lambda: b.T                     # dance timing follows simulated time
    return b


def run(b, secs):
    out = []
    for _ in range(int(round(secs / DT))):
        b._drain()
        f = b._compose()
        b.frame = f
        b.T += DT
        out.append(f)
    return out


def swing(frames, j):
    return max(f[j] for f in frames) - min(f[j] for f in frames)


def test_dancing_moves_every_joint_and_stays_safe():
    b = body()
    fr = [b.frame]
    for _ in range(5):                          # 20 s, with the app's keepalive every 4 s
        b.dance(True, bpm=124)
        fr += run(b, 4.0)
    assert b.status()["dance"]["on"] and b.status()["mood"] == "dance"
    for j, least in enumerate((35, 15, 15, 25, 35, 20)):          # every motor really dances (built-in beat: 65% size)
        assert swing(fr[60:], j) >= least, f"joint {j} barely moves"
    for k in range(2, len(fr)):
        for j in range(6):
            lo, hi = LIMITS[j]
            assert lo <= fr[k][j] <= hi
            v1, v0 = fr[k][j] - fr[k - 1][j], fr[k - 1][j] - fr[k - 2][j]
            assert abs(v1) <= DANCE_STEP + 1e-6                      # the dance limits, never past them
            assert abs(v1 - v0) <= (DANCE_BASE_ACCEL if j == 0 else DANCE_ACCEL) + 1e-6
            # the total cap acts on wanted speeds before the accel smoothing, so it may sit a hair over
            assert sum(abs(fr[k][i] - fr[k - 1][i]) for i in range(6)) <= DANCE_TOTAL + 1.0


def test_the_limits_close_again_after_the_dance():
    b = body()
    b.dance(True, bpm=124)
    run(b, 4.0)
    b.dance(False)
    fr = run(b, 4.0)[150:]                       # well after the dance has faded out
    for k in range(2, len(fr)):
        for j in range(6):
            v1, v0 = fr[k][j] - fr[k - 1][j], fr[k - 1][j] - fr[k - 2][j]
            assert abs(v1) <= MAX_STEP + 1e-6
            assert abs(v1 - v0) <= (BASE_ACCEL if j == 0 else STEP_ACCEL) + 0.05


def test_the_beat_clock_runs_at_the_tempo():
    b = body()
    b.dance(True, bpm=120)
    run(b, 5.0)
    assert b.status()["dance"]["src"] == "beat"
    assert b.status()["dance"]["beats"] == pytest.approx(10.0, abs=0.1)   # 5 s at 120 BPM


def test_the_pose_hits_on_the_beat():
    # the headbang's head is lowest exactly on each beat and highest half-way between
    on = [dance_pose(k, "headbang")[3] for k in (0.0, 1.0, 2.0)]
    off = [dance_pose(k + 0.5, "headbang")[3] for k in (0.0, 1.0, 2.0)]
    assert max(on) < min(off) - 10


def test_music_takes_over_the_clock_and_lets_go_when_it_stops():
    b = body()
    b.dance(True, bpm=124)
    run(b, 1.0)
    b.dance_clock(140.0, beat_at=b.T - 0.1)
    run(b, 1.0)
    d = b.status()["dance"]
    assert d["src"] == "music" and d["bpm"] == pytest.approx(140.0)
    before = d["beats"]
    run(b, 4.0)                                         # music stops sending (it went quiet)
    d = b.status()["dance"]
    assert d["src"] == "beat" and d["bpm"] == pytest.approx(140.0)    # keeps its last tempo, no jump
    assert d["beats"] == pytest.approx(before + 4.0 * 140 / 60, abs=0.2)


def test_moves_take_over_for_a_phrase():
    b = body()
    b.dance(True, bpm=120)
    run(b, 1.0)
    b.dance_move("spin")
    run(b, 0.1)
    assert b.status()["dance"]["move"] == "spin"
    run(b, 4.5)                                         # 8 beats at 120 BPM = 4 s
    assert b.status()["dance"]["move"] != "spin"
    with pytest.raises(ValueError):
        b.dance_move("moonwalk")
    assert set(DANCE_MOVES) >= {"wiggle", "spin", "headbang", "wave", "boop", "freeze", "fever"}


def test_no_keepalive_means_the_dance_stops():
    b = body()
    b.dance(True, bpm=124)
    run(b, DANCE_KEEPALIVE_S + 1.0)
    assert not b.status()["dance"]["on"]
    assert b.status()["mood"] != "dance"


def test_keepalive_keeps_it_going():
    b = body()
    b.dance(True, bpm=124)
    for _ in range(4):
        run(b, DANCE_KEEPALIVE_S * 0.6)
        b.dance(True, bpm=124)
    assert b.status()["dance"]["on"]


def test_stopping_eases_back_to_rest():
    b = body()
    b.dance(True, bpm=124)
    run(b, 6.0)
    b.dance(False)
    fr = run(b, 4.0)
    assert not b.status()["dance"]["on"]
    assert all(abs(fr[-1][j] - 135.0) < 25 for j in range(5))


def test_estop_ends_the_dance_and_refuses_a_new_one():
    b = body()
    b.dance(True, bpm=124)
    run(b, 1.0)
    b.estop()
    run(b, 0.1)
    assert not b.status()["dance"]["on"]
    with pytest.raises(ValueError):
        b.dance(True, bpm=124)


def test_a_chill_song_dances_smaller_than_a_hard_one():
    swings = {}
    for energy in (0.0, 1.0):
        b = body()
        b.dance(True, bpm=124)
        out = []
        for _ in range(4):
            b.dance(True, bpm=124)
            b.dance_clock(124.0, b.T, energy)
            out += run(b, 4.0)
        swings[energy] = sum(swing(out[150:], j) for j in range(6))
    assert swings[0.0] < 0.6 * swings[1.0], swings
    assert swings[0.0] > 0.3 * swings[1.0], swings                        # still a real dance, not a twitch


def test_it_hits_on_the_songs_kicks_not_on_every_beat():
    from cyph.body import groove_hit
    kick = [1.0] + [0.0] * 15                    # one kick a bar, on beat 0
    assert groove_hit(0.0, kick, 0) == pytest.approx(1.0)
    assert groove_hit(4.0, kick, 0) == pytest.approx(1.0)
    assert groove_hit(1.0, kick, 0) == 0.0 and groove_hit(2.0, kick, 0) == 0.0
    assert groove_hit(4.0, kick, 1) == 0.0 and groove_hit(5.0, kick, 1) == pytest.approx(1.0)   # bar starts at n0
    b = body()
    for _ in range(4):
        b.dance(True, bpm=120)
        b.dance_clock(120.0, b.T, 1.0, kick, [0.0] * 16, 1.0)
        b.dance_move("bounce")                   # its shoulder moves only on hits
        fr = run(b, 4.0)
    sh = [f[1] for f in fr]                      # the shoulder dips on the kick: once a bar (every 2 s), not every beat
    peaks = [i for i in range(1, len(sh) - 1) if sh[i] > sh[i - 1] and sh[i] >= sh[i + 1] and sh[i] > min(sh) + 4]
    assert 1 <= len(peaks) <= 3, peaks
