import { chainFromStoreName } from './constants'
import { resolveProductImage } from './productImage'

/** Red iz deals + products + stores (useProducts). */
export function adaptDealRow(row) {
  const product = row.products ?? {};
  const store = row.stores ?? {};
  return adaptDeal({
    deal_id: row.id,
    product_id: row.product_id,
    name: product.name,
    brand: product.brand,
    barcode: product.barcode || null,
    store_name: store.name,
    category: product.category,
    original_price: row.original_price,
    price: row.price,
    discount_pct: row.discount_pct,
    image_url: product.image_url,
    valid_from: row.valid_from,
    valid_until: row.valid_until,
    created_at: row.created_at,
    scraped_at: row.scraped_at,
    // products.created_at (ugniježđeno) — ne deal.created_at
    product_created_at: product.created_at ?? null,
  });
}

export function adaptDeal(deal) {
  return {
    id:            deal.deal_id,
    product_id:    deal.product_id,
    barcode:       deal.barcode || null,
    name:          deal.name,
    store:         deal.store_name,
    chain:         chainFromStoreName(deal.store_name),
    category:      deal.category,
    originalPrice: parseFloat(deal.original_price),
    salePrice:     parseFloat(deal.price),
    discount:      deal.discount_pct,
    image:         resolveProductImage(deal.name, deal.image_url, 400),
    imageBg:       "#0d1f3a",
    isGlitch:      deal.discount_pct >= 50,
    isHot:         deal.discount_pct >= 30,
    validUntil:    deal.valid_until,
    validFrom:     deal.valid_from,
    createdAt:     deal.created_at,
    // active_deals put nema product_created_at → null (bez fallbacka na deal.created_at)
    productCreatedAt: deal.product_created_at ?? null,
    scrapedAt:     deal.scraped_at,
    expiresIn:     daysLeftLabel(deal.valid_until),
    expiryUrgency: urgency(deal.valid_until),
    distanceM:     deal.distance_km ? Math.round(deal.distance_km * 1000) : null,
    inStock:       true,
    priceSource:   'sale',
    keywords:      `${deal.name} ${deal.store_name} ${deal.category}`.toLowerCase(),
    description:   deal.discount_pct > 0
      ? `${deal.name} na akciji. Popust ${deal.discount_pct}%.`
      : `${deal.name} na akciji.`,
  }
}

/** Red iz regular_prices (redovna cijena, nije akcija). */
export function adaptRegularPrice(row) {
  const price = parseFloat(row.price)
  return {
    id:            row.barcode,
    product_id:    row.barcode,
    barcode:       row.barcode || null,
    name:          row.name,
    store:         row.chain,
    chain:         row.chain,
    category:      row.category,
    originalPrice: price,
    salePrice:     price,
    discount:      0,
    image:         resolveProductImage(row.name, null, 400),
    imageBg:       '#0d1f3a',
    isGlitch:      false,
    isHot:         false,
    validUntil:    null,
    validFrom:     null,
    createdAt:     null,
    productCreatedAt: null,
    scrapedAt:     row.updated_at ?? null,
    expiresIn:     null,
    expiryUrgency: 'ok',
    distanceM:     null,
    inStock:       true,
    priceSource:   'regular',
    keywords:      `${row.name} ${row.chain} ${row.category || ''}`.toLowerCase(),
    description:   `${row.name} — redovna cijena u ${row.chain}.`,
  }
}

function daysLeftLabel(validUntil) {
  const diff = new Date(validUntil) - new Date()
  const hours = Math.ceil(diff / (1000 * 60 * 60))
  if (hours <= 0)  return 'Isteklo'
  if (hours < 24)  return `${hours}h`
  const days = Math.ceil(hours / 24)
  if (days === 1)  return '1d'
  return `${days}d`
}

function urgency(validUntil) {
  const diff = new Date(validUntil) - new Date()
  const hours = Math.ceil(diff / (1000 * 60 * 60))
  if (hours <= 12) return 'urgent'
  if (hours <= 48) return 'soon'
  return 'ok'
}
