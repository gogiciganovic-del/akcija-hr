/**
 * Generira statičke SEO stranice /akcije/<lanac>/index.html iz active_deals.
 * Pokreće se prije vite builda. Greške / <10 redaka → skip (build ne pada).
 *
 * Env: VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY (samo javni read, kao app).
 * Umami (opcionalno): VITE_UMAMI_ENABLED=true + VITE_UMAMI_WEBSITE_ID →
 *   <script> u <head> s data-auto-pageview=true (statična stranica, bez SPA).
 * Vercel servirа statičke fileove iz dist/ PRIJE catch-all rewritea → /akcije/*
 * ne treba poseban vercel.json rule.
 */
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, "..");
const OUT_ROOT = resolve(root, "public", "akcije");
const SITE = "https://www.cjenko.app";
const LIMIT = 150;
const MIN_ROWS = 10;

const STORES = [
  { slug: "lidl", label: "Lidl", query: "Lidl", appId: "Lidl" },
  { slug: "kaufland", label: "Kaufland", query: "Kaufland", appId: "Kaufland" },
  { slug: "konzum", label: "Konzum", query: "Konzum", appId: "Konzum" },
  { slug: "plodine", label: "Plodine", query: "Plodine", appId: "Plodine" },
  { slug: "spar", label: "Spar", query: "Spar", appId: "Spar" },
  { slug: "tommy", label: "Tommy", query: "Tommy", appId: "Tommy" },
  { slug: "interspar", label: "Interspar", query: "Interspar", appId: "Interspar" },
  { slug: "eurospin", label: "Eurospin", query: "Eurospin", appId: "Eurospin" },
  { slug: "studenac", label: "Studenac", query: "Studenac", appId: "Studenac" },
  { slug: "mueller", label: "Müller", query: "Mueller", appId: "Mueller" },
  { slug: "bipa", label: "Bipa", query: "Bipa", appId: "Bipa" },
];

const SELECT =
  "name, price, original_price, discount_pct, valid_from, valid_until, store_name, image_url";

function loadDotEnv() {
  try {
    const raw = readFileSync(resolve(root, ".env"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^([^#=]+)=(.*)$/);
      if (!m) continue;
      const key = m[1].trim().replace(/^\uFEFF/, "");
      if (process.env[key] != null && process.env[key] !== "") continue;
      process.env[key] = m[2].trim().replace(/^"|"$/g, "");
    }
  } catch {
    /* .env optional when CI/Vercel already injects env */
  }
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Isti gate kao app isUsageEnabled(): ENABLED=true + neprazan WEBSITE_ID. */
export function isUmamiEnabled(env = process.env) {
  return (
    String(env.VITE_UMAMI_ENABLED || "") === "true" &&
    Boolean(String(env.VITE_UMAMI_WEBSITE_ID || "").trim())
  );
}

/**
 * Umami <script> za statične SEO stranice, ili "" ako nije uključeno.
 * website id / script url idu kroz escapeHtml (atributi).
 * auto-pageview=true (nema React trackPageviewOnce).
 */
export function umamiScriptHtml(env = process.env) {
  if (!isUmamiEnabled(env)) return "";
  const websiteId = String(env.VITE_UMAMI_WEBSITE_ID || "").trim();
  const src =
    String(env.VITE_UMAMI_SCRIPT_URL || "").trim() ||
    "https://cloud.umami.is/script.js";
  return `  <script defer src="${escapeHtml(src)}" data-website-id="${escapeHtml(websiteId)}" data-auto-pageview="true" data-exclude-search="true" data-exclude-hash="true" data-domains="cjenko.app,www.cjenko.app"></script>\n`;
}

/** Deep link u app s UTM (app čuva search u pageviewu; nepoznati parami se ignoriraju). */
export function seoAppLink(appId) {
  const q = new URLSearchParams({
    trgovina: String(appId || ""),
    utm_source: "seo",
    utm_medium: "store_page",
  });
  return `${SITE}/?${q.toString()}`;
}

/**
 * store_name pripada lancu ako počinje queryjem, a ne duljim queryjem drugog lanca
 * (Spar% ne smije uzeti Interspar).
 */
export function storeNameMatchesQuery(storeName, query, allQueries = []) {
  const name = String(storeName || "").trim().toLowerCase();
  const q = String(query || "").trim().toLowerCase();
  if (!name || !q || !name.startsWith(q)) return false;
  for (const other of allQueries) {
    const oq = String(other || "").trim().toLowerCase();
    if (oq.length > q.length && name.startsWith(oq)) return false;
  }
  return true;
}

/**
 * Naziv s „Akcija u trgovini <X>“ ostaje samo ako X počinje queryjem lanca.
 * Bez te fraze red ostaje.
 */
export function dealNameMatchesStoreQuery(name, query) {
  const raw = String(name || "");
  const m = raw.match(/akcija u trgovini\s+(.+)$/i);
  if (!m) return true;
  const other = String(m[1] || "").trim().toLowerCase();
  const q = String(query || "").trim().toLowerCase();
  if (!other || !q) return false;
  return other.startsWith(q);
}

function parseDate(raw) {
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? new Date(t) : null;
}

/** DD.MM.YYYY (hr) */
function fmtDateFull(d) {
  if (!d) return null;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

/** DD.MM. (bez godine) */
function fmtDateShort(d) {
  if (!d) return null;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.`;
}

function fmtPrice(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  return x.toLocaleString("hr-HR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Lokalni kalendarski dan YYYY-MM-DD (za ključ moda). */
function dayKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Najčešći (mod) par (dan valid_from, dan valid_until).
 * NULL/neispravne datume ignorira. Ako nema valjanog para ili mod
 * pokriva <30% svih akcija → ok:false (naslov bez datuma).
 */
export function dateRangeLabel(rows) {
  const none = { fromStr: null, untilStr: null, ok: false };
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) return none;

  const counts = new Map(); // "fromKey|untilKey" → { n, from, until }
  for (const r of list) {
    const from = parseDate(r.valid_from);
    const until = parseDate(r.valid_until);
    if (!from || !until) continue;
    const key = `${dayKey(from)}|${dayKey(until)}`;
    const prev = counts.get(key);
    if (prev) prev.n += 1;
    else counts.set(key, { n: 1, from, until });
  }

  if (counts.size === 0) return none;

  let best = null;
  for (const entry of counts.values()) {
    if (
      !best ||
      entry.n > best.n ||
      (entry.n === best.n && dayKey(entry.until) < dayKey(best.until))
    ) {
      best = entry;
    }
  }

  // Pokrivenost = udio moda među SVIM akcijama (ne samo valjanim parovima).
  if (best.n / list.length < 0.3) return none;

  const fromStr = fmtDateShort(best.from);
  const untilStr = fmtDateFull(best.until);
  if (!fromStr || !untilStr) return none;
  return { fromStr, untilStr, ok: true };
}

export function buildJsonLd(label, canonical, rows) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `${label} akcije – Cjenko`,
    url: canonical,
    numberOfItems: rows.length,
    itemListElement: rows.map((r, i) => {
      const price = Number(r.price);
      const item = {
        "@type": "Product",
        name: String(r.name || "").trim() || "Proizvod",
        offers: {
          "@type": "Offer",
          priceCurrency: "EUR",
          availability: "https://schema.org/InStock",
        },
      };
      if (typeof r.image_url === "string" && r.image_url.startsWith("https://")) {
        item.image = r.image_url;
      }
      if (Number.isFinite(price)) {
        item.offers.price = price.toFixed(2);
      }
      const until = parseDate(r.valid_until);
      if (until) {
        item.offers.priceValidUntil = until.toISOString().slice(0, 10);
      }
      return {
        "@type": "ListItem",
        position: i + 1,
        item,
      };
    }),
  };
}

function renderDealRow(r) {
  const name = escapeHtml(String(r.name || "").trim() || "Proizvod");
  const price = fmtPrice(r.price);
  const pct = Number(r.discount_pct);
  const hasDiscount = Number.isFinite(pct) && pct > 0;
  const old = hasDiscount ? fmtPrice(r.original_price) : null;
  const pctStr = hasDiscount ? `${Math.round(pct)}%` : null;
  const from = parseDate(r.valid_from);
  const until = parseDate(r.valid_until);
  let validity = "";
  if (from && until) {
    validity = `Valjanost: ${fmtDateShort(from)} – ${fmtDateFull(until)}`;
  } else if (until) {
    validity = `Valjano do ${fmtDateFull(until)}`;
  } else if (from) {
    validity = `Od ${fmtDateFull(from)}`;
  }

  const priceBits = [];
  if (old) priceBits.push(`<s>${old} €</s>`);
  if (price) priceBits.push(`<strong>${price} €</strong>`);
  if (pctStr) priceBits.push(`<span class="pct">−${pctStr}</span>`);

  return `<li>
  <span class="name">${name}</span>
  <span class="prices">${priceBits.join(" ")}</span>
  ${validity ? `<span class="valid">${escapeHtml(validity)}</span>` : ""}
</li>`;
}

function otherStoreLinksHtml(slug) {
  return STORES.filter((s) => s.slug !== slug)
    .map(
      (s) =>
        `<a href="${SITE}/akcije/${s.slug}">${escapeHtml(s.label)} akcije</a>`
    )
    .join(" · ");
}

function renderPage({ slug, label, appId, rows }) {
  const canonical = `${SITE}/akcije/${slug}`;
  const appLink = seoAppLink(appId);
  const otherLinks = otherStoreLinksHtml(slug);
  const range = dateRangeLabel(rows);
  const title = range.ok
    ? `${label} akcije od ${range.fromStr} do ${range.untilStr} – Cjenko`
    : `${label} akcije – Cjenko`;
  const description = range.ok
    ? `Aktualne ${label} akcije od ${range.fromStr} do ${range.untilStr}. Pregled popusta i cijena u eurima na Cjenku.`
    : `Aktualne ${label} akcije i popusti u eurima. Pregled na Cjenku.`;
  const h1 = range.ok
    ? `${label} akcije od ${range.fromStr} do ${range.untilStr}`
    : `${label} akcije`;
  const intro = `Pregled ${rows.length} akcija u trgovini ${label} (sortirano po najvećem popustu). Podaci iz Cjenkove baze; cijene u eurima.`;
  const jsonLd = JSON.stringify(buildJsonLd(label, canonical, rows));
  const list = rows.map(renderDealRow).join("\n");
  const umamiTag = umamiScriptHtml();

  return `<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="hr_HR" />
  <meta property="og:image" content="${SITE}/icon-512.png" />
  <meta name="theme-color" content="#EF9F27" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
${umamiTag}  <script type="application/ld+json">${jsonLd}</script>
  <style>
    :root {
      color-scheme: dark;
      --bg: #020617;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #ef9f27;
      --border: rgba(255, 255, 255, 0.1);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "DM Sans", "Segoe UI", system-ui, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
      font-size: 16px;
    }
    main { max-width: 42rem; margin: 0 auto; padding: 2rem 1.25rem 3.5rem; }
    .brand { color: var(--accent); font-weight: 700; text-decoration: none; font-size: 0.95rem; }
    h1 { font-size: 1.65rem; letter-spacing: -0.03em; margin: 0.75rem 0 0.5rem; color: #fff; }
    .intro { color: var(--muted); margin: 0 0 1.25rem; }
    .cta {
      display: inline-block;
      margin: 0 0 1.5rem;
      padding: 0.65rem 1.1rem;
      background: var(--accent);
      color: #111;
      font-weight: 700;
      text-decoration: none;
      border-radius: 0.5rem;
    }
    ul { list-style: none; padding: 0; margin: 0; }
    li {
      padding: 0.85rem 0;
      border-top: 1px solid var(--border);
      display: grid;
      gap: 0.25rem;
    }
    .name { font-weight: 600; color: #fff; }
    .prices { color: var(--text); }
    .prices s { color: var(--muted); margin-right: 0.35rem; }
    .pct { color: var(--accent); font-weight: 700; margin-left: 0.35rem; }
    .valid { color: var(--muted); font-size: 0.9rem; }
    footer { margin-top: 2rem; color: var(--muted); font-size: 0.85rem; }
    footer a { color: var(--accent); }
  </style>
</head>
<body>
  <main>
    <a class="brand" href="${SITE}/">Cjenko</a>
    <h1>${escapeHtml(h1)}</h1>
    <p class="intro">${escapeHtml(intro)}</p>
    <a class="cta" href="${escapeHtml(appLink)}">Otvori u Cjenku</a>
    <ul>
${list}
    </ul>
    <footer>
      <p>Izvor: <a href="${SITE}/">cjenko.app</a> · <a href="${escapeHtml(appLink)}">Otvori ${escapeHtml(label)} u appu</a></p>
      <p>Akcije u drugim trgovinama: ${otherLinks}</p>
    </footer>
  </main>
</body>
</html>
`;
}

async function fetchStoreDeals(sb, store) {
  const { data, error } = await sb
    .from("active_deals")
    .select(SELECT)
    .ilike("store_name", `${store.query}%`)
    .order("discount_pct", { ascending: false })
    .limit(LIMIT);

  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  const queries = STORES.map((s) => s.query);
  return rows.filter(
    (r) =>
      storeNameMatchesQuery(r.store_name, store.query, queries) &&
      dealNameMatchesStoreQuery(r.name, store.query)
  );
}

async function main() {
  loadDotEnv();
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;

  if (!url || !key) {
    console.warn(
      "[seo-pages] Skip: nedostaje VITE_SUPABASE_URL ili VITE_SUPABASE_ANON_KEY"
    );
    return;
  }

  const sb = createClient(url, key);
  let written = 0;

  for (const store of STORES) {
    try {
      const rows = await fetchStoreDeals(sb, store);
      if (rows.length < MIN_ROWS) {
        console.warn(
          `[seo-pages] Skip ${store.slug}: ${rows.length} redaka (<${MIN_ROWS}), ostavljam staru verziju`
        );
        continue;
      }
      const dir = resolve(OUT_ROOT, store.slug);
      mkdirSync(dir, { recursive: true });
      const html = renderPage({ ...store, rows });
      writeFileSync(resolve(dir, "index.html"), html, "utf8");
      console.log(`[seo-pages] Wrote /akcije/${store.slug}/ (${rows.length} akcija)`);
      written += 1;
    } catch (err) {
      console.warn(
        `[seo-pages] Skip ${store.slug}: ${err?.message || err}`
      );
    }
  }

  console.log(`[seo-pages] Gotovo: ${written}/${STORES.length} stranica`);
}

const isDirectRun =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.warn(
      `[seo-pages] Skip all (build nastavlja): ${err?.message || err}`
    );
  });
}
