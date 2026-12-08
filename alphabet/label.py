"""Encode LibriSpeech dev-clean with Mimi and label every 80 ms frame with the speech sounds heard.

For each utterance:
  - Mimi tokens (first 8 layers) at 12.5 frames/s
  - phoneme posteriors from wav2vec2-lv-60-espeak-cv-ft (50 frames/s), averaged into Mimi's
    80 ms frames, with the CTC blank kept apart
  - loudness per frame (to tell silence apart)
Writes data/frames.npz (one row per Mimi frame, all utterances) and data/phones.json.

Run:  ../.venv/bin/python label.py [max_utterances]
"""
import json, sys, time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from scipy.signal import resample_poly
from transformers import Wav2Vec2ForCTC

sys.path.insert(0, str(Path(__file__).parent.parent))
import mimi_core as M

HERE = Path(__file__).parent
DATA = HERE / "data"
W2V = "facebook/wav2vec2-lv-60-espeak-cv-ft"
KEEP = 8  # Mimi layers stored


def main(limit=None):
    files = sorted((DATA / "librispeech").glob("LibriSpeech/dev-clean/*/*/*.flac"))[:limit]
    vocab = json.loads(Path(__import__("huggingface_hub").hf_hub_download(W2V, "vocab.json")).read_text())
    phones = [p for p, _ in sorted(vocab.items(), key=lambda kv: kv[1])]
    blank = vocab["<pad>"]
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    w2v = Wav2Vec2ForCTC.from_pretrained(W2V).to(dev).eval()

    rows = {"utt": [], "frame": [], "codes": [], "post": [], "blank": [], "rms": []}
    names, t0 = [], time.time()
    for u, f in enumerate(files):
        x, sr = sf.read(f, dtype="float32"); assert sr == 16000
        x24 = resample_poly(x, 3, 2).astype(np.float32)
        x24 = x24[: len(x24) // 1920 * 1920]
        codes = M.encode(x24)[:KEEP]                                     # [8, T]
        T = codes.shape[1]
        with torch.no_grad():
            xi = torch.tensor((x - x.mean()) / (x.std() + 1e-7))[None].to(dev)
            p = w2v(xi).logits.softmax(-1)[0].float().cpu().numpy()      # [~50/s, V]
        n = min(T * 4, len(p) // 4 * 4)
        p = p[:n].reshape(-1, 4, p.shape[1]).mean(1)                     # → 80 ms frames
        T = min(T, len(p))
        rms = np.sqrt((x[: T * 1280].reshape(T, 1280) ** 2).mean(1))
        rows["utt"] += [u] * T; rows["frame"] += list(range(T))
        rows["codes"].append(codes[:, :T].T); rows["post"].append(p[:T].astype(np.float16))
        rows["blank"].append(p[:T, blank]); rows["rms"].append(rms)
        names.append(str(f.relative_to(DATA)))
        if u % 100 == 0: print(f"{u}/{len(files)}  {time.time() - t0:.0f}s", flush=True)

    np.savez_compressed(DATA / "frames.npz", utt=np.array(rows["utt"]), frame=np.array(rows["frame"]),
                        codes=np.concatenate(rows["codes"]), post=np.concatenate(rows["post"]),
                        blank=np.concatenate(rows["blank"]), rms=np.concatenate(rows["rms"]))
    (DATA / "phones.json").write_text(json.dumps({"phones": phones, "blank": blank, "files": names}))
    print(f"done: {len(rows['utt'])} frames from {len(files)} utterances in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else None)
