"""Model check of mimi_core: encoding, decoding any subset of layers, and that the published
tokens still match what the model gives today. Needs the venv and the Mimi weights
(downloaded once from Hugging Face), so it runs locally, not in CI.

Run:  .venv/bin/python tests/test_mimi_core.py      (about 10 s on a MacBook CPU)
"""
import json, sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import mimi_core as M
from build import mel_distance

CLIP = ROOT.parent / "pocket-voice" / "audio" / "en-100m.wav"   # the desk's "poem" source
FAILS = []


def check(ok, msg):
    print("PASS" if ok else "FAIL", msg)
    if not ok:
        FAILS.append(msg)


def main():
    sr, x = wavfile.read(CLIP)
    check(sr == M.SR, f"clip is {sr} Hz, Mimi wants {M.SR}")
    x = x.astype(np.float32) / 32768
    frames_expected = int(np.ceil(len(x) / 1920))           # 24000 / 12.5 samples a frame

    codes = M.encode(x)
    check(codes.shape == (32, frames_expected), f"tokens are {codes.shape}, expected (32, {frames_expected})")
    check(codes.min() >= 0 and codes.max() < 2048, f"tokens in 0..2047 (got {codes.min()}..{codes.max()})")
    check(np.array_equal(codes, M.encode(x)), "encoding the same clip twice gives the same tokens")

    # what the page shows must be what the model produces: compare with the published tokens
    pub = next(s for s in json.loads((ROOT / "data.json").read_text())["sources"] if s["id"] == "poem")
    pub = np.array(pub["codes"])
    n = min(pub.shape[1], codes.shape[1])
    agree = float(np.mean(pub[:, :n] == codes[:, :n]))
    check(pub.shape[0] == 32 and agree >= 0.99, f"published poem tokens match today's encoding ({agree:.1%} equal)")

    full = M.decode(codes, range(32))
    check(len(full) == codes.shape[1] * 1920 and np.isfinite(full).all(), "decoding all 32 layers gives finite audio of the right length")
    check(np.allclose(M.decode(codes, []), 0) and len(M.decode(codes, [])) == len(full), "no layers decode to silence of the same length")
    solo = M.decode(codes, [5])
    check(np.isfinite(solo).all() and np.abs(solo).max() > 1e-4, "a single acoustic layer alone decodes to sound")

    # the claim the desk makes: more layers, closer to the original
    d = {k: mel_distance(x, M.decode(codes, range(k))) for k in (1, 8, 32)}
    check(d[1] > d[8] > d[32], f"distance falls with more layers (1: {d[1]:.1f} dB, 8: {d[8]:.1f}, 32: {d[32]:.1f})")

    t = np.array(M.tones(codes))
    check(t.shape == codes.shape and t.min() >= 0 and t.max() <= 1, "tones have the tokens' shape and lie in 0..1")

    print(f"{len(FAILS)} failures")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
