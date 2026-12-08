"""The Mimi server behind "record your own voice" on itsmikato.github.io/mimi-desk/paint/.

Recordings are kept in memory for 30 minutes so the page can play them back, and never written to disk.

Run locally:  ../.venv/bin/python app.py   →  http://localhost:7860  (the page finds it on localhost)
On Hugging Face: a Docker Space (see Dockerfile and deploy.sh).
"""
import io, json, os, sys, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent))   # mimi_core.py: copied in on deploy, or the repo's
import numpy as np, torch
from scipy.io import wavfile
import mimi_core as M
import voice as V

def cpus():
    """CPUs this container may really use (os.cpu_count() reports the host's, which oversubscribes torch)"""
    try:
        q, p = open("/sys/fs/cgroup/cpu.max").read().split()
        if q != "max": return max(1, round(int(q) / int(p)))
    except Exception: pass
    return len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else (os.cpu_count() or 1)


THREADS = int(os.environ.get("THREADS", cpus()))
torch.set_num_threads(THREADS)
ORIGINS = {"https://itsmikato.github.io", "http://localhost:8798"}
KEEP, MAX_SECONDS, MAX_KEPT = 30 * 60, 10, 40
LOCK = threading.Lock()
KEPT = {}                    # id -> {"x", "codes", "t", "sketch"}
P = None                     # the fitted painting, ready once the model has loaded
C = None                     # Pocket TTS for cloning, if the gated model is available


def forget():
    now = time.time()
    for k in [k for k, v in KEPT.items() if now - v["t"] > KEEP]: KEPT.pop(k, None)
    while len(KEPT) > MAX_KEPT: KEPT.pop(min(KEPT, key=lambda k: KEPT[k]["t"]))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a): pass               # no request log: nothing about visitors is kept

    def head(self, code, kind, n):
        self.send_response(code); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(n))
        o = self.headers.get("Origin")
        if o in ORIGINS: self.send_header("Access-Control-Allow-Origin", o); self.send_header("Vary", "Origin")
        self.end_headers()

    def send(self, body, kind="application/json", code=200):
        if isinstance(body, (dict, list)): body = json.dumps(body, separators=(",", ":")).encode()
        self.head(code, kind, len(body)); self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        o = self.headers.get("Origin")
        if o in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", o); self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST"); self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path in ("/", "/api/ping"): return self.send({"ready": P is not None, "clone": bool(C and C.ok), "langs": sorted(C.langs) if C and C.ok else [], "threads": torch.get_num_threads(), "host": os.cpu_count()})
        rec = KEPT.get(q.get("id", ""))
        if u.path in ("/api/sketch", "/api/audio") and not rec: return self.send({"error": "gone"}, code=404)
        if u.path == "/api/sketch":
            if rec["codes"] is None: return self.send({"error": "key"}, code=400)
            with LOCK:
                if rec["sketch"] is None: rec["sketch"] = P.sketch(rec["x"], rec["codes"])
            return self.send(rec["sketch"])
        if u.path == "/api/audio":
            key = q.get("key", "")
            if not (key == "orig" or key.isdigit() or (key[:1] == "s" and key[1:].isdigit())): return self.send({"error": "key"}, code=400)
            if rec["codes"] is None and key != "orig": return self.send({"error": "key"}, code=400)   # a listen-only clone
            with LOCK: y = V.audio(rec["x"], rec["codes"], key)
            buf = io.BytesIO(); wavfile.write(buf, M.SR, (np.clip(y, -1, 1) * 32767).astype(np.int16))
            return self.send(buf.getvalue(), "audio/wav")
        self.send({"error": "not found"}, code=404)

    def do_POST(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/api/clone": return self.clone(q)
        if u.path != "/api/voice": return self.send({"error": "not found"}, code=404)
        if P is None: return self.send({"error": "starting"}, code=503)
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_SECONDS * M.SR * 4: return self.send({"error": "length"}, code=413)
        s = int(q.get("s", "0"))
        if not 0 <= s < len(P.sentences): return self.send({"error": "sentence"}, code=400)
        x = np.frombuffer(self.rfile.read(n), dtype=np.float32).copy()
        if not np.isfinite(x).all() or np.abs(x).max() < 0.005: return self.send({"error": "silent"}, code=422)
        with LOCK:
            x, codes, out = P.paint(x, s)
            forget(); out["id"] = uuid.uuid4().hex; KEPT[out["id"]] = {"x": x, "codes": codes, "t": time.time(), "sketch": None}
        self.send(out)


    def clone(self, q):
        """your voice, imitated by Pocket TTS reading one of the page's fixed sentences – never free text, and only
        from a recording made on the page (its id), so the demo can't be used to make anyone say anything"""
        rec = KEPT.get(q.get("id", ""))
        if not rec or rec.get("clone"): return self.send({"error": "gone"}, code=404)
        if not (C and C.ok): return self.send({"error": "no cloning"}, code=503)
        lang = q.get("lang") or None                       # another language: one fixed sentence, listen only
        if lang and lang not in C.langs: return self.send({"error": "language"}, code=400 if lang not in V.LANGS else 503)
        s = int(q.get("s", "0"))
        if not 0 <= s < len(P.sentences): return self.send({"error": "sentence"}, code=400)
        if lang and q.get("paint") != "0": return self.send({"error": "listen only"}, code=400)
        with LOCK:
            y = C.say(rec["x"], V.LANGS[lang][1] if lang else P.sentences[s], seed=s, lang=lang)
            if q.get("paint") == "0":                      # only to listen (at any layers): Mimi's numbers, no painting
                x = V.clean(y); forget(); i = uuid.uuid4().hex
                KEPT[i] = {"x": x, "codes": M.encode(x), "t": time.time(), "sketch": None, "clone": True}
                return self.send({"id": i, "s": s})
            x, codes, out = P.paint(y, s)
            forget(); out["id"] = uuid.uuid4().hex; KEPT[out["id"]] = {"x": x, "codes": codes, "t": time.time(), "sketch": None, "clone": True}
        self.send(out)


def warm():
    global P
    M.mimi(); data = None
    for f in (HERE / "data.json", HERE.parent / "paint" / "data" / "data.json"):   # the Space: its copy; the repo: the page's
        if f.exists(): data = json.loads(f.read_text()); break
    P = V.Painting(data); print("ready", flush=True)
    global C
    C = V.Cloner(); torch.set_num_threads(THREADS)   # importing pocket_tts sets torch to 1 thread
    print("cloning", "on" if C.ok else "off", flush=True)


if __name__ == "__main__":
    threading.Thread(target=warm, daemon=True).start()
    port = int(os.environ.get("PORT", 7860))
    print(f"Mimi voice server on :{port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
