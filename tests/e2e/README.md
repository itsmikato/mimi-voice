# Browser tests

Real Chrome (playwright-core, `channel: "chrome"`), driving the pages like a visitor.

| Test | What it checks | Where it runs |
|---|---|---|
| `sample.mjs` | Sample voice through all six steps on desktop and phone size: the copy plays to its end (audio clock runs), automatic replays play once, ▶ Mimi's copy loops until stop, slider moves swap the layers mid-sentence, Original/copy buttons, leaving step 4 stops the loop, end card, no sideways scroll, no script errors. Part 2: diagram and chart text ≥ 9 px on a phone, no errors. | CI on every push, and locally |
| `record.mjs` | Your own voice as an iPhone records it: a -30 dB fake microphone, two takes in a row, first replay loud and unclipped, copy plays to its end, loop and slider with server decodes. | Locally before pushing audio or recording changes (needs the Mimi server, ~2 min) |
| `silent.mjs` | A silent take, then record again: back to the start with one record button and the reason, no empty recording or error card left on screen. | Locally, with `record.mjs` |

Run locally (the page must be served on :8798, e.g. the "mimi-desk" preview or `.venv/bin/python server.py`):

    cd tests/e2e && npm ci
    node sample.mjs
    ../../.venv/bin/python mic.py && node record.mjs && node silent.mjs          # SERVER=local to use space/app.py on :7860

`BASE=https://itsmikato.github.io/mimi-desk node sample.mjs` runs it against the live site.

Not covered: real iPhone sound (the iOS Simulator's audio clock doesn't run; check on the phone), Android, Firefox.
