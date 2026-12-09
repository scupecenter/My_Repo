-- 9514_idem_doors_proof: the four Idempotency-Key doors need the signed idempotency job context (door rule; closure G1 of the security review, 2026-12-09).
--
-- WHY. idem_begin, idem_finish, idem_release and idem_sweep (1406) are executable by the application role with no check in the body: any session could
-- stage, complete, drop or sweep the idempotency rows of any user (a staged replay answer is returned as the response of the real request). Their only
-- caller is IdempotencyService, which talks to the plain client outside the request transaction, so no actor context is on the session: the service now
-- opens a small transaction per call and signs the idempotency job context (applyContext(jobContext('idempotency')), the 9464 pattern). idem_get is a
-- read of the same row the caller just staged and stays open to the role (not part of the finding).
--
-- WHAT THIS CHANGES. One guard at the top of each body; nothing else. idem_finish and idem_release were LANGUAGE sql and become plpgsql with the same
-- single statement (the 9464 pattern). Owners, REVOKE and GRANT stay (CREATE OR REPLACE keeps them): EXECUTE stays with the application role. Refusal is
-- 42501. Each body carries its "-- grant-gate:" marker, so the four function:idem_* lines leave the db-grants baseline.
-- Mirror: db/sql/9514_idem_doors_proof.sql (kept identical to prisma/migrations/9514_idem_doors_proof/migration.sql).

CREATE OR REPLACE FUNCTION public.idem_begin(p_id text, p_hash text, p_now bigint, p_ttl_ms bigint, p_stale_ms bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- grant-gate: the signed idempotency job context is required (IdempotencyService signs it for every call).
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'idempotency' THEN
    RAISE EXCEPTION 'idem_begin: the signed idempotency job context is required' USING ERRCODE = 'insufficient_privilege';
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

CREATE OR REPLACE FUNCTION public.idem_finish(p_id text, p_result jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: the signed idempotency job context is required (IdempotencyService signs it for every call).
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'idempotency' THEN
    RAISE EXCEPTION 'idem_finish: the signed idempotency job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.idempotency_keys SET state = 'done', result = p_result WHERE id = p_id AND state = 'pending';
END $$;

CREATE OR REPLACE FUNCTION public.idem_release(p_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: the signed idempotency job context is required (IdempotencyService signs it for every call).
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'idempotency' THEN
    RAISE EXCEPTION 'idem_release: the signed idempotency job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.idempotency_keys WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION public.idem_sweep(p_now bigint, p_ttl_ms bigint, p_stale_ms bigint, p_max integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a int; b int;
BEGIN
  -- grant-gate: the signed idempotency job context is required (IdempotencyService signs it for every call).
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'idempotency' THEN
    RAISE EXCEPTION 'idem_sweep: the signed idempotency job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.idempotency_keys WHERE at_ms <= p_now - p_ttl_ms OR (state = 'pending' AND at_ms <= p_now - p_stale_ms);
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM public.idempotency_keys WHERE id IN (SELECT id FROM public.idempotency_keys WHERE state = 'done' ORDER BY at_ms DESC OFFSET greatest(p_max, 0));
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END $$;
