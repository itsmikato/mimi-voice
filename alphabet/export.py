"""Turns the labelled frames into what the three prototype pages need (web/data/).

  tokens.json   every layer-1 token heard often enough: how often, its top sounds, its sound
                classes, a 2-D position (tokens that sound alike sit together) and where its
                clips are in the audio sprites
  sprites/*.m4a short real clips (320 ms around the token) from different LibriSpeech speakers,
                packed into a few long files
  sentences.json + sentences/*.m4a  a dozen short sentences with their per-frame tokens and
                sounds (layer 1 and, for contrast, layer 7)
  stats.json    how much each layer knows about the sounds (PNMI per layer)

Run after label.py:  ../.venv/bin/python export.py
"""
import json, subprocess, tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.io import wavfile
from scipy.signal import resample_poly
from sklearn.manifold import TSNE

HERE = Path(__file__).parent
DATA, WEB = HERE / "data", HERE / "web" / "data"
SR, FRAME = 16000, 1280                 # LibriSpeech rate, samples per 80 ms
MIN_COUNT, CLIPS, PER_SPRITE = 12, 4, 128
CLIP = 5120                             # 320 ms
SILENT_RMS = 0.005

# sound classes for colour; anything unknown falls back by its first character
CLASSES = ["vowel", "nasal", "stop", "fricative", "approximant", "silence"]
NASAL, STOP = set("mnŋɲɱ"), set("pbtdkɡgʔɾcɟq")
FRIC, APPROX = set("fvθðszʃʒhxçɣχʁɸβ"), set("lɹrwjɫɻʋɭʎɰ")
EXAMPLES = {  # English example words for the common sounds
    "p": "pen", "b": "bad", "t": "tea", "d": "did", "k": "cat", "ɡ": "get", "tʃ": "chin", "dʒ": "jam",
    "f": "fall", "v": "voice", "θ": "thin", "ð": "this", "s": "see", "z": "zoo", "ʃ": "she", "ʒ": "vision",
    "h": "how", "m": "man", "n": "no", "ŋ": "sing", "l": "leg", "ɹ": "red", "w": "wet", "j": "yes",
    "iː": "see", "i": "happy", "ɪ": "sit", "ɛ": "bed", "æ": "cat", "ɑː": "father", "ɒ": "hot", "ɔː": "law",
    "ʊ": "put", "uː": "too", "ʌ": "cup", "ɜː": "bird", "ə": "about", "ɚ": "letter", "eɪ": "day",
    "aɪ": "my", "ɔɪ": "boy", "aʊ": "now", "oʊ": "go", "ɐ": "about", "ᵻ": "roses", "ɾ": "butter",
    "ɪɹ": "near", "ɛɹ": "hair", "ʊɹ": "tour", "ɑːɹ": "car", "ɔːɹ": "more", "oːɹ": "more", "ɔ": "law",
    "u": "too", "o": "go", "e": "day", "a": "my", "ʔ": "uh-oh", "ɬ": "llan", "ɑ": "father",
}


def cls(p):
    if p in ("tʃ", "dʒ", "ts", "dz"): return "stop"
    c = p[0]
    return "nasal" if c in NASAL else "stop" if c in STOP else "fricative" if c in FRIC else "approximant" if c in APPROX else "vowel"


def pnmi(J):
    P = J / J.sum(); pt = P.sum(1, keepdims=True); pp = P.sum(0, keepdims=True); nz = P > 0
    return float((P[nz] * np.log(P[nz] / (pt @ pp)[nz])).sum() / -(pp[pp > 0] * np.log(pp[pp > 0])).sum())


def m4a(x, out):
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / "x.wav"
        wavfile.write(wav, 24000, (np.clip(resample_poly(x, 3, 2), -1, 1) * 32767).astype(np.int16))
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "64000", str(wav), str(out)], check=True)


def main():
    d = np.load(DATA / "frames.npz"); meta = json.loads((DATA / "phones.json").read_text())
    phones, files = meta["phones"], meta["files"]
    utt, frame, codes, rms = d["utt"], d["frame"], d["codes"], d["rms"]
    post = d["post"].astype(np.float32); post[:, :4] = 0
    w = post.sum(1); post /= np.maximum(w, 1e-9)[:, None]
    speech = rms > SILENT_RMS
    speaker = np.array([f.split("/")[-1].split("-")[0] for f in files])[utt]
    WEB.mkdir(parents=True, exist_ok=True); (WEB / "sprites").mkdir(exist_ok=True); (WEB / "sentences").mkdir(exist_ok=True)

    # ---- how much each layer knows (speech frames only) + shuffled baseline -------------------
    rng = np.random.default_rng(0); stats = []
    for k in range(codes.shape[1]):
        J = np.zeros((2048, post.shape[1])); np.add.at(J, codes[speech, k], post[speech] * w[speech, None])
        Jr = np.zeros_like(J); np.add.at(Jr, rng.permutation(codes[speech, k]), post[speech] * w[speech, None])
        stats.append({"layer": k + 1, "pnmi": round(pnmi(J), 3), "shuffled": round(pnmi(Jr), 3)})
        print(stats[-1], flush=True)

    # ---- per token profile (layer 1) ----------------------------------------------------------
    t1 = codes[:, 0]
    J = np.zeros((2048, post.shape[1])); np.add.at(J, t1[speech], post[speech] * w[speech, None])
    count = np.bincount(t1, minlength=2048); silent = np.bincount(t1[~speech], minlength=2048)
    pcls = np.array([CLASSES.index(cls(p)) if i >= 4 else 0 for i, p in enumerate(phones)])
    shown = np.flatnonzero(count >= MIN_COUNT)
    C = np.zeros((2048, len(CLASSES)))
    for c in range(5): C[:, c] = J[:, pcls == c].sum(1)
    C[:, :5] /= np.maximum(C[:, :5].sum(1, keepdims=True), 1e-9)
    sil = silent / np.maximum(count, 1); C[:, :5] *= (1 - sil)[:, None]; C[:, 5] = sil
    prof = J / np.maximum(J.sum(1, keepdims=True), 1e-9)

    # 2-D layout: tokens with similar sound profiles close together
    feat = np.sqrt(np.concatenate([prof[shown] * (1 - sil[shown, None]), sil[shown, None]], 1))
    xy = TSNE(2, perplexity=30, init="pca", random_state=0, metric="euclidean").fit_transform(feat)
    xy = (xy - xy.min(0)) / (xy.max(0) - xy.min(0))

    # clips: up to 4 occurrences from different speakers, the clearest ones first
    order = {}
    for t in shown:
        idx = np.flatnonzero(t1 == t)
        top = int(np.argmax(prof[t])) if J[t].sum() > 0 else None
        score = post[idx, top] * w[idx] if top is not None else -rms[idx]
        picked, seen = [], set()
        for i in idx[np.argsort(-score)]:
            if speaker[i] in seen: continue
            picked.append(int(i)); seen.add(speaker[i])
            if len(picked) == CLIPS: break
        order[int(t)] = picked

    audio_cache = {}
    def load(u):
        if u not in audio_cache:
            if len(audio_cache) > 64: audio_cache.clear()
            audio_cache[u] = sf.read(DATA / files[u], dtype="float32")[0]
        return audio_cache[u]
    fade = np.minimum(1, np.minimum(np.arange(CLIP), np.arange(CLIP)[::-1]) / 240)

    tokens = []
    for s0 in range(0, len(shown), PER_SPRITE):
        chunk, pieces, pos = shown[s0:s0 + PER_SPRITE], [], 0
        for t in chunk:
            clips = []
            for i in order[int(t)]:
                x = load(utt[i]); mid = frame[i] * FRAME + FRAME // 2
                a = max(0, mid - CLIP // 2); seg = np.zeros(CLIP, np.float32); part = x[a:a + CLIP]; seg[:len(part)] = part
                seg = seg / (np.abs(seg).max() + 1e-6) * 0.8 * fade
                pieces += [seg, np.zeros(SR // 10, np.float32)]
                clips.append([round(pos / SR, 3), str(speaker[i])]); pos += CLIP + SR // 10
            top = np.argsort(-J[t])[:4]; tot = J[t].sum()
            tokens.append({
                "id": int(t), "n": int(count[t]), "sprite": s0 // PER_SPRITE, "clips": clips,
                "x": round(float(xy[len(tokens), 0]), 4), "y": round(float(xy[len(tokens), 1]), 4),
                "top": [[phones[p], round(float(J[t, p] / tot), 3), EXAMPLES.get(phones[p], "")] for p in top if tot > 0 and J[t, p] > 0],
                "cls": [round(float(v), 3) for v in C[t]],
            })
        m4a(np.concatenate(pieces), WEB / "sprites" / f"{s0 // PER_SPRITE}.m4a")
        print(f"sprite {s0 // PER_SPRITE}: {len(chunk)} tokens", flush=True)
    (WEB / "tokens.json").write_text(json.dumps({"classes": CLASSES, "clipSeconds": CLIP / SR, "tokens": tokens}, ensure_ascii=False, separators=(",", ":")))

    # ---- a dozen short sentences from different speakers ----------------------------------------
    trans = {}
    for f in (DATA / "librispeech").glob("LibriSpeech/dev-clean/*/*/*.trans.txt"):
        for line in f.read_text().splitlines():
            k, text = line.split(" ", 1); trans[k] = text
    shown_set = set(int(t) for t in shown)
    lens = np.bincount(utt); sents, used = [], set()
    for u in rng.permutation(len(files)):
        spk = files[u].split("/")[-1].split("-")[0]
        if spk in used or not (3.0 <= lens[u] * 0.08 <= 6.5): continue
        used.add(spk); m = utt == u
        top = [phones[int(np.argmax(p))] if ww > 0.25 and r > SILENT_RMS else "" for p, ww, r in zip(post[m], w[m], rms[m])]
        m4a(load(u), WEB / "sentences" / f"{len(sents)}.m4a")
        sents.append({"speaker": spk, "text": trans[files[u].split("/")[-1][:-5]].capitalize(),
                      "l1": codes[m, 0].tolist(), "l7": codes[m, 6].tolist(), "sound": top,
                      "known": [int(t in shown_set) for t in codes[m, 0]]})
        if len(sents) == 12: break
    (WEB / "sentences.json").write_text(json.dumps(sents, ensure_ascii=False, separators=(",", ":")))
    (WEB / "stats.json").write_text(json.dumps({"hours": round(len(utt) * 0.08 / 3600, 2), "speakers": int(len(set(speaker))),
                                                "tokensUsed": int((count > 0).sum()), "tokensShown": int(len(shown)), "layers": stats}))
    print(f"{len(tokens)} tokens, {len(sents)} sentences")


if __name__ == "__main__":
    main()
