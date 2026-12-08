"""The sketch without the caption, for "A voice, painted" (run after waves.py).

For every recording, Mimi decodes layers 2–2, 2–3 … 2–32 – the sketch alone, with the caption (layer 1)
left out. Same outlines and distances as waves.py, on the same loudness scale, plus audio at the fader
stops so "Ink off" can be heard.

Output: paint/data/sketch.bin (uint8 outlines, 31 rows per recording), paint/data/audio/<s>-<v>-s<n>.m4a,
and "sketch" in data.json (offsets, distances).

Run:  ../.venv/bin/python sketch.py
"""
import importlib.util, json, sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE.parent / "alphabet"))
import mimi_core as M
from build import mel_distance                       # mimi-desk/build.py: the desk's spectral distance
from voices import VOICES, SENTENCES, speak             # Pocket TTS voices (painting/voices.py)


def local(name):                                     # this folder's build.py / waves.py (names clash with the desk's)
    spec = importlib.util.spec_from_file_location(f"painting_{name}", HERE / f"{name}.py")
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); return mod


PB, PW = local("build"), local("waves")
OUT = PW.OUT


def main():
    F = OUT / "data.json"; D = json.load(open(F))
    rows_all, full_all, dists, offsets, pos = [], [], [], [], 0
    for r in D["recordings"]:
        codes = np.array(r["codes"]); x = speak(r["v"], r["s"])
        full_all.append(PW.outline(M.decode(codes, range(32)), r["frames"]))   # for the shared scale
        rows, ds = [], []
        for k in range(2, M.LAYERS + 1):
            y = M.decode(codes, range(1, k))
            rows.append(PW.outline(y, r["frames"])); ds.append(round(mel_distance(x, y), 2))
            if k in D["stops"]:
                z = y / (np.abs(y).max() + 1e-9) * 0.9
                PB.m4a(z, OUT / "audio" / f"{r['s']}-{r['v']}-s{k}.m4a")
        rows_all.append(np.stack(rows)); dists.append(ds); offsets.append(pos); pos += rows[0].size * 31
        print(f"sentence {r['s'] + 1} voice {VOICES[r['v']]}: sketch 2 {ds[0]} dB → 2–32 {ds[-1]} dB", flush=True)
    scale = float(np.percentile(np.concatenate(full_all), 99.5))                  # same rule as waves.py
    np.concatenate([np.clip(np.round(o / scale * 255), 0, 255).astype(np.uint8).ravel() for o in rows_all]).tofile(OUT / "sketch.bin")
    D["sketch"] = {"offsets": offsets, "distance": dists}
    json.dump(D, open(F, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
