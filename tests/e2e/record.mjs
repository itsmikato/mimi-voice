// Your own voice, as an iPhone records it: two takes in a row with a quiet fake microphone, then loudness and the
// loop. Needs the Mimi server: by default the Hugging Face Space (the page's localhost:7860 is routed there),
// or SERVER=local to use space/app.py on :7860. Run mic.py first. Local only (uses the real model, ~1–2 min).
import { open, check, done, BASE, toStep, copyPlaysThrough, loopAndSlide } from "./lib.mjs";
import { fileURLToPath } from "node:url";

const wav = fileURLToPath(new URL(".out/quiet.wav", import.meta.url));
const { browser, page, errors } = await open({ ios: true, wav });
if (process.env.SERVER !== "local") await page.route("http://localhost:7860/**", async (r) => {
  const res = await r.fetch({ url: r.request().url().replace("http://localhost:7860", "https://itsmikato-mimi-voice.hf.space") });
  await r.fulfill({ response: res, headers: { ...res.headers(), "access-control-allow-origin": "*" } });
});
await page.goto(`${BASE}/paint/`);
await page.waitForFunction(() => !document.getElementById("record").disabled, null, { timeout: 180000 });
await page.click("#record");
await toStep(page, 1, 180000);
await page.evaluate(() => window.__peak = 0); await page.waitForTimeout(4000);
const raw = await page.evaluate(() => window.__peak);
check(raw > 0.5 && raw <= 1.0, `first replay of a -30 dB take is loud and unclipped (peak ${raw.toFixed(2)})`);
await page.locator("#say1 .pill.rec").click();
await toStep(page, 2, 180000);
await copyPlaysThrough(page); check(true, "take 1: Mimi’s copy plays to its end (audio clock runs)");
await loopAndSlide(page, "your voice");
// a second take in a row: the iPhone path opens a fresh audio context after every take
await page.click("#record");                                     // the same button now reads "↺ record again"
await toStep(page, 1, 180000);
await page.locator("#say1 .pill.rec").click();
await toStep(page, 2, 180000);
await copyPlaysThrough(page); check(true, "take 2: Mimi’s copy plays to its end");
check(errors.length === 0, `no script errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await page.unrouteAll({ behavior: "ignoreErrors" }); await browser.close();
done();
