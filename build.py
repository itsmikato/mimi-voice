"""Encodes each source with Mimi and writes every mix the page can ask for.

Run:  .venv/bin/python build.py
Writes mixes/<src>/{orig,p<n>,n<n>,s<k>}.m4a and data.json (tokens + numbers) for index.html.
  p<n>  layers 1..n            (the fader)
  n<n>  layers 2..n            (same, without the meaning layer)
  s<k>  layer k alone          (solo)
"""
import json, subprocess, tempfile
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly
import mimi_core as M

HERE = Path(__file__).parent
PV = HERE.parent / "pocket-voice" / "audio"

SOURCES = [
    ("poem", "A poem", "Pocket TTS voice, English", PV / "en-100m.wav"),
    ("french", "En français", "Pocket TTS voice, French", PV / "fr.wav"),
]

def read(path: Path) -> np.ndarray:
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / "x.wav"
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@24000", "-c", "1", str(path), str(wav)], check=True)
        sr, x = wavfile.read(wav)
    assert sr == M.SR
    return x.astype(np.float32) / 32768

def write_m4a(x: np.ndarray, out: Path):
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / "x.wav"
        wavfile.write(wav, M.SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "64000", str(wav), str(out)], check=True)

def mel_distance(a, b):
    """rough spectral distance in dB (log-magnitude STFT), for the quality curve"""
    def spec(x):
        f = 1024; h = 256; w = np.hanning(f)
        frames = np.lib.stride_tricks.sliding_window_view(x, f)[::h] * w
        return 20 * np.log10(np.abs(np.fft.rfft(frames)) + 1e-4)
    n = min(len(a), len(b)); A, B = spec(a[:n]), spec(b[:n])
    return float(np.mean(np.abs(np.maximum(A, -80) - np.maximum(B, -80))))

def main():
    data = {"frameRate": 12.5, "layers": M.LAYERS, "codebook": 2048, "sources": []}
    for sid, title, note, path in SOURCES:
        x = read(path); start = 0.0
        x = x[: len(x) // 1920 * 1920]
        out = HERE / "mixes" / sid; out.mkdir(parents=True, exist_ok=True)
        codes = M.encode(x)
        write_m4a(x, out / "orig.m4a")
        dist = []
        for n in range(1, M.LAYERS + 1):
            y = M.decode(codes, range(n)); write_m4a(y, out / f"p{n}.m4a"); dist.append(round(mel_distance(x, y), 2))
            if n > 1: write_m4a(M.decode(codes, range(1, n)), out / f"n{n}.m4a")
        for k in range(M.LAYERS):
            write_m4a(M.decode(codes, [k]), out / f"s{k + 1}.m4a")
        data["sources"].append({"id": sid, "title": title, "note": note, "start": start,
                                "duration": len(x) / M.SR, "codes": codes.tolist(), "tones": M.tones(codes), "distance": dist})
        print(sid, codes.shape, dist[:4], "…", dist[-2:])
    (HERE / "data.json").write_text(json.dumps(data, separators=(",", ":")))


if __name__ == "__main__":
    main()
