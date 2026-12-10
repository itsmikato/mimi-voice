// The sample voice through the whole guided flow (no server, no microphone): runs in CI.
//   node sample.mjs            (needs the page on BASE, default http://localhost:8798)
import { open, check, done, BASE, toStep, step, playBtn, copyPill, copyPlaysThrough, loopAndSlide } from "./lib.mjs";

for (const phone of [false, true]) {
  const label = phone ? "phone" : "desktop";
  const { browser, page, errors } = await open({ phone });
  await page.goto(`${BASE}/paint/`);
  await page.waitForFunction(() => document.getElementById("text").textContent !== "Loading…", null, { timeout: 30000 });
  await page.click("#sample");                                   // waits until the page enables it (data loaded)
  await toStep(page, 1, 30000);
  await page.locator("#say1 .pill.rec").click();
  await toStep(page, 2, 60000);
  await copyPlaysThrough(page); check(true, `${label}: step 2 auto-plays Mimi’s copy to its end (audio clock runs)`);
  check(await page.evaluate(() => window.__starts.some((s) => !s.loop)), `${label}: the automatic replay plays once`);
  await loopAndSlide(page, label);
  // original and copy are separate buttons: the copy button switches from the original to the copy
  await page.locator(".guide:not([hidden]) .pill", { hasText: "Original" }).click(); await page.waitForTimeout(400);
  check((await copyPill(page).textContent()).startsWith("▶"), `${label}: playing the original leaves the copy button on ▶`);
  await copyPill(page).click(); await page.waitForTimeout(500);
  check((await copyPill(page).textContent()).startsWith("■") && (await page.evaluate(() => window.__starts.at(-1).loop)), `${label}: the copy button switches to the copy`);
  // on to step 3 (letting go of the slider), step 4 (a new sentence), step 5 (French and Spanish), the end card
  await page.evaluate(() => { const s = document.getElementById("n"); s.value = 8; s.dispatchEvent(new Event("input")); s.dispatchEvent(new Event("change")); });
  await toStep(page, 3, 10000);
  await page.locator("#say1 .pill.rec").click();
  await toStep(page, 4, 60000); await page.waitForTimeout(500);
  await copyPlaysThrough(page).catch(() => {});
  await copyPill(page).click(); await page.waitForTimeout(600);
  check((await playBtn(page)).startsWith("■"), `${label}: step 4 loops the new sentence`);
  await page.locator(".guide:not([hidden]) .pill", { hasText: "French" }).click();
  await toStep(page, 5, 10000); await page.waitForTimeout(800);
  check((await playBtn(page)).startsWith("▶"), `${label}: leaving step 4 stops the loop`);
  await page.locator(".guide:not([hidden]) .pill.rec").click();
  await toStep(page, 6, 10000); await page.waitForTimeout(1500);
  check(await page.evaluate(() => !document.getElementById("card").hidden), `${label}: the end card shows`);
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
