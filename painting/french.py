"""The twelve voices speaking French (block 2 of part 1): Pocket TTS's French model, cloning each voice from its
English recording (painting/tts/3-<v>.wav), so it is the same voice in another language.

Writes paint/data/audio/fr-<v>-<n>.m4a: Mimi's decode from layers 1..n, n in STOPS.
The sentence is FRENCH in space/voice.py, the same one the server reads for your clone.
Run:  ../.venv/bin/python french.py
"""
import sys
from pathlib import Path

import numpy as np, torch
from pocket_tts import TTSModel

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / "space")); sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE))
import mimi_core as M
from voices import VOICES, speak
from build import m4a, OUT, STOPS
from voice import FRENCH, clean

tts = TTSModel.load_model(language="french")
for v, name in enumerate(VOICES):
    torch.manual_seed(2000 + v)
    state = tts.get_state_for_audio_prompt(torch.tensor(speak(v, 3))[None])
    x = clean(tts.generate_audio(state, FRENCH).numpy().astype(np.float32))
    codes = M.encode(x)
    for n in STOPS:
        y = M.decode(codes, range(n)); m4a(y / (np.abs(y).max() + 1e-9) * 0.9, OUT / "audio" / f"fr-{v}-{n}.m4a")
    print(f"{name:8} {len(x) / M.SR:.1f} s", flush=True)
