"""The twelve voices in other languages (block 2 of part 1): Pocket TTS's model for each language in LANGS
(space/voice.py), cloning each voice from its English recording (painting/tts/3-<v>.wav), so it stays the same voice.

Writes paint/data/audio/<lang>-<v>-<n>.m4a: Mimi's decode from layers 1..n, n in STOPS. Skips files that exist.
Run:  ../.venv/bin/python languages.py [lang ...]      (default: all of LANGS)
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
from voice import LANGS, clean

for lang in sys.argv[1:] or LANGS:
    name, text = LANGS[lang]
    if all((OUT / "audio" / f"{lang}-{v}-32.m4a").exists() for v in range(len(VOICES))): continue
    tts = TTSModel.load_model(language=name)
    for v, voice in enumerate(VOICES):
        torch.manual_seed(2000 + v)
        state = tts.get_state_for_audio_prompt(torch.tensor(speak(v, 3))[None])
        x = clean(tts.generate_audio(state, text).numpy().astype(np.float32))
        codes = M.encode(x)
        for n in STOPS:
            y = M.decode(codes, range(n)); m4a(y / (np.abs(y).max() + 1e-9) * 0.9, OUT / "audio" / f"{lang}-{v}-{n}.m4a")
        print(f"{lang} {voice:8} {len(x) / M.SR:.1f} s", flush=True)
