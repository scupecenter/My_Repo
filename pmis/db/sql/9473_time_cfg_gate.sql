-- 9473_time_cfg_gate (door scan, band 1100-1699): time_cfg() (migration 1452) is a SECURITY DEFINER reader granted to pmis_app and must prove, in its
-- own body, a signed-in person or a signed job. Reader rule: actor OR any signed job. Migration 1452 is applied and is not touched; this file redefines the
-- function on top of it. Anchored: the live definition must still be the 1452 one (exactly one hit of each anchor), otherwise the migration stops instead of
-- overwriting a later change. Owner and grants stay as 1452 set them (CREATE OR REPLACE keeps both).
-- Mirror: apps/api/prisma/migrations/9473_time_cfg_gate/migration.sql (kept byte-identical).
DO $$
DECLARE def text := pg_get_functiondef('public.time_cfg()'::regprocedure);
BEGIN
  IF (length(def) - length(replace(def, 'LANGUAGE sql', ''))) / length('LANGUAGE sql') <> 1
     OR (length(def) - length(replace(def, '''lock_days'', 7)', ''))) / length('''lock_days'', 7)') <> 1 THEN
    RAISE EXCEPTION 'time_cfg: the live definition is not the 1452 one (anchors not found exactly once)';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.time_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', false, 'allow_timer', false, 'billable_flag', false, 'require_note', false, 'max_hours_per_day', 12, 'week_start', 'sat', 'lock_days', 7)
         || coalesce((SELECT value -> 'sections' -> 'time_tracking' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb));
END $$;
