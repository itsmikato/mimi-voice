"""Local run of the desk: serves the page and decodes any mix live, including your own recording.

Run:  .venv/bin/python server.py   →  http://localhost:8798
"""
import io, json, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import numpy as np
from scipy.io import wavfile
import mimi_core as M

HERE = Path(__file__).parent
CODES = {s["id"]: np.array(s["codes"]) for s in json.loads((HERE / "data.json").read_text())["sources"]}
LOCK = threading.Lock()
AUDIO = {}  # src -> original samples (for recordings)

def layers_for(key: str):
    kind, n = key[0], int(key[1:]) if key[1:] else 0
    return {"p": range(n), "n": range(1, n), "s": [n - 1]}[kind]

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw): super().__init__(*a, directory=str(HERE), **kw)
    def log_message(self, *a): pass

    def send(self, body: bytes, kind: str):
        self.send_response(200); self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/api/ping": return self.send(b"ok", "text/plain")
        if u.path == "/api/distance":  # the quality curve for a recording, asked for after it plays
            from build import mel_distance
            x, codes = AUDIO[q["src"]], CODES[q["src"]]
            with LOCK:
                d = [round(mel_distance(x, M.decode(codes, range(n))), 2) for n in range(1, M.LAYERS + 1)]
            return self.send(json.dumps(d).encode(), "application/json")
        if u.path == "/api/mix":
            src, key = q["src"], q["key"]
            if key == "orig" and src not in AUDIO:   # shipped sources: the pre-made original
                self.path = f"/mixes/{src}/orig.m4a"; return super().do_GET()
            with LOCK:
                y = AUDIO[src] if key == "orig" else M.decode(CODES[src], layers_for(key))
            buf = io.BytesIO(); wavfile.write(buf, M.SR, (np.clip(y, -1, 1) * 32767).astype(np.int16))
            return self.send(buf.getvalue(), "audio/wav")
        return super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path != "/api/encode": return self.send_error(404)
        x = np.frombuffer(self.rfile.read(int(self.headers["Content-Length"])), dtype=np.float32).copy()
        x = x[: len(x) // 1920 * 1920]
        x = x / max(1e-3, float(np.abs(x).max())) * 0.9
        with LOCK:
            codes = M.encode(x); CODES["you"] = codes; AUDIO["you"] = x
            tones = M.tones(codes)
        body = {"id": "you", "title": "Your voice", "note": "recorded just now, decoded live by Mimi",
                "start": 0, "duration": len(x) / M.SR, "codes": codes.tolist(), "tones": tones, "distance": None}
        self.send(json.dumps(body).encode(), "application/json")

if __name__ == "__main__":
    M.mimi(); M.tones(np.zeros((M.LAYERS, 1), int))  # load the model and the colour table up front
    print("Mimi desk on http://localhost:8798")
    ThreadingHTTPServer(("localhost", 8798), Handler).serve_forever()
