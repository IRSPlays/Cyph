"""Cyph body daemon: the one process that owns the VectorM arm.

A 50 Hz loop composes every frame from three additive layers

    mood layer   expressions (happy, sad, curious ...) blended by ex.Player
    alive layer  breathing, glances and little flicks that never stop
    overlays     speaking (wrist bob + grabber flap) / listening (pivot tilt)

and streams it to the STM32 (or to a simulator when there is no arm).
Everything public is thread-safe and non-blocking: callers (the terminal UI,
Gemini tool calls) queue a request and return at once, so a "blocking" tool
call never freezes the body. `stop()` / `estop()` always win.

Joints: 1 base, 2 shoulder, 3 elbow, 4 wrist (gripper up/down),
5 pivot (gripper turn), 6 grabber.
"""
from __future__ import annotations

import bisect
import math
import os
import queue
import random
import sys
import threading
import time
from pathlib import Path

HOST = Path(__file__).resolve().parents[2] / "vectorm-arm" / "host"
if str(HOST) not in sys.path:
    sys.path.insert(0, str(HOST))

from . import debuglog                                     # noqa: E402
import expressions as ex                                   # noqa: E402
from arm_client import ArmClient, ProtocolError, TimeoutError_   # noqa: E402

TAU = 2 * math.pi
DT = ex.DT_MS / 1000.0
CENTER = list(ex.CENTER)
JOINT_NAMES = ["base", "shoulder", "elbow", "wrist", "pivot", "grabber"]
LIMITS = [(15.0, 225.0)] + [(15.0, 255.0)] * 5   # conservative software joint limits (the base only reaches 225)
# Soft motion limits: on a small supply, six servos that start, stop and move together pull current spikes that sag the
# rail (stutter, dropouts). These cap speed, acceleration and the total movement per frame without any hardware change.
# CYPH_MOTION=full restores the old behaviour (hard 8 deg/frame guard only).
_FULL = os.environ.get("CYPH_MOTION", "soft").strip().lower() == "full"
MAX_STEP = 8.0 if _FULL else 4.0       # deg/frame per joint (servo ~7.5; 4 = 200 deg/s)
STEP_ACCEL = 0.0 if _FULL else 0.7     # deg/frame^2: how fast a joint may speed up or brake (0 = no limit)
TOTAL_STEP = 0.0 if _FULL else 11.0    # deg/frame summed over all joints (0 = no limit): bounds the peak current
BASE_ACCEL = 0.35                      # deg/frame^2 for the base alone: it swings the whole 1.3 kg arm
BASE_SWAY_HZ = 1.7                     # moods move the base no quicker than this (fast wiggles stay in the wrist and roll):
                                       # a base reversing 4-9 times a second clunked its gear slack = the shudder
BUFFER_FRAMES = 8                      # frames kept queued in the STM32: 160 ms of cushion for PC hiccups (6 still ran dry in sim)
STREAM_SLOTS = 32
CREEP_DEG = 0.27                       # per frame: slower than this, a servo's deadband (~2 us) ignores each step
GATE_DEG = 0.6                         # a creeping joint holds still until its target is this far away, then glides there
PACE_GAIN = 0.25                       # how hard the send rate steers the arm's queue back to BUFFER_FRAMES


def pace(next_t, queued, real=True):
    """When the next frame should go out. On the real arm the gap stretches or shrinks (at most by half) with how far
    the queue is from BUFFER_FRAMES, so it settles there whatever the PC's timer and the STM32's crystal disagree on.
    Topping up early without this only borrowed time: the queue drifted down to empty and the arm stopped (stutter)."""
    if not real:
        return next_t + DT
    err = queued - BUFFER_FRAMES
    return next_t + DT * (1.0 + max(-0.5, min(0.5, PACE_GAIN * err)))

MOODS = list(ex.EXPRESSIONS)           # happy excited curious sniff ...
PASSIVE = [n for n, (_, _, p) in ex.EXPRESSIONS.items() if p]
LIVELY = ["happy", "excited", "startle", "sad", "zoomies", "laugh", "playbow",
          "dance", "sneeze", "boop"]
JOINT_INDEX = {name: i for i, name in enumerate(JOINT_NAMES)}

# Direct control (tools, tracking). Shoulder/elbow are kept tighter than the
# global LIMITS so a wrong tool call cannot drive the arm into the table; widen
# them once the real reach is known.
TASK_LIMITS = [(15.0, 225.0), (80.0, 190.0), (80.0, 190.0),
               (15.0, 255.0), (15.0, 255.0), (15.0, 255.0)]
TASK_SPEED = 60.0       # deg/s for a move with no duration given
MAX_TASK_SPEED = 120.0  # deg/s ceiling (servo ~375, but keep it gentle)
MAX_MOVE = 90.0         # biggest single relative move, degrees
MIN_MOVE = 15.0         # tool moves smaller than this are raised to it (unless fine=true)
DEFAULT_MOVE = 30.0     # how far "move the base" goes when no amount is given
TASK_FOLLOW_S = 0.18    # the last stretch of a commanded move eases in over about this long: a stream of slider
                        # targets (~11 a second) becomes one continuous motion instead of sprint-and-stop at each
TASK_HOLD_S = 45.0      # a held pose is released after this long with no command

# Gripper angles are UNVERIFIED: calibrate with `/joint grabber <deg> abs` in the UI
# and edit these. Closing on nothing at a too-small angle will stall and buzz.
class _Grip:
    """Which way the jaws open and how far they travel. Both are adjustable
    while running (`/gripdir`, `/gripspan N`): sign +1 = opening is a larger
    servo angle, -1 = smaller. The first guess (+1) closed the wrong way on the
    real arm, so the default is now -1."""
    sign = -1.0
    span = 60.0                      # open: degrees from centre
    close_span = 45.0                # closed: jaws touch at 180 deg on the real arm (/gripsweep)

    @property
    def open(self):
        return 135.0 + self.sign * self.span

    @property
    def closed(self):
        return 135.0 - self.sign * self.close_span


GRIP = _Grip()
# Grip strength: a position servo pushes harder the further its target is past
# where the jaws actually stop. "max" is relaxed to "firm" after GRIP_MAX_S so
# a stalled servo does not cook itself or sag the supply.
GRIP_FORCE = {"gentle": 0.0, "firm": 35.0, "max": 75.0}      # extra degrees past "closed"
GRIP_MAX_S = 6.0
GRIP_BOOST = 1.8        # gripper motion in moods/gestures is this much bigger than before

# Person tracking: the face position in the image becomes a real bearing using
# the camera's field of view (a wide-angle lens bends 'half the frame' into a
# large angle, so a linear mapping is badly off). tan model: bearing =
# atan(x * tan(hfov / 2)). Tune hfov live with `/hfov N`; flip with --track-flip.
CAMERA_HFOV = 80.0      # WIT Stereo Camera V1.2 datasheet: D 90 / H 80 / V 43 degrees
CAMERA_VFOV = 43.0
TRACK_GAIN = 1.0        # multiplier on the computed bearing (1 = camera at the arm's base)
TRACK_PITCH = 40.0      # most the wrist tilts for a face at the top/bottom edge
HOME_JOINTS = (0, 1, 2, 3, 4)   # joints whose moods play around where the arm was left (not the gripper)
HOLD_MOOD_SHARE = 0.0           # a held joint stays exactly where it was told; moods show once it is let go
TRACK_BASE_SPEED = 160.0   # deg/s the base may slew while tracking (was 90)
TRACK_TILT_SPEED = 110.0
TRACK_SMOOTH = 0.65        # weight of the newest detection (was 0.4): less lag
TRACK_KV = 2.6          # centre mode: deg/s of slew per degree of error (a 0.4 s time constant)
TRACK_DEAD_DEG = 1.5    # centre mode: ignore errors smaller than this (servo deadband)
TRACK_LOST_S = 4.0      # give the pose back this long after the face is lost
# With a camera that does not tilt (cam_tilts False) the whole body joins in, around where the arm was left: the shoulder
# leans toward the face's height (the elbow counters it, like the proud pose, so the tip does not swing) and the wrist
# roll cocks the head into a turn. Kept small: shoulder and elbow can reach the table.
TRACK_LEAN_K = 0.7      # shoulder degrees per degree of face elevation
TRACK_LEAN = 10.0       # most the shoulder leans either way
TRACK_ELBOW_K = -0.8    # elbow offset per degree of shoulder lean
TRACK_ROLL_K = 0.4      # head-cock degrees per degree of sideways error
TRACK_ROLL = 12.0
TRACK_BODY_SPEED = 45.0
TRACK_JOINTS = (0, 1, 2, 3, 4)   # every joint follow-me may hold (not the gripper)
CALM_AFTER_S = 180.0   # no conversation for this long (voice off, or quiet): idle becomes small, quiet passive moves
CONVO_HOLD_S = 25.0   # idle moods stay off this long after the last sign of conversation


# Base/pitch signs are unverified on the real arm: flip these if "left" looks
# like right or a nod goes up first.
BASE_RIGHT = -1.0         # verified on the real arm 2026-10-17: +1 made "turn left" go right
NOD_SIGN = ex.PITCH_UP
LOOK = {                       # (base deg, wrist-pitch deg)
    "left":   (-BASE_RIGHT * 20, 0),
    "right":  (BASE_RIGHT * 20, 0),
    "up":     (0, ex.PITCH_UP * 14),
    "down":   (0, -ex.PITCH_UP * 14),
    "center": (0, 0),
}


def _hold(u, vec):
    """Ease in, hold, ease out: 0 -> 1 -> 0."""
    s = _smooth(u / 0.2) * _smooth((1 - u) / 0.3)
    return [v * s for v in vec]


def groove_hit(beats, pattern, n0):
    """0..1 at beat position `beats` for a 16-slot pattern whose slot 0 is on beat n0 (and every 4 beats after): a
    smooth bump of HIT_W beats around each slot, as tall as that slot's hit; the strongest one nearby wins."""
    x = (beats - n0) * 4.0                  # in 16ths
    j0 = math.floor(x)
    best = 0.0
    for j in range(j0 - 1, j0 + 3):
        dt = abs(x - j) / 4.0               # beats from that slot
        if dt < HIT_W:
            best = max(best, pattern[j % 16] * (0.5 + 0.5 * math.cos(math.pi * dt / HIT_W)))
    return best


def _smooth(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


# ---- dance mode --------------------------------------------------------------

DANCE_KEEPALIVE_S = 12.0     # the app re-sends "dance on" every few seconds; silence this long = it is gone, stop
DANCE_MUSIC_STALE_S = 3.0    # no beat from the PC's music this long: keep its tempo, on the built-in clock
SONG_STALE_S = 10.0          # song mode: the app says where the song is every few seconds; silence this long = it stopped
DANCE_PHRASE = 8             # beats in a phrase; the routine changes move every phrase
DANCE_ROUTINE = ("groove", "headbang", "sway", "wiggle", "groove", "spin", "bounce", "wave")
# While dancing (blended in with the dance itself) the soft motion limits open up, or the limiter shrinks every move
# to a twitch: faster, harder, more in total, and the base's sway filter lets quicker swings through.
DANCE_STEP = 6.5             # deg/frame per joint (soft: 4.0)
DANCE_ACCEL = 1.6            # deg/frame^2 (soft: 0.7)
DANCE_TOTAL = 20.0           # deg/frame over all joints (soft: 11.0)
DANCE_BASE_ACCEL = 0.9       # (soft: 0.35)
DANCE_SWAY_HZ = 4.0          # (soft: 1.7)
# How big the moves are: the poses are the full size, for a hard song (phonk, heavy bass); a light, funky one gets
# DANCE_SOFT of that, the built-in beat (no music) DANCE_BEAT. FEVER is always full size.
DANCE_SOFT = 0.45
# The song's sections, from the music's punch (kicks now vs the last 8 s) and level (loudness, the same):
CHILL_PUNCH = 0.45           # kicks this far under the usual: an intro or a breakdown, sway gently
CHILL_LEVEL = 0.75
CHILL_SIZE = 0.55            # how big the chill sway is, of the song's normal size
DROP_PUNCH = 0.75            # ... and back up past this after at least DROP_AFTER beats of chill: the drop
DROP_AFTER = 4.0
BUILD_ROLL = 1.0             # snare/clap hits per beat (and rising) that mean a build-up
BUILD_BRIGHT = 0.4           # ... or this much brighter than two bars ago (a riser)
BUILD_LOUDER = 1.25          # ... or this much louder
FAST_ROLL = 3.0              # hits per beat: a 16th-note roll, the build's last bars: the drop is at most 4 bars off
DROP_BEATS = 16              # headbang this long on the drop, full size, then back to the routine
HIT_W = 0.45                 # beats: half a hit (down, then back). Under half a beat so 8th-note hits stay apart;
                             # much shorter and the servos (DANCE_ACCEL) cannot get there and back in time
DANCE_BEAT = 0.65
DANCE_MOVES = ("wiggle", "spin", "headbang", "wave", "boop", "freeze", "fever", "groove", "sway", "bounce")


def dance_pose(b, name, dip=None, snap=None):
    """Joint offsets (deg) for beat position b (0..8 in a phrase) of one dance move. `dip` is 1 on every beat and 0
    half-way between, so the hits land on the beat; every slower sweep is back at 0 on the phrase boundary (sin of a
    whole number of half-turns), so phrases chain without a jump. Speeds stay inside the limiter's, so the shapes
    survive it. Order: base, shoulder, elbow, wrist, pivot, grabber."""
    if dip is None:                         # no music: a hit on every beat
        dip = 0.5 + 0.5 * math.cos(TAU * b)
    if snap is None:
        snap = dip

    def s(beats, ph=0.0):                   # half a turn every `beats` beats
        return math.sin(math.pi * b / beats + ph)
    # Every move works all six motors. On-beat hits (dip) stay within ~40 deg, since at 124 BPM that is about what
    # the dance limits (DANCE_ACCEL, DANCE_STEP) let a joint go out and back in one beat; the big swings are the slow
    # ones (2-8 beats), where there is time for them.
    if name == "headbang":
        return [25 * s(4), 20 * dip, -24 * dip, -42 * dip + 16, 22 * s(1), 45 * snap]
    if name == "sway":
        return [70 * s(4), 22 * s(2), -26 * s(2), 32 * s(2, 0.6), 50 * s(4), 28 * snap]
    if name == "wiggle":
        return [30 * s(2), 14 * dip, -14 * dip, 20 * s(0.5), 50 * s(1), 40 * snap]
    if name == "spin":
        return [85 * s(8), 16 * dip, -18 * dip, 28 * s(1), 60 * s(2), 35 * snap]
    if name == "bounce":
        return [22 * s(2), 28 * dip, -34 * dip, -28 * dip, 28 * s(2), 50 * snap]
    if name == "wave":
        up = _smooth(b / 1.0) * _smooth((DANCE_PHRASE - b) / 1.0)
        return [35 * s(4), 32 * up, -26 * up, 30 * s(1, 1.0) * up, 60 * s(1) * up,
                45 * (0.5 + 0.5 * math.sin(TAU * b)) * up]
    if name == "boop":
        return [40 * s(4), 26 * dip, -26 * dip, -32 * dip, 22 * s(1), 40 * snap]
    if name == "freeze":                    # strike a pose and hold it
        k = _smooth(b / 0.5) * _smooth((DANCE_PHRASE - b) / 0.5)
        return [45 * k, 30 * k, -20 * k, 40 * k, 60 * k, 50 * k]
    if name == "fever":
        return [90 * s(4), 28 * dip, -30 * dip, -42 * dip + 16, 70 * s(1), 55 * snap]
    # groove: the default bob
    return [40 * s(2), 20 * dip, -22 * dip, 26 * s(1), 36 * s(2, 1.0), 38 * snap]


# ---- backends --------------------------------------------------------------

class BackendError(Exception):
    pass


class SimBackend:
    name = "simulated (no arm)"
    is_real = False

    def __init__(self):
        self.t0 = time.monotonic()
        self.queued = 0

    @property
    def uptime_ms(self):
        return int((time.monotonic() - self.t0) * 1000)

    def send(self, frame):
        pass

    def stop(self):
        pass

    def torque(self, on):
        pass

    def read(self):
        return None                      # there is no controller to ask

    def close(self):
        pass


class SerialBackend:
    is_real = True

    def __init__(self, port):
        self.port = port
        self.name = port
        self.arm = None
        self.queued = 0
        self.resets = 0
        self.glitches = 0                # single lost replies from a controller that was still running
        self._sent = 0
        self.starved = 0                 # sends that found the arm's queue already empty: the arm had stopped and waited
        self._uptime = 0
        self._io = threading.RLock()     # one serial request at a time, from every thread (stream loop, agent, reconnect):
                                         # overlapping requests ate each other's replies and crashed pyserial
        self.ok = True                   # False while the arm is unplugged / not answering and we are trying to get it back
        self.reconnected = False         # set when a lost arm came back; the Body turns torque on and clears it
        self.RETRY_S = 2.0
        self._last_try = 0.0
        self._connect()

    def report(self):
        """Ask the controller for its version, live joint state and stored
        per-servo calibration (read-only). Safe while streaming."""
        with self._io:
            info = self.arm.ping()
            st = self.arm.status()
            cal = [self.arm.get_calibration(j) for j in range(1, 7)]
        return {"info": info, "status": st, "calib": cal}

    def read(self):
        """What the controller says right now: the position it is driving each servo to (it has no feedback from
        the servos themselves), its current target, the torque flag, free stream slots, uptime. None when the
        port is busy streaming or the read fails: the caller just skips that sample."""
        if self.arm is None or not self._io.acquire(timeout=0.05):
            return None
        try:
            st = self.arm.status()
        except Exception:
            return None
        finally:
            self._io.release()
        return {"pos": [round(v, 1) for v in st.positions_deg], "tgt": [round(v, 1) for v in st.targets_deg],
                "torque": st.outputs_enabled, "moving": st.moving, "free": st.stream_free, "uptime_ms": st.uptime_ms}

    def _connect(self, tries=10):
        last = None
        for _ in range(tries):
            try:
                self.arm = ArmClient(self.port)
                self.arm.ping()
                self._uptime = self.arm.status().uptime_ms
                return
            except Exception as e:           # port busy / controller booting
                last = e
                try:
                    self.arm and self.arm.close()
                except Exception:
                    pass
                self.arm = None
                time.sleep(0.5)
        raise BackendError(f"cannot reach controller on {self.port}: {last}")

    @property
    def uptime_ms(self):
        return self._uptime

    def _lost(self, e):
        """The port went away (USB pulled, a glitch, the controller rebooting): drop the handle and say so. The next sends
        try to open it again, every RETRY_S, until it answers."""
        with self._io:
            try:
                if self.arm is not None:
                    self.arm.close()
            except Exception:
                pass
            self.arm, self.ok, self.queued = None, False, 0
        self._last_try = time.monotonic()
        debuglog.warn("serial %s LOST: %s: %s", self.port, type(e).__name__, e)
        raise BackendError(f"arm disconnected ({type(e).__name__}): trying to reconnect")

    def _try_reconnect(self):
        if time.monotonic() - self._last_try < self.RETRY_S:
            raise BackendError("arm disconnected: waiting to retry")
        self._last_try = time.monotonic()
        with self._io:
            self._connect(tries=2)                   # BackendError when it is still not there
        self.ok, self.reconnected = True, True
        debuglog.info("serial %s reconnected (controller uptime %s ms)", self.port, self._uptime)

    def send(self, frame):
        if self.arm is None:
            self._try_reconnect()
        while True:
            try:
                with self._io:
                    free = self.arm.stream_point(frame, ex.DT_MS)
                self.queued = STREAM_SLOTS - free
                if self.queued <= 1 and self._sent > BUFFER_FRAMES:
                    self.starved += 1
                self._sent += 1
                return
            except ProtocolError as e:
                if "FULL" in str(e):
                    time.sleep(0.005)
                    continue
                raise BackendError(str(e))
            except TimeoutError_:
                try:                                 # one lost reply (USB, noise)? if it still answers, carry on: no
                    with self._io:                   # 1.5 s back-off, and no BackendError (that snaps the arm to centre)
                        self.arm.ping()
                    self.glitches += 1
                    debuglog.warn("serial %s: one reply lost, controller still answering (glitch #%d)", self.port, self.glitches)
                    return
                except Exception:
                    pass
                self.resets += 1
                before = self._uptime
                debuglog.warn("serial %s: controller timed out (dropout #%d, uptime was %s ms)", self.port, self.resets, before)
                with self._io:
                    try:
                        self.arm.close()
                    except Exception:
                        pass
                    self.arm = None                  # other threads see "disconnected" while we wait, never a dead handle
                time.sleep(1.5)
                with self._io:
                    self._connect()
                why = "it RESET (supply dip?)" if self._uptime < before else "it kept running: a lost reply, not a reset"
                raise BackendError(f"controller dropped out and reconnected ({why})")
            except BackendError:
                raise
            except Exception as e:                   # SerialException, PermissionError, a closed handle ...
                self._lost(e)

    def stop(self):
        with self._io:
            if self.arm is None:
                raise BackendError("arm disconnected")
            self.arm.stop()

    def torque(self, on):
        with self._io:
            if self.arm is None:
                raise BackendError("arm disconnected")
            self.arm.torque(on)

    def close(self):
        try:
            with self._io:
                self.arm.close()
        except Exception:
            pass


# ---- alive layer -----------------------------------------------------------

class Alive:
    """Never-stopping low-level life: breathing, glances, little flicks."""

    def __init__(self, rng):
        self.rng = rng
        self.next_glance = 2.0
        self.glance = None            # (t0, dur, dbase, dpitch)
        self.next_flick = 4.0
        self.flick = None             # (t0, dur, joint, amp)

    def offset(self, t):
        off = [0.0] * 6
        br = math.sin(TAU * 0.27 * t)
        off[1] += 3.0 * br
        off[2] += -2.5 * br
        off[3] += 3.5 * math.sin(TAU * 0.27 * t + 0.8)

        if self.glance is None and t >= self.next_glance:
            self.glance = (t, self.rng.uniform(1.6, 3.2),
                           self.rng.choice([-1, 1]) * self.rng.uniform(8, 17),
                           self.rng.uniform(-4, 6))
        if self.glance:
            t0, dur, db, dp = self.glance
            u = (t - t0) / dur
            if u >= 1.0:
                self.glance = None
                self.next_glance = t + self.rng.uniform(3.0, 8.0)
            else:
                s = _smooth(u / 0.25) * _smooth((1 - u) / 0.25)
                off[0] += db * s
                off[3] += dp * s

        if self.flick is None and t >= self.next_flick:
            self.flick = (t, 0.28, self.rng.choice([4, 5]),
                          self.rng.choice([-1, 1]) * self.rng.uniform(6, 11))
        if self.flick:
            t0, dur, j, amp = self.flick
            u = (t - t0) / dur
            if u >= 1.0:
                self.flick = None
                self.next_flick = t + self.rng.uniform(3.5, 9.0)
            else:
                off[j] += amp * math.sin(math.pi * u) ** 2
        return off


# ---- the body ---------------------------------------------------------------

class Body:
    def __init__(self, backend=None, wild=ex.DEFAULT_WILD, seed=None):
        self.backend = backend or SimBackend()
        self.rng = random.Random(seed)
        self.player = ex.Player(wild)
        self.alive = Alive(self.rng)

        self.idle = True
        self.calm = False              # asleep: only the small passive moods, far apart, no sound effects
        self.sfx = None                # SfxPlayer (or None): mood and event sound effects
        self.still = False             # calibration: every non-commanded joint holds centre
        self.estopped = False
        self.speaking = False
        self.base_max = None                   # while a task works: the base never turns past this angle (his bed is that way)
        self.working = False                   # a task owns the arm: no moods, gestures, glances or speech wobble
        self.listening = False
        self.speech_level = None       # 0..1 from real audio, None = synthetic
        self._sw = 0.0                 # eased overlay weights
        self._lw = 0.0
        self._aw = 1.0                 # alive-layer weight (eased)
        self._lvl = 0.0

        self._gestures = []            # (t0, dur, fn(u) -> 6 offsets)
        self.mood = "rest"
        self._mood_until = None
        self._next_idle_at = 2.0
        self._last_idle = None
        self._idle_started = False     # current mood was picked by idle, not by a caller
        self._convo_until = 0.0        # T before which idle moods are held off
        self._queue = []               # (name, secs) played back to back (demo tour)
        self._demo_n = 0

        # direct-control layer: absolute joint targets that override the moods
        self._tlock = threading.Lock()
        self._task_tgt = [None] * 6    # commanded angle, None = not held
        self._task_pos = [None] * 6    # where the ramp currently is
        self._task_spd = [TASK_SPEED] * 6
        self._task_w = [0.0] * 6       # eased blend weight (1 = fully task)
        self._task_last = 0.0
        # where the arm was last left. Moods and the idle motion play AROUND this, not around the factory
        # centre, so after "turn left" or following a face the arm does not snap back to 135 to emote.
        self._home = list(CENTER)
        self.tracking = False
        self.track_gain = TRACK_GAIN
        self._clock = time.monotonic   # dance timing (tests swap in simulated time)
        self._dance = None             # dance mode state (dict) or None
        self._dw = 0.0                 # dance blend weight (eased)
        self._dsize = DANCE_BEAT       # how big the moves are now (eased toward the song's energy)
        self._dlast = [0.0] * 6        # the last dance offsets, faded out after it stops
        self.hfov = CAMERA_HFOV
        self.vfov = CAMERA_VFOV
        self.arm_offset = (0.0, 0.0)   # arm base position in camera coords (x right, z forward, m)
        self.camera = None             # vision.Camera, set by its constructor
        self._grip_relax_at = None     # T at which a "max" squeeze eases to "firm"
        self._grip_firm = None
        self.track_info = None         # (nx, ny, base target) for the UI
        # where the gripper's tip shows in the camera picture, (x, y) in -1..1 (x right, y down). The camera is bolted to the
        # arm, so this never changes: from the real picture it is at the lower right, about (620, 615) of 0-1000.
        self.grip_ref = (0.24, 0.23)
        self.track_mode = "centre"     # "centre": camera rides the arm, keep the face in the middle
        # whether the camera tilts with the wrist. A camera that only turns with the base (the Logi C270 mount) must not
        # be centred by the wrist: the face never moves in its picture, so the error is added again every frame and the
        # wrist climbs to its limit. Then the wrist aims straight at the face's height instead.
        self.cam_tilts = True
        self._track_seen = None        # timestamp of the last detection acted on (centre mode)
        self.track_sign = -1.0         # +x in the image -> base angle DOWN (found on the real arm)
        self._track_in = None          # (nx, ny, T_seen), smoothed
        self._track_lost_at = None
        self.camera_ok = False         # set by the app when a camera is live

        self._last_backend_err, self._last_backend_err_t = "", 0.0
        self.T = 0.0
        self.frame = list(CENTER)
        self._vel = [0.0] * 6                 # last step per joint, for the acceleration limit
        self._bf = [[CENTER[0], 0.0], [CENTER[0], 0.0]]   # the base's two low-pass stages (position, speed)
        self._hold = list(CENTER)             # creep gate: what each joint is told while its target only creeps
        self._gmove = [False] * 6             # ... and whether it is following a real (fast enough) move
        self._gprev = list(CENTER)
        self.fps = 0.0
        self.events: queue.SimpleQueue = queue.SimpleQueue()
        self._cmds: queue.SimpleQueue = queue.SimpleQueue()
        self._run = False
        self._thread = None

    # -- public, thread-safe API (all non-blocking) --------------------------

    def sfx_play(self, name, gain=1.0):
        """Play a sound effect if sound is on. Safe from any thread; never raises."""
        sfx = self.sfx
        if sfx is not None and sfx.enabled:
            try:
                sfx.play(name, gain)
            except Exception:
                pass

    def sfx_busy(self):
        """True while an effect is sounding (the voice session mutes the mic so it is not heard)."""
        sfx = self.sfx
        return bool(sfx is not None and sfx.enabled and sfx.playing)

    def express(self, name, secs=None):
        """Play a mood now, blending from whatever is happening."""
        if self.working:
            return
        if name not in ex.EXPRESSIONS:
            raise ValueError(f"unknown mood {name!r}; known: {', '.join(MOODS)}")
        self._cmds.put(lambda: self._start_mood(name, secs))

    def pet(self):
        """Head pat: purr + happy wiggle."""
        if self.working:
            return
        self._cmds.put(lambda: self._start_mood(
            self.rng.choice(["happy", "purr"]), 5.0, tag="pet"))

    def wake(self):
        """'Hey Cyph': perk up and start listening."""
        if self.working:
            return
        def go():
            self._start_mood("curious", 2.5, tag="wake")
            self._set_listening(True)
            self.sfx_play("wake")
        self._cmds.put(go)

    def look(self, direction, secs=2.5):
        """Glance somewhere and hold it, then ease back. Non-blocking."""
        if direction not in LOOK:
            raise ValueError(f"direction must be one of {', '.join(LOOK)}")
        if self.working:
            return
        db, dp = LOOK[direction]
        secs = max(0.6, min(8.0, float(secs)))
        self._cmds.put(lambda: self._add_gesture(
            secs, lambda u: _hold(u, [db, 0, 0, dp, 0, 0]), f"look {direction}"))

    def gesture(self, kind):
        """'nod' (yes), 'shake' (no), or gripper/tail tricks: 'chomp', 'flap', 'wag'."""
        if self.working:
            return
        g = GRIP.sign
        if kind == "chomp":      # three bites
            fn = lambda u: [0, 0, 0, 0, 0, g * 42 * math.sin(math.pi * 3 * u) ** 2]
        elif kind == "flap":     # fast grabber flutter
            fn = lambda u: [0, 0, 0, 0, 0, g * 28 * math.sin(TAU * 5 * u) * math.sin(math.pi * u)]
        elif kind == "wag":      # pivot wag, like a tail
            fn = lambda u: [0, 0, 0, 0, 30 * math.sin(TAU * 4 * u) * math.sin(math.pi * u), 0]
        elif kind == "nod":
            fn = lambda u: [0, 0, 0, NOD_SIGN * 11 * math.sin(TAU * 2 * u) * math.sin(math.pi * u), 0, 0]
        elif kind == "shake":
            fn = lambda u: [15 * math.sin(TAU * 2 * u) * math.sin(math.pi * u), 0, 0, 0, 0, 0]
        else:
            raise ValueError("gesture must be nod, shake, chomp, flap or wag")
        self._cmds.put(lambda: self._add_gesture(1.3, fn, kind))

    def demo(self, names=None, secs=None):
        """Play moods back to back (default: all of them) so each can be judged."""
        if self.working:
            return
        names = list(names or MOODS)
        bad = [n for n in names if n not in ex.EXPRESSIONS]
        if bad:
            raise ValueError(f"unknown mood {bad[0]!r}; known: {', '.join(MOODS)}")
        plan = [(n, secs or min(ex.EXPRESSIONS[n][1], 6.0)) for n in names]
        self._cmds.put(lambda: self._start_demo(plan))

    def converse(self):
        """A conversation is going on (speech, mic, tool call): hold idle moods
        off so the model alone decides what the body does."""
        self._cmds.put(self._do_converse)

    # -- direct joint control (used by Gemini tools, tracking and the UI) -----

    def move_joints(self, targets, relative=True, secs=None, manual=False):
        """Drive named joints to targets and HOLD them (overrides moods) until
        release_task(), stop(), or TASK_HOLD_S without a new command.

        targets: {"base": deg, ...}. relative=True means degrees from the
        current commanded position (positive = larger servo angle); False means
        an absolute servo angle (centre 135). Clamped to TASK_LIMITS. Returns
        what will happen so the caller (Gemini) can plan: targets, eta."""
        if self.estopped:
            raise ValueError("e-stop active: release first")
        if not targets:
            raise ValueError("no joints given")
        out, clamped, eta = {}, [], 0.0
        with self._tlock:
            for name, deg in targets.items():
                if name not in JOINT_INDEX:
                    raise ValueError(f"unknown joint {name!r}; joints: {', '.join(JOINT_NAMES)}")
                j = JOINT_INDEX[name]
                deg = float(deg)
                cur = float(self._task_tgt[j] if self._task_tgt[j] is not None else self.frame[j])
                tgt = cur + max(-MAX_MOVE, min(MAX_MOVE, deg)) if relative else deg
                lo, hi = (LIMITS if manual else TASK_LIMITS)[j]   # a hand on the slider gets the full range
                if j == 0 and self.base_max is not None:
                    hi = min(hi, self.base_max)
                c = max(lo, min(hi, tgt))
                if abs(c - tgt) > 1e-6:
                    clamped.append(name)
                start = float(self._task_pos[j] if self._task_pos[j] is not None else self.frame[j])
                dist = abs(c - start)
                spd = TASK_SPEED
                if secs:
                    spd = dist / max(0.2, float(secs)) if dist > 0 else TASK_SPEED
                spd = max(8.0, min(MAX_TASK_SPEED, spd))
                self._task_tgt[j] = c
                self._task_spd[j] = spd
                eta = max(eta, dist / spd + 3 * TASK_FOLLOW_S)   # + the eased landing
                out[name] = round(c, 1)
            self._task_last = self.T
        self._log("mood", "move " + ", ".join(f"{n}->{v:g}" for n, v in out.items()))
        self.sfx_play("servo", 0.8)
        return {"targets": out, "eta_seconds": round(eta + 0.3, 1), "clamped": clamped}

    def set_gripper(self, action, angle=None, force="firm"):
        """open | close | set (absolute angle). force (close only): gentle, firm or
        max, how hard to squeeze (angle pushed past 'closed'). Chomp/flap are gestures."""
        self._grip_relax_at = None
        if action == "open":
            return self.move_joints({"grabber": GRIP.open}, relative=False)
        if action == "close":
            if force not in GRIP_FORCE:
                raise ValueError("force must be gentle, firm or max")
            sgn = -GRIP.sign                         # the closing direction
            tgt = GRIP.closed + sgn * GRIP_FORCE[force]
            res = self.move_joints({"grabber": tgt}, relative=False)
            if force == "max":                      # squeeze hard, then ease to firm
                self._grip_firm = GRIP.closed + sgn * GRIP_FORCE["firm"]
                self._grip_relax_at = self.T + res["eta_seconds"] + GRIP_MAX_S
                res["note"] = f"max squeeze eases to firm after {GRIP_MAX_S:g} s to protect the servo"
            return res
        if action == "set":
            if angle is None:
                raise ValueError("set needs an angle")
            return self.move_joints({"grabber": float(angle)}, relative=False)
        raise ValueError("gripper action must be open, close or set")

    def recenter(self):
        """Forget where the arm was left: moods play around the middle (135) again, and it eases back there."""
        with self._tlock:
            self.tracking = False
            self._task_tgt = [None] * 6
            self._home = list(CENTER)
        self._log("info", "recentred: the arm eases back to the middle")

    def release_task(self):
        """Give the held joints back to the moods (tracking stays as it was)."""
        with self._tlock:
            self.tracking = False
            self._task_tgt = [None] * 6
        self._log("info", "direct control released")

    def set_tracking(self, on):
        if on and not self.camera_ok:
            raise ValueError("no camera is connected (start with --camera N)")
        with self._tlock:
            self.tracking = bool(on)
            self._track_in = None
            # the lean and the head-cock are measured from the pose follow-me started in: _home moves with every held
            # joint, so leaning from it would ratchet the shoulder a little further each frame
            self._track_anchor = list(self._home)
            self._track_lost_at = None
            if not on:
                for j in TRACK_JOINTS:
                    self._task_tgt[j] = None
        self._log("info", f"tracking {'on' if on else 'off'}")

    def track_input(self, nx, ny, dist=None):
        """Camera thread: where the person is in the image, -1..1 (x right, y down),
        and their distance in metres when the stereo camera could measure it."""
        nx, ny = float(nx), float(ny)
        dist = float(dist) if dist else None
        prev = self._track_in
        if prev is not None and self.T - prev[2] < 0.5:
            a = TRACK_SMOOTH
            nx = prev[0] + a * (nx - prev[0])            # EMA against detector jitter
            ny = prev[1] + a * (ny - prev[1])
            if dist and prev[3]:
                dist = prev[3] + 0.3 * (dist - prev[3])
        self._track_in = (nx, ny, self.T, dist)

    def aim_targets(self, nx, ny, dist=None):
        """(base angle, wrist angle) that point the gripper at image position
        (nx, ny in -1..1). With a stereo distance and an arm offset from the
        camera (/armpos) the bearing is corrected for the parallax."""
        half = math.tan(math.radians(self.hfov / 2.0))
        vhalf = math.tan(math.radians(self.vfov / 2.0))
        ax, az = self.arm_offset
        if dist and (ax or az):
            x = nx * half * dist                          # sideways offset at that distance (m)
            bearing = math.degrees(math.atan2(x - ax, max(0.05, dist - az)))
        else:
            bearing = math.degrees(math.atan(nx * half))   # + = right of centre
        elev = math.degrees(math.atan(-ny * vhalf))        # + = above centre
        base = CENTER[0] + self.track_sign * self.track_gain * bearing
        tilt = max(-TRACK_PITCH, min(TRACK_PITCH, elev))
        return base, CENTER[3] + ex.PITCH_UP * tilt

    def _centre_targets(self, nx, ny, stamp):
        """Closed loop for a camera that rides the arm. The target is where the arm is now plus the
        whole angular error, and the slew speed is proportional to that error, so the arm eases into
        the centre instead of bang-banging past it (camera lag makes a fixed speed overshoot).
        Acts once per new detection. Returns (base, wrist, base speed, wrist speed)."""
        base, wrist = self._task_tgt[0], self._task_tgt[3]
        cur_b = float(self.frame[0]) if base is None else float(base)
        cur_w = float(self.frame[3]) if wrist is None else float(wrist)
        bspd, wspd = TRACK_BASE_SPEED, TRACK_TILT_SPEED
        if stamp == self._track_seen:
            return cur_b, cur_w, bspd, wspd
        self._track_seen = stamp
        half = math.tan(math.radians(self.hfov / 2.0))
        vhalf = math.tan(math.radians(self.vfov / 2.0))
        bearing = math.degrees(math.atan(nx * half))       # + = face is right of centre
        elev = math.degrees(math.atan(-ny * vhalf))        # + = face is above centre
        if abs(bearing) > TRACK_DEAD_DEG:
            cur_b = float(self.frame[0]) + self.track_sign * self.track_gain * bearing
            bspd = max(10.0, min(TRACK_BASE_SPEED, TRACK_KV * abs(bearing)))
        if self.cam_tilts:
            if abs(elev) > TRACK_DEAD_DEG:
                cur_w = float(self.frame[3]) + ex.PITCH_UP * elev
                wspd = max(10.0, min(TRACK_TILT_SPEED, TRACK_KV * abs(elev)))
        else:                                              # open loop: the face's height in the picture IS the tilt
            tgt = CENTER[3] + ex.PITCH_UP * max(-TRACK_PITCH, min(TRACK_PITCH, elev))
            err = tgt - float(self.frame[3])
            if abs(err) > TRACK_DEAD_DEG:
                cur_w = tgt
                wspd = max(10.0, min(TRACK_TILT_SPEED, TRACK_KV * abs(err)))
        return cur_b, cur_w, bspd, wspd

    def aim_at(self, nx, ny, dist=None, align="gripper"):
        """One-shot: turn the base and tilt the wrist so the thing at picture position (nx, ny) ends up where `align` says:
        "gripper" (default) = under the gripper's tip as the camera sees it (grip_ref), which is what makes the arm POINT at
        it; "center" = the middle of the picture. The camera rides the arm, so the turn is measured from where the arm
        points NOW: the same pixel means a different heading at base 35 than at base 135."""
        if self.track_mode == "centre":
            half = math.tan(math.radians(self.hfov / 2.0))
            vhalf = math.tan(math.radians(self.vfov / 2.0))
            rx, ry = self.grip_ref if align == "gripper" else (0.0, 0.0)
            bearing = math.degrees(math.atan(nx * half)) - math.degrees(math.atan(rx * half))     # + = right of the reference
            elev = math.degrees(math.atan(-ny * vhalf)) - math.degrees(math.atan(-ry * vhalf))    # + = above it
            tilt = max(-TRACK_PITCH, min(TRACK_PITCH, elev))
            base = float(self.frame[0]) + self.track_sign * self.track_gain * bearing
            wrist = float(self.frame[3]) + ex.PITCH_UP * tilt
        else:
            base, wrist = self.aim_targets(nx, ny, dist)
        res = self.move_joints({"base": base, "wrist": wrist}, relative=False)
        res["aimed_base"], res["aimed_wrist"] = round(base, 1), round(wrist, 1)
        if "base" in res.get("clamped", []):
            res["note"] = ("the base cannot turn that far (its limit is "
                           f"{min(TASK_LIMITS[0][1], self.base_max or 999):g} degrees here), so it stopped at the limit: "
                           "the target is outside the area you may reach; do not keep trying")
        return res

    def motor_report(self):
        """Human-readable motor configuration: wiring, pulse mapping, stored
        calibration, what we command and what the controller says it is doing."""
        pins = ["PB1", "PB0", "PA7", "PA6", "PB6", "PB7"]
        out = []
        rep = None
        if self.backend.is_real:
            try:
                rep = self.backend.report()
            except Exception as e:
                out.append(f"could not read the controller: {type(e).__name__}: {e}")
        if rep:
            i = rep["info"]
            out.append(f"firmware {i['version']}, {i['servos']} servos, control period "
                       f"{i['control_period_ms']} ms, outputs "
                       f"{'ON' if rep['status'].outputs_enabled else 'OFF (torque disabled!)'}, "
                       f"uptime {rep['status'].uptime_ms / 1000:.0f}s")
        else:
            out.append("simulator or no reply: showing firmware defaults (500-2500 us = 0-270 deg)")
        for j, name in enumerate(JOINT_NAMES):
            c = rep["calib"][j] if rep else dict(min_us=500, max_us=2500, min_deg=0.0,
                                                  max_deg=270.0, trim_deg=0.0, direction=1)
            cmd = float(self.frame[j])
            span = (c["max_deg"] - c["min_deg"]) or 270.0
            us = c["min_us"] + (cmd - c["min_deg"]) / span * (c["max_us"] - c["min_us"])
            if c["direction"] == 255 or c["direction"] > 127:
                c["direction"] = -1
            line = (f"{j + 1} {name:<8} {pins[j]}  {c['min_us']}-{c['max_us']} us = "
                    f"{c['min_deg']:g}-{c['max_deg']:g} deg  trim {c['trim_deg']:+g}  "
                    f"dir {'+' if c['direction'] >= 0 else '-'}  | we send {cmd:6.1f} deg ({us:.0f} us)")
            if rep:
                st = rep["status"]
                line += f" | controller pos {st.positions_deg[j]:6.1f} tgt {st.targets_deg[j]:6.1f}"
            out.append(line)
        out.append(f"gripper: open {GRIP.open:.0f}, closed {GRIP.closed:.0f} "
                   f"(sign {GRIP.sign:+.0f}, span {GRIP.span:.0f}); force past closed: "
                   f"{', '.join(f'{k} +{v:g}' for k, v in GRIP_FORCE.items())}")
        return out

    def pose(self):
        """Current joint angles and what is being held, for the model."""
        with self._tlock:
            held = [JOINT_NAMES[j] for j in range(6) if self._task_tgt[j] is not None]
        g = self.frame[5]
        lo, hi = GRIP.closed, GRIP.open
        frac = (g - lo) / (hi - lo) if hi != lo else 0.5
        out = {
            "joints": {n: round(float(v), 1) for n, v in zip(JOINT_NAMES, self.frame)},
            "centre": CENTER[0],
            "held": held,
            "gripper": "open" if frac > 0.8 else "closed" if frac < 0.2 else "part-open",
            "tracking": self.tracking,
        }
        cam = self.camera
        if cam is not None and cam.state == "live":
            out["camera"] = "stereo (distances available)" if cam.stereo else "single lens"
            if cam.person:
                nx, ny, dist = cam.person
                out["person"] = {"x_0_to_1000": round((nx + 1) * 500), "y_0_to_1000": round((ny + 1) * 500),
                                 "distance_cm": round(dist * 100) if dist else None}
        return out

    def set_working(self, on, base_max=None):
        """A task owns the arm (arm_brain): moods, idle behaviour, gestures, glances and the speaking and listening wobble all
        stop, so nothing moves the gripper but the task. The held joints stay where the task put them. base_max: the base
        never turns past this angle meanwhile. The flags are set at once (a move right after this call must see them); the
        mood clean-up is queued for the body's own thread."""
        self.working = bool(on)
        self.base_max = float(base_max) if (on and base_max is not None) else None
        debuglog.info("body: working=%s base_max=%s", bool(on), base_max)

        def go():
            if on:
                self._end_mood()
                self._gestures = []
                self.listening = False
                self._set_idle(False)
                self._log("info", "task: moods and expressions are off while it works")
            else:
                self._set_idle(True)
        self._cmds.put(go)

    def set_idle(self, on):
        self._cmds.put(lambda: self._set_idle(bool(on)))

    def set_speaking(self, on, level=None, quiet=False):
        """level: 0..1 live audio loudness, or None for a natural synthetic rhythm."""
        def go():
            self.speaking = bool(on)
            self.speech_level = level
            if on:
                self.listening = False
            if not quiet:
                self._log("info", f"speaking {'on' if on else 'off'}")
        self._cmds.put(go)

    def feed_speech_level(self, level):
        self.speech_level = max(0.0, min(1.0, level))

    def set_listening(self, on, quiet=False):
        self._cmds.put(lambda: self._set_listening(bool(on), quiet))

    def stop(self):
        """Calm everything and return to rest; idle off until resume."""
        self._cmds.put(self._do_stop)

    def estop(self):
        """Emergency stop: freeze output and cut servo torque."""
        self._cmds.put(self._do_estop)

    def release(self):
        """Clear an emergency stop and re-enable torque."""
        self._cmds.put(self._do_release)

    def status(self):
        return {
            "backend": self.backend.name,
            "real": self.backend.is_real,
            "mood": self.mood,
            "idle": self.idle,
            "calm": self._is_calm(),
            "convo": self.T < self._convo_until,
            "tracking": self.tracking,
            "track_info": self.track_info if self.tracking else None,
            "hfov": self.hfov,
            "held": [JOINT_NAMES[j] for j in range(6) if self._task_tgt[j] is not None],
            "estop": self.estopped,
            "speaking": self.speaking,
            "speech": self.speech_level,
            "listening": self.listening,
            "frame": list(self.frame),
            "fps": self.fps,
            "queued": self.backend.queued,
            "uptime_ms": self.backend.uptime_ms,
            "resets": getattr(self.backend, "resets", 0),
            "starved": getattr(self.backend, "starved", 0),
            "dance": self._dance_status(),
            "arm_ok": getattr(self.backend, "ok", True),
            "T": self.T,
        }

    def start(self):
        if self._thread:
            return
        self._run = True
        self._thread = threading.Thread(target=self._loop, name="cyph-body", daemon=True)
        self._thread.start()

    def close(self):
        self._run = False
        if self._thread:
            self._thread.join(timeout=2.0)
        try:
            if self.backend.is_real and not self.estopped:
                self.backend.stop()
        except Exception:
            pass
        self.backend.close()

    # -- internals (body thread only) ---------------------------------------

    def _log(self, level, text):
        self.events.put((level, text))

    def _add_gesture(self, dur, fn, label):
        if self.estopped:
            self._log("warn", "e-stop active: release first")
            return
        self._gestures.append((self.T, dur, fn))
        self._log("mood", label)
        self.sfx_play(label)           # nod / shake / chomp / flap / wag have sounds; looks do not

    def _start_mood(self, name, secs=None, tag=None):
        if self.estopped:
            self._log("warn", "e-stop active: release first")
            return
        if tag is None:
            self._queue = []           # a direct request cancels a running demo tour
        self.player.switch(name)
        self.mood = name
        self._idle_started = tag == "idle"
        self._mood_until = self.T + (secs or ex.EXPRESSIONS[name][1])
        self._log("mood", f"{tag + ' -> ' if tag else ''}{name}")
        if not (tag == "idle" and self._is_calm()):
            self.sfx_play(name, 0.45 if tag == "idle" else 1.0)   # idle moods stay quieter

    def _end_mood(self):
        if self._queue:
            name, secs = self._queue.pop(0)
            self._start_mood(name, secs, tag=f"demo {self._demo_n - len(self._queue)}/{self._demo_n}")
            return
        self.player.switch("rest")
        self.mood = "rest"
        self._idle_started = False
        self._mood_until = None
        self._next_idle_at = self.T + (self.rng.uniform(6.0, 16.0) if self._is_calm() else self.rng.uniform(0.8, 3.0))

    def set_calm(self, on):
        self.calm = bool(on)

    def _is_calm(self) -> bool:
        """Calm = only small passive moves, far apart, silent. Set by the voice brain while it sleeps, and also
        on its own once there has been no conversation for CALM_AFTER_S (voice turned off, or nobody talking)."""
        return self.calm or self.T - max(0.0, self._convo_until - CONVO_HOLD_S) > CALM_AFTER_S

    def _start_demo(self, plan):
        self._demo_n = len(plan)
        self._queue = plan[1:]
        name, secs = plan[0]
        self._start_mood(name, secs, tag=f"demo 1/{self._demo_n}")

    def _do_converse(self):
        self._convo_until = self.T + CONVO_HOLD_S
        if self._idle_started and self.mood != "rest":
            self._end_mood()           # a random idle mood must not talk over the model

    def _set_idle(self, on):
        self.idle = on
        self._next_idle_at = self.T + 1.0
        self._log("info", f"idle {'on' if on else 'off'}")

    def _set_listening(self, on, quiet=False):
        self.listening = on
        if on:
            self.speaking = False
        if not quiet:
            self._log("info", f"listening {'on' if on else 'off'}")

    def _do_stop(self):
        self._queue = []
        with self._tlock:
            self.tracking = False
            self._task_tgt = [None] * 6
        self.idle = False
        self.speaking = self.listening = False
        if self.mood != "rest":
            self._end_mood()
        self._next_idle_at = float("inf")
        self._log("warn", "stop: resting, idle off")

    def _do_estop(self):
        debuglog.warn("body: E-STOP (mood=%s working=%s)", self.mood, self.working)
        with self._tlock:
            self.tracking = False
            self._task_tgt = [None] * 6
            self._task_pos = [None] * 6
            self._task_w = [0.0] * 6
        self.estopped = True
        if self._dance is not None:
            self._dance = None
            self.mood = "rest"
        self.idle = False
        try:
            self.backend.stop()
            self.backend.torque(False)
        except Exception as e:
            self._log("error", f"e-stop backend error: {e}")
        self._log("error", "E-STOP: output frozen, torque off")
        self.sfx_play("estop")

    def _do_release(self):
        if not self.estopped:
            return
        try:
            self.backend.torque(True)
        except Exception as e:
            self._log("error", f"release error: {e}")
            return
        self.estopped = False
        self.player = ex.Player(self.player.wild)
        self.frame = list(CENTER)
        self._vel = [0.0] * 6                        # starts from standstill, not with the speed it had before the E-STOP
        self._hold, self._gprev, self._gmove = list(CENTER), list(CENTER), [False] * 6
        self.mood = "rest"
        self._log("info", "released: torque on, at rest")
        self.sfx_play("release")

    def _drain(self):
        while True:
            try:
                self._cmds.get_nowait()()
            except queue.Empty:
                return

    def _idle_tick(self):
        if self.working or not (self.idle and self.mood == "rest" and not self.estopped):
            return
        if self.T < self._next_idle_at or self.T < self._convo_until:
            return
        pool = LIVELY if (self.rng.random() < 0.2 and not self._is_calm()) else PASSIVE
        name = self.rng.choice([n for n in pool if n != self._last_idle])
        self._last_idle = name
        self._start_mood(name, ex.EXPRESSIONS[name][1] * self.rng.uniform(0.6, 1.0), tag="idle")

    def _track_update(self):
        """Aim the base (and tilt the wrist) at the person the camera sees."""
        inp = self._track_in
        if inp is not None and self.T - inp[2] < 0.6:
            nx, ny, _, dist = inp
            self._track_lost_at = None
            self._task_last = self.T
            bspd, wspd = TRACK_BASE_SPEED, TRACK_TILT_SPEED
            if self.track_mode == "centre":
                base, wrist, bspd, wspd = self._centre_targets(nx, ny, inp[2])
            else:
                base, wrist = self.aim_targets(nx, ny, dist)
            self.track_info = (nx, ny, base, dist)
            moves = [(0, base, bspd), (3, wrist, wspd)]
            if not self.cam_tilts:                         # the rest of the body follows too
                elev = math.degrees(math.atan(-ny * math.tan(math.radians(self.vfov / 2.0))))
                side = math.degrees(math.atan(nx * math.tan(math.radians(self.hfov / 2.0))))
                lean = max(-TRACK_LEAN, min(TRACK_LEAN, TRACK_LEAN_K * elev))
                roll = max(-TRACK_ROLL, min(TRACK_ROLL, TRACK_ROLL_K * side))
                anc = getattr(self, "_track_anchor", None) or list(self._home)
                moves += [(1, anc[1] + ex.SHOULDER_UP * lean, TRACK_BODY_SPEED),
                          (2, anc[2] + TRACK_ELBOW_K * lean, TRACK_BODY_SPEED),
                          (4, anc[4] + roll, TRACK_BODY_SPEED)]
            for j, tgt, spd in moves:
                lo, hi = TASK_LIMITS[j]
                tgt = max(lo, min(hi, tgt))
                old = self._task_tgt[j]
                if old is None or abs(tgt - old) > 1.0:      # servo deadband ~1.5 deg
                    self._task_tgt[j] = tgt
                    self._task_spd[j] = spd
        else:
            if self._track_lost_at is None:
                self._track_lost_at = self.T
            elif self.T - self._track_lost_at > TRACK_LOST_S:
                for j in TRACK_JOINTS:                          # let the moods have it back
                    self._task_tgt[j] = None

    def _apply_task(self, p):
        """Blend the direct-control targets over the mood output (lock held)."""
        if self._grip_relax_at is not None and self.T >= self._grip_relax_at:
            self._task_tgt[5] = self._grip_firm            # ease a max squeeze down to firm
            self._grip_relax_at = None
        if self.tracking:
            self._track_update()
        elif (not self.working and self.idle and any(t is not None for t in self._task_tgt)   # MANUAL holds forever
              and self.T - self._task_last > TASK_HOLD_S):
            self._task_tgt = [None] * 6
            self._log("info", "held pose timed out, back to moods")
        around = HOME_JOINTS if not self.still else ()
        for j in range(6):
            off = p[j] - CENTER[j] if j in around else 0.0      # the mood's motion, as an offset
            free = self._home[j] + off if j in around else p[j]  # what the moods want, around where we are
            tgt, w = self._task_tgt[j], self._task_w[j]
            if tgt is not None and j == 0 and self.base_max is not None:
                tgt = min(tgt, self.base_max)
            if tgt is not None:
                if self._task_pos[j] is None:
                    self._task_pos[j] = free                  # start from where we are
                pos = self._task_pos[j]
                step = min(self._task_spd[j] * DT, abs(tgt - pos) * DT / TASK_FOLLOW_S)   # full speed far off, easing in near
                self._task_pos[j] = pos + max(-step, min(step, tgt - pos))
                if abs(tgt - self._task_pos[j]) < 0.05:
                    self._task_pos[j] = tgt                   # land exactly (the creep gate holds the last fraction anyway)
                w += (1.0 - w) * 0.2
                if j in around:
                    self._home[j] = self._task_pos[j]         # remember where the arm was taken
            else:
                w *= 0.9
                if w < 0.01:
                    w, self._task_pos[j] = 0.0, None
            self._task_w[j] = w
            if w > 0.0 and self._task_pos[j] is not None:
                held = self._task_pos[j] + off * HOLD_MOOD_SHARE      # moods still show a little while held
                p[j] = free * (1.0 - w) + held * w
            else:
                p[j] = free
        return p

    def _sway_base(self, target):
        """Two critically damped low-pass stages at BASE_SWAY_HZ on the base's mood target: slow sweeps pass,
        fast back-and-forth wiggles (3 Hz and up) fade out almost completely instead of becoming a smaller shudder."""
        w = TAU * (BASE_SWAY_HZ + (DANCE_SWAY_HZ - BASE_SWAY_HZ) * self._dw)
        x = target
        for st in self._bf:
            st[1] += (w * w * (x - st[0]) - 2.0 * w * st[1]) * DT
            st[0] += st[1] * DT
            x = st[0]
        return x

    # ---- dance mode ----------------------------------------------------------

    def dance(self, on, bpm=124.0, wait=False):
        """Dance mode on (also the app's keepalive: re-send it every few seconds) or off. bpm drives the built-in
        beat until the PC's music gives a clock (dance_clock). wait: no built-in beat, stand still until music plays."""
        if on and self.estopped:
            raise ValueError("e-stop active: release first")
        if on and self.working:
            raise ValueError("busy with a task")
        bpm = max(60.0, min(200.0, float(bpm)))
        wait = bool(wait)
        self._cmds.put(lambda: self._do_dance(on, bpm, wait))

    def dance_song(self, song, t0=None):
        """Song mode: dance off a song's map (song_map.py: every beat's time, the drop, the groove) instead of
        listening. t0 = the time.monotonic() the song's 0:00 is heard at; send it again as the app reports where it
        is. song None = back to listening."""
        if song is not None:
            beats = [float(b) for b in song["beats"]]
            if len(beats) < 8 or any(b2 <= b1 for b1, b2 in zip(beats, beats[1:])):
                raise ValueError("a song map needs 8+ rising beat times")
            song = dict(song, beats=beats)
            t0 = float(t0)
        self._cmds.put(lambda: self._do_dance_song(song, t0))

    def dance_clock(self, bpm, beat_at, energy=None, kick=None, snap=None, level=None, punch=None, cues=None):
        """The PC's music: its tempo, the time.monotonic() of one of its beats, how hard it is (0..1), and its groove:
        where in the bar the kicks and the snares/hats hit (16 strengths, slot 0 on beat_at), and how loud this part is
        against the last few bars (level: < 1 in a breakdown, > 1 on the drop)."""
        bpm = float(bpm)
        if 60.0 <= bpm <= 200.0:
            self._cmds.put(lambda: self._do_dance_clock(bpm, float(beat_at), energy, kick, snap, level, punch, cues))

    def dance_move(self, name):
        """Play one move for a phrase (8 beats), then back to the routine."""
        if name not in DANCE_MOVES:
            raise ValueError("unknown dance move %r; moves: %s" % (name, ", ".join(DANCE_MOVES)))
        self._cmds.put(lambda: self._do_dance_move(name))

    def _do_dance(self, on, bpm, wait=False):
        now = self._clock()
        if not on:
            if self._dance is not None:
                self._dance = None
                self.mood = "rest"
                self._log("info", "dance: stopped")
            return
        if self.estopped or self.working:
            return
        d = self._dance
        if d is None:
            self._dance = {"bpm": bpm, "beat_at": now, "src": "wait" if wait else "beat", "until": now + DANCE_KEEPALIVE_S,
                           "start": now, "move": None, "move_start": 0.0, "move_end": 0.0, "music_t": 0.0, "wait": wait}
            self._mood_until = None
            self.mood = "dance"
            self._log("mood", "dance: on, waiting for music" if wait else "dance: on (%.0f BPM)" % bpm)
            self.sfx_play("happy")
            return
        d["until"] = now + DANCE_KEEPALIVE_S
        d["wait"] = wait
        if d["src"] == "wait" and not wait:              # the built-in beat was switched on: dance to it
            d["src"], d["start"] = "beat", now
        elif d["src"] == "beat" and wait:
            d["src"] = "wait"
        if d["src"] in ("beat", "wait") and abs(bpm - d["bpm"]) > 0.01:
            self._retempo(d, bpm, now)

    def _do_dance_song(self, song, t0):
        d = self._dance
        if d is None:
            return
        old = d.get("song")
        if song is None:
            if old is not None:
                d["song"] = None
                d["src"] = "wait" if d.get("wait") else "beat"
                d["section"], d["drop_at"], d["groove"] = "groove", None, None
                self._log("info", "dance: song mode off")
            return
        if old is None or old.get("name") != song.get("name"):
            d["start"] = self._clock()
            d["move"], d["drop_at"], d["section"] = None, None, "groove"
            k, s = song.get("kick"), song.get("snap")
            d["groove"] = ({"kick": [max(0.0, min(1.0, float(v))) for v in k], "n0": 0,
                            "snap": [max(0.0, min(1.0, float(v))) for v in (s if s and len(s) == 16 else k)]}
                           if k and len(k) == 16 else None)
            if song.get("energy") is not None:
                d["energy"] = max(0.0, min(1.0, float(song["energy"])))
            self._log("mood", "dance: song mode, %s (drop at %.2f s)" % (song.get("name", "?"), song["drop"]))
        d["song"] = dict(song, t0=t0, seen=self._clock())
        d["src"], d["music_t"] = "music", self._clock()

    def _song_sync(self, d, t):
        """Song mode, every frame: our beat count and tempo straight from the map at monotonic time t (the beat
        between two mapped beats is linear, so a drummer's drift is followed exactly), and the song's parts."""
        sg = d["song"]
        bs, i_drop = sg["beats"], int(sg["drop_index"])
        pos = t - sg["t0"]
        i = bisect.bisect_right(bs, pos) - 1
        i = max(0, min(len(bs) - 2, i))
        ibi = bs[i + 1] - bs[i]
        n = i + (pos - bs[i]) / ibi                              # the song's beat number (fractional)
        shift = float(sg.get("drop_beat", 64)) - i_drop          # the drop lands on a phrase line of our count
        bpm = 60.0 / ibi
        d["bpm"] = bpm
        d["beat_at"] = t - (n + shift) * ibi
        d["music_t"] = self._clock()
        k, kd = n + shift, i_drop + shift
        if k < kd:                                               # before the drop: the build-up, drop called exactly
            if d.get("section") != "build" or d.get("drop_at") != kd:
                d["section"], d["drop_at"], d["build_at"] = "build", kd, k
        elif d.get("section") == "build" and k > kd + 1.0:       # joined (or seeked) after the drop: just groove
            d["section"], d["drop_at"] = "groove", None
        if pos > bs[-1] + 2.0:                                   # the song is over: back to listening
            self._do_dance_song(None, None)

    @staticmethod
    def _retempo(d, bpm, now):
        """Change tempo without a jump: the beat count at `now` stays the same."""
        beats = (now - d["beat_at"]) * d["bpm"] / 60.0
        d["bpm"] = bpm
        d["beat_at"] = now - beats * 60.0 / bpm

    def _do_dance_clock(self, bpm, beat_at, energy=None, kick=None, snap=None, level=None, punch=None, cues=None):
        d = self._dance
        if d is None or d.get("song") is not None:               # song mode: the map is the clock, not our ears
            return
        now = self._clock()
        if d["src"] == "wait":                                   # the music started: off we go, grown in from still
            d["start"] = now
        if d.get("section") in ("chill", "build") and d["src"] == "music":
            # no kicks to follow: the tempo it hears drifts. Hold the grid the drums set (the song keeps it too), so
            # the bars to the drop can be counted; only keep the music marked as playing
            d["music_t"] = now
            if level is not None:
                d["level"] = max(0.3, min(1.5, float(level)))
            if punch is not None:
                self._sections(d, float(punch), d.get("level", 1.0), (now - d["beat_at"]) * d["bpm"] / 60.0, cues)
            return
        # keep counting beats where we are; just slide onto the music's grid (at most half a beat either way)
        beats = (now - d["beat_at"]) * d["bpm"] / 60.0
        music = (now - beat_at) * bpm / 60.0
        frac = (music - beats) % 1.0
        frac = frac - 1.0 if frac > 0.5 else frac
        d["bpm"], d["src"], d["music_t"] = bpm, "music", now
        if energy is not None:
            d["energy"] = max(0.0, min(1.0, float(energy)))
        d["beat_at"] = now - (beats + frac) * 60.0 / bpm
        if kick is not None and len(kick) == 16:
            n0 = round((beat_at - d["beat_at"]) * bpm / 60.0)       # the music's beat_at, as one of our beats
            snap = snap if snap is not None and len(snap) == 16 else kick
            d["groove"] = {"kick": [max(0.0, min(1.0, float(v))) for v in kick],
                           "snap": [max(0.0, min(1.0, float(v))) for v in snap], "n0": n0}
        if level is not None:
            d["level"] = max(0.3, min(1.5, float(level)))
        if punch is not None:
            self._sections(d, float(punch), d.get("level", 1.0), (now - d["beat_at"]) * bpm / 60.0, cues)

    def _sections(self, d, punch, level, beats, cues=None):
        """The song's parts, and the drop called AHEAD of time. Research on EDM structure: drops land on phrase
        boundaries (4, 8 or 16 bars after the breakdown starts), after a build-up that gets denser (a snare roll
        speeding up), brighter (a riser, a filter opening) and louder, often with a short silence just before.
          groove -> chill   the kicks drop out: the breakdown starts on the beat after the last kick
          chill  -> build   the build-up cues show
          build             drop predicted on the next phrase boundary (or the next bar line after the silence);
                            the arm starts the headbang ON that beat (_dance_layer), then checks the kick came
          chill/build -> groove  the kicks came back without being called: drop now (late, but still a drop)"""
        bpm = d["bpm"]

        def at(t):                              # a time.monotonic() as our beat count
            return (t - d["beat_at"]) * bpm / 60.0
        cues = cues or {}
        lk = cues.get("last_kick")
        if d["move"] == "drop" and beats < d["move_end"]:
            chk = d.get("drop_check")
            if chk is not None and beats >= chk:            # we called it: did the kick come?
                d["drop_check"] = None
                if punch > 0.6 or (lk is not None and at(lk) >= d["move_start"] - 0.25):
                    self._log("mood", "dance: called the drop on the beat")
                else:
                    d["move"], d["section"], d["drop_at"] = None, "build", None
                    d["build_at"] = beats
                    self._log("info", "dance: false alarm, the drop is later")
            return
        sec = d.get("section") or "groove"
        if sec == "groove":
            if punch < CHILL_PUNCH or level < CHILL_LEVEL:
                first = math.floor(at(lk) + 0.25) + 1 if lk is not None else math.floor(beats)
                d.update(section="chill", chill_at=beats, break_start=min(first, math.floor(beats) + 1), drop_at=None)
            return
        if punch > DROP_PUNCH and level >= CHILL_LEVEL:     # the kicks are back and we did not call it
            d["section"], d["drop_at"] = "groove", None
            if beats - d["chill_at"] >= DROP_AFTER:
                st = math.floor(beats + 0.5)
                d["move"], d["move_start"], d["move_end"] = "drop", st, st + DROP_BEATS
                d["drop_check"] = None
                self._log("mood", "dance: the beat DROPPED (did not see it coming)")
            return
        roll, before = cues.get("roll", 0.0), cues.get("roll_before", 0.0)
        building = ((roll >= BUILD_ROLL and roll >= before + 0.5) or cues.get("bright", 0.0) > BUILD_BRIGHT
                    or cues.get("louder", 1.0) > BUILD_LOUDER)
        if sec == "chill" and building and beats - d["chill_at"] >= 1.0:
            d["section"], d["build_at"] = "build", beats
            self._log("info", "dance: build-up, the drop is coming")
        if d.get("section") != "build":
            return
        b0 = d["break_start"]
        ga = cues.get("gap_at")
        if ga is not None and at(ga) > b0 + 2 and beats - at(ga) < 2.0:
            p = b0 + 4 * math.ceil((at(ga) - b0 + 0.05) / 4)            # the silence: the drop is on the next bar line
        else:
            step = 16 if roll >= FAST_ROLL else 32                       # a 16th-note roll: the last bars of a build
            p = b0 + step * math.ceil((beats + 0.5 - b0) / step)
        old = d.get("drop_at")
        if old is not None and 0.0 < old - beats <= 4.0 and p > old:
            p = old                                                      # the last bar: locked in, never pushed back
        d["drop_at"] = p

    def _do_dance_move(self, name):
        d = self._dance
        if d is None:
            return
        beats = (self._clock() - d["beat_at"]) * d["bpm"] / 60.0
        start = math.floor(beats + 0.5)          # on the nearest beat, so the move's own sweeps line up with it
        d["move"], d["move_start"], d["move_end"] = name, start, start + DANCE_PHRASE

    def _dance_status(self):
        d = self._dance
        if d is None:
            return {"on": False}
        beats = (self._clock() - d["beat_at"]) * d["bpm"] / 60.0
        move = d["move"] if d["move"] and beats < d["move_end"] else None
        return {"on": True, "bpm": round(d["bpm"], 2), "src": d["src"], "beats": round(beats, 3), "move": move,
                "energy": round(d["energy"], 2) if d.get("energy") is not None else None,
                "section": d.get("section") or "groove",
                "drop_in": round(d["drop_at"] - beats, 2) if d.get("drop_at") is not None and d.get("section") == "build"
                else None,
                "song": d["song"].get("name") if d.get("song") is not None else None}

    def _dance_layer(self, p):
        """Blend the dance over whatever the moods are doing (eased in and out)."""
        d = self._dance
        now = self._clock()
        if d is not None:
            if now > d["until"]:
                self._dance = d = None
                self.mood = "rest"
                self._log("warn", "dance: no word from the app, stopped")
            elif d.get("song") is not None and now - d["song"]["seen"] > SONG_STALE_S:
                self._do_dance_song(None, None)         # the app stopped saying where the song is
            elif d["src"] == "music" and d.get("song") is None and now - d["music_t"] > DANCE_MUSIC_STALE_S:
                # the music went quiet: stand still and wait for more, or (built-in beat on) same tempo, own clock
                d["src"] = "wait" if d.get("wait") else "beat"
        self._dw += ((1.0 if d is not None else 0.0) - self._dw) * 0.06
        if self._dw < 1e-3 and d is None:
            self._dw = 0.0
            return p
        if d is not None:
            lead = getattr(self.backend, "queued", 0) * DT        # this frame plays after the ones already queued
            if d.get("song") is not None:
                self._song_sync(d, now + lead)
        if d is not None and d["src"] == "wait":                   # no music yet: stand ready, perfectly still
            self._dlast = [o * 0.9 for o in self._dlast]
            d = None
            target = [c + o for c, o in zip(CENTER, self._dlast)]
            return [v * (1.0 - self._dw) + t * self._dw for v, t in zip(p, target)]
        if d is not None:
            lead = getattr(self.backend, "queued", 0) * DT
            beats = (now + lead - d["beat_at"]) * d["bpm"] / 60.0
            music = d["src"] == "music"
            pa = d.get("drop_at")
            if pa is not None and beats >= pa and d.get("section") == "build":   # the called drop: start ON its beat
                d["move"], d["move_start"], d["move_end"] = "drop", pa, pa + DROP_BEATS
                d["section"], d["drop_at"], d["drop_check"] = "groove", None, pa + 1.5
                self._log("mood", "dance: DROP (called it)")
            if d["move"] and beats < d["move_end"]:
                name, local = d["move"], (beats - d["move_start"]) % DANCE_PHRASE
            else:
                d["move"] = None
                if music and d.get("section") == "chill":
                    name = "sway"
                elif music and d.get("section") == "build":
                    name = "build"
                else:
                    name = DANCE_ROUTINE[int(beats // DANCE_PHRASE) % len(DANCE_ROUTINE)]
                local = beats % DANCE_PHRASE
            intro = _smooth((now - d["start"]) * d["bpm"] / 60.0 / 2.0)      # grows in over two beats
            e = d.get("energy")
            want = 1.0 if name in ("fever", "drop") else (DANCE_BEAT if e is None or not music
                                                else DANCE_SOFT + (1.0 - DANCE_SOFT) * e)
            if music and name not in ("fever", "drop"):                      # breakdown: smaller; the drop: bigger
                want = min(1.0, want * max(0.5, min(1.3, d.get("level", 1.0))))
                if d.get("section") in ("chill", "build"):
                    want *= CHILL_SIZE
            self._dsize += (want - self._dsize) * 0.03                       # eases over ~1 s: no lurch when it changes
            g = d.get("groove") if music else None
            if g is not None and name not in ("fever", "drop"):                            # hit on the song's own kicks and snares
                dip, snap = groove_hit(beats, g["kick"], g["n0"]), groove_hit(beats, g["snap"], g["n0"])
            else:                                                            # on every beat (no music, or FEVER)
                dip = snap = 0.5 + 0.5 * math.cos(TAU * beats)
            if name == "drop":                                               # the drop: a big headbang, every beat
                self._dsize = max(self._dsize, 0.9)                          # no ease-in: it has to hit NOW
                pose = dance_pose(local, "headbang", dip, snap)
            elif name == "build":                                            # rising tension, then a wind-up
                pa = d.get("drop_at")
                b0 = d.get("build_at", beats)
                u = _smooth((beats - b0) / max(4.0, (pa - b0) if pa is not None else 16.0))
                crouch = _smooth(beats - (pa - 1.0)) if pa is not None else 0.0   # the beat before: wind up
                pose = [20 * math.sin(math.pi * beats / 4) * (1 - u),
                        -16 * u + 22 * crouch, 16 * u - 18 * crouch, 34 * u - 50 * crouch,
                        (10 + 30 * u) * (2 * snap - 1) * (1 - crouch), 25 + 25 * snap * u]
            else:
                pose = dance_pose(local, name, dip, snap)
            self._dlast = [o * intro * self._dsize for o in pose]
        target = [c + o for c, o in zip(CENTER, self._dlast)]
        return [v * (1.0 - self._dw) + t * self._dw for v, t in zip(p, target)]

    def _gate(self, p):
        """Hold a joint perfectly still while its target creeps slower than a servo can follow (CREEP_DEG a frame),
        and send it on in one real glide once the target is GATE_DEG away. Every tiny new target made a servo under
        load re-engage: the load-dependent vibration (MANUAL, holding still, had none). Fast moves pass untouched.
        The gripper is left alone: it carries nothing."""
        out = list(p)
        for j in range(5):
            fast = abs(p[j] - self._gprev[j]) >= CREEP_DEG
            if self._gmove[j] and not fast:
                self._gmove[j] = False            # the move slowed to a creep: hold here
            elif not self._gmove[j] and (fast or abs(p[j] - self._hold[j]) >= GATE_DEG):
                self._gmove[j] = fast             # a real move starts, or a creep has built up a step worth taking
                self._hold[j] = p[j]
            if self._gmove[j]:
                self._hold[j] = p[j]
            out[j] = self._hold[j]
        self._gprev = list(p)
        return out

    def _compose(self):
        if self._mood_until is not None and self.T >= self._mood_until:
            self._end_mood()
        self._idle_tick()

        p = list(self.player.frame())          # a copy: the player's spring state is its own
        if self.working:
            p = list(CENTER)                    # no mood, no alive layer: the task's targets hold the pose
            self._gestures = []
        p[5] = CENTER[5] + (p[5] - CENTER[5]) * GRIP_BOOST      # bolder gripper in every mood

        # alive layer fades back while a big mood is playing
        a_target = 1.0 if self.mood in ("rest", *PASSIVE) else 0.25
        if not self.idle:
            a_target = 0.0                     # MANUAL: no breathing creep, the arm holds dead still where it was put
        self._aw += (a_target - self._aw) * 0.05
        if self._aw < 1e-3 and a_target == 0.0:
            self._aw = 0.0                     # the fade ends exactly at zero, not in endless sub-0.001 deg nudges
        al = self.alive.offset(self.T)
        if not self.working:
            p = [v + o * self._aw for v, o in zip(p, al)]
        p = self._dance_layer(p)
        if self.still:
            p = list(CENTER)

        # overlays, eased in and out
        self._sw += ((1.0 if self.speaking and not self.working else 0.0) - self._sw) * 0.12
        self._lw += ((1.0 if self.listening and not self.working else 0.0) - self._lw) * 0.06
        t = self.T
        if self._sw > 0.01 and not self.still:
            if self.speech_level is None:       # synthetic syllable rhythm
                tgt = abs(math.sin(TAU * 2.8 * t)) * (0.65 + 0.35 * math.sin(TAU * 0.7 * t))
            else:
                tgt = self.speech_level
            self._lvl += (tgt - self._lvl) * 0.5
            p[3] += self._sw * (2.0 + 9.0 * self._lvl)          # wrist bobs up
            p[5] += self._sw * 12.0 * self._lvl                 # grabber flaps
            p[0] += self._sw * 2.5 * math.sin(TAU * 0.9 * t)    # slight sway
        if self._lw > 0.01 and not self.still:
            p[4] += self._lw * (14.0 + 2.0 * math.sin(TAU * 0.35 * t))  # pivot tilt
            p[3] += self._lw * 5.0
            p[0] += self._lw * -4.0

        if not self.idle and not self.working and self._task_tgt[5] is None and self._dw < 0.01:
            p[5] = CENTER[5]                   # MANUAL: no mood or talking flap opens the gripper; asked-for gestures still play
        if self._gestures:
            keep = []
            for t0, dur, fn in self._gestures:
                u = (self.T - t0) / dur
                if u < 1.0:
                    off = fn(max(0.0, u))
                    p = [v + o for v, o in zip(p, off)]
                    keep.append((t0, dur, fn))
            self._gestures = keep

        p[0] = self._sway_base(p[0])          # moods only: tasks and tracking below keep their full speed
        with self._tlock:
            p = self._apply_task(p)
        p = self._gate(p)

        # safety: joint limits, then per-frame speed guard (opened up while dancing, see DANCE_STEP)
        k = self._dw if not _FULL else 0.0
        max_step = MAX_STEP + (DANCE_STEP - MAX_STEP) * k
        step_acc = STEP_ACCEL + (DANCE_ACCEL - STEP_ACCEL) * k
        base_acc = BASE_ACCEL + (DANCE_BASE_ACCEL - BASE_ACCEL) * k
        total = TOTAL_STEP + (DANCE_TOTAL - TOTAL_STEP) * k
        steps = []
        for i, v in enumerate(p):
            lo, hi = LIMITS[i]
            want = max(lo, min(hi, v)) - self.frame[i]
            lim = max_step
            acc = base_acc if i == 0 else step_acc
            if STEP_ACCEL > 0.0:
                lim = min(lim, math.sqrt(2.0 * acc * abs(want)))   # the speed it can still brake from in time
            steps.append(max(-lim, min(lim, want)))
        if TOTAL_STEP > 0.0:                         # peak-current cap on the WANTED speeds (scaling after the accel cap
            tot = sum(abs(d) for d in steps)         # below is what jolted every joint each frame it switched on/off)
            if tot > total:
                steps = [d * total / tot for d in steps]
        if STEP_ACCEL > 0.0:                         # last and with no exceptions: speed never jumps by more than this
            accs = [base_acc] + [step_acc] * 5
            steps = [max(u - a, min(u + a, d)) for d, u, a in zip(steps, self._vel, accs)]
        self._vel = steps
        return [self.frame[i] + steps[i] for i in range(6)]

    def _loop(self):
        # pre-roll: fill the STM32 queue a little so jitter never starves it
        next_t = time.perf_counter()
        last_fps_t, n = next_t, 0
        bugs = 0
        while self._run:
            try:
                self._drain()
            except Exception:
                debuglog.exc("body: a queued command raised")
            if self.estopped:
                time.sleep(0.05)
                next_t = time.perf_counter()
                continue
            try:
                frame = self._compose()
            except Exception as e:                  # a bug must not end the thread (the arm would sit there "connected" and dead)
                bugs += 1
                if bugs <= 3 or bugs % 100 == 0:
                    debuglog.exc("body: compose failed (%d so far)", bugs)
                    self._log("error", f"body error: {type(e).__name__}: {e}")
                frame = list(self.frame)
            try:
                self.backend.send(frame)
                if getattr(self.backend, "reconnected", False):
                    self.backend.reconnected = False
                    try:
                        if not self.estopped:
                            self.backend.torque(True)       # a controller that came back may have its outputs off
                    except Exception:
                        pass
                    self._log("info", "arm reconnected: torque on")
            except BackendError as e:
                msg = str(e)
                if msg != self._last_backend_err:
                    debuglog.warn("body: backend error: %s", msg)
                if msg != self._last_backend_err or time.monotonic() - self._last_backend_err_t > 10:
                    self._last_backend_err, self._last_backend_err_t = msg, time.monotonic()
                    self._log("error", msg)            # once, not fifty times a second
                self.player.reset_to_center()
                frame = list(CENTER)
                self._vel = [0.0] * 6
                self._hold, self._gprev, self._gmove = list(CENTER), list(CENTER), [False] * 6
                next_t = time.perf_counter()
                if not getattr(self.backend, "ok", True):
                    time.sleep(0.1)
            except Exception as e:                  # not a BackendError: still never ends the loop
                debuglog.exc("body: send failed with an unexpected error")
                self._log("error", f"body error: {type(e).__name__}: {e}")
                frame = list(self.frame)
                time.sleep(0.1)
            self.frame = frame
            self.T += DT
            n += 1

            now = time.perf_counter()
            if now - last_fps_t >= 1.0:
                self.fps = n / (now - last_fps_t)
                n, last_fps_t = 0, now

            # hold cadence; on real hardware steer the arm's queue to BUFFER_FRAMES ahead
            next_t = pace(next_t, self.backend.queued, self.backend.is_real)
            while True:
                delay = next_t - time.perf_counter()
                if delay <= 0:
                    break
                time.sleep(delay - 0.002 if delay > 0.004 else 0)
            if time.perf_counter() - next_t > 0.25:      # fell far behind
                next_t = time.perf_counter()
