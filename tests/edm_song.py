"""A synthetic EDM track with known structure for the drop tests: groove, breakdown with a build-up, drop."""
import numpy as np

from cyph.beat import SR
from tests.test_beat import music


def edm(bpm=124.0, groove_bars=8, break_bars=8, build_bars=4, drop_bars=8, roll=True, riser=True, gap=True,
        drop=True, seed=5):
    """Returns (audio, beat times of: the breakdown's first beat, the drop's first beat)."""
    rng = np.random.default_rng(seed)
    beat = 60.0 / bpm
    g = music(bpm, secs=groove_bars * 4 * beat, offset=0.0, seed=seed)
    nb = int(round(break_bars * 4 * beat * SR))
    t = np.arange(nb) / SR
    br = (0.07 * np.sin(2 * np.pi * 220 * t) + 0.05 * np.sin(2 * np.pi * 277 * t)).astype(np.float64)
    bstart = (break_bars - build_bars) * 4                      # beats into the breakdown where the build starts
    if roll:
        hits = []
        for bar in range(build_bars):
            # the roll doubles every quarter of the build, the way producers write them: 4 bars 1,2,4,4; 8 bars
            # 1,1,2,2,4,4,4,4
            per = (1, 2, 4, 4)[min(3, bar * 4 // build_bars)]
            for k in range(4 * per):
                hits.append(bstart + bar * 4 + k / per)
        for h in hits:
            s = int(round(h * beat * SR))
            m = min(nb - s, int(0.06 * SR))
            if m > 0:
                amp = 0.25 + 0.35 * (h - bstart) / (4 * build_bars)
                br[s:s + m] += amp * rng.standard_normal(m) * np.exp(-np.arange(m) / SR * 45)
    if riser:
        s0 = int(round(bstart * beat * SR))
        tt = np.arange(nb - s0) / SR
        f = 300 * (8 ** (tt / tt[-1]))                          # 300 Hz -> 2.4 kHz over the build
        br[s0:] += 0.12 * (tt / tt[-1]) * np.sin(2 * np.pi * np.cumsum(f) / SR)
    if gap:
        br[nb - int(0.5 * beat * SR):] *= 0.02                  # half a beat of near silence
    parts = [g, br.astype(np.float32)]
    if drop:
        parts.append(1.2 * music(bpm, secs=drop_bars * 4 * beat, offset=0.0, seed=seed + 1))
    else:
        parts.append((0.05 * np.sin(2 * np.pi * 220 * np.arange(int(drop_bars * 4 * beat * SR)) / SR)).astype(np.float32))
    return np.concatenate(parts), groove_bars * 4 * beat, (groove_bars + break_bars) * 4 * beat
