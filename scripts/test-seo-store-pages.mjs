/**
 * Provjera generiranih SEO stranica /akcije/<lanac>/index.html
 * + unit testovi za dateRangeLabel (mod raspona).
 * Pokreni: npm run test:seo-store-pages
 * (HTML checkovi: nakon generate-seo-pages ili npm run build)
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildJsonLd,
  dateRangeLabel,
  dealNameMatchesStoreQuery,
  seoAppLink,
  storeNameMatchesQuery,
  umamiScriptHtml,
} from "./generate-seo-pages.mjs";
import { STORES as APP_STORES } from "../src/lib/constants.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, "..");

const STORES = [
  { slug: "lidl", label: "Lidl", appId: "Lidl" },
  { slug: "kaufland", label: "Kaufland", appId: "Kaufland" },
  { slug: "konzum", label: "Konzum", appId: "Konzum" },
  { slug: "plodine", label: "Plodine", appId: "Plodine" },
  { slug: "spar", label: "Spar", appId: "Spar" },
  { slug: "tommy", label: "Tommy", appId: "Tommy" },
  { slug: "interspar", label: "Interspar", appId: "Interspar" },
  { slug: "eurospin", label: "Eurospin", appId: "Eurospin" },
  { slug: "studenac", label: "Studenac", appId: "Studenac" },
  { slug: "mueller", label: "Müller", appId: "Mueller" },
  { slug: "bipa", label: "Bipa", appId: "Bipa" },
];

function checkPage(slug, label, appId) {
  const file = resolve(root, "public", "akcije", slug, "index.html");
  assert.ok(existsSync(file), `nedostaje ${file}`);
  const html = readFileSync(file, "utf8");

  const title = html.match(/<title>([^<]*)<\/title>/i);
  assert.ok(title?.[1]?.trim(), `${slug}: prazan <title>`);
  assert.match(title[1], new RegExp(label, "i"), `${slug}: title bez ${label}`);

  const h1 = html.match(/<h1[^>]*>([^<]*)<\/h1>/i);
  assert.ok(h1?.[1]?.trim(), `${slug}: prazan <h1>`);
  assert.match(h1[1], new RegExp(label, "i"), `${slug}: h1 bez ${label}`);

  const canonical = html.match(
    /<link\s+rel="canonical"\s+href="([^"]+)"/i
  );
  assert.equal(
    canonical?.[1],
    `https://www.cjenko.app/akcije/${slug}`,
    `${slug}: canonical`
  );

  const items = html.match(/<li[\s>]/gi) || [];
  assert.ok(
    items.length >= 10,
    `${slug}: očekivano ≥10 akcija, ima ${items.length}`
  );

  const ld = html.match(
    /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/i
  );
  assert.ok(ld?.[1], `${slug}: nema JSON-LD`);
  const parsed = JSON.parse(ld[1]);
  assert.equal(parsed["@type"], "ItemList", `${slug}: @type ItemList`);
  assert.ok(
    Array.isArray(parsed.itemListElement) &&
      parsed.itemListElement.length >= 10,
    `${slug}: ItemList prekratak`
  );
  const firstOffer = parsed.itemListElement[0]?.item?.offers;
  assert.equal(firstOffer?.["@type"], "Offer", `${slug}: Offer`);
  assert.equal(firstOffer?.priceCurrency, "EUR", `${slug}: EUR`);

  // href ide kroz escapeHtml → & postaje &amp;
  const expectedCtaEscaped = seoAppLink(appId).replace(/&/g, "&amp;");
  assert.ok(
    html.includes(`href="${expectedCtaEscaped}"`),
    `${slug}: CTA href ${expectedCtaEscaped}`
  );
  assert.match(html, /utm_source=seo/, `${slug}: utm_source`);
  assert.match(html, /utm_medium=store_page/, `${slug}: utm_medium`);
  assert.match(
    html,
    /Akcije u drugim trgovinama:/,
    `${slug}: footer međusobni linkovi`
  );
  for (const other of STORES) {
    if (other.slug === slug) continue;
    assert.ok(
      html.includes(`href="https://www.cjenko.app/akcije/${other.slug}"`),
      `${slug}: footer bez /akcije/${other.slug}`
    );
  }

  console.log(
    `ok ${slug}: title+h1+canonical, ${items.length} <li>, JSON-LD ${parsed.itemListElement.length} items, CTA utm`
  );
}

// Umami skripta: prisutna samo s ENABLED=true + WEBSITE_ID
{
  const on = umamiScriptHtml({
    VITE_UMAMI_ENABLED: "true",
    VITE_UMAMI_WEBSITE_ID: 'id"xss',
    VITE_UMAMI_SCRIPT_URL: "https://example.test/u.js?a=1&b=2",
  });
  assert.match(on, /<script defer src="/, "umami: ima script");
  assert.match(on, /data-website-id="id&quot;xss"/, "umami: escape website id");
  assert.match(
    on,
    /src="https:\/\/example\.test\/u\.js\?a=1&amp;b=2"/,
    "umami: escape script url"
  );
  assert.match(on, /data-auto-pageview="true"/, "umami: auto pageview");
  assert.match(on, /data-domains="cjenko\.app,www\.cjenko\.app"/, "umami: domains");

  assert.equal(
    umamiScriptHtml({ VITE_UMAMI_ENABLED: "true", VITE_UMAMI_WEBSITE_ID: "" }),
    "",
    "umami: bez id → prazno"
  );
  assert.equal(
    umamiScriptHtml({
      VITE_UMAMI_ENABLED: "false",
      VITE_UMAMI_WEBSITE_ID: "abc",
    }),
    "",
    "umami: disabled → prazno"
  );
  assert.equal(umamiScriptHtml({}), "", "umami: bez env → prazno");
  console.log("ok umamiScriptHtml: on/off + HTML escape");
}

function deal(valid_from, valid_until) {
  return { valid_from, valid_until, name: "x", price: 1 };
}

// (a) 100× 23.11.–29.11. + 1 outlier do 24.12. → naslov s modom
{
  const rows = [];
  for (let i = 0; i < 100; i++) {
    rows.push(deal("2026-11-23", "2026-11-29"));
  }
  rows.push(deal("2026-11-23", "2026-12-24"));
  const range = dateRangeLabel(rows);
  assert.equal(range.ok, true, "(a) očekivan ok raspon");
  assert.equal(range.fromStr, "23.11.", "(a) from");
  assert.equal(range.untilStr, "29.11.2026", "(a) until — ne 24.12.");
  const title = `Lidl akcije od ${range.fromStr} do ${range.untilStr} – Cjenko`;
  assert.match(title, /od 23\.11\. do 29\.11\.2026/, "(a) title fraza");
  console.log('ok dateRangeLabel (a): mod 23.11.–29.11. ignorira outlier 24.12.');
}

// (b) podjednako raspoređeni datumi → mod <30% → naslov bez datuma
{
  const rows = [];
  // 4 para × 5 = 20 → svaki mod = 25% < 30%
  const pairs = [
    ["2026-11-10", "2026-11-16"],
    ["2026-11-17", "2026-11-23"],
    ["2026-11-24", "2026-11-30"],
    ["2026-12-01", "2026-12-07"],
  ];
  for (const [from, until] of pairs) {
    for (let i = 0; i < 5; i++) rows.push(deal(from, until));
  }
  const range = dateRangeLabel(rows);
  assert.equal(range.ok, false, "(b) mod <30% → bez datuma");
  const title = range.ok
    ? `Lidl akcije od ${range.fromStr} do ${range.untilStr} – Cjenko`
    : "Lidl akcije – Cjenko";
  assert.equal(title, "Lidl akcije – Cjenko", "(b) title bez datuma");
  console.log("ok dateRangeLabel (b): <30% pokrivenost → naslov bez datuma");
}

const queries = ["Lidl", "Kaufland", "Konzum", "Plodine", "Spar", "Tommy", "Interspar", "Eurospin", "Studenac", "Mueller", "Bipa"];
assert.equal(storeNameMatchesQuery("Spar Ilica", "Spar", queries), true);
assert.equal(storeNameMatchesQuery("Interspar Arena", "Spar", queries), false);
assert.equal(storeNameMatchesQuery("Interspar Arena", "Interspar", queries), true);
console.log("ok Spar% ne hvata Interspar");

assert.equal(
  dealNameMatchesStoreQuery("Kruh Akcija u trgovini Interspar", "Spar"),
  false,
  "Spar stranica: Interspar u nazivu → van"
);
assert.equal(
  dealNameMatchesStoreQuery("Kruh Akcija u trgovini Jysk", "Spar"),
  false,
  "Spar stranica: Jysk u nazivu → van"
);
assert.equal(
  dealNameMatchesStoreQuery("Okvir Akcija u trgovini Jysk", "Dm"),
  false,
  "dm: Jysk u nazivu → van"
);
assert.equal(
  dealNameMatchesStoreQuery("Puding Akcija u trgovini Lidl", "Lidl"),
  true,
  "ispravan Lidl ostaje"
);
assert.equal(
  dealNameMatchesStoreQuery("Puding 5 x 38 g", "Lidl"),
  true,
  "naziv bez fraze ostaje"
);
assert.equal(
  dealNameMatchesStoreQuery("Kruh akcija u trgovini spar", "Spar"),
  true,
  "case-insensitive: Spar ostaje"
);
console.log("ok filtar naziva: tuđa trgovina van, Lidl ostaje");

const muellerId = APP_STORES.find((s) => s.id === "Mueller")?.id;
assert.equal(muellerId, "Mueller");
assert.match(
  seoAppLink(muellerId),
  /[?&]trgovina=Mueller(?:&|$)/,
  "seoAppLink mueller → appId Mueller"
);
console.log("ok seoAppLink mueller koristi appId iz constants");

// JSON-LD image: samo neprazan https URL; http i bez slike → polje izostavljeno
{
  const canonical = "https://www.cjenko.app/akcije/lidl";
  const base = { name: "Mlijeko", price: 1.29, valid_until: "2026-12-31" };
  const imageOf = (row) =>
    buildJsonLd("Lidl", canonical, [row]).itemListElement[0].item;

  const httpsItem = imageOf({
    ...base,
    image_url: "https://cdn.example/mlijeko.jpg",
  });
  assert.equal(
    httpsItem.image,
    "https://cdn.example/mlijeko.jpg",
    "https image_url → item.image"
  );

  const missing = imageOf({ ...base });
  assert.equal(
    Object.hasOwn(missing, "image"),
    false,
    "bez image_url → nema image"
  );

  const httpItem = imageOf({
    ...base,
    image_url: "http://cdn.example/mlijeko.jpg",
  });
  assert.equal(
    Object.hasOwn(httpItem, "image"),
    false,
    "http:// image_url → nema image"
  );
  console.log("ok buildJsonLd image: https da, bez slike i http ne");
}

for (const s of STORES) checkPage(s.slug, s.label, s.appId);

const sitemap = readFileSync(resolve(root, "public", "sitemap.xml"), "utf8");
for (const s of STORES) {
  assert.match(
    sitemap,
    new RegExp(`https://www\\.cjenko\\.app/akcije/${s.slug}`),
    `sitemap bez /akcije/${s.slug}`
  );
}
assert.doesNotMatch(sitemap, /\/akcije\/dm/, "sitemap ne smije imati dm");
console.log("ok sitemap.xml sadrži 11 SEO URL-ova");
console.log("test-seo-store-pages: PASS");
