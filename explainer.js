// "How Mimi packs a voice": an animated diagram in the same mood as the Pocket TTS page – a white
// scene with faint sunset columns and a soft speckled periwinkle cloud, the codec's parts as navy
// circles with line art inside, and the 80 ms frames riding a coral-to-lavender ribbon.
//
// Mimi's quantiser is split (Moshi paper, "split RVQ"): the encoder's point for each 80 ms goes to
// two quantisers at once. Layer 1 picks one of 2,048 entries in its own space, trained to agree with
// a speech model (a caption of what is said). Layers 2–32 describe the same point in a second space,
// each layer naming what the ones before it missed (a sketch that gets finer). Both results are added
// and decoded. The diagram follows the desk: the layers switched on there are drawn here.

(() => {
  const C = {
    arch: "#0a0a0a", coral: "#ff3ea5", orange: "#ffe600", peach: "#ff9a87", pink: "#ff6ad5",   // Part 1's neon, on white
    lavender: "#9a87f0", cyan: "#5ee0ff", cream: "#ffffff",
  };
  const L = 32;
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.append(e);
    return e;
  };
  const rnd = (i) => Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1);
  const mix = (a, b, t) => {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const A = p(a), B = p(b);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t))})`;
  };
  // one colour per layer: coral for the caption (layer 1), warm for 2–8, cool for the fine detail
  const layerColor = (k) => k === 0 ? "#0a0a0a" : k < 8 ? mix(C.orange, C.pink, (k - 1) / 6) : mix(C.lavender, C.cyan, (k - 8) / 23);

  const root = document.getElementById("explainer");
  // on a phone the 720-wide scene shrinks to about half: text and the gaps around it grow by S so it stays readable
  const S = matchMedia("(max-width: 640px)").matches ? 1.8 : 1;
  const W = 720, H = 470 + (S > 1 ? 56 : 0), CY = 224 + (S > 1 ? 20 : 0);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Diagram of how Mimi encodes audio into one semantic token and up to 31 acoustic tokens per frame, and decodes them back" }, root);

  // --- definitions ---------------------------------------------------------------------------
  const defs = el("defs", {}, svg);
  const cloud = el("radialGradient", { id: "cloud", cx: ".5", cy: ".5", r: ".5" }, defs);
  el("stop", { offset: "0", "stop-color": "#c9c3f4", "stop-opacity": ".75" }, cloud);
  el("stop", { offset: ".75", "stop-color": "#d9d5f7", "stop-opacity": ".45" }, cloud);
  el("stop", { offset: "1", "stop-color": "#e6e3fa", "stop-opacity": "0" }, cloud);
  const ribbon = el("linearGradient", { id: "ribbon", x1: "0", y1: "0", x2: "1", y2: "0" }, defs);
  el("stop", { offset: "0", "stop-color": C.peach }, ribbon);
  el("stop", { offset: ".45", "stop-color": C.coral }, ribbon);
  el("stop", { offset: "1", "stop-color": C.lavender }, ribbon);
  const column = el("linearGradient", { id: "column", x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
  el("stop", { offset: "0", "stop-color": C.peach, "stop-opacity": ".45" }, column);
  el("stop", { offset: "1", "stop-color": C.pink, "stop-opacity": "0" }, column);
  const light = el("filter", { id: "speckle-light", x: "0", y: "0", width: "100%", height: "100%" }, defs);
  el("feTurbulence", { type: "fractalNoise", baseFrequency: "1.3", numOctaves: "1", seed: "4", result: "n" }, light);
  el("feColorMatrix", { in: "n", values: "0 0 0 0 1  0 0 0 0 0.96  0 0 0 0 0.92  0 0 0 22 -14.2", result: "dots" }, light);
  el("feComposite", { in: "dots", in2: "SourceGraphic", operator: "in" }, light);
  const dark = el("filter", { id: "speckle-dark", x: "0", y: "0", width: "100%", height: "100%" }, defs);
  el("feTurbulence", { type: "fractalNoise", baseFrequency: "1.2", numOctaves: "1", seed: "7", result: "n" }, dark);
  el("feColorMatrix", { in: "n", values: "0 0 0 0 0.36  0 0 0 0 0.37  0 0 0 0 0.82  0 0 0 18 -11.4", result: "dots" }, dark);
  el("feComposite", { in: "dots", in2: "SourceGraphic", operator: "in" }, dark);

  // --- the scene -----------------------------------------------------------------------------
  el("rect", { x: 0, y: 0, width: W, height: H, rx: 12, fill: "#fff" }, svg);
  for (let i = 0; i < 0; i++) {                               // (the old pastel columns and haze: off, plain white like Part 1)
    const w = 30 + rnd(i + 3) * 34, x = 40 + i * 116 + rnd(i) * 30, top = 30 + rnd(i + 9) * 80 + 30;
    el("path", { d: `M ${x} ${H} L ${x} ${top + w / 2} A ${w / 2} ${w / 2} 0 0 1 ${x + w} ${top + w / 2} L ${x + w} ${H} Z`, fill: "url(#column)" }, svg);
  }
  let blob = "";
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2, k = 1 + 0.07 * Math.sin(3 * a + 1) + 0.04 * Math.cos(5 * a);
    blob += (i ? "L" : "M") + (360 + Math.cos(a) * 330 * k).toFixed(1) + " " + (CY + Math.sin(a) * 170 * k).toFixed(1);
  }


  const X = { in: 26, enc: 112, sp: 300, plus: 432, tokens: 494, dec: 594, out: 646 };
  const R = { enc: 40, dec: 40 };
  const MS = { x: X.sp, y: 112 + (S > 1 ? 30 : 0), r: 56 };      // meaning space (layer 1)
  const SS = { x: X.sp, y: 316 + (S > 1 ? 8 : 0), r: 94 };      // sound space (layers 2–32)

  // ribbon: sound → encoder, then splits into the two spaces, joins at "+", → decoder → sound
  const ribbonIn = el("path", { fill: "none", stroke: "url(#ribbon)", "stroke-width": 7, "stroke-linecap": "round" }, svg);
  const ribbonOut = el("path", { fill: "none", stroke: "url(#ribbon)", "stroke-width": 7, "stroke-linecap": "round" }, svg);
  const branch = (x0, y0, x1, y1) => el("path", { d: `M ${x0} ${y0} C ${(x0 + x1) / 2} ${y0}, ${(x0 + x1) / 2} ${y1}, ${x1} ${y1}`, fill: "none", stroke: "rgba(10,10,10,.14)", "stroke-width": 4, "stroke-linecap": "round" }, svg);
  branch(X.enc + R.enc - 4, CY, MS.x - MS.r + 4, MS.y); branch(X.enc + R.enc - 4, CY, SS.x - SS.r + 4, SS.y);
  branch(MS.x + MS.r - 4, MS.y, X.plus, CY); branch(SS.x + SS.r - 4, SS.y, X.plus, CY);
  const yAt = (x, t) => CY + Math.sin(x / 38 + t * 1.6) * 5;
  function drawRibbon(t) {
    const seg = (a, b) => { let d = ""; for (let x = a; x <= b; x += 6) d += (x === a ? "M" : "L") + x + " " + yAt(x, t).toFixed(1); return d; };
    ribbonIn.setAttribute("d", seg(X.in, X.enc)); ribbonOut.setAttribute("d", seg(X.plus, X.out + 44));
  }
  const pulses = el("g", {}, svg);

  const circle = (cx, cy, r) => `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
  function part(cx, r) {
    const g = el("g", {}, svg);
    el("path", { d: circle(cx, CY, r), fill: C.arch }, g);

    return el("g", { fill: "none", "stroke-width": 2.2, "stroke-linecap": "round" }, g);
  }
  const label = (x, y, cls, text, anchor = "middle", parent = svg) => {
    const t = el("text", { x, y, class: cls, "text-anchor": anchor }, parent); t.textContent = text;
    if (S > 1) t.style.fontSize = ({ qname: 12.5, qstep: 11 }[cls] || 11) * S + "px";
    return t;
  };
  const step = (x, y, n) => {
    el("circle", { cx: x, cy: y, r: 9 * S, fill: "#fff", stroke: "#0a0a0a", "stroke-width": 1.2 }, svg);
    label(x, y + 3.6 * S, "qstep", n);
  };

  // encoder: three nested listening arcs
  const encArt = part(X.enc, R.enc);
  [C.orange, C.coral, C.lavender].forEach((c, i) => {
    const r = 9 + i * 8;
    el("path", { d: `M ${X.enc - 10 + r * Math.cos(-0.9)} ${CY + r * Math.sin(-0.9)} A ${r} ${r} 0 0 1 ${X.enc - 10 + r * Math.cos(0.9)} ${CY + r * Math.sin(0.9)}`, stroke: c }, encArt);
  });
  el("circle", { cx: X.enc - 12, cy: CY, r: 3, fill: C.peach, stroke: "none" }, encArt);
  label(X.enc - (S > 1 ? 4 : 0), CY + R.enc + 20 * S, "qname", "encoder");
  label(X.enc - (S > 1 ? 4 : 0), CY + R.enc + 35 * S, "qsize", S > 1 ? "80 ms → 1 vector" : "80 ms → one vector");
  step(X.enc, CY - R.enc - 16, "1");

  // decoder: a waveform being unpacked
  const decArt = part(X.dec, R.dec);
  let d = "";
  for (let i = 0; i <= 36; i++) {
    const r = R.dec * 0.58, px = X.dec - r + (i / 36) * 2 * r, env = Math.sin((i / 36) * Math.PI);
    d += (i ? "L" : "M") + px.toFixed(1) + " " + (CY + Math.sin(i * 1.25) * env * r * 0.7).toFixed(1);
  }
  el("path", { d, stroke: C.orange }, decArt);
  label(X.dec + (S > 1 ? 22 : 0), CY + R.dec + 20 * S, "qname", "decoder");
  label(X.dec + (S > 1 ? 22 : 0), CY + R.dec + 35 * S, "qsize", "24,000 samples/s");
  step(X.dec, CY - R.dec - 16, "4");

  // "+": the caption and the sketch are added before decoding
  el("circle", { cx: X.plus, cy: CY, r: 13, fill: "#fff", stroke: "#0a0a0a", "stroke-width": 1.5 }, svg);
  label(X.plus, CY + 4 + 1.5 * S, "qname", "+");
  label(X.plus, CY + 32 * S, "qsize", "summed");

  // --- a space: navy circle, faint dots for its 2,048 entries --------------------------------
  function space(S, id, seed) {
    const clip = el("clipPath", { id }, defs); el("path", { d: circle(S.x, S.y, S.r) }, clip);
    const g = el("g", {}, svg);
    el("path", { d: circle(S.x, S.y, S.r), fill: C.arch }, g);

    const inside = el("g", { "clip-path": `url(#${id})` }, g);
    const n = Math.round(140 * (S.r / 120) ** 2);
    for (let i = 0; i < n; i++) {
      const a = rnd(i + seed) * 6.283, r = Math.sqrt(rnd(i + seed + 300)) * S.r;
      el("circle", { cx: S.x + Math.cos(a) * r, cy: S.y + Math.sin(a) * r, r: 1.1, fill: C.cream, opacity: 0.22 }, inside);
    }
    return inside;
  }
  const mIn = space(MS, "meaning-clip", 101), sIn = space(SS, "sound-clip", 701);
  label(MS.x, MS.y - MS.r - 24 * S, "qname", "semantic level (meaning)");
  label(MS.x, MS.y - MS.r - 10 * S, "qsize", "layer 1 · 1 of 2,048 entries");
  label(SS.x, SS.y + SS.r + 18 * S, "qname", "acoustic levels (RVQ)");
  label(SS.x, SS.y + SS.r + 32 * S, "qsize", "layers 2–32 · residual steps");
  const missText = label(SS.x, SS.y + SS.r + 46 * S, "qsize", "");
  step(MS.x - MS.r * 0.72 - 12, MS.y - MS.r * 0.72 - 10, "2");
  step(SS.x - SS.r * 0.72 - 12, SS.y + SS.r * 0.72 + 10, "3");

  // caption: one arrow to the entry nearest to what is said
  const MT = { x: MS.x + 22, y: MS.y - 16 }, MO = { x: MS.x - 26, y: MS.y + 22 };
  el("circle", { cx: MO.x, cy: MO.y, r: 2.5, fill: C.cream, opacity: 0.7 }, mIn);
  const mTarget = el("circle", { cx: MT.x, cy: MT.y, r: 6, fill: "none", stroke: C.coral, "stroke-width": 2 }, mIn);

  // sketch: the real sound of this frame (target) and a chain of 31 arrows closing in on it
  const T = { x: SS.x + 46, y: SS.y - 38 }, O = { x: SS.x - 60, y: SS.y + 44 };
  el("circle", { cx: O.x, cy: O.y, r: 3, fill: C.cream, opacity: 0.7 }, sIn);
  if (S === 1) label(O.x, O.y + 18, "qlabel light", "start", "middle", sIn);
  const target = el("circle", { cx: T.x, cy: T.y, r: 7, fill: "none", stroke: C.coral, "stroke-width": 2 }, sIn);
  if (S === 1) label(T.x - 12, T.y - 11, "qlabel light", "encoder output", "end", sIn);

  // ideal chain for layers 2–32: what is left after j layers shrinks gently (illustrative)
  const ideal = [null];
  let rx = T.x - O.x, ry = T.y - O.y, px = O.x, py = O.y;
  const D0 = Math.hypot(rx, ry);
  for (let j = 1; j < L; j++) {
    const left = D0 * 0.45 * Math.pow(j, -0.7), ang = (rnd(j + 7) - 0.5) * 2.6;
    const s = left / Math.hypot(rx, ry), nx = (rx * Math.cos(ang) - ry * Math.sin(ang)) * s, ny = (rx * Math.sin(ang) + ry * Math.cos(ang)) * s;
    const vx = rx - nx, vy = ry - ny;
    ideal.push({ vx, vy, x0: px, y0: py });
    px += vx; py += vy; rx = nx; ry = ny;
  }
  function arrow(parent, k, x0, y0, x1, y1) {
    const g = el("g", {}, parent);
    const line = el("line", { stroke: k === 0 ? "#fff" : layerColor(k), "stroke-width": k === 0 ? 3.4 : k < 8 ? 2.6 : 1.8, "stroke-linecap": "round" }, g);
    const head = el("path", { fill: k === 0 ? "#fff" : layerColor(k) }, g);
    const cur = { x0, y0, x1, y1, a: 0.12 };
    return { k, g, line, head, cur, to: { ...cur } };
  }
  const caption = arrow(mIn, 0, MO.x, MO.y, MT.x - 4, MT.y + 3);
  const sG = el("g", {}, sIn);
  const arrows = [caption, ...ideal.slice(1).map((v, i) => arrow(sG, i + 1, v.x0, v.y0, v.x0 + v.vx, v.y0 + v.vy))];
  const decoded = el("circle", { r: 4.5, fill: C.cream, stroke: C.arch, "stroke-width": 1.5 }, sIn);

  // --- the token column: 1 caption cell, a gap, then 31 sketch cells ------------------------------
  const cellH = 6, gap = 7, colH = L * cellH + gap, top = CY - colH / 2 - 6;
  el("rect", { x: X.tokens - 14, y: top - 6, width: 28, height: colH + 12, rx: 6, fill: "#fff", stroke: "rgba(10,10,10,.2)" }, svg);
  const cellY = (k) => top + k * cellH + (k ? gap : 0);
  const cells = [];
  for (let k = 0; k < L; k++) cells.push(el("rect", { x: X.tokens - 9, y: cellY(k) + 0.6, width: 18, height: cellH - 1.2, rx: 1.5, fill: layerColor(k) }, svg));
  const tx = S > 1 ? X.tokens - 20 : X.tokens + 20, ta = S > 1 ? "end" : "start";
  label(tx, cellY(0) + 5, "qsize", "1", ta);
  if (S === 1) label(tx, cellY(1) + 5, "qsize", "2", ta);
  label(tx, cellY(31) + 5, "qsize", "32", ta);
  label(X.tokens, top - 16 * S, "qname", "tokens");
  label(X.tokens, top + colH + 22 * S, "qsize", "one column");
  label(X.tokens, top + colH + 36 * S, "qsize", "per 80 ms");

  // sound in and out
  const waveIn = el("path", { fill: "none", stroke: C.coral, "stroke-width": 2.2, "stroke-linecap": "round" }, svg);
  const waveOut = el("path", { fill: "none", stroke: C.coral, "stroke-width": 2.2, "stroke-linecap": "round" }, svg);
  label(X.in + 22, S > 1 ? CY - 22 : CY + 36, "qlabel", "sound");
  label(X.out + 26, S > 1 ? CY - 22 : CY + 36, "qlabel", "sound");

  // --- state, shared with the desk -------------------------------------------------------------
  let end = { x: O.x, y: O.y }, endCur = { ...end };
  let st = { n: 8, meaning: true, solo: null, orig: false, playing: false };
  const isOn = (k) => st.orig ? true : st.solo != null ? k === st.solo : k < st.n && (k > 0 || st.meaning);
  document.addEventListener("mimi:state", (e) => { st = { ...st, ...e.detail }; update(); });

  function update() {
    caption.to = { ...caption.to, a: isOn(0) ? 1 : 0.12 };
    // the switched-on sketch layers, laid end to end from the start
    let x = O.x, y = O.y, any = false;
    for (const a of arrows.slice(1)) {
      const v = ideal[a.k];
      if (isOn(a.k)) { a.to = { x0: x, y0: y, x1: x + v.vx, y1: y + v.vy, a: 1 }; x += v.vx; y += v.vy; any = true; }
      else a.to = { x0: v.x0, y0: v.y0, x1: v.x0 + v.vx, y1: v.y0 + v.vy, a: 0.12 };
    }
    end = { x, y };
    const miss = Math.hypot(T.x - x, T.y - y) / D0;
    missText.textContent = st.orig ? "the original: nothing left out" : any ? `residual left: ${Math.round(miss * 100)} %` : "layer 1 only: decoder estimates";
    cells.forEach((c, k) => c.setAttribute("opacity", isOn(k) ? 1 : 0.13));
    document.querySelectorAll("#explainer-n button").forEach((b) => b.classList.toggle("on", st.solo == null && st.meaning && !st.orig && +b.dataset.n === st.n));
  }
  function drawArrows() {
    for (const a of arrows) {
      const c = a.cur, t = a.to;
      for (const k of ["x0", "y0", "x1", "y1", "a"]) c[k] += (t[k] - c[k]) * 0.16;
      a.line.setAttribute("x1", c.x0); a.line.setAttribute("y1", c.y0);
      a.line.setAttribute("x2", c.x1); a.line.setAttribute("y2", c.y1);
      a.g.setAttribute("opacity", c.a.toFixed(3));
      const len = Math.hypot(c.x1 - c.x0, c.y1 - c.y0), s = Math.min(7, len * 0.45);
      if (len > 5) {
        const ux = (c.x1 - c.x0) / len, uy = (c.y1 - c.y0) / len;
        a.head.setAttribute("d", `M ${c.x1} ${c.y1} L ${c.x1 - ux * s - uy * s * 0.55} ${c.y1 - uy * s + ux * s * 0.55} L ${c.x1 - ux * s + uy * s * 0.55} ${c.y1 - uy * s - ux * s * 0.55} Z`);
      } else a.head.setAttribute("d", "");
    }
    endCur.x += (end.x - endCur.x) * 0.16; endCur.y += (end.y - endCur.y) * 0.16;
    decoded.setAttribute("cx", endCur.x); decoded.setAttribute("cy", endCur.y);
  }

  // --- motion ----------------------------------------------------------------------------------
  let frames = [], clock = 0, ampIn = new Array(40).fill(0), ampOut = new Array(40).fill(0), sinceFrame = 0, flash = 0;
  function wave(path, amp, x0) {
    let d = "";
    for (let i = 0; i < amp.length; i++) d += (i ? "L" : "M") + (x0 + i * 1.1).toFixed(1) + " " + (CY + Math.sin(i * 0.95) * amp[i] * 18).toFixed(1);
    path.setAttribute("d", d);
  }
  function draw(dt) {
    clock += dt;
    drawRibbon(clock);
    pulses.replaceChildren();
    for (const f of frames) {
      f.t += dt;
      // an 80 ms frame: sound → encoder, then from "+" through the decoder → sound
      const xa = X.in + 44 + f.t * 160, xb = X.plus + 14 + (f.t - 0.45) * 220;
      if (xa < X.enc - R.enc) el("circle", { cx: xa, cy: yAt(xa, clock), r: 4.5, fill: C.orange, stroke: "#fff", "stroke-width": 1.2 }, pulses);
      if (f.t > 0.45 && xb < X.out && (xb < X.dec - R.dec || xb > X.dec + R.dec)) el("circle", { cx: xb, cy: yAt(xb, clock), r: 3.8, fill: C.cyan, stroke: "#fff", "stroke-width": 1.2 }, pulses);
      if (xb >= X.out) f.done = true;
    }
    frames = frames.filter((f) => !f.done);
    const loud = st.playing ? 0.3 + 0.7 * Math.abs(Math.sin(performance.now() / 65)) : 0.08;
    ampIn.shift(); ampIn.push(loud); ampOut.shift(); ampOut.push(st.playing ? loud * (st.orig ? 1 : 0.85) : 0.08);
    wave(waveIn, ampIn, X.in); wave(waveOut, ampOut, X.out + 4);
    flash = Math.max(0, flash - dt * 6);
    target.setAttribute("r", (7 + flash * 3).toFixed(2)); mTarget.setAttribute("r", (6 + flash * 2.5).toFixed(2));
    drawArrows();
  }
  let last = performance.now();
  (function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (st.playing) { sinceFrame += dt; while (sinceFrame >= 0.08) { frames.push({ t: 0 }); sinceFrame -= 0.08; flash = 1; } }
    draw(dt);
    requestAnimationFrame(loop);
  })(performance.now());

  // --- buttons: set the desk's fader from here ---------------------------------------------------
  const bar = document.getElementById("explainer-n");
  for (const n of [1, 2, 4, 8, 16, 32]) {
    const b = document.createElement("button");
    b.dataset.n = n; b.textContent = n;
    b.onclick = () => document.dispatchEvent(new CustomEvent("mimi:set", { detail: { n } }));
    bar.append(b);
  }
  update();
})();
