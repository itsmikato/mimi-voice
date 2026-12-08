"""Paint colours for "A voice, painted" (run after build.py).

Also stored: the size of every sketch layer's correction (for the Strips drawing).

The sketch (layers 2–32) is a point that every layer moves a little. We look at it along the three
directions in which these twelve voices differ most (linear discriminant analysis on the full
sketch), and colour every dab of layer k by where the sketch of layers 2..k sits on them. So the
first wash is a rough guess of the voice's colour and the finer layers settle it.

Also measured, on sentences the fit never saw: from one 80 ms moment, how often the closest voice
is the right one, for the caption alone and for the sketch up to each layer.

Run:  ../.venv/bin/python color.py
"""
import json, sys, warnings
from pathlib import Path

import numpy as np
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis as LDA

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE.parent / "alphabet"))
from voices_test import vectors
warnings.filterwarnings("ignore")

F = HERE.parent / "paint" / "data" / "data.json"


def main():
    D = json.load(open(F))
    R = [(r, vectors(np.array(r["codes"]))) for r in D["recordings"]]
    cums = [np.cumsum(vec[1:], 0) for _, vec in R]          # [31, T, dim]: sketch after layers 2..k
    y = np.concatenate([np.full(r["frames"], r["v"]) for r, _ in R])

    # colours: one fit on every sentence, sketch with all 31 layers
    lda = LDA(n_components=3).fit(np.concatenate([c[-1] for c in cums]), y)
    full = lda.transform(np.concatenate([c[-1] for c in cums]))
    lo, hi = np.percentile(full, 2, 0), np.percentile(full, 98, 0)
    for (r, _), c in zip(R, cums):
        z = lda.transform(c.reshape(-1, c.shape[-1])).reshape(31, r["frames"], 3)
        z = np.clip((z - lo) / (hi - lo), 0, 1)
        r["paint"] = np.round(z * 255).astype(int).tolist()  # [31][T][3]

    # how big each sketch layer's correction is (length of its vector), as a share of a full strip:
    # 1.0 = the 98th percentile of a moment's whole sketch
    mags = [np.linalg.norm(vec[1:], axis=2) for _, vec in R]                  # [31, T]
    full = np.percentile(np.concatenate([m.sum(0) for m in mags]), 98)
    for (r, _), m in zip(R, mags): r["mag"] = np.round(m / full * 1000).astype(int).tolist()
    D["magMedian"] = np.round(np.median(np.concatenate(mags, 1), 1), 2).tolist()

    # who is speaking, from one moment, on unseen sentences (two folds of three sentences)
    def acc(feat):
        hits = n = 0
        for test in ({0, 1, 2}, {3, 4, 5}):
            tr = [i for i, (r, _) in enumerate(R) if r["s"] not in test]
            te = [i for i, (r, _) in enumerate(R) if r["s"] in test]
            m = LDA().fit(np.concatenate([feat(i) for i in tr]), np.concatenate([np.full(R[i][0]["frames"], R[i][0]["v"]) for i in tr]))
            yt = np.concatenate([np.full(R[i][0]["frames"], R[i][0]["v"]) for i in te])
            hits += (m.predict(np.concatenate([feat(i) for i in te])) == yt).sum(); n += len(yt)
        return round(hits / n, 3)
    D["voiceAcc"] = {"ink": acc(lambda i: R[i][1][0]),
                     "paint": [acc(lambda i, k=k: cums[i][k]) for k in range(31)]}   # sketch to layer k+2
    D["chance"] = round(1 / len(D["voices"]), 3)
    print("ink", D["voiceAcc"]["ink"], "paint", D["voiceAcc"]["paint"][::5], D["voiceAcc"]["paint"][-1])
    json.dump(D, open(F, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
