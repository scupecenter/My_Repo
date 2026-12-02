-- 3925_jobs_overview (U-06, one jobs read model): jobs_overview(kinds, limit, all) lists background jobs from every job table in one shape.
-- Mirror: db/sql/3925_jobs_overview.sql (kept byte-identical).
--
-- Sources and who sees them (the function is SECURITY DEFINER because import_batch_jobs, mi_apply_jobs, job_runs, log_integrity_runs and
-- data_reset_requests are definer-only; the gates below are written in the WHERE clauses and are the only access rule):
--   * own jobs (always): document_export_jobs (requested_by), import_batch_jobs (actor_id), mi_apply_jobs (actor_id);
--   * with p_all = true, only for log_can_read_ops() (System Admin or admin.system_log view, the gate the log screens already use): every person's
--     jobs of those three, plus job_runs, log_integrity_runs (requested_by) and data_reset_requests (id, status and times only: no reason, backup
--     or result is returned).
--   * p_all = true for anyone else is ignored (own jobs only), never an error.
-- Status words, one set: queued, running, done, failed, cancelled, expired. Read only. alert_rule_runs and dash_snapshot_runs are tick logs, not jobs,
-- and stay out.
-- Additive. No table, RLS or permission key (admin.system_log already exists). EXECUTE only.
SELECT set_config('app.region_ids', '*', true);

DROP FUNCTION IF EXISTS jobs_overview(text[], integer);
CREATE OR REPLACE FUNCTION jobs_overview(p_kinds text[] DEFAULT NULL, p_limit integer DEFAULT 50, p_all boolean DEFAULT false)
RETURNS TABLE (kind text, id uuid, status text, progress numeric, created_at timestamptz, finished_at timestamptz, expires_at timestamptz, error text, label text, owner_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); all_ok boolean;
BEGIN
  IF actor IS NULL THEN RETURN; END IF;
  all_ok := coalesce(p_all, false) AND public.log_can_read_ops();
  RETURN QUERY
  SELECT u.* FROM (
    SELECT coalesce(j.scope ->> 'kind', 'export')::text AS kind, j.id,
           (CASE WHEN j.status = 'done' AND j.expires_at IS NOT NULL AND j.expires_at <= now() THEN 'expired' ELSE j.status END)::text AS status,
           j.progress::numeric AS progress, j.created_at, j.finished_at, j.expires_at, j.error, NULL::text AS label, j.requested_by AS owner_id
    FROM public.document_export_jobs j WHERE (j.requested_by = actor OR all_ok) AND j.purged_at IS NULL
    UNION ALL
    SELECT ('import_' || j.kind)::text, j.id, j.state::text,
           (CASE WHEN j.state = 'done' THEN 1 WHEN j.rows_total > 0 THEN least(1, j.rows_done::numeric / j.rows_total) ELSE 0 END)::numeric,
           j.created_at, j.finished_at, NULL::timestamptz, j.error, NULL::text, j.actor_id
    FROM public.import_batch_jobs j WHERE j.actor_id = actor OR all_ok
    UNION ALL
    SELECT 'master_import_apply'::text, j.id, j.state::text, (CASE WHEN j.state = 'done' THEN 1 ELSE 0 END)::numeric,
           j.created_at, j.finished_at, NULL::timestamptz, j.error, NULL::text, j.actor_id
    FROM public.mi_apply_jobs j WHERE j.actor_id = actor OR all_ok
    UNION ALL
    SELECT 'job_run'::text, r.id,
           (CASE r.outcome WHEN 'ok' THEN 'done' WHEN 'skipped' THEN 'cancelled' ELSE r.outcome END)::text,
           (CASE WHEN r.outcome = 'running' THEN 0 ELSE 1 END)::numeric, r.started_at, r.finished_at, NULL::timestamptz, r.error, r.name::text, NULL::uuid
    FROM public.job_runs r WHERE all_ok
    UNION ALL
    SELECT 'log_integrity'::text, x.id,
           (CASE x.status WHEN 'ok' THEN 'done' WHEN 'running' THEN 'running' ELSE 'failed' END)::text,
           (CASE WHEN x.status = 'running' THEN 0 ELSE 1 END)::numeric, x.started_at, x.finished_at, NULL::timestamptz, x.error, x.log::text, x.requested_by
    FROM public.log_integrity_runs x WHERE all_ok
    UNION ALL
    SELECT 'data_reset'::text, d.id,
           (CASE d.status WHEN 'requested' THEN 'queued' WHEN 'approved' THEN 'queued' WHEN 'running' THEN 'running' WHEN 'files_pending' THEN 'running'
                          WHEN 'completed' THEN 'done' WHEN 'cancelled' THEN 'cancelled' WHEN 'expired' THEN 'expired' ELSE 'failed' END)::text,
           (CASE WHEN d.status = 'completed' THEN 1 ELSE 0 END)::numeric, d.requested_at, d.finished_at, d.expires_at, NULL::text, NULL::text, d.requested_by
    FROM public.data_reset_requests d WHERE all_ok
  ) u
  WHERE p_kinds IS NULL OR u.kind = ANY (p_kinds)
  ORDER BY u.created_at DESC, u.id DESC
  LIMIT greatest(1, least(coalesce(p_limit, 50), 200));
END $$;

DO $$
BEGIN
  ALTER FUNCTION jobs_overview(text[], integer, boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION jobs_overview(text[], integer, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION jobs_overview(text[], integer, boolean) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION jobs_overview(text[], integer, boolean) TO pmis_app;
  END IF;
END $$;

-- U-06: the menu entry of the Jobs screen (/my-jobs), work heading. A catalogue row only: no permission key, every signed-in user sees it.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('my_jobs', 'work', 268, '3925')
ON CONFLICT (key) DO NOTHING;
