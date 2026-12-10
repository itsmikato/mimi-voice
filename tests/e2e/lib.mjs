// Shared helpers for the browser tests: a Chrome page that records what the page plays.
import { chromium } from "playwright-core";

export const BASE = process.env.BASE || "http://localhost:8798";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
let failed = 0;
export const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };
export const done = () => { console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0); };

// phone: 390x844 touch; ios: also an iPhone user agent (the page's iPhone audio path); wav: fake microphone file
export async function open({ phone = false, ios = false, wav = null } = {}) {
  const args = ["--autoplay-policy=no-user-gesture-required"];
  if (wav) args.push("--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`);
  const browser = await chromium.launch({ channel: "chrome", args });
  const page = await browser.newPage(phone || ios
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ...(ios ? { userAgent: IPHONE_UA } : {}) }
    : { viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // every sound the page starts (loop, offset), and the loudest sample reaching the speakers
    window.__starts = []; window.__peak = 0;
    const st = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (w, off) { window.__starts.push({ loop: this.loop, off: off || 0, dur: this.buffer.duration }); return st.call(this, w, off); };
    const con = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (d, ...r) {
      if (d instanceof AudioDestinationNode) {
        const an = d.context.createAnalyser(); an.fftSize = 2048; con.call(this, an); const f = new Float32Array(2048);
        (function t() { an.getFloatTimeDomainData(f); for (const x of f) window.__peak = Math.max(window.__peak, Math.abs(x)); requestAnimationFrame(t); })();
      }
      return con.call(this, d, ...r);
    };
  });
  return { browser, page, errors };
}

export const step = (page) => page.evaluate(() => +document.body.dataset.step);
export const toStep = (page, n, timeout = 120000) => page.waitForFunction((n) => +document.body.dataset.step === n, n, { timeout });
export const playBtn = (page) => page.evaluate(() => document.querySelector("#rowA .play").textContent);
export const copyPill = (page) => page.locator(".guide:not([hidden]) .pill", { hasText: "Mimi’s copy" });
export async function slide(page, values, gap = 250) {
  for (const n of values) { await page.evaluate((n) => { const s = document.getElementById("n"); s.value = n; s.dispatchEvent(new Event("input")); }, n); await page.waitForTimeout(gap); }
}
// the copy played to its end on its own: the audio clock runs (on a frozen clock it never ends)
export async function copyPlaysThrough(page) {
  await page.waitForFunction(() => document.querySelector("#rowA .play").textContent.startsWith("■"), null, { timeout: 60000 });
  await page.waitForFunction(() => document.querySelector("#rowA .play").textContent.startsWith("▶"), null, { timeout: 30000 });
}
// Mimi's copy loops until stop, and slider moves swap the layers at the running position
export async function loopAndSlide(page, label) {
  await page.evaluate(() => window.__starts = []);
  await copyPill(page).click(); await page.waitForTimeout(500);
  const first = await page.evaluate(() => window.__starts[0]);
  check(first && first.loop, `${label}: ▶ Mimi’s copy starts a loop`);
  await page.waitForTimeout((first ? first.dur : 3) * 1000 + 700);
  check((await playBtn(page)).startsWith("■"), `${label}: still playing after one full length`);
  await slide(page, [20, 12, 8, 4, 2, 1]); await page.waitForTimeout(2500);
  const swaps = await page.evaluate(() => window.__starts.slice(1));
  check(swaps.length >= 2 && swaps.every((s) => s.loop) && swaps.some((s) => s.off > 0.05), `${label}: slider swaps mid-sentence (${swaps.map((s) => s.off.toFixed(2)).join(" ")})`);
  await copyPill(page).click(); await page.waitForTimeout(300);
  check((await playBtn(page)).startsWith("▶"), `${label}: stop ends the loop`);
}
