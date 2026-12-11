"""Your own voice for "A voice, painted": everything the painting page has for the twelve voices,
made for one new recording.

The painting's data (data.json) holds the twelve voices' tokens. From them we refit, exactly as
painting/color.py does, the three colour directions and a speaker guess, and we keep the
reference voice (Daniel) of each sentence for the time warp. A new recording then gets:
tokens, its warp onto Daniel, colours, correction sizes, the 32 decoded wave outlines (layers 1..n),
on demand the 31 sketch-only outlines (layers 2..n), distances, and which voice it is closest to.
"""
import base64, json, urllib.request, warnings
from pathlib import Path

import numpy as np, torch
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis as LDA

import mimi_core as M

warnings.filterwarnings("ignore")                  # sklearn's LDA warns on these vectors, as in painting/color.py

BINS = 12                                   # outline points per 80 ms moment, as painting/waves.py
DATA_URL = "https://itsmikato.github.io/mimi-desk/paint/data/data.json"


# ---------- the same helpers the painting was built with ----------
@torch.no_grad()
def vectors(codes):
    """per-layer codebook vectors in the decoder's space: [32, T, D] (alphabet/voices_test.py)"""
    q = M.mimi().quantizer; c = torch.tensor(codes)[None]
    out = [q.rvq_first.decode(c[:, :1])[0]]
    for k in range(1, M.LAYERS):
        out.append(q.rvq_rest.output_proj(q.rvq_rest.vq.layers[k - 1].decode(c[:, k]))[0])
    return torch.stack(out).transpose(1, 2).numpy()


def dtw(a, b):
    """path of index pairs aligning two [T, D] sequences (cosine distance) (alphabet/voices_test.py)"""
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


def mel_distance(a, b):
    """rough spectral distance in dB (log-magnitude STFT) (build.py)"""
    def spec(x):
        f = 1024; h = 256; w = np.hanning(f)
        frames = np.lib.stride_tricks.sliding_window_view(x, f)[::h] * w
        return 20 * np.log10(np.abs(np.fft.rfft(frames)) + 1e-4)
    n = min(len(a), len(b)); A, B = spec(a[:n]), spec(b[:n])
    return float(np.mean(np.abs(np.maximum(A, -80) - np.maximum(B, -80))))


def outline(y, frames):
    """the loudest sample in every 1/12 of a moment (painting/waves.py)"""
    y = np.abs(y[: frames * 1920]); y = np.pad(y, (0, frames * 1920 - len(y)))
    return y.reshape(frames * BINS, -1).max(1)


def clean(x):
    """trim silence at both ends and set the peak, as the twelve voices were (alphabet/voices_test.py)"""
    x = x / (np.abs(x).max() + 1e-9) * 0.9
    loud = np.flatnonzero(np.abs(x) > 0.01)
    if len(loud): x = x[max(0, loud[0] - 1200): loud[-1] + 1200]
    x = x / (np.abs(x).max() + 1e-9) * 0.9
    return x[: len(x) // 1920 * 1920].astype(np.float32)


@torch.no_grad()
def decode_many(codes, sets, batch=16):
    """decode the same tokens with several layer sets at once (same result as M.decode, faster)"""
    m = M.mimi(); q = m.quantizer; c = torch.tensor(codes)[None].long()
    P = torch.cat([q.rvq_first.decode(c[:, :1])] + [M._rest_one(q, c, k) for k in range(1, M.LAYERS)])  # [32, D, T]
    out = []
    for i in range(0, len(sets), batch):
        e = torch.stack([P[list(s)].sum(0) for s in sets[i: i + batch]])
        e = m._to_encoder_framerate(e)
        if m.decoder_transformer is not None: (e,) = m.decoder_transformer(e)
        out.extend(m.decoder(e)[:, 0].numpy())
    return out


# ---------- fitted once from the twelve voices ----------
class Painting:
    def __init__(self, data=None):
        D = data or json.loads(urllib.request.urlopen(DATA_URL, timeout=60).read())
        self.voices, self.sentences, self.scale = D["voices"], D["sentences"], D["waves"]["scale"]
        R = [(r, vectors(np.array(r["codes"]))) for r in D["recordings"]]
        cums = [np.cumsum(vec[1:], 0) for _, vec in R]
        y = np.concatenate([np.full(r["frames"], r["v"]) for r, _ in R])
        X = np.concatenate([c[-1] for c in cums])
        self.lda = LDA(n_components=3).fit(X, y)                       # colours (painting/color.py)
        full = self.lda.transform(X)
        self.lo, self.hi = np.percentile(full, 2, 0), np.percentile(full, 98, 0)
        mags = [np.linalg.norm(vec[1:], axis=2) for _, vec in R]       # correction sizes (painting/color.py)
        self.mag_full = np.percentile(np.concatenate([m.sum(0) for m in mags]), 98)
        self.guess = LDA().fit(X, y)                                   # who you sound like: the full sketch
        self.ref = {r["s"]: (r["frames"], vec.sum(0)) for r, vec in R if r["v"] == 0}

    def paint(self, x, s):
        """a new recording of sentence s (float32, 24 kHz mono); s a language code (LANGS): a sentence with no
        English reference, kept on its own time (no warp)"""
        x = clean(x); codes = M.encode(x); T = codes.shape[1]; vec = vectors(codes)
        if s in LANGS: refT, warp = T, np.arange(T, dtype=float)
        else:
            refT, ref = self.ref[s]
            warp = np.zeros(T); cnt = np.zeros(T)
            for i, j in dtw(vec.sum(0), ref): warp[i] += j; cnt[i] += 1
            warp /= cnt
        cum = np.cumsum(vec[1:], 0)
        z = self.lda.transform(cum.reshape(-1, cum.shape[-1])).reshape(31, T, 3)
        z = np.clip((z - self.lo) / (self.hi - self.lo), 0, 1)
        mag = np.linalg.norm(vec[1:], axis=2) / self.mag_full * 1000
        p = self.guess.predict_proba(cum[-1]).mean(0)                 # averaged over your moments
        ys = decode_many(codes, [range(k) for k in range(1, M.LAYERS + 1)])
        return x, codes, {
            "s": s, "frames": T, "refFrames": refT, "warp": np.round(warp, 2).tolist(), "codes": codes.tolist(),
            "paint": np.round(z * 255).astype(int).tolist(), "mag": np.round(mag).astype(int).tolist(),
            "waves": self.pack([outline(y, T) for y in ys]), "distance": [round(mel_distance(x, y), 2) for y in ys],
            "closest": [{"v": int(v), "p": round(float(p[i]), 3)} for i, v in
                        sorted(enumerate(self.guess.classes_), key=lambda t: -p[t[0]])[:3]],
        }

    def sketch(self, x, codes):
        """layers 2..n, the sketch without the caption"""
        ys = decode_many(codes, [range(1, k) for k in range(2, M.LAYERS + 1)])
        return {"sketch": self.pack([outline(y, codes.shape[1]) for y in ys]),
                "distance": [round(mel_distance(x, y), 2) for y in ys]}

    def pack(self, rows):
        q = np.clip(np.round(np.stack(rows) / self.scale * 255), 0, 255).astype(np.uint8)
        return base64.b64encode(q.ravel().tobytes()).decode()


# block 2 after the English sentence: the same voice in other languages (Pocket TTS model, fixed sentence);
# painting/languages.py makes the twelve voices' files from the same sentences
LANGS = {
    "fr": ("french", "Avec une poignée de nombres, ma voix sait aussi parler français."),
    "es": ("spanish", "Con un puñado de números, mi voz también sabe hablar español."),
}


class Cloner:
    """Kyutai's Pocket TTS, cloning a voice from a recording and reading one of the page's fixed sentences with it.
    Needs access to the gated model kyutai/pocket-tts (HF_TOKEN on the Space); without it, cloning stays off."""
    def __init__(self):
        try:
            from pocket_tts import TTSModel
            self.tts = TTSModel.load_model()
            self.ok = bool(getattr(self.tts, "has_voice_cloning", False))
            self.langs = {}
            for k, (name, _) in LANGS.items():
                try: self.langs[k] = TTSModel.load_model(language=name)
                except Exception as e: print("no", name, e, flush=True)
        except Exception as e:
            print("no cloning:", e, flush=True); self.tts, self.ok, self.langs = None, False, {}

    def say(self, x, text, seed=0, lang=None):
        torch.manual_seed(seed); m = self.langs[lang] if lang else self.tts
        state = m.get_state_for_audio_prompt(torch.tensor(x, dtype=torch.float32)[None])
        return m.generate_audio(state, text).numpy().astype(np.float32)


def audio(x, codes, key):
    """what the page plays: 'orig', 'n' = layers 1..n, 's<n>' = layers 2..n; set to the same peak as the files"""
    if key == "orig": return x
    y = M.decode(codes, range(1, int(key[1:])) if key[0] == "s" else range(int(key)))
    return y / (np.abs(y).max() + 1e-9) * 0.9
