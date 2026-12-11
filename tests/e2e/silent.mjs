// A silent take (dead microphone), then "record again": the page goes back to its start – one record button, the
// reason under it, no empty recording or error card left on screen. Needs the Mimi server (it rejects silence), like
// record.mjs. Local only.
import { open, check, done, BASE } from "./lib.mjs";
import { fileURLToPath } from "node:url";

const wav = fileURLToPath(new URL(".out/silent.wav", import.meta.url));
const { browser, page, errors } = await open({ ios: true, wav });
if (process.env.SERVER !== "local") await page.route("http://localhost:7860/**", async (r) => {
  const res = await r.fetch({ url: r.request().url().replace("http://localhost:7860", "https://itsmikato-mimi-voice.hf.space") });
  await r.fulfill({ response: res, headers: { ...res.headers(), "access-control-allow-origin": "*" } });
});
await page.goto(`${BASE}/paint/`);
await page.waitForFunction(() => !document.getElementById("record").disabled, null, { timeout: 180000 });
await page.click("#record");
await page.waitForFunction(() => /silent/.test(document.getElementById("recnote").textContent + document.getElementById("say1").textContent), null, { timeout: 60000 });
const shown = () => page.evaluate(() => ({
  step: +document.body.dataset.step,
  canvases: [...document.querySelectorAll("canvas")].filter((c) => c.offsetParent && c.clientHeight).length,
  cards: [...document.querySelectorAll(".guide")].filter((g) => !g.hidden && g.offsetParent).length,
  heading: document.getElementById("text").textContent,
}));
let s = await shown();
check(s.step === 0 && s.canvases === 0 && s.cards === 0, `after a silent take: back at the start, nothing left over (${JSON.stringify(s)})`);
check((await page.textContent("#record")).includes("Record again") && !/heard it/.test(s.heading), "one red Record again button, the start heading");
await page.click("#record"); await page.waitForTimeout(1500);
s = await shown();
check(s.canvases === 0 && s.cards === 0, "recording again: no old recording or card on screen");
await page.waitForTimeout(12000);
check(errors.length === 0, `no script errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await page.unrouteAll({ behavior: "ignoreErrors" }); await browser.close();
done();
