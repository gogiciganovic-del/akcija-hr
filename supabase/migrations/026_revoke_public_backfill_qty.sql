-- Već primijenjeno na produkciji 29.12.2026.
-- Supabase novim funkcijama sam daje pristup za anon/authenticated.
REVOKE EXECUTE ON FUNCTION public.backfill_regular_prices_qty(jsonb)
  FROM PUBLIC, anon, authenticated;
