"""First test for the token alphabet idea: does Mimi's first layer encode *what is said* rather
than *who says it*?

The same sentences are spoken by a dozen macOS voices. Every recording is encoded with Mimi;
two recordings are lined up in time (dynamic time warping on the full 32-layer latent, so no
layer is favoured), and for each layer we count how often the aligned frames got the very
same token. Same sentence / different voice is compared with different sentence pairs as the
baseline. If layer 1 is a "meaning" layer, it should agree far more often for the same words.

Run:  ../.venv/bin/python voices_test.py
"""
import itertools, subprocess, sys, tempfile
from pathlib import Path

import numpy as np
import torch
from scipy.io import wavfile

sys.path.insert(0, str(Path(__file__).parent.parent))
import mimi_core as M

VOICES = ["Daniel", "Karen", "Moira", "Eddy (English (US))", "Flo (English (UK))", "Grandma (English (US))",
          "Grandpa (English (UK))", "Reed (English (US))", "Fred", "Kathy", "Ralph", "Aman"]
SENTENCES = [
    "The quick brown fox jumps over the lazy dog.",
    "She sells seashells by the seashore every summer.",
    "Hope is the thing with feathers that perches in the soul.",
    "A voice can be packed into a handful of numbers.",
    "Please call Stella and ask her to bring these things.",
    "My favourite colour is a very deep shade of blue.",
]
LAYERS_SHOWN = [0, 1, 2, 3, 4, 5, 6, 7, 15, 31]


def speak(voice, text):
    with tempfile.TemporaryDirectory() as d:
        aiff, wav = Path(d) / "a.aiff", Path(d) / "a.wav"
        subprocess.run(["say", "-v", voice, "-o", str(aiff), text], check=True)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@24000", "-c", "1", str(aiff), str(wav)], check=True)
        x = wavfile.read(wav)[1].astype(np.float32) / 32768
    loud = np.flatnonzero(np.abs(x) > 0.01)               # trim silence at both ends
    x = x[max(0, loud[0] - 1200): loud[-1] + 1200]
    return x / (np.abs(x).max() + 1e-9) * 0.9


@torch.no_grad()
def vectors(codes):
    """per-layer codebook vectors in the decoder's space: [32, T, D]"""
    q = M.mimi().quantizer; c = torch.tensor(codes)[None]
    out = [q.rvq_first.decode(c[:, :1])[0]]
    for k in range(1, M.LAYERS):
        out.append(q.rvq_rest.output_proj(q.rvq_rest.vq.layers[k - 1].decode(c[:, k]))[0])
    return torch.stack(out).transpose(1, 2).numpy()


def dtw(a, b):
    """path of index pairs aligning two [T, D] sequences (cosine distance)"""
    a = a / np.linalg.norm(a, axis=1, keepdims=True); b = b / np.linalg.norm(b, axis=1, keepdims=True)
    C = 1 - a @ b.T; n, m = C.shape
    D = np.full((n + 1, m + 1), np.inf); D[0, 0] = 0
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            D[i, j] = C[i - 1, j - 1] + min(D[i - 1, j], D[i, j - 1], D[i - 1, j - 1])
    i, j, path = n, m, []
    while i > 0 and j > 0:
        path.append((i - 1, j - 1))
        k = np.argmin([D[i - 1, j - 1], D[i - 1, j], D[i, j - 1]])
        i, j = (i - 1, j - 1) if k == 0 else (i - 1, j) if k == 1 else (i, j - 1)
    return path[::-1]


def main():
    recs = {}
    for s, text in enumerate(SENTENCES):
        for v in VOICES:
            codes = M.encode(speak(v, text))
            recs[(s, v)] = (codes, vectors(codes).sum(0))   # tokens, full latent for alignment
        print(f"sentence {s + 1}/{len(SENTENCES)} encoded", flush=True)

    def agree(r1, r2):
        (c1, f1), (c2, f2) = recs[r1], recs[r2]
        path = dtw(f1, f2)
        return np.array([[c1[k, i] == c2[k, j] for i, j in path] for k in range(M.LAYERS)]).mean(1)

    same = [agree((s, v1), (s, v2)) for s in range(len(SENTENCES)) for v1, v2 in itertools.combinations(VOICES, 2)]
    rng = np.random.default_rng(0); keys = list(recs); diff = []
    while len(diff) < len(same):
        a, b = rng.choice(len(keys), 2, replace=False); (s1, v1), (s2, v2) = keys[a], keys[b]
        if s1 != s2 and v1 != v2: diff.append(agree(keys[a], keys[b]))
    same, diff = np.mean(same, 0), np.mean(diff, 0)

    print("\nshare of aligned 80 ms frames with the identical token")
    print(f"{'layer':>6} {'same words':>11} {'other words':>12} {'ratio':>6}")
    for k in LAYERS_SHOWN:
        print(f"{k + 1:>6} {same[k] * 100:>10.1f}% {diff[k] * 100:>11.1f}% {same[k] / max(diff[k], 1e-9):>6.1f}")


if __name__ == "__main__":
    main()
