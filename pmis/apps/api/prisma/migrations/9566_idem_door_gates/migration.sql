-- 9566_idem_door_gates: caller checks on the idempotency doors (moot-rule remainder of the L11 audit).
-- idem_begin / idem_get / idem_finish / idem_release are called per request by idempotency.service.ts as the app
-- role, so they get a reviewed marker like 9428_document_ocr_job_doors. idem_sweep is also reached from that same
-- per-request path (idempotency.service.ts sweeps at most once a minute inside a request), so it gets a marker too:
-- it only deletes expired or excess rows of the table the doors already let the caller write. Bodies are unchanged
-- apart from the added markers; grants and owners are unchanged.
-- Mirror: db/sql/9566_idem_door_gates.sql (kept identical to prisma/migrations/9566_idem_door_gates/migration.sql).

CREATE OR REPLACE FUNCTION idem_begin(p_id text, p_hash text, p_now bigint, p_ttl_ms bigint, p_stale_ms bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- grant-gate: per-request door. The API calls this once per mutation as the app role before doing the work; the
  -- key itself is validated below and the row can only ever hold the caller's own request state.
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
  -- grant-gate: per-request door. Read-only replay lookup for the caller's own key, called by the API as the app role.
  SELECT public.idem_state(p_id, p_hash)
$$;

CREATE OR REPLACE FUNCTION idem_finish(p_id text, p_result jsonb) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: per-request door. Marks the caller's own pending key done after the mutation ran; called by the API as the app role.
  UPDATE public.idempotency_keys SET state = 'done', result = p_result WHERE id = p_id AND state = 'pending'
$$;

CREATE OR REPLACE FUNCTION idem_release(p_id text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: per-request door. Drops the caller's own key when the request failed; called by the API as the app role.
  DELETE FROM public.idempotency_keys WHERE id = p_id
$$;

CREATE OR REPLACE FUNCTION idem_sweep(p_now bigint, p_ttl_ms bigint, p_stale_ms bigint, p_max integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a int; b int;
BEGIN
  -- grant-gate: internal sweep reached from the per-request door path (idempotency.service.ts, at most once a
  -- minute). It only removes expired or excess rows of idempotency_keys, the table the doors already write.
  DELETE FROM public.idempotency_keys WHERE at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.idempotency_keys WHERE id IN (SELECT id FROM public.idempotency_keys WHERE state = 'done' ORDER BY at_ms DESC OFFSET greatest(p_max, 0));
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END $$;
