---
title: Mimi voice
emoji: 🎙
colorFrom: indigo
colorTo: red
sdk: docker
app_port: 7860
pinned: false
short_description: Runs Kyutai's Mimi codec on a recorded voice
---

The server behind "record your own voice" on https://itsmikato.github.io/mimi-desk/paint/ – a page that shows
how Kyutai's Mimi codec writes down speech in 32 layers.

It takes a short recording, runs it through Mimi, and returns what the page draws: the decoded wave at
every number of layers, colours, the time alignment to a reference voice, and which of the page's twelve
voices it is closest to. Recordings are kept in memory for 30 minutes so the page can play them back,
and never written to disk. No request log.

The twelve voices' data (`data.json`) is a copy of the page's, used to fit the colours and the speaker guess.

Mimi by Kyutai (https://huggingface.co/kyutai/mimi), CC BY 4.0. Source: `space/` in the mimi-desk repo.
