-- 99974_day0_sector_blueprints: Day-0 onboarding wizard + sector automation blueprints
-- (contract 0.15.99974). Additive. Mirror: apps/api/prisma/migrations/99974_day0_sector_blueprints/migration.sql
-- (byte-identical). 99974 sorts before 99979 (connector activation, #4320) and after every door this
-- migration reads (9962 setup steps, 9991 Connect framework, 10870 import/checklist, 12311 positions,
-- 4297 automation flows, 9639 settings registry) and before the 9998 definer patch, which stays final.
--
-- DAY-0 WIZARD. The guided setup of 9962 (domain, branding, identity, mfa, license, backup) gains the
-- four steps a Day-0 admin actually walks: positions (positions + permission profiles + assignments,
-- 12311), connectors (Connect framework connections with their recorded connection tests, 9991),
-- initial_data (migration/import runs + commercial checklist, 10870) and activation (the final gate).
-- One resumable state (installation_setup_steps), live verification computed from the system itself,
-- every record/complete audited with a reason, screen-only: identity/white-label, positions and
-- permissions, connectors and connection tests, initial data and activation are all done from their
-- existing settings screens, linked from the wizard. No code and no manual .env at activation time.
-- Settings client.day0_wizard (enabled by default so a fresh install sees it; an admin can turn it
-- off): show_banner, require_positions, require_connectors, require_initial_data, allow_skip_optional,
-- require_reason. The four 9962 required steps stay required; license and backup stay optional.
--
-- SECTOR BLUEPRINTS. Ready-made automation packs (telecom first, then general sectors) defined in the
-- API catalogue; applying one creates ordinary automation flows (4297) through
-- admin_automation_flow_save in one audited door, so rules/loops/escalation/report digests keep the
-- one engine, preview, fire journal and audit. Preview validates every trigger/action and code
-- collision and writes nothing. An applied instance can be enabled, disabled and deleted (its flows
-- go with it), each audited with a reason and an If-Match version. No programme layer is forced:
-- register rules bind to a register the admin picks, scheduled/weekly rules bind to none.
-- Settings automation.sector_blueprints (OFF by default): enabled, require_preview,
-- allow_register_rules, max_instances, default_enabled_on_apply, allow_delete.
-- No new permission key or role: admin.settings view/edit everywhere, as the screens they extend.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('client.day0_wizard',
   '{"enabled": true, "show_banner": true, "require_positions": true, "require_connectors": false, "require_initial_data": false, "allow_skip_optional": true, "require_reason": true}'::jsonb,
   '99974: Day-0 onboarding wizard (Settings > Client Setup > Day-0). Changed only through admin_set_day0_blueprint_settings.', now()),
  ('automation.sector_blueprints',
   '{"enabled": false, "require_preview": true, "allow_register_rules": true, "max_instances": 50, "default_enabled_on_apply": false, "allow_delete": true}'::jsonb,
   '99974: sector automation blueprints (Settings > Alerts > Sector blueprints), off by default. Changed only through admin_set_day0_blueprint_settings.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('client.day0_wizard', 'client', 'object',
   '{"enabled": true, "show_banner": true, "require_positions": true, "require_connectors": false, "require_initial_data": false, "allow_skip_optional": true, "require_reason": true}'::jsonb,
   'admin_set_day0_blueprint_settings', '/settings/client-setup/day0',
   'Day-0 onboarding wizard settings (migration 99974).',
   'day0 sector blueprints (99974): key seeded and declared by this migration', now(), ARRAY['global'],
   '{"required_keys":["enabled","show_banner","require_positions","require_connectors","require_initial_data","allow_skip_optional","require_reason"]}'::jsonb,
   '{"control":"json","section":"client-setup/day0","label_en":"Day-0 onboarding wizard","label_ar":"معالج إعداد يوم صفر","order":90}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup/day0","en":"Day-0 wizard screen","ar":"شاشة معالج يوم صفر"}]'::jsonb),
  ('automation.sector_blueprints', 'automation', 'object',
   '{"enabled": false, "require_preview": true, "allow_register_rules": true, "max_instances": 50, "default_enabled_on_apply": false, "allow_delete": true}'::jsonb,
   'admin_set_day0_blueprint_settings', '/settings/alerts/sector-blueprints',
   'Sector automation blueprints settings (migration 99974), off by default.',
   'day0 sector blueprints (99974): key seeded and declared by this migration', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_preview","allow_register_rules","max_instances","default_enabled_on_apply","allow_delete"]}'::jsonb,
   '{"control":"json","section":"alerts/sector-blueprints","label_en":"Sector automation blueprints","label_ar":"مخططات الأتمتة القطاعية","order":95}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/alerts/sector-blueprints","en":"Sector blueprints screen","ar":"شاشة المخططات القطاعية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The wizard steps of 9962 gain positions, connectors, initial_data and activation.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.installation_setup_steps'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%domain%' LOOP
    EXECUTE format('ALTER TABLE public.installation_setup_steps DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.installation_setup_steps'::regclass
                   AND conname = 'installation_setup_steps_step_check') THEN
    ALTER TABLE public.installation_setup_steps ADD CONSTRAINT installation_setup_steps_step_check
      CHECK (step IN ('domain', 'branding', 'identity', 'mfa', 'license', 'backup',
                      'positions', 'connectors', 'initial_data', 'activation'));
  END IF;
END $$;

INSERT INTO public.installation_setup_steps (step) VALUES
  ('positions'), ('connectors'), ('initial_data'), ('activation')
ON CONFLICT (step) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.sector_blueprint_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blueprint_id text NOT NULL CHECK (blueprint_id ~ '^[a-z][a-z0-9-]{1,80}$'),
  sector text NOT NULL CHECK (sector ~ '^[a-z][a-z0-9_-]{1,40}$'),
  blueprint_version integer NOT NULL DEFAULT 1 CHECK (blueprint_version >= 1),
  instance_code text NOT NULL CHECK (instance_code ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  params jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object'),
  flow_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'disabled' CHECK (status IN ('active', 'disabled')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sector_blueprint_instances_blueprint_idx
  ON public.sector_blueprint_instances (blueprint_id, created_at DESC);

DO $$
BEGIN
  EXECUTE 'DROP TRIGGER IF EXISTS b_sector_blueprint_instances_guarded ON public.sector_blueprint_instances';
  EXECUTE 'CREATE TRIGGER b_sector_blueprint_instances_guarded BEFORE INSERT OR UPDATE OR DELETE '
       || 'ON public.sector_blueprint_instances FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()';
  EXECUTE 'REVOKE ALL ON public.sector_blueprint_instances FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.sector_blueprint_instances TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.sector_blueprint_instances TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.sector_blueprint_instances ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.sector_blueprint_instances FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.sector_blueprint_instances';
  EXECUTE 'CREATE POLICY rls_definer ON public.sector_blueprint_instances '
       || 'TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.sector_blueprint_instances FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION day0_blueprint_cfg(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = p_key), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION day0_blueprint_settings_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; u record;
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  IF p_key NOT IN ('client.day0_wizard', 'automation.sector_blueprints') THEN
    PERFORM public.wfe_err1('/key', 'invalid', 'Unknown settings key.');
  END IF;
  v := public.day0_blueprint_cfg(p_key);
  SELECT updated_at, updated_by INTO u FROM public.settings WHERE key = p_key;
  RETURN v || jsonb_build_object(
    'version', public.settings_etag(p_key), 'can_edit', true,
    'updated_at', u.updated_at, 'updated_by', u.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_day0_blueprint_settings(
  p_key text, p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; clean jsonb; k text; required text[];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key = 'client.day0_wizard' THEN
    required := ARRAY['enabled', 'show_banner', 'require_positions', 'require_connectors',
                      'require_initial_data', 'allow_skip_optional', 'require_reason'];
  ELSIF p_key = 'automation.sector_blueprints' THEN
    required := ARRAY['enabled', 'require_preview', 'allow_register_rules', 'max_instances',
                      'default_enabled_on_apply', 'allow_delete'];
  ELSE
    PERFORM public.wfe_err1('/key', 'invalid', 'Unknown settings key.');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wfe_err1('/value', 'invalid', 'Send the settings.');
  END IF;
  FOREACH k IN ARRAY required LOOP
    IF NOT (p_value ? k) THEN PERFORM public.wfe_err1('/' || k, 'required', 'This setting is required.'); END IF;
    IF k <> 'max_instances' AND jsonb_typeof(p_value -> k) <> 'boolean' THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'A true/false setting.');
    END IF;
  END LOOP;
  IF p_key = 'automation.sector_blueprints'
     AND (coalesce(p_value ->> 'max_instances', '') !~ '^[0-9]+$'
          OR (p_value ->> 'max_instances')::int NOT BETWEEN 1 AND 500) THEN
    PERFORM public.wfe_err1('/max_instances', 'invalid', 'max_instances is 1 to 500.');
  END IF;
  clean := (SELECT jsonb_object_agg(u.k, p_value -> u.k) FROM unnest(required) AS u(k));
  PERFORM 1 FROM public.settings WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag(p_key) THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  before := public.day0_blueprint_cfg(p_key);
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(),
    updated_at = clock_timestamp() WHERE key = p_key;
  PERFORM public.log_audit_write(
    CASE WHEN p_key = 'client.day0_wizard' THEN 'day0_wizard_settings_update'
         ELSE 'sector_blueprints_settings_update' END,
    'setting', p_key, before, clean, btrim(p_reason));
  RETURN public.day0_blueprint_settings_json(p_key);
END $$;

-- Live verification of one wizard step, computed from the system itself (never a hand-written number).
CREATE OR REPLACE FUNCTION day0_step_verify(p_step text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n bigint; m bigint; ok boolean;
BEGIN
  IF p_step = 'branding' THEN
    SELECT coalesce((value ->> 'enabled')::boolean, false)
           AND char_length(btrim(coalesce(value ->> 'client_name', ''))) >= 2 INTO ok
    FROM public.settings WHERE key = 'client.branding';
    RETURN jsonb_build_object('state', CASE WHEN coalesce(ok, false) THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN coalesce(ok, false) THEN 'Client identity (white-label) is set and on.'
                     ELSE 'Client identity is not set yet; the built-in identity shows until it is.' END);
  ELSIF p_step = 'positions' THEN
    SELECT count(*) INTO n FROM public.roles WHERE is_active;
    SELECT count(*) INTO m FROM public.permission_profiles;
    RETURN jsonb_build_object('state', CASE WHEN n > 0 AND m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' active positions, ' || m || ' permission profiles, '
        || (SELECT count(*) FROM public.user_role_assignments WHERE valid_to IS NULL OR valid_to > now())
        || ' open assignments.');
  ELSIF p_step = 'connectors' THEN
    SELECT count(*) INTO n FROM public.intfw_connections WHERE enabled;
    SELECT count(*) INTO m FROM public.intfw_connections WHERE last_test_status = 'ok';
    RETURN jsonb_build_object('state', CASE WHEN n > 0 AND m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' enabled connections, ' || m || ' with a passing connection test, '
        || (SELECT count(*) FROM public.intfw_connections) || ' configured in total.');
  ELSIF p_step = 'initial_data' THEN
    SELECT count(*) INTO n FROM public.client_import_runs WHERE status = 'applied';
    SELECT count(*) INTO m FROM public.commercial_checklist_items WHERE status = 'done';
    RETURN jsonb_build_object('state', CASE WHEN n > 0 OR m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' applied initial-data import runs, ' || m || ' checklist steps done.');
  ELSIF p_step = 'activation' THEN
    SELECT setup_completed_at IS NOT NULL INTO ok FROM public.installation WHERE id = 1;
    RETURN jsonb_build_object('state', CASE WHEN coalesce(ok, false) THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN coalesce(ok, false) THEN 'Day-0 activation is stamped complete.'
                     ELSE 'Day-0 activation is not complete yet.' END);
  END IF;
  RETURN jsonb_build_object('state', 'manual', 'detail', 'Recorded by the admin in the wizard.');
END $$;

CREATE OR REPLACE FUNCTION day0_wizard_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.day0_blueprint_cfg('client.day0_wizard');
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN jsonb_build_object(
    'settings', public.day0_blueprint_settings_json('client.day0_wizard'),
    'completed_at', (SELECT setup_completed_at FROM public.installation WHERE id = 1),
    'steps', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'step', s.step, 'status', s.status, 'choice', s.choice, 'detail', s.detail,
        'updated_at', s.updated_at,
        'required', CASE s.step
          WHEN 'positions' THEN coalesce((cfg ->> 'require_positions')::boolean, true)
          WHEN 'connectors' THEN coalesce((cfg ->> 'require_connectors')::boolean, false)
          WHEN 'initial_data' THEN coalesce((cfg ->> 'require_initial_data')::boolean, false)
          WHEN 'license' THEN false
          WHEN 'backup' THEN false
          ELSE true END,
        'link', CASE s.step
          WHEN 'branding' THEN '/admin/settings/client-setup/branding'
          WHEN 'positions' THEN '/admin/settings/access'
          WHEN 'connectors' THEN '/admin/settings/security/integrations'
          WHEN 'initial_data' THEN '/admin/settings/client-setup/import'
          WHEN 'identity' THEN '/admin/settings/identity'
          WHEN 'mfa' THEN '/admin/settings/security'
          WHEN 'license' THEN '/admin/settings/client-setup/trial'
          WHEN 'backup' THEN '/admin/settings/client-setup/checklist'
          WHEN 'domain' THEN '/admin/settings/client-setup/checklist'
          ELSE '/admin/settings/client-setup/day0' END,
        'verify', public.day0_step_verify(s.step))
        ORDER BY array_position(ARRAY['domain', 'branding', 'identity', 'mfa', 'positions',
          'connectors', 'initial_data', 'license', 'backup', 'activation'], s.step))
      FROM public.installation_setup_steps s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION day0_record_step(
  p_step text, p_status text, p_choice text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.day0_blueprint_cfg('client.day0_wizard'); required boolean;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The Day-0 wizard is turned off in Client Setup settings.'));
  END IF;
  IF coalesce((cfg ->> 'require_reason')::boolean, true) THEN
    PERFORM public.calc_require_reason(p_reason);
  ELSIF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  IF p_step NOT IN ('domain', 'branding', 'identity', 'mfa', 'license', 'backup',
                    'positions', 'connectors', 'initial_data', 'activation') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown Day-0 step.'));
  END IF;
  IF p_status NOT IN ('pending', 'done', 'skipped') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown step status.'));
  END IF;
  IF p_step = 'activation' AND p_status = 'done' THEN
    PERFORM public.wf_err('validation',
      jsonb_build_object('detail', 'Activation completes through the Day-0 complete gate, not this step.'));
  END IF;
  required := CASE p_step
    WHEN 'positions' THEN coalesce((cfg ->> 'require_positions')::boolean, true)
    WHEN 'connectors' THEN coalesce((cfg ->> 'require_connectors')::boolean, false)
    WHEN 'initial_data' THEN coalesce((cfg ->> 'require_initial_data')::boolean, false)
    WHEN 'license' THEN false
    WHEN 'backup' THEN false
    ELSE true END;
  IF p_status = 'skipped' AND required THEN
    PERFORM public.wf_err('validation',
      jsonb_build_object('detail', 'A required Day-0 step cannot be skipped.', 'step', p_step));
  END IF;
  IF p_status = 'skipped' AND coalesce((cfg ->> 'allow_skip_optional')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation',
      jsonb_build_object('detail', 'Skipping optional steps is turned off in Day-0 settings.'));
  END IF;
  INSERT INTO public.installation_setup_steps (step, status, choice, detail, updated_by)
  VALUES (p_step, p_status, nullif(btrim(coalesce(p_choice, '')), ''),
          nullif(btrim(coalesce(p_detail, '')), ''), public.app_actor())
  ON CONFLICT (step) DO UPDATE SET status = EXCLUDED.status, choice = EXCLUDED.choice,
    detail = EXCLUDED.detail, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  PERFORM public.log_audit_write('day0_step_record', 'installation_setup', p_step, NULL,
    jsonb_build_object('status', p_status, 'required', required,
                       'verify', public.day0_step_verify(p_step)), btrim(p_reason));
  RETURN public.day0_wizard_status();
END $$;

CREATE OR REPLACE FUNCTION day0_complete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.day0_blueprint_cfg('client.day0_wizard'); missing text[];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The Day-0 wizard is turned off in Client Setup settings.'));
  END IF;
  SELECT array_agg(s.step ORDER BY array_position(ARRAY['domain', 'branding', 'identity', 'mfa',
      'positions', 'connectors', 'initial_data'], s.step)) INTO missing
  FROM public.installation_setup_steps s
  WHERE s.status <> 'done' AND s.step IN ('domain', 'branding', 'identity', 'mfa')
     OR (s.step = 'positions' AND s.status <> 'done'
         AND coalesce((cfg ->> 'require_positions')::boolean, true))
     OR (s.step = 'connectors' AND s.status <> 'done'
         AND coalesce((cfg ->> 'require_connectors')::boolean, false))
     OR (s.step = 'initial_data' AND s.status <> 'done'
         AND coalesce((cfg ->> 'require_initial_data')::boolean, false));
  IF missing IS NOT NULL AND array_length(missing, 1) > 0 THEN
    PERFORM public.wf_err('validation',
      jsonb_build_object('detail', 'Required Day-0 steps are not done yet.', 'missing', missing));
  END IF;
  INSERT INTO public.installation_setup_steps (step, status, updated_by)
  VALUES ('activation', 'done', public.app_actor())
  ON CONFLICT (step) DO UPDATE SET status = 'done', updated_at = clock_timestamp(),
    updated_by = EXCLUDED.updated_by;
  UPDATE public.installation SET setup_completed_at = clock_timestamp(),
    updated_at = clock_timestamp() WHERE id = 1;
  PERFORM public.log_audit_write('day0_complete', 'installation', '1', NULL,
    jsonb_build_object('completed_at',
      (SELECT setup_completed_at FROM public.installation WHERE id = 1)), btrim(p_reason));
  RETURN public.day0_wizard_status();
END $$;

CREATE OR REPLACE FUNCTION sector_blueprint_preview(p_flows jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; collisions jsonb := '[]'::jsonb; f jsonb; i int := 0;
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  IF p_flows IS NULL OR jsonb_typeof(p_flows) <> 'array'
     OR jsonb_array_length(p_flows) NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('valid', false, 'rule_count', 0,
      'errors', jsonb_build_array(jsonb_build_object('path', '/flows', 'code', 'invalid',
        'message', 'A blueprint applies 1 to 10 rules.')), 'collisions', '[]'::jsonb);
  END IF;
  FOR f IN SELECT e FROM jsonb_array_elements(p_flows) e LOOP
    i := i + 1;
    errs := errs || public.automation_flow_trigger_errs(f -> 'trigger');
    errs := errs || public.automation_flow_action_errs(coalesce(f -> 'actions', '[]'::jsonb), f -> 'trigger');
    IF coalesce(f ->> 'code', '') !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/flows/' || i || '/code', 'code', 'invalid',
        'message', 'Lowercase letters, digits and dashes, 2 to 61 chars.');
    ELSIF EXISTS (SELECT 1 FROM public.automation_flows x WHERE x.code = f ->> 'code') THEN
      collisions := collisions || to_jsonb(f ->> 'code');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('valid', jsonb_array_length(errs) = 0 AND jsonb_array_length(collisions) = 0,
    'rule_count', jsonb_array_length(p_flows), 'errors', errs, 'collisions', collisions);
END $$;

CREATE OR REPLACE FUNCTION sector_blueprint_instances_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', x.id, 'blueprint_id', x.blueprint_id, 'sector', x.sector,
      'blueprint_version', x.blueprint_version, 'instance_code', x.instance_code,
      'params', x.params, 'status', x.status, 'version', x.version,
      'created_at', x.created_at, 'updated_at', x.updated_at,
      'flows', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
          'enabled', r.enabled, 'version', r.version) ORDER BY r.code)
        FROM public.automation_flows r WHERE r.id = ANY (x.flow_ids)), '[]'::jsonb))
    ORDER BY x.created_at DESC) FROM public.sector_blueprint_instances x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION sector_blueprint_apply(
  p_blueprint_id text, p_sector text, p_version integer, p_params jsonb, p_flows jsonb,
  p_previewed boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.day0_blueprint_cfg('automation.sector_blueprints');
  preview jsonb; f jsonb; saved jsonb; ids uuid[] := '{}'; inst public.sector_blueprint_instances;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'Sector blueprints are turned off in settings.'));
  END IF;
  IF coalesce((cfg ->> 'require_preview')::boolean, true) AND NOT coalesce(p_previewed, false) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'Preview the blueprint before applying it.'));
  END IF;
  IF (SELECT count(*) FROM public.sector_blueprint_instances)
     >= coalesce((cfg ->> 'max_instances')::int, 50) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The sector blueprint instance limit is reached.'));
  END IF;
  IF coalesce((cfg ->> 'allow_register_rules')::boolean, true) IS NOT TRUE
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_flows, '[]'::jsonb)) e
                 WHERE e -> 'trigger' ? 'register_key') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'Register-bound blueprint rules are turned off in settings.'));
  END IF;
  preview := public.sector_blueprint_preview(p_flows);
  IF NOT coalesce((preview ->> 'valid')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The blueprint preview is not valid.', 'preview', preview));
  END IF;
  FOR f IN SELECT e FROM jsonb_array_elements(p_flows) e LOOP
    saved := public.admin_automation_flow_save(f - 'blueprint_rule_kind', p_reason);
    ids := ids || (saved ->> 'id')::uuid;
  END LOOP;
  INSERT INTO public.sector_blueprint_instances
    (blueprint_id, sector, blueprint_version, instance_code, params, flow_ids, status,
     created_by, updated_by)
  VALUES (p_blueprint_id, p_sector, p_version, p_params ->> 'instance_code',
          coalesce(p_params, '{}'::jsonb), ids,
          CASE WHEN coalesce((p_params ->> 'enabled_on_apply')::boolean, false)
               THEN 'active' ELSE 'disabled' END,
          public.app_actor(), public.app_actor())
  RETURNING * INTO inst;
  PERFORM public.log_audit_write('sector_blueprint_apply', 'sector_blueprint_instance',
    inst.id::text, NULL,
    jsonb_build_object('blueprint_id', p_blueprint_id, 'sector', p_sector,
      'instance_code', inst.instance_code, 'flow_ids', to_jsonb(ids), 'status', inst.status),
    btrim(p_reason));
  RETURN (SELECT e.x FROM jsonb_array_elements(public.sector_blueprint_instances_json()) AS e(x)
          WHERE e.x ->> 'id' = inst.id::text);
END $$;

CREATE OR REPLACE FUNCTION sector_blueprint_instance_action(
  p_id uuid, p_action text, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.day0_blueprint_cfg('automation.sector_blueprints');
  inst public.sector_blueprint_instances; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_action NOT IN ('enable', 'disable', 'delete') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown blueprint action.'));
  END IF;
  SELECT * INTO inst FROM public.sector_blueprint_instances WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NULL OR p_version <> inst.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  before := to_jsonb(inst) - 'created_at' - 'updated_at';
  IF p_action = 'delete' THEN
    IF coalesce((cfg ->> 'allow_delete')::boolean, true) IS NOT TRUE THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'Deleting blueprint instances is turned off in settings.'));
    END IF;
    DELETE FROM public.automation_flows WHERE id = ANY (inst.flow_ids);
    DELETE FROM public.sector_blueprint_instances WHERE id = p_id;
    PERFORM public.log_audit_write('sector_blueprint_delete', 'sector_blueprint_instance',
      p_id::text, before, NULL, btrim(p_reason));
    RETURN jsonb_build_object('id', p_id, 'deleted', true);
  END IF;
  UPDATE public.automation_flows SET enabled = (p_action = 'enable'),
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
  WHERE id = ANY (inst.flow_ids);
  UPDATE public.sector_blueprint_instances
  SET status = CASE WHEN p_action = 'enable' THEN 'active' ELSE 'disabled' END,
      version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
  WHERE id = p_id RETURNING * INTO inst;
  PERFORM public.log_audit_write(
    CASE WHEN p_action = 'enable' THEN 'sector_blueprint_enable' ELSE 'sector_blueprint_disable' END,
    'sector_blueprint_instance', p_id::text, before,
    to_jsonb(inst) - 'created_at' - 'updated_at', btrim(p_reason));
  RETURN (SELECT e.x FROM jsonb_array_elements(public.sector_blueprint_instances_json()) AS e(x)
          WHERE e.x ->> 'id' = p_id::text);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'day0_blueprint_cfg(text)', 'day0_blueprint_settings_json(text)',
    'admin_set_day0_blueprint_settings(text, jsonb, text, integer)',
    'day0_step_verify(text)', 'day0_wizard_status()',
    'day0_record_step(text, text, text, text, text)', 'day0_complete(text)',
    'sector_blueprint_preview(jsonb)', 'sector_blueprint_instances_json()',
    'sector_blueprint_apply(text, text, integer, jsonb, jsonb, boolean, text)',
    'sector_blueprint_instance_action(uuid, text, integer, text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON public.roles, public.permission_profiles, public.user_role_assignments,
  public.intfw_connections, public.client_import_runs, public.commercial_checklist_items,
  public.settings, public.installation, public.installation_setup_steps TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.automation_flows TO pmis_definer;
GRANT INSERT ON public.audit_log TO pmis_definer;

-- Data reset (0152 pattern): blueprint instances are client configuration and are kept,
-- like the commercial checklist; the wizard steps were already classified keep by 9962.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''sector_blueprint_instances''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found';
    END IF;
    def := replace(def, '''region_aliases''', '''region_aliases'', ''sector_blueprint_instances''');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('day0_sector_blueprints_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99974,
          'settings', jsonb_build_array('client.day0_wizard', 'automation.sector_blueprints'),
          'steps', jsonb_build_array('positions', 'connectors', 'initial_data', 'activation')),
        'Day-0 onboarding wizard and sector automation blueprints (migration 99974).');
