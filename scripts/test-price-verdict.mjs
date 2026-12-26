/**
 * computePriceVerdict: najniza / bilo_jeftinije / ista / outlier / prazno / <3%.
 * Pokreni: npm run test:price-verdict
 */
import assert from "node:assert/strict";
import { computePriceVerdict } from "../src/lib/priceVerdict.js";

const NOW = new Date("2026-12-26T12:00:00Z");

function daysAgo(n) {
  return new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();
}

// najniza: trenutna ≈ min, a max je barem 5% iznad
{
  const rows = [
    { old_price: 2.1, new_price: 1.89, detected_at: daysAgo(10) },
  ];
  const v = computePriceVerdict(1.89, rows, NOW);
  assert.equal(v?.kind, "najniza", `najniza kind, got ${JSON.stringify(v)}`);
}

// bilo_jeftinije: min < current*0.97, s datumom tog retka
{
  const cheaperAt = daysAgo(20);
  const rows = [
    { old_price: 1.89, new_price: 2.19, detected_at: cheaperAt },
    { old_price: 2.19, new_price: 2.29, detected_at: daysAgo(5) },
  ];
  const v = computePriceVerdict(2.19, rows, NOW);
  assert.equal(v?.kind, "bilo_jeftinije", `bilo_jeftinije kind, got ${JSON.stringify(v)}`);
  assert.equal(v.minPrice, 1.89);
  assert.equal(v.minDate, cheaperAt);
}

// ista: retci postoje, ali nijedan u 84 dana
{
  const rows = [
    { old_price: 2.0, new_price: 2.1, detected_at: daysAgo(100) },
  ];
  const v = computePriceVerdict(2.1, rows, NOW);
  assert.equal(v?.kind, "ista", `ista kind, got ${JSON.stringify(v)}`);
}

// ista samo ako current odgovara zadnjem new_price (najkasniji detected_at)
{
  const rows = [
    { old_price: 2.49, new_price: 2.59, detected_at: daysAgo(120) },
    { old_price: 2.69, new_price: 2.79, detected_at: daysAgo(100) },
    { old_price: 2.59, new_price: 2.69, detected_at: daysAgo(110) },
  ];
  const same = computePriceVerdict(2.79, rows, NOW);
  assert.equal(same?.kind, "ista", `ista when current matches last new_price, got ${JSON.stringify(same)}`);
  const flyer = computePriceVerdict(1.99, rows, NOW);
  assert.equal(flyer, null, `flyer price vs last history → null, got ${JSON.stringify(flyer)}`);
}

// točka izvan 0.5–2× se ignorira (0.40 uz current 2.00 ne smije dati bilo_jeftinije)
{
  const rows = [
    { old_price: 0.4, new_price: 2.0, detected_at: daysAgo(8) },
    { old_price: 2.0, new_price: 2.02, detected_at: daysAgo(3) },
  ];
  const v = computePriceVerdict(2.0, rows, NOW);
  assert.equal(v, null, `outlier ignored → null, got ${JSON.stringify(v)}`);
}

// prazno → null
{
  assert.equal(computePriceVerdict(1.89, [], NOW), null);
  assert.equal(computePriceVerdict(1.89, null, NOW), null);
}

// razlika manja od 3% → null (min 1.96 uz current 2.00; 1.96 > 1.94)
{
  const rows = [
    { old_price: 1.96, new_price: 2.0, detected_at: daysAgo(7) },
  ];
  const v = computePriceVerdict(2.0, rows, NOW);
  assert.equal(v, null, `diff < 3% → null, got ${JSON.stringify(v)}`);
}

console.log("OK price-verdict");
