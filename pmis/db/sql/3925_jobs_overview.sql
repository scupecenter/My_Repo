-- 3925_jobs_overview (U-06 step a, one jobs read model): jobs_overview(kinds, limit) lists the caller's own background jobs in one shape.
-- Mirror: db/sql/3925_jobs_overview.sql (kept byte-identical).
--
-- Step a covers document_export_jobs only: zip, audit, security, master and media exports, five kinds that each had their own list. The function is
-- SECURITY INVOKER, so the table's own row-level policy (owner or System Admin) still applies; it also filters on requested_by = app_actor(), so an
-- admin sees only their own jobs here, like the Master export list today. Status words: queued, running, done, failed, expired (a done file past
-- expires_at). Read only. Not covered here: import batch jobs, master import apply jobs, job_runs and integrity runs (their tables are definer-only; a
-- door for them is a separate access decision).
-- Additive. No table, RLS or permission key. EXECUTE only.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION jobs_overview(p_kinds text[] DEFAULT NULL, p_limit integer DEFAULT 50)
RETURNS TABLE (kind text, id uuid, status text, progress numeric, created_at timestamptz, finished_at timestamptz, expires_at timestamptz, error text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(j.scope ->> 'kind', 'export'),
         j.id,
         CASE WHEN j.status = 'done' AND j.expires_at IS NOT NULL AND j.expires_at <= now() THEN 'expired' ELSE j.status END,
         j.progress, j.created_at, j.finished_at, j.expires_at, j.error
  FROM public.document_export_jobs j
  WHERE j.requested_by = public.app_actor() AND j.purged_at IS NULL
    AND (p_kinds IS NULL OR coalesce(j.scope ->> 'kind', 'export') = ANY (p_kinds))
  ORDER BY j.created_at DESC, j.id DESC
  LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
$$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION jobs_overview(text[], integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION jobs_overview(text[], integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION jobs_overview(text[], integer) TO pmis_app;
  END IF;
END $$;
