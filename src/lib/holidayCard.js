/**
 * Kartica „Božićna košarica” na početnoj — prozor prikaza (Zagreb kalendarski dan).
 * Bez upita u bazu; samo datum.
 */
import { calendarDayKey } from "./dealDates.js";

export const HOLIDAY_CARD_START = "2026-12-01";
export const HOLIDAY_CARD_END = "2026-12-24";

/** Zagreb kalendarski dan u [HOLIDAY_CARD_START, HOLIDAY_CARD_END]. */
export function isHolidayCardWindowOpen(now = new Date()) {
  const key = calendarDayKey(now);
  if (!key) return false;
  return key >= HOLIDAY_CARD_START && key <= HOLIDAY_CARD_END;
}

/**
 * Prikaz kartice: prozor datuma, ili DEV-only ?bozic=1.
 * @param {Date} [now]
 * @param {{ search?: string, isDev?: boolean }} [opts]
 */
export function shouldShowHolidayCard(now = new Date(), opts = {}) {
  const isDev = Boolean(opts.isDev);
  const search = opts.search ?? "";
  if (isDev) {
    try {
      const q = new URLSearchParams(
        String(search).startsWith("?") ? String(search).slice(1) : String(search)
      );
      if (q.get("bozic") === "1") return true;
    } catch {
      // ignore
    }
  }
  return isHolidayCardWindowOpen(now);
}
