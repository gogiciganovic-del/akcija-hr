-- Zadnji uspješan uvoz cjenika po lancu + upsert redovnih cijena samo kad se red promijeni.
-- Tjedni touch (p_touch) ponovno upisuje sve retke lanca, kao dosadašnji tjedni uvoz.
-- Ne pokreće se iz ovog repoa automatski. Idempotentno.

CREATE TABLE IF NOT EXISTS regular_price_imports (
  chain text PRIMARY KEY,
  imported_at timestamptz NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  touched_at timestamptz
);

ALTER TABLE regular_price_imports
  ADD COLUMN IF NOT EXISTS touched_at timestamptz;

ALTER TABLE regular_price_imports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "regular_price_imports_select_public" ON regular_price_imports;
CREATE POLICY "regular_price_imports_select_public"
  ON regular_price_imports
  FOR SELECT TO anon, authenticated
  USING (true);

GRANT SELECT ON regular_price_imports TO anon, authenticated;

DROP FUNCTION IF EXISTS public.upsert_regular_prices(jsonb);

CREATE OR REPLACE FUNCTION public.upsert_regular_prices(
  rows jsonb,
  p_touch boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  IF rows IS NULL OR jsonb_typeof(rows) <> 'array' THEN
    RETURN 0;
  END IF;

  INSERT INTO regular_prices (
    chain,
    barcode,
    product_id,
    name,
    brand,
    category,
    unit,
    quantity,
    price,
    special_price,
    unit_price,
    quantity_value,
    quantity_unit,
    product_type,
    updated_at
  )
  SELECT
    r.chain,
    r.barcode,
    r.product_id,
    r.name,
    r.brand,
    r.category,
    r.unit,
    r.quantity,
    r.price,
    r.special_price,
    r.unit_price,
    r.quantity_value,
    r.quantity_unit,
    r.product_type,
    COALESCE(r.updated_at, now())
  FROM jsonb_to_recordset(rows) AS r(
    chain text,
    barcode text,
    product_id text,
    name text,
    brand text,
    category text,
    unit text,
    quantity text,
    price numeric,
    special_price numeric,
    unit_price numeric,
    quantity_value numeric,
    quantity_unit text,
    product_type text,
    updated_at timestamptz
  )
  ON CONFLICT (chain, barcode) DO UPDATE SET
    product_id = EXCLUDED.product_id,
    name = EXCLUDED.name,
    brand = EXCLUDED.brand,
    category = EXCLUDED.category,
    unit = EXCLUDED.unit,
    quantity = EXCLUDED.quantity,
    price = EXCLUDED.price,
    special_price = EXCLUDED.special_price,
    unit_price = EXCLUDED.unit_price,
    quantity_value = EXCLUDED.quantity_value,
    quantity_unit = EXCLUDED.quantity_unit,
    product_type = EXCLUDED.product_type,
    updated_at = EXCLUDED.updated_at
  WHERE p_touch OR (
    regular_prices.chain,
    regular_prices.barcode,
    regular_prices.product_id,
    regular_prices.name,
    regular_prices.brand,
    regular_prices.category,
    regular_prices.unit,
    regular_prices.quantity,
    regular_prices.price,
    regular_prices.special_price,
    regular_prices.unit_price,
    regular_prices.quantity_value,
    regular_prices.quantity_unit,
    regular_prices.product_type
  ) IS DISTINCT FROM (
    EXCLUDED.chain,
    EXCLUDED.barcode,
    EXCLUDED.product_id,
    EXCLUDED.name,
    EXCLUDED.brand,
    EXCLUDED.category,
    EXCLUDED.unit,
    EXCLUDED.quantity,
    EXCLUDED.price,
    EXCLUDED.special_price,
    EXCLUDED.unit_price,
    EXCLUDED.quantity_value,
    EXCLUDED.quantity_unit,
    EXCLUDED.product_type
  );

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.upsert_regular_prices(jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_regular_prices(jsonb, boolean) TO service_role;

-- ROLLBACK (ne izvršava se)
-- REVOKE EXECUTE ON FUNCTION public.upsert_regular_prices(jsonb, boolean) FROM service_role;
-- DROP FUNCTION IF EXISTS public.upsert_regular_prices(jsonb, boolean);
-- DROP POLICY IF EXISTS "regular_price_imports_select_public" ON regular_price_imports;
-- DROP TABLE IF EXISTS regular_price_imports;
