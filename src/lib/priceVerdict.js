/**
 * Presuda cijene iz price_history za jedan barkod + lanac.
 * Prozor 84 dana; outlieri izvan 0.5–2× trenutne cijene se ignoriraju.
 */

export const PRICE_VERDICT_WINDOW_DAYS = 84;
const WINDOW_MS = PRICE_VERDICT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const PRICE_EPS = 0.005;
const LOWEST_SWING = 1.05;
const CHEAPER_RATIO = 0.97;
const OUTLIER_LOW = 0.5;
const OUTLIER_HIGH = 2;
const SAME_PRICE_RATIO = 0.01;

function latestHistoryRow(rows) {
  let best = null;
  let bestT = -Infinity;
  for (const row of rows) {
    const t = toTime(row?.detected_at);
    if (t == null) continue;
    if (t > bestT) {
      bestT = t;
      best = row;
    }
  }
  return best;
}

function toPrice(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toTime(iso) {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

function nowMs(now) {
  if (now instanceof Date) {
    const t = now.getTime();
    return Number.isNaN(t) ? Date.now() : t;
  }
  if (typeof now === "number" && Number.isFinite(now)) return now;
  if (now != null) {
    const t = new Date(now).getTime();
    if (!Number.isNaN(t)) return t;
  }
  return Date.now();
}

function isOutlier(price, currentPrice) {
  return price < currentPrice * OUTLIER_LOW || price > currentPrice * OUTLIER_HIGH;
}

/**
 * @param {number} currentPrice
 * @param {Array<{ old_price?: unknown, new_price?: unknown, detected_at?: unknown }>} rows
 * @param {Date|number|string} [now]
 * @returns {{ kind: 'najniza'|'bilo_jeftinije'|'ista', minPrice: number|null, minDate: string|null } | null}
 */
export function computePriceVerdict(currentPrice, rows, now) {
  const current = toPrice(currentPrice);
  if (current == null || current <= 0) return null;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const tNow = nowMs(now);
  const windowStart = tNow - WINDOW_MS;
  const points = [];
  let anyInWindow = false;

  for (const row of rows) {
    const detected = toTime(row?.detected_at);
    if (detected == null) continue;
    if (detected < windowStart || detected > tNow) continue;
    anyInWindow = true;
    const date = row.detected_at;
    for (const raw of [row.old_price, row.new_price]) {
      const price = toPrice(raw);
      if (price == null) continue;
      if (isOutlier(price, current)) continue;
      points.push({ price, date, t: detected });
    }
  }

  if (points.length > 0) {
    let minPrice = points[0].price;
    let minDate = points[0].date;
    let minT = points[0].t;
    let maxPrice = points[0].price;
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      if (p.price < minPrice - 1e-12 || (Math.abs(p.price - minPrice) <= 1e-12 && p.t > minT)) {
        minPrice = p.price;
        minDate = p.date;
        minT = p.t;
      }
      if (p.price > maxPrice) maxPrice = p.price;
    }

    if (current <= minPrice + PRICE_EPS && maxPrice >= current * LOWEST_SWING) {
      return { kind: "najniza", minPrice, minDate };
    }
    if (minPrice < current * CHEAPER_RATIO) {
      return { kind: "bilo_jeftinije", minPrice, minDate };
    }
    return null;
  }

  if (!anyInWindow) {
    const last = latestHistoryRow(rows);
    const lastNew = toPrice(last?.new_price);
    if (lastNew == null) return null;
    if (Math.abs(current - lastNew) <= current * SAME_PRICE_RATIO) {
      return { kind: "ista", minPrice: null, minDate: null };
    }
    return null;
  }
  return null;
}

function formatVerdictDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}

function formatVerdictPrice(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "";
  return `${n.toLocaleString("hr-HR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

/** Tekst linije za UI; null ako nema presude. */
export function priceVerdictText(verdict) {
  if (!verdict?.kind) return null;
  if (verdict.kind === "najniza") return "✓ Najniža cijena u zadnjih 12 tjedana";
  if (verdict.kind === "bilo_jeftinije") {
    const price = formatVerdictPrice(verdict.minPrice);
    const date = formatVerdictDate(verdict.minDate);
    if (!price) return null;
    return date
      ? `Zna biti jeftinije: ${price} (${date})`
      : `Zna biti jeftinije: ${price}`;
  }
  if (verdict.kind === "ista") return "Ista cijena zadnjih 12 tjedana";
  return null;
}

export function priceVerdictColor(kind) {
  if (kind === "najniza") return "#00ff88";
  if (kind === "bilo_jeftinije") return "#f5a524";
  if (kind === "ista") return "rgba(255,255,255,0.4)";
  return null;
}
