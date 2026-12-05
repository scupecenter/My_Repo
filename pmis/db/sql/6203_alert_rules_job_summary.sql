-- 6203_alert_rules_job_summary (ML-07): the daily alert-rules job reads how many rules it evaluated, to keep it in the run detail. Additive. No table grant.
-- Mirror: db/sql/6203_alert_rules_job_summary.sql (kept identical to prisma/migrations/6203_alert_rules_job_summary/migration.sql).
--
-- alert_rules_job_summary() returns {rules_enabled, by_kind}: the number of enabled alert rules and the number per kind. It is a narrow reader for one job:
-- it answers only inside a background job context named `alert_rules` with no signed-in person (the signed request context, log_ctx_values()); any other
-- caller gets insufficient_privilege. The job role still has no read on the alert_rules table. Counts only, no rule text, audience or parameter.
CREATE OR REPLACE FUNCTION alert_rules_job_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.log_ctx_values();
BEGIN
  IF public.app_actor() IS NOT NULL OR coalesce(c ->> 'via', '') <> 'job' OR coalesce(c ->> 'job_name', '') <> 'alert_rules' THEN
    RAISE EXCEPTION 'alert_rules_job_summary is for the alert_rules job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'rules_enabled', (SELECT count(*)::int FROM public.alert_rules WHERE enabled),
    'by_kind', coalesce((SELECT jsonb_object_agg(q.kind, q.n) FROM (SELECT kind::text AS kind, count(*)::int AS n FROM public.alert_rules WHERE enabled GROUP BY kind) q), '{}'::jsonb));
END $$;

DO $$
BEGIN
  ALTER FUNCTION alert_rules_job_summary() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_rules_job_summary() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_rules_job_summary() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION alert_rules_job_summary() TO pmis_app;
  END IF;
END $$;
