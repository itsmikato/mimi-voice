"""How much does each Mimi layer know about the speech sounds? And what does each layer-1 token sound like?

Reads data/frames.npz from label.py. Speech sounds come as soft labels (phoneme posteriors);
frames that are mostly CTC blank still count, weighted by how much non-blank mass they carry.

Prints, per layer, the phone-normalised mutual information (PNMI: 0 = tokens say nothing about
the sound, 1 = the token fully determines it) and the average purity (share of the token's most
common sound), plus a shuffled baseline. Then lists sample tokens of layer 1 with their sounds.
"""
import json
from pathlib import Path

import numpy as np

DATA = Path(__file__).parent / "data"


def joint(tokens, post, w):
    """soft counts [2048, phones]"""
    J = np.zeros((2048, post.shape[1]))
    np.add.at(J, tokens, post * w[:, None])
    return J


def pnmi(J):
    P = J / J.sum(); pt = P.sum(1, keepdims=True); pp = P.sum(0, keepdims=True)
    nz = P > 0
    mi = (P[nz] * np.log(P[nz] / (pt @ pp)[nz])).sum()
    hp = -(pp[pp > 0] * np.log(pp[pp > 0])).sum()
    return mi / hp


def purity(J):
    n = J.sum(1); m = n > 0
    return (J[m].max(1)).sum() / n[m].sum()


def main():
    d = np.load(DATA / "frames.npz"); meta = json.loads((DATA / "phones.json").read_text())
    phones = meta["phones"]; blank = meta["blank"]
    post = d["post"].astype(np.float32); codes = d["codes"]; utt = d["utt"]; rms = d["rms"]
    post[:, [0, 1, 2, 3]] = 0                       # special tokens (incl. blank) out
    w = post.sum(1); post = post / np.maximum(w, 1e-9)[:, None]
    speech = rms > 0.005
    print(f"{len(utt)} frames ({len(utt) * 0.08 / 3600:.2f} h), speech frames {speech.mean() * 100:.0f}%\n")

    def shifted(k, s):  # token of frame t+s within the same utterance
        idx = np.arange(len(utt)) + s
        ok = (idx >= 0) & (idx < len(utt)); ok[ok] &= utt[idx[ok]] == utt[ok]
        return idx, ok

    print("layer 1, token shifted against the sound labels (finds Mimi's delay):")
    best = (0, -1)
    for s in range(-2, 4):
        idx, ok = shifted(0, s); m = ok & speech
        v = pnmi(joint(codes[idx[m], 0], post[m], w[m])); print(f"  shift {s:+d} frames: PNMI {v:.3f}")
        best = max(best, (v, s))
    s = best[1]; idx, ok = shifted(0, s); m = ok & speech
    print(f"\nusing shift {s:+d}\n{'layer':>6} {'PNMI':>6} {'purity':>7}   shuffled PNMI")
    rng = np.random.default_rng(0)
    for k in range(codes.shape[1]):
        J = joint(codes[idx[m], k], post[m], w[m])
        Jr = joint(rng.permutation(codes[idx[m], k]), post[m], w[m])
        print(f"{k + 1:>6} {pnmi(J):>6.3f} {purity(J) * 100:>6.1f}%   {pnmi(Jr):.3f}")

    J = joint(codes[idx[m], 0], post[m], w[m]); n = J.sum(1)
    used = (n > 0).sum(); print(f"\nlayer 1: {used} of 2048 tokens used in speech")
    order = np.argsort(-n)
    print("most frequent layer-1 tokens and their top sounds:")
    for t in order[:25]:
        top = np.argsort(-J[t])[:3]
        print(f"  #{t:<5} {int(n[t]):>6} frames   " + "  ".join(f"{phones[p]} {J[t, p] / n[t] * 100:.0f}%" for p in top))
    np.save(DATA / "token_phone.npy", J)
    (DATA / "shift.json").write_text(json.dumps({"shift": int(s)}))


if __name__ == "__main__":
    main()
