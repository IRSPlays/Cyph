"""Make a song's dance map: every beat's exact time (live drummers drift, so a list, not one tempo), where the main
drop is, the groove (where in the bar the kicks and snares hit) and how hard it is. Dance mode's song mode
(Ctrl+Shift+D in the app) plays the song and the arm dances off this map instead of listening, so the drop lands
exactly.

  python -m cyph.song_map SONG.wav --name getdown --drop 17.65 [--lead 5] [--energy 0.55]

Writes cyph/songs/NAME.json (the arm agent reads it) and app/public/songs/NAME.json (the app). Needs librosa
(offline only: the agent and the app just read the JSON)."""
import argparse
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REFINE_S = 0.035        # each beat is moved onto the sharpest onset this close to it
DROP_BEAT = 64          # the drop's beat number on the arm's count (a multiple of the 8-beat phrase, and positive)


def analyse(path, drop_t, lead):
    import librosa
    y, sr = librosa.load(path, sr=22050, mono=True)
    _, beats = librosa.beat.beat_track(y=y, sr=sr, units="time", tightness=200)
    # librosa's grid is ~23 ms coarse: move each beat onto the low end's onset peak (5.8 ms), then smooth out jitter
    hop = 128
    lo = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop, fmax=200, n_mels=32)
    t = librosa.frames_to_time(np.arange(len(lo)), sr=sr, hop_length=hop)
    off = []
    for b in beats:
        m = np.where(np.abs(t - b) <= REFINE_S)[0]
        off.append(t[m[np.argmax(lo[m])]] - b if len(m) else 0.0)
    off = np.array(off)
    k = 9
    pad = np.pad(off, k // 2, mode="edge")
    smooth = np.array([np.median(pad[i:i + k]) for i in range(len(off))])
    beats = beats + smooth
    drop_i = int(np.argmin(np.abs(beats - drop_t)))
    # the groove after the drop: 16 slots a bar (bars start on the drop's beat), kicks = the low end, snaps = the highs
    S = np.abs(librosa.stft(y, n_fft=1024, hop_length=hop))
    f = librosa.fft_frequencies(sr=sr, n_fft=1024)
    flux = np.maximum(0, np.diff(np.log1p(S), axis=1, prepend=0))
    kick_env, snap_env = flux[(f > 30) & (f < 150)].sum(0), flux[(f > 2000) & (f < 9000)].sum(0)
    ts = librosa.frames_to_time(np.arange(S.shape[1]), sr=sr, hop_length=hop)
    kick, snap = np.zeros(16), np.zeros(16)
    for bar in range(16):
        i0 = drop_i + 4 * bar
        if i0 + 4 >= len(beats):
            break
        for s in range(16):
            bt = beats[i0 + s // 4] + (beats[i0 + s // 4 + 1] - beats[i0 + s // 4]) * (s % 4) / 4
            m = np.abs(ts - bt) <= 0.03
            kick[s] += kick_env[m].max()
            snap[s] += snap_env[m].max()
    kick, snap = kick / kick.max(), snap / snap.max()
    # how hard it is, as the live tracker would say it
    from .beat import SR, BeatTracker
    x = librosa.resample(y, orig_sr=sr, target_sr=SR) if sr != SR else y
    bt = BeatTracker()
    en, n = [], int(0.02 * SR)
    for i in range(int(drop_t * SR), min(len(x), int((drop_t + 40) * SR)), n):
        bt.feed(x[i:i + n].astype(np.float32), (i + n) / SR)
        if (i // n) % 25 == 0:
            c = bt.estimate()
            if c is not None and c.playing:
                en.append(c.energy)
    energy = float(np.median(en)) if en else 0.5
    ibi = np.diff(beats)
    return {"beats": [round(float(b), 4) for b in beats], "drop_index": drop_i, "drop": round(float(beats[drop_i]), 4),
            "drop_beat": DROP_BEAT, "start": round(max(0.0, float(beats[drop_i]) - lead), 3),
            "kick": [round(float(v), 2) for v in kick], "snap": [round(float(v), 2) for v in snap],
            "energy": round(energy, 2), "bpm": round(60.0 / float(np.median(ibi)), 2),
            "duration": round(len(y) / sr, 2)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("audio")
    ap.add_argument("--name", required=True)
    ap.add_argument("--drop", type=float, required=True, help="the main drop, in seconds (snapped to its beat)")
    ap.add_argument("--lead", type=float, default=5.0, help="start playing this many seconds before the drop")
    ap.add_argument("--file", help="the audio the app plays (default NAME.mp3)")
    ap.add_argument("--energy", type=float, help="how big the moves are, 0..1 (default: what the tracker hears)")
    a = ap.parse_args()
    m = analyse(a.audio, a.drop, a.lead)
    m["name"], m["file"] = a.name, a.file or a.name + ".mp3"
    if a.energy is not None:
        m["heard_energy"], m["energy"] = m["energy"], round(max(0.0, min(1.0, a.energy)), 2)
    outs = [os.path.join(HERE, "songs", a.name + ".json"),
            os.path.join(HERE, "..", "app", "public", "songs", a.name + ".json")]
    for p in outs:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(m, fh, separators=(",", ":"))
    print("%s: %d beats, %.2f BPM, drop at %.3f s (beat %d), start %.2f s, energy %.2f"
          % (a.name, len(m["beats"]), m["bpm"], m["drop"], m["drop_index"], m["start"], m["energy"]))
    print("kick", m["kick"])
    print("snap", m["snap"])


if __name__ == "__main__":
    main()
