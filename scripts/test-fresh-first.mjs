/** Svježe akcije prve. Pokreni: npm run test:fresh-first */
import assert from "node:assert/strict";
import { FRESH_WINDOW_DAYS, sortFreshFirst } from "../src/lib/dealDates.js";

const NOW = new Date("2026-12-29T17:00:00+01:00");
const p = (id, validFrom) => ({ id, validFrom });
const input = [
  p("drvce", "2026-11-04T00:00:00+00:00"),
  p("rub", "2026-12-23T00:00:00+01:00"), // 7. dan uključivo
  p("bez", null),
  p("prerano", "2026-12-22T12:00:00+01:00"),
  p("danas", "2026-12-29T00:00:00+01:00"),
  p("krivo", "nije-datum"),
];
const copy = [...input];

assert.equal(FRESH_WINDOW_DAYS, 7);
assert.deepEqual(
  sortFreshFirst(input, NOW).map((x) => x.id),
  ["rub", "danas", "drvce", "bez", "prerano", "krivo"]
);
assert.deepEqual(input, copy, "ulaz se ne mijenja");
assert.deepEqual(sortFreshFirst(null, NOW), []);
console.log("OK test-fresh-first");
