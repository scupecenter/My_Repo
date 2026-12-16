-- 9566_idem_door_gates: caller checks on the idempotency doors (moot-rule remainder of the L11 audit).
-- idem_begin / idem_get / idem_finish / idem_release are called per request by idempotency.service.ts as the app
-- role, so they get a reviewed marker like 9428_document_ocr_job_doors. idem_sweep is also reached from that same
-- per-request path (idempotency.service.ts sweeps at most once a minute inside a request), so it gets a marker too:
-- it only deletes expired or excess rows of the table the doors already let the caller write. Grants and owners are unchanged.
-- COMPATIBILITY WITH 9461 (PR #3653, idempotency job context): 9566 sorts after 9461, so this later definition is the one
-- a fresh database ends with. It therefore carries BOTH the grant-gate markers and the 9461 signed-context guard
-- (app_ctx_get('job_name') = 'idempotency', opened by IdempotencyService for every door call); a markers-only body here
-- would silently strip that guard. The three LANGUAGE sql doors become plpgsql so they can raise, as in 9461.
-- MERGE ORDER: merge #3653 (9461 + the service opening the signed context) BEFORE this PR; merging 9566 first would
-- refuse every door call until the service change lands.
-- Mirror: db/sql/9566_idem_door_gates.sql (kept identical to prisma/migrations/9566_idem_door_gates/migration.sql).

CREATE OR REPLACE FUNCTION idem_begin(p_id text, p_hash text, p_now bigint, p_ttl_ms bigint, p_stale_ms bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- grant-gate: per-request door. The API calls this once per mutation as the app role before doing the work; the
  -- key itself is validated below and the row can only ever hold the caller's own request state.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'idempotency' THEN RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege'; END IF;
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
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: per-request door. Read-only replay lookup for the caller's own key, called by the API as the app role,
  -- inside the signed 'idempotency' job context (9461).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'idempotency' THEN RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.idem_state(p_id, p_hash);
END $$;

CREATE OR REPLACE FUNCTION idem_finish(p_id text, p_result jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: per-request door. Marks the caller's own pending key done after the mutation ran; called by the API as the app role,
  -- inside the signed 'idempotency' job context (9461).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'idempotency' THEN RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.idempotency_keys SET state = 'done', result = p_result WHERE id = p_id AND state = 'pending';
END $$;

CREATE OR REPLACE FUNCTION idem_release(p_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: per-request door. Drops the caller's own key when the request failed; called by the API as the app role,
  -- inside the signed 'idempotency' job context (9461).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'idempotency' THEN RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.idempotency_keys WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION idem_sweep(p_now bigint, p_ttl_ms bigint, p_stale_ms bigint, p_max integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a int; b int;
BEGIN
  -- grant-gate: internal sweep reached from the per-request door path (idempotency.service.ts, at most once a
  -- minute). It only removes expired or excess rows of idempotency_keys, the table the doors already write.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'idempotency' THEN RAISE EXCEPTION 'idempotency store: the signed idempotency context is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.idempotency_keys WHERE at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.idempotency_keys WHERE id IN (SELECT id FROM public.idempotency_keys WHERE state = 'done' ORDER BY at_ms DESC OFFSET greatest(p_max, 0));
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END $$;
