"""Data for "A voice, painted": the same sentences spoken by a dozen macOS voices, encoded with Mimi.

For every recording we keep the 32 rows of tokens, a time warp onto one reference voice (so the
same words sit at the same place on every canvas) and decoded mixes for the fader stops. For every
layer we keep where each of its 2,048 entries lies in that layer's own space (the first four main
axes, ranked to 0..1): the page draws a token's mark from those numbers, so tokens that sound alike
look alike, and the same token always looks the same.

Run:  ../.venv/bin/python build.py
"""
import json, subprocess, sys, tempfile
from pathlib import Path

import numpy as np
import torch
from scipy.io import wavfile

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE.parent / "alphabet"))
import mimi_core as M
from voices_test import vectors, dtw
from voices import VOICES, SENTENCES, speak             # Pocket TTS voices (painting/voices.py)

OUT = HERE.parent / "paint" / "data"
STOPS = [1, 2, 4, 8, 16, 32]          # fader stops with sound: layers 1..n
REF = 0                               # reference voice for the time warp


@torch.no_grad()
def axes():
    """[32, 2048, 4] uint8: each entry's place on the first four main axes of its layer"""
    q = M.mimi().quantizer; out = []
    for k in range(M.LAYERS):
        layer = q.rvq_first.vq.layers[0] if k == 0 else q.rvq_rest.vq.layers[k - 1]
        v = layer.decode(torch.arange(2048)[None])[0].T.numpy()
        v = v - v.mean(0)
        pcs = np.linalg.svd(v, full_matrices=False)[2][:4]
        s = v @ pcs.T                                                    # [2048, 4]
        r = np.argsort(np.argsort(s, axis=0), axis=0) / 2047             # ranks → even spread
        out.append(np.round(r * 255).astype(np.uint8))
    return np.stack(out)


def m4a(x, out):
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / "a.wav"
        wavfile.write(wav, M.SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "48000", str(wav), str(out)], check=True)


def main():
    (OUT / "audio").mkdir(parents=True, exist_ok=True)
    axes().tofile(OUT / "axes.bin")
    recs = []
    for s, text in enumerate(SENTENCES):
        ref = None
        for v, voice in enumerate(VOICES):
            x = speak(v, s)
            codes = M.encode(x)
            lat = vectors(codes).sum(0)
            if v == REF:
                ref, warp = lat, np.arange(codes.shape[1], dtype=float)
            else:                                        # mean reference frame each frame lines up with
                path = dtw(lat, ref); warp = np.zeros(codes.shape[1]); cnt = np.zeros(codes.shape[1])
                for i, j in path: warp[i] += j; cnt[i] += 1
                warp /= cnt
            name = f"{s}-{v}"
            m4a(x, OUT / "audio" / f"{name}-orig.m4a")
            for n in STOPS:
                y = M.decode(codes, range(n)); y = y / (np.abs(y).max() + 1e-9) * 0.9
                m4a(y, OUT / "audio" / f"{name}-{n}.m4a")
            recs.append({"s": s, "v": v, "frames": int(codes.shape[1]), "warp": np.round(warp, 2).tolist(),
                         "codes": codes.tolist()})
            print(f"sentence {s + 1} voice {voice}", flush=True)
        refT = next(r["frames"] for r in recs if r["s"] == s and r["v"] == REF)
        for r in recs:
            if r["s"] == s: r["refFrames"] = refT
    voices = list(VOICES)
    json.dump({"voices": voices, "sentences": SENTENCES, "stops": STOPS, "recordings": recs},
              open(OUT / "data.json", "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
