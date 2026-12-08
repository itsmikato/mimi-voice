"""The twelve voices of "A voice, painted", spoken by Kyutai's Pocket TTS (built-in English voices).

Writes painting/tts/<s>-<v>.wav (24 kHz mono) once; build.py, waves.py and sketch.py read those files,
so every step sees the same audio (Pocket TTS samples, so a second run would sound a little different).

Run with Homebrew's Pocket TTS Python:  /opt/homebrew/opt/pocket-tts/libexec/bin/python pocket_voices.py
"""
from pathlib import Path

import numpy as np, torch
from scipy.io import wavfile
from pocket_tts import TTSModel

from voices import VOICES, SENTENCES, wav_path

torch.manual_seed(0)
tts = TTSModel.load_model()
for v, name in enumerate(VOICES):
    state = tts.get_state_for_audio_prompt(name.lower())
    for s, text in enumerate(SENTENCES):
        out = wav_path(s, v)
        if out.exists(): continue
        out.parent.mkdir(exist_ok=True)
        torch.manual_seed(1000 * v + s)
        y = tts.generate_audio(state, text).numpy().astype(np.float32)
        wavfile.write(out, tts.sample_rate, y)
        print(f"{name:8} sentence {s + 1}: {len(y) / tts.sample_rate:.1f} s", flush=True)
