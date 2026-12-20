import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { Plus, X, Trash2, Loader2, ChevronDown, Share2, MapPin } from "lucide-react";
import { CjenkoFace } from "../components/CjenkoFace";
import { analyzeChainCart, REGULAR_PRICE_CHAINS, unavailableReasonLabel } from "../lib/cartCompare";
import { useProductSuggestions } from "../hooks/useProductSuggestions";
import { useUserLocation } from "../hooks/useUserLocation";
import { STORES } from "../lib/constants";
import { loadCartDraft, saveCartDraft, reindexLineOverrides } from "../lib/cartDraft";
import { enrichItemsWithBarcodes, resolveUniqueBarcode } from "../lib/resolveCartBarcode";
import { PRICE_DISCLAIMER } from "../lib/priceTrust";
import {
  parseQuantityFromName,
  pricePerBaseUnit,
  formatPricePerUnit,
} from "../lib/quantityParse";
import { normalizeImageUrl } from "../lib/productImage";
import { applyDisplayOverrides, overrideKey } from "../lib/cartDisplayOverrides";
import {
  notifyCartAdded,
  trackKosaricaIzracunaj,
  trackKosaricaPodijeljeno,
  trackBlagdanskaListaPrikazana,
  trackBlagdanskaListaDodana,
} from "../lib/usageEvents";
import { SourceBadge } from "../components/SourceBadge";
import { getHolidayCarts, holidayListToCartItems } from "../lib/holidayCarts";
import {
  buildShareCartText,
  hasCompleteShareChain,
  joinHrLabels,
  SHARE_CART_URL,
} from "../lib/shareCartText";

const HOLIDAY_COMPARE_HINT =
  "Isti proizvodi (isti barkod) u trgovinama koje ih vode. Cijene iz cjenika, provjeri na polici.";

const fmtEur = (v) =>
  (v ?? 0).toLocaleString("hr-HR", { style: "currency", currency: "EUR" });

/** Ispod ovoga ušteda nije hero (izbjegava 0,01 € spektakl) — samo UI, ne dira izračun. */
const MIN_SAVINGS_HIGHLIGHT = 0.1;

/** Koliko linija ima cijenu — samo za prikaz X od Y. */
function countFound(lines) {
  if (!Array.isArray(lines)) return 0;
  return lines.filter((l) => l?.available && l.price != null).length;
}

/**
 * Badge na narančastom primary sažetku — samo UI.
 * Uspoređuje samo kompletne košarice (isto pravilo kao lista others).
 */
function primarySummaryBadge(results) {
  const primary = results?.primary;
  if (!primary) return null;
  const itemCount = results.itemCount || primary.lines?.length || 0;
  const primaryComplete = itemCount > 0 && countFound(primary.lines) >= itemCount;
  if (!primaryComplete) return null;

  let bestOther = null;
  for (const row of results.others || []) {
    const y = results.itemCount || row.lines?.length || 0;
    const x = countFound(row.lines);
    if (!(y > 0 && x >= y)) continue;
    if (!bestOther || (row.total ?? 0) < (bestOther.total ?? 0)) bestOther = row;
  }

  if (bestOther) {
    const cheaperBy = (primary.total ?? 0) - (bestOther.total ?? 0);
    if (cheaperBy >= MIN_SAVINGS_HIGHLIGHT) {
      return `Jeftinije u ${bestOther.label} za ${fmtEur(cheaperBy)}`;
    }
  }
  return "Najjeftinije";
}

const PRIMARY_SUMMARY_BADGE_STYLE = {
  display: "inline-block",
  fontSize: 10,
  fontWeight: 700,
  lineHeight: 1.2,
  padding: "2px 7px",
  borderRadius: 999,
  color: "#00ff88",
  background: "rgba(0,255,136,0.18)",
  border: "1px solid rgba(0,255,136,0.35)",
  marginTop: 6,
};

/** Svi dostupni retci su točan artikl (barkod/naziv) — ne sličan tip. */
function allExactMatches(lines) {
  if (!Array.isArray(lines)) return false;
  const available = lines.filter((l) => l?.available && l.price != null);
  if (!available.length) return false;
  return available.every((l) => l.matchedBy === "barcode" || l.matchedBy === "name");
}

function foundLabel(found, total, { barcodeCart = false, chainLabel = "" } = {}) {
  if (!total) return null;
  if (found >= total) return `Pronađeno ${total} od ${total} · kompletan popis`;
  if (found === 0 && barcodeCart && chainLabel) {
    return `${chainLabel} ne vodi ove artikle u našoj bazi`;
  }
  if (found === 0) return `Pronađeno 0 od ${total} · nema pogodaka`;
  return `Pronađeno ${found} od ${total} · djelomična usporedba`;
}

/** Samo potpuno stroga božićna košarica (svaka stavka strictBarcode). */
function isBarcodeCart(items) {
  if (!Array.isArray(items) || !items.length) return false;
  return items.every((it) => it?.strictBarcode === true);
}

/** Diskretna oznaka pouzdanosti uparivanja — samo UI. */
function MatchByHint({ matchedBy, productTypeLabel }) {
  if (matchedBy === "barcode") {
    return (
      <span style={{ fontSize: 10, color: "rgba(255,255,255,0.28)", flexShrink: 0 }}>
        isti barkod
      </span>
    );
  }
  if (matchedBy === "name") {
    return (
      <span style={{ fontSize: 10, color: "rgba(255,255,255,0.28)", flexShrink: 0 }}>
        po nazivu
      </span>
    );
  }
  if (matchedBy === "manual") {
    return (
      <span style={{ fontSize: 10, color: "rgba(0,255,136,0.65)", flexShrink: 0 }}>
        ručno odabrano
      </span>
    );
  }
  if (matchedBy === "type_unit") {
    return (
      <span style={{ fontSize: 10, color: "rgba(239,159,39,0.75)", flexShrink: 0 }}>
        sličan {productTypeLabel || "tip"}
      </span>
    );
  }
  return null;
}

/** Diskretni €/kg, €/L ili €/kom uz cijenu — samo UI. */
function unitPriceHint(name, price, quantityValue, quantityUnit) {
  let qv = quantityValue;
  let qu = quantityUnit;
  if (qv == null || !qu) {
    const parsed = parseQuantityFromName(name);
    if (parsed) {
      qv = parsed.value;
      qu = parsed.unit;
    }
  }
  const per = pricePerBaseUnit(price, qv, qu);
  if (!per) return null;
  return formatPricePerUnit(per.perUnit, per.unitLabel);
}

const CHAIN_OPTIONS = STORES.filter((s) => REGULAR_PRICE_CHAINS.includes(s.id));

/**
 * Google Maps pretraga SAMO za taj lanac.
 * S GPS: centrira mapu na korisnika (bliže lokacije).
 * Bez GPS: samo ime lanca — bez grada u queryju (izbjegava "sve u Zagrebu").
 * Ne prikazuje adresu u app UI.
 */
function googleMapsChainUrl(chainLabel, coords) {
  const chain = String(chainLabel || "").trim();
  if (!chain) return "https://www.google.com/maps";

  if (
    coords &&
    Number.isFinite(coords.lat) &&
    Number.isFinite(coords.lng)
  ) {
    return `https://www.google.com/maps/search/${encodeURIComponent(chain)}/@${coords.lat},${coords.lng},14z`;
  }

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(chain)}`;
}

function OpenInMapsButton({ chainLabel, requestLocation }) {
  const openMaps = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    let nextCoords = null;
    try {
      if (typeof requestLocation === "function") {
        nextCoords = await requestLocation();
      }
    } catch {
      nextCoords = null;
    }
    const href = googleMapsChainUrl(chainLabel, nextCoords);
    window.open(href, "_blank", "noopener,noreferrer");
  };

  return (
    <button
      type="button"
      onClick={openMaps}
      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-bold"
      style={{
        background: "rgba(255,255,255,0.06)",
        border: "1px solid rgba(255,255,255,0.12)",
        color: "rgba(255,255,255,0.85)",
        fontSize: 12,
      }}
    >
      <MapPin size={13} />
      Otvori u Google Maps
    </button>
  );
}

/** Sheet za ručni odabir zamjene u jednom lancu — samo UI. */
function SubstitutePickerSheet({ chain, chainLabel, cartName, onClose, onPick }) {
  const [query, setQuery] = useState("");
  const { suggestions, loading } = useProductSuggestions(query, chain);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-lg rounded-t-2xl p-4 pb-8"
        style={{
          background: "#0d1f3a",
          border: "1px solid rgba(255,255,255,0.1)",
          maxHeight: "78vh",
          display: "flex",
          flexDirection: "column",
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Zamjena u ${chainLabel}`}
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0">
            <p className="font-black text-white" style={{ fontSize: 15 }}>
              Zamjena u {chainLabel}
            </p>
            <p
              className="truncate mt-0.5"
              style={{ fontSize: 12, color: "rgba(255,255,255,0.45)" }}
              title={cartName}
            >
              Za: {cartName || "—"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg flex-shrink-0"
            style={{ color: "rgba(255,255,255,0.55)" }}
            aria-label="Zatvori"
          >
            <X size={18} />
          </button>
        </div>

        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Pretraži proizvod u ovom lancu…"
          className="w-full rounded-xl px-3 py-2.5 mb-3 outline-none"
          style={{
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.12)",
            color: "#fff",
            fontSize: 14,
          }}
        />

        <div className="overflow-y-auto min-h-0 flex-1 space-y-1.5">
          {loading && (
            <p style={{ color: "rgba(255,255,255,0.4)", fontSize: 13 }} className="py-2">
              Tražim…
            </p>
          )}
          {!loading && query.trim().length >= 2 && suggestions.length === 0 && (
            <p style={{ color: "rgba(255,255,255,0.4)", fontSize: 13 }} className="py-2">
              Nema pogodaka u {chainLabel}
            </p>
          )}
          {!loading &&
            suggestions.map((s) => (
              <button
                key={`${s.source}-${s.name}-${s.barcode || ""}`}
                type="button"
                onClick={() => onPick(s)}
                className="w-full text-left rounded-xl px-3 py-2.5"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.08)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="truncate text-white font-medium" style={{ fontSize: 13 }}>
                    {s.name}
                  </span>
                  <SourceBadge source={s.source === "sale" ? "sale" : "regular"} />
                </div>
                <p className="tabular-nums mt-0.5" style={{ color: "#00ff88", fontSize: 13 }}>
                  {fmtEur(s.price)}
                </p>
              </button>
            ))}
          {query.trim().length < 2 && (
            <p style={{ color: "rgba(255,255,255,0.35)", fontSize: 12 }} className="py-1">
              Upiši barem 2 znaka za pretragu.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function SubstituteLineActions({ hasOverride, onOpen, onClear }) {
  return (
    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
      <button
        type="button"
        onClick={onOpen}
        className="font-bold rounded-lg px-2.5 py-1"
        style={{
          fontSize: 11,
          color: "#00ff88",
          background: "rgba(0,255,136,0.1)",
          border: "1px solid rgba(0,255,136,0.28)",
        }}
      >
        {hasOverride ? "Promijeni zamjenu" : "Odaberi zamjenu"}
      </button>
      {hasOverride && (
        <button
          type="button"
          onClick={onClear}
          className="font-semibold rounded-lg px-2 py-1"
          style={{
            fontSize: 11,
            color: "rgba(255,255,255,0.45)",
            background: "transparent",
            border: "1px solid rgba(255,255,255,0.12)",
          }}
        >
          Ukloni zamjenu
        </button>
      )}
    </div>
  );
}

export function CartPage({ holidayIntent = 0, onHolidayIntentConsumed = null }) {
  const initialDraft = loadCartDraft();
  const [selectedChain, setSelectedChain] = useState(initialDraft.selectedChain);
  const [items, setItems] = useState(initialDraft.items);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState(null);
  const [lineOverrides, setLineOverrides] = useState(initialDraft.lineOverrides);
  const [substitutePicker, setSubstitutePicker] = useState(null);
  const [error, setError] = useState(null);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [chainMenuOpen, setChainMenuOpen] = useState(false);
  const [shareFeedback, setShareFeedback] = useState(null);
  const [fromHolidayList, setFromHolidayList] = useState(false);
  const inputRef = useRef(null);
  const inputWrapRef = useRef(null);
  const chainWrapRef = useRef(null);

  const { requestLocation } = useUserLocation();

  const { suggestions } = useProductSuggestions(input, selectedChain);
  const holidayCarts = useMemo(() => getHolidayCarts(), []);
  const showHolidayCarts = Boolean(selectedChain) && items.length === 0;

  const displayResults = useMemo(
    () => applyDisplayOverrides(results, lineOverrides),
    [results, lineOverrides]
  );

  // Persist draft (tab switch / sken → košarica). Ne dira izračun.
  useEffect(() => {
    saveCartDraft({ selectedChain, items, lineOverrides });
  }, [selectedChain, items, lineOverrides]);

  useEffect(() => {
    if (!showHolidayCarts || holidayCarts.length === 0) return;
    trackBlagdanskaListaPrikazana();
  }, [showHolidayCarts, holidayCarts.length]);

  // Dolazak s početne kartice „Božićna košarica”: bez trgovine otvori izbor trgovine.
  useEffect(() => {
    if (!holidayIntent) return;
    if (!selectedChain) setChainMenuOpen(true);
    if (typeof onHolidayIntentConsumed === "function") onHolidayIntentConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holidayIntent]);

  const clearCartState = useCallback(() => {
    setItems([]);
    setResults(null);
    setLineOverrides({});
    setSubstitutePicker(null);
    setError(null);
    setInput("");
    setFromHolidayList(false);
  }, []);

  const openSubstitutePicker = useCallback((chain, chainLabel, lineIndex, cartName) => {
    setSubstitutePicker({ chain, chainLabel, lineIndex, cartName });
  }, []);

  const clearLineOverride = useCallback((chain, lineIndex) => {
    const key = overrideKey(chain, lineIndex);
    setLineOverrides((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const applySubstitutePick = useCallback((suggestion) => {
    if (!substitutePicker || !suggestion?.name || suggestion.price == null) return;
    const { chain, lineIndex } = substitutePicker;
    const key = overrideKey(chain, lineIndex);
    setLineOverrides((prev) => ({
      ...prev,
      [key]: {
        name: String(suggestion.name).trim(),
        price: suggestion.price,
        originalPrice: suggestion.originalPrice ?? suggestion.price,
        barcode: suggestion.barcode || null,
        priceSource: suggestion.source === "sale" ? "sale" : "regular",
        imageUrl: suggestion.image_url || null,
      },
    }));
    setSubstitutePicker(null);
  }, [substitutePicker]);

  const handleSelectChain = useCallback(
    (chainId) => {
      if (chainId === selectedChain) {
        setChainMenuOpen(false);
        return;
      }
      if (items.length > 0) {
        const ok = window.confirm(
          "Promjena trgovine briše trenutni popis. Nastaviti?"
        );
        if (!ok) {
          setChainMenuOpen(false);
          return;
        }
      }
      setSelectedChain(chainId);
      clearCartState();
      setChainMenuOpen(false);
    },
    [selectedChain, items.length, clearCartState]
  );

  const addFromSuggestion = useCallback(
    async (s) => {
      if (!s?.name) return;
      const name = s.name.trim();
      let barcode = s.barcode || null;
      // Strogi lookup samo ako barkod fali — ne dira cijene ni soft match.
      if (!barcode && selectedChain) {
        barcode = await resolveUniqueBarcode(name, selectedChain);
      }
      setItems((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          name,
          barcode,
          price: s.price,
          originalPrice: s.originalPrice ?? s.price,
          priceSource: s.source,
        },
      ]);
      notifyCartAdded(true);
      setFromHolidayList(false);
      setInput("");
      setSuggestionsOpen(false);
      setResults(null);
      setSubstitutePicker(null);
      setError(null);
      inputRef.current?.focus();
    },
    [selectedChain]
  );

  const removeItem = useCallback((id) => {
    const idx = items.findIndex((i) => i.id === id);
    if (idx < 0) return;
    setFromHolidayList(false);
    setItems((prev) => prev.filter((i) => i.id !== id));
    setLineOverrides((prev) => reindexLineOverrides(prev, idx));
    setResults(null);
    setSubstitutePicker(null);
  }, [items]);

  const clearAll = useCallback(() => {
    clearCartState();
  }, [clearCartState]);

  const runAnalyze = useCallback(
    async (chain, nextItems) => {
      if (!chain || !nextItems?.length) return;
      trackKosaricaIzracunaj();
      setLoading(true);
      setError(null);
      setResults(null);
      setSubstitutePicker(null);
      setShareFeedback(null);
      setSuggestionsOpen(false);
      try {
        const enriched = await enrichItemsWithBarcodes(nextItems, chain);
        setItems(enriched);
        const data = await analyzeChainCart(chain, enriched);
        setResults(data);
      } catch (e) {
        setError(e.message || "Greška pri izračunu popisa.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const handleAnalyze = useCallback(async () => {
    if (!selectedChain || items.length === 0) return;
    await runAnalyze(selectedChain, items);
  }, [selectedChain, items, runAnalyze]);

  const handleHolidayListAdd = useCallback(
    async (list) => {
      if (!selectedChain || !list?.items?.length) return;
      const nextItems = holidayListToCartItems(list);
      if (!nextItems.length) return;
      trackBlagdanskaListaDodana();
      setFromHolidayList(true);
      setLineOverrides({});
      setSubstitutePicker(null);
      setInput("");
      setSuggestionsOpen(false);
      setItems(nextItems);
      await runAnalyze(selectedChain, nextItems);
    },
    [selectedChain, runAnalyze]
  );

  const canShareCart = hasCompleteShareChain(displayResults);

  const handleShareCart = useCallback(async () => {
    const text = buildShareCartText(displayResults, { isHoliday: fromHolidayList });
    if (!text) return;

    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({
          title: "Cjenko Akcije",
          text,
          url: SHARE_CART_URL,
        });
        trackKosaricaPodijeljeno();
        return;
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      trackKosaricaPodijeljeno();
      setShareFeedback("Kopirano!");
      window.setTimeout(() => setShareFeedback(null), 2000);
    } catch (e) {
      // Korisnik otkazao share — tiho ignoriraj
      if (e?.name === "AbortError") return;
      setShareFeedback("Kopiranje nije uspjelo");
      window.setTimeout(() => setShareFeedback(null), 2000);
    }
  }, [displayResults, fromHolidayList]);

  const handleKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (suggestionsOpen && suggestions.length > 0) {
        addFromSuggestion(suggestions[0]);
      }
    }
    if (e.key === "Escape") {
      setSuggestionsOpen(false);
      setChainMenuOpen(false);
    }
  };

  useEffect(() => {
    setSuggestionsOpen(
      Boolean(selectedChain) && input.trim().length >= 2 && suggestions.length > 0
    );
  }, [input, suggestions, selectedChain]);

  useEffect(() => {
    function onPointerDown(e) {
      if (inputWrapRef.current && !inputWrapRef.current.contains(e.target)) {
        setSuggestionsOpen(false);
      }
      if (chainWrapRef.current && !chainWrapRef.current.contains(e.target)) {
        setChainMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const selectedMeta = CHAIN_OPTIONS.find((s) => s.id === selectedChain);
  const canType = Boolean(selectedChain);

  return (
    <div className="flex-1 min-h-0 h-full overflow-y-auto" style={{ scrollbarWidth: "none" }}>
      <div className="px-4 pt-8 pb-3">
        <div className="flex items-center justify-between mb-1">
          <h1 className="font-black text-white" style={{ fontSize: 26, letterSpacing: "-0.03em" }}>
            Moj popis za kupnju
          </h1>
          {items.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold"
              style={{
                background: "rgba(255,107,107,0.08)",
                border: "1px solid rgba(255,107,107,0.2)",
                color: "#ff6b6b",
              }}
            >
              <Trash2 size={12} /> Očisti
            </button>
          )}
        </div>
        <p style={{ color: "rgba(255,255,255,0.3)", fontSize: 13 }}>
          {selectedChain
            ? `${items.length} ${items.length === 1 ? "proizvod" : "proizvoda"} u ${selectedMeta?.label || selectedChain}`
            : "Dodaj što trebaš i vidi gdje ti je jeftinije"}
        </p>
      </div>

      {/* Korak 1: odabir lanca */}
      <div className="px-4 mb-3" ref={chainWrapRef}>
        <p className="mb-1.5 font-semibold" style={{ color: "rgba(255,255,255,0.45)", fontSize: 11 }}>
          Odaberi trgovinu
        </p>
        <div className="relative">
          <button
            type="button"
            onClick={() => setChainMenuOpen((o) => !o)}
            className="w-full flex items-center justify-between rounded-2xl px-4 py-3 text-left"
            style={{
              background: "rgba(255,255,255,0.05)",
              border: chainMenuOpen
                ? "1px solid rgba(239,159,39,0.45)"
                : "1px solid rgba(255,255,255,0.1)",
            }}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {selectedMeta ? (
                <>
                  <img
                    src={selectedMeta.logo}
                    alt=""
                    width={22}
                    height={22}
                    className="rounded-md object-contain flex-shrink-0"
                    style={{ background: "#fff" }}
                  />
                  <span className="text-white font-bold truncate" style={{ fontSize: 15 }}>
                    {selectedMeta.label}
                  </span>
                </>
              ) : (
                <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 15 }}>
                  Npr. Lidl, Konzum, Spar…
                </span>
              )}
            </span>
            <ChevronDown
              size={18}
              style={{
                color: "rgba(255,255,255,0.45)",
                transform: chainMenuOpen ? "rotate(180deg)" : "none",
                transition: "transform 0.15s",
              }}
            />
          </button>
          {chainMenuOpen && (
            <ul
              className="absolute left-0 right-0 top-full mt-1.5 rounded-2xl overflow-hidden z-50 max-h-64 overflow-y-auto"
              style={{
                background: "#0f172a",
                border: "1px solid rgba(255,255,255,0.1)",
                boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
              }}
            >
              {CHAIN_OPTIONS.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => handleSelectChain(s.id)}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-white/5"
                    style={{
                      background:
                        s.id === selectedChain ? "rgba(239,159,39,0.12)" : "transparent",
                    }}
                  >
                    <img
                      src={s.logo}
                      alt=""
                      width={20}
                      height={20}
                      className="rounded object-contain"
                      style={{ background: "#fff" }}
                    />
                    <span className="text-white font-medium" style={{ fontSize: 14 }}>
                      {s.label}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Korak 2: unos proizvoda */}
      <div className="px-4 mb-4">
        <div className="flex gap-2">
          <div ref={inputWrapRef} className="relative flex-1">
            <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none z-10">
              <CjenkoFace size={22} />
            </div>
            <input
              ref={inputRef}
              type="search"
              name="cjenko-cart-q"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => {
                if (canType && input.trim().length >= 2 && suggestions.length > 0) {
                  setSuggestionsOpen(true);
                }
              }}
              disabled={!canType}
              placeholder={
                canType
                  ? `Traži u ${selectedMeta?.label}…`
                  : "Prvo odaberi trgovinu"
              }
              className="w-full rounded-2xl pl-11 pr-4 py-3 text-white text-[15px] outline-none disabled:opacity-45"
              style={{
                background: "rgba(255,255,255,0.05)",
                border: suggestionsOpen
                  ? "1px solid rgba(239,159,39,0.45)"
                  : "1px solid rgba(255,255,255,0.1)",
                fontFamily: "'DM Sans', sans-serif",
              }}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {suggestionsOpen && (
              <ul
                className="absolute left-0 right-0 top-full mt-1.5 rounded-2xl overflow-hidden z-50"
                style={{
                  background: "#0f172a",
                  border: "1px solid rgba(255,255,255,0.1)",
                  boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
                }}
              >
                {suggestions.map((s) => (
                  <li key={`${s.source}-${s.name}-${s.barcode || ""}`}>
                    <button
                      type="button"
                      onClick={() => addFromSuggestion(s)}
                      className="w-full text-left px-4 py-2.5 text-white transition-colors hover:bg-white/5 flex items-center gap-2"
                      style={{ fontSize: 14 }}
                    >
                      <span className="truncate flex-1 min-w-0">{s.name}</span>
                      <span
                        className="flex-shrink-0 tabular-nums"
                        style={{ fontSize: 12, color: "rgba(255,255,255,0.55)" }}
                      >
                        {fmtEur(s.price)}
                      </span>
                      <SourceBadge source={s.source} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (suggestionsOpen && suggestions.length > 0) {
                addFromSuggestion(suggestions[0]);
              }
            }}
            disabled={!canType || !suggestions.length}
            className="flex-shrink-0 w-12 h-12 rounded-2xl flex items-center justify-center transition-opacity"
            style={{
              background: canType && suggestions.length ? "#EF9F27" : "rgba(255,255,255,0.06)",
              color: "#633806",
              opacity: canType && suggestions.length ? 1 : 0.4,
            }}
            aria-label="Dodaj prijedlog"
          >
            <Plus size={22} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {items.length > 0 && (
        <ul className="px-4 mb-4 space-y-2">
          {items.map((item) => {
            const perHint = unitPriceHint(item.name, item.price);
            return (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.07)",
              }}
            >
              <div className="min-w-0 flex-1">
                <p className="text-white font-medium truncate" style={{ fontSize: 14 }}>
                  {item.name}
                </p>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span style={{ fontSize: 12, color: "rgba(255,255,255,0.55)" }}>
                    {item.price != null ? fmtEur(item.price) : "—"}
                  </span>
                  {perHint && (
                    <span style={{ fontSize: 11, color: "rgba(255,255,255,0.32)" }}>
                      {perHint}
                    </span>
                  )}
                  {item.price != null && <SourceBadge source={item.priceSource} />}
                </div>
              </div>
              <button
                type="button"
                onClick={() => removeItem(item.id)}
                className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ background: "rgba(255,255,255,0.08)" }}
                aria-label="Ukloni stavku"
              >
                <X size={14} style={{ color: "rgba(255,255,255,0.5)" }} />
              </button>
            </li>
            );
          })}
        </ul>
      )}

      {!selectedChain && (
        <p className="px-4 text-center py-8" style={{ color: "rgba(255,255,255,0.25)", fontSize: 13 }}>
          Odaberi trgovinu da kreneš sastavljati popis.
          {holidayCarts.length > 0 && " Zatim dodaj Božićnu košaricu jednim dodirom."}
        </p>
      )}

      {selectedChain && items.length === 0 && (
        <div className="px-4 pb-4">
          <p className="text-center py-6" style={{ color: "rgba(255,255,255,0.25)", fontSize: 13 }}>
            Dodaj proizvode iz {selectedMeta?.label} — Cjenko će izračunati ukupno, uštedu i usporedbu s drugim lancima.
          </p>
          {holidayCarts.length > 0 && (
            <div className="space-y-2.5 mb-3">
              <p
                className="font-bold px-0.5"
                style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, letterSpacing: "0.04em" }}
              >
                BOŽIĆNA KOŠARICA
              </p>
              {holidayCarts.map((list) => {
                const count = Array.isArray(list.items) ? list.items.length : 0;
                return (
                  <button
                    key={list.id}
                    type="button"
                    data-testid={`holiday-cart-${list.id}`}
                    onClick={() => handleHolidayListAdd(list)}
                    disabled={loading}
                    className="w-full text-left rounded-2xl px-4 py-3.5 transition-opacity"
                    style={{
                      background: "rgba(255,255,255,0.04)",
                      border: "1px solid rgba(255,255,255,0.1)",
                      opacity: loading ? 0.7 : 1,
                    }}
                  >
                    <p className="font-bold text-white" style={{ fontSize: 15 }}>
                      {list.title}
                    </p>
                    <p style={{ color: "rgba(255,255,255,0.4)", fontSize: 12, marginTop: 4 }}>
                      {count} {count === 1 ? "stavka" : "stavki"} · dodaj i usporedi
                    </p>
                  </button>
                );
              })}
              <p
                style={{
                  color: "rgba(255,255,255,0.32)",
                  fontSize: 11,
                  lineHeight: 1.45,
                  marginTop: 4,
                }}
              >
                {HOLIDAY_COMPARE_HINT}
              </p>
            </div>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="px-4 mb-4">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading}
            className="w-full py-3.5 rounded-2xl font-black flex items-center justify-center gap-2 transition-opacity"
            style={{
              background: "#EF9F27",
              color: "#633806",
              fontSize: 15,
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                Cjenko računa...
              </>
            ) : (
              "Izračunaj popis"
            )}
          </button>
        </div>
      )}

      {error && (
        <p className="px-4 mb-4 text-center" style={{ color: "#ff6b6b", fontSize: 13 }}>
          {error}
        </p>
      )}

      {/* Korak 3 + 4: sažetak i druga mjesta */}
      {displayResults?.primary && (
        <div className="px-4 pb-8">
          <div
            className="rounded-2xl p-4 mb-4 flex items-center gap-3"
            style={{ background: "#EF9F27", border: "1px solid rgba(99,56,6,0.15)" }}
          >
            <CjenkoFace size={48} showTag />
            <div className="min-w-0">
              <p className="font-black" style={{ color: "#633806", fontSize: 14, lineHeight: 1.35 }}>
                Popis u {displayResults.primary.label}
              </p>
              <p style={{ color: "rgba(99,56,6,0.75)", fontSize: 12, marginTop: 2 }}>
                Ukupno {fmtEur(displayResults.primary.total)}
              </p>
              {(() => {
                const y = displayResults.itemCount || displayResults.primary.lines?.length || 0;
                const x = countFound(displayResults.primary.lines);
                if (!y || x >= y) return null;
                return (
                  <p style={{ color: "rgba(99,56,6,0.65)", fontSize: 11, marginTop: 4 }}>
                    Pronađeno {x} od {y} artikala
                  </p>
                );
              })()}
              {(() => {
                const badge = primarySummaryBadge(results);
                if (!badge) return null;
                return <span style={PRIMARY_SUMMARY_BADGE_STYLE}>{badge}</span>;
              })()}
            </div>
          </div>

          {fromHolidayList && (
            <p
              data-testid="holiday-compare-hint"
              className="mb-4 px-0.5"
              style={{
                color: "rgba(255,255,255,0.32)",
                fontSize: 11,
                lineHeight: 1.45,
              }}
            >
              {HOLIDAY_COMPARE_HINT}
            </p>
          )}

          <div
            className="rounded-2xl p-4 mb-4"
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <p className="font-bold mb-2" style={{ color: "rgba(255,255,255,0.5)", fontSize: 11 }}>
              TVOJA KOŠARICA
            </p>
            <p
              className="mb-3"
              style={{ fontSize: 11, color: "rgba(255,255,255,0.32)", lineHeight: 1.45 }}
            >
              {PRICE_DISCLAIMER} Ušteda ovisi o trenutnim akcijama u bazi.
            </p>
            {(displayResults.primary.savings ?? 0) >= MIN_SAVINGS_HIGHLIGHT ? (
              <>
                <p style={{ color: "rgba(0,255,136,0.75)", fontSize: 13, marginBottom: 4 }}>
                  Ušteda na akcijama u {displayResults.primary.label}
                </p>
                <p
                  className="font-black tabular-nums"
                  style={{ color: "#00ff88", fontSize: 34, letterSpacing: "-0.03em", lineHeight: 1.1 }}
                >
                  {fmtEur(displayResults.primary.savings)}
                </p>
                <p
                  className="tabular-nums"
                  style={{ color: "rgba(255,255,255,0.45)", fontSize: 14, marginTop: 6 }}
                >
                  Ukupno {fmtEur(displayResults.primary.total)}
                </p>
              </>
            ) : (
              <>
                <p className="font-black text-white tabular-nums" style={{ fontSize: 22 }}>
                  {fmtEur(displayResults.primary.total)}
                </p>
                <p style={{ color: "rgba(255,255,255,0.35)", fontSize: 13, marginTop: 4 }}>
                  Nema dodatne uštede na akcijama u ovom popisu
                </p>
              </>
            )}
            {canShareCart && (
              <div className="mt-3">
                <button
                  type="button"
                  data-testid="share-cart"
                  onClick={handleShareCart}
                  className="w-full py-2.5 rounded-xl font-bold flex items-center justify-center gap-2"
                  style={{
                    background: "rgba(0,255,136,0.1)",
                    border: "1px solid rgba(0,255,136,0.28)",
                    color: "#00ff88",
                    fontSize: 13,
                  }}
                >
                  <Share2 size={15} />
                  {shareFeedback || "Podijeli popis"}
                </button>
              </div>
            )}
            <ul className="mt-3 space-y-2">
              {displayResults.primary.lines.map((line, idx) => {
                const perHint = line.available
                  ? unitPriceHint(line.name || line.cartName, line.price)
                  : null;
                const reason = line.available
                  ? null
                  : unavailableReasonLabel(line.unavailableReason);
                const isManual = line.matchedBy === "manual";
                const chainId = displayResults.primary.chain;
                const thumb = line.available
                  ? normalizeImageUrl(line.imageUrl)
                  : null;
                return (
                <li
                  key={`primary-${idx}-${line.cartName}`}
                  style={{ fontSize: 13 }}
                >
                  {line.available ? (
                    <div className="flex items-start gap-2.5 min-w-0">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          width={52}
                          height={52}
                          loading="lazy"
                          decoding="async"
                          className="rounded-lg flex-shrink-0 object-cover"
                          style={{
                            width: 52,
                            height: 52,
                            background: "rgba(255,255,255,0.04)",
                          }}
                        />
                      ) : null}
                      <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="text-white/80 truncate min-w-0 font-medium"
                          title={line.name || line.cartName}
                        >
                          {line.name || line.cartName}
                        </span>
                        <MatchByHint
                          matchedBy={line.matchedBy}
                          productTypeLabel={line.productTypeLabel}
                        />
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        <span className="text-white/70 tabular-nums flex-shrink-0">
                          {fmtEur(line.price)}
                        </span>
                        <SourceBadge source={line.priceSource} />
                        {perHint && (
                          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.32)" }}>
                            {perHint}
                          </span>
                        )}
                      </div>
                      {isManual && (
                        <SubstituteLineActions
                          hasOverride
                          onOpen={() =>
                            openSubstitutePicker(
                              chainId,
                              displayResults.primary.label,
                              idx,
                              line.cartName
                            )
                          }
                          onClear={() => clearLineOverride(chainId, idx)}
                        />
                      )}
                      </div>
                    </div>
                  ) : (
                    <>
                      <span
                        className="text-white/55 truncate block"
                        title={line.cartName}
                      >
                        {line.cartName || "—"}
                      </span>
                      <p
                        className="mt-0.5"
                        style={{ color: "#ff6b6b", fontSize: 12, lineHeight: 1.35 }}
                        title={reason}
                      >
                        {reason}
                      </p>
                      <SubstituteLineActions
                        hasOverride={false}
                        onOpen={() =>
                          openSubstitutePicker(
                            chainId,
                            displayResults.primary.label,
                            idx,
                            line.cartName
                          )
                        }
                        onClear={() => clearLineOverride(chainId, idx)}
                      />
                    </>
                  )}
                </li>
                );
              })}
            </ul>
            <div className="mt-3">
              <OpenInMapsButton chainLabel={displayResults.primary.label} requestLocation={requestLocation} />
            </div>
          </div>

          {displayResults.others?.length > 0 && (
            <div>
              <p className="font-bold mb-1 px-0.5" style={{ color: "rgba(255,255,255,0.5)", fontSize: 11 }}>
                ISTA KOŠARICA DRUGDJE
              </p>
              <p
                className="mb-2 px-0.5"
                style={{ fontSize: 11, color: "rgba(255,255,255,0.32)", lineHeight: 1.4 }}
              >
                Zbroj je samo za pronađene artikle (X od {displayResults.itemCount}). Nije cijeli popis
                ako fali stavka. Kompletni popisi su prikazani prvi. Ako nema točnog artikla,
                može se pokazati sličan tip (npr. Kruh) po €/kg — to nije nužno isti proizvod.
              </p>
              <div
                className="rounded-2xl overflow-hidden"
                style={{ border: "1px solid rgba(255,255,255,0.08)" }}
              >
                {(() => {
                  const barcodeCart = isBarcodeCart(items);
                  const sortedOthers = [...displayResults.others].sort((a, b) => {
                    const ya = displayResults.itemCount || a.lines?.length || 0;
                    const yb = displayResults.itemCount || b.lines?.length || 0;
                    const xa = countFound(a.lines);
                    const xb = countFound(b.lines);
                    const ca = ya > 0 && xa >= ya;
                    const cb = yb > 0 && xb >= yb;
                    if (ca !== cb) return ca ? -1 : 1;
                    if (xa !== xb) return xb - xa;
                    return (a.total ?? 0) - (b.total ?? 0);
                  });
                  const zeroOthers = barcodeCart
                    ? sortedOthers.filter((row) => countFound(row.lines) === 0)
                    : [];
                  const visibleOthers = barcodeCart
                    ? sortedOthers.filter((row) => countFound(row.lines) > 0)
                    : sortedOthers;
                  const zeroLineLabel = joinHrLabels(
                    zeroOthers.map((row) => row.label || row.chain)
                  );
                  return (
                    <>
                {visibleOthers.map((row, i) => {
                  const y = displayResults.itemCount || row.lines?.length || 0;
                  const x = countFound(row.lines);
                  const complete = x >= y && y > 0;
                  const none = x === 0;
                  const exactComplete = complete && allExactMatches(row.lines);
                  const primaryY =
                    displayResults.itemCount || displayResults.primary?.lines?.length || 0;
                  const primaryX = countFound(displayResults.primary?.lines);
                  const primaryComplete = primaryY > 0 && primaryX >= primaryY;
                  const cheaperBy =
                    primaryComplete && complete
                      ? (displayResults.primary?.total ?? 0) - (row.total ?? 0)
                      : 0;
                  const firstRowBadge =
                    i === 0 && complete
                      ? cheaperBy >= MIN_SAVINGS_HIGHLIGHT
                        ? `Jeftinije za ${fmtEur(cheaperBy)}`
                        : "Najjeftinija kompletna"
                      : null;
                  return (
                    <div
                      key={row.chain}
                      className="px-4 py-3.5"
                      style={{
                        background: exactComplete
                          ? "rgba(0,255,136,0.06)"
                          : "rgba(255,255,255,0.03)",
                        borderTop: i === 0 ? "none" : "1px solid rgba(255,255,255,0.06)",
                      }}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
                          <p className="font-black text-white" style={{ fontSize: 15 }}>
                            {row.label}
                          </p>
                          {firstRowBadge && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                lineHeight: 1.2,
                                padding: "2px 7px",
                                borderRadius: 999,
                                color: "#00ff88",
                                background: "rgba(0,255,136,0.12)",
                                border: "1px solid rgba(0,255,136,0.28)",
                                flexShrink: 0,
                              }}
                            >
                              {firstRowBadge}
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline gap-2 flex-shrink-0">
                          {!complete && !none && (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                color: "rgba(255,255,255,0.4)",
                              }}
                            >
                              {x} od {y} stavke
                            </span>
                          )}
                          <p
                            className="tabular-nums"
                            style={{
                              fontSize: exactComplete ? 14 : 12,
                              fontWeight: exactComplete ? 700 : 500,
                              color: exactComplete
                                ? "#00ff88"
                                : none
                                  ? "rgba(255,255,255,0.28)"
                                  : "rgba(255,255,255,0.38)",
                            }}
                          >
                            {none ? "—" : fmtEur(row.total)}
                          </p>
                        </div>
                      </div>
                      <p style={{ fontSize: 10, color: "rgba(255,255,255,0.35)", marginTop: 2 }}>
                        {foundLabel(x, y, {
                          barcodeCart,
                          chainLabel: row.label || row.chain,
                        })}
                        {!complete && !none ? " · zbroj pronađenih" : ""}
                      </p>
                      <ul className="mt-2 space-y-2.5">
                        {row.lines.map((line, idx) => {
                          const perHint = line.available
                            ? unitPriceHint(line.name || line.cartName, line.price)
                            : null;
                          const reason = line.available
                            ? null
                            : unavailableReasonLabel(line.unavailableReason);
                          const thumb = line.available
                            ? normalizeImageUrl(line.imageUrl)
                            : null;
                          const isManual = line.matchedBy === "manual";
                          return (
                          <li key={`${row.chain}-${idx}`} className="py-0.5" style={{ fontSize: 12 }}>
                            {line.available ? (
                              <div className="flex items-start gap-2.5 min-w-0">
                                {thumb ? (
                                  <img
                                    src={thumb}
                                    alt=""
                                    width={52}
                                    height={52}
                                    loading="lazy"
                                    decoding="async"
                                    className="rounded-lg flex-shrink-0 object-cover"
                                    style={{
                                      width: 52,
                                      height: 52,
                                      background: "rgba(255,255,255,0.04)",
                                    }}
                                  />
                                ) : null}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="truncate min-w-0 font-semibold text-white"
                                      style={{ fontSize: 12 }}
                                      title={line.name || line.cartName}
                                    >
                                      {line.name || line.cartName}
                                    </span>
                                    <MatchByHint
                                      matchedBy={line.matchedBy}
                                      productTypeLabel={line.productTypeLabel}
                                    />
                                  </div>
                                  <div
                                    className="flex items-baseline gap-1.5 flex-shrink-0 mt-0.5"
                                    style={{ fontSize: 12 }}
                                  >
                                    <span
                                      className="tabular-nums font-bold flex-shrink-0"
                                      style={{ color: "rgba(255,255,255,0.88)", fontSize: 13 }}
                                    >
                                      {fmtEur(line.price)}
                                    </span>
                                    {perHint && (
                                      <>
                                        <span style={{ color: "rgba(255,255,255,0.28)" }}>·</span>
                                        <span
                                          className="tabular-nums flex-shrink-0"
                                          style={{ color: "rgba(255,255,255,0.42)", fontSize: 11 }}
                                        >
                                          {perHint}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                  {isManual && (
                                    <SubstituteLineActions
                                      hasOverride
                                      onOpen={() =>
                                        openSubstitutePicker(
                                          row.chain,
                                          row.label,
                                          idx,
                                          line.cartName
                                        )
                                      }
                                      onClear={() => clearLineOverride(row.chain, idx)}
                                    />
                                  )}
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="min-w-0">
                                  <span
                                    className="truncate block text-white/55"
                                    style={{ fontSize: 12 }}
                                    title={line.cartName}
                                  >
                                    {line.cartName || "—"}
                                  </span>
                                </div>
                                <p
                                  className="mt-0.5"
                                  style={{
                                    color: "#ff6b6b",
                                    fontSize: 11,
                                    lineHeight: 1.35,
                                  }}
                                  title={reason}
                                >
                                  {reason}
                                </p>
                                <SubstituteLineActions
                                  hasOverride={false}
                                  onOpen={() =>
                                    openSubstitutePicker(
                                      row.chain,
                                      row.label,
                                      idx,
                                      line.cartName
                                    )
                                  }
                                  onClear={() => clearLineOverride(row.chain, idx)}
                                />
                              </>
                            )}
                          </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
                {zeroLineLabel ? (
                  <p
                    data-testid="barcode-cart-missing-chains"
                    className="px-4 py-3"
                    style={{
                      fontSize: 12,
                      color: "rgba(255,255,255,0.38)",
                      lineHeight: 1.4,
                      borderTop:
                        visibleOthers.length > 0
                          ? "1px solid rgba(255,255,255,0.06)"
                          : "none",
                      background: "rgba(255,255,255,0.02)",
                    }}
                  >
                    {zeroLineLabel} ne vode ove artikle u našoj bazi.
                  </p>
                ) : null}
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {substitutePicker && (
        <SubstitutePickerSheet
          chain={substitutePicker.chain}
          chainLabel={substitutePicker.chainLabel}
          cartName={substitutePicker.cartName}
          onClose={() => setSubstitutePicker(null)}
          onPick={applySubstitutePick}
        />
      )}

    </div>
  );
}
