"""Waves for "A voice, painted" (run after build.py and color.py).

For every recording, Mimi decodes layer 1 only, then layers 1–2, 1–3 … 1–32: 32 real waveforms, each
from scratch (the decoder is a neural network, so wave 1–3 is not wave 1–2 plus a bit). We keep each
waveform's outline – the loudest sample in every 1/12 of a moment (6.7 ms) – and how far its spectrum
still is from the real recording (dB, same measure as the desk).

Output: paint/data/waves.bin (uint8 outlines, recording by recording, layer prefix by prefix) and
"waves" in data.json: bins per moment, offsets, the shared loudness scale and the distances.

Run:  ../.venv/bin/python waves.py
"""
import json, sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE.parent / "alphabet"))
import mimi_core as M
from build import mel_distance
from voices import VOICES, SENTENCES, speak             # Pocket TTS voices (painting/voices.py)

OUT = HERE.parent / "paint" / "data"
BINS = 12                                   # outline points per 80 ms moment


def outline(y, frames):
    y = np.abs(y[: frames * 1920]); y = np.pad(y, (0, frames * 1920 - len(y)))
    return y.reshape(frames * BINS, -1).max(1)


def main():
    F = OUT / "data.json"; D = json.load(open(F))
    outs, dists, offsets, pos = [], [], [], 0
    for r in D["recordings"]:
        codes = np.array(r["codes"]); x = speak(r["v"], r["s"])
        rows, ds = [], []
        for k in range(1, M.LAYERS + 1):
            y = M.decode(codes, range(k))
            rows.append(outline(y, r["frames"])); ds.append(round(mel_distance(x, y), 2))
        outs.append(np.stack(rows)); dists.append(ds); offsets.append(pos); pos += rows[0].size * M.LAYERS
        print(f"sentence {r['s'] + 1} voice {VOICES[r['v']]}: 1 layer {ds[0]} dB → 32 layers {ds[-1]} dB", flush=True)
    scale = float(np.percentile(np.concatenate([o[-1] for o in outs]), 99.5))
    np.concatenate([np.clip(np.round(o / scale * 255), 0, 255).astype(np.uint8).ravel() for o in outs]).tofile(OUT / "waves.bin")
    D["waves"] = {"bins": BINS, "offsets": offsets, "distance": dists, "scale": scale}   # scale: for new recordings (space/)
    json.dump(D, open(F, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
