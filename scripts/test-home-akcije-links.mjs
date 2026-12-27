/**
 * Interni /akcije/* linkovi s početne: sirovi HTML izvan #root + standalone gate.
 * Pokreni: npm run test:home-akcije-links
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HOME_AKCIJE_SEO_LINKS,
  isStandaloneDisplayMode,
  shouldShowHomeAkcijeSeoLinks,
} from "../src/lib/homeAkcijeLinks.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, "..");

const expectedHrefs = [
  "/akcije/lidl",
  "/akcije/kaufland",
  "/akcije/konzum",
  "/akcije/plodine",
  "/akcije/spar",
  "/akcije/tommy",
  "/akcije/interspar",
  "/akcije/eurospin",
  "/akcije/studenac",
  "/akcije/mueller",
  "/akcije/bipa",
];
assert.deepEqual(
  HOME_AKCIJE_SEO_LINKS.map((l) => l.href),
  expectedHrefs
);

// --- index.html: 11 href izvan #root ---
const indexHtml = readFileSync(resolve(root, "index.html"), "utf8");
const rootClose = indexHtml.indexOf("</div>");
const rootOpen = indexHtml.indexOf('<div id="root"');
assert.ok(rootOpen >= 0 && rootClose > rootOpen, "#root postoji");

const afterRoot = indexHtml.slice(rootClose);
const beforeRoot = indexHtml.slice(0, rootOpen);

for (const href of expectedHrefs) {
  const needle = `href="${href}"`;
  assert.ok(afterRoot.includes(needle), `index.html nakon #root mora imati ${needle}`);
  assert.ok(
    !beforeRoot.includes(needle),
    `${needle} ne smije biti prije/unutar otvaranja #root`
  );
}

assert.ok(
  !indexHtml.includes('href="/akcije/dm"'),
  "index.html ne smije imati /akcije/dm"
);
assert.match(
  afterRoot,
  /aria-label="Akcije po trgovinama"/,
  "nav aria-label nakon #root"
);
assert.ok(
  afterRoot.includes("position:absolute") || afterRoot.includes("clip:rect"),
  "vizualno skriven (sr-only stil)"
);

// Linkovi ne smiju biti unutar #root sadržaja
const rootInner = indexHtml.slice(rootOpen, rootClose + "</div>".length);
for (const href of expectedHrefs) {
  assert.ok(
    !rootInner.includes(`href="${href}"`),
    `${href} ne smije biti unutar #root`
  );
}

// --- HomePage koristi gate + iste hrefove ---
const homeSrc = readFileSync(
  resolve(root, "src/pages/HomePage.jsx"),
  "utf8"
);
assert.match(homeSrc, /shouldShowHomeAkcijeSeoLinks/);
assert.match(homeSrc, /HOME_AKCIJE_SEO_LINKS/);
assert.match(homeSrc, /data-testid="home-akcije-seo-links"/);

// --- standalone mock: ne prikazuj ---
assert.equal(
  shouldShowHomeAkcijeSeoLinks({
    matchMedia: () => ({ matches: true }),
    navigator: { standalone: false },
  }),
  false,
  "display-mode standalone → ne renderaj"
);
assert.equal(
  shouldShowHomeAkcijeSeoLinks({
    matchMedia: () => ({ matches: false }),
    navigator: { standalone: true },
  }),
  false,
  "iOS navigator.standalone → ne renderaj"
);
assert.equal(
  shouldShowHomeAkcijeSeoLinks({
    matchMedia: () => ({ matches: false }),
    navigator: { standalone: false },
  }),
  true,
  "običan browser → prikaži"
);
assert.equal(
  isStandaloneDisplayMode({
    matchMedia: () => ({ matches: true }),
  }),
  true
);

console.log("OK home-akcije-links");
