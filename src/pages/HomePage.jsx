import { useState, useCallback, useRef, useEffect } from "react";
import { ChevronRight } from "lucide-react";
import { CjenkoLogo } from "../components/CjenkoLogo";
import { CjenkoFace } from "../components/CjenkoFace";
import { ProductCard } from "../components/ProductCard";
import { BarcodeScannerModal, ScanBarcodeButton } from "../components/BarcodeScannerModal";
import { useProducts } from "../hooks/useProducts";
import { useActiveDealsCount } from "../hooks/useActiveDealsCount";
import { useStoreStats } from "../hooks/useStoreStats";
import { useUserLocation } from "../hooks/useUserLocation";
import {
  HOME_ACTIONS_PAGE_SIZE,
  hasMoreItems,
  nextVisibleCount,
  resetVisibleCount,
  resolveActionsCountLabel,
  shouldShowActionsTruncationNote,
  visibleSlice,
} from "../lib/homeRenderCap";
import { CATEGORIES, STORES } from "../lib/constants";
import {
  orderStoresPreferredFirst,
  readInterest,
  readPreferredStores,
} from "../lib/onboardingGate";
import { isNewProduct, isExpiringTodayProduct, sortFreshFirst } from "../lib/dealDates";
import {
  formatZagrebShortDate,
  rankHotDeals,
  selectDailyPicks,
  shouldShowDailyPicks,
} from "../lib/dailyPicks";
import {
  selectTopDiscounts,
  shouldShowTopDiscountStrip,
} from "../lib/topDiscounts";
import { shouldShowHolidayCard } from "../lib/holidayCard";
import { getHolidayCarts } from "../lib/holidayCarts";
import {
  markNewYearCardDismissed,
  readNewYearCardDismissed,
  shouldShowNewYearCard,
} from "../lib/newYearCard";
import {
  track,
  trackAkcijePrikaziJos,
  trackBfTrakaKlik,
  trackBfTrakaPrikazana,
  trackBozicnaKarticaKlik,
  trackBozicnaKarticaPrikazana,
  trackLetakPratim,
  trackLetakPrestani,
  trackPonudaDanaTap,
  trackSkenOtvoren,
} from "../lib/usageEvents";
import { readHowItWorksOpen, writeHowItWorksOpen } from "../lib/howItWorksPref";
import {
  historyStateWithStore,
  historyStateWithoutStore,
  homeStoreDeepLinkPlan,
  homeStoreHistoryAction,
  readHomeStoreFromHistory,
} from "../lib/homeStoreBack";
import { SHOW_EXPIRING_CHIP } from "../lib/priceTrust";
import {
  HOME_AKCIJE_SEO_LINKS,
  shouldShowHomeAkcijeSeoLinks,
} from "../lib/homeAkcijeLinks";
import { readWatchwords } from "../lib/watchwords";
import {
  WatchwordsQuietEntry,
  WatchwordsSection,
} from "../components/WatchwordsSection";
import {
  barcodesFromFavorites,
  enablePushNotifications,
  FLYER_ENABLE_FAIL_MSG,
  followChain,
  getFollowedChainsChangedEvent,
  getNotificationPermission,
  isPushSupported,
  needsEnableBeforeFollow,
  readFollowedChains,
  resolvePushEndpoint,
  shouldShowFlyerEnableFailMessage,
  shouldShowFlyerFollowButton,
  unfollowChain,
} from "../lib/pushNotifications";

function StoreFilterRow({ selectedStore, onSelect, preferredStores = [] }) {
  const ordered = orderStoresPreferredFirst(STORES, preferredStores);
  return (
    <div
      className="mx-4 mb-2 rounded-2xl px-2 py-1.5"
      style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}
      aria-label="Trgovine"
    >
      <div className="relative" data-testid="home-stores-scroll-wrap">
        <div
          className="flex gap-2 overflow-x-auto"
          style={{ scrollbarWidth: "none" }}
          data-testid="home-stores-scroll"
        >
          {ordered.map((store) => {
            const active = selectedStore === store.id;
            return (
              <button
                key={store.id}
                type="button"
                onClick={() => onSelect(store.id)}
                aria-pressed={active}
                aria-label={store.label}
                title={store.label}
                className="flex flex-col items-center gap-0.5 flex-shrink-0 transition-all duration-200"
                style={{ width: 48 }}
              >
                <div
                  className="flex items-center justify-center rounded-xl overflow-hidden w-full transition-all duration-200"
                  style={{
                    aspectRatio: "1",
                    maxHeight: 36,
                    background: "#fff",
                    border: active ? `2px solid ${store.color}` : "1px solid rgba(255,255,255,0.12)",
                    boxShadow: active ? `0 0 10px ${store.color}44` : "none",
                  }}
                >
                  <img
                    src={store.logo}
                    alt=""
                    className="object-contain"
                    style={{ width: "78%", height: "78%" }}
                    loading="lazy"
                  />
                </div>
                <span
                  className="font-semibold rounded-full px-1 w-full text-center truncate"
                  style={{
                    fontSize: 8,
                    lineHeight: 1.15,
                    color: active ? "#fff" : "rgba(255,255,255,0.45)",
                    background: active ? store.color : "rgba(255,255,255,0.06)",
                  }}
                >
                  {store.label}
                </span>
              </button>
            );
          })}
        </div>
        <div
          aria-hidden
          data-testid="home-stores-fade"
          style={{
            pointerEvents: "none",
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            width: 28,
            background:
              "linear-gradient(90deg, rgba(2,6,23,0) 0%, rgba(2,6,23,0.92) 100%)",
          }}
        />
      </div>
    </div>
  );
}

function StoreInfoBar({ store, stats, loading, favorites, favoritesLoading }) {
  const [following, setFollowing] = useState(() =>
    readFollowedChains().includes(store.id)
  );
  const [flyerBusy, setFlyerBusy] = useState(false);
  const [flyerEnableError, setFlyerEnableError] = useState(null);
  const permission = getNotificationPermission();
  const showFlyerFollow = shouldShowFlyerFollowButton({
    chain: store.id,
    isSupported: isPushSupported(),
    permission,
  });
  // Dok favoriti nisu učitani, ne upsertaj s [] — gumb "Obavijesti me" disabled.
  const followBlockedByFavoritesLoad = Boolean(favoritesLoading) && !following;
  const flyerDisabled = flyerBusy || followBlockedByFavoritesLoad;

  const refreshFollowing = useCallback(() => {
    setFollowing(readFollowedChains().includes(store.id));
  }, [store.id]);

  useEffect(() => {
    refreshFollowing();
    setFlyerEnableError(null);
  }, [refreshFollowing]);

  // Nakon "Isključi" na Favoritima: lokalno zrcalo se briše → osvježi gumb.
  useEffect(() => {
    const ev = getFollowedChainsChangedEvent();
    const onChanged = () => refreshFollowing();
    const onFocus = () => refreshFollowing();
    window.addEventListener(ev, onChanged);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener(ev, onChanged);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refreshFollowing]);

  const handleFlyerFollowClick = useCallback(async () => {
    if (flyerBusy) return;
    if (favoritesLoading && !following) return;
    setFlyerBusy(true);
    setFlyerEnableError(null);
    try {
      if (following) {
        const res = await unfollowChain(store.id);
        if (res.ok) {
          setFollowing(false);
          trackLetakPrestani();
        }
        return;
      }

      const barcodes = barcodesFromFavorites(favorites);
      // Stvarna pretplata, ne Notification.permission (granted + nema sub → enable).
      const endpoint = await resolvePushEndpoint();
      if (needsEnableBeforeFollow(endpoint)) {
        try {
          await enablePushNotifications(barcodes);
        } catch (e) {
          // Odbijena dozvola / dismiss — tiho; ostale greške → mirna poruka.
          if (!shouldShowFlyerEnableFailMessage(e?.code)) return;
          setFlyerEnableError(FLYER_ENABLE_FAIL_MSG);
          return;
        }
      }

      const res = await followChain(store.id, { trackedBarcodes: barcodes });
      if (res.ok) {
        setFollowing(true);
        setFlyerEnableError(null);
        trackLetakPratim();
      } else {
        setFlyerEnableError(FLYER_ENABLE_FAIL_MSG);
      }
    } catch {
      setFlyerEnableError(FLYER_ENABLE_FAIL_MSG);
    } finally {
      setFlyerBusy(false);
    }
  }, [following, flyerBusy, store.id, favorites, favoritesLoading]);

  const items = [
    {
      key: "akcije",
      label: "Akcija",
      value: loading ? "…" : stats?.total?.toString() ?? "0",
      color: "#00ff88",
      clickable: false,
    },
    {
      key: "hot",
      label: "Vruće ponude",
      value: loading ? "…" : stats?.hotCount?.toString() ?? "0",
      color: "#ffd700",
      clickable: false,
    },
    {
      key: "avg",
      label: "Prosj. ušteda",
      value: loading ? "…" : stats?.avgDiscount ? `-${stats.avgDiscount}%` : "—",
      color: "#ff6b6b",
      clickable: false,
    },
  ];

  return (
    <div
      className="mx-4 mb-4 rounded-2xl px-3 py-3"
      data-testid="store-info-bar"
      style={{
        background: `linear-gradient(135deg, ${store.color}18, rgba(255,255,255,0.02))`,
        border: `1px solid ${store.color}44`,
      }}
    >
      <p className="font-bold text-white mb-2.5" style={{ fontSize: 12 }}>
        {store.label}
      </p>
      <div className="grid grid-cols-3 gap-2">
        {items.map(({ key, label, value, color, clickable, active }) => {
          const inner = (
            <>
              <p className="font-black" style={{ fontSize: 15, letterSpacing: "-0.02em", color }}>{value}</p>
              <p style={{ color: "rgba(255,255,255,0.35)", fontSize: 9, marginTop: 2, lineHeight: 1.35 }}>{label}</p>
            </>
          );

          if (clickable) {
            return (
              <button
                key={key}
                type="button"
                onClick={onAkcijeClick}
                className="rounded-xl p-2.5 text-center transition-all duration-200"
                style={{
                  background: active ? "rgba(0,255,136,0.12)" : "rgba(255,255,255,0.04)",
                  border: active ? "1px solid rgba(0,255,136,0.45)" : "1px solid rgba(255,255,255,0.08)",
                }}
              >
                {inner}
              </button>
            );
          }

          return (
            <div
              key={key}
              className="rounded-xl p-2.5 text-center"
              style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}
            >
              {inner}
            </div>
          );
        })}
      </div>
      <p style={{ color: "rgba(0,255,136,0.55)", fontSize: 9, marginTop: 8, textAlign: "center" }}>
        Prikazane su samo akcije iz {store.label}
      </p>
      {showFlyerFollow && (
        <button
          type="button"
          data-testid="flyer-follow-btn"
          disabled={flyerDisabled}
          onClick={handleFlyerFollowClick}
          className="w-full mt-2.5 rounded-xl px-3 py-2 font-semibold transition-all duration-200"
          style={{
            fontSize: 11,
            color: following ? "#020617" : "rgba(255,255,255,0.85)",
            background: following ? "#00ff88" : "rgba(255,255,255,0.06)",
            border: following
              ? "1px solid #00ff88"
              : `1px solid ${store.color}66`,
            opacity: flyerDisabled ? 0.7 : 1,
          }}
        >
          {following ? "Pratiš letak ✓" : "Obavijesti me kad izađe novi letak"}
        </button>
      )}
      {showFlyerFollow && (
        <p
          style={{
            color: "rgba(255,255,255,0.32)",
            fontSize: 8,
            marginTop: 6,
            textAlign: "center",
            lineHeight: 1.35,
          }}
        >
          {following
            ? "Dodirni za prekid praćenja. Sve obavijesti isključuješ na Favoritima."
            : "Najviše jedna obavijest tjedno po trgovini. Isključuješ na Favoritima."}
        </p>
      )}
      {showFlyerFollow && flyerEnableError && (
        <p
          data-testid="flyer-follow-enable-error"
          style={{
            color: "rgba(255,255,255,0.32)",
            fontSize: 8,
            marginTop: 6,
            textAlign: "center",
            lineHeight: 1.35,
          }}
        >
          {flyerEnableError}
        </p>
      )}
    </div>
  );
}

const SPECIAL_FILTERS_ALL = [
  { id: "novo", label: "Novo", emoji: "✨" },
  { id: "expiring", label: "Danas ističe", emoji: "⏰" },
];
const SPECIAL_FILTERS = SHOW_EXPIRING_CHIP
  ? SPECIAL_FILTERS_ALL
  : SPECIAL_FILTERS_ALL.filter((f) => f.id !== "expiring");
const EXPIRING_PREVIEW = 4;
const NOVO_PREVIEW = 4;

const HOW_IT_WORKS_STEPS = [
  { n: 1, text: "Skeniraj ili traži proizvod" },
  { n: 2, text: "Usporedi cijene u lancima" },
  { n: 3, text: "Popis — vidi uštedu" },
  { n: 4, text: "Favoriti — prati uštedu" },
];

export function HomePage({
  onProductSelect,
  onSearchFocus,
  onSearchKeyword = null,
  onBarcodeScanned,
  isFav,
  onToggleFav,
  homeResetSignal = 0,
  favorites = null,
  favoritesLoading = false,
  preferredStoresTick = 0,
  onEarlyEngage = null,
  onOpenHolidayCart = null,
}) {
  const scrollRef = useRef(null);
  const bfStripTrackedRef = useRef(false);
  const holidayCardTrackedRef = useRef(false);
  const newYearCardTrackedRef = useRef(false);
  const [newYearDismissed, setNewYearDismissed] = useState(() =>
    typeof window === "undefined" ? false : readNewYearCardDismissed()
  );
  const [activeCat, setActiveCat] = useState(null);
  const [specialFilter, setSpecialFilter] = useState(null);
  const storeIds = STORES.map((s) => s.id);
  const [selectedStore, setSelectedStore] = useState(() =>
    typeof window === "undefined"
      ? null
      : readHomeStoreFromHistory(window.history.state, storeIds)
  );
  const [preferredStores, setPreferredStores] = useState(() =>
    readPreferredStores()
  );
  const [hotExpanded, setHotExpanded] = useState(false);
  const [expiringExpanded, setExpiringExpanded] = useState(false);
  const [novoExpanded, setNovoExpanded] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(readHowItWorksOpen);
  const [watchwords, setWatchwords] = useState(() => readWatchwords());
  const [actionsVisible, setActionsVisible] = useState(() =>
    resetVisibleCount(HOME_ACTIONS_PAGE_SIZE)
  );

  useEffect(() => {
    if (!homeResetSignal) return;
    setActiveCat(null);
    setSpecialFilter(null);
    setSelectedStore(null);
    setHotExpanded(false);
    setExpiringExpanded(false);
    setNovoExpanded(false);
    setActionsVisible(resetVisibleCount(HOME_ACTIONS_PAGE_SIZE));
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (window.history.state?.store) {
      window.history.replaceState(
        historyStateWithoutStore(window.history.state),
        "",
        window.location.href
      );
    }
  }, [homeResetSignal]);

  useEffect(() => {
    setPreferredStores(readPreferredStores());
  }, [preferredStoresTick]);

  // Jednom pri učitavanju: ?trgovina=<lanac> otvara postojeći odabir trgovine.
  // setTimeout: App pri montiranju radi replaceState({ tab }) i inače obriše store.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const historyStore = readHomeStoreFromHistory(
          window.history.state,
          STORES.map((s) => s.id)
        );
        if (historyStore) {
          setSelectedStore(historyStore);
          return;
        }
        const raw = new URLSearchParams(window.location.search).get("trgovina");
        const plan = homeStoreDeepLinkPlan({
          queryStore: raw ? String(raw).trim() : null,
          historyStore,
          validIds: STORES.map((s) => s.id),
        });
        if (!plan.apply) return;
        window.history.replaceState(
          { ...historyStateWithoutStore(window.history.state), tab: "home" },
          "",
          window.location.href
        );
        window.history.pushState(
          historyStateWithStore(window.history.state, plan.store),
          "",
          window.location.href
        );
        setSelectedStore(plan.store);
      } catch {
        // ignore
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setSelectedStore(
        readHomeStoreFromHistory(
          window.history.state,
          STORES.map((s) => s.id)
        )
      );
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const storeMeta = STORES.find((s) => s.id === selectedStore);
  const { stats: storeStats, loading: statsLoading } = useStoreStats(selectedStore);
  const { locationLabel } = useUserLocation();

  const { products: storeProducts, loading } = useProducts({
    sortBy: "discount",
    chain: selectedStore ?? undefined,
  });
  const activeDealsCount = useActiveDealsCount(selectedStore ?? undefined);

  useEffect(() => {
    setActionsVisible(resetVisibleCount(HOME_ACTIONS_PAGE_SIZE));
  }, [selectedStore, activeCat]);

  const visibleCategories = CATEGORIES.filter(
    (c) =>
      c.id !== "dom" &&
      (c.id === null || storeProducts.some((p) => p.category === c.id))
  );

  useEffect(() => {
    if (activeCat && !storeProducts.some((p) => p.category === activeCat)) {
      setActiveCat(null);
    }
  }, [activeCat, storeProducts]);

  useEffect(() => {
    if (bfStripTrackedRef.current) return;
    if (loading) return;
    if (specialFilter === "novo" || specialFilter === "expiring") return;
    const open = shouldShowTopDiscountStrip(new Date(), {
      isDev: import.meta.env.DEV,
      search: window.location.search,
    });
    if (!open) return;
    if (selectTopDiscounts(storeProducts).length === 0) return;
    bfStripTrackedRef.current = true;
    trackBfTrakaPrikazana();
  }, [loading, specialFilter, storeProducts]);

  const handleStoreSelect = useCallback((storeId) => {
    const historyStore = window.history.state?.store ?? null;
    const action = homeStoreHistoryAction({
      clickedStore: storeId,
      selectedStore,
      historyStore,
    });
    if (action.type === "back") {
      window.history.back();
    } else if (action.type === "clear") {
      setSelectedStore(null);
    } else if (action.type === "push") {
      window.history.pushState(
        historyStateWithStore(window.history.state, storeId),
        "",
        window.location.href
      );
      setSelectedStore(storeId);
    } else if (action.type === "replace") {
      window.history.replaceState(
        historyStateWithStore(window.history.state, storeId),
        "",
        window.location.href
      );
      setSelectedStore(storeId);
    }
    setActiveCat(null);
    setSpecialFilter(null);
    setHotExpanded(false);
    setExpiringExpanded(false);
    setNovoExpanded(false);
  }, [selectedStore]);

  const handleCatSelect = useCallback((catId) => {
    setActiveCat(catId);
    setSpecialFilter(null);
    setNovoExpanded(false);
    setExpiringExpanded(false);
  }, []);

  const handleSpecialSelect = useCallback((filterId) => {
    setSpecialFilter((prev) => (prev === filterId ? null : filterId));
    setActiveCat(null);
    setNovoExpanded(false);
    setExpiringExpanded(false);
  }, []);

  const handleHotExpand = useCallback(() => {
    setHotExpanded((prev) => !prev);
  }, []);

  const handleExpiringExpand = useCallback(() => {
    setExpiringExpanded((prev) => !prev);
  }, []);

  const handleNovoExpand = useCallback(() => {
    setNovoExpanded((prev) => !prev);
  }, []);

  const toggleHowItWorks = useCallback(() => {
    setHowOpen((prev) => {
      const next = !prev;
      writeHowItWorksOpen(next);
      return next;
    });
  }, []);

  const handleBarcodeDetected = useCallback(
    (code) => {
      setScannerOpen(false);
      onBarcodeScanned?.(code);
    },
    [onBarcodeScanned]
  );

  const isNovoMode = specialFilter === "novo";
  const isExpiringMode = specialFilter === "expiring";

  const products = storeProducts.filter((p) => {
    if (activeCat && p.category !== activeCat) return false;
    return true;
  });

  const newProducts = products.filter((p) => isNewProduct(p));
  const hasMoreNovo = newProducts.length > NOVO_PREVIEW;
  const novoVisible = novoExpanded ? newProducts : newProducts.slice(0, NOVO_PREVIEW);

  const dailyInterest = readInterest() || "sve";
  const dailyPicks = selectDailyPicks(products, {
    storeFilterActive: Boolean(selectedStore),
    interest: dailyInterest,
    preferredStores,
  });
  const showDailyPicks =
    !isNovoMode && !isExpiringMode && shouldShowDailyPicks(dailyPicks);
  const dailyPicksDateLabel = formatZagrebShortDate();
  const topDiscountPicks = selectTopDiscounts(storeProducts);
  const bfWindowOpen = shouldShowTopDiscountStrip(new Date(), {
    isDev: import.meta.env.DEV,
    search: typeof window !== "undefined" ? window.location.search : "",
  });
  const showTopDiscountStrip =
    !loading &&
    !isNovoMode &&
    !isExpiringMode &&
    bfWindowOpen &&
    topDiscountPicks.length > 0;
  const holidayList = getHolidayCarts()[0] || null;
  const showHolidayCard =
    Boolean(holidayList) &&
    typeof onOpenHolidayCart === "function" &&
    !isNovoMode &&
    !isExpiringMode &&
    shouldShowHolidayCard(new Date(), {
      isDev: import.meta.env.DEV,
      search: typeof window !== "undefined" ? window.location.search : "",
    });
  const showNewYearCard =
    !showHolidayCard &&
    !isNovoMode &&
    !isExpiringMode &&
    shouldShowNewYearCard(new Date(), {
      isDev: import.meta.env.DEV,
      search: typeof window !== "undefined" ? window.location.search : "",
      dismissed: newYearDismissed,
    });
  // Nakon deklaracije showHolidayCard (inače TDZ pad pri renderu).
  useEffect(() => {
    if (!showHolidayCard || holidayCardTrackedRef.current) return;
    holidayCardTrackedRef.current = true;
    trackBozicnaKarticaPrikazana();
  }, [showHolidayCard]);
  useEffect(() => {
    if (!showNewYearCard || newYearCardTrackedRef.current) return;
    newYearCardTrackedRef.current = true;
    track("novogodisnja_prikazana");
  }, [showNewYearCard]);

  const hotProducts = rankHotDeals(sortFreshFirst(products));
  const expiringTodayProducts = products.filter((p) => isExpiringTodayProduct(p));
  const expiringTodayIds = new Set(expiringTodayProducts.map((p) => p.id));
  const hasMoreExpiring = expiringTodayProducts.length > EXPIRING_PREVIEW;
  const expiringVisible = expiringExpanded
    ? expiringTodayProducts
    : expiringTodayProducts.slice(0, EXPIRING_PREVIEW);
  const dailyPickIds = new Set(dailyPicks.map((p) => p.id));
  const regularProducts = sortFreshFirst(
    products.filter(
      (p) => !p.isGlitch && !expiringTodayIds.has(p.id) && !dailyPickIds.has(p.id)
    )
  );
  const regularVisible = visibleSlice(regularProducts, actionsVisible);
  const regularHasMore = hasMoreItems(regularProducts, actionsVisible);
  const regularCountLabel = resolveActionsCountLabel({
    activeCat,
    specialFilter,
    activeDealsCount,
    listLength: regularProducts.length,
  });
  const showActionsTruncationNote = shouldShowActionsTruncationNote({
    activeCat,
    specialFilter,
    hasMore: regularHasMore,
    activeDealsCount,
    listLength: regularProducts.length,
  });
  const filterLabel = selectedStore ? storeMeta?.label : null;
  const specialFilterMeta = SPECIAL_FILTERS_ALL.find((f) => f.id === specialFilter);
  const headerFilterParts = [
    filterLabel,
    specialFilterMeta?.label,
    activeCat ? CATEGORIES.find((c) => c.id === activeCat)?.label : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
      <header
        className="flex-shrink-0 z-30"
        style={{
          position: "sticky",
          top: 0,
          background: "#020617",
          boxShadow: "0 4px 24px rgba(2,6,23,0.85)",
        }}
      >
        <div className="px-5 pt-12 pb-2">
          <CjenkoLogo height={34} />
          <p style={{ color: "rgba(255,255,255,0.72)", fontSize: 11, marginTop: 1, marginLeft: 42 }}>
            akcije
          </p>
          <p style={{ color: "rgba(255,255,255,0.68)", fontSize: 10, marginTop: 2 }}>
            {headerFilterParts.length
              ? `Filtar: ${headerFilterParts.join(" · ")}`
              : locationLabel
                ? `${locationLabel} · Sve trgovine`
                : "Sve trgovine"}
          </p>
        </div>

        <div className="mx-4 mb-1 flex items-center gap-2">
          <div
            onClick={() => {
              onEarlyEngage?.();
              onSearchFocus?.();
            }}
            className="flex-1 min-w-0 flex items-center gap-3 rounded-2xl px-4 py-3 cursor-pointer"
            style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" }}
          >
            <CjenkoFace size={22} />
            <span style={{ color: "rgba(255,255,255,0.2)", fontSize: 13 }}>
              Traži akcije, proizvode, trgovine…
            </span>
          </div>
          <ScanBarcodeButton
            onClick={() => {
              onEarlyEngage?.();
              trackSkenOtvoren();
              setScannerOpen(true);
            }}
          />
        </div>
        {!selectedStore && (
          <div className="mx-4 mb-2">
            <button
              type="button"
              aria-expanded={howOpen}
              onClick={toggleHowItWorks}
              className="flex w-full items-center justify-between rounded-lg px-2"
              style={{
                minHeight: 34,
                background: "rgba(255,255,255,0.03)",
                border: "1px solid rgba(255,255,255,0.06)",
              }}
            >
              <span
                className="font-bold"
                style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, letterSpacing: "0.02em" }}
              >
                Kako radi Cjenko
              </span>
              <ChevronRight
                size={14}
                style={{
                  color: "rgba(255,255,255,0.35)",
                  transform: howOpen ? "rotate(-90deg)" : "rotate(90deg)",
                  flexShrink: 0,
                }}
              />
            </button>
            {howOpen && (
              <ol className="m-0 mt-1 p-0 list-none grid grid-cols-2 gap-1">
                {HOW_IT_WORKS_STEPS.map(({ n, text }) => (
                  <li
                    key={n}
                    className="flex items-start gap-1 min-w-0 rounded-lg px-2 py-1.5"
                    style={{
                      background: "rgba(255,255,255,0.03)",
                      border: "1px solid rgba(255,255,255,0.06)",
                    }}
                  >
                    <span
                      className="flex-shrink-0 font-bold tabular-nums"
                      style={{
                        color: "rgba(0,255,136,0.55)",
                        fontSize: 10,
                        lineHeight: 1.35,
                        minWidth: 14,
                      }}
                    >
                      {n}.
                    </span>
                    <span
                      className="min-w-0 flex-1"
                      style={{
                        color: "rgba(255,255,255,0.32)",
                        fontSize: 10,
                        lineHeight: 1.35,
                        wordBreak: "break-word",
                      }}
                    >
                      {text}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </header>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />

      <div ref={scrollRef} className="flex-1 overflow-y-auto min-h-0" style={{ scrollbarWidth: "none" }}>
      <StoreFilterRow
        selectedStore={selectedStore}
        onSelect={handleStoreSelect}
        preferredStores={preferredStores}
      />

      {storeMeta && (
        <StoreInfoBar
          store={storeMeta}
          stats={storeStats}
          loading={statsLoading}
          favorites={favorites}
          favoritesLoading={favoritesLoading}
        />
      )}

      {/* Božićna košarica — kartica do 24.12., vodi u tab Košarica. */}
      {showHolidayCard && (
        <section className="px-4 mb-2.5" data-testid="home-holiday-card">
          <button
            type="button"
            onClick={() => {
              trackBozicnaKarticaKlik();
              onOpenHolidayCart();
            }}
            className="w-full text-left rounded-2xl px-4 py-3.5"
            style={{
              background: "rgba(0,255,136,0.07)",
              border: "1px solid rgba(0,255,136,0.22)",
            }}
          >
            <p className="font-black text-white" style={{ fontSize: 15, letterSpacing: "-0.02em" }}>
              🎄 {holidayList.title}
            </p>
            <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, marginTop: 3 }}>
              {holidayList.items.length} proizvoda — usporedi cijene u trgovinama jednim dodirom
            </p>
          </button>
        </section>
      )}

      {/* Božićno-novogodišnja čestitka — 26.12.–2.1., zatvoriva, nije link. */}
      {showNewYearCard && (
        <section className="px-4 mb-2.5" data-testid="home-new-year-card">
          <div
            className="relative rounded-2xl px-4 py-3.5"
            style={{
              background:
                "linear-gradient(135deg, rgba(239,159,39,0.12), rgba(0,255,136,0.08))",
              border: "1px solid rgba(239,159,39,0.3)",
            }}
          >
            <button
              type="button"
              aria-label="Zatvori čestitku"
              onClick={() => {
                track("novogodisnja_zatvorena");
                markNewYearCardDismissed();
                setNewYearDismissed(true);
              }}
              className="absolute top-2 right-2 flex items-center justify-center"
              style={{
                width: 28,
                height: 28,
                color: "rgba(255,255,255,0.45)",
                fontSize: 18,
                lineHeight: 1,
                background: "transparent",
                border: "none",
              }}
            >
              ×
            </button>
            <div className="flex items-center gap-3 pr-6">
              <div
                className="relative flex-shrink-0"
                style={{ width: 58, height: 54 }}
                aria-hidden
              >
                <svg
                  viewBox="0 0 58 54"
                  width="58"
                  height="54"
                  style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
                >
                  <polygon points="6,10 8,14 4,14" fill="#EF9F27" />
                  <polygon points="50,8 52.2,12.4 47.8,12.4" fill="#00ff88" />
                  <polygon points="52,36 53.6,39.2 50.4,39.2" fill="#FFFFFF" />
                  <circle cx="10" cy="40" r="1.6" fill="#00ff88" />
                  <circle cx="48" cy="22" r="1.4" fill="#EF9F27" />
                  <rect x="3" y="24" width="3.2" height="3.2" rx="0.6" fill="#FFFFFF" transform="rotate(18 4.6 25.6)" />
                  <rect x="51" y="46" width="2.8" height="2.8" rx="0.5" fill="#EF9F27" transform="rotate(-22 52.4 47.4)" />
                </svg>
                <div className="relative" style={{ width: 44, height: 44, left: 7, top: 8 }}>
                  <CjenkoFace size={44} />
                  <svg
                    viewBox="0 0 52 30"
                    width="50"
                    height="29"
                    style={{
                      position: "absolute",
                      left: -2,
                      top: -12,
                      transform: "rotate(14deg)",
                      transformOrigin: "40% 80%",
                      pointerEvents: "none",
                    }}
                  >
                    <path d="M8 22 L24 3 L40 20 Z" fill="#E53935" />
                    <ellipse cx="24" cy="22.5" rx="18" ry="4.2" fill="#FFFFFF" />
                    <circle cx="43" cy="8" r="4.2" fill="#FFFFFF" />
                  </svg>
                </div>
              </div>
              <div>
                <p className="font-black text-white" style={{ fontSize: 15, letterSpacing: "-0.02em" }}>
                  Sretan Božić i sretna Nova 2027.!
                </p>
                <p style={{ color: "rgba(255,255,255,0.55)", fontSize: 12, marginTop: 3 }}>
                  Hvala što štediš s Cjenkom 🎆
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Kompaktna traka najvećih popusta — iznad Ponude dana, bez novog upita. */}
      {showTopDiscountStrip && (
        <section className="mb-2.5" data-testid="home-top-discounts">
          <div className="px-4 mb-1.5">
            <h2 className="font-black text-white" style={{ fontSize: 15, letterSpacing: "-0.02em" }}>
              Najveći popusti ovaj tjedan
            </h2>
            <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
              Iz trenutnih akcija u trgovinama
            </p>
          </div>
          <div
            className="flex gap-2 px-4 overflow-x-auto pb-0.5"
            style={{ scrollbarWidth: "none" }}
          >
            {topDiscountPicks.map((p) => (
              <div
                key={p.id}
                className="flex-shrink-0"
                style={{ width: 132 }}
                data-testid="home-top-discount-card"
                data-chain={p.chain || ""}
                data-discount={p.discount ?? ""}
              >
                <ProductCard
                  product={p}
                  isFavorite={isFav(p.id)}
                  onToggleFavorite={onToggleFav}
                  onClick={() => {
                    trackBfTrakaKlik();
                    onProductSelect(p);
                  }}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Ponuda dana odmah ispod trgovina (iznad kategorija / watchwords) — samo layout. */}
      {!loading && !isNovoMode && !isExpiringMode && showDailyPicks && (
        <section className="mb-3" data-testid="home-daily-picks-early">
          <div className="flex items-center justify-between px-4 mb-2">
            <div>
              <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>
                Ponuda dana
              </h2>
              <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                {dailyPicksDateLabel}
                {filterLabel ? ` · ${filterLabel}` : ""}
                {` · ${dailyPicks.length} ponuda`}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 px-4">
            {dailyPicks.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                isFavorite={isFav(p.id)}
                onToggleFavorite={onToggleFav}
                onClick={() => {
                  trackPonudaDanaTap();
                  onProductSelect(p);
                }}
              />
            ))}
          </div>
        </section>
      )}

      <div className="flex gap-2 px-4 pb-2 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
        {visibleCategories.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => handleCatSelect(c.id)}
            className="whitespace-nowrap px-3.5 py-1.5 rounded-full text-[11px] font-semibold flex-shrink-0 transition-all duration-200"
            style={{
              background: activeCat === c.id ? "#00ff88" : "rgba(255,255,255,0.05)",
              color: activeCat === c.id ? "#020617" : "rgba(255,255,255,0.45)",
              border: activeCat === c.id ? "1px solid #00ff88" : "1px solid rgba(255,255,255,0.06)",
            }}
          >
            {c.emoji} {c.label}
          </button>
        ))}
        {SPECIAL_FILTERS.map((f) => {
          const active = specialFilter === f.id;
          const accent = f.id === "novo" ? "#7dd3fc" : "#ff9f43";
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => handleSpecialSelect(f.id)}
              className="whitespace-nowrap px-3.5 py-1.5 rounded-full text-[11px] font-semibold flex-shrink-0 transition-all duration-200"
              style={{
                background: active ? accent : "rgba(255,255,255,0.05)",
                color: active ? "#020617" : "rgba(255,255,255,0.45)",
                border: active ? `1px solid ${accent}` : "1px solid rgba(255,255,255,0.06)",
              }}
            >
              {f.emoji} {f.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <p style={{ color: "rgba(255,255,255,0.3)", fontSize: 14 }}>Učitavanje akcija...</p>
        </div>
      ) : isNovoMode ? (
        <section className="mb-5">
          <div className="flex items-center justify-between px-4 mb-3">
            <div>
              <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>
                ✨ Novo
              </h2>
              <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                {newProducts.length} ponuda
                {filterLabel ? ` · ${filterLabel}` : ""}
              </p>
            </div>
            {hasMoreNovo && (
              <button
                type="button"
                onClick={handleNovoExpand}
                className="flex items-center gap-0.5 transition-opacity duration-200"
                style={{
                  color: novoExpanded ? "#7dd3fc" : "#00ff88",
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {novoExpanded ? "Manje" : "Prikaži sve"}{" "}
                <ChevronRight
                  size={12}
                  style={{ transform: novoExpanded ? "rotate(90deg)" : "none" }}
                />
              </button>
            )}
          </div>
          {newProducts.length === 0 ? (
            <p className="px-4" style={{ color: "rgba(255,255,255,0.2)", fontSize: 13 }}>
              {filterLabel ? `Nema novih akcija u ${filterLabel} danas.` : "Nema novih akcija danas."}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 px-4">
              {novoVisible.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  isFavorite={isFav(p.id)}
                  onToggleFavorite={onToggleFav}
                  onClick={() => onProductSelect(p)}
                />
              ))}
            </div>
          )}
        </section>
      ) : isExpiringMode ? (
        <section className="mb-5">
          <div className="flex items-center justify-between px-4 mb-3">
            <div>
              <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>
                ⏰ Danas ističe
              </h2>
              <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                {expiringTodayProducts.length} ponuda
                {filterLabel ? ` · ${filterLabel}` : ""}
              </p>
            </div>
            {hasMoreExpiring && (
              <button
                type="button"
                onClick={handleExpiringExpand}
                className="flex items-center gap-0.5 transition-opacity duration-200"
                style={{
                  color: expiringExpanded ? "#ff9f43" : "#00ff88",
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {expiringExpanded ? "Manje" : "Prikaži sve"}{" "}
                <ChevronRight
                  size={12}
                  style={{ transform: expiringExpanded ? "rotate(90deg)" : "none" }}
                />
              </button>
            )}
          </div>
          {expiringTodayProducts.length === 0 ? (
            <p className="px-4" style={{ color: "rgba(255,255,255,0.2)", fontSize: 13 }}>
              {filterLabel
                ? `⏰ Nema akcija koje ističu danas u ${filterLabel} — provjeri sutra!`
                : "⏰ Nema akcija koje ističu danas — provjeri sutra!"}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 px-4">
              {expiringVisible.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  isFavorite={isFav(p.id)}
                  onToggleFavorite={onToggleFav}
                  onClick={() => onProductSelect(p)}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Fallback kad nema Ponude dana: prve vruće kartice iznad watchwords. */}
          {!showDailyPicks && (
            <section className="mb-3" data-testid="home-hot-early">
              <div className="flex items-center justify-between px-4 mb-2">
                <div>
                  <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>⚡ Vruće ponude</h2>
                  <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                    {hotProducts.length} aktivnih{filterLabel ? ` · ${filterLabel}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleHotExpand}
                  className="flex items-center gap-0.5 transition-opacity duration-200"
                  style={{
                    color: hotExpanded ? "#ffd700" : "#00ff88",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {hotExpanded ? "Manje" : "Sve"} <ChevronRight size={12} style={{ transform: hotExpanded ? "rotate(90deg)" : "none" }} />
                </button>
              </div>
              {hotProducts.length === 0 ? (
                <p className="px-4" style={{ color: "rgba(255,255,255,0.2)", fontSize: 13 }}>
                  {filterLabel ? `Nema vrućih ponuda u ${filterLabel}.` : "Nema vrućih ponuda trenutno."}
                </p>
              ) : hotExpanded ? (
                <div className="grid grid-cols-2 gap-2.5 px-4">
                  {hotProducts.map((p) => (
                    <ProductCard key={p.id} product={p} isFavorite={isFav(p.id)} onToggleFavorite={onToggleFav} onClick={() => onProductSelect(p)} />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 px-4">
                  {hotProducts.slice(0, 2).map((p) => (
                    <ProductCard key={p.id} product={p} isFavorite={isFav(p.id)} onToggleFavorite={onToggleFav} onClick={() => onProductSelect(p)} />
                  ))}
                </div>
              )}
            </section>
          )}

          {watchwords.length > 0 ? (
            <WatchwordsSection
              words={watchwords}
              onWordsChange={setWatchwords}
              isFav={isFav}
              onToggleFav={onToggleFav}
              onProductSelect={onProductSelect}
              onSearchKeyword={(kw) => {
                if (onSearchKeyword) onSearchKeyword(kw);
                else onSearchFocus?.();
              }}
            />
          ) : (
            <WatchwordsQuietEntry onAdded={setWatchwords} />
          )}

          {showDailyPicks && (
          <section className="mb-5">
            <div className="flex items-center justify-between px-4 mb-3">
              <div>
                <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>⚡ Vruće ponude</h2>
                <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                  {hotProducts.length} aktivnih{filterLabel ? ` · ${filterLabel}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={handleHotExpand}
                className="flex items-center gap-0.5 transition-opacity duration-200"
                style={{
                  color: hotExpanded ? "#ffd700" : "#00ff88",
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {hotExpanded ? "Manje" : "Sve"} <ChevronRight size={12} style={{ transform: hotExpanded ? "rotate(90deg)" : "none" }} />
              </button>
            </div>
            {hotProducts.length === 0 ? (
              <p className="px-4" style={{ color: "rgba(255,255,255,0.2)", fontSize: 13 }}>
                {filterLabel ? `Nema vrućih ponuda u ${filterLabel}.` : "Nema vrućih ponuda trenutno."}
              </p>
            ) : hotExpanded ? (
              <div className="grid grid-cols-2 gap-2.5 px-4">
                {hotProducts.map((p) => (
                  <ProductCard key={p.id} product={p} isFavorite={isFav(p.id)} onToggleFavorite={onToggleFav} onClick={() => onProductSelect(p)} />
                ))}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5 px-4 mb-2.5">
                  {hotProducts.slice(0, 2).map((p) => (
                    <ProductCard key={p.id} product={p} isFavorite={isFav(p.id)} onToggleFavorite={onToggleFav} onClick={() => onProductSelect(p)} />
                  ))}
                </div>
                {hotProducts[2] && (
                  <div className="px-4">
                    <ProductCard product={hotProducts[2]} size="large" isFavorite={isFav(hotProducts[2].id)} onToggleFavorite={onToggleFav} onClick={() => onProductSelect(hotProducts[2])} />
                  </div>
                )}
              </>
            )}
          </section>
          )}

          {!hotExpanded && specialFilter !== "expiring" && expiringTodayProducts.length > 0 && (
            <section className="mb-5">
              <div className="flex items-center justify-between px-4 mb-3">
                <div>
                  <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>
                    ⏰ Danas ističe
                  </h2>
                  <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                    {expiringTodayProducts.length} ponuda{filterLabel ? ` · ${filterLabel}` : ""}
                  </p>
                </div>
                {hasMoreExpiring && (
                  <button
                    type="button"
                    onClick={handleExpiringExpand}
                    className="flex items-center gap-0.5 transition-opacity duration-200"
                    style={{
                      color: expiringExpanded ? "#ff9f43" : "#00ff88",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {expiringExpanded ? "Manje" : "Prikaži sve"}{" "}
                    <ChevronRight
                      size={12}
                      style={{ transform: expiringExpanded ? "rotate(90deg)" : "none" }}
                    />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5 px-4">
                {expiringVisible.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    isFavorite={isFav(p.id)}
                    onToggleFavorite={onToggleFav}
                    onClick={() => onProductSelect(p)}
                  />
                ))}
              </div>
            </section>
          )}

          {!hotExpanded && (
          <section className="mb-5" data-testid="home-all-actions">
            <div className="flex items-center justify-between px-4 mb-3">
              <div>
                <h2 className="font-black text-white" style={{ fontSize: 16, letterSpacing: "-0.02em" }}>🏷️ Sve akcije</h2>
                <p style={{ color: "rgba(255,255,255,0.28)", fontSize: 10, marginTop: 2 }}>
                  {regularCountLabel} aktivnih{filterLabel ? ` · ${filterLabel}` : ""}
                </p>
              </div>
            </div>
            {regularProducts.length === 0 ? (
              <p className="px-4" style={{ color: "rgba(255,255,255,0.2)", fontSize: 13 }}>
                {filterLabel ? `Nema aktivnih akcija u ${filterLabel}.` : "Nema aktivnih akcija."}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5 px-4">
                  {regularVisible.map((p) => (
                    <ProductCard key={p.id} product={p} isFavorite={isFav(p.id)} onToggleFavorite={onToggleFav} onClick={() => onProductSelect(p)} />
                  ))}
                </div>
                {regularHasMore ? (
                  <div className="px-4 mt-3">
                    <button
                      type="button"
                      data-testid="home-actions-show-more"
                      onClick={() => {
                        trackAkcijePrikaziJos();
                        setActionsVisible((n) =>
                          nextVisibleCount(n, HOME_ACTIONS_PAGE_SIZE)
                        );
                      }}
                      className="w-full rounded-xl py-2.5 font-bold"
                      style={{
                        background: "rgba(0,255,136,0.08)",
                        border: "1px solid rgba(0,255,136,0.28)",
                        color: "#00ff88",
                        fontSize: 13,
                      }}
                    >
                      Prikaži još
                    </button>
                  </div>
                ) : null}
                {showActionsTruncationNote ? (
                  <div
                    className="px-4 mt-3"
                    data-testid="home-actions-truncation-note"
                  >
                    <p
                      style={{
                        color: "rgba(255,255,255,0.35)",
                        fontSize: 12,
                        lineHeight: 1.45,
                        marginBottom: 8,
                      }}
                    >
                      Prikazano je najboljih {regularProducts.length} po popustu.
                      Ostale ponude potraži u pretrazi.
                    </p>
                    <button
                      type="button"
                      data-testid="home-actions-open-search"
                      onClick={() => {
                        onEarlyEngage?.();
                        onSearchFocus?.();
                      }}
                      className="w-full rounded-xl py-2.5 font-bold"
                      style={{
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        color: "rgba(255,255,255,0.75)",
                        fontSize: 13,
                      }}
                    >
                      Otvori pretragu
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </section>
          )}
        </>
      )}
      {shouldShowHomeAkcijeSeoLinks() ? (
        <nav
          aria-label="Akcije po trgovinama"
          data-testid="home-akcije-seo-links"
          className="px-4 pt-2 pb-1"
        >
          <p
            style={{
              color: "rgba(255,255,255,0.35)",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.02em",
              marginBottom: 6,
            }}
          >
            Akcije po trgovinama
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {HOME_AKCIJE_SEO_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                style={{
                  color: "rgba(255,255,255,0.55)",
                  fontSize: 12,
                  textDecoration: "underline",
                  textUnderlineOffset: 2,
                }}
              >
                {link.label}
              </a>
            ))}
          </div>
        </nav>
      ) : null}
      <div className="pb-4" />
      </div>
    </div>
  );
}
