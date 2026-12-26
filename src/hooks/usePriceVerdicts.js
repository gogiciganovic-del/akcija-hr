import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

/** UUID / product_id i prekratki kodovi nisu EAN. */
export function isPriceVerdictBarcode(barcode) {
  const code = String(barcode || "").trim();
  if (!code) return false;
  if (code.includes("-")) return false;
  if (code.length < 8) return false;
  return true;
}

/**
 * Jedan upit price_history za barkod; retci grupirani po lancu.
 * @param {string|null|undefined} barcode
 */
export function usePriceVerdicts(barcode) {
  const [byChain, setByChain] = useState({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const code = String(barcode || "").trim();
    if (!isPriceVerdictBarcode(code)) {
      setByChain({});
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);

    async function fetchRows() {
      const { data, error } = await supabase
        .from("price_history")
        .select("chain, old_price, new_price, detected_at")
        .eq("barcode", code)
        .order("detected_at", { ascending: false })
        .limit(300);

      if (cancelled) return;
      if (error) {
        console.warn("price_history verdict fetch:", error.message);
        setByChain({});
        setLoading(false);
        return;
      }

      const grouped = {};
      for (const row of data || []) {
        const chain = String(row?.chain || "").trim();
        if (!chain) continue;
        if (!grouped[chain]) grouped[chain] = [];
        grouped[chain].push(row);
      }
      setByChain(grouped);
      setLoading(false);
    }

    fetchRows();
    return () => {
      cancelled = true;
    };
  }, [barcode]);

  return { byChain, loading };
}
