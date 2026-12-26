/**
 * Datum zadnjeg uspješnog uvoza cjenika po lancu.
 * Jedan dohvat po sesiji; ako tablice nema, UI pada natrag na updated_at retka.
 */
import { supabase } from "./supabase.js";

let cached = null;
let pending = null;

export function resetChainImportDatesCache() {
  cached = null;
  pending = null;
}

export function chainImportDate(dates, chain) {
  const key = String(chain || "").trim();
  if (!key || !dates || typeof dates !== "object") return null;
  const iso = dates[key];
  return iso ? String(iso) : null;
}

export async function loadChainImportDates() {
  if (cached) return cached;
  if (pending) return pending;

  pending = (async () => {
    try {
      const { data, error } = await supabase
        .from("regular_price_imports")
        .select("chain, imported_at");
      if (error) {
        console.warn("regular_price_imports:", error.message);
        cached = {};
        return cached;
      }
      const map = {};
      for (const row of data || []) {
        const chain = String(row?.chain || "").trim();
        const iso = row?.imported_at ? String(row.imported_at) : "";
        if (chain && iso) map[chain] = iso;
      }
      cached = map;
      return cached;
    } catch (err) {
      console.warn("regular_price_imports:", err?.message || err);
      cached = {};
      return cached;
    } finally {
      pending = null;
    }
  })();

  return pending;
}
