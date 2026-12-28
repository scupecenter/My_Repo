-- 999604_readiness_switches_consumers: SET-06 master switches + SET-12 consumers + SET-07 readiness.
-- Mirror: apps/api/prisma/migrations/999604_readiness_switches_consumers/migration.sql (byte-identical).
-- integration_switch_allowed is the one switch reader (jobs on by default for new installations);
-- readiness_json merges Day-0 verification with the switch states in one list.
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('integrations.switches', '{"smtp":false,"web_push":false,"jobs":true}'::jsonb,
  'Master switches for mail sending, web push and background jobs (999604).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION integration_switch_allowed(p_name text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF p_name NOT IN ('smtp','web_push','jobs') THEN RETURN false; END IF;
  v := public.settings_effective('integrations.switches', NULL, NULL, NULL);
  RETURN coalesce((v ->> p_name)::boolean, p_name = 'jobs');
END $$;

CREATE OR REPLACE FUNCTION readiness_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('items', jsonb_build_array(
    jsonb_build_object('key','license','state', public.day0_step_verify('license') ->> 'state',
      'detail', public.day0_step_verify('license') ->> 'detail', 'link','/admin/settings/data/sales'),
    jsonb_build_object('key','backup','state', public.day0_step_verify('backup') ->> 'state',
      'detail', public.day0_step_verify('backup') ->> 'detail', 'link','/admin/settings/client-setup/checklist'),
    jsonb_build_object('key','mfa','state', public.day0_step_verify('mfa') ->> 'state',
      'detail', public.day0_step_verify('mfa') ->> 'detail', 'link','/admin/settings/security'),
    jsonb_build_object('key','identity','state', public.day0_step_verify('identity') ->> 'state',
      'detail', public.day0_step_verify('identity') ->> 'detail', 'link','/admin/settings/identity'),
    jsonb_build_object('key','domain','state', public.day0_step_verify('domain') ->> 'state',
      'detail', public.day0_step_verify('domain') ->> 'detail', 'link','/admin/settings/client-setup/checklist'),
    jsonb_build_object('key','mail_sending',
      'state', CASE WHEN public.integration_switch_allowed('smtp') THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN public.integration_switch_allowed('smtp') THEN 'Mail sending is on.'
                     ELSE 'Mail sending switch is off; queued mail does not leave.' END,
      'link','/admin/settings/data/schedules'),
    jsonb_build_object('key','web_push',
      'state', CASE WHEN public.integration_switch_allowed('web_push') THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN public.integration_switch_allowed('web_push') THEN 'Web push is on.'
                     ELSE 'Web push switch is off.' END,
      'link','/admin/settings/data/schedules'),
    jsonb_build_object('key','background_jobs',
      'state', CASE WHEN public.integration_switch_allowed('jobs') THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN public.integration_switch_allowed('jobs') THEN 'Background jobs are on.'
                     ELSE 'Background jobs switch is off; daily jobs do not run.' END,
      'link','/admin/settings/data/schedules'),
    jsonb_build_object('key','connectors','state', public.day0_step_verify('connectors') ->> 'state',
      'detail', public.day0_step_verify('connectors') ->> 'detail', 'link','/admin/settings/security/integrations')
  ));
END $$;

-- Start-checklist counts: mail_outbox and the installation backup tables are
-- closed to direct app reads (app_grants), so the checklist counts through
-- this definer door instead of counting the tables itself (42501 -> 403).
CREATE OR REPLACE FUNCTION start_checklist_counts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL
     OR NOT (public.app_actor_is_admin('settings', 'view')
             OR public.app_actor_is_admin('settings', 'edit')
             OR public.app_actor_is_admin('admin.settings', 'view')
             OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'start checklist: settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'mail_queued', (SELECT count(*)::int FROM public.mail_outbox WHERE status::text IN ('queued','pending')),
    'backups_ok', (SELECT count(*)::int FROM public.installation_backups WHERE status = 'ok'),
    'restore_drills_ok', (SELECT count(*)::int FROM public.installation_restores WHERE kind = 'drill' AND status = 'ok'));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  -- The counts door runs as the definer role: the backup tables' RLS policy
  -- and grants name pmis_definer (9963), not the migration role.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'ALTER FUNCTION public.start_checklist_counts_json() OWNER TO pmis_definer';
  END IF;
  FOREACH f IN ARRAY ARRAY['integration_switch_allowed(text)','readiness_json()','start_checklist_counts_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('readiness_switches_applied', 'workflow', NULL, jsonb_build_object('migration', 999604),
        'Integration master switches and merged readiness list (migration 999604).');
