"""Dance mode's ears: the tempo and the beat of whatever the PC is playing.

BeatTracker is pure numpy (tested with synthetic drum loops): mono samples in, a Clock out (bpm, the time of a beat,
how sure it is). MusicListener records the PC's own output (WASAPI loopback via PyAudioWPatch) on a thread, only while
dance mode is on; nothing is stored or sent anywhere, only the tempo and beat time leave this module.

    onsets   spectral flux of a 512-point FFT, 100 frames a second, minus its running mean
    tempo    autocorrelation of the last 8 s of onsets over 70-185 BPM, averaged over 1-4 periods (so it picks the
             beat, not half time or the hi-hat), leaning to dance tempos, refined to a fraction of a frame
    phase    comb filter: the offset whose beat grid collects the most onset energy over the last 4 s
"""
from __future__ import annotations

import math
import threading
import time
from collections import deque
from dataclasses import dataclass

import numpy as np

SR = 12000                 # analysis rate (the loopback's 48 kHz, decimated by 4)
HOP = 120                  # 10 ms: 100 onset frames a second
N_FFT = 512
FPS = SR / HOP
WINDOW_S = 8.0             # tempo looks this far back
PHASE_S = 4.0              # phase looks this far back (shorter: follows a drifting DJ mix)
BPM_LO, BPM_HI = 70.0, 185.0
PREFER_BPM, PREFER_WIDTH = 125.0, 0.6      # log2 octaves: a lean toward dance tempos (backbeats otherwise win at half time)
SILENT_RMS = 0.004         # quieter than this is not music
LATENCY_S = N_FFT / 2 / SR                 # an onset shows up about half a window late
# How hard a song is, 0 (funky, light) .. 1 (phonk, hard bass): mostly how much of its sound is sub-bass (below ~150 Hz;
# a ratio, so the volume does not matter), a little its tempo. Calibrated on synthetic funk (~0.74) vs phonk (~0.96).
BASS_SOFT, BASS_HARD = 0.78, 0.93
BPM_SOFT, BPM_HARD = 105.0, 150.0
BASS_W = 0.75
# The groove: where in the bar the kicks and the snares/hats actually hit, learned from the last few bars on a 16th-note
# grid. The arm plays that pattern ahead of time (reacting to each hit as it is heard would land ~0.2 s late).
SLOTS = 16                 # 16ths in a 4-beat bar
PATTERN_BARS = 3           # bars averaged (fewer if the window is short)
KICK_BINS = (1, 7)         # ~23-150 Hz
KICK_REF_FADE = 0.995      # a breakdown is judged against the kicks of the last ~30 s, not of the breakdown itself
KICK_SHARE = 0.25          # a kick: at least this much of a frame's sudden power is sub-bass (white noise: ~2%)
KICK_FLOOR = 0.002         # sub-bass amplitude jump that is no kick at all (a pad, room noise)
# The visualizer: the spectrum in log-spaced bands (~47 Hz .. 5.9 kHz), in dB under a slowly falling loudest band
VIZ_EDGES = sorted(set(int(round(b)) for b in np.geomspace(2, 252, 25)))   # FFT bins, one band between each pair
VIZ_RANGE_DB = 42.0        # this far under the loudest band is 0
SNAP_BIN = 85              # ~2 kHz and up: snares, claps, hats


@dataclass
class Clock:
    bpm: float
    beat_at: float          # time.monotonic() of one beat; others are every 60/bpm s from it
    conf: float             # 0..1, how clear the beat is
    playing: bool           # loud enough to be music
    energy: float = 0.5     # 0..1, how hard the song hits (BASS_SOFT..BASS_HARD): the arm dances bigger the higher
    kick: list | None = None    # SLOTS strengths 0..1, slot 0 = beat_at (and every 4 beats from it): where kicks land
    snap: list | None = None    # the same for snares, claps and hats
    level: float = 1.0      # loudness of the last 2 s over the last 8 s: < 1 in a breakdown, > 1 on the drop
    cues: dict | None = None    # build-up cues for predicting the drop (BeatTracker.cues)
    punch: float = 1.0      # kicks in the last 1 s over the song's usual kicks: ~0 with no kick (intro, breakdown), > 1 as they return

    def phase(self, t: float) -> float:
        """Beats since beat_at at time t (a float; the fraction is where in the beat t falls)."""
        return (t - self.beat_at) * self.bpm / 60.0


class BeatTracker:
    def __init__(self):
        self._buf = np.zeros(0, np.float32)
        self._win = np.hanning(N_FFT).astype(np.float32)
        self._prev = None
        self._env = deque(maxlen=int(WINDOW_S * FPS))
        self._t_last = 0.0                 # monotonic time of the newest onset frame
        self._rms = deque(maxlen=int(2 * FPS))
        self._low = deque(maxlen=int(WINDOW_S * FPS))      # sub-bass power per frame
        self._pow = deque(maxlen=int(WINDOW_S * FPS))      # all power per frame
        self._kf = deque(maxlen=int(WINDOW_S * FPS))       # onset strength in the kick band
        self._sf = deque(maxlen=int(WINDOW_S * FPS))       # ... and in the snare/hat band
        self._loud = deque(maxlen=int(WINDOW_S * FPS))
        self._cent = deque(maxlen=int(WINDOW_S * FPS))     # brightness (spectral centroid, in bins) per frame
        self._bpm = None
        self._ptot = 0.0
        self._vref = -200.0                # the loudest band lately (dB), falls slowly: the visualizer's auto gain
        self._vpk = np.zeros(len(VIZ_EDGES) - 1)       # each band's peak since the last read
        self._plow = 0.0                   # last frame's sub-bass power
        self._kref = 0.0                   # how hard this song's kicks usually are (fades slowly): what punch is against

    def feed(self, samples: np.ndarray, t_end: float) -> None:
        """Mono float samples at SR; t_end = time.monotonic() of the last one."""
        x = np.asarray(samples, np.float32).ravel()
        self._buf = np.concatenate([self._buf, x])
        n_new = 0
        while len(self._buf) >= N_FFT:
            frame = self._buf[:N_FFT]
            self._buf = self._buf[HOP:]
            spec = np.abs(np.fft.rfft(frame * self._win))
            self._viz(spec)
            tot_s = float(spec.sum())
            self._cent.append(float((spec * np.arange(len(spec))).sum() / tot_s) if tot_s > 1e-9 else 0.0)
            pw = spec * spec
            self._low.append(float(pw[1:7].sum()))         # bins 1-6: ~23-150 Hz
            self._pow.append(float(pw[1:].sum()))
            mag = np.log1p(100.0 * spec)
            if self._prev is None:
                flux = kf = sf = 0.0
            else:
                up = np.maximum(mag - self._prev, 0.0)
                flux = float(up.sum())
                # kicks: the jump in sub-bass POWER (not log, not amplitude): a kick puts most of its power there, a snare roll,
                # a riser or a noise sweep only a sliver, however loud they get (in log terms they all look alike)
                kf = max(0.0, float(pw[KICK_BINS[0]:KICK_BINS[1]].sum()) - self._plow)
                jump = max(0.0, float(pw[1:].sum()) - self._ptot)
                if kf < KICK_SHARE * jump:                 # the whole spectrum jumped: a snare, a riser, noise
                    kf = 0.0
                sf = float(up[SNAP_BIN:].mean())
            self._prev = mag
            self._plow = float(pw[KICK_BINS[0]:KICK_BINS[1]].sum())
            self._ptot = float(pw[1:].sum())
            self._env.append(flux)
            self._kf.append(kf)
            self._sf.append(sf)
            r = float(np.sqrt(np.mean(frame[-HOP:] ** 2)))
            self._rms.append(r)
            self._loud.append(r)
            n_new += 1
        if n_new:
            # the newest frame started HOP samples before the leftover buffer; time it by its centre
            frame_end = t_end - (len(self._buf) - (N_FFT - HOP)) / SR
            self._t_last = frame_end - LATENCY_S

    def _viz(self, spec):
        e = VIZ_EDGES
        db = np.array([20.0 * np.log10(spec[e[i]:e[i + 1]].mean() + 1e-9) for i in range(len(e) - 1)])
        self._vref = max(self._vref - 0.02, float(db.max()))          # ~2 dB a second down, straight up
        v = np.clip((db - (self._vref - VIZ_RANGE_DB)) / VIZ_RANGE_DB, 0.0, 1.0)
        self._vpk = np.maximum(self._vpk, v)

    def bands(self) -> list:
        """Each band's peak (0..1) since the last call: what the visualizer draws (read ~10 times a second)."""
        out = [round(float(x), 2) for x in self._vpk]
        self._vpk = np.zeros_like(self._vpk)
        return out

    def estimate(self) -> Clock | None:
        if len(self._env) < int(3.0 * FPS):
            return None
        level = float(np.mean(self._rms)) if self._rms else 0.0
        env = np.asarray(self._env, np.float64)
        k = int(0.25 * FPS)                               # high-pass: onset strength above its local mean
        env = np.maximum(env - np.convolve(env, np.ones(2 * k + 1) / (2 * k + 1), mode="same"), 0.0)
        if env.max() <= 1e-9 or level < SILENT_RMS:
            return Clock(self._bpm or 120.0, self._t_last, 0.0, False)
        env /= env.max()

        # tempo: autocorrelation of a slightly blurred onset curve (so peaks are not one frame wide), scored on a
        # quarter-frame grid of periods at 1-4 beats (whole frames drift off the peaks by beat 4), leaning to dance tempos
        g = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2)
        e = np.convolve(env, g / g.sum(), mode="same")
        e = e - e.mean()
        ac = np.correlate(e, e, mode="full")[len(e) - 1:]
        ac /= ac[0] + 1e-9
        at = lambda x: np.interp(x, np.arange(len(ac)), ac)
        lo, hi = 60.0 * FPS / BPM_HI, 60.0 * FPS / BPM_LO
        lags = np.arange(lo, min(hi, (len(ac) - 2) / 4.0), 0.25)
        bpms = 60.0 * FPS / lags
        lean = np.exp(-0.5 * (np.log2(bpms / PREFER_BPM) / PREFER_WIDTH) ** 2)
        score = (at(lags) + at(2 * lags) + at(3 * lags) + at(4 * lags)) / 4.0 * lean
        i = int(np.argmax(score))
        lag = float(lags[i])
        bpm = 60.0 * FPS / lag
        if self._bpm and abs(bpm - self._bpm) / self._bpm < 0.04:
            bpm = 0.75 * self._bpm + 0.25 * bpm           # small wobble: blend; a real tempo change: take it at once
            lag = 60.0 * FPS / bpm
        conf = float(max(0.0, min(1.0, score[i] / (np.abs(score).mean() * 3 + 1e-9))))

        # phase: the comb offset that collects the most onset energy
        n = len(env)
        span = min(n, int(PHASE_S * FPS))
        recent = env[n - span:]
        best, best_off = -1.0, 0.0
        for off10 in range(int(lag * 10)):                # tenths of a frame
            off = off10 / 10.0
            idx = np.arange(span - 1 - off, -1, -lag)
            lo_i = np.floor(idx).astype(int)
            frac = idx - lo_i
            hi_i = np.minimum(lo_i + 1, span - 1)
            s = float(((1 - frac) * recent[lo_i] + frac * recent[hi_i]).sum())
            if s > best:
                best, best_off = s, off
        beat_at = self._t_last - best_off / FPS
        self._bpm = bpm
        c = Clock(bpm, beat_at, conf, True, self.energy(bpm))
        c.kick = self._pattern(self._kf, beat_at, lag)
        c.snap = self._pattern(self._sf, beat_at, lag)
        long = float(np.mean(self._loud)) if self._loud else 0.0
        c.level = float(min(1.5, max(0.3, level / long))) if long > 1e-9 else 1.0
        kf = np.asarray(self._kf, np.float64)
        kk = int(0.25 * FPS)
        kf = np.maximum(kf - np.convolve(kf, np.ones(2 * kk + 1) / (2 * kk + 1), mode="same"), 0.0)
        now_k = float(kf[-int(1.0 * FPS):].mean())      # the last second: quick to notice the drop
        self._kref = max(self._kref * KICK_REF_FADE, now_k, KICK_FLOOR)
        c.punch = float(min(3.0, now_k / self._kref))
        c.cues = self.cues(lag, kf)
        c.bass = self.bass_share()                        # for the log: what the energy came from
        return c

    def _pattern(self, band, beat_at, lag):
        """Strength 0..1 at each 16th of the bar, slot 0 on beat_at, from the last PATTERN_BARS bars of one band."""
        e = np.asarray(band, np.float64)
        n = len(e)
        k = int(0.25 * FPS)
        e = np.maximum(e - np.convolve(e, np.ones(2 * k + 1) / (2 * k + 1), mode="same"), 0.0)
        if n == 0 or e.max() <= 1e-9:
            return [0.0] * SLOTS
        bar = 4 * lag                                     # frames
        end = n - 1 - (self._t_last - beat_at) * FPS      # beat_at, as a frame index
        out = np.zeros(SLOTS)
        bars = 0
        for b in range(1, PATTERN_BARS + 1):
            start = end - b * bar
            if start - 2 < 0:
                break
            for j in range(SLOTS):
                i = int(round(start + j * bar / SLOTS))
                out[j] += e[max(0, i - 2):min(n, i + 3)].max()   # the peak near the slot (onsets smear a frame or two)
            bars += 1
        if not bars or out.max() <= 1e-12:
            return [0.0] * SLOTS
        out /= out.max()
        out = np.clip((out - 0.2) / 0.8, 0.0, 1.0)        # below a fifth of the loudest hit: not a hit
        return [round(float(v), 3) for v in out]

    def cues(self, lag, kf):
        """What a build-up sounds like, over the last bar against the two before it: the snare roll speeding up
        (snare/clap/hat hits per beat), the sound getting brighter (a riser, a filter opening), louder, and the short
        silence right before most drops. Plus when the last real kick was, so the breakdown's first beat is known."""
        n = len(self._sf)
        bar = int(round(4 * lag))
        out = {"roll": 0.0, "roll_before": 0.0, "bright": 0.0, "louder": 1.0, "gap": False, "gap_at": None,
               "last_kick": None}
        if n < 3 * bar or bar < 8:
            return out
        sf = np.asarray(self._sf, np.float64)
        k = int(0.25 * FPS)
        sf = np.maximum(sf - np.convolve(sf, np.ones(2 * k + 1) / (2 * k + 1), mode="same"), 0.0)
        thr = 0.25 * sf.max() if sf.max() > 1e-9 else 1.0
        gap_min = max(2, int(0.1 * lag))                  # hits closer than a 32nd are one hit
        hits, last = [], -10 ** 9
        for i in range(1, n - 1):
            if sf[i] > thr and sf[i] >= sf[i - 1] and sf[i] >= sf[i + 1] and i - last >= gap_min:
                hits.append(i)
                last = i
        hits = np.asarray(hits)
        out["roll"] = float(((hits >= n - bar).sum()) / 4.0)
        out["roll_before"] = float(((hits >= n - 3 * bar) & (hits < n - bar)).sum() / 8.0)
        cent = np.asarray(self._cent, np.float64)
        before = cent[n - 3 * bar:n - bar].mean()
        out["bright"] = float((cent[n - bar:].mean() - before) / before) if before > 1e-9 else 0.0
        loud = np.asarray(self._loud, np.float64)
        lb = loud[n - 3 * bar:n - bar].mean()
        out["louder"] = float(loud[n - bar:].mean() / lb) if lb > 1e-9 else 1.0
        # the gap: a quarter beat nearly silent within the last beat, after a loud bar (its time, so a check that comes
        # a little later still sees it)
        w = max(3, int(0.25 * lag))
        ref = loud[n - bar - int(lag):n - int(lag)].mean()
        if ref > 1e-6:
            sm = np.convolve(loud[n - int(lag) - w:], np.ones(w) / w, mode="valid")
            quiet = np.nonzero(sm < 0.3 * ref)[0]
            if len(quiet):
                out["gap"] = True
                out["gap_at"] = float(self._t_last - (len(sm) - 1 - quiet[0]) / FPS - w / FPS)
        strong = np.nonzero(kf > 0.4 * max(self._kref, KICK_FLOOR))[0]
        if len(strong):
            out["last_kick"] = float(self._t_last - (len(kf) - 1 - strong[-1]) / FPS)
        return out

    def bass_share(self) -> float:
        tot = sum(self._pow)
        return sum(self._low) / tot if tot > 1e-12 else 0.0

    def energy(self, bpm: float) -> float:
        def norm(v, lo, hi):
            return max(0.0, min(1.0, (v - lo) / (hi - lo)))
        return BASS_W * norm(self.bass_share(), BASS_SOFT, BASS_HARD) + (1 - BASS_W) * norm(bpm, BPM_SOFT, BPM_HARD)


# ---- the PC's own output -----------------------------------------------------------------------------------------

class MusicListener:
    """Records what the PC is playing (WASAPI loopback via PyAudioWPatch: the loudest output, re-picked when it goes
    quiet) and keeps an up-to-date Clock in .clock. start()/stop() from the arm agent while dance mode is on.

    Callbacks, not blocking reads: Windows sends nothing at all from an output that is silent, so a read would wait
    forever; here silence is simply no data. (`soundcard` crashed on every device with Python 3.13 + cffi 2.0.)"""

    PICK_S = 0.4           # how long every output is listened to when choosing the one that is playing
    REPICK_S = 6.0         # quiet this long: look for another output that is playing
    EVERY_S = 0.25         # how often the tempo and phase are re-estimated

    def __init__(self, log=lambda *a: None):
        self.log = log
        self.clock: Clock | None = None
        self.device = ""
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._bt: BeatTracker | None = None
        self._bt_lock: threading.Lock | None = None

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="cyph-beat", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()
        self.clock = None
        self._bt = None

    def bands(self) -> list | None:
        """The music's spectrum for the visualizer (BeatTracker.bands), or None when nothing is playing."""
        bt, lock = self._bt, self._bt_lock
        if bt is None or lock is None or self.clock is None:
            return None
        with lock:
            return bt.bands()

    @staticmethod
    def _open(pa, p, dev, sink):
        ch = max(1, int(dev["maxInputChannels"]))
        rate = int(dev["defaultSampleRate"])

        def cb(data, n, info, status):
            a = np.frombuffer(data, np.float32).reshape(-1, ch).mean(axis=1)
            sink(a, rate, time.monotonic())
            return (None, pa.paContinue)
        return p.open(format=pa.paFloat32, channels=ch, rate=rate, input=True, input_device_index=dev["index"],
                      frames_per_buffer=rate // 50, stream_callback=cb)

    def _pick(self, pa, p):
        """The loopback with the most sound over PICK_S, or None when nothing is playing."""
        energy, streams = {}, []
        for dev in p.get_loopback_device_info_generator():
            key = dev["index"]
            energy[key] = [dev, 0.0, 0]

            def sink(a, rate, t, key=key):
                e = energy[key]
                e[1] += float(np.sum(a * a))
                e[2] += len(a)
            try:
                streams.append(self._open(pa, p, dev, sink))
            except Exception:
                continue
        self._stop.wait(self.PICK_S)
        for st in streams:
            try:
                st.stop_stream()
                st.close()
            except Exception:
                pass
        best = max(energy.values(), key=lambda e: (e[1] / e[2]) if e[2] else 0.0, default=None)
        if best is None or not best[2] or math.sqrt(best[1] / best[2]) < SILENT_RMS:
            return None
        return best[0]

    def _run(self):
        try:
            import pyaudiowpatch as pa
        except Exception as e:
            self.log("warn", f"dance: cannot hear the PC's music ({type(e).__name__}: {e}); using the built-in beat")
            return
        p = pa.PyAudio()
        try:
            while not self._stop.is_set():
                dev = self._pick(pa, p)
                if dev is None:
                    self.clock = None
                    self._stop.wait(1.0)
                    continue
                name = dev["name"].replace(" [Loopback]", "")
                if name != self.device:
                    self.device = name
                    self.log("info", f"dance: listening to {name}")
                bt, lock = BeatTracker(), threading.Lock()
                self._bt, self._bt_lock = bt, lock
                last = [time.monotonic()]

                def sink(a, rate, t):
                    step = max(1, int(round(rate / SR)))          # 48 kHz -> 12 kHz (44.1 kHz -> ~11 kHz: close enough)
                    a = a[: len(a) // step * step].reshape(-1, step).mean(axis=1)
                    with lock:
                        bt.feed(a, t)
                    last[0] = t
                try:
                    st = self._open(pa, p, dev, sink)
                except Exception as e:
                    self.log("warn", f"dance: cannot open {name} ({type(e).__name__}); looking again")
                    self._stop.wait(1.0)
                    continue
                quiet_since = None
                try:
                    while not self._stop.is_set():
                        self._stop.wait(self.EVERY_S)
                        now = time.monotonic()
                        with lock:
                            c = bt.estimate() if now - last[0] < 0.5 else None    # no data = this output went silent
                        self.clock = c if (c is not None and c.playing) else None
                        if self.clock is not None:
                            quiet_since = None
                        elif quiet_since is None:
                            quiet_since = now
                        elif now - quiet_since > self.REPICK_S:
                            break                                  # quiet here: is another output playing?
                finally:
                    try:
                        st.stop_stream()
                        st.close()
                    except Exception:
                        pass
        finally:
            p.terminate()
            self.clock = None
