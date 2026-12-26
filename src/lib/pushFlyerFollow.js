/**
 * Čista logika praćenja letka (Eurospin / Kaufland / Plodine / Lidl / Spar / Studenac / Konzum).
 * Max 7 lanaca — isto što i CHECK u bazi.
 */

export const FLYER_FOLLOW_CHAINS = Object.freeze([
  "Eurospin",
  "Kaufland",
  "Plodine",
  "Lidl",
  "Spar",
  "Studenac",
  "Konzum",
]);

/** Max praćenih lanaca po uređaju (isti limit kao CHECK / RPC). */
export const FLYER_FOLLOW_MAX_CHAINS = 7;

const ALLOWED = new Set(FLYER_FOLLOW_CHAINS);

export function isFlyerFollowChain(chain) {
  return ALLOWED.has(String(chain || "").trim());
}

/**
 * @param {string[]} current
 * @param {string} chain
 * @returns {{ ok: true, chains: string[] } | { ok: false, reason: string }}
 */
export function planFollowChain(current, chain) {
  const c = String(chain || "").trim();
  if (!isFlyerFollowChain(c)) {
    return { ok: false, reason: "not_allowed" };
  }
  const base = normalizeFollowedChains(current);
  if (base.includes(c)) {
    return { ok: true, chains: base };
  }
  if (base.length >= FLYER_FOLLOW_MAX_CHAINS) {
    return { ok: false, reason: "max" };
  }
  return { ok: true, chains: [...base, c] };
}

/**
 * @param {string[]} current
 * @param {string} chain
 * @returns {{ ok: true, chains: string[] } | { ok: false, reason: string }}
 */
export function planUnfollowChain(current, chain) {
  const c = String(chain || "").trim();
  const base = normalizeFollowedChains(current);
  if (!base.includes(c)) {
    return { ok: true, chains: base };
  }
  return { ok: true, chains: base.filter((x) => x !== c) };
}

/** @param {unknown} raw */
export function normalizeFollowedChains(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const c = String(item || "").trim();
    if (!isFlyerFollowChain(c)) continue;
    if (out.includes(c)) continue;
    out.push(c);
    if (out.length >= FLYER_FOLLOW_MAX_CHAINS) break;
  }
  return out;
}

/**
 * Prikaz gumba: samo dopušteni lanac + podržan push + dozvola nije denied.
 * @param {{ chain: string, isSupported: boolean, permission: string }} opts
 */
export function shouldShowFlyerFollowButton({ chain, isSupported, permission }) {
  if (!isFlyerFollowChain(chain)) return false;
  if (!isSupported) return false;
  if (permission === "denied" || permission === "unsupported") return false;
  return true;
}

/**
 * Uključi push (enable) ako nema stvarne pretplate — ne gledaj samo Notification.permission.
 * @param {string|null|undefined} endpoint
 */
export function needsEnableBeforeFollow(endpoint) {
  return !endpoint;
}

/** Mirna poruka ispod gumba kad enable/follow padne (ne zbog odbijene dozvole). */
export const FLYER_ENABLE_FAIL_MSG =
  "Ne mogu uključiti obavijesti na ovom uređaju. Pokušaj ponovo kasnije.";

/**
 * Odbijena / dismiss dozvola → tiho; sve ostalo → pokaži FLYER_ENABLE_FAIL_MSG.
 * @param {string|undefined|null} errorCode  npr. err.code iz enablePushNotifications
 */
export function shouldShowFlyerEnableFailMessage(errorCode) {
  const c = String(errorCode || "");
  if (c === "denied" || c === "default") return false;
  return true;
}
