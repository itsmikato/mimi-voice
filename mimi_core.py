"""Mimi helpers: encode audio to 32 layers of tokens, decode any subset of layers."""
import numpy as np, torch
from huggingface_hub import hf_hub_download
from moshi.models import loaders

torch.set_grad_enabled(False)
SR, LAYERS = 24000, 32
_mimi = None

def mimi():
    global _mimi
    if _mimi is None:
        _mimi = loaders.get_mimi(hf_hub_download(loaders.DEFAULT_REPO, loaders.MIMI_NAME), "cpu", num_codebooks=LAYERS)
    return _mimi

@torch.no_grad()
def encode(x: np.ndarray) -> np.ndarray:
    """mono float32 at 24 kHz -> int array [32, frames]"""
    return mimi().encode(torch.tensor(x, dtype=torch.float32)[None, None])[0].numpy()

@torch.no_grad()
def decode(codes: np.ndarray, layers) -> np.ndarray:
    """Decode using only the given layers (0 = the meaning layer). Others count as silent."""
    m = mimi(); q = m.quantizer; c = torch.tensor(codes)[None].long()
    layers = sorted(set(layers))
    emb = None
    for k in layers:
        part = q.rvq_first.decode(c[:, :1]) if k == 0 else _rest_one(q, c, k)
        emb = part if emb is None else emb + part
    if emb is None:
        return np.zeros(codes.shape[1] * 1920, np.float32)
    emb = m._to_encoder_framerate(emb)
    if m.decoder_transformer is not None:
        (emb,) = m.decoder_transformer(emb)
    return m.decoder(emb)[0, 0].numpy()

def _rest_one(q, c, k):
    # contribution of acoustic layer k alone: decode prefix k minus prefix k-1 of the rest-quantizer
    rvq = q.rvq_rest
    layer = rvq.vq.layers[k - 1]
    e = layer.decode(c[:, k])          # [B, D, T] in the quantizer's inner space
    return rvq.output_proj(e) if rvq.output_proj is not None else e

_tone = None

@torch.no_grad()
def tones(codes: np.ndarray) -> list:
    """0..1 per token: its place along the main axis of variation of its layer's dictionary,
    so tokens that sound alike get similar colours on the page."""
    global _tone
    if _tone is None:
        q = mimi().quantizer; table = []
        for k in range(LAYERS):
            rvq, layer = (q.rvq_first, q.rvq_first.vq.layers[0]) if k == 0 else (q.rvq_rest, q.rvq_rest.vq.layers[k - 1])
            v = layer.decode(torch.arange(2048)[None])[0].T.numpy()      # [2048, D]
            v = v - v.mean(0)
            pc = np.linalg.svd(v, full_matrices=False)[2][0]
            s = v @ pc
            if np.corrcoef(s, np.linalg.norm(v, axis=1))[0, 1] < 0: s = -s  # louder shapes → warmer end
            table.append(np.argsort(np.argsort(s)) / 2047)                     # rank → evenly spread colours
        _tone = np.array(table)
    return np.round(_tone[np.arange(LAYERS)[:, None], codes], 3).tolist()
