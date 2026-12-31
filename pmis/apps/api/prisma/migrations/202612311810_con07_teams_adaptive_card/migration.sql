-- 202612311810_con07_teams_adaptive_card (CON-07): Teams cards are Adaptive
-- Cards in the Workflows message envelope; the retired Office 365 connector
-- MessageCard format is off and a *.webhook.office.com URL is warned about.
-- The Teams kind itself stays OFF until an admin saves a Workflows webhook
-- URL in Settings and activates it. Mirror: db/sql/202612311810_con07_teams_adaptive_card.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

DO $$ BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings (key,value,description,updated_at) VALUES
  ('integrations.teams_card','{"enabled":false,"format":"adaptive_card","legacy_message_card_enabled":false,"warn_retired_host":true,"retired_host_suffix":".webhook.office.com"}'::jsonb,'Teams webhook card format. Adaptive Card only; the retired Office 365 connector MessageCard format is off. Set from Settings > Security > Integrations > Teams.',now())
  ON CONFLICT (key) DO NOTHING;
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings_registry (key,group_name,kind,default_value,owner_door,screen,description,source,updated_at,scopes,validation,editor,audit_policy,consumers) VALUES
  ('integrations.teams_card','integrations','object','{"enabled":false,"format":"adaptive_card","legacy_message_card_enabled":false}'::jsonb,'admin_save_setting','/admin/settings/security/integrations','Teams webhook card format (Adaptive Card; legacy MessageCard off)','con-07 registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"object","section":"security","label_en":"Teams card format","label_ar":"تنسيق بطاقة Teams"}'::jsonb,'{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,'[{"surface":"api","route":"/settings/integrations/external/teams/card-format","en":"Teams card format","ar":"تنسيق بطاقة Teams"}]'::jsonb)
  ON CONFLICT (key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.teams_card_format_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin read of the Teams card format facts; no secret.
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.teams_card';
  RETURN jsonb_build_object(
    'format', coalesce(v ->> 'format', 'adaptive_card'),
    'legacy_message_card_enabled', coalesce((v ->> 'legacy_message_card_enabled')::boolean, false),
    'warn_retired_host', coalesce((v ->> 'warn_retired_host')::boolean, true),
    'retired_host_suffix', coalesce(v ->> 'retired_host_suffix', '.webhook.office.com'),
    'workflows_hosts', jsonb_build_array('*.logic.azure.com', '*.environment.api.powerplatform.com'));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['teams_card_format_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
