"""Fake microphone input for the recording test: a Pocket TTS voice (AI-generated, from painting/tts) saying the
first sentence, at 48 kHz 16-bit like a real mic, with silence around it so the page's auto-stop ends the take.
Writes .out/voice.wav (normal level), .out/quiet.wav (-30 dB, like an iPhone mic without auto gain) and
.out/silent.wav (a dead microphone) and .out/noisy.wav (a quiet take in a noisy room)."""
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

HERE = Path(__file__).parent
sr, x = wavfile.read(HERE.parents[1] / "painting" / "tts" / "0-0.wav")
x = x.astype(np.float32)
if np.abs(x).max() > 1.5: x /= 2 ** 31                       # int32 source
x = resample_poly(x, 48000, sr).astype(np.float32)
x = np.concatenate([np.zeros(48000 * 3 // 10), x / np.abs(x).max() * 0.8, np.zeros(48000 * 2)])
(HERE / ".out").mkdir(exist_ok=True)
for name, gain in (("voice", 1.0), ("quiet", 10 ** (-30 / 20))):
    wavfile.write(HERE / ".out" / f"{name}.wav", 48000, (np.clip(x * gain, -1, 1) * 32767).astype(np.int16))
rng = np.random.default_rng(0)                               # a room: low rumble + hiss, 30 dB under the voice, quiet mic
n = np.cumsum(rng.standard_normal(len(x))) * 0.002; n -= np.convolve(n, np.ones(4800) / 4800, "same"); n += rng.standard_normal(len(x)) * 0.01
n = n / np.sqrt((n ** 2).mean()) * 0.8 * 10 ** (-30 / 20)
wavfile.write(HERE / ".out" / "noisy.wav", 48000, (np.clip((x + n) * 10 ** (-24 / 20), -1, 1) * 32767).astype(np.int16))
wavfile.write(HERE / ".out" / "silent.wav", 48000, np.zeros(48000 * 4, dtype=np.int16))   # a dead microphone
print("wrote .out/voice.wav, .out/quiet.wav, .out/noisy.wav, .out/silent.wav")
