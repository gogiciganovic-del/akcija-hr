/**
 * Push kartica „Javi mi kad [lanac] ima novi letak” — čista logika (bez React).
 * Soft upit i FLYER_FOLLOW allowlista ostaju netaknuti.
 */

import { isFlyerFollowChain } from "./pushFlyerFollow.js";
import { productChainId } from "./softPushPrompt.js";

export const PUSH_KARTICA_DISMISS_KEY = "cjenko_push_kartica_dismiss_until";
/** 14 dana. */
export const PUSH_KARTICA_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;

export const PUSH_KARTICA_LABEL_PREFIX = "Javi mi kad ";
export const PUSH_KARTICA_LABEL_SUFFIX = " ima novi letak";

/** Auto-zatvaranje UI (ms) — bez 14d dismiss. */
export const PUSH_KARTICA_AUTO_DISMISS_MS = 15000;

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** @param {string} chain */
export function pushKarticaMessage(chain) {
  const c = String(chain || "").trim();
  return `${PUSH_KARTICA_LABEL_PREFIX}${c}${PUSH_KARTICA_LABEL_SUFFIX}`;
}

/**
 * @param {Storage|{getItem:Function}|null|undefined} storage
 * @param {number} [now]
 */
export function isPushKarticaDismissed(storage, now = Date.now()) {
  try {
    const s = resolveStorage(storage);
    if (!s) return true;
    const raw = s.getItem(PUSH_KARTICA_DISMISS_KEY);
    if (!raw) return false;
    const until = Number(raw);
    if (!Number.isFinite(until)) return false;
    return now < until;
  } catch {
    return true;
  }
}

/**
 * „Ne sada” — sakrij 14 dana.
 * @param {Storage|{setItem:Function}|null|undefined} storage
 * @param {number} [now]
 */
export function markPushKarticaDismissed(storage, now = Date.now()) {
  try {
    const s = resolveStorage(storage);
    if (!s) return;
    s.setItem(
      PUSH_KARTICA_DISMISS_KEY,
      String(now + PUSH_KARTICA_DISMISS_MS)
    );
  } catch {
    // quota / private mode
  }
}

/**
 * Prvi preferred lanac koji je u flyer allowlisti (redoslijed preferred niza).
 * @param {Iterable<string>|null|undefined} preferredStores
 * @returns {string|null}
 */
export function firstPreferredFlyerChain(preferredStores) {
  if (!preferredStores) return null;
  for (const id of preferredStores) {
    const c = String(id || "").trim();
    if (c && isFlyerFollowChain(c)) return c;
  }
  return null;
}

/**
 * Lanac za karticu + eventualni nepodržani lanac akcije (za event).
 * 1) podržan lanac akcije → taj
 * 2) inače preferred ∩ flyer (prvi)
 * @param {{
 *   actionChain?: string|null,
 *   preferredStores?: Iterable<string>|null,
 * }} [opts]
 * @returns {{ chain: string|null, unsupportedActionChain: string|null }}
 */
export function resolvePushKarticaChain(opts = {}) {
  const action = String(opts.actionChain || "").trim() || null;
  if (action && isFlyerFollowChain(action)) {
    return { chain: action, unsupportedActionChain: null };
  }
  const unsupportedActionChain =
    action && !isFlyerFollowChain(action) ? action : null;
  const fallback = firstPreferredFlyerChain(opts.preferredStores);
  return { chain: fallback || null, unsupportedActionChain };
}

/**
 * Lanac akcije/artikla s proizvoda (isti izvor kao soft).
 * @param {{ chain?: string|null, store?: string|null }|null|undefined} product
 */
export function actionChainFromProduct(product) {
  return productChainId(product);
}

/**
 * Smije li se kartica prikazati.
 * @param {{
 *   pushStatus?: string,
 *   chain?: string|null,
 *   followedChains?: string[]|null,
 *   storage?: Storage|{getItem:Function}|null,
 *   sessionShown?: boolean,
 *   onboardingOpen?: boolean,
 *   homeGraceActive?: boolean,
 *   softTakesPriority?: boolean,
 *   softOfferOpen?: boolean,
 *   now?: number,
 * }} [opts]
 */
export function shouldShowPushKartica(opts = {}) {
  if (opts.sessionShown) return false;
  if (opts.onboardingOpen) return false;
  if (opts.homeGraceActive) return false;
  if (opts.softTakesPriority) return false;
  if (opts.softOfferOpen) return false;
  if (opts.pushStatus !== "prompt") return false;
  const chain = String(opts.chain || "").trim();
  if (!chain || !isFlyerFollowChain(chain)) return false;
  const followed = Array.isArray(opts.followedChains)
    ? opts.followedChains
    : [];
  if (followed.map((c) => String(c || "").trim()).includes(chain)) {
    return false;
  }
  if (isPushKarticaDismissed(opts.storage, opts.now)) return false;
  return true;
}
