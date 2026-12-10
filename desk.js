// Mimi mixing desk: the token score, a fader for the number of layers, the meaning switch,
// solo per row, and looping playback that switches mixes without a gap.
(async () => {
  const data = await (await fetch("data.json")).json();
  const L = data.layers, FPS = data.frameRate, BITS = Math.log2(data.codebook) * FPS; // 137.5 bit/s per layer
  const RAW = 24000 * 16;
  const PAL = [[236, 236, 240], [127, 230, 224], [94, 224, 255], [154, 135, 240], [255, 106, 213], [255, 62, 165]]; // quiet → loud shapes: Part 1's neon
  const INK = [[222, 222, 226], [10, 10, 10]];                 // layer 1, the caption: black, as in Part 1
  const SRC_COL = { poem: "#ff3ea5", french: "#5ee0ff", you: "#9a87f0" };
  const PLAY = '<svg viewBox="0 0 18 18"><path d="M5 3 L15 9 L5 15 Z" fill="#0a0a0a"/></svg>';
  const STOP = '<svg viewBox="0 0 18 18"><rect x="4" y="4" width="10" height="10" fill="#0a0a0a"/></svg>';

  // a local run (server.py) can record and decode live; the published page uses pre-decoded files
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const live = local && await fetch("api/ping").then((r) => r.ok).catch(() => false);

  const S = { src: data.sources[0], n: 8, meaning: true, solo: null, orig: false };
  const $ = (id) => document.getElementById(id);
  // touch screens: say "tap", not "click"
  if (matchMedia("(hover: none)").matches) $("soloHint").textContent = "tap a row to hear only that layer · tap again to go back";
  const score = $("score"), fader = $("fader");

  // ---------- sound ----------
  let ctx = null, cur = null, req = 0; const cache = new Map();
  const audio = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());
  const key = () => S.orig ? "orig" : S.solo != null ? `s${S.solo + 1}` : S.meaning ? `p${S.n}` : S.n > 1 ? `n${S.n}` : "silent";
  const url = (src, k) => live ? `api/mix?src=${src.id}&key=${k}` : `mixes/${src.id}/${k}.m4a`;
  function buffer(src, k) {
    const id = `${src.id}/${k}`;
    if (!cache.has(id)) {
      cache.set(id, k === "silent"
        ? Promise.resolve(audio().createBuffer(1, Math.round(src.duration * 24000), 24000))
        : fetch(url(src, k)).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
            .then((b) => audio().decodeAudioData(b))
            .catch((e) => { cache.delete(id); throw e; }));
    }
    return cache.get(id);
  }
  const position = () => cur ? ((audio().currentTime - cur.t0) % S.src.duration + S.src.duration) % S.src.duration : 0;

  async function start(at = 0) {
    const c = audio(); c.resume();
    const mine = ++req, want = `${S.src.id}/${key()}`, buf = await buffer(S.src, key());
    if (mine !== req || (cur && cur.id === want)) return; // a newer change won
    const pos = cur ? position() : at;
    const g = c.createGain(), s = c.createBufferSource();
    s.buffer = buf; s.loop = true; s.connect(g); g.connect(c.destination);
    const now = c.currentTime;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(1, now + 0.03);
    s.start(now, pos % buf.duration);
    if (cur) { cur.g.gain.setValueAtTime(1, now); cur.g.gain.linearRampToValueAtTime(0, now + 0.03); cur.s.stop(now + 0.05); }
    cur = { s, g, id: want, t0: now - pos };
    $("play").innerHTML = STOP; share();
  }
  function stop() {
    req++; if (!cur) return;
    cur.s.stop(); cur = null; $("play").innerHTML = PLAY; draw(); share();
  }
  const share = () => document.dispatchEvent(new CustomEvent("mimi:state", { detail: { n: S.n, meaning: S.meaning, solo: S.solo, orig: S.orig, playing: !!cur } }));
  const changed = () => { readout(); draw(); share(); if (cur) start(); };

  // ---------- sources ----------
  function sourceButtons() {
    $("sources").innerHTML = "";
    for (const src of data.sources) {
      const b = document.createElement("button");
      b.className = "pill" + (src === S.src ? " on" : ""); b.textContent = src.title;
      b.onclick = () => pick(src);
      $("sources").append(b);
    }
    $("src-note").textContent = S.src.note;
  }
  function pick(src) {
    if (src === S.src) return;
    const playing = !!cur; if (cur) { cur.s.stop(); cur = null; }
    S.src = src; sourceButtons(); prefetch(); changed();
    if (playing) start(0);
  }
  function prefetch() { // the fader positions, in the background
    const src = S.src; let k = 1;
    (function next() { if (k <= L && src === S.src) buffer(src, `p${k++}`).catch(() => {}).finally(next); })();
  }

  // ---------- the score ----------
  const G = { left: 92, right: 130, top: 8, bottom: 26 };
  const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  function color(tone, row = 1) {
    const P = row === 0 ? INK : PAL, t = tone * (P.length - 1), i = Math.floor(t);
    return lerp(P[i], P[Math.min(i + 1, P.length - 1)], t - i);
  }
  const active = (row) => S.orig ? true : S.solo != null ? row === S.solo : row < S.n && (row > 0 || S.meaning);
  let hover = null;

  function geometry() {
    const w = score.clientWidth, h = score.clientHeight;
    const gw = w - G.left - G.right, gh = h - G.top - G.bottom;
    return { w, h, gw, gh, rh: gh / L, cw: gw / S.src.codes[0].length };
  }
  function draw() {
    const dpr = devicePixelRatio || 1, { w, h, gw, gh, rh, cw } = geometry();
    score.width = w * dpr; score.height = h * dpr;
    const g = score.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
    const tones = S.src.tones, T = tones[0].length;
    for (let r = 0; r < L; r++) {
      const on = active(r), y = G.top + r * rh;
      for (let t = 0; t < T; t++) {
        const c = color(tones[r][t], r);
        g.fillStyle = on ? `rgb(${c})` : `rgba(${c},0.1)`;
        g.fillRect(G.left + t * cw, y, Math.max(1, cw - 1), Math.max(1, rh - 1));
      }
      if (hover === r) { g.strokeStyle = "#0a0a0a"; g.lineWidth = 1; g.strokeRect(G.left - .5, y - .5, gw, rh); }
    }
    // labels on the left
    g.font = "11px Mono, monospace"; g.textBaseline = "middle"; g.textAlign = "right";
    for (const r of [0, 7, 15, 31]) { g.fillStyle = active(r) ? "#0a0a0a" : "rgba(10,10,10,.35)"; g.fillText(`${r + 1}`, G.left - 10, G.top + (r + .5) * rh); }
    g.textAlign = "left"; g.font = "600 12px Inter, sans-serif";
    g.fillStyle = active(0) ? "#0a0a0a" : "rgba(10,10,10,.35)"; g.fillText("meaning", 2, G.top + rh / 2);
    // brackets on the right
    g.font = "11px Mono, monospace"; g.fillStyle = "rgba(10,10,10,.6)"; g.strokeStyle = "rgba(10,10,10,.35)";
    const bracket = (a, b, text) => {
      const x = G.left + gw + 10, y0 = G.top + a * rh + 2, y1 = G.top + b * rh - 2;
      g.beginPath(); g.moveTo(x, y0); g.lineTo(x + 5, y0); g.lineTo(x + 5, y1); g.lineTo(x, y1); g.stroke();
      text.forEach((line, i) => g.fillText(line, x + 12, (y0 + y1) / 2 + (i - (text.length - 1) / 2) * 14));
    };
    bracket(0, 1, ["what is said"]); bracket(1, 8, ["the voice", "(Moshi uses 1–8)"]); bracket(8, 32, ["fine detail"]);
    // time axis
    g.textAlign = "center"; g.fillStyle = "rgba(10,10,10,.5)";
    const step = Math.max(1, Math.ceil(34 / (FPS * cw))); // keep labels at least ~34 px apart
    for (let s = 0; s <= S.src.duration; s += step) g.fillText(`${s}s`, G.left + s * FPS * cw, h - 9);
    // the fader line + knob
    if (S.solo == null && !S.orig) {
      const y = G.top + S.n * rh;
      // near the top the knob would cover the "meaning" label, so it hangs below the line there
      // (and moves right of the label, so the line doesn't cross it either)
      const ky = Math.max(y, G.top + rh / 2 + 17), kx = ky > y ? G.left - 34 : G.left - 67;
      g.strokeStyle = "#0a0a0a"; g.lineWidth = 2; g.beginPath();
      if (ky > y) { g.moveTo(kx, ky - 8); g.lineTo(kx, y); } else g.moveTo(G.left - 50, y);
      g.lineTo(G.left + gw, y); g.stroke();
      g.fillStyle = "#fff"; g.beginPath(); g.roundRect(kx - 17, ky - 8, 34, 16, 8); g.fill(); g.stroke();
      g.fillStyle = "#0a0a0a"; g.font = "600 10px Inter, sans-serif"; g.textAlign = "center"; g.fillText("drag", kx, ky + 0.5);
    }
    // playhead
    if (cur) {
      const x = G.left + position() / S.src.duration * gw;
      g.strokeStyle = "#e5483d"; g.lineWidth = 2; g.beginPath(); g.moveTo(x, G.top - 4); g.lineTo(x, G.top + gh + 4); g.stroke();
    }
  }
  (function tick() { if (cur) draw(); requestAnimationFrame(tick); })();
  addEventListener("resize", draw);

  // drag the fader in the left margin, click a row to solo it
  let dragging = false;
  const rowAt = (e) => { const { rh } = geometry(), r = score.getBoundingClientRect(); return (e.clientY - r.top - G.top) / rh; };
  const setN = (n) => { n = Math.max(1, Math.min(L, Math.round(n))); if (n !== S.n || S.solo != null) { S.n = n; S.solo = null; fader.value = n; changed(); } };
  score.addEventListener("pointerdown", (e) => {
    const x = e.clientX - score.getBoundingClientRect().left;
    if (x < G.left) { dragging = true; score.setPointerCapture(e.pointerId); setN(rowAt(e)); return; }
    const r = Math.floor(rowAt(e));
    if (r < 0 || r >= L) return;
    S.solo = S.solo === r ? null : r; changed(); if (!cur) start(0);
  });
  score.addEventListener("pointermove", (e) => {
    if (dragging) return setN(rowAt(e));
    const r = Math.floor(rowAt(e)); const h = r >= 0 && r < L ? r : null;
    if (h !== hover) { hover = h; draw(); }
  });
  score.addEventListener("pointerup", () => (dragging = false));
  score.addEventListener("pointerleave", () => { hover = null; draw(); });
  fader.addEventListener("input", () => setN(+fader.value));

  const showMeaning = () => { $("meaning").textContent = `Meaning layer: ${S.meaning ? "on" : "off"}`; $("meaning").classList.toggle("on", !S.meaning); };
  // the explainer's buttons move the fader too
  document.addEventListener("mimi:set", (e) => { S.meaning = true; S.orig = false; showMeaning(); S.solo = null; S.n = 0; setN(e.detail.n); });
  $("meaning").onclick = () => { S.meaning = !S.meaning; S.solo = null; $("meaning").textContent = `Meaning layer: ${S.meaning ? "on" : "off"}`; $("meaning").classList.toggle("on", !S.meaning); changed(); };
  const hold = (v) => () => { S.orig = v; $("orig").classList.toggle("on", v); changed(); };
  for (const [ev, v] of [["pointerdown", true], ["pointerup", false], ["pointerleave", false]]) $("orig").addEventListener(ev, (e) => { if (v || S.orig) hold(v)(); });
  $("play").innerHTML = PLAY;
  $("play").onclick = () => (cur ? stop() : start(0));

  function readout() {
    const used = S.orig ? null : S.solo != null ? 1 : S.meaning ? S.n : S.n - 1;
    $("layers-n").textContent = S.solo != null ? `#${S.solo + 1}` : S.n;
    $("fader").parentElement.firstChild.textContent = S.solo != null ? "solo  " : "layers  ";
    $("readout").innerHTML = used == null ? "the original recording<br><b>384 kbit/s</b> (24 kHz, 16 bit)"
      : `${used} layer${used === 1 ? "" : "s"} · <b>${(used * BITS / 1000).toFixed(2)} kbit/s</b><br>${Math.round(RAW / (used * BITS || 1))}× smaller than the raw audio`;
  }

  // "things to try"
  document.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => {
    let [src, k] = b.dataset.go.includes(":") ? b.dataset.go.split(":") : [null, b.dataset.go];
    if (src) pick(data.sources.find((s) => s.id === src));
    const n = +k.slice(1);
    if (k[0] === "s") S.solo = n - 1; else { S.solo = null; S.meaning = k[0] === "p"; S.n = n; fader.value = n; }
    $("meaning").textContent = `Meaning layer: ${S.meaning ? "on" : "off"}`; $("meaning").classList.toggle("on", !S.meaning);
    changed(); if (!cur) start(0);
    $("desk").scrollIntoView({ behavior: "smooth", block: "center" });
  });

  // ---------- record your own voice (local run only) ----------
  if (live && navigator.mediaDevices) {
    const rec = $("record"); rec.hidden = false;
    let mr = null, timer = null;
    rec.onclick = async () => {
      if (mr) return mr.stop();
      stop();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = []; mr = new MediaRecorder(stream);
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => {
        clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); mr = null;
        rec.textContent = "… encoding";
        const raw = await audio().decodeAudioData(await new Blob(chunks).arrayBuffer());
        const off = new OfflineAudioContext(1, Math.ceil(raw.duration * 24000), 24000);
        const s = off.createBufferSource(); s.buffer = raw; s.connect(off.destination); s.start();
        const pcm = (await off.startRendering()).getChannelData(0);
        const res = await fetch("api/encode", { method: "POST", body: pcm.buffer });
        const you = await res.json();
        data.sources = data.sources.filter((x) => x.id !== "you").concat(you);
        for (const id of [...cache.keys()]) if (id.startsWith("you/")) cache.delete(id);
        S.src = null; pick(you); rec.classList.remove("on"); rec.textContent = "● Again"; start(0);
        you.distance = await (await fetch("api/distance?src=you")).json(); drawCurve();
      };
      mr.start(); rec.classList.add("on"); rec.textContent = "■ Stop (max 8 s)";
      timer = setTimeout(() => mr && mr.stop(), 8000);
    };
  }

  // ---------- cost table ----------
  const poem = data.sources.find((s) => s.id === "poem");
  const textBits = Math.round(124 * 8 / poem.duration);
  const rows = [
    ["Raw audio (24 kHz, 16 bit)", RAW], ["MP3, good quality", 128000], ["Phone call (HD voice)", 12650],
    ["Mimi, all 32 layers", 32 * BITS], ["Mimi, 8 layers – what Moshi uses", 8 * BITS], ["Mimi, 1 layer", BITS],
    ["The poem typed out as text", textBits],
  ];
  const lo = Math.log10(50), hi = Math.log10(RAW);
  $("sizes").innerHTML = rows.map(([name, bps]) => `<tr><td>${name}</td><td class="meter"><i style="width:${((Math.log10(bps) - lo) / (hi - lo) * 100).toFixed(1)}%;${name.startsWith("Mimi") ? "background:#ff3ea5" : "background:rgba(10,10,10,.22)"}"></i></td><td>${bps >= 1000 ? (bps / 1000).toFixed(bps >= 10000 ? 0 : 1) + " kbit/s" : Math.round(bps) + " bit/s"}</td></tr>`).join("");

  // ---------- quality curve ----------
  function drawCurve() {
    const cv = $("curve"), dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext("2d"); g.scale(dpr, dpr);
    const P = { l: 40, r: 12, t: 10, b: 28 }, max = 26, min = 6;
    const X = (n) => P.l + (n - 1) / (L - 1) * (w - P.l - P.r), Y = (d) => P.t + (max - Math.min(max, d)) / (max - min) * (h - P.t - P.b);
    g.font = "11px Mono, monospace"; g.fillStyle = "rgba(10,10,10,.55)"; g.strokeStyle = "rgba(10,10,10,.12)";
    for (const n of [1, 4, 8, 16, 24, 32]) { g.textAlign = "center"; g.fillText(n, X(n), h - 10); }
    g.textAlign = "right"; for (const d of [10, 15, 20, 25]) { g.fillText(d, P.l - 8, Y(d) + 4); g.beginPath(); g.moveTo(P.l, Y(d)); g.lineTo(w - P.r, Y(d)); g.stroke(); }
    g.setLineDash([4, 4]); g.strokeStyle = "rgba(10,10,10,.5)"; g.beginPath(); g.moveTo(X(8), P.t); g.lineTo(X(8), h - P.b); g.stroke(); g.setLineDash([]);
    g.textAlign = "left"; g.fillText("Moshi", X(8) + 6, P.t + 10);
    for (const s of data.sources.filter((s) => s.distance)) {
      g.strokeStyle = SRC_COL[s.id]; g.lineWidth = 2; g.beginPath();
      s.distance.forEach((d, i) => (i ? g.lineTo : g.moveTo).call(g, X(i + 1), Y(d))); g.stroke();
    }
    $("curve-key").innerHTML = data.sources.filter((s) => s.distance).map((s) => `<span><i style="background:${SRC_COL[s.id]}"></i>${s.title}</span>`).join("");
  }

  sourceButtons(); readout(); draw(); drawCurve(); prefetch(); share();
  addEventListener("resize", drawCurve);
})();
