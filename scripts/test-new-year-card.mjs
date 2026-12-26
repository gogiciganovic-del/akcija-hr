/**
 * Božićno-novogodišnja čestitka: prozor datuma, dismiss, DEV preklopnik.
 * Pokreni: npm run test:new-year-card
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NEW_YEAR_CARD_DISMISS_KEY,
  NEW_YEAR_CARD_END,
  NEW_YEAR_CARD_START,
  isNewYearCardWindowOpen,
  markNewYearCardDismissed,
  readNewYearCardDismissed,
  shouldShowNewYearCard,
} from "../src/lib/newYearCard.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(resolve(__dir, p), "utf8");

assert.equal(NEW_YEAR_CARD_START, "2026-12-26");
assert.equal(NEW_YEAR_CARD_END, "2027-01-02");
assert.equal(NEW_YEAR_CARD_DISMISS_KEY, "cjenko_ny2027_dismissed");

// Zagreb kalendarski dan (zimsko vrijeme UTC+1)
assert.equal(isNewYearCardWindowOpen(new Date("2026-12-25T12:00:00+01:00")), false);
assert.equal(shouldShowNewYearCard(new Date("2026-12-25T23:30:00+01:00")), false);
assert.equal(shouldShowNewYearCard(new Date("2026-12-26T00:30:00+01:00")), true);
assert.equal(shouldShowNewYearCard(new Date("2026-12-26T12:00:00+01:00")), true);
assert.equal(shouldShowNewYearCard(new Date("2027-01-02T23:30:00+01:00")), true);
assert.equal(shouldShowNewYearCard(new Date("2027-01-03T00:30:00+01:00")), false);

assert.equal(
  shouldShowNewYearCard(new Date("2026-12-26T12:00:00+01:00"), { dismissed: true }),
  false
);

const after = new Date("2027-02-01T12:00:00+01:00");
assert.equal(shouldShowNewYearCard(after, { isDev: false, search: "?novagodina=1" }), false);
assert.equal(shouldShowNewYearCard(after, { isDev: true, search: "?novagodina=1" }), true);
assert.equal(shouldShowNewYearCard(after, { isDev: true, search: "" }), false);
assert.equal(
  shouldShowNewYearCard(after, { isDev: true, search: "?novagodina=1", dismissed: true }),
  false
);

const mem = {
  data: {},
  getItem(k) {
    return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null;
  },
  setItem(k, v) {
    this.data[k] = String(v);
  },
};
assert.equal(readNewYearCardDismissed(mem), false);
markNewYearCardDismissed(mem);
assert.equal(readNewYearCardDismissed(mem), true);
assert.equal(mem.getItem(NEW_YEAR_CARD_DISMISS_KEY), "1");

const home = read("../src/pages/HomePage.jsx");
assert.match(home, /data-testid="home-new-year-card"/);
assert.match(home, /shouldShowNewYearCard/);
assert.match(home, /track\("novogodisnja_prikazana"\)/);
assert.match(home, /track\("novogodisnja_zatvorena"\)/);
assert.match(home, /Zatvori čestitku/);
assert.match(home, /Sretan Božić i sretna Nova 2027\.!/);
assert.match(home, /Hvala što štediš s Cjenkom/);
assert.match(home, /showHolidayCard/);
const nyDecl = home.indexOf("const showNewYearCard =");
const nyDeps = home.indexOf("[showNewYearCard]");
assert.ok(nyDecl > 0 && nyDeps > nyDecl, "showNewYearCard mora biti deklariran prije useEffect-a");

const face = read("../src/components/CjenkoFace.jsx");
assert.doesNotMatch(face, /kapic|Santa|E53935/i);

console.log("OK test-new-year-card");
