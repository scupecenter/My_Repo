-- 12762_jira_dlq_rls (package 18): DLQ on by default after the retry budget, FORCE RLS on
-- every Jira/sync table, report door, settings_registry provider row OFF ar/en (integrations
-- tab). Outcomes emit through automation_event_outbox only (automation_emit_event, dedupe).
-- Mirror: apps/api/prisma/migrations/12762_jira_dlq_rls/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- DLQ default ON: a delivery that exhausts retries dead-letters visibly instead of
-- retrying forever; an admin may still switch it off explicitly in Settings.
UPDATE public.settings_registry
   SET default_value = 'true'::jsonb,
       description = 'Dead-letter a Jira delivery after the retry budget is exhausted; on by default, the failure stays visible on the link either way.'
 WHERE key = 'jira.dead_letter_enabled';

INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('jira.provider', 'jira', 'object', '{"enabled":false}'::jsonb, 'ext_setting_save', '/settings/integrations/external/jira', 'Jira provider (OFF until tested and activated).', 'jira dlq/rls 12762', now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'editor') THEN
    UPDATE public.settings_registry SET editor = jsonb_build_object(
      'control', 'json', 'section', 'integrations', 'tab', 'integrations',
      'label_en', 'Jira', 'label_ar', 'جيرا')
    WHERE key = 'jira.provider';
  END IF;
END $$;

-- FORCE RLS on every table the Jira sync touches (existing policies stay; this
-- closes the owner-bypass gap the audit found outside jira_issues).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['jira_issues','sync_links','sync_events','jira_sync_runs','ext_integration_settings'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.jira_provider_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'jira report: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('rows', jsonb_build_array(jsonb_build_object(
    'provider', 'jira',
    'links', (SELECT count(*) FROM public.sync_links WHERE system = 'jira'),
    'delivered', (SELECT count(*) FROM public.sync_events WHERE system = 'jira' AND status = 'sent'),
    'dlq', (SELECT count(*) FROM public.sync_events WHERE system = 'jira' AND status = 'dead_letter'),
    'conflicts', (SELECT count(*) FROM public.sync_events WHERE system = 'jira' AND status = 'conflict'))));
END $$;

-- Dead-letter visibility emit helper: one dedupe-keyed automation_event_outbox event.
CREATE OR REPLACE FUNCTION public.jira_dead_letter_emit(p_link_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN
    RAISE EXCEPTION 'jira dlq: no signed-in actor or jira_sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.automation_emit_event('jira', 'jira.delivery.dlq',
    jsonb_build_object('provider', 'jira', 'link_id', p_link_id),
    'jira:dlq:' || p_link_id::text);
  RETURN jsonb_build_object('emitted', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['jira_provider_report_json()', 'jira_dead_letter_emit(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
