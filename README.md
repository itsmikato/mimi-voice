# Mimi – How few numbers make your voice?

An interactive explainer for [Mimi](https://github.com/kyutai-labs/moshi), the neural audio codec inside
Kyutai's speech models, built around your own voice.

**Live:** https://itsmikato.github.io/mimi-desk/paint/ (part 1) · https://itsmikato.github.io/mimi-desk/ (part 2)

- **Part 1 (`paint/`):** record a sentence. Mimi writes it down as 12.5 moments a second, each up to 32 numbers
  (layers), and you slide from 32 layers down to 1 and hear when your voice disappears and only the words are
  left. The wave on screen is Mimi's real decode at every layer count. You can save the version you like as a
  WAV. Then Kyutai's Pocket TTS clones your voice from the recording and reads a fixed English sentence, then a
  French and a Spanish one with the same voice; both play at any number of Mimi layers. Without a microphone (or while the server wakes up), a built-in
  sample voice goes through the same steps from pre-made files.
- **Part 2 (`index.html`, `desk.js`):** a mixing desk for the 32 layers. Solo a layer, switch the caption
  (layer 1) off, and see what each layer costs in bits.

## How it works

| Where | What |
|---|---|
| `mimi_core.py` | Mimi helpers: encode audio to 32 layers of tokens, decode any subset of layers |
| `space/app.py`, `space/voice.py` | The server behind part 1 (Hugging Face Docker Space, CPU): takes a recording, returns its tokens, 32 decoded wave outlines, colours and a speaker guess; decodes any layer count on demand; clones with Pocket TTS. Recordings are kept in memory for 30 minutes and never written to disk. Cloning only reads the page's fixed sentences (English, and one each in French and Spanish), only from a recording made on the page |
| `paint/paint.js`, `paint/index.html` | Part 1 in the browser (Canvas, Web Audio, MediaRecorder); no framework, no build step |
| `painting/` | Builds part 1's data for the twelve built-in voices: `pocket_voices.py` (Pocket TTS audio) → `build.py` (tokens, decodes) → `color.py` (colours from the sketch layers, speaker guess) → `waves.py` (outline of every layers 1–n decode) → `sketch.py` (layers 2–n, caption off) → `languages.py` (the voices in French and Spanish) |
| `build.py`, `server.py`, `desk.js` | Part 2: pre-made mixes in `mixes/`, or live decoding with `server.py` |
| `alphabet/` | The analysis that started it: does layer 1 encode *what* is said rather than *who* says it? (speaker-independence of tokens, phone information per layer) |
| `tests/` | Data check for the desk and a Mimi encode/decode test (pre-push hook in `.githooks/`, CI in `.github/workflows/`) |

## Run it locally

```bash
python3.15 -m venv .venv
.venv/bin/pip install torch numpy scipy scikit-learn huggingface_hub safetensors einops sentencepiece pyyaml rich tqdm
.venv/bin/pip install --no-deps moshi==0.2.11
.venv/bin/python server.py                 # part 2 with live decoding → http://localhost:8798
cd space && ../.venv/bin/python app.py     # part 1's server → http://localhost:7860 (the page finds it on localhost)
```

Then open http://localhost:8798/paint/. Cloning needs `pip install pocket-tts==4.0.1` and access to the gated model
`kyutai/pocket-tts` (an `HF_TOKEN`); without it the rest works and the clone stays off. Deploy the server with
`space/deploy.sh`.

## Credits

Mimi and Pocket TTS by [Kyutai](https://kyutai.org) (Mimi weights CC BY 4.0). The built-in voices are Pocket TTS
voices and are AI-generated. The `alphabet/` clips are from [LibriSpeech](https://www.openslr.org/12) (CC BY 4.0). That layer 1 carries the words and the rest the voice is known
([SpeechTokenizer](https://arxiv.org/abs/2308.16692), [Moshi](https://arxiv.org/abs/2410.00037)); this page lets
you see and hear it with your own voice. Made by Michael Kittel; an independent study, not affiliated with Kyutai.

## Licence

The code is under the [MIT licence](LICENSE). Not covered by it: the fonts in `fonts/` (SIL Open Font Licence, files
alongside), Mimi's weights (CC BY 4.0, Kyutai), Pocket TTS (Kyutai's terms) and the LibriSpeech clips (CC BY 4.0).
