/**
 * Kartica „Božićna košarica” na početnoj: prozor datuma + povezanost koda.
 * Pokreni: npm run test:holiday-card
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HOLIDAY_CARD_START,
  HOLIDAY_CARD_END,
  isHolidayCardWindowOpen,
  shouldShowHolidayCard,
} from "../src/lib/holidayCard.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(resolve(__dir, p), "utf8");

assert.equal(HOLIDAY_CARD_START, "2026-12-01");
assert.equal(HOLIDAY_CARD_END, "2026-12-24");

// Zagreb kalendarski dan (zimsko vrijeme UTC+1)
assert.equal(isHolidayCardWindowOpen(new Date("2026-11-30T12:00:00+01:00")), false);
assert.equal(isHolidayCardWindowOpen(new Date("2026-12-01T00:30:00+01:00")), true);
assert.equal(isHolidayCardWindowOpen(new Date("2026-12-13T10:00:00+01:00")), true);
assert.equal(isHolidayCardWindowOpen(new Date("2026-12-24T23:30:00+01:00")), true);
assert.equal(isHolidayCardWindowOpen(new Date("2026-12-25T00:30:00+01:00")), false);
assert.equal(isHolidayCardWindowOpen(new Date("2027-01-10T12:00:00+01:00")), false);

// DEV preklopnik ?bozic=1 samo u developmentu
const after = new Date("2027-02-01T12:00:00+01:00");
assert.equal(shouldShowHolidayCard(after, { isDev: false, search: "?bozic=1" }), false);
assert.equal(shouldShowHolidayCard(after, { isDev: true, search: "?bozic=1" }), true);
assert.equal(shouldShowHolidayCard(after, { isDev: true, search: "" }), false);

// Povezanost koda
const home = read("../src/pages/HomePage.jsx");
assert.match(home, /data-testid="home-holiday-card"/);
assert.match(home, /shouldShowHolidayCard/);
assert.match(home, /trackBozicnaKarticaPrikazana/);
assert.match(home, /trackBozicnaKarticaKlik/);
assert.match(home, /onOpenHolidayCart/);
// Regresija: useEffect s [showHolidayCard] mora doći NAKON deklaracije (inače pad pri renderu).
const declAt = home.indexOf("const showHolidayCard =");
const depsAt = home.indexOf("[showHolidayCard]");
assert.ok(declAt > 0 && depsAt > declAt, "showHolidayCard mora biti deklariran prije useEffect-a koji ga koristi");

const app = read("../src/App.jsx");
assert.match(app, /onOpenHolidayCart=/);
assert.match(app, /holidayIntent=/);
assert.match(app, /onHolidayIntentConsumed=/);

const cart = read("../src/pages/CartPage.jsx");
assert.match(cart, /holidayIntent/);
assert.match(cart, /onHolidayIntentConsumed/);

const ev = read("../src/lib/usageEvents.js");
assert.match(ev, /track\("bozicna_kartica_prikazana"\)/);
assert.match(ev, /track\("bozicna_kartica_klik"\)/);

console.log("OK test-holiday-card");
