-- 9461_idem_door_proof: the idempotency store doors need a signed 'idempotency' context (door rule).
--
-- WHY. idem_begin, idem_get, idem_finish, idem_release and idem_sweep were executable by the application role with no check in the body: any session
-- could read the stored answer of a key, finish or release another request's key, or sweep the table.
--
-- WHAT THIS CHANGES. Bodies are the current ones plus one guard at the top. The three LANGUAGE sql doors (idem_get, idem_finish, idem_release) become
-- plpgsql with the same result. Refusal is 42501 unless the transaction's signed context (app_begin, 0069) names the job 'idempotency'; IdempotencyService
-- opens it for each call. idem_state stays internal (no grant to the application role). Owners, REVOKE and GRANT stay (CREATE OR REPLACE keeps them).
-- Mirror: db/sql/9461_idem_door_proof.sql (kept identical to prisma/migrations/9461_idem_door_proof/migration.sql).

CREATE OR REPLACE FUNCTION idem_begin(p_id text, p_hash text, p_now bigint, p_ttl_ms bigint, p_stale_ms bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'idempotency') THEN
    RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_id IS NULL OR length(p_id) NOT BETWEEN 10 AND 400 OR p_hash IS NULL OR length(p_hash) <> 64 THEN
    RAISE EXCEPTION 'idem_begin: bad key' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.idempotency_keys WHERE id = p_id AND (at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms));
  INSERT INTO public.idempotency_keys (id, body_hash, at_ms, state) VALUES (p_id, p_hash, p_now, 'pending') ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN RETURN jsonb_build_object('state', 'inserted'); END IF;
  RETURN public.idem_state(p_id, p_hash);
END $$;

CREATE OR REPLACE FUNCTION idem_sweep(p_now bigint, p_ttl_ms bigint, p_stale_ms bigint, p_max integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a int; b int;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'idempotency') THEN
    RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.idempotency_keys WHERE at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.idempotency_keys WHERE id IN (SELECT id FROM public.idempotency_keys WHERE state = 'done' ORDER BY at_ms DESC OFFSET greatest(p_max, 0));
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END $$;

CREATE OR REPLACE FUNCTION idem_get(p_id text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'idempotency') THEN
    RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.idem_state(p_id, p_hash);
END $$;

CREATE OR REPLACE FUNCTION idem_finish(p_id text, p_result jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'idempotency') THEN
    RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.idempotency_keys SET state = 'done', result = p_result WHERE id = p_id AND state = 'pending';
END $$;

CREATE OR REPLACE FUNCTION idem_release(p_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'idempotency') THEN
    RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.idempotency_keys WHERE id = p_id;
END $$;
