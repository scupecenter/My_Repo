-- 202701021256_itsm_surfaces: package 54 completion in carrier #4516.
-- Connect Mobile surface, Report Center report and the literal
-- settings_registry declaration (OFF by default) for the ServiceNow/Zendesk
-- connections in the central integration framework (999696). The connection,
-- sealed secret, fingerprint test gate, field mapping/conflict policy,
-- pagination and full delete stay the framework's; events stay in the one
-- automation_event_outbox.
-- Mirror: apps/api/prisma/migrations/202701021256_itsm_surfaces/migration.sql
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.itsm_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  -- The link lives on the support ticket itself (999696): every counted
  -- row is a linked local ticket, by provider and by ticket state.
  RETURN jsonb_build_object(
    'links_total', (SELECT count(*)::int FROM public.support_tickets
                     WHERE itsm_provider IS NOT NULL),
    'by_provider', COALESCE((SELECT jsonb_object_agg(itsm_provider, n) FROM
      (SELECT itsm_provider, count(*)::int AS n FROM public.support_tickets
        WHERE itsm_provider IS NOT NULL GROUP BY itsm_provider) s), '{}'::jsonb),
    'by_state', COALESCE((SELECT jsonb_object_agg(state, n) FROM
      (SELECT state, count(*)::int AS n FROM public.support_tickets
        WHERE itsm_provider IS NOT NULL GROUP BY state) s), '{}'::jsonb));
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('integrations.itsm', 'integrations', 'object',
       '{"enabled":false,"provider":null,"direction":"two_way","conflict_policy":"manual","sync_interval_minutes":15,"page_size":100}'::jsonb,
       'intfw_connection_save', '/settings/security/integrations',
       'ServiceNow/Zendesk ticket sync (999830): native ticket APIs in the central integration framework, field mapping with custom fields, conflict policy, full pagination; sealed secret, off by default, enabling and every use require a fingerprint-matched native test.',
       'itsm surfaces (999830)', now(), ARRAY['global'],
       '{"required_keys":["enabled","direction","conflict_policy"]}'::jsonb,
       '{"control":"json","section":"integrations/itsm","label_en":"ServiceNow / Zendesk ticket sync","label_ar":"مزامنة تذاكر ServiceNow وZendesk","order":830}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/security/integrations","en":"ITSM connection settings","ar":"إعدادات اتصال ITSM"},{"surface":"mobile","route":"/itsm","en":"ITSM sync on mobile","ar":"مزامنة ITSM على الموبايل"},{"surface":"report","route":"/reports/center","en":"ITSM ticket sync report","ar":"تقرير مزامنة تذاكر ITSM"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
      default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
      description = EXCLUDED.description, source = EXCLUDED.source, scopes = EXCLUDED.scopes,
      validation = EXCLUDED.validation, editor = EXCLUDED.editor, audit_policy = EXCLUDED.audit_policy,
      consumers = EXCLUDED.consumers, updated_at = now();
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['itsm_report()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION itsm_report() TO sham_app;
  END IF;
END $$;
