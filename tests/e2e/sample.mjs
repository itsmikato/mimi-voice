// The sample voice through the whole guided flow (no server, no microphone): runs in CI.
//   node sample.mjs            (needs the page on BASE, default http://localhost:8798)
import { open, check, done, BASE, toStep, playBtn, playTop, cue, loopAndSlide, fits } from "./lib.mjs";

for (const phone of [false, true]) {
  const label = phone ? "phone" : "desktop";
  const { browser, page, errors } = await open({ phone });
  await page.goto(`${BASE}/paint/`);
  await page.waitForFunction(() => document.getElementById("text").textContent !== "Loading…", null, { timeout: 30000 });
  await page.click("#sample");                                   // waits until the page enables it (data loaded)
  await toStep(page, 1, 30000);
  if (!phone) await page.waitForTimeout(600), await fits(page, label, 1);
  await page.locator("#say1 .pill.rec").click();
  await page.evaluate(() => window.__starts = []);
  await toStep(page, 2, 60000); await page.waitForTimeout(3500);
  if (!phone) await page.waitForTimeout(600), await fits(page, label, 2);
  check(await cue(page) && await playTop(page).isVisible(), `${label}: step 2 shows the play button above the waves with the red cue`);
  check(await page.evaluate(() => window.__starts.length) === 0, `${label}: nothing plays by itself`);
  check(await page.locator(".guide:not([hidden]) .pill", { hasText: "Mimi’s copy" }).count() === 0, `${label}: no copy button in the card`);
  // the card's Original button plays the original, without the green copy state; the play button switches to the copy
  const orig = page.locator(".guide:not([hidden]) .pill", { hasText: "Original" });
  await orig.click(); await page.waitForTimeout(1500);
  check(!(await page.evaluate(() => document.querySelector("#rowA .head").classList.contains("on"))) && (await orig.textContent()).startsWith("■"), `${label}: the original plays without the green copy state`);
  await playTop(page).click(); await page.waitForTimeout(800);
  check(await page.evaluate(() => document.querySelector("#rowA .head").classList.contains("on") && window.__starts.at(-1).loop) && (await orig.textContent()).startsWith("▶"), `${label}: the play button switches to the copy`);
  await playTop(page).click(); await page.waitForTimeout(300);
  await loopAndSlide(page, label);
  // on to step 3 (letting go of the slider), step 4 (a new sentence), step 5 (French and Spanish), the end card
  await page.evaluate(() => { const s = document.getElementById("n"); s.value = 8; s.dispatchEvent(new Event("input")); s.dispatchEvent(new Event("change")); });
  await toStep(page, 3, 10000);
  if (!phone) await page.waitForTimeout(600), await fits(page, label, 3);
  await page.locator("#say1 .pill.rec").click();
  await toStep(page, 4, 60000); await page.waitForTimeout(1500);
  if (!phone) await page.waitForTimeout(600), await fits(page, label, 4);
  check(await cue(page), `${label}: step 4 asks for the play button again`);
  await playTop(page).click(); await page.waitForTimeout(600);
  check((await playBtn(page)).startsWith("■"), `${label}: step 4 loops the new sentence`);
  await page.locator(".guide:not([hidden]) .pill", { hasText: "French" }).click();
  await toStep(page, 5, 10000); await page.waitForTimeout(800);
  check((await playBtn(page)).startsWith("▶"), `${label}: leaving step 4 stops the loop`);
  // step 5: each language with its coloured wave, the same play button (red cue first, green while playing)
  await page.waitForFunction(() => [...document.querySelectorAll("#saylangs .sayrow")].every((r) => r.rec), null, { timeout: 20000 }).catch(() => {});
  check(await page.evaluate(() => [...document.querySelectorAll("#saylangs .sayrow")].every((r) => r.rec && r.querySelector(".sw").clientHeight > 50)), `${label}: step 5 shows a coloured wave for French and Spanish`);
  check(await cue(page), `${label}: step 5 asks for the first play`);
  const fr = page.locator("#saylangs .sayrow").first();
  await page.evaluate(() => { window.__starts = []; window.__peak = 0; }); await fr.click(); await page.waitForTimeout(1500);
  check(await fr.evaluate((r) => r.classList.contains("on") && getComputedStyle(r.querySelector(".sp")).backgroundColor === "rgb(31, 196, 106)" && /French is playing/.test(r.textContent)), `${label}: French plays, green with “French is playing”`);
  check(await page.evaluate(() => window.__peak) > 0.2, `${label}: French is audible`);
  await fr.click(); await page.waitForTimeout(300);
  check(await fr.evaluate((r) => !r.classList.contains("on") && r.querySelector(".sp").textContent.startsWith("▶")), `${label}: a second tap stops it`);
  if (!phone) await fits(page, label, 5);
  await page.locator(".guide:not([hidden]) .pill.rec").click();
  await toStep(page, 6, 10000); await page.waitForTimeout(1500);
  if (!phone) await page.waitForTimeout(600), await fits(page, label, 6);
  check(await page.evaluate(() => !document.getElementById("card").hidden), `${label}: the end card shows`);
  const before = await page.evaluate(() => document.getElementById("cardimg").src.length);
  await page.fill("#cname", "Alex Example"); await page.waitForTimeout(700);
  check(await page.evaluate((b) => document.getElementById("cardimg").src.length !== b, before), `${label}: typing a name redraws the card`);
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${label}: no sideways scroll`);
  check(errors.length === 0, `${label}: no script errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
}

// Part 2: loads without errors; on a phone the diagram and chart text stays readable and nothing sticks out
for (const phone of [false, true]) {
  const label = `part 2 ${phone ? "phone" : "desktop"}`;
  const { browser, page, errors } = await open({ phone });
  await page.goto(`${BASE}/`); await page.waitForTimeout(2500);
  const m = await page.evaluate(() => {
    const px = (sel) => { const e = document.querySelector(sel); const k = e.getBoundingClientRect().width / e.viewBox.baseVal.width;
      return Math.min(...[...e.querySelectorAll("text")].filter((t) => t.textContent.trim()).map((t) => parseFloat(getComputedStyle(t).fontSize) * k)); };
    return { diagram: px("#explainer svg"), chart: px("#chart"), wide: document.documentElement.scrollWidth > innerWidth };
  });
  check(m.diagram >= 9, `${label}: diagram text ≥ 9 px (${m.diagram.toFixed(1)})`);
  check(m.chart >= 9, `${label}: chart text ≥ 9 px (${m.chart.toFixed(1)})`);
  check(!m.wide, `${label}: no sideways scroll`);
  check(errors.length === 0, `${label}: no script errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
}
done();
