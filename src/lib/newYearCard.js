/**
 * Božićno-novogodišnja čestitka na početnoj — prozor prikaza (Zagreb kalendarski dan).
 */
import { calendarDayKey } from "./dealDates.js";

export const NEW_YEAR_CARD_START = "2026-12-26";
export const NEW_YEAR_CARD_END = "2027-01-02";
export const NEW_YEAR_CARD_DISMISS_KEY = "cjenko_ny2027_dismissed";

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Zagreb kalendarski dan u [NEW_YEAR_CARD_START, NEW_YEAR_CARD_END]. */
export function isNewYearCardWindowOpen(now = new Date()) {
  const key = calendarDayKey(now);
  if (!key) return false;
  return key >= NEW_YEAR_CARD_START && key <= NEW_YEAR_CARD_END;
}

export function readNewYearCardDismissed(storage) {
  try {
    const s = resolveStorage(storage);
    if (!s) return false;
    return s.getItem(NEW_YEAR_CARD_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function markNewYearCardDismissed(storage) {
  try {
    const s = resolveStorage(storage);
    if (!s) return;
    s.setItem(NEW_YEAR_CARD_DISMISS_KEY, "1");
  } catch {
    // quota / private mode
  }
}

/**
 * Prikaz čestitke: dismissed → ne; DEV ?novagodina=1 forsira; inače prozor datuma.
 * @param {Date} [now]
 * @param {{ search?: string, isDev?: boolean, dismissed?: boolean }} [opts]
 */
export function shouldShowNewYearCard(now = new Date(), opts = {}) {
  if (opts.dismissed) return false;
  const isDev = Boolean(opts.isDev);
  const search = opts.search ?? "";
  if (isDev) {
    try {
      const q = new URLSearchParams(
        String(search).startsWith("?") ? String(search).slice(1) : String(search)
      );
      if (q.get("novagodina") === "1") return true;
    } catch {
      // ignore
    }
  }
  return isNewYearCardWindowOpen(now);
}
