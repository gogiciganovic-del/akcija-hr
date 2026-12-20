/**
 * Anonimno brojanje korištenja (samo ime događaja).
 * Skripta se ne učitava dok VITE_UMAMI_ENABLED !== "true".
 * Događaji: tab_home, tab_search, tab_cart, tab_fav, sken_otvoren, sken_uspjeh,
 * favorit_dodan, prati_cijenu, prati_cijenu_prikazan, prati_cijenu_klik,
 * prati_cijenu_push_ukljucen, tap_redovna, kosarica_izracunaj, kosarica_dodan,
 * push_klik, push_ukljucen, push_odbijen, push_greska, push_otvoren, push_iskljucen,
 * push_soft_prikazan, push_soft_klik, push_soft_zatvoren,
 * push_kartica_prikaz, push_kartica_da, push_kartica_ne, push_kartica_nepodrzan (ime + lanac),
 * letak_pratim, letak_prestani, otvoreno_iz_appa,
 * povratak_dan_0, povratak_dan_1, povratak_dan_2_3, povratak_dan_4_7, povratak_dan_8_plus,
 * onboarding_prikazan, onboarding_korak_1 (korak_2/3 više se ne šalju — jedan ekran),
 * onboarding_zavrsen, onboarding_preskocen,
 * keyword_dodana, keyword_uklonjena, keyword_zatrazen_prikaz, keyword_ponuda_klik,
 * akcije_prikazi_jos.
 */
import {
  consumePovratakBucket,
  resolvePovratakEventName,
} from "./returnBuckets.js";

const TAB_EVENTS = {
  home: "tab_home",
  search: "tab_search",
  cart: "tab_cart",
  fav: "tab_fav",
};

const QUEUE_LIMIT = 50;
const pendingEvents = [];
const seenTabs = new Set();
let pushOpenHandled = false;
let scriptInjected = false;
let flushTimer = null;
const otvorenoIzAppaState = { seen: false };
/** Jednom po sesiji — povratak_* bucketing (sve platforme). */
const povratakState = { seen: false };
/**
 * Jedan Umami pageview po otvaranju (data-auto-pageview=false).
 * url/referrer snimljeni odmah (prije replaceState / strip query).
 * Eksplicitni url zaobilazi data-exclude-search (inače nestane ?utm_*).
 */
const pageviewState = {
  sent: false,
  pending: false,
  url: null,
  referrer: null,
};

/** Chrome TWA / Custom Tab iz APK-a postavlja ovaj referrer (paket, ne display-mode). */
export const ANDROID_APP_REFERRER_PREFIX = "android-app://app.cjenko.akcije";

export function isUsageEnabled() {
  return (
    String(import.meta.env.VITE_UMAMI_ENABLED || "") === "true" &&
    Boolean(String(import.meta.env.VITE_UMAMI_WEBSITE_ID || "").trim())
  );
}

function umamiTrack() {
  const umami = typeof window !== "undefined" ? window.umami : null;
  return umami && typeof umami.track === "function" ? umami.track : null;
}

/** pathname + search (npr. /?utm_source=tiktok) — bez hash. */
export function pageviewUrlFromLocation(loc) {
  if (!loc) return "/";
  const path = String(loc.pathname || "/");
  const search = String(loc.search || "");
  return `${path}${search}` || "/";
}

/**
 * Snimi url+referrer sada (prije čišćenja URL-a).
 * @param {{ url?: string, referrer?: string, location?: Location, documentRef?: { referrer?: string } }} [opts]
 */
export function snapshotPageviewContext(opts = {}) {
  const loc =
    opts.location ||
    (typeof window !== "undefined" ? window.location : null);
  const url =
    opts.url != null ? String(opts.url) : pageviewUrlFromLocation(loc);
  let referrer = "";
  if (opts.referrer != null) {
    referrer = String(opts.referrer);
  } else {
    try {
      const doc =
        opts.documentRef ||
        (typeof document !== "undefined" ? document : null);
      referrer = String(doc?.referrer || "");
    } catch {
      referrer = "";
    }
  }
  return { url, referrer };
}

/**
 * umami.track(fn) — eksplicitni url (+ referrer) da query/utm preživi data-exclude-search.
 * @param {Function} send
 * @param {{ url: string, referrer?: string }} ctx
 */
export function sendPageviewPayload(send, ctx) {
  const url = String(ctx?.url || "/") || "/";
  const referrer = String(ctx?.referrer || "");
  send((props) => ({
    ...props,
    url,
    referrer,
  }));
}

/** Čeka umami.track; noviji iznad limita se odbacuju. */
export function enqueueEvent(queue, name) {
  if (queue.length >= QUEUE_LIMIT) return;
  queue.push(name);
}

function flushQueuedEvents() {
  const send = umamiTrack();
  if (!send) return false;
  if (pageviewState.pending && !pageviewState.sent) {
    sendPageviewPayload(send, pageviewState);
    pageviewState.sent = true;
    pageviewState.pending = false;
  }
  while (pendingEvents.length) {
    const item = pendingEvents.shift();
    if (item && typeof item === "object" && item.name) {
      send(item.name, item.data || {});
    } else {
      send(item);
    }
  }
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  return true;
}

/**
 * Jedan pageview po sesiji — snimi url/referrer odmah, pošalji kad je umami spreman.
 * Ne šalje custom event, ne dira postojeće nazive. Bez osobnih payloada.
 * @param {{ enabled?: boolean, send?: Function|null, state?: object, schedule?: boolean, url?: string, referrer?: string, location?: Location, documentRef?: { referrer?: string } }} [opts]
 * @returns {'sent'|'queued'|'skipped'}
 */
export function trackPageviewOnce(opts = {}) {
  const state = opts.state || pageviewState;
  if (state.sent || state.pending) return "skipped";
  const enabled = opts.enabled ?? isUsageEnabled();
  if (!enabled) return "skipped";
  const ctx = snapshotPageviewContext(opts);
  state.url = ctx.url;
  state.referrer = ctx.referrer;
  const send = opts.send !== undefined ? opts.send : umamiTrack();
  if (typeof send === "function") {
    state.sent = true;
    sendPageviewPayload(send, state);
    return "sent";
  }
  state.pending = true;
  if (opts.schedule !== false && opts.send === undefined) scheduleFlush();
  return "queued";
}

function scheduleFlush() {
  if (flushTimer || !isUsageEnabled()) return;
  let tries = 0;
  flushTimer = setInterval(() => {
    tries += 1;
    if (flushQueuedEvents() || tries >= 40) {
      if (flushTimer) {
        clearInterval(flushTimer);
        flushTimer = null;
      }
    }
  }, 250);
}

/** Samo ime događaja — bez svojstava, barkoda, naziva, lanca. */
export function track(name) {
  const eventName = String(name || "").trim();
  if (!eventName) return;
  if (!isUsageEnabled()) return;
  const send = umamiTrack();
  if (send) {
    send(eventName);
    return;
  }
  enqueueEvent(pendingEvents, eventName);
  scheduleFlush();
}

/**
 * Ime + lanac (brand trgovine). Bez barkoda / naziva proizvoda / PII.
 * @param {string} name
 * @param {string} lanac
 */
export function trackWithLanac(name, lanac) {
  const eventName = String(name || "").trim();
  const chain = String(lanac || "").trim();
  if (!eventName || !chain) return;
  if (!isUsageEnabled()) return;
  const data = { lanac: chain };
  const send = umamiTrack();
  if (send) {
    send(eventName, data);
    return;
  }
  enqueueEvent(pendingEvents, { name: eventName, data });
  scheduleFlush();
}

/** Jednom po tabu po otvaranju aplikacije (memorija, ne localStorage). */
export function trackTabOnce(tab) {
  const key = String(tab || "");
  const eventName = TAB_EVENTS[key];
  if (!eventName || seenTabs.has(key)) return;
  seenTabs.add(key);
  track(eventName);
}

export function trackSkenOtvoren() {
  track("sken_otvoren");
}

export function trackSkenUspjeh() {
  track("sken_uspjeh");
}

export function trackFavoritDodan() {
  track("favorit_dodan");
}

export function trackPratiCijenu() {
  track("prati_cijenu");
}

export function trackPratiCijenuPrikazan() {
  track("prati_cijenu_prikazan");
}

export function trackPratiCijenuKlik() {
  track("prati_cijenu_klik");
}

export function trackPratiCijenuPushUkljucen() {
  track("prati_cijenu_push_ukljucen");
}

export function trackTapRedovna() {
  track("tap_redovna");
}

export function trackKosaricaIzracunaj() {
  track("kosarica_izracunaj");
}

/** Dijeljenje košarice — samo ime događaja, bez sadržaja teksta. */
export function trackKosaricaPodijeljeno() {
  track("kosarica_podijeljeno");
}

/** Blagdanska košarica — samo ime događaja, bez stavki u payloadu. */
export function trackBlagdanskaListaPrikazana() {
  track("blagdanska_lista_prikazana");
}

export function trackBlagdanskaListaDodana() {
  track("blagdanska_lista_dodana");
}

/** BF traka na Homeu — samo ime događaja, bez proizvoda u payloadu. */
export function trackBfTrakaPrikazana() {
  track("bf_traka_prikazana");
}

export function trackBfTrakaKlik() {
  track("bf_traka_klik");
}

/** Božićna kartica na Homeu — samo ime događaja, bez sadržaja. */
export function trackBozicnaKarticaPrikazana() {
  track("bozicna_kartica_prikazana");
}

export function trackBozicnaKarticaKlik() {
  track("bozicna_kartica_klik");
}

/** kosarica_dodan — samo ime; samo kad je stavka stvarno dodana. */
export function shouldTrackKosaricaDodan(ok) {
  return ok === true;
}

export function trackKosaricaDodan() {
  track("kosarica_dodan");
}

export function notifyCartAdded(ok) {
  if (!shouldTrackKosaricaDodan(ok)) return false;
  trackKosaricaDodan();
  return true;
}

/**
 * Pouzdano za Play TWA / Custom Tab iz app.cjenko.akcije.
 * display-mode:standalone namjerno nije: broji i PWA s početnog ekrana (Chrome),
 * a propušta Custom Tab fallback iz istog APK-a.
 */
export function isAndroidAppLaunch(referrer) {
  return String(referrer || "")
    .trim()
    .toLowerCase()
    .startsWith(ANDROID_APP_REFERRER_PREFIX);
}

export function consumeOtvorenoIzAppa(referrer, state = otvorenoIzAppaState) {
  if (state.seen) return false;
  if (!isAndroidAppLaunch(referrer)) return false;
  state.seen = true;
  return true;
}

export function trackOtvorenoIzAppa() {
  track("otvoreno_iz_appa");
}

/**
 * Retention bucket jednom po sesiji (web / PWA / TWA).
 * first_open se upisuje i kad je tracking isključen; event ide samo preko track().
 * @param {{ now?: Date, storage?: Storage|null, state?: { seen: boolean } }} [opts]
 * @returns {boolean} true ako je event poslan u track()
 */
export function maybeTrackPovratak(opts = {}) {
  let storage = opts.storage;
  if (storage === undefined) {
    try {
      storage = typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      storage = null;
    }
  }
  const state = opts.state || povratakState;
  const eventName = resolvePovratakEventName({
    now: opts.now,
    storage,
  });
  if (!eventName || !eventName.startsWith("povratak_")) return false;
  const bucket = eventName.slice("povratak_".length);
  if (!consumePovratakBucket(bucket, state)) return false;
  track(eventName);
  return true;
}

export function trackPushKlik() {
  track("push_klik");
}

export function trackPushUkljucen() {
  track("push_ukljucen");
}

export function trackPushOdbijen() {
  track("push_odbijen");
}

export function trackPushGreska() {
  track("push_greska");
}

export function trackPushOtvoren() {
  track("push_otvoren");
}

/** push_iskljucen — korisnik je isključio obavijesti (samo ime događaja). */
export function trackPushIskljucen() {
  track("push_iskljucen");
}

export function trackPushSoftPrikazan() {
  track("push_soft_prikazan");
}

export function trackPushSoftKlik() {
  track("push_soft_klik");
}

export function trackPushSoftZatvoren() {
  track("push_soft_zatvoren");
}

/** push_kartica_* — ime + lanac. */
export function trackPushKarticaPrikaz(lanac) {
  trackWithLanac("push_kartica_prikaz", lanac);
}

export function trackPushKarticaDa(lanac) {
  trackWithLanac("push_kartica_da", lanac);
}

export function trackPushKarticaNe(lanac) {
  trackWithLanac("push_kartica_ne", lanac);
}

export function trackPushKarticaNepodrzan(lanac) {
  trackWithLanac("push_kartica_nepodrzan", lanac);
}

/** letak_pratim — uključeno praćenje novog letka (samo ime događaja). */
export function trackLetakPratim() {
  track("letak_pratim");
}

/** letak_prestani — isključeno praćenje letka (samo ime događaja). */
export function trackLetakPrestani() {
  track("letak_prestani");
}

/** ponuda_dana_tap — dodir kartice u bloku Ponuda dana (samo ime događaja). */
export function trackPonudaDanaTap() {
  track("ponuda_dana_tap");
}

/** keyword_dodana — dodana ključna riječ u „Za tebe”. */
export function trackKeywordDodana() {
  track("keyword_dodana");
}

/** keyword_uklonjena — uklonjena ključna riječ. */
export function trackKeywordUklonjena() {
  track("keyword_uklonjena");
}

/**
 * keyword_zatrazen_prikaz — odjeljak „Za tebe” prikazan (jednom po mountu s riječima).
 * hitCount: broj pogodaka u trenutku prikaza (Umami šalje samo ime događaja).
 */
export function trackKeywordZatrazenPrikaz(_hitCount = 0) {
  track("keyword_zatrazen_prikaz");
}

/** keyword_ponuda_klik — klik na ponudu u „Za tebe”. */
export function trackKeywordPonudaKlik() {
  track("keyword_ponuda_klik");
}

/** akcije_prikazi_jos — klik na „Prikaži još” u bloku Sve akcije. */
export function trackAkcijePrikaziJos() {
  track("akcije_prikazi_jos");
}

export function trackOnboardingPrikazan() {
  track("onboarding_prikazan");
}

/** Korak 1–3 → onboarding_korak_1 … (broj u imenu; Umami bez svojstava). */
export function trackOnboardingKorak(step) {
  const n = Number(step);
  if (!Number.isInteger(n) || n < 1 || n > 3) return;
  track(`onboarding_korak_${n}`);
}

export function trackOnboardingZavrsen() {
  track("onboarding_zavrsen");
}

export function trackOnboardingPreskocen() {
  track("onboarding_preskocen");
}

function stripPushOpenParam() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("cjenko_from") !== "push") return false;
    url.searchParams.delete("cjenko_from");
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, "", next);
    return true;
  } catch {
    return false;
  }
}

function consumePushOpenFromUrl() {
  if (pushOpenHandled) return;
  if (stripPushOpenParam()) {
    pushOpenHandled = true;
    trackPushOtvoren();
  }
}

function onSwMessage(event) {
  if (event?.data?.type === "CJENKO_PUSH_OPEN") {
    if (pushOpenHandled) return;
    pushOpenHandled = true;
    trackPushOtvoren();
  }
}

/**
 * ?notrack=1 → localStorage umami.disabled=1 (Umami poštuje);
 * ?notrack=0 → ukloni. Ostale vrijednosti ne diraju.
 */
export function applyUmamiNotrackFromUrl() {
  if (typeof window === "undefined") return;
  try {
    const v = new URLSearchParams(window.location.search).get("notrack");
    if (v === "1") localStorage.setItem("umami.disabled", "1");
    else if (v === "0") localStorage.removeItem("umami.disabled");
  } catch {
    // private mode / blocked storage
  }
}

/**
 * Učitaj Umami samo kad je eksplicitno uključeno.
 * data-auto-pageview=false — SPA tabovi su custom events; pageview ručno jednom (trackPageviewOnce).
 * data-exclude-search=true ostaje (ne curi search query u default payload);
 * pageview ipak šalje snimljeni url s ?utm_* (sendPageviewPayload).
 */
export function initUsageTracking() {
  if (typeof window === "undefined") return;
  applyUmamiNotrackFromUrl();
  // Pageview PRIJE stripPushOpenParam / App replaceState — snimi ?utm_* + document.referrer.
  trackPageviewOnce();
  consumePushOpenFromUrl();
  if (consumeOtvorenoIzAppa(document.referrer)) {
    trackOtvorenoIzAppa();
  }
  // Sve platforme; jednom po sesiji. first_open se upisuje i bez Umamija.
  maybeTrackPovratak();
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", onSwMessage);
  }
  if (!isUsageEnabled() || scriptInjected) return;
  const websiteId = String(import.meta.env.VITE_UMAMI_WEBSITE_ID || "").trim();
  const src =
    String(import.meta.env.VITE_UMAMI_SCRIPT_URL || "").trim() ||
    "https://cloud.umami.is/script.js";
  const el = document.createElement("script");
  el.defer = true;
  el.src = src;
  el.setAttribute("data-website-id", websiteId);
  el.setAttribute("data-auto-pageview", "false");
  el.setAttribute("data-exclude-search", "true");
  el.setAttribute("data-exclude-hash", "true");
  el.setAttribute("data-domains", "cjenko.app,www.cjenko.app");
  el.addEventListener("load", () => {
    flushQueuedEvents();
    scheduleFlush();
  });
  document.head.appendChild(el);
  scriptInjected = true;
  scheduleFlush();
}
