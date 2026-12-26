import { useState, useRef, useEffect, useCallback } from "react";
import { X, Plus, ClipboardList } from "lucide-react";
import { CjenkoFace } from "../components/CjenkoFace";
import { BarcodeScannerModal, ScanBarcodeButton } from "../components/BarcodeScannerModal";
import { TrackPriceButton } from "../components/TrackPriceButton";
import { useProducts } from "../hooks/useProducts";
import { usePriceVerdicts } from "../hooks/usePriceVerdicts";
import { supabase } from "../lib/supabase";
import { adaptRegularPrice } from "../lib/adapters";
import { lookupByBarcode } from "../lib/barcodeLookup";
import { enqueueCartAdd } from "../lib/cartDraft";
import { loadScanHistory, pushScanHistory, clearScanHistory } from "../lib/scanHistory";
import { chainFromStoreName } from "../lib/constants";
import { productPlaceholderDataUri } from "../lib/productImage";
import { PRICE_DISCLAIMER, productDateLabel } from "../lib/priceTrust";
import { chainImportDate, loadChainImportDates } from "../lib/chainImportDates";
import { productDisplayName } from "../lib/productDisplayName";
import {
  parseQuantityFromName,
  pricePerBaseUnit,
  formatPricePerUnit,
} from "../lib/quantityParse";
import { matchProductType } from "../lib/productTypes";
import { sortBySearchRelevance } from "../lib/searchRelevance";
import { buildWatchwordIlikeQuery, matchesFoldedTerm } from "../lib/ilikeQuery";
import {
  track,
  trackPratiCijenu,
  trackSkenOtvoren,
  trackSkenUspjeh,
} from "../lib/usageEvents";
import {
  computePriceVerdict,
  priceVerdictColor,
  priceVerdictText,
} from "../lib/priceVerdict";
import { SourceBadge } from "../components/SourceBadge";

const HIGHLIGHT_GLOW_MS = 3000;
const HIGHLIGHT_GLOW_SHADOW =
  "0 0 0 2px rgba(0,255,136,0.85), 0 0 24px rgba(0,255,136,0.35)";

function highlight(text, query) {
  if (!query) return text;
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
  const parts = text.split(re);
  return parts.map((part, i) =>
    re.test(part) ? (
      <mark key={i} style={{ background: "transparent", color: "#00ff88", fontWeight: 900 }}>
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function fmt(v) {
  return (Number.isFinite(v) ? v : 0).toLocaleString("hr-HR", {
    style: "currency",
    currency: "EUR",
  });
}

/** Jedinična cijena — slična težina kao REDOVNA/AKCIJA, diskretnije boje. */
function UnitPriceBadge({ label }) {
  if (!label) return null;
  return (
    <span
      className="inline-flex flex-shrink-0 font-bold rounded px-1.5 py-0.5 tabular-nums"
      style={{
        fontSize: 10,
        letterSpacing: "0.02em",
        color: "#bae6fd",
        background: "rgba(56, 189, 248, 0.16)",
        border: "1px solid rgba(125, 211, 252, 0.35)",
      }}
    >
      {label}
    </span>
  );
}

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** @returns {{ perUnit: number, unitLabel: string, typeKey: string|null } | null} */
function getUnitPriceInfo(p) {
  const price = p.salePrice ?? p.price;
  if (price == null || !(Number(price) > 0)) return null;

  let qv = p.quantity_value ?? p.quantityValue;
  let qu = p.quantity_unit ?? p.quantityUnit;
  if (qv == null || !qu) {
    const parsed = parseQuantityFromName(p.name);
    if (parsed) {
      qv = parsed.value;
      qu = parsed.unit;
    }
  }
  const per = pricePerBaseUnit(price, qv, qu);
  if (!per || !(per.perUnit > 0)) return null;

  const typeKey = p.product_type || p.productType || matchProductType(p.name) || null;
  return { perUnit: per.perUnit, unitLabel: per.unitLabel, typeKey };
}

function sortByUnitPrice(list) {
  const annotated = list.map((p, index) => ({ p, index, info: getUnitPriceInfo(p) }));

  /** @type {Map<string, number[]>} */
  const byType = new Map();
  for (const a of annotated) {
    if (!a.info?.typeKey) continue;
    const arr = byType.get(a.info.typeKey) || [];
    arr.push(a.info.perUnit);
    byType.set(a.info.typeKey, arr);
  }

  /** @type {Map<string, number>} */
  const medByType = new Map();
  for (const [key, vals] of byType) {
    const med = median(vals);
    if (med != null && med > 0) medByType.set(key, med);
  }

  const rankable = [];
  const rest = [];
  for (const a of annotated) {
    if (!a.info) {
      rest.push(a);
      continue;
    }
    const { perUnit, typeKey } = a.info;
    if (typeKey && medByType.has(typeKey)) {
      const med = medByType.get(typeKey);
      if (perUnit < med / 5 || perUnit > 5 * med) {
        rest.push(a);
        continue;
      }
    }
    rankable.push(a);
  }

  rankable.sort((a, b) => {
    const d = a.info.perUnit - b.info.perUnit;
    return d !== 0 ? d : a.index - b.index;
  });
  rest.sort((a, b) => a.index - b.index);
  return [...rankable, ...rest].map((a) => a.p);
}

function sortProducts(list, sortMode) {
  if (sortMode === "unit_price_asc") return sortByUnitPrice(list);
  const copy = [...list];
  if (sortMode === "price_asc") {
    copy.sort((a, b) => (a.salePrice ?? 0) - (b.salePrice ?? 0));
  } else if (sortMode === "price_desc") {
    copy.sort((a, b) => (b.salePrice ?? 0) - (a.salePrice ?? 0));
  } else if (sortMode === "sale_first") {
    copy.sort((a, b) => {
      const as = a.priceSource === "sale" ? 0 : 1;
      const bs = b.priceSource === "sale" ? 0 : 1;
      if (as !== bs) return as - bs;
      return (a.salePrice ?? 0) - (b.salePrice ?? 0);
    });
  } else {
    copy.sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0));
  }
  return copy;
}

function unitPriceLabel(p) {
  const info = getUnitPriceInfo(p);
  if (!info) return null;
  return formatPricePerUnit(info.perUnit, info.unitLabel);
}

/** Pravi EAN — internu šifru / UUID ne šaljemo u lookup ni u favorite za push. */
function stableEan(code) {
  const trimmed = String(code || "").trim();
  if (trimmed.length < 8) return null;
  if (trimmed.includes("-") || trimmed.includes(":")) return null;
  return trimmed;
}

/** Samo redovna cijena s pravim EAN-om — internu šifru / UUID ne šaljemo u lookup. */
function catalogBarcodeForLookup(p) {
  if (!p || p.priceSource !== "regular") return null;
  return stableEan(p.barcode);
}

/** Jedan favorit po barkodu — ne veže EAN na letak, ne dodaje po lancu. */
function trackProductFromScan(code, offIdentity, prices, cheapestPrice) {
  const barcode = stableEan(code);
  if (!barcode) return null;
  if (!prices?.length && !offIdentity) return null;
  const best =
    (cheapestPrice != null && prices?.find((p) => p.salePrice === cheapestPrice)) ||
    prices?.[0] ||
    null;
  return {
    id: barcode,
    barcode,
    name: offIdentity?.name || best?.name || barcode,
    chain: best?.chain ?? chainFromStoreName(best?.store) ?? null,
    store: best?.store || best?.chain || null,
    salePrice: best?.salePrice,
    originalPrice: best?.originalPrice ?? best?.salePrice,
    priceSource: best?.priceSource || "regular",
    category: best?.category || null,
    image: offIdentity?.imageUrl || best?.image || null,
  };
}

function ProductResultCard({
  p,
  highlightQuery,
  onSelect,
  onAddToCart,
  showMeta,
  isCheapest,
  chainImportedAt,
}) {
  const isRegular = p.priceSource === "regular";
  const storeLabel = p.chain ?? chainFromStoreName(p.store);
  const displayName = productDisplayName(p.name);
  const imgSrc = isRegular
    ? productPlaceholderDataUri(p.name, 80)
    : p.image || productPlaceholderDataUri(p.name, 80);
  const showStrike =
    !isRegular && Number.isFinite(p.originalPrice) && p.originalPrice > p.salePrice;
  const showDiscount = !isRegular && (p.discount ?? 0) > 0;
  const dateLabel = showMeta ? productDateLabel(p, chainImportedAt) : null;
  const perUnit = unitPriceLabel(p);

  return (
    <div
      onClick={() => onSelect(p)}
      className="flex items-center rounded-2xl overflow-hidden cursor-pointer transition-all duration-200 hover:-translate-y-0.5"
      style={{
        background: isCheapest ? "rgba(0,255,136,0.06)" : "rgba(255,255,255,0.03)",
        border: isCheapest
          ? "1px solid rgba(0,255,136,0.45)"
          : p.isGlitch
            ? "1px solid rgba(0,255,136,0.14)"
            : "1px solid rgba(255,255,255,0.06)",
      }}
    >
      <img
        src={imgSrc}
        alt={displayName}
        className="flex-shrink-0 object-cover"
        style={{ width: 80, height: 80, background: p.imageBg || "#0d1f3a", opacity: 0.85 }}
        onError={(e) => {
          const fallback = productPlaceholderDataUri(p.name, 80);
          if (e.currentTarget.src !== fallback) {
            e.currentTarget.onerror = null;
            e.currentTarget.src = fallback;
          }
        }}
      />
      <div className="flex-1 px-3 py-2.5 min-w-0">
        <div className="flex items-start gap-2 mb-1">
          <p className="font-bold text-white text-[12.5px] leading-tight truncate flex-1 min-w-0">
            {highlightQuery ? highlight(displayName, highlightQuery) : displayName}
          </p>
          {isCheapest && (
            <span
              className="flex-shrink-0 font-bold rounded px-1.5 py-0.5"
              style={{
                fontSize: 9,
                letterSpacing: "0.04em",
                color: "#020617",
                background: "#00ff88",
              }}
            >
              NAJJEFTINIJE
            </span>
          )}
          <SourceBadge source={isRegular ? "regular" : "sale"} />
        </div>
        {storeLabel && (
          <p
            className="truncate"
            style={{ color: "rgba(255,255,255,0.3)", fontSize: 9, marginBottom: 4 }}
          >
            {storeLabel}
          </p>
        )}
        {dateLabel && (
          <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 9, marginBottom: 4 }}>
            {dateLabel}
          </p>
        )}
        <div className="flex items-center gap-2">
          <div className="flex items-end gap-2 min-w-0">
            <div>
              {showStrike && (
                <p
                  style={{
                    color: "rgba(255,255,255,0.25)",
                    fontSize: 10,
                    textDecoration: "line-through",
                  }}
                >
                  {fmt(p.originalPrice)}
                </p>
              )}
              <p className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>
                {fmt(p.salePrice)}
              </p>
            </div>
            <div className="pb-0.5">
              <UnitPriceBadge label={perUnit} />
            </div>
          </div>
          {showDiscount && (
            <div
              className="px-1.5 py-0.5 rounded-lg font-black text-[10px]"
              style={{
                background: p.isGlitch
                  ? "linear-gradient(135deg,#00ff88,#00cc6a)"
                  : "linear-gradient(135deg,#ffd700,#ffaa00)",
                color: "#020617",
              }}
            >
              -{p.discount}%
            </div>
          )}
          {onAddToCart && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddToCart(p);
              }}
              className="ml-auto flex items-center gap-1 px-2 py-1.5 rounded-xl font-bold"
              style={{
                background: "rgba(0,255,136,0.1)",
                border: "1px solid rgba(0,255,136,0.28)",
                color: "#00ff88",
                fontSize: 10,
              }}
              aria-label="Dodaj na popis"
            >
              <Plus size={12} strokeWidth={2.5} />
              Popis
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function SearchPage({
  onProductSelect,
  pendingBarcode = null,
  onPendingBarcodeConsumed,
  pendingSearchQuery = null,
  onPendingSearchQueryConsumed,
  pendingOpenScanner = false,
  onPendingOpenScannerConsumed,
  onCartFeedback,
  onAddedToList,
  onGoCart,
  onToggleFavorite,
  isBarcodeFavorite,
  onGoFav,
}) {
  const [chainImportDates, setChainImportDates] = useState({});
  useEffect(() => {
    let cancelled = false;
    loadChainImportDates().then((dates) => {
      if (!cancelled) setChainImportDates(dates || {});
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [query, setQuery] = useState("");
  const [sortMode, setSort] = useState("relevance");
  const [sourceFilter, setSourceFilter] = useState("Sve");
  const [regularProducts, setRegularProducts] = useState([]);
  const [regularLoading, setRegularLoading] = useState(false);
  const inputRef = useRef(null);

  const [scannerOpen, setScannerOpen] = useState(false);
  const openScanner = useCallback(() => {
    trackSkenOtvoren();
    setScannerOpen(true);
  }, []);
  const [scanResults, setScanResults] = useState(null);
  const [scanBarcode, setScanBarcode] = useState(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanNotFound, setScanNotFound] = useState(false);
  /** OFF identifikacija (naziv/brand/slika) — nikad cijena iz OFF-a */
  const [scanOffIdentity, setScanOffIdentity] = useState(null);
  const [scanSort, setScanSort] = useState("price_asc");
  const [scanSaleOnly, setScanSaleOnly] = useState(false);
  const [history, setHistory] = useState(() => loadScanHistory());
  const [glowScanId, setGlowScanId] = useState(null);
  const scanRowRefs = useRef(new Map());
  const glowTimerRef = useRef(null);
  const kupiIliCekajTrackedRef = useRef(null);
  const { byChain: priceVerdictsByChain } = usePriceVerdicts(scanBarcode);

  const searchTerm = query.trim();
  const saleSearch = searchTerm.length >= 2 ? searchTerm : undefined;
  const { products: saleProducts, loading: saleLoading } = useProducts({
    search: saleSearch,
    enabled: !!saleSearch,
    sortBy:
      sortMode === "unit_price_asc" || sortMode === "relevance" ? "price_asc" : sortMode,
  });

  const runBarcodeLookup = useCallback(async (code) => {
    kupiIliCekajTrackedRef.current = null;
    setScanLoading(true);
    setScanNotFound(false);
    setScanResults(null);
    setScanOffIdentity(null);
    setScanBarcode(code);
    setQuery("");
    setScanSaleOnly(false);
    setScanSort("price_asc");
    try {
      const { prices, offIdentity } = await lookupByBarcode(code);
      setScanOffIdentity(offIdentity || null);

      if (prices.length) {
        setScanNotFound(false);
        setScanResults(prices);
        trackSkenUspjeh();
        setHistory(
          pushScanHistory({
            barcode: code,
            name: offIdentity?.name || prices[0]?.name || null,
            found: true,
          })
        );
      } else if (offIdentity) {
        // Znamo proizvod (OFF), nemamo naše cijene
        setScanNotFound(false);
        setScanResults([]);
        setHistory(
          pushScanHistory({
            barcode: code,
            name: offIdentity.name,
            found: false,
          })
        );
      } else {
        setScanNotFound(true);
        setScanResults([]);
        setHistory(pushScanHistory({ barcode: code, found: false }));
      }
    } catch {
      setScanNotFound(true);
      setScanOffIdentity(null);
      setScanResults([]);
      setHistory(pushScanHistory({ barcode: code, found: false }));
    } finally {
      setScanLoading(false);
    }
  }, []);

  const handleDetected = useCallback(
    (code) => {
      setScannerOpen(false);
      runBarcodeLookup(code);
    },
    [runBarcodeLookup]
  );

  const handleSelectSearchResult = useCallback(
    (p) => {
      const code = catalogBarcodeForLookup(p);
      if (code) {
        runBarcodeLookup(code);
        return;
      }
      onProductSelect?.(p);
    },
    [runBarcodeLookup, onProductSelect]
  );

  const handleAddToCart = useCallback(
    async (p) => {
      // product_id (UUID) nije barkod — samo pravi EAN / sken.
      const rawCode = scanBarcode || p.barcode || null;
      const barcode =
        rawCode && String(rawCode).length >= 8 && !String(rawCode).includes("-")
          ? String(rawCode)
          : null;

      const result = await enqueueCartAdd({
        name: p.name,
        barcode,
        price: p.salePrice,
        originalPrice: p.originalPrice ?? p.salePrice,
        priceSource: p.priceSource,
        chain: p.chain || chainFromStoreName(p.store),
      });

      if (!result.ok && result.reason === "chain_mismatch") {
        onCartFeedback?.(
          `Popis je za ${result.selectedChain}. Očisti popis ili dodaj iz istog lanca.`
        );
        return;
      }
      if (!result.ok) {
        onCartFeedback?.("Nije moguće dodati na popis");
        return;
      }
      onCartFeedback?.({
        message: `Dodano na popis (${result.selectedChain})`,
        actionLabel: "Idi na popis i izračunaj",
      });
      onAddedToList?.(p);
    },
    [scanBarcode, onCartFeedback, onAddedToList]
  );

  useEffect(() => {
    if (!pendingBarcode) return;
    runBarcodeLookup(pendingBarcode);
    onPendingBarcodeConsumed?.();
  }, [pendingBarcode, runBarcodeLookup, onPendingBarcodeConsumed]);

  useEffect(() => {
    const q = String(pendingSearchQuery || "").trim();
    if (!q) return;
    setQuery(q);
    onPendingSearchQueryConsumed?.();
    try {
      inputRef.current?.focus?.();
    } catch {
      // ignore
    }
  }, [pendingSearchQuery, onPendingSearchQueryConsumed]);

  useEffect(() => {
    if (!pendingOpenScanner) return;
    openScanner();
    onPendingOpenScannerConsumed?.();
  }, [pendingOpenScanner, onPendingOpenScannerConsumed, openScanner]);

  useEffect(() => {
    const qinfo = buildWatchwordIlikeQuery(searchTerm, {
      minLen: 2,
      limit: 40,
      limitWidened: 300,
    });
    if (!qinfo) {
      setRegularProducts([]);
      setRegularLoading(false);
      return;
    }

    const { needle, limit } = qinfo;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setRegularLoading(true);
      try {
        const { data, error } = await supabase
          .from("regular_prices")
          .select("barcode, name, brand, chain, price, category, special_price, updated_at")
          .or(`name.ilike.%${needle}%,brand.ilike.%${needle}%`)
          .order("price", { ascending: true })
          .limit(limit);

        if (error) throw error;
        if (cancelled) return;

        const adapted = (data || [])
          .filter(
            (row) =>
              matchesFoldedTerm(row.name, searchTerm) ||
              matchesFoldedTerm(row.brand, searchTerm)
          )
          .slice(0, 40)
          .map((row, i) => {
            const p = adaptRegularPrice(row);
            return {
              ...p,
              id: `regular-${row.chain}-${row.barcode || row.name}-${i}`,
              image: productPlaceholderDataUri(row.name, 80),
            };
          })
          .filter((p) => Number(p.salePrice) > 0);
        setRegularProducts(adapted);
      } catch {
        if (!cancelled) setRegularProducts([]);
      } finally {
        if (!cancelled) setRegularLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchTerm]);

  const clearScan = () => {
    setScanResults(null);
    setScanBarcode(null);
    setScanNotFound(false);
    setScanOffIdentity(null);
    setScanLoading(false);
    setScanSaleOnly(false);
    setGlowScanId(null);
    if (glowTimerRef.current) {
      window.clearTimeout(glowTimerRef.current);
      glowTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (glowTimerRef.current) window.clearTimeout(glowTimerRef.current);
    };
  }, []);

  const searchOffName = () => {
    const name = scanOffIdentity?.name || "";
    clearScan();
    if (name) {
      setQuery(name);
      inputRef.current?.focus();
    }
  };

  const loading = saleLoading || regularLoading;

  const hasPositivePrice = (p) => Number(p.salePrice ?? p.price) > 0;

  const saleTagged = saleProducts
    .filter(hasPositivePrice)
    .map((p) => ({
      ...p,
      priceSource: p.priceSource || "sale",
    }));

  const regularPositive = regularProducts.filter(hasPositivePrice);

  const merged =
    sortMode === "unit_price_asc"
      ? sortProducts([...saleTagged, ...regularPositive], "unit_price_asc")
      : sortMode === "relevance"
        ? sortBySearchRelevance([...saleTagged, ...regularPositive], searchTerm)
        : [
            ...sortProducts(saleTagged, sortMode),
            ...sortProducts(regularPositive, sortMode === "discount" ? "price_asc" : sortMode),
          ];

  const results =
    sourceFilter === "Akcija"
      ? merged.filter((p) => p.priceSource === "sale")
      : sourceFilter === "Redovna"
        ? merged.filter((p) => p.priceSource === "regular")
        : merged;

  const showingScan =
    scanResults !== null || scanLoading || scanNotFound || !!scanOffIdentity;
  const scanIdentifiedNoPrice =
    !scanLoading && !!scanOffIdentity && (scanResults || []).length === 0 && !scanNotFound;
  const scanFiltered = scanSaleOnly
    ? (scanResults || []).filter((p) => p.priceSource === "sale")
    : scanResults || [];
  const scanSorted = sortProducts(scanFiltered, scanSort);
  const cheapestPrice = scanSorted.reduce((min, p) => {
    const price = p.salePrice;
    if (!Number.isFinite(price)) return min;
    return min == null || price < min ? price : min;
  }, null);
  const scanHasSale = (scanResults || []).some((p) => p.priceSource === "sale");
  const scanOnlyRegular =
    !scanLoading && !scanNotFound && (scanResults || []).length > 0 && !scanHasSale;

  const cheapestScanProduct =
    !scanLoading && scanSorted.length > 1 && cheapestPrice != null
      ? scanSorted.find((p) => p.salePrice === cheapestPrice) || null
      : null;
  const cheapestBanner = cheapestScanProduct
    ? (() => {
        const label =
          cheapestScanProduct.chain ?? chainFromStoreName(cheapestScanProduct.store);
        return label ? `Najjeftinije: ${label} · ${fmt(cheapestPrice)}` : null;
      })()
    : null;

  const scrollToCheapestScan = () => {
    const id = cheapestScanProduct?.id;
    if (!id) return;
    setGlowScanId(id);
    window.requestAnimationFrame(() => {
      scanRowRefs.current.get(id)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
    if (glowTimerRef.current) window.clearTimeout(glowTimerRef.current);
    glowTimerRef.current = window.setTimeout(() => {
      setGlowScanId(null);
      glowTimerRef.current = null;
    }, HIGHLIGHT_GLOW_MS);
  };

  const trackProduct = !scanLoading
    ? trackProductFromScan(scanBarcode, scanOffIdentity, scanSorted, cheapestPrice)
    : null;

  useEffect(() => {
    if (scanLoading || !scanBarcode || scanSorted.length === 0) return;
    const shown = scanSorted.some((p) => {
      const chain = p.chain;
      if (!chain) return false;
      return computePriceVerdict(p.salePrice, priceVerdictsByChain[chain] || []) != null;
    });
    if (!shown) return;
    if (kupiIliCekajTrackedRef.current === scanBarcode) return;
    kupiIliCekajTrackedRef.current = scanBarcode;
    track("kupi_ili_cekaj");
  }, [scanLoading, scanBarcode, scanSorted, priceVerdictsByChain]);
  const trackingPrice = !!(trackProduct && isBarcodeFavorite?.(trackProduct.barcode));
  const handleTrackPrice = () => {
    if (!trackProduct) return;
    if (trackingPrice) {
      onGoFav?.();
      return;
    }
    trackPratiCijenu();
    onToggleFavorite?.(trackProduct);
  };

  return (
    <div className="flex-1 min-h-0 h-full overflow-y-auto" style={{ scrollbarWidth: "none" }}>
      <div className="px-4 pt-8 pb-4">
        <h1 className="font-black text-white mb-1" style={{ fontSize: 26, letterSpacing: "-0.03em" }}>
          Pretraga
        </h1>
        <p style={{ color: "rgba(255,255,255,0.3)", fontSize: 13, marginBottom: 16 }}>
          Pronađi akcije i redovne cijene
        </p>

        <div className="flex gap-2 mb-4">
          <div className="relative flex-1 min-w-0">
            <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none">
              <CjenkoFace size={22} />
            </div>
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                clearScan();
                setQuery(e.target.value);
              }}
              placeholder="Npr. Nutella, kava, mlijeko..."
              className="w-full rounded-2xl pl-11 pr-11 py-3.5 text-white text-[15px] outline-none transition-all duration-200"
              style={{
                background: "rgba(255,255,255,0.05)",
                border: query ? "1px solid rgba(0,255,136,0.4)" : "1px solid rgba(255,255,255,0.1)",
                fontFamily: "'DM Sans',sans-serif",
                boxShadow: query ? "0 0 0 3px rgba(0,255,136,0.06)" : "none",
              }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)" }}
              >
                <X size={13} style={{ color: "rgba(255,255,255,0.5)" }} />
              </button>
            )}
          </div>
          <ScanBarcodeButton onClick={openScanner} />
        </div>

        <div className="flex gap-2 overflow-x-auto mb-2" style={{ scrollbarWidth: "none" }}>
          {["Sve", "Akcija", "Redovna"].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setSourceFilter(c)}
              className="whitespace-nowrap px-3 py-1.5 rounded-full text-[11px] font-semibold flex-shrink-0 transition-all duration-200"
              style={{
                background: sourceFilter === c ? "rgba(0,255,136,0.1)" : "rgba(255,255,255,0.04)",
                border:
                  sourceFilter === c ? "1px solid rgba(0,255,136,0.3)" : "1px solid rgba(255,255,255,0.07)",
                color: sourceFilter === c ? "#00ff88" : "rgba(255,255,255,0.45)",
              }}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {showingScan && (
        <div className="px-4">
          <div className="flex items-center justify-between mb-2">
            <p style={{ fontSize: 12, color: "rgba(255,255,255,0.4)" }}>
              {scanLoading ? (
                "Tražim po barkodu..."
              ) : (
                <>
                  Barkod{" "}
                  <span className="text-white font-bold">{scanBarcode}</span>
                  {" · "}
                  <span className="text-white font-bold">{scanSorted.length}</span> rezultata
                </>
              )}
            </p>
            <button
              type="button"
              onClick={clearScan}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold"
              style={{
                background: "rgba(255,255,255,0.05)",
                border: "1px solid rgba(255,255,255,0.08)",
                color: "rgba(255,255,255,0.6)",
              }}
            >
              Očisti
            </button>
          </div>

          {!scanLoading && scanOffIdentity && (
            <div
              className="flex items-center gap-3 mb-3 rounded-2xl px-3 py-2.5"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.08)",
              }}
            >
              {scanOffIdentity.imageUrl ? (
                <img
                  src={scanOffIdentity.imageUrl}
                  alt=""
                  className="w-12 h-12 rounded-xl object-contain flex-shrink-0"
                  style={{ background: "rgba(255,255,255,0.06)" }}
                />
              ) : (
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 text-xl opacity-40"
                  style={{ background: "rgba(255,255,255,0.06)" }}
                >
                  📦
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="font-bold text-white truncate" style={{ fontSize: 14 }}>
                  {scanOffIdentity.name}
                </p>
                {scanOffIdentity.brand && (
                  <p className="truncate" style={{ fontSize: 12, color: "rgba(255,255,255,0.45)" }}>
                    {scanOffIdentity.brand}
                  </p>
                )}
                <p style={{ fontSize: 10, color: "rgba(255,255,255,0.28)", marginTop: 2 }}>
                  Identificirano (Open Food Facts) · cijene samo iz Cjenka
                </p>
              </div>
            </div>
          )}

          {!scanLoading && !scanNotFound && (scanResults || []).length > 0 && (
            <>
              <p
                className="mb-2"
                style={{ fontSize: 11, color: "rgba(255,255,255,0.32)", lineHeight: 1.45 }}
              >
                {PRICE_DISCLAIMER} Akcije mogu ovisiti o trgovini i roku.
              </p>
              <div className="flex gap-2 mb-3 flex-wrap">
                <button
                  type="button"
                  onClick={() =>
                    setScanSort((s) => (s === "price_asc" ? "sale_first" : "price_asc"))
                  }
                  className="px-3 py-1.5 rounded-xl text-[11px] font-semibold"
                  style={{
                    background: "rgba(255,255,255,0.05)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    color: "rgba(255,255,255,0.65)",
                  }}
                >
                  ↕ {scanSort === "sale_first" ? "Prvo akcije" : "Najniža cijena"}
                </button>
                <button
                  type="button"
                  onClick={() => setScanSaleOnly((v) => !v)}
                  className="px-3 py-1.5 rounded-xl text-[11px] font-semibold"
                  style={{
                    background: scanSaleOnly ? "rgba(0,255,136,0.1)" : "rgba(255,255,255,0.05)",
                    border: scanSaleOnly
                      ? "1px solid rgba(0,255,136,0.3)"
                      : "1px solid rgba(255,255,255,0.08)",
                    color: scanSaleOnly ? "#00ff88" : "rgba(255,255,255,0.65)",
                  }}
                >
                  Samo akcije
                </button>
              </div>
            </>
          )}

          {!scanLoading && scanNotFound ? (
            <div className="py-10 text-center">
              <div className="text-5xl mb-4 opacity-40">📷</div>
              <p className="font-black mb-2" style={{ fontSize: 18, color: "rgba(255,255,255,0.4)" }}>
                Proizvod nije pronađen u bazi
              </p>
              <p
                style={{
                  fontSize: 13,
                  color: "rgba(255,255,255,0.22)",
                  lineHeight: 1.7,
                  marginBottom: 8,
                }}
              >
                Barkod <span className="text-white/50">{scanBarcode}</span> nije u redovnim
                cijenama ni kod jednog lanca.
              </p>
              <p style={{ fontSize: 12, color: "rgba(255,255,255,0.28)", lineHeight: 1.6 }}>
                Pokušaj skenirati ponovo, unesi EAN ručno, ili potraži proizvod po nazivu.
              </p>
              <div className="mt-5 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={openScanner}
                  className="px-5 py-2.5 rounded-2xl font-bold text-sm"
                  style={{
                    background: "rgba(0,255,136,0.1)",
                    border: "1px solid rgba(0,255,136,0.2)",
                    color: "#00ff88",
                  }}
                >
                  Skeniraj / unesi ponovo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearScan();
                    inputRef.current?.focus();
                  }}
                  className="px-5 py-2.5 rounded-2xl font-bold text-sm"
                  style={{
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.1)",
                    color: "rgba(255,255,255,0.55)",
                  }}
                >
                  Traži po nazivu
                </button>
              </div>
            </div>
          ) : scanIdentifiedNoPrice ? (
            <div className="py-6 text-center">
              <p
                className="font-bold mb-2 px-2"
                style={{ fontSize: 15, color: "rgba(255,255,255,0.55)", lineHeight: 1.45 }}
              >
                {scanOffIdentity.name} — nemamo cijene za ovaj proizvod
              </p>
              <p
                style={{
                  fontSize: 12,
                  color: "rgba(255,255,255,0.28)",
                  lineHeight: 1.6,
                  marginBottom: 16,
                }}
              >
                Znamo što je skenirano, ali u našoj bazi nema cijene za taj artikl.
              </p>
              <div className="flex flex-col items-center gap-2">
                {trackProduct && (
                  <TrackPriceButton tracking={trackingPrice} onClick={handleTrackPrice} />
                )}
                <button
                  type="button"
                  onClick={searchOffName}
                  className="px-5 py-2.5 rounded-2xl font-bold text-sm"
                  style={{
                    background: "rgba(0,255,136,0.1)",
                    border: "1px solid rgba(0,255,136,0.2)",
                    color: "#00ff88",
                  }}
                >
                  Potraži po imenu
                </button>
                <button
                  type="button"
                  onClick={openScanner}
                  className="px-5 py-2.5 rounded-2xl font-bold text-sm"
                  style={{
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.1)",
                    color: "rgba(255,255,255,0.55)",
                  }}
                >
                  Skeniraj / unesi ponovo
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 pb-8">
              {scanOnlyRegular && (
                <p
                  className="rounded-xl px-3 py-2"
                  style={{
                    fontSize: 12,
                    lineHeight: 1.45,
                    color: "rgba(255,255,255,0.45)",
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.06)",
                  }}
                >
                  Prikazane su redovne cijene. Akcija nije potvrđena po nazivu u bazi — može i dalje
                  biti na polici.
                </p>
              )}
              {!scanLoading && scanSaleOnly && scanSorted.length === 0 && (
                <p style={{ fontSize: 13, color: "rgba(255,255,255,0.35)", textAlign: "center" }}>
                  Nema potvrđenih akcija za ovaj barkod. Isključi „Samo akcije“.
                </p>
              )}
              {cheapestBanner && (
                <button
                  type="button"
                  onClick={scrollToCheapestScan}
                  className="rounded-xl px-3 py-2 mb-1 text-left w-full"
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: "#00ff88",
                    background: "rgba(0,255,136,0.08)",
                    border: "1px solid rgba(0,255,136,0.22)",
                  }}
                >
                  {cheapestBanner}
                </button>
              )}
              {trackProduct && (
                <TrackPriceButton tracking={trackingPrice} onClick={handleTrackPrice} />
              )}
              {scanSorted.map((p) => {
                const verdict = p.chain
                  ? computePriceVerdict(
                      p.salePrice,
                      priceVerdictsByChain[p.chain] || []
                    )
                  : null;
                const verdictText = priceVerdictText(verdict);
                return (
                <div
                  key={p.id}
                  ref={(el) => {
                    if (el) scanRowRefs.current.set(p.id, el);
                    else scanRowRefs.current.delete(p.id);
                  }}
                  className="rounded-2xl transition-shadow duration-300"
                  style={
                    glowScanId === p.id
                      ? { boxShadow: HIGHLIGHT_GLOW_SHADOW }
                      : undefined
                  }
                >
                  <ProductResultCard
                    p={p}
                    onSelect={onProductSelect}
                    onAddToCart={handleAddToCart}
                    showMeta
                    isCheapest={
                      cheapestPrice != null &&
                      Number.isFinite(p.salePrice) &&
                      p.salePrice === cheapestPrice
                    }
                    chainImportedAt={chainImportDate(chainImportDates, p.chain)}
                  />
                  {verdictText && (
                    <p
                      style={{
                        fontSize: 11,
                        marginTop: 4,
                        marginBottom: 2,
                        paddingLeft: 4,
                        color: priceVerdictColor(verdict.kind),
                      }}
                    >
                      {verdictText}
                    </p>
                  )}
                </div>
                );
              })}
              {!scanLoading && scanSorted.length > 0 && (
                <button
                  type="button"
                  onClick={() => onGoCart?.()}
                  className="mt-1 w-full py-2.5 rounded-xl font-bold flex items-center justify-center gap-2"
                  style={{
                    background: "rgba(0,255,136,0.1)",
                    border: "1px solid rgba(0,255,136,0.28)",
                    color: "#00ff88",
                    fontSize: 13,
                  }}
                >
                  <ClipboardList size={15} />
                  Idi na popis i izračunaj
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!showingScan && !query && history.length > 0 && (
        <div className="px-4 pb-6">
          <div className="flex items-center justify-between mb-2">
            <p className="font-bold" style={{ fontSize: 12, color: "rgba(255,255,255,0.45)" }}>
              NEDAVNI SKENOVI
            </p>
            <button
              type="button"
              onClick={() => setHistory(clearScanHistory())}
              className="text-[11px] font-semibold"
              style={{ color: "rgba(255,255,255,0.35)" }}
            >
              Očisti
            </button>
          </div>
          <ul className="flex flex-col gap-1.5">
            {history.map((h) => (
              <li key={`${h.barcode}-${h.at}`}>
                <button
                  type="button"
                  onClick={() => runBarcodeLookup(h.barcode)}
                  className="w-full text-left rounded-xl px-3 py-2.5"
                  style={{
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid rgba(255,255,255,0.06)",
                  }}
                >
                  <p className="font-bold text-white truncate" style={{ fontSize: 13 }}>
                    {h.name || h.barcode}
                  </p>
                  <p style={{ fontSize: 10, color: "rgba(255,255,255,0.3)", marginTop: 2 }}>
                    {h.barcode}
                    {h.found ? "" : " · nije u bazi"}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!showingScan && query && (
        <div className="px-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <p style={{ fontSize: 12, color: "rgba(255,255,255,0.4)" }}>
              {loading ? (
                "Tražim..."
              ) : (
                <>
                  <span className="text-white font-bold">{results.length}</span> rezultata
                </>
              )}
            </p>
            <div
              className="flex items-center rounded-xl p-0.5 flex-shrink-0"
              style={{
                background: "rgba(255,255,255,0.05)",
                border: "1px solid rgba(255,255,255,0.08)",
              }}
              role="group"
              aria-label="Sortiranje"
            >
              <button
                type="button"
                onClick={() => setSort("relevance")}
                className="px-2 py-1.5 rounded-[10px] text-[10px] font-semibold"
                style={{
                  background:
                    sortMode === "relevance" ? "rgba(0,255,136,0.18)" : "transparent",
                  color: sortMode === "relevance" ? "#00ff88" : "rgba(255,255,255,0.55)",
                }}
              >
                Podudaranje
              </button>
              <button
                type="button"
                onClick={() => setSort("price_asc")}
                className="px-2 py-1.5 rounded-[10px] text-[10px] font-semibold"
                style={{
                  background: sortMode === "price_asc" ? "rgba(255,255,255,0.12)" : "transparent",
                  color: sortMode === "price_asc" ? "#fff" : "rgba(255,255,255,0.55)",
                }}
              >
                Cijena
              </button>
              <button
                type="button"
                onClick={() => setSort("unit_price_asc")}
                className="px-2 py-1.5 rounded-[10px] text-[10px] font-semibold"
                style={{
                  background:
                    sortMode === "unit_price_asc" ? "rgba(56,189,248,0.22)" : "transparent",
                  color: sortMode === "unit_price_asc" ? "#bae6fd" : "rgba(255,255,255,0.55)",
                }}
              >
                Cijena po kg
              </button>
            </div>
          </div>

          {!loading && results.length > 0 && (
            <p
              className="mb-3"
              style={{ fontSize: 11, color: "rgba(255,255,255,0.32)", lineHeight: 1.45 }}
            >
              {PRICE_DISCLAIMER}
            </p>
          )}

          {!loading && results.length === 0 ? (
            <div className="py-10 text-center">
              <div className="text-5xl mb-4 opacity-40">🔍</div>
              <p className="font-black mb-2" style={{ fontSize: 18, color: "rgba(255,255,255,0.4)" }}>
                Nema rezultata
              </p>
              <p style={{ fontSize: 13, color: "rgba(255,255,255,0.22)", lineHeight: 1.7 }}>
                Pokušaj s drugim pojmom
              </p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="mt-4 px-5 py-2.5 rounded-2xl font-bold text-sm"
                style={{
                  background: "rgba(0,255,136,0.1)",
                  border: "1px solid rgba(0,255,136,0.2)",
                  color: "#00ff88",
                }}
              >
                Očisti pretragu
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 pb-8">
              {results.map((p) => (
                <ProductResultCard
                  key={p.id}
                  p={p}
                  highlightQuery={query}
                  onSelect={handleSelectSearchResult}
                  onAddToCart={handleAddToCart}
                  showMeta
                  chainImportedAt={chainImportDate(chainImportDates, p.chain)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleDetected}
      />
    </div>
  );
}
