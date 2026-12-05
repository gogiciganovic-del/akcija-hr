/**
 * Interni SEO linkovi /akcije/<lanac> s početne (samo lance sa statičnom stranicom).
 */

export const HOME_AKCIJE_SEO_LINKS = Object.freeze([
  { href: "/akcije/lidl", label: "Lidl akcije" },
  { href: "/akcije/kaufland", label: "Kaufland akcije" },
  { href: "/akcije/konzum", label: "Konzum akcije" },
]);

/**
 * TWA / PWA installed: display-mode standalone ili iOS navigator.standalone.
 * @param {{
 *   matchMedia?: ((query: string) => { matches?: boolean }) | null,
 *   navigator?: { standalone?: boolean } | null,
 * }} [opts]
 */
export function isStandaloneDisplayMode(opts = {}) {
  const nav =
    opts.navigator !== undefined
      ? opts.navigator
      : typeof navigator !== "undefined"
        ? navigator
        : null;
  if (nav && nav.standalone === true) return true;

  const mm =
    opts.matchMedia !== undefined
      ? opts.matchMedia
      : typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia.bind(window)
        : null;
  if (typeof mm !== "function") return false;
  try {
    return Boolean(mm("(display-mode: standalone)")?.matches);
  } catch {
    return false;
  }
}

/** Vidljivi Home footer — samo browser tab, ne standalone/TWA. */
export function shouldShowHomeAkcijeSeoLinks(opts = {}) {
  return !isStandaloneDisplayMode(opts);
}
