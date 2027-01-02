-- 202701020600_b1_methodology_effective_config_door_reassert (B1): the
-- door completed by 202701012300 must also win on an upgrade path where
-- 202701011210 (the signed-job-only door, merged in parallel) is applied
-- after 202701012300 and would otherwise overwrite the wrapper, losing
-- the settings/edit manual path and the self-identifying refusal. This
-- stamp re-asserts exactly the 202701012300 wrapper and its EXECUTE
-- posture; the guardless core body is unchanged. Idempotent.
-- Mirror: db/sql/202701020600_b1_methodology_effective_config_door_reassert.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.methodology_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'notification_policy'
     AND NOT (public.app_actor() IS NOT NULL
              AND (public.app_assignment_project_visible(
                     p_project_id, 'dashboard', 'view')
                   OR public.app_can('settings', 'edit'))) THEN
    RAISE EXCEPTION 'methodology_effective_config: signed notification_policy job, dashboard/view actor or settings/edit actor required (job_name=%, actor=%)',
      coalesce(public.app_ctx_get('job_name'), ''),
      coalesce(public.app_actor()::text, '')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.methodology_effective_config_core_b1(p_project_id);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_effective_config(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_effective_config(uuid)
      TO sham_app;
    REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
      FROM sham_app;
    REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_effective_config(uuid)
      TO pmis_app;
    REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
      FROM pmis_app;
    REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM pmis_app;
  END IF;
END $$;
