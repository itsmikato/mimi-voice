// Shared by the three prototypes: data loading, the sound-class colours, and playing token clips
// out of the audio sprites (each sprite holds 4 short clips per token, from different speakers).
window.Alpha = (() => {
  const COLORS = { vowel: "#f0645a", nasal: "#f6a04d", stop: "#1d1f4f", fricative: "#62c4e6", approximant: "#a99af0", silence: "#d9d6e8" };
  const NAMES = { vowel: "vowels", nasal: "nasals (m, n, ng)", stop: "stops (p, t, k …)", fricative: "hissing (s, f, sh …)", approximant: "glides (l, r, w, y)", silence: "silence" };
  let ctx = null; const sprites = new Map(); let playing = [];
  const audio = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

  async function load() {
    const [t, s, st] = await Promise.all(["tokens", "sentences", "stats"].map((n) => fetch(`data/${n}.json`).then((r) => r.json())));
    const byId = new Map(t.tokens.map((x) => [x.id, x]));
    return { ...t, byId, sentences: s, stats: st };
  }
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  // a token's colour: its sound classes mixed by weight
  function color(tok, classes, alpha = 1) {
    if (!tok) return `rgba(29,31,79,${0.12 * alpha})`;
    const rgb = [0, 0, 0]; let sum = 0;
    tok.cls.forEach((w, i) => { const c = hex(COLORS[classes[i]]); for (let j = 0; j < 3; j++) rgb[j] += c[j] * w; sum += w; });
    return `rgba(${rgb.map((v) => Math.round(v / (sum || 1)))},${alpha})`;
  }
  const mainClass = (tok, classes) => classes[tok.cls.indexOf(Math.max(...tok.cls))];

  function sprite(i) {
    if (!sprites.has(i)) sprites.set(i, fetch(`data/sprites/${i}.m4a`).then((r) => r.arrayBuffer()).then((b) => audio().decodeAudioData(b)));
    return sprites.get(i);
  }
  function stop() { playing.forEach((s) => { try { s.stop(); } catch {} }); playing = []; }
  // play the token's clips one after another; onClip(i) is called as each starts
  async function play(tok, clipSeconds, { which = null, gap = 0.18, onClip } = {}) {
    stop(); const c = audio(); c.resume();
    const buf = await sprite(tok.sprite); let t = c.currentTime + 0.05;
    const list = which == null ? tok.clips.map((_, i) => i) : [which];
    for (const i of list) {
      const s = c.createBufferSource(); s.buffer = buf; s.connect(c.destination);
      s.start(t, tok.clips[i][0], clipSeconds); playing.push(s);
      if (onClip) setTimeout(() => onClip(i), (t - c.currentTime) * 1000);
      t += clipSeconds + gap;
    }
    return t - c.currentTime;
  }
  const sound = (p) => `<span class="ipa">/${p[0]}/</span>${p[2] ? ` <span class="mono">as in “${p[2]}”</span>` : ""}`;
  function bars(tok) {
    return `<div class="bars">${tok.top.map((p) => `<span>${sound(p)}</span><i style="width:${Math.max(2, p[1] * 100)}%"></i><span class="mono">${Math.round(p[1] * 100)}%</span>`).join("")}</div>`;
  }
  const legend = (el, classes) => el.innerHTML = classes.map((c) => `<span style="--c:${COLORS[c]}">${NAMES[c]}</span>`).join("");
  return { load, color, mainClass, play, stop, sound, bars, legend, audio, COLORS, NAMES };
})();
