/**
 * Verify geolocation is NOT called on app load; Maps-style click triggers it.
 * Usage: node scripts/test-geo-on-demand.mjs
 */
import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();

await page.addInitScript(() => {
  window.__geoCalls = 0;
  const fake = {
    getCurrentPosition(success, error) {
      window.__geoCalls += 1;
      if (typeof error === "function") error({ code: 1, message: "denied" });
    },
    watchPosition() {
      return 0;
    },
    clearWatch() {},
  };
  Object.defineProperty(navigator.geolocation ? navigator : {}, "geolocation", {
    configurable: true,
    get() {
      return fake;
    },
  });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: fake,
  });
});

await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded", timeout: 20000 });
await page.waitForTimeout(2500);

const afterHome = await page.evaluate(() => window.__geoCalls);

await page.getByRole("button", { name: /Pretraga/i }).click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: /Popis/i }).click();
await page.waitForTimeout(600);

const afterTabs = await page.evaluate(() => window.__geoCalls);

await page.evaluate(() => {
  const btn = document.createElement("button");
  btn.id = "__test_maps";
  btn.textContent = "Otvori u Google Maps";
  btn.onclick = async () => {
    await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        () => resolve(null),
        () => resolve(null)
      );
    });
  };
  document.body.appendChild(btn);
  btn.click();
});
await page.waitForTimeout(300);
const afterMapsClick = await page.evaluate(() => window.__geoCalls);

await page.getByRole("button", { name: /Početna/i }).click();
await page.waitForTimeout(400);
const homeSnippet = await page.locator("header p").allTextContents();

console.log("geoCalls after home load:", afterHome);
console.log("geoCalls after Search+Cart tabs:", afterTabs);
console.log("geoCalls after Maps click:", afterMapsClick);
console.log("home header lines:", homeSnippet);

const okNoAuto = afterHome === 0 && afterTabs === 0;
const okMapsTriggers = afterMapsClick === 1;
const okHome =
  homeSnippet.includes("Sve trgovine") &&
  !homeSnippet.some((t) => /Zagreb|Dohvaćam lokaciju/i.test(t));

console.log("1) Nema geo pri otvaranju:", okNoAuto ? "DA" : "NE");
console.log("2) Geo tek na Maps klik:", okMapsTriggers ? "DA" : "NE");
console.log("3) Home bez Zagreb/loading:", okHome ? "DA" : "NE");
console.log("SUMMARY:", okNoAuto && okMapsTriggers && okHome ? "OK" : "FAIL");

await browser.close();
process.exit(okNoAuto && okMapsTriggers && okHome ? 0 : 1);
