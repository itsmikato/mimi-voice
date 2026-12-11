"""Step 5 of part 1 in colour: the twelve voices saying the French and Spanish sentences, painted like the English
ones (space/voice.py Painting.paint, on their own time – no English reference to warp onto).

Generates each sentence once (Pocket TTS, the same seeds as languages.py), then writes from that one take both
paint/data/audio/<lang>-<v>-<n>.m4a (Mimi's decode from layers 1..n) and paint/data/langs.json, which the page
loads on entering step 5: {lang: [recording for voice 0..11]} in the server's format (frames, warp, refFrames,
paint, mag, waves, distance).
Run:  ../.venv/bin/python lang_paint.py
"""
import json, sys
from pathlib import Path

import numpy as np, torch
from pocket_tts import TTSModel

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / "space")); sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE))
import mimi_core as M
import voice as V
from voices import VOICES, speak
from build import m4a, OUT, STOPS

P = V.Painting(json.loads((OUT / "data.json").read_text()))
out = {}
for lang, (name, text) in V.LANGS.items():
    tts = TTSModel.load_model(language=name); out[lang] = []
    for v, who in enumerate(VOICES):
        torch.manual_seed(2000 + v)
        state = tts.get_state_for_audio_prompt(torch.tensor(speak(v, 3))[None])
        x = V.clean(tts.generate_audio(state, text).numpy().astype(np.float32))
        x, codes, o = P.paint(x, lang)
        for n in STOPS:
            y = M.decode(codes, range(n)); m4a(y / (np.abs(y).max() + 1e-9) * 0.9, OUT / "audio" / f"{lang}-{v}-{n}.m4a")
        out[lang].append({k: o[k] for k in ("frames", "warp", "refFrames", "paint", "mag", "waves", "distance")})
        print(f"{lang} {who:8} {len(x) / M.SR:.1f} s, {o['frames']} moments", flush=True)
(OUT / "langs.json").write_text(json.dumps(out, separators=(",", ":")))
print("wrote", OUT / "langs.json", round((OUT / "langs.json").stat().st_size / 1e6, 2), "MB")
