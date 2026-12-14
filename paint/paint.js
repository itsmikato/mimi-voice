// How few numbers make your voice? Your recording through Mimi, layer by layer; then Pocket TTS speaking as you.
(async () => {
  const $ = (id) => document.getElementById(id);
  const [D, axesBuf] = await Promise.all([
    fetch("data/data.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/axes.bin", { cache: "no-cache" }).then((r) => r.arrayBuffer()),
  ]);
  let WV = null;                                               // decoded wave outlines, loaded on first use
  const waves = () => WV || (WV = fetch("data/waves.bin", { cache: "no-cache" }).then((r) => r.arrayBuffer()).then((b) => (WV = new Uint8Array(b))));
  let SK = null;                                               // the same for the sketch alone (layers 2–n)
  const sketches = () => SK || (SK = fetch("data/sketch.bin", { cache: "no-cache" }).then((r) => r.arrayBuffer()).then((b) => (SK = new Uint8Array(b))));
  const AX = new Uint8Array(axesBuf);                         // [32][2048][4]
  const ax = (k, tok, i) => AX[(k * 2048 + tok) * 4 + i] / 255;
  const rec = (s, v) => D.recordings.find((r) => r.s === s && r.v === v);

  const S = { s: 0, v: [0], n: 32, nShow: 32, ink: true };
  const playing = [null, null];                                // per canvas: {src, t0}

  // paint colour: where the sketch so far sits on the three directions in which voices differ most (OKLab)
  function oklab(L, a, b) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
      s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    return lin.map((x) => Math.round(255 * Math.max(0, Math.min(1, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))));
  }
  const deep = (r, k, f) => { const [p, q, z] = r.paint[k - 1][f], h = Math.atan2(q / 255 - 0.5, p / 255 - 0.5), C = 0.24 + 0.08 * (z / 255);
    return oklab(0.72 + 0.12 * (z / 255), C * Math.cos(h), C * Math.sin(h)); };   // neon: the hue is the numbers', always at full colour

  // ---------- drawing ----------
  // Every mark is drawn from a random generator seeded by its layer and token, so the same token
  // always makes the same mark; only its place and colour change.
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const rgb = ([r, g, b], d = 0, a = 1) => `rgba(${Math.round(r + d)},${Math.round(g + d)},${Math.round(b + d)},${a})`;
  const PAPER = [246, 241, 231];

  // paper: warm, grainy, with faint blotches; made once per size
  const papers = new Map();
  function paper(W, H) {
    const key = W + "x" + H; if (papers.has(key)) return papers.get(key);
    const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
    g.fillStyle = rgb(PAPER); g.fillRect(0, 0, W, H);
    const R = rng(7);
    for (let i = 0; i < 40; i++) {
      const x = R() * W, y = R() * H, r = (0.05 + R() * 0.25) * W, gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(180,160,120,${0.025 + R() * 0.03})`); gr.addColorStop(1, "rgba(180,160,120,0)");
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    const img = g.getImageData(0, 0, W, H), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * 16 + (R() < 0.004 ? -25 : 0); d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(img, 0, 0);
    papers.set(key, c); return c;
  }

  // where each moment sits in time. Normally every voice is laid onto the reference voice's timeline so the same
  // words line up. When your own recording is shown, the timeline is yours instead, at its own length (however long
  // you spoke), and the other row is laid onto it through your warp, so long takes aren't squeezed.
  const placed = new Map(); let base = null;
  function place(r) {
    if (!base || r.own) return r;
    if (!placed.has(r)) {
      let warp;
      if (r === base) warp = base.warp.map((_, i) => i);
      else {
        const xs = [], ys = [];                                  // reference position -> your moment (mean where several share one)
        base.warp.forEach((x, i) => { if (xs.length && xs[xs.length - 1] === x) { const k = ys.length - 1; ys[k] = [ys[k][0] + i, ys[k][1] + 1]; } else { xs.push(x); ys.push([i, 1]); } });
        const Y = ys.map(([a, n]) => a / n);
        Y[Y.length - 1] = base.warp.indexOf(xs[xs.length - 1]);  // the reference's end: where you first reach it, not the mean of whatever you said after
        warp = r.warp.map((x) => {
          if (x <= xs[0]) return Y[0]; if (x >= xs[xs.length - 1]) return Y[Y.length - 1];
          let k = 1; while (xs[k] < x) k++;
          return Y[k - 1] + (Y[k] - Y[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1]);
        });
      }
      placed.set(r, { warp, refFrames: base.frames });
    }
    return placed.get(r);
  }
  const W = (r) => place(r).warp, RF = (r) => place(r).refFrames;

  // each canvas keeps a paint layer and an ink layer; while playing, new marks are added as their moment is spoken
  const views = new Map();
  function view(cv) {
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight, W = Math.round(w * dpr), H = Math.round(h * dpr);
    let v = views.get(cv);
    if (!v || v.W !== W || v.H !== H) {
      cv.width = W; cv.height = H;
      const mk = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d"); g.scale(dpr, dpr); return [c, g]; };
      const [pc, pg] = mk(), [ic, ig] = mk();
      v = { W, H, w, h, pc, pg, ic, ig, key: null, list: [], done: 0 }; views.set(cv, v);
    }
    return v;
  }

  // where moment f sits across the canvas, and the width of one moment
  const geo = (r, w) => { const pad = 16, cw = (w - 2 * pad) / RF(r); return { cw, X: (f) => pad + (W(r)[f] + 0.5) * cw }; };
  const rgbs = (c) => `rgb(${c.map(Math.round).join(",")})`;
  // Waves: one waveform – what Mimi actually plays (its loudness outline, mirrored): layers 1 to n, or with
  // the caption off, the sketch alone (layers 2 to n). Moving the fader morphs it from one real decode to the
  // next. The thin line is the full 32-layer decode, the target.
  function marksWaves(r, w, h, n) {
    const ink = S.ink || !!r.own, need = ink ? WV : SK;
    if (!(need instanceof Uint8Array)) { (ink ? waves() : sketches()).then(() => { views.forEach((v) => v.key = null); render(); }); return []; }
    if (!(WV instanceof Uint8Array)) { waves().then(() => { views.forEach((v) => v.key = null); render(); }); return []; }
    const { cw, X } = geo(r, w), B = D.waves.bins, T = r.frames * B, ri = D.recordings.indexOf(r);
    if (!ink && D.sketch.offsets[ri] === undefined) { youSketch(r).then(() => { views.forEach((v) => v.key = null); render(); }); return []; }
    const mid = h * 0.5, A = h * 0.44, out = [], first = ink ? 1 : 2;
    const full = (i) => WV[D.waves.offsets[ri] + 31 * T + Math.min(i, T - 1)] / 255;
    const raw = ink ? (p, i) => WV[D.waves.offsets[ri] + (p - 1) * T + Math.min(i, T - 1)] / 255
                      : (p, i) => SK[D.sketch.offsets[ri] + (p - 2) * T + Math.min(i, T - 1)] / 255;
    const nn = Math.min(32, S.nShow);
    const lo = Math.max(first, Math.floor(nn)), hi = Math.max(first, Math.ceil(nn)), fr = nn < first ? 0 : nn - Math.floor(nn);
    const val = (i) => Math.pow(raw(lo, i) * (1 - fr) + raw(hi, i) * fr, 0.8);
    const xs = (f, j) => X(f) + (j / B - 0.5) * cw;
    for (let f = 0; f < r.frames; f++) {
      const c = (k) => k >= 1 ? deep(r, Math.min(31, k), f) : [10, 10, 10], k0 = Math.floor(nn) - 1, t = nn - Math.floor(nn);   // colour glides too
      const c0 = c(k0), c1 = c(k0 + 1), col = c0.map((x, i) => Math.round(x + (c1[i] - x) * t)), show = nn >= first;
      out.push({ t: f * 0.08 + 0.02, k: 1, f, draw: (g) => {
        const up = [], dn = [], tgt = [];
        for (let j = 0; j <= B; j++) { const v = show ? val(f * B + j) * A : 0, x = xs(f, j); up.push([x, mid - v]); dn.push([x, mid + v]); tgt.push([x, Math.pow(full(f * B + j), 0.8) * A]); }
        if (show) {
          g.beginPath(); up.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); dn.reverse().forEach(([x, y]) => g.lineTo(x, y)); g.closePath();
          g.fillStyle = rgbs(col); g.fill();
        }
        g.strokeStyle = "rgba(10,10,10,.45)"; g.lineWidth = 0.8;                  // the 32-layer target, above and below
        for (const sgn of [-1, 1]) { g.beginPath(); tgt.forEach(([x, v], i) => i ? g.lineTo(x, mid + sgn * v) : g.moveTo(x, mid + sgn * v)); g.stroke(); }
      } });
    }
    return out;
  }
  const marks = marksWaves;

  function paint(cv, r, n, now, sharedSet) {
    const v = view(cv), key = `${r.s}-${r.v}-${r.id || ""}-${base ? base.id : ""}-${n}-${S.nShow.toFixed(3)}${S.ink}`;
    if (v.key !== key || now < v.last) {                                    // start over
      v.key = key; v.list = marks(r, v.w, v.h, n); v.done = 0;
      v.pg.clearRect(0, 0, v.w, v.h); v.ig.clearRect(0, 0, v.w, v.h);
    }
    v.last = now;
    while (v.done < v.list.length && v.list[v.done].t <= now) {
      const m = v.list[v.done++];
      if (m.k === 0) { if (n >= 1) m.draw(v.ig, sharedSet && sharedSet.has(m.f) ? "#d8402f" : "#0a0a0a"); }
      else m.draw(v.pg);
    }
    const g = cv.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.fillStyle = "#fff"; g.fillRect(0, 0, v.W, v.H);   // white ground
    const k = cmp.on && cmp.r === r ? cmp : null, sp = k ? k.split : 0;
    if (!k) { g.drawImage(v.pc, 0, 0); if (S.ink) g.drawImage(v.ic, 0, 0); return; }
    // step 2: the original and Mimi's copy, first one above the other, then laid on top of each other
    // apart, each wave gets its own half with a band on top for its label (on a phone the peaks reached the text)
    const band = 22 * (v.W / v.w), sc = 1 - sp * (0.5 + band / v.H), cCopy = v.H * (0.5 + 0.25 * sp) + sp * band / 2, cOrig = v.H * (0.5 - 0.25 * sp) + sp * band / 2;
    g.drawImage(v.pc, 0, cCopy - v.H * sc / 2, v.W, v.H * sc);
    if (k.env) {
      const dpr = v.W / v.w, { cw, X } = geo(r, v.w), B = D.waves.bins, A = v.h * 0.44 * sc * dpr, T = k.env.length;
      const pts = []; for (let f = 0; f < r.frames; f++) for (let j = 0; j <= B; j++) pts.push([(X(f) + (j / B - 0.5) * cw) * dpr, Math.pow(k.env[Math.min(f * B + j, T - 1)], 0.8) * A]);
      g.beginPath(); pts.forEach(([x, a], i) => i ? g.lineTo(x, cOrig - a) : g.moveTo(x, cOrig - a));
      for (let i = pts.length - 1; i >= 0; i--) g.lineTo(pts[i][0], cOrig + pts[i][1]); g.closePath();
      g.fillStyle = `rgba(10,10,10,${(0.92 * k.fill).toFixed(3)})`; g.fill();
      g.strokeStyle = "#0a0a0a"; g.lineWidth = 1.4 * dpr; g.lineJoin = "round"; g.stroke();
      g.font = `${11 * dpr}px Mono, monospace`; g.fillStyle = `rgba(10,10,10,${(0.8 * Math.min(1, sp * 1.5)).toFixed(3)})`;
      g.fillText("the original", 16 * dpr, 15 * dpr); g.fillText(`Mimi’s copy · ${S.n} layer${S.n === 1 ? "" : "s"}`, 16 * dpr, v.H / 2 + 15 * dpr);
      if (sp < 0.05 && k.fill < 0.1) { g.fillStyle = "rgba(10,10,10,.8)"; g.fillText(`black line: the original · colour: Mimi’s copy, ${S.n} layer${S.n === 1 ? "" : "s"}`, 16 * dpr, 16 * dpr); }
    }
  }
  // the original's loudness outline, made like Mimi's (the loudest sample in every 1/12 of a moment), at the same scale
  const cmp = { on: false, r: null, env: null, split: 1, fill: 0, run: 0 }, envs = new Map();
  async function envFor(r) {
    if (!envs.has(r)) envs.set(r, (async () => {
      await waves(); const b = await load(r, true), x = b.getChannelData(0), B = D.waves.bins, T = r.frames * B, per = b.sampleRate * 0.08 / B;
      const env = new Float32Array(T); let mx = 1e-9;
      for (let i = 0; i < T; i++) { let m = 0; for (let j = Math.floor(i * per), e = Math.min(x.length, Math.floor((i + 1) * per)); j < e; j++) m = Math.max(m, Math.abs(x[j])); env[i] = m; mx = Math.max(mx, m); }
      const ri = D.recordings.indexOf(r); let full = 0; for (let i = 0; i < T; i++) full = Math.max(full, WV[D.waves.offsets[ri] + 31 * T + i] / 255);
      for (let i = 0; i < T; i++) env[i] = env[i] / mx * full;
      return env;
    })());
    return envs.get(r);
  }
  // steps 2–3: the original above, Mimi's copy below. "extract": the copy sweeps out of the original into its place;
  // "again": the two laid on top of each other for a few seconds, at whatever number of layers the slider is on
  async function compare(mode = "again", then) {
    if (mode === "again" && !PHONE()) { const r = $("rowA").getBoundingClientRect();   // on a phone the waves may be above the screen
      if (r.top < 0 || r.top > innerHeight * 0.6) scrollBy({ top: r.top - 70, behavior: "smooth" }); }
    const r = rec(S.s, S.v[0]); if (!r) return;
    let env; try { env = await envFor(r); } catch { return; }
    const run = ++cmp.run; if (mode === "extract") stopAll(); cmp.on = true; cmp.r = r; cmp.env = env;
    const ease = (t) => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    const segs = mode === "extract" ? [[400, 0, 0, 1, 1], [1600, 0, 1, 1, 1]]      // out of the original, into its place below
      : mode === "show" ? [[1, 1, 1, 1, 1]]                                         // just the two, one above the other
      : [[1000, 1, 0, 1, 0], [5000, 0, 0, 0, 0], [1000, 0, 1, 0, 1]];              // laid on top for 5 s, then apart again
    // [ms, split from, to, fill from, to]
    const t0 = performance.now();
    (function go() {
      if (cmp.run !== run || !cmp.on) return;
      let t = performance.now() - t0, k = 0; while (k < segs.length - 1 && t > segs[k][0]) { t -= segs[k][0]; k++; }
      const [d, s0, s1, f0, f1] = segs[k], e = ease(Math.min(1, t / d));
      cmp.split = s0 + (s1 - s0) * e; cmp.fill = f0 + (f1 - f0) * e; render();
      if (k < segs.length - 1 || t < d) requestAnimationFrame(go); else if (then) then();
    })();
  }
  function uncompare() { if (cmp.on) { cmp.on = false; render(); } }


  // ---------- audio ----------
  let ctx = null; const cache = new Map();
  const audio = () => ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)());
  // iPhone: switching the audio session back after a take can leave the old audio context frozen (sounds "start" but
  // its clock never moves: no sound, and the copy, which draws as it plays, stays empty). So after a take the page
  // starts a fresh one, and every tap wakes it (iOS only lets audio start inside a tap).
  function freshAudio() { try { stopAll(); stopOrig(); stopSay(); } catch {} const old = ctx; ctx = null; try { tapReady = null; } catch {} if (old) setTimeout(() => { try { old.close(); } catch {} }, 0); audio().resume(); }
  const wake = () => { if (ctx && ctx.state !== "running") { if (ctx.state === "closed" || ctx.state === "interrupted") freshAudio(); else ctx.resume(); } };
  for (const ev of ["touchend", "click"]) addEventListener(ev, wake, true);
  // every decode is set to the same peak, so the buzzy caption-only version (1 layer) sounds loudest: play it quieter
  const level = (n) => n <= 1 ? 0.45 : 1;
  // every sound to the same peak first (your raw take is quiet: the microphone runs without auto gain), then a fixed
  // boost into a limiter, so phones play it loud without clipping. No compressor: it lifted the quiet parts too, and a
  // noisy room came back as loud as the voice (Chrome test: noise +13.5 dB, voice +4.4 dB; now +4 / +2)
  const peaks = new WeakMap();
  function peakOf(b) {
    if (!peaks.has(b)) { const x = b.getChannelData(0); let m = 1e-4; for (let i = 0; i < x.length; i += 3) m = Math.max(m, Math.abs(x[i])); peaks.set(b, m); }
    return peaks.get(b);
  }
  const master = new WeakMap();
  function bus(c) {
    if (!master.has(c)) {
      const lim = c.createDynamicsCompressor(); lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.1;
      const trim = c.createGain(); trim.gain.value = 0.9; lim.connect(trim); trim.connect(c.destination); master.set(c, lim);   // only a limiter: no clipping
    }
    return master.get(c);
  }
  function out(c, src, n) { const g = c.createGain(); g.gain.value = level(n) * Math.min(30, 1.44 / peakOf(src.buffer)); src.connect(g); g.connect(bus(c)); return g; }   // 0.9 peak ×1.6 boost, never above 30×
  const stop_ = () => Math.max(...D.stops.filter((x) => x <= Math.max(1, S.n)));
  function fetchAudio(k, url) {                                            // cached; a failed fetch is forgotten, so it is tried again
    if (!cache.has(k)) cache.set(k, fetch(url).then((x) => { if (!x.ok) throw new Error(x.status); return x.arrayBuffer(); })
      .then((b) => audio().decodeAudioData(b)).catch((e) => { cache.delete(k); throw e; }));
    return cache.get(k);
  }
  function load(r, orig = false) {                                        // orig: the recording itself, not a decode
    if (!orig && !S.ink && S.n < 2) return Promise.resolve(null);          // no caption and no sketch: nothing to hear
    const key = orig ? `${r.s}-${r.v}-orig` : S.ink ? `${r.s}-${r.v}-${stop_()}` : `${r.s}-${r.v}-s${stop_()}`;   // ink off: the sketch alone
    if (r.id) { const k = orig ? "orig" : S.ink ? `${S.n}` : `s${S.n}`, ck = `${r.id}-${k}`;   // the server decodes any n
      return fetchAudio(ck, `${SERVER}/api/audio?id=${r.id}&key=${k}`); }
    return fetchAudio(key, `data/audio/${key}.m4a`);
  }
  // the play button above the waves is for Mimi's copy: green with "Mimi's copy is playing" while it loops;
  // the card's Original button shows its own state
  function playUI(on, copy = on) {
    document.querySelectorAll(".head .play").forEach((b) => { b.textContent = copy ? "■\uFE0E" : "▶\uFE0E"; b.classList.toggle("on", copy); b.setAttribute("aria-label", copy ? "Stop Mimi’s copy" : "Play Mimi’s copy"); });
    document.querySelectorAll(".head").forEach((h) => h.classList.toggle("on", copy));
    document.querySelectorAll(".guide .pill").forEach((b) => { if (/Original$/.test(b.textContent)) b.textContent = `${on && !copy ? "■\uFE0E" : "▶\uFE0E"} Original`; });
  }
  function stopAll() {
    playing.forEach((p, i) => { if (p) { try { p.src.stop(); } catch {} playing[i] = null; } });
    playUI(false);
  }
  // Mimi's copy: pressing play loops the sentence until stop; moving the slider meanwhile swaps to the new number of
  // layers at the same moment of the sentence (a short crossfade), so the voice changes live. Played by itself
  // (after a step, after letting go of the slider) it runs once.
  async function play(i, then, orig = false, once = false) {
    // the same sound again: stop. The other one (original vs copy), or a context not running yet: (re)start
    if (playing[i] && ctx && ctx.state === "running" && playing[i].orig === orig) { stopAll(); return render(); }
    stopAll();
    const c = audio(); c.resume(); const r = rec(S.s, S.v[i]); const b = await load(r, orig); if (!b) return then && then();
    if (playing[i]) return;                                       // a second tap while loading started it already
    start(i, c, b, orig ? 32 : S.n, 0, !orig && !once, 0, then); playing[i].orig = orig;
    playUI(true, !orig);
    if (!orig && !once && r.id && S.ink) for (const k of D.stops) fetchAudio(`${r.id}-${k}`, `${SERVER}/api/audio?id=${r.id}&key=${k}`).catch(() => {});   // your voice: the main stops ready for the slider
  }
  function start(i, c, b, n, at, loop, fade, then) {
    const src = c.createBufferSource(); src.buffer = b; src.loop = loop; const g = out(c, src, n), full = g.gain.value, t = c.currentTime;
    if (fade) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(full, t + fade); }
    src.start(t, at % b.duration);
    playing[i] = { src, g, b, loop, full, orig: false, t0: t - at % b.duration, fadeEnd: t + (fade || 0) };
    src.onended = () => { if (playing[i] && playing[i].src === src) { playing[i] = null; playUI(false); render(); if (then) then(); } };
  }
  // the slider moved while Mimi's copy plays: fetch the new version (latest position wins) and crossfade into it
  let swapping = false;
  async function swap(i) {
    if (swapping) return; swapping = true;
    try {
      for (let want = null; playing[i] && want !== `${S.n}${S.ink}`;) {
        want = `${S.n}${S.ink}`; const n = S.n;
        const b = await load(rec(S.s, S.v[i])).catch(() => null), p = playing[i];
        if (!p) break;
        if (!b) { stopAll(); render(); break; }                    // nothing to hear at this setting
        if (b === p.b) continue;                                    // the same file (sample voices have 6 of them)
        const c = audio(), t = c.currentTime, at = (t - p.t0) % p.b.duration;
        const now = t < p.fadeEnd ? p.full * (1 - (p.fadeEnd - t) / 0.06) : p.full;   // mid fade-in: where it really is (Safari's .value lags)
        p.g.gain.cancelScheduledValues(t); p.g.gain.setValueAtTime(Math.max(0, now), t); p.g.gain.linearRampToValueAtTime(0, t + 0.06);
        p.src.onended = null; try { p.src.stop(t + 0.07); } catch {}
        start(i, c, b, n, Math.min(at, b.duration - 0.01), p.loop, 0.06);
      }
    } finally { swapping = false; }
  }

  // ---------- page ----------
  const rows = [$("rowA")];                                   // one row: the voice the path is about
  rows.forEach((row, i) => {
    row.innerHTML = `<div class="head"><button class="play" aria-label="Play Mimi’s copy">▶\uFE0E</button><span class="pl">Mimi’s copy is playing</span><select>${D.voices.map((v, j) => `<option value="${j}">${v}</option>`).join("")}</select>
      </div><canvas class="paint"></canvas>`;
    const sel = row.querySelector("select"); sel.value = S.v[i];
    sel.onchange = () => { stopAll(); S.v[i] = +sel.value; render(); };
    row.querySelector(".play").onclick = () => { document.body.classList.remove("cue"); play(i); };
  });
  // a soft tick for every layer the slider passes: higher layers, a little higher tick
  let lastTick = { n: null, say: null };
  function tick(which, n) {
    if (lastTick[which] === n) return; const first = lastTick[which] === null; lastTick[which] = n; if (first) return;
    const c = audio(); if (c.state !== "running") return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.type = "sine"; o.frequency.value = 520 * Math.pow(2, n / 24);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.06);
  }
  $("n").addEventListener("input", () => { if (playing[0] && !playing[0].orig) lastTick.n = +$("n").value; else tick("n", +$("n").value); });   // no ticks over the voice
  $("n").oninput = () => { S.n = +$("n").value; if (playing[0] && !playing[0].orig && step >= 2) swap(0); else stopAll(); morph();
    document.body.classList.add("touched");
    if (!showAll && step >= 2 && step <= 4) { const g = $("say1"), t = g.querySelector("p"), f = g.querySelector(".fig");
      if (t && step <= 3) t.innerHTML = slideText(S.n); if (f) f.innerHTML = figStack(S.n); } };   // live, no glide: it would catch the drag
  $("n").onchange = () => { if (step === 2) guide(3); };   // the slider never starts or stops the sound; playing, it swaps live
  // the wave glides to the new number of layers instead of jumping
  let morphing = false;
  function morph() {
    if (morphing) return; morphing = true;
    (function step() {
      const d = S.n - S.nShow; S.nShow = Math.abs(d) < 0.02 ? S.n : S.nShow + d * 0.22;
      render(); if (S.nShow !== S.n) requestAnimationFrame(step); else morphing = false;
    })();
  }
  $("ink").onclick = () => { S.ink = !S.ink; stopAll(); render(); };
  $("save").onclick = save;
  // share: your voice as Mimi plays it back from the layers you chose, as a file
  $("dl").onclick = async () => {
    const r = rec(S.s, S.v[0]); if (!r || !r.id) return;
    const k = S.ink ? `${S.n}` : `s${S.n}`, who = r.v === CLONE ? "my-clone" : "my-voice";
    const name = `${who}-mimi-${S.ink ? `${S.n}-layer${S.n > 1 ? "s" : ""}` : `sketch-layers-2-${S.n}`}.wav`;
    const b = $("dl"), t = b.textContent; b.textContent = "…";
    try {
      const blob = await (await fetch(`${SERVER}/api/audio?id=${r.id}&key=${k}`)).blob();
      const file = new File([blob], name, { type: "audio/wav" });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
        try { await navigator.share({ files: [file], title: "My voice, by Mimi" }); return; } catch {}
      }
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    } finally { b.textContent = t; }
  };

  // one picture of the painting, to keep or send
  async function save() {
    const cvs = rows.map((r) => r.querySelector("canvas")), dpr = devicePixelRatio || 1;
    const w = cvs[0].width, h = cvs[0].height, m = Math.round(40 * dpr), top = Math.round(96 * dpr), gap = Math.round(46 * dpr);
    const c = document.createElement("canvas"); c.width = w + 2 * m; c.height = top + h + Math.round(70 * dpr);
    const g = c.getContext("2d"); g.fillStyle = "#fffdf8"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#0a0a0a";
    g.font = `italic ${28 * dpr}px Garamond, Georgia, serif`; g.fillText(`“${D.sentences[S.s]}”`, m, top - 40 * dpr);
    g.font = `600 ${13 * dpr}px Inter, sans-serif`;
    cvs.forEach((cv, i) => { const y = top + i * (h + gap); g.fillText(D.voices[S.v[i]], m, y - 10 * dpr); g.drawImage(cv, m, y); });
    g.font = `${12 * dpr}px Mono, monospace`; g.fillStyle = "rgba(10,10,10,.6)";
    g.fillText(`Mimi · ${label(S.n)}`, m, c.height - 40 * dpr);
    g.fillText("Mimi – How few numbers make your voice? · itsmikato.github.io/mimi-desk/paint", m, c.height - 20 * dpr);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const file = new File([blob], `mimi-painting-${D.voices[S.v[0]]}.png`.toLowerCase(), { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ files: [file], title: "Mimi – How few numbers make your voice?" }); return; } catch {}
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // speaker guess from one moment: ink alone, then paint up to each layer
  function chart() {
    if (!$("chart")) return;
    const W = 640, H = 230, L = 46, R = 16, T = 14, B = 40, acc = D.voiceAcc;
    const X = (k) => L + (k - 1) / 31 * (W - L - R), Y = (p) => T + (1 - p / 0.8) * (H - T - B);
    let o = "";
    for (const p of [0, 0.2, 0.4, 0.6, 0.8]) o += `<line x1="${L}" x2="${W - R}" y1="${Y(p)}" y2="${Y(p)}" stroke="rgba(10,10,10,.1)"/><text x="${L - 8}" y="${Y(p) + 4}" text-anchor="end" fill="rgba(10,10,10,.6)">${p * 100}%</text>`;
    o += `<line x1="${L}" x2="${W - R}" y1="${Y(D.chance)}" y2="${Y(D.chance)}" stroke="#0a0a0a" stroke-dasharray="3 4" opacity=".5"/><text x="${W - R}" y="${Y(D.chance) - 6}" text-anchor="end" fill="rgba(10,10,10,.6)">blind guess ${Math.round(D.chance * 100)}%</text>`;
    o += `<path d="${acc.paint.map((p, i) => `${i ? "L" : "M"}${X(i + 2)},${Y(p)}`).join("")}" fill="none" stroke="#8a5cc2" stroke-width="2.5"/>`;
    o += `<circle cx="${X(1)}" cy="${Y(acc.ink)}" r="5" fill="#0a0a0a"/><text x="${X(1) + 10}" y="${Y(acc.ink) - 8}" fill="#0a0a0a">caption only ${Math.round(acc.ink * 100)}%</text>`;
    o += `<text x="${X(32)}" y="${Y(acc.paint[30]) - 10}" text-anchor="end" fill="#8a5cc2">all of the sketch ${Math.round(acc.paint[30] * 100)}%</text>`;
    for (const k of [1, 2, 8, 16, 32]) o += `<text x="${X(k)}" y="${H - B + 18}" text-anchor="middle" fill="rgba(10,10,10,.6)">${k}</text>`;
    o += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" fill="rgba(10,10,10,.6)">layers (1 = caption, 2–32 = sketch up to that layer)</text>`;
    const n = S.n; if (n >= 1) o += `<circle cx="${X(n)}" cy="${Y(n === 1 ? acc.ink : acc.paint[n - 2])}" r="8" fill="none" stroke="#e5483d" stroke-width="2"/>`;
    $("chart").innerHTML = o;
  }

  // what n layers cost: 12.5 moments a second, 11 bits (one of 2,048 entries) per layer
  function size() {
    const k = S.ink ? S.n : Math.max(0, S.n - 1), bps = k * 137.5, raw = 24000 * 16;
    const r = rec(S.s, S.v[0]) || rec(S.s, 0), F = r ? r.frames : 0, fmt = (x) => x.toLocaleString("en");
    const whose = S.v[0] === YOU && !fromSample ? "your" : "these";
    $("count").innerHTML = k && F ? `${fmt(F * k)} numbers for ${whose} ${(F * 0.08).toFixed(1)} seconds of speech – plain audio needs ${fmt(F * 1920)}.`
      + `<small>${k} layer${k > 1 ? "s" : ""} × ${F} moments · ${(bps / 1000).toFixed(bps < 1000 ? 2 : 1)} kbit/s · ${Math.round(raw / bps)}× smaller than plain audio</small>` : "";
    document.querySelectorAll("#stops [data-n]").forEach((b) => b.classList.toggle("on", +b.dataset.n === S.n));
  }
  document.querySelectorAll("#stops [data-n]").forEach((b) => b.onclick = () => {
    if (!S.ink) $("ink").click();                              // the stops describe caption + sketch
    $("n").value = b.dataset.n; $("n").dispatchEvent(new Event("input")); $("n").dispatchEvent(new Event("change"));
  });
  function label(n) {
    if (n === 0) return "nothing yet";
    if (!S.ink) return n < 2 ? "no caption, no sketch: nothing" : `sketch only: layers 2–${n}, no caption`;
    if (n === 1) return "caption only: what is said";
    return `caption + ${n - 1} layer${n > 2 ? "s" : ""} of sketch`;
  }
  let lastN = null;
  function render() {
    $("text").className = ""; $("text").textContent = fromSample || S.v[0] === CLONE || (rec(S.s, YOU) && S.v[0] !== YOU) ? `“${D.sentences[S.s]}”`
      : !rec(S.s, YOU) && !origBuf ? `Say any sentence you like – for example: “${D.sentences[S.s]}”`
      : document.body.dataset.step === "1" ? "Your sentence, as the microphone heard it" : "Your sentence, as Mimi writes it down";
    const nk = `${S.n}${S.ink}${S.v[0]}${fromSample}${!!rec(S.s, S.v[0])}`; if (nk !== lastN) { lastN = nk; chart(); size(); }   // not every morph frame
    const r0 = rec(S.s, S.v[0]); $("dl").hidden = !(r0 && r0.id) || (!S.ink && S.n < 2);
    $("ink").textContent = S.ink ? "Caption on" : "Caption off";
    $("ink").classList.toggle("on", S.ink);
    if (S.v.includes(YOU) && !rec(S.s, YOU)) $("record").textContent = "● Record your voice";
    const A = rec(S.s, S.v[0]) || rec(S.s, 0);
    if (A !== base) { base = A; placed.clear(); }                // one row: every recording at its own length
    [A].forEach((r, i) => {
      if (anim.has(rows[i].querySelector("canvas"))) return;       // an animation owns this canvas
      if (!rows[i].querySelector("canvas").clientWidth) return;   // still hidden: drawn once it shows
      const p = playing[i], cv = rows[i].querySelector("canvas");
      if (p && p.loop) {                                          // looping: the whole wave stays, a red line runs over it
        paint(cv, r, S.n, Infinity, null);
        const v = view(cv), { X, cw } = geo(r, v.w), dpr = v.W / v.w;
        const f = Math.min(r.frames - 1e-3, ((audio().currentTime - p.t0) % p.b.duration) / 0.08), fi = Math.floor(f);
        const g = cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
        g.fillStyle = "#0a0a0a"; g.fillRect((X(fi) + (f - fi - 0.5) * cw) * dpr - dpr, 0, 2 * dpr, v.H);
      } else paint(cv, r, S.n, p ? audio().currentTime - p.t0 : Infinity, null);   // played once: paint up to this moment
    });
    drawStack(A);
  }
  // above the slider: one moment's 32 numbers as 32 squares, each at its slider position – layer 1 black (the
  // caption), then the colour the stack has with that many layers. Squares past the slider are empty: the numbers
  // Mimi drops. The moment is the one playing, else the loudest.
  const loudest = new Map();
  function drawStack(r) {
    const cv = $("stack"); if (!cv || !cv.clientWidth || !r || !r.paint) return;
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    if (!loudest.has(r)) { const ri = D.recordings.indexOf(r), B = D.waves.bins, T = r.frames * B; let best = 0, bv = -1;
      if (WV instanceof Uint8Array && D.waves.offsets[ri] !== undefined) for (let i = 0; i < T; i++) { const x = WV[D.waves.offsets[ri] + 31 * T + i]; if (x > bv) { bv = x; best = Math.floor(i / B); } }
      if (bv >= 0) loudest.set(r, best); }                         // only once the waves are there
    const p = playing[0], f = Math.min(r.frames - 1, p && !p.orig ? Math.floor(((audio().currentTime - p.t0) % p.b.duration) / 0.08) : (loudest.get(r) || 0));
    const step = (w - 30) / 31, sq = Math.min(step * 0.8, h - 2), n = S.nShow;
    for (let i = 1; i <= 32; i++) {
      const x = 15 + (i - 1) * step - sq / 2, y = (h - sq) / 2, on = Math.min(1, Math.max(0, n - i + 1));
      if (on < 1) { g.strokeStyle = "rgba(10,10,10,.22)"; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, sq - 1, sq - 1); }
      if (on > 0) { g.globalAlpha = on; g.fillStyle = i === 1 ? "#0a0a0a" : rgbs(deep(r, Math.min(31, i - 1), f)); g.fillRect(x, y, sq, sq); g.globalAlpha = 1; }
    }
  }
  // ---------- your own voice ----------
  // Recorded here, run through Mimi on a small server (Hugging Face Space; on localhost: space/app.py), and painted
  // like the twelve voices, in the same row; the note names the voice Mimi's sketch finds you closest to.
  // on localhost: a local server (space/app.py) if one runs, else the Hugging Face one (it accepts localhost:8798)
  const HF = "https://itsmikato-mimi-voice.hf.space", LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  let SERVER = LOCAL ? "http://localhost:7860" : HF;
  const YOU = D.voices.length, CLONE = YOU + 1; let closest = null, canClone = false, lastId = null, lastS = 0;
  let fromSample = false, sampleV = null;          // the sample voice instead of a recording
  let origBuf = null, copyJob = null, origPlay = null, origFresh = false, skipSweep = false, takeRun = 0;   // skipSweep: step 1's animation already built the copy
  let orig = { s: 0, v: 0 };                        // the recording the path started from (the clone comes later)
  // the record button shows once the server answers; a sleeping Space takes up to a minute to wake, so keep asking
  // meanwhile the sample voice works without it
  (async () => {
    const rb = $("record");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { rb.hidden = true; return note("this browser can't record – try the sample voice"); }
    rb.disabled = true;
    const slow = setTimeout(() => step === 0 && note("the Mimi server is waking up (up to a minute) – the sample voice works now"), 1500);
    for (let i = 0; i < 18; i++) {
      if (LOCAL && i === 1) SERVER = HF;                            // no local server answered: the online one
      try { const r = await fetch(`${SERVER}/api/ping`); if (r.ok) { canClone = !!(await r.json()).clone; clearTimeout(slow); rb.disabled = false;
        if (step === 0) note("say any sentence, up to 6 s"); sayVoices(); guide(step); return; } } catch {}
      if (!(LOCAL && i === 0)) await new Promise((ok) => setTimeout(ok, 5000));
    }
    clearTimeout(slow); if (step === 0) note("recording is off right now – the sample voice still works");
  })();
  function addYou(o, v = YOU) {
    for (const [i, name] of [[YOU, "Your recording"], [CLONE, "Your clone"]])
      if (i <= v && D.voices.length === i) { D.voices.push(name); rows.forEach((row) => row.querySelector("select").add(new Option(name, i))); }
    const b = Uint8Array.from(atob(o.waves), (c) => c.charCodeAt(0));
    const old = D.recordings.findIndex((x) => x.s === o.s && x.v === v);
    const r = { s: o.s, v, id: o.id, frames: o.frames, refFrames: o.refFrames, warp: o.warp, codes: o.codes, paint: o.paint, mag: o.mag };
    const ri = old >= 0 ? old : D.recordings.length; D.recordings[ri] = r;
    const all = new Uint8Array(WV.length + b.length); all.set(WV); all.set(b, WV.length);
    D.waves.offsets[ri] = WV.length; D.waves.distance[ri] = o.distance; WV = all;
    delete D.sketch.offsets[ri]; delete D.sketch.distance[ri];
    return r;
  }
  const pending = new Map();
  function youSketch(r) {
    if (!pending.has(r.id)) pending.set(r.id, Promise.all([sketches(), fetch(`${SERVER}/api/sketch?id=${r.id}`).then((x) => x.json())]).then(([, o]) => {
      const b = Uint8Array.from(atob(o.sketch), (c) => c.charCodeAt(0)), ri = D.recordings.indexOf(r);
      const all = new Uint8Array(SK.length + b.length); all.set(SK); all.set(b, SK.length);
      D.sketch.offsets[ri] = SK.length; D.sketch.distance[ri] = o.distance; SK = all;
    }));
    return pending.get(r.id);
  }
  const note = (t) => $("recnote").textContent = t;
  // ---------- the guided path: record → your wave → Mimi's copy + the slider → the stops → your clone → languages ----------
  // Only what the step needs is on screen: parts wait (data-show = the step they appear at, class "later") and a short
  // text under the newest part says what happened, with the next step's button. Each change is one view transition, so
  // the page glides from step to step. "show everything" (or ?all) opens it all at once, without the guide texts.
  let step = 0, shown = 0, showAll = /[?&]all\b/.test(location.search);
  const glide = (f) => {
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return f();
    const t = document.startViewTransition(f); t.ready.catch(() => {}); t.finished.catch(() => {});   // a newer glide may cut it short
  };
  function reveal(k) {
    shown = Math.max(shown, k); let grew = false;
    document.querySelectorAll("[data-show]").forEach((e) => {
      const hide = !showAll && +e.dataset.show > shown;
      if (!hide && e.classList.contains("later")) { e.classList.remove("later"); grew = true; }
      else if (hide) e.classList.add("later");
    });
    document.querySelectorAll(".guide").forEach((g) => g.hidden = showAll || g !== guideBox);
    if (grew) render();                                        // a canvas drawn while hidden has no size
  }
  let guideBox = null;
  function tell(box, text, buttons = [], fig = "") {                     // the text under the newest part, and its buttons
        guideBox = $(box); guideBox.classList.remove("fresh"); void guideBox.offsetWidth; guideBox.classList.add("fresh");
    guideBox.innerHTML = `<div class="fig">${fig}</div><div class="gt"><p>${text}</p>${buttons.length ? `<div class="bar"></div>` : ""}</div>`;
    const bar = guideBox.querySelector(".bar");
    buttons.forEach(([label, act, main]) => { const b = document.createElement("button");
      b.className = main ? "pill rec" : "pill"; b.textContent = label; b.onclick = act; bar.append(b); });
    document.querySelectorAll(".guide").forEach((g) => g.hidden = showAll || g !== guideBox);
  }
  // phone: the waves and the slider are pinned at the top, so a new step starts from the top of the scene, not its text
  const PHONE = () => matchMedia("(max-width: 700px)").matches && !showAll;
  function phoneTop() { setTimeout(() => { const t = $("start").getBoundingClientRect().top - 4; if (Math.abs(t) > 8) scrollBy({ top: t, behavior: "smooth" }); }, 420); }
  function into(id) {                                          // after the glide: bring the new text into view
    if (PHONE() && step >= 1 && step <= 4) return phoneTop();
    setTimeout(() => { const r = $(id).getBoundingClientRect();
      if (r.bottom > innerHeight - 16 || r.top < 0) scrollBy({ top: Math.min(r.top - 90, r.bottom - innerHeight + 32), behavior: "smooth" }); }, 420);
  }
  // ---------- the cards' figures: small diagrams of what Mimi is doing at each step ----------
  const PAL = ["#ff3ea5", "#ffe600", "#7fe6e0", "#9a87f0", "#a8f0c0", "#ff9a87", "#ff6ad5", "#5ee0ff"];
  const cellCol = (c, r) => r === 0 ? "#0a0a0a" : PAL[(c * 5 + r * 3 + ((c * r) % 7)) % PAL.length];
  function grid(x0, y0, cols, rows, cw, ch, gap, anim, alpha = (r) => 1 - r * 0.07) {
    let o = "";
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++)
      o += `<rect class="cell" x="${x0 + c * (cw + gap)}" y="${y0 + r * (ch + gap)}" width="${cw}" height="${ch}" rx="1" fill="${cellCol(c, r)}" opacity="${alpha(r).toFixed(2)}"${anim ? ` style="animation-delay:${(anim * c).toFixed(2)}s"` : ""}/>`;
    return o;
  }
  // a wave cut into 80 ms moments, each written down as a stack of numbers
  function figWrite(loop = false) {
    let w = "M0,45"; for (let i = 0; i <= 60; i++) { const a = 16 * Math.abs(Math.sin(i * 0.37) * Math.sin(i * 0.11 + 1)) + 2; w += ` L${i},${45 - a} `; }
    let d = ""; for (let i = 0; i <= 60; i++) { const a = 16 * Math.abs(Math.sin(i * 0.37) * Math.sin(i * 0.11 + 1)) + 2; d += `${i ? "L" : "M"}${i},${45 + a} `; }
    let ticks = ""; for (let i = 0; i <= 60; i += 10) ticks += `<line x1="${i}" x2="${i}" y1="20" y2="70" stroke="rgba(10,10,10,.25)" stroke-width=".6"/>`;
    return `<svg viewBox="0 0 220 100" class="${loop ? "" : ""}"><g ${loop ? 'class="loop"' : ""}>
      <path d="${w} L60,45 Z" fill="#ff3ea5"/><path d="${d} L60,45 Z" fill="#ff3ea5"/>${ticks}
      <text x="0" y="88">80 ms</text>
      <path d="M70,45 H92" stroke="#0a0a0a" stroke-width="1.2" ${loop ? 'class="flow"' : ""}/><path d="M89,41 L94,45 L89,49" fill="none" stroke="#0a0a0a" stroke-width="1.2"/>
      <g class="${loop ? "loopcells" : ""}">${grid(102, 10, 6, 8, 11, 7, 2, loop ? 0.18 : 0.09)}</g>
      <text x="102" y="6">1 · the words</text><text x="102" y="98">2–32 · how it sounds</text>
      <text x="184" y="48">↓ up to</text><text x="184" y="59">32 each</text></g></svg>`.replace(/class="loopcells"/, loop ? 'class="loopcells"' : "");
  }
  // 32 layers: the ones you keep, and the ones the slider took away
  function figStack(n) {
    let o = ""; const cols = 10, ch = 2.2, gap = 0.6;
    for (let c = 0; c < cols; c++) for (let r = 0; r < 32; r++)
      o += `<rect class="stackcell" x="${c * 13}" y="${10 + r * (ch + gap)}" width="11" height="${ch}" fill="${cellCol(c, r)}" opacity="${r < n ? (r === 0 ? 1 : 0.9) : 0.08}"/>`;
    const y = (k) => 10 + k * (ch + gap), per = n * 12.5;
    return `<svg viewBox="0 0 220 124">${o}
      <path d="M134,${y(0)} H140" stroke="#0a0a0a"/><text x="144" y="${y(0) + 4}">layer 1: words</text>
      ${n > 1 ? `<path d="M134,${y(1)} H138 V${y(Math.max(1, n)) - gap} H134" fill="none" stroke="#e5483d"/><text x="144" y="${Math.max((y(1) + y(n)) / 2 + 4, y(0) + 16)}" fill="#e5483d">2–${n}: voice</text>` : ""}
      <text x="0" y="122">${n} of 32 layers · ${per.toLocaleString("en")} numbers a second</text></svg>`;
  }
  // a recording up close: a dot for every tiny step of the wave, 24,000 a second
  function figRaw() {
    let o = ""; for (let i = 0; i < 72; i++) { const x = i * 3, y = 48 - 30 * Math.sin(i * 0.27) * Math.sin(i * 0.05 + 0.6); o += `<circle cx="${x}" cy="${y.toFixed(1)}" r="1.2" fill="#0a0a0a"/>`; }
    return `<svg viewBox="0 0 220 96">${o}<text x="0" y="92">each dot: one number · 24,000 a second</text></svg>`;
  }
  // the original and Mimi's copy: almost the same sound, from 60 times fewer numbers
  function figCompare() {
    return `<svg viewBox="0 0 220 96">
      <text x="0" y="12">original · 24,000 numbers a second</text>
      <rect x="0" y="18" width="210" height="14" rx="2" fill="#0a0a0a"/>
      <text x="0" y="56">Mimi’s copy · 400 a second</text>
      <rect x="0" y="62" width="3.5" height="14" rx="1" fill="#ff3ea5"/>
      <text x="10" y="73" fill="#ff3ea5">60× fewer – and it sounds the same</text></svg>`;
  }
  // a sentence → Pocket TTS writes compact frames (a codec built like Mimi) → its decoder turns them into sound
  function figClone(loop = false) {
    const W = (i) => 12 * Math.abs(Math.sin(i * 0.45) * Math.sin(i * 0.13 + 2)) + 1.5;
    let wv = ""; for (let i = 0; i <= 40; i++) wv += `${i ? "L" : "M"}${204 + i},${50 - W(i)} `;
    for (let i = 40; i >= 0; i--) wv += `L${204 + i},${50 + W(i)} `;
    const arrow = (x1, x2, label) => `<path d="M${x1},50 H${x2}" stroke="#0a0a0a" stroke-width="1.1" ${loop ? 'class="flow"' : ""}/><path d="M${x2 - 3},46.5 L${x2 + 1},50 L${x2 - 3},53.5" fill="none" stroke="#0a0a0a" stroke-width="1.1"/><text x="${(x1 + x2) / 2}" y="14" text-anchor="middle">${label}</text>`;   // above the grid, so it never runs into it
    return `<svg viewBox="0 0 250 100"><g ${loop ? 'class="loop"' : ""}>
      <text x="0" y="46" style="font: italic 12px Garamond, serif; fill: #0a0a0a">“a new</text><text x="0" y="60" style="font: italic 12px Garamond, serif; fill: #0a0a0a">sentence”</text>
      ${arrow(50, 96, "Pocket TTS")}
      ${grid(102, 24, 6, 7, 9, 5.2, 1.6, loop ? 0.18 : 0.08)}
      ${arrow(166, 198, "decoder")}
      <path d="${wv}Z" fill="#ff3ea5"/>
      <text x="102" y="90">frames, not sound</text></g></svg>`;
  }
  // the same numbers, whatever the language
  function figLang() {
    const lab = (x, t) => `<text x="${x + 18}" y="92" text-anchor="middle">${t}</text>`;
    return `<svg viewBox="0 0 220 100">${grid(0, 18, 4, 8, 7, 6, 2, 0.08)}${grid(76, 18, 4, 8, 7, 6, 2, 0.08)}${grid(152, 18, 4, 8, 7, 6, 2, 0.08)}
      ${lab(0, "English")}${lab(76, "French")}${lab(152, "Spanish")}<text x="0" y="8">the same 32 layers for every language</text></svg>`;
  }
  // the thin line at the top: how far along the path you are; and the step's name next to the title
  const STEPS = ["", "Your recording", "Mimi’s copy", "Fewer numbers", "A new sentence", "Other languages", "Your card"];
  function progress(n) {
    $("topbar").style.setProperty("--p", String(Math.min(1, n / 6)));
    $("stepname").textContent = n >= 1 ? `${Math.floor(n)} / 6 · ${STEPS[Math.floor(n)]}` : n >= 0.5 ? "Mimi is listening…" : n >= 0.3 ? "Recording" : n > 0 ? "Get ready" : "";
  }
  const READ = 8000;                               // a working card stays at least this long (ms): time to read it
  // while the server works: one card that says what is happening, with a moving figure and a bar
  function working(text, fig) {
    document.body.classList.add("busy"); guideBox = $("work"); const w = guideBox;
    w.querySelector(".fig").innerHTML = fig; w.querySelector("p").textContent = text;
    document.querySelectorAll(".guide").forEach((g) => g.hidden = g !== w);
    w.classList.remove("fresh"); void w.offsetWidth; w.classList.add("fresh");
  }
  // step 3 -> 4, "peel and repaint": the outline (what is said) lifts off; each moment becomes a bar of its colour; the
  // bars gather into one strip sorted by colour – the voice; then the new sentence is painted from that strip, each
  // moment flying out of the nearest colour and turning into the real wave. Runs on the wave's own canvas.
  const anim = new Set(); const LIFT = 2600;                    // canvases an animation draws on; phases: lift, gather (~2.8 s), hold, repaint (3–4 s)
  // o.from: the recording whose colours make the strip (default: the one on screen); o.strip: start as the strip (step 5,
  // no lift); o.labels: [while the strip waits, while painting] (default: the numbered step 3 -> 4 labels)
  function peel(cv, o = {}) {
    const t00 = performance.now(), still = o.strip ? { repaint: async () => {}, stop() {} }
      : { repaint: (r, ms) => sleep(Math.max(0, READ - (performance.now() - t00))), stop() {} };   // no animation: the card still stays READ
    const v = view(cv), w = v.w, h = v.h, dpr = v.W / v.w, r0 = o.from || rec(S.s, S.v[0]), L0 = o.strip ? 0 : LIFT;
    if (!r0 || !w || matchMedia("(prefers-reduced-motion: reduce)").matches) return still;
    const old = o.strip ? [] : marksWaves(r0, w, h, S.n).filter((m) => m.k === 1), n0 = Math.min(32, S.nShow);
    if (!o.strip && !old.length) return still;
    const { cw, X } = geo(r0, w), B = D.waves.bins, T = r0.frames * B, ri = D.recordings.indexOf(r0), lo = Math.max(1, Math.floor(n0));
    const mid = h / 2, A = h * 0.44, ease = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const hue = (r, k, f) => { if (k < 1) return 0; const [p, q] = r.paint[k - 1][f]; return Math.atan2(q / 255 - 0.5, p / 255 - 0.5); };
    const colOf = (r, n, f) => n - 1 >= 1 ? deep(r, Math.min(31, Math.floor(n) - 1), f) : [10, 10, 10];
    const amp = (f) => { let m = 0; for (let j = 0; j <= B; j++) m = Math.max(m, WV[D.waves.offsets[ri] + (lo - 1) * T + Math.min(f * B + j, T - 1)] / 255); return Math.pow(m, 0.8); };
    const bars = []; for (let f = 0; f < r0.frames; f++) { const a = amp(f); if (a > 0.08) bars.push({ f, a, c: colOf(r0, n0, f), hu: hue(r0, Math.floor(n0) - 1, f) }); }
    bars.slice().sort((p, q) => p.hu - q.hu).forEach((b, i) => b.slot = i);
    const N = bars.length, Wp = Math.min(w * 0.62, N * 12), sw = Wp / N, px = (i) => (w - Wp) / 2 + i * sw, sh = A * 0.42;
    const sil = document.createElement("canvas"); sil.width = v.W; sil.height = v.H;   // the outline – what is said – in black
    { const sg = sil.getContext("2d"); sg.scale(dpr, dpr); old.forEach((m) => m.draw(sg)); sg.setTransform(1, 0, 0, 1, 0, 0);
      sg.globalCompositeOperation = "source-in"; sg.fillStyle = "#0a0a0a"; sg.fillRect(0, 0, v.W, v.H); }
    const g = cv.getContext("2d"), t0 = performance.now(); let raf = 0, next = null, tn = 0, label = "";
    anim.add(cv);
    const frame = () => {
      const t = performance.now() - t0;
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#fff"; g.fillRect(0, 0, v.W, v.H); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const e1 = o.strip ? 1 : ease(t / LIFT), e2 = (f, i) => o.strip ? 1 : ease((t - L0 - 600 * (i / N)) / 2200);
      const e0 = ease(t / (o.strip ? 700 : 900));                                     // the wave turns into its colours...
      let used = 0;
      if (next) used = Math.min(N, Math.floor(ease((t - tn) / next.dur) * N * 1.05));
      bars.forEach((b, i) => {
        if (next && b.slot < used) return;                         // taken by the new sentence
        const k = e2(b.f, i), shimmer = next ? 1 : 1 + 0.06 * Math.sin(t / 260 + b.slot * 0.5);
        const x = X(b.f) - cw / 2 + (px(b.slot) - (X(b.f) - cw / 2)) * k, bw = cw + (sw - cw) * k;
        const bh = (b.a * A + (sh - b.a * A) * Math.max(e1, k)) * shimmer;
        g.globalAlpha = e0; g.fillStyle = rgbs(b.c); g.fillRect(x, mid - bh, bw + 0.5, 2 * bh); g.globalAlpha = 1;
      });
      if (e0 < 1) { g.globalAlpha = 1 - e0; old.forEach((m) => m.draw(g)); g.globalAlpha = 1; }
      if (!o.strip && t < LIFT) {                                    // ...while its outline, what is said, lifts off in black
        const k = ease(t / LIFT); g.save(); g.setTransform(1, 0, 0, 1, 0, -k * v.H * 0.4); g.globalAlpha = 0.85 * Math.sin(Math.PI * Math.min(1, t / LIFT));
        g.drawImage(sil, 0, 0); g.restore(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      if (next) {                                                  // the new sentence, moment by moment, out of the strip
        const { list, cw2, X2, src } = next;
        list.forEach((m, j) => {
          const tj = tn + (j / list.length) * next.dur, k = ease((t - tj) / 420);
          if (k <= 0) return;
          if (k >= 1) return m.draw(g);
          const s0 = src[j], x = px(s0) + (X2(j) - cw2 / 2 - px(s0)) * k, bw = sw + (cw2 - sw) * k, bh = sh + (next.amp[j] * A - sh) * k;
          g.fillStyle = rgbs(next.col[j]); g.fillRect(x, mid - bh, bw + 0.5, 2 * bh);
        });
      }
      label = o.labels ? o.labels[next ? 1 : 0] : w < 520 ? (next ? "3 · a new sentence, same colours" : t < LIFT ? "1 · the words lift off" : "2 · what stays: the voice’s colours")
        : next ? "3 · Pocket TTS paints a new sentence with the same colours" : t < LIFT ? "1 · What is said lifts off: the shape of the words"
        : "2 · What stays is the voice: its colours, gathered in one strip";
      g.font = `${Math.min(15, 10 + w / 160)}px Mono, monospace`; const lw = g.measureText(label).width;
      g.fillStyle = "rgba(255,255,255,.9)"; g.fillRect(10, 4, lw + 12, 22); g.fillStyle = "#0a0a0a"; g.fillText(label, 16, 20);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const stop = () => { cancelAnimationFrame(raf); anim.delete(cv); views.forEach((x) => x.key = null); };
    return {
      stop,
      // the new recording r: once at least `minMs` have passed since the start, paint it out of the strip
      async repaint(r, minMs) {
        const wait = Math.max(o.strip ? 0 : 3000, minMs) - (performance.now() - t0); if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
        if (!r.own) { base = r; placed.clear(); }                  // the new sentence's own place, as render() would set
        const list = marksWaves(r, w, h, S.n).filter((m) => m.k === 1); if (!list.length) return stop();
        const { cw: cw2, X: X2 } = geo(r, w), T2 = r.frames * B, r2 = D.recordings.indexOf(r);
        const am = (f) => { let m = 0; for (let j = 0; j <= B; j++) m = Math.max(m, WV[D.waves.offsets[r2] + 31 * T2 + Math.min(f * B + j, T2 - 1)] / 255); return Math.pow(m, 0.8); };
        const col = list.map((_, f) => colOf(r, S.n, f)), hu = list.map((_, f) => hue(r, Math.min(31, S.n - 1), f));
        const byHue = bars.slice().sort((p, q) => p.hu - q.hu).map((b) => b.hu);
        const src = hu.map((x) => { let best = 0; byHue.forEach((y, i) => { if (Math.abs(y - x) < Math.abs(byHue[best] - x)) best = i; }); return best; });
        const dur = Math.min(4000, Math.max(3000, list.length * 70));
        next = { list, cw2, X2, src, col, amp: list.map((_, f) => am(f)), dur }; tn = performance.now() - t0;
        await new Promise((ok) => setTimeout(ok, dur + 1500));     // a moment on the finished wave
        stop();
      },
    };
  }
  // step 4: the same stage, now with a sentence you never said – your clone (or the sample voice) – and the same slider
  async function goClone() {
    stopAll(); stopSay(); if (S.v[0] === orig.v && S.s === orig.s) snapWave();
    const you = fromSample ? D.voices[sampleV] : null;
    progress(3.5);
    glide(() => working(`Pocket TTS is writing a new sentence in ${you ? `${you}’s` : "your"} voice. Not sample by sample: like Mimi, it works in moments, one compact frame after another, and a decoder built like Mimi’s turns them into sound. Then Mimi writes that sound down as its own numbers, so you can slide the layers again.`, figClone(true)));
    into("work");
    const morph = peel(rows[0].querySelector("canvas"));
    S.n = 32; S.nShow = 32; $("n").value = 32;
    if (fromSample) {
      wprog.start(13, "Pocket TTS is writing", true);              // as long as the peel-and-repaint animation
      await waves(); S.s = EN; S.v = [sampleV];
      await morph.repaint(rec(S.s, S.v[0]), 8000);
    } else {
      wprog.start(14, "Pocket TTS is writing your clone"); const tw = performance.now();
      try {
        const res = await fetch(`${SERVER}/api/clone?id=${lastId}&s=${EN}`, { method: "POST" });
        await new Promise((ok) => setTimeout(ok, Math.max(0, READ - (performance.now() - tw))));
        if (!res.ok) throw new Error(res.status);
        const o = await res.json(); addYou(o, CLONE); S.s = EN; S.v = [CLONE];
        await morph.repaint(rec(S.s, S.v[0]), 8000);
      } catch (e) {
        morph.stop(); wprog.stop(); document.body.classList.remove("busy"); $("work").querySelector("p").textContent = "The clone did not come back from the server – try again in a moment.";
        setTimeout(() => guide(3), 2500); return;
      }
    }
    wprog.done(); rows.forEach((row) => row.querySelector("select").value = S.v[0]); views.forEach((v) => v.key = null);
    render(); guide(4);
  }
  function backToYou() {
    stopAll(); S.s = orig.s; S.v = [orig.v]; rows.forEach((row) => row.querySelector("select").value = orig.v);
    views.forEach((v) => v.key = null); render(); guide(3);
  }
  // desktop: the wave gets the height the step leaves free, so the step fits the window (no scrolling)
  function fit() {
    const b = document.body;
    if (showAll || matchMedia("(max-width: 700px)").matches) return b.style.removeProperty("--wave");
    const im = $("cardimg");
    if (step === 6 && im && im.offsetParent && im.clientHeight) {   // the end: the card as large as the window allows
      const m = document.querySelector("main"), rest = m.offsetTop + m.offsetHeight - im.clientHeight;
      const room = im.parentElement.clientWidth - im.nextElementSibling.offsetWidth - 22;
      const w = Math.round(Math.max(320, Math.min(room, (innerHeight - rest - 4) * 1200 / 630)));
      if (Math.abs(w - im.clientWidth) > 2) im.style.flexBasis = `${w}px`;
      return;
    }
    const sw = [...document.querySelectorAll("#saylangs .sw")].filter((c) => c.offsetParent && c.clientHeight);
    if (step === 5 && sw.length) {
      const m = document.querySelector("main"), rest = m.offsetTop + m.offsetHeight - sw.reduce((a, c) => a + c.clientHeight, 0);
      const h = Math.round(Math.max(70, Math.min(340, (innerHeight - rest - 4) / sw.length)));
      if (Math.abs(h - sw[0].clientHeight) > 2) { b.style.setProperty("--sw", `${h}px`); sayWaves(); }
      return;
    }
    const cv = [$("orig"), rows[0].querySelector("canvas")].find((c) => c.offsetParent && c.clientHeight);
    if (!cv) return;
    const m = document.querySelector("main"), rest = m.offsetTop + m.offsetHeight - cv.clientHeight;
    const h = Math.round(Math.max(120, Math.min(620, innerHeight - rest - 4)));
    if (Math.abs(h - cv.clientHeight) > 2) { b.style.setProperty("--wave", `${h}px`); render(); drawOrig(); }
  }
  addEventListener("resize", () => fit());
  function guide(n) {
    document.body.classList.remove("busy");
    const more = (canClone && lastId) || fromSample;                    // a clone, or the sample voice saying more
    const you = fromSample ? D.voices[sampleV] : "you", yours = fromSample ? `${D.voices[sampleV]}’s` : "your";
    if (n >= 4 && step >= 1 && step <= 3 && S.v[0] === orig.v && S.s === orig.s) snapWave();   // leaving your voice: keep its full-colour wave for the card
    if (n >= 5 || n < 2) stopAll();                                   // the loop belongs to steps 2–4
    if (n === 5) { $("sayn").value = S.n; const from = step === 4 ? rec(S.s, S.v[0]) : null; setTimeout(() => sayWaves(from), 450); }                          // French and Spanish: as many layers as you chose
    progress(n);
    if (n >= 1) $("live").hidden = true;                          // the recording's own wave: gone once Mimi's is there
    const same = n === step && guideBox; step = n;
    if (!same && (n === 2 || n === 4 || n === 5)) document.body.classList.add("cue"); else if (!same) document.body.classList.remove("cue");   // the play button asks first
    if (n === 6) setTimeout(showCard, 50);
    if (!same && n >= 1 && n <= 4 && PHONE()) phoneTop();
    else if (!same && n === 2) setTimeout(() => { const r = $("rowA").getBoundingClientRect();   // the copy sweeps out here: the waves in view, not the card
      if (r.top < 60 || r.bottom > innerHeight) scrollBy({ top: r.top - 70, behavior: "smooth" }); }, 420);
    else if (!same && n === 1) setTimeout(() => { const o = $("orig").getBoundingClientRect(), c = $("say1").getBoundingClientRect();
      // the black wave's top in view first; then as much of the card as fits
      const d = Math.max(Math.min(c.bottom - innerHeight + 24, o.top - 70), o.top - 70 > 0 ? 0 : o.top - 70);
      if (Math.abs(d) > 8) scrollBy({ top: d, behavior: "smooth" }); }, 420);
    else if (!same && n >= 1 && n <= 3) into("say1");
    if (n === 1) setTimeout(() => { drawOrig(); if (origFresh) { origFresh = false; playOrig(); } }, 450);   // first the original, as the microphone heard it
    if (n !== 1) stopOrig();
    if (!same && n === 2) { compare(skipSweep ? "show" : "extract"); skipSweep = false; }   // after step 1's rebuild: no second sweep
    else if (n === 3 && !cmp.on) compare("show");
    if (n !== 2 && n !== 3) uncompare();
    if (!same && n === 4) into("say1");
    if (!same && n === 6) setTimeout(() => scrollTo({ top: 0, behavior: "smooth" }), 60);   // a new phase: from its top
    if (!same && n === 5 && PHONE()) setTimeout(() => { const t = $("saylist").getBoundingClientRect().top - 60;   // a phone: the languages being painted
      if (Math.abs(t) > 8) scrollBy({ top: t, behavior: "smooth" }); }, 420);
    else if (!same && n === 5) into("say3");                    // French/Spanish: its text, not the top
    const w = fromSample ? `${D.voices[sampleV]}’s` : "your";    // the sample voice isn't "your voice"
    document.querySelectorAll(".whose").forEach((e) => e.textContent = w);
    document.querySelectorAll(".Whose").forEach((e) => e.textContent = w[0].toUpperCase() + w.slice(1));
    $("sayh").textContent = fromSample ? `${D.voices[sampleV]}, saying a new sentence` : "Your voice, saying something you never said";
    glide(() => {
      document.body.classList.toggle("intro", n === 0 && !showAll); document.body.dataset.step = n; if (n >= 1 && n <= 2) render();
      const rb = $("record");
      if (n >= 1 && !mr) { rb.className = "linkish mono"; rb.textContent = fromSample ? "● record your own voice instead" : "↺ record again"; }
      if (n === 0) guideBox = null;
      if (n === 1) tell("say1", `<b>This is ${fromSample ? `${you}’s recording` : "your recording"}</b>, just as the microphone heard it: 24,000 numbers a second, one for every tiny step of the sound wave. Listen to it once more – then let Mimi make its copy.`,
        [["▶\uFE0E Listen again", playOrig], ["Next step: Mimi’s copy →", makeCopy, true]], figRaw());
      if (n === 2) tell("say1", `<b>Mimi’s copy</b>, below the original: ${yours} voice rebuilt from nothing but numbers, 12.5 moments a second, each a stack of up to 32. Play both: can you hear a difference? Hardly – yet the copy needs only 400 numbers a second instead of 24,000. <b>The colours are the voice:</b> each moment is coloured by how it sounds – the numbers that describe the voice, not the words – so voices that sound alike get alike colours. Press play above the waves – it repeats until you stop it – and drag the slider down while it plays: how far can Mimi compress ${fromSample ? `${you}’s voice before ${you} stops sounding like ${you}` : "your voice before you stop sounding like you"}?`,
        [["⇅ Lay them on top", () => compare()]], figCompare());   // the play button above the waves is the only one
      if (n === 3) tell("say1", slideText(S.n),
        [["⇅ Lay on top of the original", () => compare()], more ? [fromSample ? "Next step: a new sentence →" : "Next step: your clone →", goClone, true] : ["Next step: your card →", () => guide(6), true]], figStack(S.n));
      if (n === 4) tell("say1", `${fromSample ? `${you} again – a new sentence,` : "Your voice, saying something you never said –"} generated by Pocket TTS, frame by frame, in a codec built like Mimi – then written down by Mimi as numbers again. Press play above the wave – it repeats – and slide the layers while it plays.`,
        [["← back", backToYou], ["Next step: French and Spanish →", () => guide(5), true]], figStack(S.n));
      if (n === 5) tell("say3", "Mimi’s numbers don’t know which language they carry: Mimi writes French down as easily as English. So the same voice can speak French and Spanish – only Pocket TTS needs a model for each language.",
        [["← back", () => guide(4)], ["Next step: your card →", () => guide(6), true]], figLang());
      if (n === 6) guideBox = null;
      reveal(n);
      requestAnimationFrame(fit);
    });
  }
  // while sliding (steps 2–3): what this many layers cost, and what is left of the voice
  function slideText(n) {
    const v = fromSample ? "the voice" : "your voice", per = n * 12.5, kb = n * 137.5 / 1000, x = Math.round(384 / kb);
    const cost = `<b>${n} layer${n > 1 ? "s" : ""}</b> – ${per.toLocaleString("en")} numbers a second, ${kb < 1 ? kb.toFixed(2) : kb.toFixed(1)} kbit/s: compressed ${x.toLocaleString("en")}× against plain audio.`;
    if (n === 1) return `${cost} Only the caption is left: the words, but not ${v}. Play it: it sounds robotic – you can still make out what is said, but nobody says it. So the wave turns black, with no colour of a voice.`;
    if (n <= 4) return `${cost} ${v[0].toUpperCase() + v.slice(1)} starts to come back – rough, but there. Watch the colours shift: each new layer tells Mimi more about how it sounds.`;
    if (n <= 12) return `${cost} Somewhere here the voice returns – ${fromSample ? "can you tell who it is?" : "do you recognise yours?"} Moshi, built on Mimi, speaks with 8.`;
    if (n < 32) return `${cost} Each layer now adds less – fine detail you barely hear.`;
    return `${cost} Mimi’s full copy – and still a fraction of the audio.`;
  }
  // ---------- the share card: your wave, one line, the address – to send or post ----------
  let waveSnap = null, cardCanvas = null;
  function snapWave() {
    const cv = rows[0].querySelector("canvas"); if (!cv.clientWidth) return;
    const was = cmp.on; cmp.on = false;                         // the card shows Mimi's copy alone, not the comparison
    stopAll(); S.n = 32; S.nShow = 32; S.ink = true; $("n").value = 32; render();   // all 32 layers: every colour
    const c = document.createElement("canvas"); c.width = cv.width; c.height = cv.height; c.getContext("2d").drawImage(cv, 0, 0); waveSnap = c; cmp.on = was;
  }
  async function showCard() {
    const box = $("card"); if (!waveSnap) { box.hidden = true; return; }
    await document.fonts.ready;
    const W = 1200, H = 630, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
    g.fillStyle = "#fffdf8"; g.fillRect(0, 0, W, H);
    const r = rec(orig.s, orig.v), F = r ? r.frames : 0, fmt = (x) => x.toLocaleString("en"), me = $("cname").value.trim().slice(0, 24);
    const name = fromSample ? D.voices[sampleV] : me || null;   // your own voice: your name, if you typed one
    g.fillStyle = "#0a0a0a"; g.font = '600 50px "Inter", sans-serif';
    const title = name ? `${name}’s voice, as Mimi writes it` : "My voice, as Mimi writes it";
    while (g.measureText(title).width > W - 112 && parseInt(g.font.slice(4)) > 30) g.font = `600 ${parseInt(g.font.slice(4)) - 2}px "Inter", sans-serif`;
    g.fillText(title, 56, 96);
    const ww = W - 112, wh = Math.min(330, ww * waveSnap.height / waveSnap.width);
    g.save(); g.beginPath(); g.roundRect(56, 128, ww, wh, 8); g.clip(); g.drawImage(waveSnap, 56, 128, ww, wh); g.restore();
    g.font = 'italic 34px "Garamond", serif';
    g.fillText(F ? `${(F * 0.08).toFixed(1)} seconds of ${name ? "speech" : "me"}: ${fmt(F * 8)} numbers at 8 layers.` : "A voice in 100 numbers a second.", 56, 128 + wh + 54);
    g.font = '28px "Garamond", serif'; g.globalAlpha = 0.75;
    g.fillText(F ? `Plain audio needs ${fmt(F * 1920)} – and it still sounds like ${name ? name : "me"}.` : "", 56, 128 + wh + 96);
    g.globalAlpha = 0.6; g.font = '20px "Mono", monospace';
    g.fillText("itsmikato.github.io/mimi-desk/paint  ·  Mimi by Kyutai" + (fromSample && me ? `  ·  shared by ${me}` : ""), 56, H - 34);
    cardCanvas = c; $("cardimg").onload = () => requestAnimationFrame(fit); $("cardimg").src = c.toDataURL("image/png"); box.hidden = false;
  }
  let cardT = 0; $("cname").oninput = () => { clearTimeout(cardT); cardT = setTimeout(showCard, 150); };   // the card follows the name
  $("share").onclick = () => cardCanvas && cardCanvas.toBlob(async (blob) => {
    const slug = $("cname").value.trim().toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const file = new File([blob], fromSample ? "mimi-voice.png" : slug ? `${slug}-voice-by-mimi.png` : "my-voice-by-mimi.png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ files: [file], title: "My voice, as Mimi writes it", url: "https://itsmikato.github.io/mimi-desk/paint/" }); return; } catch {}
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
  }, "image/png");
  // step 1 → 2: the slider glides in. After step 1's animation its canvas (drawn in step 2's layout) glides into
  // step 2's wave canvas: both carry the same view-transition name for this one glide
  async function copy() {
    S.n = 32; S.nShow = 32; S.ink = true; $("n").value = 32;
    const to = $("rowA").querySelector("canvas"), r = rec(S.s, S.v[0]);
    if (skipSweep && to && r) {
      try { await envFor(r); } catch {}                          // the original's outline ready, so step 2 draws at once
      $("orig").style.viewTransitionName = "handover"; to.style.viewTransitionName = "handover";
      setTimeout(() => { $("orig").style.viewTransitionName = ""; to.style.viewTransitionName = ""; }, 1600);
    }
    guide(2);
  }
  // the full article: every part at once, with its explanations, for reading rather than a guided try
  function article() { showAll = true; stopAll(); glide(() => { document.body.classList.remove("intro"); document.body.classList.add("all"); reveal(99); });
    setTimeout(() => $("explain") && $("explain").scrollIntoView({ behavior: "smooth", block: "start" }), 500); }
  // the full article is Part 2 (../): both links go there
  if (showAll) document.body.classList.add("all");
  guide(0);
  $("clone2").onclick = goClone;
  // a bar for the waits: timed to how long each step usually takes (the server can't report progress),
  // it eases towards the end and jumps to full when the answer arrives
  const mkProg = (el) => {
    const fill = el.querySelector("i"), lab = el.querySelector("span"); let raf = 0, floor = 0, hide = 0;
    const stop = () => { cancelAnimationFrame(raf); clearTimeout(hide); el.hidden = true; fill.style.width = "0%"; };
    return {
      start(T, what, linear = false) {
        cancelAnimationFrame(raf); clearTimeout(hide); floor = 0; el.hidden = false; const t0 = performance.now();
        const step = () => {
          const t = (performance.now() - t0) / 1000;
          const p = Math.max(floor, linear ? Math.min(1, t / T) : 1 - Math.exp(-2.3 * t / T));
          fill.style.width = (p * 100).toFixed(1) + "%";
          lab.textContent = `${what} · ${t < T ? `about ${Math.ceil(T - t)} s left` : "almost there"}`;
          raf = requestAnimationFrame(step);
        };
        step();
      },
      atLeast(p) { floor = p; },
      done() { cancelAnimationFrame(raf); fill.style.width = "100%"; hide = setTimeout(stop, 350); },
      stop,
    };
  };
  const prog = mkProg($("prog")), wprog = mkProg($("wprog"));
  // Recording keeps the microphone's raw samples (Web Audio), with no MediaRecorder file in between: Safari's
  // recorded files don't always decode back, and raw samples are what the server wants anyway.
  let mr = null, lastTake = "", asking = false;
  const DEBUG = /[?&]debug/.test(location.search);
  const showDebug = (t) => { let e = $("debug"); if (!e) { e = document.createElement("pre"); e.id = "debug";
    e.style.cssText = "white-space:pre-wrap;font:12px/1.4 monospace;color:#555;margin:8px 0"; $("record").parentNode.appendChild(e); } e.textContent = t; };
  // the samples come from an AudioWorklet (its own audio thread, so drawing the page never drops any);
  // older browsers fall back to a ScriptProcessor
  const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
    process(i) { const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } });`;
  let tapReady = null;
  async function tapNode(ac, push) {
    try {
      if (!ac.audioWorklet) throw 0;
      tapReady = tapReady || ac.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: "application/javascript" })));
      await tapReady;
      const n = new AudioWorkletNode(ac, "tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
      n.port.onmessage = (e) => push(e.data); return n;
    } catch {
      tapReady = null;
      const n = ac.createScriptProcessor(4096, 1, 1);
      n.onaudioprocess = (e) => push(new Float32Array(e.inputBuffer.getChannelData(0))); return n;
    }
  }
  // Safari needs the "play-and-record" audio session to record once the page has played sound. On the iPhone it is set
  // only while recording (otherwise sound comes out of the earpiece). On the Mac, switching it as a take starts made Safari
  // rebuild its audio mid-take – a gap and a jump in level – so there it is set once, before any sound, and kept.
  const MAC_SAFARI = !!navigator.audioSession && navigator.maxTouchPoints === 0;
  const setSession = (t) => { try { navigator.audioSession.type = t; } catch {} };
  if (MAC_SAFARI) setSession("play-and-record");
  const session = (t) => { if (navigator.audioSession && !MAC_SAFARI) setSession(t); }; const MAX_REC = 6;              // seconds: the sentences take 2–4 s to read
  // while you speak: your voice draws itself, left to right over the 6 seconds (louder = taller; scaled to your
  // own loudest so far, so a quiet microphone still draws)
  function liveWave() {
    const cv = $("live"), dpr = devicePixelRatio || 1; cv.hidden = false;
    const w = cv.clientWidth, h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext("2d"); g.scale(dpr, dpr);
    const pts = []; let top = 1e-4;
    const draw = () => {                                       // the same black wave as after recording, growing as you speak
      g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
      const L = 16, cw = w - 2 * L, mid = h / 2, A = h * 0.44, y = (m) => Math.pow(m / top, 0.8) * A;
      g.beginPath(); g.moveTo(L, mid); pts.forEach(([f, m]) => g.lineTo(L + f * cw, mid - y(m)));
      for (let i = pts.length - 1; i >= 0; i--) g.lineTo(L + pts[i][0] * cw, mid + y(pts[i][1]));
      g.closePath(); g.fillStyle = "#0a0a0a"; g.fill();
      if (pts.length) { g.fillStyle = "#e5483d"; g.fillRect(L + pts[pts.length - 1][0] * cw, 6, 2, h - 12); }
    };
    draw();
    return {
      add(f, m) { pts.push([Math.min(1, f), m]); top = Math.max(top, m); draw(); },
      done() { setTimeout(() => { if (!mr) cv.hidden = true; }, 400); },
    };
  }
  $("record").onclick = async () => {
    if (mr) return mr.stop();
    if (asking) return;                                          // Safari refuses a second request while it asks
    stopAll(); const ac = audio(); ac.resume();                 // inside the tap, or iOS keeps audio suspended
    let stream; asking = true;
    session("play-and-record");                                  // Safari: a page that has played sound is set to playback only
    note("allow the microphone when your browser asks");
    const md = navigator.mediaDevices;
    try { stream = await md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }   // no auto gain: Safari's jumps mid-sentence; the server evens the level
    catch (err) {
      if (err && err.name !== "NotAllowedError") try { stream = await md.getUserMedia({ audio: true }); } catch (e2) { err = e2; }   // once more, plainly
      if (!stream) { asking = false; session("auto"); prog.stop(); return note(err && err.name === "NotAllowedError" ? "no microphone allowed – allow it in the browser's settings for this site and try again"
        : `the microphone did not start (${err && err.name || "error"}${err && err.message ? ": " + err.message : ""}) – try again, or the sample voice`); }
    }
    asking = false;
    const track = stream.getAudioTracks()[0], got = () => { try { return track.getSettings() || {}; } catch { return {}; } };
    if (got().autoGainControl || got().echoCancellation)        // Mac Safari may keep its voice processing: ask again
      try { await track.applyConstraints({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }); } catch {}
    const st = got(), sess = navigator.audioSession ? navigator.audioSession.type : "no session";
    await ac.resume();
    if (step >= 1) { toStart(false); $("record").className = "pill rec"; }   // a new take: the old one leaves the screen
    // a short countdown, with the sentence to say on screen, so nobody is caught mid-breath
    { const b = $("record"); glide(() => { document.body.classList.add("asked", "go", "recmode"); progress(0.2); render(); }); b.classList.add("count"); asking = true;
      for (const c of ["3", "2", "1"]) { b.textContent = c; note("Get ready to read the sentence"); await new Promise((ok) => setTimeout(ok, 900)); }
      b.classList.remove("count"); asking = false; }
    const s = S.s, btn = $("record"), chunks = [], src = ac.createMediaStreamSource(stream);
    const tap = await tapNode(ac, (d) => { if (mr) chunks.push(d); }), mute = ac.createGain(); mute.gain.value = 0;
    src.connect(tap); tap.connect(mute); mute.connect(ac.destination);   // a processor only runs when connected through
    const t0 = performance.now();
    const an = ac.createAnalyser(); an.fftSize = 2048; src.connect(an);
    let timer = 0;
    mr = { stop() {
      if (!mr) return; mr = null; clearTimeout(timer); prog.stop(); btn.classList.remove("on"); document.body.classList.remove("recmode", "speaking");
      try { src.disconnect(); tap.disconnect(); mute.disconnect(); } catch {}
      stream.getTracks().forEach((t) => t.stop()); session("auto");   // back to normal output (not the iPhone's earpiece)
      const n = chunks.reduce((a, c) => a + c.length, 0), buf = ac.createBuffer(1, Math.max(1, n), ac.sampleRate);
      const d = buf.getChannelData(0); let o = 0; for (const c of chunks) { d.set(c, o); o += c.length; }
      let pk = 0; for (let i = 0; i < d.length; i += 7) pk = Math.max(pk, Math.abs(d[i]));
      lastTake = `peak ${pk.toFixed(3)} · ${(n / ac.sampleRate).toFixed(1)} of ${((performance.now() - t0) / 1000).toFixed(1)} s at ${ac.sampleRate} Hz · audio ${ac.state}`;
      if (DEBUG) {                                                 // ?debug: what the browser applied, and the level every ½ s
        const h = ac.sampleRate >> 1, lv = [];
        for (let i = 0; i + h <= n; i += h) { let e = 0; for (let j = i; j < i + h; j++) e += d[j] * d[j]; lv.push(Math.round(10 * Math.log10(e / h + 1e-12))); }
        showDebug(`${lastTake} · agc ${st.autoGainControl} ec ${st.echoCancellation} ns ${st.noiseSuppression} mic ${st.sampleRate || "?"} Hz · ${sess} · ${tap.port ? "worklet" : "script"} · dB ${lv.join(" ")}`);
      }
      if ((navigator.audioSession && !MAC_SAFARI) || /iP(hone|ad|od)/.test(navigator.userAgent)) { stopAll(); freshAudio(); }   // after the session switch: a fresh context (see audio())
      submit(async () => buf, s);
    } };
    glide(() => { btn.className = "pill rec on"; btn.textContent = "■ Stop"; $("sample").hidden = true; document.body.classList.add("asked", "go"); });
    note("Speak now – read the sentence"); document.body.classList.add("speaking");
    prog.start(MAX_REC, "recording", true); progress(0.3);
    timer = setTimeout(() => mr && mr.stop(), MAX_REC * 1000);
    // stop by itself after about a second of quiet, once you have spoken: the take is as long as your speech
    const fb = new Float32Array(an.fftSize); let heard = false, peak = 0, quiet = 0, last = performance.now();
    const lw = liveWave();
    const watch = () => {
      if (!mr) return lw.done();
      an.getFloatTimeDomainData(fb); let en = 0, pk = 0; for (const x of fb) { en += x * x; pk = Math.max(pk, Math.abs(x)); }
      const rms = Math.sqrt(en / fb.length), now = performance.now(); peak = Math.max(peak, rms);
      lw.add((now - t0) / 1000 / MAX_REC, pk);
      if (rms > 0.015) heard = true;                          // (no auto gain: quieter input)
      quiet = heard && rms < Math.max(0.01, peak * 0.12) ? quiet + now - last : 0; last = now;
      if (quiet > 1100) return mr.stop();
      requestAnimationFrame(watch);
    };
    watch();
  };
  // a take (your recording, or a sample voice) goes to the server and starts the path
  // the server wants 24 kHz mono: the browser resamples; if it can't (older Safari), a plain interpolation does
  async function to24k(raw) {
    if (raw.sampleRate === 24000) return raw.getChannelData(0);
    try {
      const off = new OfflineAudioContext(1, Math.ceil(raw.duration * 24000), 24000);
      const src = off.createBufferSource(); src.buffer = raw; src.connect(off.destination); src.start();
      return (await off.startRendering()).getChannelData(0);
    } catch {
      const x = raw.getChannelData(0), r = raw.sampleRate / 24000, y = new Float32Array(Math.floor(x.length / r));
      for (let i = 0; i < y.length; i++) { const t = i * r, j = Math.floor(t), f = t - j; y[i] = x[j] * (1 - f) + (x[j + 1] || 0) * f; }
      return y;
    }
  }
  // after recording: first the recording itself, in black, as the microphone heard it. Mimi's copy is made on the
  // server in the meantime, and shown when you ask for it.
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const errText = (e) => e.message === "silent" ? `That was silent – check the microphone and record again. (${lastTake})`
    : e.name === "TypeError" ? "The Mimi server did not answer – record again in a minute."
    : /^\d+$/.test(e.message) ? `The Mimi server answered with an error (${e.message}) – record again.`
    : `The recording could not be read (${e.name}: ${e.message}) – record again, or try the sample voice.`;
  // a take that failed (silent, or the server didn't answer): back to the start – one record button, the reason under
  // it, no empty wave and no second "record again" in a card
  function takeFailed(e) {
    toStart(); glide(() => { $("sample").hidden = false; note(errText(e)); });
  }
  // back to the start: no old recording, copy or card on screen (a failed take, or a new take after one)
  function toStart(button = true) {
    stopAll(); stopOrig(); origBuf = null; copyJob = null; origFresh = false; shown = 0; takeRun++;   // a copy still being made is dropped
    if (S.v[0] === YOU || S.v[0] === CLONE) S.v = [0];          // the sentence to read, not the old take's heading
    if (!showAll) document.querySelectorAll("[data-show]").forEach((el) => { if (+el.dataset.show >= 1) el.classList.add("later"); });
    document.querySelectorAll(".guide").forEach((g) => g.hidden = true);
    guide(0);
    if (button) glide(() => { const rb = $("record"); rb.className = "pill rec"; rb.textContent = "● Record again"; rb.disabled = false; render(); });
  }
  async function submit(getRaw, s) {
    const btn = $("record"); $("sample").hidden = true; note("");
    let raw; try { raw = await getRaw(); } catch (e) { note(errText(e)); return; }
    origBuf = raw; origFresh = true; fromSample = false; S.s = s; lastS = s; cmp.on = false;
    const job = {}; copyJob = job;
    job.p = (async () => {
      await waves(); const pcm = await to24k(raw); let res;
      for (let tries = 0; tries < 12; tries++) {                // 503 while the server is still loading Mimi
        res = await fetch(`${SERVER}/api/voice?s=${s}`, { method: "POST", body: pcm.buffer });
        if (res.status !== 503) break; await sleep(5000);
      }
      if (res.status === 422) throw new Error("silent");
      if (!res.ok) throw new Error(res.status);
      return res.json();
    })();
    job.p.catch((e) => { if (copyJob === job && step === 1 && !document.body.classList.contains("busy")) takeFailed(e); });
    btn.className = "linkish mono"; btn.textContent = "↺ record again"; btn.disabled = false;
    render(); guide(1);
  }
  function applyCopy(o) {
    addYou(o); closest = o.closest; S.v = [YOU]; orig = { s: S.s, v: YOU }; waveSnap = null;
    rows.forEach((row, i) => row.querySelector("select").value = S.v[i]); views.forEach((v) => v.key = null);
    lastId = o.id; sayVoices();
  }
  // the button "Make Mimi's copy": the working card (long enough to read), then the copy and the comparison
  async function makeCopy() {
    stopAll(); stopOrig(); const t0 = performance.now(), you = fromSample ? D.voices[sampleV] : null;
    progress(1.5);
    glide(() => working(`Mimi is listening${you ? ` to ${you}` : ""}. It cuts the recording into moments of 80 ms – 12.5 a second – and writes each one down as a stack of up to 32 numbers. From those numbers alone, it then rebuilds the sound: its copy.`, figWrite(true)));
    into("work");
    const run = ++takeRun, live = () => run === takeRun;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches, cut = { r: fromSample ? rec(S.s, S.v[0]) : null, t3: Infinity, on: !still };
    (function frame() { if (!cut.on || !live()) return; drawCut(performance.now() - t0, cut); requestAnimationFrame(frame); })();
    let o = null;
    if (fromSample) wprog.start(13.4, "Mimi is writing it down", true);
    else {
      wprog.start(13.4, "Mimi is writing you down");
      try { o = await copyJob.p; } catch (e) {
        cut.on = false; if (!live()) return; wprog.stop(); document.body.classList.remove("busy"); takeFailed(e); return; }
      if (!live()) return;
      cut.r = o; cut.tr = performance.now() - t0;              // the stacks take their colours from now
    }
    cut.t3 = Math.max(CUT.rebuild, (cut.tr || 0) + 2400);       // the rebuild starts once the stacks have their colours
    await sleep(Math.max(0, (still ? READ : cut.t3 + CUT.tail) - (performance.now() - t0)));
    cut.on = false; if (!live()) return;                       // a new take started meanwhile
    if (o) applyCopy(o); wprog.done(); await sleep(350); skipSweep = !still; copy();
  }
  // the recording's outline, trimmed like the server trims it and drawn like step 2 draws its waves: the loudest sample
  // in every 1/12 of a moment, joined smoothly (per pixel it would be spiky). up[c]: 0..1 per column; top[k]: per moment
  let shapeC = null;
  function origShape(w) {
    if (shapeC && shapeC.buf === origBuf && shapeC.w === w) return shapeC;
    const x = origBuf.getChannelData(0), sr = origBuf.sampleRate; let mx = 1e-9; for (let i = 0; i < x.length; i += 3) mx = Math.max(mx, Math.abs(x[i]));
    let a = 0, b = x.length - 1; while (a < b && Math.abs(x[a]) < 0.011 * mx / 0.9) a++; while (b > a && Math.abs(x[b]) < 0.011 * mx / 0.9) b--;
    const pad = Math.round(sr * 0.05); a = Math.max(0, a - pad); b = Math.min(x.length, b + pad);
    const B = (D.waves && D.waves.bins) || 12, bl = sr * 0.08 / B, nb = Math.max(1, Math.ceil((b - a) / bl)), bm = new Float32Array(nb);
    for (let i = 0; i < nb; i++) { let m = 0; for (let j = Math.floor(a + i * bl), e = Math.min(b, Math.floor(a + (i + 1) * bl)); j < e; j++) m = Math.max(m, Math.abs(x[j])); bm[i] = m / mx; }
    const L = 16, cols = Math.max(1, Math.round(w - 2 * L)), per = (b - a) / cols, up = new Float32Array(cols);
    for (let c = 0; c < cols; c++) { const q = Math.max(0, Math.min(nb - 1, (c + 0.5) * per / bl - 0.5)), i = Math.floor(q), f = q - i;
      up[c] = Math.pow(bm[i] + (bm[Math.min(nb - 1, i + 1)] - bm[i]) * f, 0.8); }
    const seg = sr * 0.08 / per, n = Math.max(1, Math.ceil(cols / seg)), top = [];
    for (let k = 0; k < n; k++) { let m = 0; for (let c = Math.floor(k * seg); c < Math.min(cols, (k + 1) * seg); c++) m = Math.max(m, up[c]); top.push(m); }
    return shapeC = { buf: origBuf, w, a, b, L, cols, up, seg, n, top };
  }
  // the recording as the microphone heard it, in black, with a red line while it plays
  function drawOrig(at = -1) {
    const cv = $("orig"); if (!origBuf || !cv.clientWidth) return;
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    const { a, b, L, cols, up } = origShape(w), mid = h / 2, A = h * 0.44;
    g.beginPath(); g.moveTo(L, mid - up[0] * A); for (let c = 1; c < cols; c++) g.lineTo(L + c, mid - up[c] * A); for (let c = cols - 1; c >= 0; c--) g.lineTo(L + c, mid + up[c] * A);
    g.closePath(); g.fillStyle = "#0a0a0a"; g.fill();
    if (at >= 0) { const px = L + Math.min(1, Math.max(0, (at * origBuf.sampleRate - a) / (b - a))) * cols; g.fillStyle = "#e5483d"; g.fillRect(px - 1, 6, 2, h - 12); }
  }
  // step 1 -> 2, while Mimi works, one smooth motion in readable phases:
  //   1 · cut: gaps open between the 80 ms moments
  //   2 · each moment's piece of sound slices into 32 strips that slide into a column of 32 squares (still black)
  //   3 · the squares take their colours, top to bottom (grey until the server has the numbers)
  //   4 · the stacks sink into bars below, their colours blend into one, the original comes back above
  //   5 · each bar's straight sides melt into the copy's outline and the gaps close: one wave again
  const CUT = { morph: 2600, colour: 5400, rebuild: 7600, tail: 5600 };   // phase starts (ms); tail: 4 + 5 + a moment on it
  function drawCut(t, cut) {
    const cv = $("orig"); if (!origBuf || !cv.clientWidth) return;
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const { L, cols, up, seg, n, top } = origShape(w), r = cut.r, F = r ? r.paint[0].length : 1;
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    const ease = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2, mix = (p, q, k) => p + (q - p) * k;
    const BL = [10, 10, 10], GR = [205, 205, 205], col = (j, k) => j === 0 ? BL : r ? deep(r, Math.min(31, j), Math.min(F - 1, k)) : GR;
    const t3 = cut.t3, back = ease((t - t3 - 1500) / 1200), melt = ease((t - t3 - 2300) / 1500);
    const room = h - 36, gap = 0.7, sq = Math.max(1.2, Math.min(seg * 0.78, room / 32 - gap)), y0 = 28 + (room - 32 * (sq + gap)) / 2;
    // at the end, step 2's layout exactly (see render: two halves, a 22 px band for each label), so it can glide into it
    const mid = h / 2, A = h * 0.44, A2 = h * 0.44 * (0.5 - 22 / h), mid2 = h * 0.75 + 11;
    const midO = mix(mid, h * 0.25 + 11, back), AO = mix(A, A2, back), lab = ease((t - t3 - 3900) / 700);
    if (back > 0) {                                                  // the original returns above, behind the bars
      g.beginPath(); g.moveTo(L, midO - up[0] * AO); for (let c = 1; c < cols; c++) g.lineTo(L + c, midO - up[c] * AO);
      for (let c = cols - 1; c >= 0; c--) g.lineTo(L + c, midO + up[c] * AO); g.closePath(); g.globalAlpha = back; g.fillStyle = "#0a0a0a"; g.fill(); g.globalAlpha = 1;
    }
    let made = 0;
    for (let k = 0; k < n; k++) {
      const c0 = Math.floor(k * seg), c1 = Math.min(cols, Math.floor((k + 1) * seg)), sw = c1 - c0; if (sw < 1) continue;
      const lag = k / n, gw = Math.min(5, sw * 0.34) * ease((t - 1500 * lag) / 800) * (1 - melt);   // 1 · the gap
      const pm = ease((t - CUT.morph - 1600 * lag) / 1200);                                        // 2 · strips -> squares
      const pc = r ? ease((t - Math.max(CUT.colour, cut.tr || 0) - 1200 * lag) / 900) : 0;         // 3 · colours
      const p4 = ease((t - t3 - 1000 * lag) / 1300);                                               // 4 · into a bar below
      if (pm > 0) made = k + 1;
      const x0 = L + c0 + gw / 2, bw = Math.max(1, sw - gw), xc = L + c0 + sw / 2;
      if (melt > 0) {                    // 5 · the bar melts into the copy's outline
        const hh = (c) => mix(top[k], up[c], melt) * A2;
        g.save(); g.beginPath(); g.rect(x0 - (melt > 0.98 ? 1 : 0), 0, bw + (melt > 0.98 ? 2 : 0), h); g.clip();
        g.beginPath(); g.moveTo(L + c0, mid2 - hh(c0)); for (let c = c0 + 1; c < c1; c++) g.lineTo(L + c, mid2 - hh(c));
        g.lineTo(L + c1, mid2 - hh(c1 - 1)); g.lineTo(L + c1, mid2 + hh(c1 - 1)); for (let c = c1 - 1; c >= c0; c--) g.lineTo(L + c, mid2 + hh(c));
        g.closePath(); g.fillStyle = rgbs(col(31, k)); g.fill(); g.restore();
        continue;
      }
      if (pm < 1) {                                                  // the piece of sound, until its strips have left
        g.save(); g.beginPath(); g.rect(x0, 0, bw, h); g.clip();
        g.beginPath(); g.moveTo(L + c0, mid - up[c0] * A); for (let c = c0 + 1; c < c1; c++) g.lineTo(L + c, mid - up[c] * A);
        for (let c = c1 - 1; c >= c0; c--) g.lineTo(L + c, mid + up[c] * A); g.closePath();
        g.globalAlpha = 1 - Math.min(1, pm * 2.5); g.fillStyle = "#0a0a0a"; g.fill(); g.restore(); g.globalAlpha = 1;
      }
      if (pm <= 0) continue;
      const sh = top[k] * A, by = mid2 - top[k] * A2, bh = top[k] * A2 * 2, full = col(31, k);
      for (let j = 0; j < 32; j++) {
        // a strip of the piece (its full width, 1/32 of its height) -> a square in the stack -> a slice of the bar below
        const s0x = x0, s0y = mid - sh + j * (2 * sh / 32), s0w = bw, s0h = Math.max(0.6, 2 * sh / 32);
        const s1x = xc - sq / 2, s1y = y0 + j * (sq + gap);
        const s2x = x0, s2y = by + j * bh / 32, s2w = bw, s2h = bh / 32 + 0.4;
        const px = mix(mix(s0x, s1x, pm), s2x, p4), py = mix(mix(s0y, s1y, pm), s2y, p4), pw = mix(mix(s0w, sq, pm), s2w, p4), ph = mix(mix(s0h, sq, pm), s2h, p4);
        const pcj = ease(pc * 1.6 - (j / 32) * 0.6), c = j === 0 ? BL : col(j, k).map((v, i) => mix(BL[i], v, pcj)).map((v, i) => mix(v, full[i], p4 * p4));
        g.fillStyle = rgbs(c); g.fillRect(px, py, pw, ph);
      }
    }
    const narrow = w < 520, ph = t >= t3 ? 3 : t >= CUT.colour && r ? 2.5 : t >= CUT.morph ? 2 : 1;
    const t1 = ph === 1 ? (narrow ? "1 · cut into 80 ms moments" : "1 · Mimi cuts the sound into moments of 80 ms – 12.5 a second")
      : ph === 2 ? (narrow ? "2 · each moment → 32 numbers" : r || t < CUT.colour ? "2 · Each moment becomes a stack of 32 numbers" : "2 · Each moment becomes a stack of 32 numbers – Mimi is working them out")
      : ph === 2.5 ? (narrow ? "2 · coloured by their sound" : "2 · Coloured by how they sound – alike moments, alike colours")
      : (narrow ? "3 · rebuilt from the numbers" : "3 · From the numbers alone, Mimi rebuilds the sound – the copy, below the original");
    const t2 = ph === 1 ? `${Math.min(n, Math.ceil(n * Math.min(1, t / 1500)))} moments` : `${made} moments · ${(made * 32).toLocaleString("en")} numbers`;
    g.font = `${Math.min(14, 10 + w / 170)}px Mono, monospace`; const w1 = g.measureText(t1).width, w2 = g.measureText(t2).width;
    const both = w1 + w2 + 50 < w;                                // the counter only where it fits beside the label
    g.globalAlpha = 1 - lab;                                       // the phase label gives way to step 2's two labels
    g.fillStyle = "rgba(255,255,255,.9)"; g.fillRect(10, 2, w1 + 12, 20); if (both) g.fillRect(w - w2 - 22, 2, w2 + 12, 20);
    g.fillStyle = "#0a0a0a"; g.fillText(t1, 16, 16); if (both) g.fillText(t2, w - w2 - 16, 16);
    if (lab > 0) { g.globalAlpha = 0.8 * lab; g.font = "11px Mono, monospace"; g.fillText("the original", 16, 15); g.fillText("Mimi’s copy · 32 layers", 16, h / 2 + 15); }
    g.globalAlpha = 1;
  }
  function stopOrig() { if (origPlay) { try { origPlay.src.stop(); } catch {} origPlay = null; drawOrig(); } }
  function playOrig() {
    if (origPlay && ctx && ctx.state === "running") return stopOrig(); stopOrig(); stopAll(); const c = audio(); c.resume(); if (!origBuf) return;
    const src = c.createBufferSource(); src.buffer = origBuf; out(c, src, 32); src.start(); const me = { src, t0: c.currentTime }; origPlay = me;
    (function run() { if (origPlay !== me) return; drawOrig(c.currentTime - me.t0); requestAnimationFrame(run); })();
    src.onended = () => { if (origPlay === me) { origPlay = null; drawOrig(); } };
  }
  addEventListener("resize", () => drawOrig());
  // no microphone (or no wish to use it): a built-in voice takes the same path
  // (its recording and every decode are files on the page, so it needs no server)
  $("sample").disabled = false;                                 // it starts disabled: a tap before the data loaded did nothing
  $("sample").onclick = async () => {
    stopAll(); audio().resume();
    const v = [4, 1, 10, 9][Math.floor(Math.random() * 4)];
    fromSample = true; sampleV = v; S.v = [v]; S.n = 32; S.nShow = 32; S.ink = true; $("n").value = 32; cmp.on = false;
    rows.forEach((row) => row.querySelector("select").value = v); views.forEach((x) => x.key = null);
    $("sample").hidden = true; orig = { s: S.s, v }; waveSnap = null; note("");
    try { origBuf = await load(rec(S.s, v), true); origFresh = true; } catch { origBuf = null; }
    glide(() => { document.body.classList.add("go", "asked"); });
    sayVoices(); render(); guide(1);
  };

  // ---------- block 2: a voice saying a sentence it never said – then the same voice in French ----------
  // Only to listen, so the server skips Mimi's painting (paint=0) and answers in a few seconds.
  const NAMES = D.voices.slice(0, 12), sayCache = new Map(); let sayNow = null;
  function sayVoices() {
    const sel = $("sayv"), mine = lastId && canClone, cur = sel.value;
    sel.innerHTML = (mine ? `<option value="clone">Your clone</option>` : "") + NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join("");
    sel.value = mine ? "clone" : fromSample ? String(sampleV) : [...sel.options].some((o) => o.value === cur) ? cur : "0";
    $("saytip").textContent = mine ? "Pocket TTS learned your voice from your recording above, and reads with it. Only clone your own voice."
      : "Record yourself above to hear your own voice here. Until then: Pocket TTS voices.";
  }
  // the clone is made once per sentence; the server then decodes it from any number of Mimi's layers
  const cloneIds = new Map();
  const EN = 3;                                                // the English sentence: "A voice can be packed into a handful of numbers."
  const LANGS = {                                              // then the same voice in other languages (space/voice.py LANGS)
    fr: ["French", "Avec une poignée de nombres, ma voix sait aussi parler français.", "With a handful of numbers, my voice can speak French too."],
    es: ["Spanish", "Con un puñado de números, mi voz también sabe hablar español.", "With a handful of numbers, my voice can speak Spanish too."],
  };
  function cloneId(s) {
    const k = `${lastId}-${s}`, q = LANGS[s] ? `s=0&lang=${s}` : `s=${s}`;
    const ask = (paint) => fetch(`${SERVER}/api/clone?id=${lastId}&${q}${paint ? "" : "&paint=0"}`, { method: "POST" })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
    if (!cloneIds.has(k)) cloneIds.set(k, ask(!!LANGS[s]).catch((e) => { if (LANGS[s] && e.message === "400") return ask(false); throw e; })   // a server without painted languages
      .then((o) => { if (LANGS[s] && o.paint) langRecs.set(`clone-${lastId}-${s}`, ownRec(o, s, CLONE)); return o.id; })
      .catch((e) => { cloneIds.delete(k); throw e; }));
    return cloneIds.get(k);
  }
  async function cloneAudio(s, n) {
    const a = await fetch(`${SERVER}/api/audio?id=${await cloneId(s)}&key=${n}`); if (!a.ok) throw new Error(a.status);
    return audio().decodeAudioData(await a.arrayBuffer());
  }
  const sayN = () => +$("sayn").value, fileStop = (n) => Math.max(...D.stops.filter((x) => x <= n));   // the voices' files: 1, 2, 4, 8, 16, 32
  let lastSay = null;
  function stopSay() { if (sayNow) { try { sayNow.src.stop(); } catch {} sayNow.row.classList.remove("on"); sayNow.row.querySelector(".st").textContent = ""; sayNow.row.querySelector(".sp").textContent = "▶\uFE0E";
    if (sayNow.b) sayWave(sayNow.row, sayNow.b); sayNow = null; } }
  async function say(s) {
    const row = sayRows[s], was = sayNow && sayNow.row === row; stopSay(); stopAll(); audio().resume();
    if (was) return;
    lastSay = s;
    const n = sayN(), v = $("sayv").value, key = sayKey(s), st = row.querySelector(".st");
    sayBuf(s);
    st.textContent = v === "clone" ? (cloneIds.has(`${lastId}-${s}`) ? "Mimi is decoding…" : LANGS[s] ? `Pocket TTS is speaking ${LANGS[s][0]} as you…` : "Pocket TTS is speaking as you…") : "…";
    let b; try { b = await sayCache.get(key); } catch { sayCache.delete(key); st.textContent = "no answer – try again"; return; }
    row.rec = LANGS[s] ? await langRec(s) : null; if (sayNow || lastSay !== s) return;   // a tap elsewhere meanwhile
    st.textContent = LANGS[s] ? `${LANGS[s][0]} is playing` : "playing"; sayWave(row, b); document.body.classList.remove("cue");
    row.querySelector(".sp").textContent = "■\uFE0E";
    const src = audio().createBufferSource(); src.buffer = b; out(audio(), src, n); src.start();
    sayNow = { src, row, b, t0: audio().currentTime }; row.classList.add("on");
    src.onended = () => { if (sayNow && sayNow.src === src) stopSay(); };
  }
  // step 5 in colour: the sample voices' French and Spanish, painted offline (data/langs.json), and your clone's,
  // painted by the server; each on its own time (r.own)
  const langRecs = new Map(); let langsJson = null;
  function ownRec(o, s, v) {
    const b = Uint8Array.from(atob(o.waves), (c) => c.charCodeAt(0)), ri = D.recordings.length;
    const r = { s, v, own: true, frames: o.frames, warp: o.warp, refFrames: o.refFrames, paint: o.paint, mag: o.mag };
    const all = new Uint8Array(WV.length + b.length); all.set(WV); all.set(b, WV.length);
    D.recordings.push(r); D.waves.offsets[ri] = WV.length; D.waves.distance[ri] = o.distance; WV = all;
    return r;
  }
  async function langRec(s) {                                     // the painted recording for this row, or null (black wave)
    const v = $("sayv").value;
    if (v === "clone") { try { await cloneId(s); } catch {} return langRecs.get(`clone-${lastId}-${s}`) || null; }
    const k = `${v}-${s}`;
    if (!langRecs.has(k)) {
      try { langsJson = langsJson || fetch("data/langs.json").then((r) => r.json()); const L = await langsJson; await waves();
        if (!langRecs.has(k) && L[s] && L[s][+v]) langRecs.set(k, ownRec(L[s][+v], s, +v)); } catch { langsJson = null; }
    }
    return langRecs.get(k) || null;
  }
  const sayKey = (s) => { const n = sayN(), v = $("sayv").value; return v === "clone" ? `clone-${lastId}-${s}-${n}` : `${v}-${s}-${fileStop(n)}`; };
  function sayBuf(s) {                                            // the sentence's audio, fetched (or generated) once
    const key = sayKey(s), n = sayN(), v = $("sayv").value;
    if (!sayCache.has(key)) sayCache.set(key, v === "clone" ? cloneAudio(s, n)
      : fetch(`data/audio/${s}-${v}-${fileStop(n)}.m4a`).then((r) => r.arrayBuffer()).then((b) => audio().decodeAudioData(b)));
    const p = sayCache.get(key); p.catch(() => sayCache.delete(key)); return p;
  }
  // step 5: each language's wave, black like the original; while it plays, a black line runs over it
  function sayWave(row, b, at = -1) {
    const cv = row.querySelector(".sw"); if (!cv || !cv.clientWidth || anim.has(cv)) return;
    if (row.rec) {                                                // painted: Mimi's colours, with the line while it plays
      paint(cv, row.rec, sayN(), Infinity, null);
      if (at >= 0) { const v = view(cv), { X, cw } = geo(row.rec, v.w), dpr = v.W / v.w, r = row.rec;
        const f = Math.min(r.frames - 1e-3, at / 0.08), fi = Math.floor(f), g = cv.getContext("2d");
        g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#0a0a0a"; g.fillRect((X(fi) + (f - fi - 0.5) * cw) * dpr - dpr, 0, 2 * dpr, v.H); }
      return;
    }
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
    if (!b.peaks || b.peaks.length !== Math.round(w)) {                 // the loudest sample per pixel column
      const x = b.getChannelData(0), N = Math.round(w), per = x.length / N, pk = new Float32Array(N); let mx = 1e-9;
      for (let i = 0; i < N; i++) { let m = 0; for (let j = Math.floor(i * per), e = Math.floor((i + 1) * per); j < e; j++) m = Math.max(m, Math.abs(x[j])); pk[i] = m; mx = Math.max(mx, m); }
      for (let i = 0; i < N; i++) pk[i] /= mx; b.peaks = pk;
    }
    const pk = b.peaks, c = h / 2, A = h * 0.46;
    g.beginPath(); g.moveTo(0, c); pk.forEach((m, i) => g.lineTo(i, c - Math.pow(m, 0.8) * A));
    for (let i = pk.length - 1; i >= 0; i--) g.lineTo(i, c + Math.pow(pk[i], 0.8) * A); g.closePath();
    g.fillStyle = "#0a0a0a"; g.fill();
    if (at >= 0) { g.fillStyle = "#0a0a0a"; g.fillRect(Math.min(w - 2, at / b.duration * w) - 1, 0, 2, h); }
  }
  // step 5's waves; on entering it (from = step 4's recording), each row starts as that voice's colour strip and its
  // sentence is painted out of it – the same voice, another language
  async function sayWaves(from = null) {
    await Promise.all(Object.keys(LANGS).map(async (k, i) => {
      const row = sayRows[k], st = row.querySelector(".st"), wait = $("sayv").value === "clone" && !row.rec;
      const m = from ? peel(row.querySelector(".sw"), { from, strip: true, labels: ["the same voice: its colours", innerWidth < 520 ? `${LANGS[k][0]}: same colours` : `${LANGS[k][0]}: a new language, the same colours`] }) : null;
      if (wait && !row.classList.contains("on")) st.textContent = `Pocket TTS is writing ${LANGS[k][0]}…`;   // a clone takes a few seconds
      try { const b = await sayBuf(k); row.rec = await langRec(k);
        if (m) { if (row.rec) await m.repaint(row.rec, 2600 + i * 1400); else m.stop(); }
        sayWave(row, b); } catch { if (m) m.stop(); }
      if (wait && !row.classList.contains("on") && /writing/.test(st.textContent)) st.textContent = "";
    }));
  }
  const sayRows = {};
  [[EN, "saylist", D.sentences[EN]], ...Object.entries(LANGS).map(([k, [, t, en]]) => [k, "saylangs", t, en])].forEach(([s, box, t, en]) => {
    const row = document.createElement("button"); row.className = "sayrow";
    row.innerHTML = `<span class="sp">▶\uFE0E</span><span class="tx" ${LANGS[s] ? `lang="${s}"` : ""}>“${t}”${en ? `<small>${en}</small>` : ""}</span><span class="st mono"></span>${LANGS[s] ? `<canvas class="sw" aria-hidden="true"></canvas>` : ""}`;
    row.onclick = () => say(s); $(box).append(row); sayRows[s] = row;
  });
  $("sayv").onchange = stopSay;
  $("sayn").addEventListener("input", () => tick("say", +$("sayn").value));
  $("sayn").onchange = () => { if (lastSay !== null) { stopSay(); say(lastSay); } };   // let go: hear the same sentence again
  sayVoices();

  (function tick() { if (playing.some(Boolean)) render();
    if (sayNow && sayNow.b && sayNow.row.querySelector(".sw")) sayWave(sayNow.row, sayNow.b, audio().currentTime - sayNow.t0);
    requestAnimationFrame(tick); })();
  addEventListener("resize", render);
  render();
})();
