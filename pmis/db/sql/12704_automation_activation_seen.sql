-- 12704_automation_activation_seen: durable nightly claim + connector seen.
-- Mirror: db/sql/12704_automation_activation_seen.sql (kept byte-identical).
-- Additive only. The nightly reconciliation claim moves from process memory
-- to automation_suite_settings.last_nightly_key, claimed atomically, so a
-- service restart inside the same hour never repeats the run.
-- pmo_connector_seen refreshes pmo_connectors.last_seen_at for a connector
-- that just proved healthy, so the Control Tower never calls it stale.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.automation_suite_settings
  ADD COLUMN IF NOT EXISTS last_nightly_key text;

CREATE OR REPLACE FUNCTION public.auto_suite_nightly_claim(p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE claimed boolean;
BEGIN
  -- grant-gate: internal scheduler claim; only the signed automation_suite job or an admin.settings editor may claim.
  IF public.app_actor() IS NOT NULL AND NOT public.app_actor_is_admin('admin.settings', 'edit')
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  UPDATE public.automation_suite_settings
     SET last_nightly_key = p_key
   WHERE id = 1 AND last_nightly_key IS DISTINCT FROM p_key;
  claimed := FOUND;
  RETURN jsonb_build_object('claimed', claimed, 'nightly_key', p_key);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_connector_seen(p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE touched boolean;
BEGIN
  -- grant-gate: internal seen touch from a proven-healthy connector test/probe; admin or job actor only.
  IF public.app_actor() IS NOT NULL AND NOT public.app_actor_is_admin('admin.settings', 'edit')
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  PERFORM public.pmo_connectors_seed();
  UPDATE public.pmo_connectors
     SET last_seen_at = now(), updated_at = now()
   WHERE key = p_key;
  touched := FOUND;
  RETURN jsonb_build_object('key', p_key, 'seen', touched);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['auto_suite_nightly_claim(text)', 'pmo_connector_seen(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
