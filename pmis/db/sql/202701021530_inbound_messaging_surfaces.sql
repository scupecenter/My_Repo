-- 202701021530_inbound_messaging_surfaces: package 45 completion in carrier #3887.
-- Central catalog entry (connector-templates inbound_messaging), Connect
-- Mobile surface and Report Center report for the one inbound
-- WhatsApp/Telegram/SMS/SMPP system (999764). Settings stay OFF by default
-- (notifications.inbound, settings_registry declared in 999764; consumers
-- refreshed here to the real mobile/report surfaces), secrets stay sealed
-- write-only, events stay in the one automation_event_outbox.
-- Mirror: apps/api/prisma/migrations/202701021530_inbound_messaging_surfaces/migration.sql
SELECT set_config('app.region_ids', '*', true);

-- Report Center aggregate (admin.settings, repeated in the database).
CREATE OR REPLACE FUNCTION public.inbound_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'messages_total', (SELECT count(*)::int FROM public.inbound_messages),
    'applied_total', (SELECT count(*)::int FROM public.inbound_messages WHERE apply_state = 'applied'),
    'dlq_total', (SELECT count(*)::int FROM public.inbound_messages WHERE apply_state = 'dlq'),
    'unmatched_total', (SELECT count(*)::int FROM public.inbound_messages WHERE apply_state = 'unmatched'),
    'by_channel', COALESCE((SELECT jsonb_object_agg(channel, n) FROM
      (SELECT channel, count(*)::int AS n FROM public.inbound_messages GROUP BY channel) s), '{}'::jsonb),
    'by_command', COALESCE((SELECT jsonb_object_agg(command, n) FROM
      (SELECT command, count(*)::int AS n FROM public.inbound_messages GROUP BY command) s), '{}'::jsonb),
    'by_apply_state', COALESCE((SELECT jsonb_object_agg(apply_state, n) FROM
      (SELECT apply_state, count(*)::int AS n FROM public.inbound_messages GROUP BY apply_state) s), '{}'::jsonb));
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry SET
      consumers = '[{"surface":"web","route":"/settings/security/integrations","en":"Inbound messaging settings","ar":"إعدادات الرسائل الواردة"},{"surface":"mobile","route":"/inbound-messaging","en":"Inbound messaging on mobile","ar":"الرسائل الواردة على الموبايل"},{"surface":"report","route":"/reports/center","en":"Inbound messaging report","ar":"تقرير الرسائل الواردة"}]'::jsonb,
      updated_at = now()
     WHERE key = 'notifications.inbound';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbound_report()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION inbound_report() TO sham_app;
  END IF;
END $$;
