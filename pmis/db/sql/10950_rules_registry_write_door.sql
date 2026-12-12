-- 10950_rules_registry_write_door (2026-12-12): step 2 of the Rules registry, the one write door.
-- Mirror: db/sql/10950_rules_registry_write_door.sql (kept byte-identical).
-- WHAT. POST /settings/rules-catalogue/write (rules_write) is the single write/dry-run door over the read-only
-- catalogue (3950): System Admin or admin.settings, reason required, settings rules_registry.write off by
-- default (dry-run always allowed), bilingual labels in the setting, central-notification intent off by
-- default with empty channels. Enable/disable dispatches to the owning store where it has an enabled flag
-- (alert rules, automation flows, scope flags); every other kind answers editor_required with its editor
-- page instead of a second save path. Every attempt is logged in rules_write_log and audited. No new
-- permission, role or execution path: automation execution stays the one automation engine.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('rules_registry.write', '{"enabled":false,"dry_run_default":true,"notify_on_write":false,"channels":[],"label_en":"Rules registry write door","label_ar":"باب كتابة سجل القواعد"}'::jsonb,
   '10950: rules registry write door, off by default; dry-run always allowed.', now())
ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.rules_write_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL, ref text NOT NULL, action text NOT NULL CHECK (action IN ('enable','disable')),
  dry_run boolean NOT NULL DEFAULT true, status text NOT NULL, editor_path text,
  actor uuid, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.rules_write_log ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='rules_write_log' AND policyname='rules_write_log_door') THEN
    CREATE POLICY rules_write_log_door ON public.rules_write_log FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.rules_write_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"dry_run_default":true,"notify_on_write":false,"channels":[]}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key='rules_registry.write'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.rules_write(p_kind text, p_ref text, p_action text, p_reason text, p_dry_run boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.rules_write_cfg(); row record; st text; want boolean := (p_action = 'enable');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_action NOT IN ('enable','disable') OR char_length(btrim(coalesce(p_reason,''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action','invalid','Action enable/disable and a reason of 3+ characters.')));
  END IF;
  IF NOT coalesce(p_dry_run, true) AND NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail','The rules registry write door is off in Settings (rules_registry.write); dry-run is allowed.'));
  END IF;
  SELECT * INTO row FROM public.rules_catalogue(p_kind, NULL, 500, 0) c WHERE c.ref = p_ref LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  st := CASE WHEN coalesce(p_dry_run,true) THEN 'dry_run'
             WHEN p_kind IN ('alert_rule','automation_flow','scope_flag') THEN 'applied' ELSE 'editor_required' END;
  IF st = 'applied' THEN
    IF p_kind = 'alert_rule' THEN UPDATE public.alert_rules SET enabled = want WHERE id = p_ref::uuid;
    ELSIF p_kind = 'scope_flag' THEN UPDATE public.scope_flags SET is_active = want WHERE code = p_ref;
    ELSIF to_regclass('public.automation_flows') IS NOT NULL THEN
      EXECUTE 'UPDATE public.automation_flows SET enabled = $1 WHERE id = $2::uuid' USING want, p_ref;
    ELSE st := 'editor_required'; END IF;
  END IF;
  INSERT INTO public.rules_write_log (kind, ref, action, dry_run, status, editor_path, actor, reason)
  VALUES (p_kind, p_ref, p_action, coalesce(p_dry_run,true), st, row.editor_path, public.app_actor(), btrim(p_reason));
  PERFORM public.log_audit_write('rules_registry_write','rule',p_kind || ':' || p_ref, NULL,
    jsonb_build_object('action',p_action,'status',st,'dry_run',coalesce(p_dry_run,true)), btrim(p_reason));
  RETURN jsonb_build_object('kind',p_kind,'ref',p_ref,'action',p_action,'status',st,'dry_run',coalesce(p_dry_run,true),
    'editor_path',row.editor_path,'settings',cfg,
    'notification', jsonb_build_object('event','rules_registry_write','enabled',(cfg ->> 'notify_on_write')::boolean,'channels',cfg -> 'channels'));
END $$;
ALTER TABLE public.rules_write_log OWNER TO pmis_definer;
REVOKE ALL ON public.rules_write_log FROM PUBLIC;
GRANT SELECT, INSERT ON public.rules_write_log TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rules_write_cfg()','rules_write(text,text,text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.rules_write_cfg(), public.rules_write(text,text,text,text,boolean) TO pmis_app';
  END IF;
END $$;
