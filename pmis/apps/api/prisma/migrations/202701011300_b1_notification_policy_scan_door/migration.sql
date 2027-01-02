-- 202701011300_b1_notification_policy_scan_door (B1): methodology_linkage_scan
-- raised a bare 'not allowed' inside the notification_policy job on main
-- 55ec7659. Its guard refused only a non-admin actor with no job_name and
-- let any no-actor / any-job caller through. The door is now explicit,
-- like share_link_tick / notif_quiet_tick: the signed notification_policy
-- job, or an actor holding settings/edit (the manual admin door). The
-- refusal names itself so a job_runs row is self-identifying.
-- Mirror: db/sql/202701011300_b1_notification_policy_scan_door.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regprocedure('public.methodology_linkage_scan_core_b1(timestamptz)') IS NULL THEN
    ALTER FUNCTION public.methodology_linkage_scan(timestamptz)
      RENAME TO methodology_linkage_scan_core_b1;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.methodology_linkage_scan_core_b1(timestamptz)
  FROM PUBLIC, sham_app, pmis_app;

CREATE OR REPLACE FUNCTION public.methodology_linkage_scan(p_now timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'notification_policy'
     AND NOT (public.app_actor() IS NOT NULL AND public.app_can('settings', 'edit')) THEN
    RAISE EXCEPTION 'methodology_linkage_scan: signed notification_policy job or settings/edit actor required (job_name=%, actor=%)',
      coalesce(public.app_ctx_get('job_name'), ''), coalesce(public.app_actor()::text, '')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.methodology_linkage_scan_core_b1(p_now);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_linkage_scan(timestamptz) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_linkage_scan(timestamptz) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_linkage_scan(timestamptz) TO pmis_app;
  END IF;
END $$;
