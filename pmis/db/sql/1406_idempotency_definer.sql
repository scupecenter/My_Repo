-- 1406_idempotency_definer: the Idempotency-Key table is reached only through five definer functions, behind row security, and the retention becomes a setting
-- (S-4 / B5 of the security review, 2026-12-01; builds on 1405_idempotency_store).
-- Mirror: db/sql/1406_idempotency_definer.sql (kept identical to prisma/migrations/1406_idempotency_definer/migration.sql).
-- Depends on 1405 (the table), 0402_ops_limits (ops_limits_catalogue()) and 0146 (data_reset_plan()).
--
--   1. idempotency_keys: row security on and forced, one policy for pmis_definer (the owner of the functions below); pmis_app has no right on the table.
--   2. Five functions, SECURITY DEFINER, owned by pmis_definer, EXECUTE revoked from PUBLIC and granted to pmis_app (owner decision 2026-12-01):
--        idem_begin(id, hash, now_ms, ttl_ms, stale_ms)  expires an old row of that id, inserts the first request as 'pending', or says what is there
--        idem_get(id, hash)                              the same answer without inserting (a waiting replay polls it)
--        idem_finish(id, result)                         pending -> done with the JSON result
--        idem_release(id)                                deletes the row (a failed request is not remembered)
--        idem_sweep(now_ms, ttl_ms, stale_ms, max)       expired and stale rows, then all but the newest `max` finished rows; returns the number deleted
--      They read and write only idempotency_keys. No other function, table or permission changes.
--   3. One more limit in the existing Settings > Security > Limits list: idempotency.retention_hours (default 24, 1 to 168), next to idempotency.max_entries.
--      ops_limits_catalogue() is an accumulating function: its stored text gets one more row at its end and is never rebuilt from an old copy.
--   4. Data reset coverage: idempotency_keys is KEEP (transient request state, no site data); data_reset_plan() is patched in place.
-- Idempotent: a second run changes nothing.

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS idempotency_keys_definer ON idempotency_keys;
CREATE POLICY idempotency_keys_definer ON idempotency_keys TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON idempotency_keys FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION idem_state(p_id text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.idempotency_keys%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.idempotency_keys WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('state', 'missing'); END IF;
  RETURN jsonb_build_object('state', r.state, 'same_body', r.body_hash = p_hash, 'result', r.result);
END $$;

CREATE OR REPLACE FUNCTION idem_begin(p_id text, p_hash text, p_now bigint, p_ttl_ms bigint, p_stale_ms bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF p_id IS NULL OR length(p_id) NOT BETWEEN 10 AND 400 OR p_hash IS NULL OR length(p_hash) <> 64 THEN
    RAISE EXCEPTION 'idem_begin: bad key' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.idempotency_keys WHERE id = p_id AND (at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms));
  INSERT INTO public.idempotency_keys (id, body_hash, at_ms, state) VALUES (p_id, p_hash, p_now, 'pending') ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN RETURN jsonb_build_object('state', 'inserted'); END IF;
  RETURN public.idem_state(p_id, p_hash);
END $$;

CREATE OR REPLACE FUNCTION idem_get(p_id text, p_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.idem_state(p_id, p_hash)
$$;

CREATE OR REPLACE FUNCTION idem_finish(p_id text, p_result jsonb) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.idempotency_keys SET state = 'done', result = p_result WHERE id = p_id AND state = 'pending'
$$;

CREATE OR REPLACE FUNCTION idem_release(p_id text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.idempotency_keys WHERE id = p_id
$$;

CREATE OR REPLACE FUNCTION idem_sweep(p_now bigint, p_ttl_ms bigint, p_stale_ms bigint, p_max integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a int; b int;
BEGIN
  DELETE FROM public.idempotency_keys WHERE at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.idempotency_keys WHERE id IN (SELECT id FROM public.idempotency_keys WHERE state = 'done' ORDER BY at_ms DESC OFFSET greatest(p_max, 0));
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['idem_state(text,text)', 'idem_begin(text,text,bigint,bigint,bigint)', 'idem_get(text,text)', 'idem_finish(text,jsonb)', 'idem_release(text)',
                           'idem_sweep(bigint,bigint,bigint,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- the five doors; idem_state is internal to them and has no grant to pmis_app
    GRANT EXECUTE ON FUNCTION idem_begin(text, text, bigint, bigint, bigint), idem_get(text, text), idem_finish(text, jsonb), idem_release(text),
      idem_sweep(bigint, bigint, bigint, integer) TO pmis_app;
  END IF;
END $$;

-- The retention limit joins Settings > Security > Limits.
DO $$
DECLARE
  d text;
  e text := E'),\n    jsonb_build_object(''key'', ''idempotency.retention_hours'', ''group'', ''exports'', ''unit'', ''hours'', ''default'', 24, ''min'', 1, ''max'', 168))';
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('idempotency.retention_hours' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with `))` just before the closing dollar quote, whichever migration added the last entry.
  d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
  IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
  EXECUTE d2;
END $$;

-- Data reset coverage: KEEP, next to auth_pending. data_reset_plan() is patched in place (the 0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''idempotency_keys''' IN def) = 0 THEN
    IF position('''auth_pending'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor auth_pending was not found'; END IF;
    EXECUTE replace(def, '''auth_pending'',', '''auth_pending'', ''idempotency_keys'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.idempotency_keys TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('idempotency_definer_applied', 'workflow', NULL,
        jsonb_build_object('table', 'idempotency_keys', 'doors', jsonb_build_array('idem_begin', 'idem_get', 'idem_finish', 'idem_release', 'idem_sweep'),
          'limit', 'idempotency.retention_hours', 'default', 24, 'setting', 'ops.limits'),
        'S-4 / B5: the Idempotency-Key table is written only through definer functions, and the retention joins Settings > Security > Limits (migration 1406).');
