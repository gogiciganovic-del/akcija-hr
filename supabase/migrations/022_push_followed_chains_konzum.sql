-- Proširenje praćenja „novi letak“: 7 lanaca (021 + Konzum).
-- Ne mijenja 020 ni 021. Idempotentno: DROP CONSTRAINT IF EXISTS pa ADD.
-- Ne dira upsert_push_subscription / delete_push_subscription.

-- ---------------------------------------------------------------------------
-- 1) CHECK na push_subscriptions.followed_chains
-- ---------------------------------------------------------------------------

ALTER TABLE push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_followed_chains_cap;

ALTER TABLE push_subscriptions
  ADD CONSTRAINT push_subscriptions_followed_chains_cap
  CHECK (cardinality(followed_chains) <= 7);

ALTER TABLE push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_followed_chains_allowed;

ALTER TABLE push_subscriptions
  ADD CONSTRAINT push_subscriptions_followed_chains_allowed
  CHECK (
    followed_chains <@ ARRAY[
      'Eurospin', 'Kaufland', 'Plodine', 'Lidl', 'Spar', 'Studenac', 'Konzum'
    ]::text[]
  );

COMMENT ON COLUMN push_subscriptions.followed_chains IS
  'Lanci koje uređaj prati za „novi letak“ (max 7: Eurospin, Kaufland, Plodine, Lidl, Spar, Studenac, Konzum).';

-- ---------------------------------------------------------------------------
-- 2) RPC: update_push_followed_chains (isti potpis, isti GRANT/REVOKE)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION update_push_followed_chains(
  p_endpoint text,
  p_chains text[] DEFAULT '{}'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chains text[];
  v_allowed constant text[] := ARRAY[
    'Eurospin', 'Kaufland', 'Plodine', 'Lidl', 'Spar', 'Studenac', 'Konzum'
  ];
BEGIN
  IF p_endpoint IS NULL OR length(trim(p_endpoint)) = 0 THEN
    RAISE EXCEPTION 'endpoint required';
  END IF;

  v_chains := COALESCE(p_chains, '{}')::text[];

  IF cardinality(v_chains) > 7 THEN
    RAISE EXCEPTION 'followed_chains max 7';
  END IF;

  IF NOT (v_chains <@ v_allowed) THEN
    RAISE EXCEPTION 'followed_chains allowed: Eurospin, Kaufland, Plodine, Lidl, Spar, Studenac, Konzum';
  END IF;

  UPDATE push_subscriptions
  SET
    followed_chains = v_chains,
    updated_at = now()
  WHERE endpoint = trim(p_endpoint);
END;
$$;

REVOKE ALL ON FUNCTION update_push_followed_chains(text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION update_push_followed_chains(text, text[]) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) CHECK na push_flyer_notifications.chain
-- ---------------------------------------------------------------------------

ALTER TABLE push_flyer_notifications
  DROP CONSTRAINT IF EXISTS push_flyer_notifications_chain_allowed;

ALTER TABLE push_flyer_notifications
  ADD CONSTRAINT push_flyer_notifications_chain_allowed
  CHECK (
    chain = ANY (ARRAY[
      'Eurospin', 'Kaufland', 'Plodine', 'Lidl', 'Spar', 'Studenac', 'Konzum'
    ]::text[])
  );

-- ---------------------------------------------------------------------------
-- ROLLBACK (ne izvršava se; vraća 021 stanje: 6 lanaca, max 6).
-- Prije rollbacka followed_chains i push_flyer_notifications smiju sadržavati
-- samo Eurospin / Kaufland / Plodine / Lidl / Spar / Studenac i najviše 6
-- lanaca po pretplati.
-- ---------------------------------------------------------------------------
-- ALTER TABLE push_subscriptions
--   DROP CONSTRAINT IF EXISTS push_subscriptions_followed_chains_cap;
-- ALTER TABLE push_subscriptions
--   ADD CONSTRAINT push_subscriptions_followed_chains_cap
--   CHECK (cardinality(followed_chains) <= 6);
--
-- ALTER TABLE push_subscriptions
--   DROP CONSTRAINT IF EXISTS push_subscriptions_followed_chains_allowed;
-- ALTER TABLE push_subscriptions
--   ADD CONSTRAINT push_subscriptions_followed_chains_allowed
--   CHECK (
--     followed_chains <@ ARRAY[
--       'Eurospin', 'Kaufland', 'Plodine', 'Lidl', 'Spar', 'Studenac'
--     ]::text[]
--   );
--
-- COMMENT ON COLUMN push_subscriptions.followed_chains IS
--   'Lanci koje uređaj prati za „novi letak“ (max 6: Eurospin, Kaufland, Plodine, Lidl, Spar, Studenac).';
--
-- CREATE OR REPLACE FUNCTION update_push_followed_chains(
--   p_endpoint text,
--   p_chains text[] DEFAULT '{}'
-- )
-- RETURNS void
-- LANGUAGE plpgsql
-- SECURITY DEFINER
-- SET search_path = public
-- AS $$
-- DECLARE
--   v_chains text[];
--   v_allowed constant text[] := ARRAY[
--     'Eurospin', 'Kaufland', 'Plodine', 'Lidl', 'Spar', 'Studenac'
--   ];
-- BEGIN
--   IF p_endpoint IS NULL OR length(trim(p_endpoint)) = 0 THEN
--     RAISE EXCEPTION 'endpoint required';
--   END IF;
--
--   v_chains := COALESCE(p_chains, '{}')::text[];
--
--   IF cardinality(v_chains) > 6 THEN
--     RAISE EXCEPTION 'followed_chains max 6';
--   END IF;
--
--   IF NOT (v_chains <@ v_allowed) THEN
--     RAISE EXCEPTION 'followed_chains allowed: Eurospin, Kaufland, Plodine, Lidl, Spar, Studenac';
--   END IF;
--
--   UPDATE push_subscriptions
--   SET
--     followed_chains = v_chains,
--     updated_at = now()
--   WHERE endpoint = trim(p_endpoint);
-- END;
-- $$;
--
-- REVOKE ALL ON FUNCTION update_push_followed_chains(text, text[]) FROM PUBLIC;
-- GRANT EXECUTE ON FUNCTION update_push_followed_chains(text, text[]) TO anon, authenticated;
--
-- ALTER TABLE push_flyer_notifications
--   DROP CONSTRAINT IF EXISTS push_flyer_notifications_chain_allowed;
-- ALTER TABLE push_flyer_notifications
--   ADD CONSTRAINT push_flyer_notifications_chain_allowed
--   CHECK (
--     chain = ANY (ARRAY[
--       'Eurospin', 'Kaufland', 'Plodine', 'Lidl', 'Spar', 'Studenac'
--     ]::text[])
--   );
