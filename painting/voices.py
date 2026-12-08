"""Voices and sentences of "A voice, painted": twelve built-in English voices of Kyutai's Pocket TTS
(made by pocket_voices.py into painting/tts/). Six sentences: the page shows two, the held-out speaker
guess in color.py needs all six (two folds of three)."""
from pathlib import Path

import numpy as np
from scipy.io import wavfile

HERE = Path(__file__).parent
VOICES = ["Alba", "Marius", "Cosette", "Javert", "Anna", "Jean", "Fantine", "Charles", "Mary", "George", "Eve", "Paul"]
SENTENCES = [
    "The quick brown fox jumps over the lazy dog.",
    "She sells seashells by the seashore every summer.",
    "Hope is the thing with feathers that perches in the soul.",
    "A voice can be packed into a handful of numbers.",
    "Please call Stella and ask her to bring these things.",
    "My favourite colour is a very deep shade of blue.",
]


def wav_path(s, v):
    return HERE / "tts" / f"{s}-{v}.wav"


def speak(v, s):
    """voice v reading sentence s: 24 kHz float32, silence trimmed, peak 0.9 (as the macOS voices were)"""
    sr, x = wavfile.read(wav_path(s, v)); assert sr == 24000
    x = x.astype(np.float32)
    loud = np.flatnonzero(np.abs(x) > 0.01 * np.abs(x).max())
    x = x[max(0, loud[0] - 1200): loud[-1] + 1200]
    return x / (np.abs(x).max() + 1e-9) * 0.9
