-- 99999986_seal_vault_job_pause (ARC-06, carrier #4051): durable jobs pause
-- with a visible reason while the seal vault is locked instead of using up
-- attempts. durable_job_release returns one claimed job to pending after a
-- delay, decrements the claim's attempt increment and records the reason in
-- last_error. Fencing token required, worker door only. Number 9999997
-- verified free in migration-reservations.md and the #4051/#4414/#4521 trees
-- on 2026-12-28 (9999990 #4521, 9999995 #4414, 9999998 #4525).
-- Mirror: prisma/migrations/99999986_seal_vault_job_pause/migration.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.durable_job_release(
  p_id uuid, p_claim_token uuid, p_reason text, p_delay_seconds integer DEFAULT 300
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.durable_jobs%ROWTYPE;
BEGIN
  PERFORM public.durable_job_require_worker();
  SELECT * INTO r FROM public.durable_jobs
   WHERE id = p_id AND status = 'running' AND claim_token = p_claim_token FOR UPDATE;
  IF r.id IS NULL THEN RETURN jsonb_build_object('applied', false); END IF;
  UPDATE public.durable_jobs SET
    status = 'pending',
    attempts = greatest(attempts - 1, 0),
    run_at = now() + make_interval(secs => least(greatest(coalesce(p_delay_seconds, 300), 30), 86400)),
    last_error = left(coalesce(p_reason, 'paused'), 2000),
    lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
  WHERE id = r.id
  RETURNING run_at INTO r.run_at;
  RETURN jsonb_build_object('applied', true, 'status', 'pending', 'run_at', r.run_at,
                            'attempts', greatest(r.attempts - 1, 0));
END $$;

DO $$
DECLARE f text := 'durable_job_release(uuid,uuid,text,integer)';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('GRANT SELECT, UPDATE ON public.durable_jobs TO sham_definer');
  END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
  END IF;
END $$;
