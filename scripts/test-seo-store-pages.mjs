/**
 * Provjera generiranih SEO stranica /akcije/<lanac>/index.html.
 * Pokreni: npm run test:seo-store-pages
 * (nakon generate-seo-pages ili npm run build)
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, "..");

const STORES = [
  { slug: "lidl", label: "Lidl" },
  { slug: "kaufland", label: "Kaufland" },
  { slug: "konzum", label: "Konzum" },
];

function checkPage(slug, label) {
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

  console.log(
    `ok ${slug}: title+h1+canonical, ${items.length} <li>, JSON-LD ${parsed.itemListElement.length} items`
  );
}

for (const s of STORES) checkPage(s.slug, s.label);

const sitemap = readFileSync(resolve(root, "public", "sitemap.xml"), "utf8");
for (const s of STORES) {
  assert.match(
    sitemap,
    new RegExp(`https://www\\.cjenko\\.app/akcije/${s.slug}`),
    `sitemap bez /akcije/${s.slug}`
  );
}
console.log("ok sitemap.xml sadrži 3 SEO URL-a");
console.log("test-seo-store-pages: PASS");
