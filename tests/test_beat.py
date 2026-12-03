"""Beat tracking for dance mode: tempo and beat times from what the PC is playing. Synthetic music, known beats.
Run: python -m pytest -q tests/test_beat.py"""
import numpy as np
import pytest

from cyph.beat import SR, BeatTracker


def music(bpm, secs=12.0, offset=0.13, hats=True, seed=0):
    """A drum loop: kick on every beat, snare on 2 and 4, hats on the off-beats, a bass drone and noise."""
    rng = np.random.default_rng(seed)
    n = int(secs * SR)
    t = np.arange(n) / SR
    x = 0.02 * rng.standard_normal(n) + 0.05 * np.sin(2 * np.pi * 55 * t)
    beat = 60.0 / bpm
    k = 0
    while offset + k * beat < secs:
        s = int((offset + k * beat) * SR)
        m = min(n - s, int(0.15 * SR))
        tt = np.arange(m) / SR
        x[s:s + m] += 0.9 * np.sin(2 * np.pi * (90 - 300 * tt) * tt) * np.exp(-tt * 25)          # kick
        if k % 2 == 1:
            x[s:s + m] += 0.4 * rng.standard_normal(m) * np.exp(-tt * 30)                   # snare
        if hats:
            h = s + int(beat / 2 * SR)
            hm = min(n - h, int(0.03 * SR))
            if hm > 0:
                x[h:h + hm] += 0.15 * rng.standard_normal(hm) * np.exp(-np.arange(hm) / SR * 120)
        k += 1
    return x.astype(np.float32)


def run(x, chunk=0.01, t0=1000.0):
    bt = BeatTracker()
    step = int(chunk * SR)
    for i in range(0, len(x) - step + 1, step):
        bt.feed(x[i:i + step], t0 + (i + step) / SR)
    return bt, t0


@pytest.mark.parametrize("bpm", [92.0, 110.0, 124.0, 128.0, 140.0])
def test_tempo_is_found(bpm):
    bt, _ = run(music(bpm))
    c = bt.estimate()
    assert c is not None and c.playing
    assert c.bpm == pytest.approx(bpm, abs=1.5)


def test_drum_and_bass_is_found_at_full_or_half_time():
    # 172 is often felt at 86; either way every beat lands on a kick (the phase tests check that part)
    c = run(music(172.0))[0].estimate()
    assert min(abs(c.bpm - 172.0), abs(c.bpm - 86.0)) < 1.5


@pytest.mark.parametrize("bpm,offset", [(124.0, 0.13), (128.0, 0.31), (100.0, 0.05)])
def test_beats_land_on_the_kicks(bpm, offset):
    bt, t0 = run(music(bpm, offset=offset))
    c = bt.estimate()
    beat = 60.0 / bpm
    err = ((c.beat_at - (t0 + offset)) / beat) % 1.0          # phase vs. the real kicks, in beats
    err = min(err, 1.0 - err) * beat
    assert err < 0.035                                        # within 35 ms


def test_silence_is_not_music():
    bt, _ = run(np.zeros(int(6 * SR), np.float32))
    c = bt.estimate()
    assert c is None or not c.playing


def test_follows_a_tempo_change():
    x = np.concatenate([music(100.0, secs=10.0), music(130.0, secs=12.0, seed=1)])
    bt, _ = run(x)
    assert bt.estimate().bpm == pytest.approx(130.0, abs=2.0)


def funky(bpm=110.0, secs=12.0, seed=1):
    """A funk groove: a walking bass line, guitar chops on the 16ths, a light kick and snare."""
    rng = np.random.default_rng(seed)
    n = int(secs * SR)
    beat = 60.0 / bpm
    x = 0.01 * rng.standard_normal(n)
    for k in range(int(secs / beat * 2)):
        s = int(k * beat / 2 * SR); m = min(n - s, int(beat / 2 * SR)); tt = np.arange(m) / SR
        x[s:s + m] += 0.18 * np.sin(2 * np.pi * (55, 65, 73, 82)[k % 4] * tt) * np.exp(-tt * 4)
    for k in range(int(secs / beat * 4)):
        s = int(k * beat / 4 * SR); m = min(n - s, int(0.05 * SR)); tt = np.arange(m) / SR
        x[s:s + m] += 0.12 * sum(np.sin(2 * np.pi * f * tt) for f in (660, 990, 1320)) * np.exp(-tt * 60)
    for k in range(int(secs / beat)):
        s = int(k * beat * SR); m = min(n - s, int(0.1 * SR)); tt = np.arange(m) / SR
        x[s:s + m] += 0.35 * np.sin(2 * np.pi * (80 - 200 * tt) * tt) * np.exp(-tt * 35)
        if k % 2:
            x[s:s + m] += 0.35 * rng.standard_normal(m) * np.exp(-tt * 30)
    return x.astype(np.float32)


def phonk(bpm=140.0, secs=12.0, seed=2, gain=1.0):
    """Phonk: a distorted 808 on every beat that rings on, a snare, cowbells on the 8ths, clipped."""
    rng = np.random.default_rng(seed)
    n = int(secs * SR)
    beat = 60.0 / bpm
    x = 0.01 * rng.standard_normal(n)
    for k in range(int(secs / beat)):
        s = int(k * beat * SR); m = min(n - s, int(beat * SR)); tt = np.arange(m) / SR
        x[s:s + m] += 0.8 * np.tanh(3 * np.sin(2 * np.pi * (50 + 120 * np.exp(-tt * 30)) * tt) * np.exp(-tt * 5))
        if k % 2:
            q = min(m, int(0.1 * SR))
            x[s:s + q] += 0.5 * rng.standard_normal(q) * np.exp(-np.arange(q) / SR * 25)
    for k in range(int(secs / beat * 2)):
        s = int(k * beat / 2 * SR); m = min(n - s, int(0.08 * SR)); tt = np.arange(m) / SR
        x[s:s + m] += 0.15 * (np.sign(np.sin(2 * np.pi * 540 * tt)) + np.sign(np.sin(2 * np.pi * 800 * tt))) * np.exp(-tt * 30)
    return (gain * np.clip(x, -1, 1)).astype(np.float32)


def test_a_hard_song_has_more_energy_than_a_funky_one_at_any_volume():
    soft = run(funky())[0].estimate()
    hard = run(phonk())[0].estimate()
    quiet_hard = run(phonk(gain=0.15))[0].estimate()
    assert soft.energy < 0.3, soft
    assert hard.energy > 0.8, hard
    assert quiet_hard.energy == pytest.approx(hard.energy, abs=0.05)      # turning it down does not calm the arm


def test_the_groove_is_where_the_drums_actually_hit():
    c = run(music(124.0))[0].estimate()
    k, s = c.kick, c.snap
    on, off = (0, 4, 8, 12), (2, 6, 10, 14)
    assert min(k[i] for i in on) > 0.7 and max(k[i] for i in off) < 0.2           # a kick on every beat, only there
    assert {i for i in range(16) if s[i] > 0.6} in ({4, 12}, {0, 8})                # the snare on 2 and 4
    assert all(s[i] > 0.1 for i in off)                                             # the hats between the beats


def test_a_breakdown_reads_as_a_lower_level():
    x = music(124.0, secs=12.0)
    x[int(9.5 * SR):] *= 0.2
    c = run(x)[0].estimate()
    assert c.level < 0.7
