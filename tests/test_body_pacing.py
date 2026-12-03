"""The PC must keep the arm's queue near BUFFER_FRAMES so a PC hiccup never runs it dry (the arm stops = a stutter).

The old loop topped the queue up by sending early but still advanced its clock a full frame each time, so the early
frames were only borrowed: the queue random-walked down to empty (the log showed it near-empty ~6 times a second).
Simulated here: the STM32 plays one 20 ms frame after another in real time, the PC's timer runs 1% off, and the PC
stalls for 80 ms now and then (Windows, the voice thread, the GIL). Run: python -m pytest -q tests/test_body_pacing.py"""
import random

import pytest

from cyph.body import BUFFER_FRAMES, DT, pace


def simulate(clock_skew, secs=120.0, stall_s=0.08, stall_every=1.0, seed=1):
    rng = random.Random(seed)
    true_t, host_next = 0.0, 0.0
    ends = []                                  # when each sent frame finishes playing on the STM32
    gaps, depths = 0, []
    while true_t < secs:
        # the frame goes out now; the STM32 starts it when the previous one ends (or now, if it ran dry)
        prev_end = ends[-1] if ends else 0.0
        if ends and true_t > prev_end + 1e-9 and true_t > 2.0:
            gaps += 1                           # it had nothing to play: the arm stopped and waited
        ends.append(max(true_t, prev_end) + DT)
        queued = sum(1 for e in ends[-40:] if e - DT > true_t) + 1   # frames waiting, this one included
        if true_t > 2.0:
            depths.append(queued)
        host_next = pace(host_next, queued, True)
        due = host_next * clock_skew                       # the PC's idea of time vs. the STM32's crystal
        if rng.random() < DT / stall_every:
            due += stall_s                                  # a PC hiccup: this frame goes out late
        true_t = max(true_t, due)
        if true_t - due > 0.25:                             # the loop's own "fell far behind" reset
            host_next = true_t / clock_skew
    return gaps, max(depths), min(depths)


@pytest.mark.parametrize("seed", [1, 2, 3])
@pytest.mark.parametrize("skew", [0.99, 1.0, 1.01])
def test_queue_never_runs_dry_through_hiccups_and_clock_drift(skew, seed):
    gaps, deepest, _ = simulate(skew, seed=seed)
    assert gaps == 0
    assert deepest <= 2 * BUFFER_FRAMES + 2           # and it never fills up into lag


def test_fills_fast_from_empty():
    host_next, queued, frames = 0.0, 0, 0
    t = 0.0
    while t < BUFFER_FRAMES * DT:                         # within the time of BUFFER_FRAMES frames ...
        host_next = pace(host_next, queued, True)
        t, queued, frames = host_next, queued + 1, frames + 1
    assert frames >= BUFFER_FRAMES + 2                    # ... it has sent clearly more than real time would


def test_simulator_runs_at_plain_frame_rate():
    assert pace(1.0, 0, False) == pytest.approx(1.0 + DT)
