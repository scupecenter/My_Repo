-- 999673_onprem_pull_updater: on-prem pull updater + independent host service
-- (items 118-129, carrier 1). The host service lives in pmis/tools/updater
-- (systemd/Docker, outside the API): it pulls a signed manifest + artifact
-- from updater.feed_url or imports one air-gapped .shamupd file, verifies
-- Ed25519 + SHA-256 + anti-rollback, checks Node/PostgreSQL/disk, backs up
-- database + files, applies Expand -> Migrate -> (health) -> Contract and
-- rolls back automatically with restore on failure. This migration adds the
-- settings-engine keys (mode off by default, air-gapped off, backup required)
-- and the command/run ledger the API and the host service share: an admin
-- queues a command here, the host claims it with its token hash door and
-- reports the result; every step is audited and emitted to the automation
-- event intake. No cron: the host service polls its claim door / runs on
-- demand. Additive, SAFE TO REPEAT.
-- Mirror: db/sql/999673_onprem_pull_updater.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('updater.mode', '"off"'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.feed_url', '""'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.maintenance_window', '{"enabled": false, "days": [], "start": "02:00", "end": "04:00", "timezone": "UTC"}'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.require_backup', 'true'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.airgapped', 'false'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.channel', '"stable"'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.auto_rollback', 'true'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now()),
  ('updater.health_url', '"http://127.0.0.1:3000/api/v1/health"'::jsonb, 'On-prem pull updater (999673). Changed only through the settings-engine door.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('updater.mode', 'updater', 'text', '"off"'::jsonb, 'admin_save_setting', '/settings/updater', 'Update mode: off (default, no feed contact), check_only, manual or auto inside the maintenance window. (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"enum": ["off", "check_only", "manual", "auto"]}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.mode","label_ar":"updater.mode","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.feed_url', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/settings/updater', 'HTTPS update feed base URL serving manifest.json, manifest.json.sig and the artifact. (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 500, "pattern": "^(https://.*)?$"}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.feed_url","label_ar":"updater.feed_url","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.maintenance_window', 'updater', 'object', '{"enabled": false, "days": [], "start": "02:00", "end": "04:00", "timezone": "UTC"}'::jsonb, 'admin_save_setting', '/settings/updater', 'Maintenance window (UTC days 0-6 and HH:MM range) inside which automatic updates may apply. (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "days", "start", "end", "timezone"]}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.maintenance_window","label_ar":"updater.maintenance_window","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.require_backup', 'updater', 'bool', 'true'::jsonb, 'admin_save_setting', '/settings/updater', 'Require a verified database + files backup before any update change (default on). (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.require_backup","label_ar":"updater.require_backup","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.airgapped', 'updater', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/updater', 'Allow importing one air-gapped .shamupd bundle file with the same signature verification (default off). (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.airgapped","label_ar":"updater.airgapped","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.channel', 'updater', 'text', '"stable"'::jsonb, 'admin_save_setting', '/settings/updater', 'Update channel the host service follows. (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"enum": ["stable", "beta"]}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.channel","label_ar":"updater.channel","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.auto_rollback', 'updater', 'bool', 'true'::jsonb, 'admin_save_setting', '/settings/updater', 'Automatically roll back and restore the pre-update backup when /health fails after an update. (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.auto_rollback","label_ar":"updater.auto_rollback","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb),
  ('updater.health_url', 'updater', 'text', '"http://127.0.0.1:3000/api/v1/health"'::jsonb, 'admin_save_setting', '/settings/updater', 'Health URL the host service requires after restart (the API /health door). (migration 999673)', 'on-prem pull updater (999673): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 500}'::jsonb, '{"control":"json","section":"security/updater","label_en":"updater.health_url","label_ar":"updater.health_url","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/updater","en":"Updater settings","ar":"إعدادات التحديث"},{"surface":"api","route":"updater-host","en":"Host updater service","ar":"خدمة التحديث"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.updater_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('check','apply','import')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','claimed','done','failed','deferred')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  requested_by uuid,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS updater_commands_pending_idx ON public.updater_commands (created_at) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS public.updater_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  command_id uuid REFERENCES public.updater_commands(id),
  version text,
  status text NOT NULL CHECK (status IN ('available','applied','rolled_back','failed','deferred')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  backup_dir text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.updater_host (
  id integer PRIMARY KEY CHECK (id = 1),
  token_hash text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.updater_host (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['updater_commands','updater_runs','updater_host'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO pmis_reset_owner', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.updater_cfg_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := '{}'::jsonb; r record;
BEGIN
  FOR r IN SELECT key, value FROM public.settings WHERE key LIKE 'updater.%' LOOP
    v := v || jsonb_build_object(split_part(r.key, '.', 2), r.value);
  END LOOP;
  RETURN jsonb_build_object(
    'mode', coalesce(v ->> 'mode', 'off'),
    'feed_url', coalesce(v ->> 'feed_url', ''),
    'maintenance_window', coalesce(v -> 'maintenance_window', '{"enabled":false,"days":[],"start":"02:00","end":"04:00","timezone":"UTC"}'::jsonb),
    'require_backup', coalesce((v ->> 'require_backup')::boolean, true),
    'airgapped', coalesce((v ->> 'airgapped')::boolean, false),
    'channel', coalesce(v ->> 'channel', 'stable'),
    'auto_rollback', coalesce((v ->> 'auto_rollback')::boolean, true),
    'health_url', coalesce(v ->> 'health_url', 'http://127.0.0.1:3000/api/v1/health'));
END $$;

CREATE OR REPLACE FUNCTION public.updater_emit(p_event text, p_subject text, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  BEGIN
    IF to_regprocedure('public.automation_emit_event(text,text,text,text)') IS NOT NULL THEN
      PERFORM public.automation_emit_event('updater', p_event, p_subject, p_dedupe);
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL; -- event intake is best-effort; the audit row is the record
  END;
END $$;

CREATE OR REPLACE FUNCTION public.updater_state_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an administrator views the updater.'));
  END IF;
  RETURN jsonb_build_object(
    'settings', public.updater_cfg_json(),
    'can_edit', public.app_actor_is_admin('settings', 'edit'),
    'host_token_set', EXISTS (SELECT 1 FROM public.updater_host WHERE id = 1 AND token_hash IS NOT NULL),
    'commands', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status, 'payload', c.payload,
        'result', c.result, 'reason', c.reason, 'created_at', c.created_at, 'finished_at', c.finished_at) AS row
      FROM public.updater_commands c ORDER BY c.created_at DESC LIMIT 20) q), '[]'::jsonb),
    'runs', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', r.id, 'version', r.version, 'status', r.status, 'detail', r.detail,
        'backup_dir', r.backup_dir, 'created_at', r.created_at) AS row
      FROM public.updater_runs r ORDER BY r.created_at DESC LIMIT 20) q), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.updater_command_create(p_kind text, p_payload jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.updater_cfg_json(); c public.updater_commands%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an administrator queues updater commands.'));
  END IF;
  IF p_kind NOT IN ('check','apply','import') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'kind is check, apply or import.')));
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason of at least 3 characters is required.')));
  END IF;
  IF p_kind IN ('check','apply') AND (cfg ->> 'mode') = 'off' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'updater.mode is off; enable check_only, manual or auto first.'));
  END IF;
  IF p_kind = 'import' AND NOT coalesce((cfg ->> 'airgapped')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'updater.airgapped is off; air-gapped import is refused.'));
  END IF;
  INSERT INTO public.updater_commands (kind, payload, requested_by, reason)
  VALUES (p_kind, coalesce(p_payload, '{}'::jsonb), a, btrim(p_reason)) RETURNING * INTO c;
  PERFORM public.log_audit_write('updater_command_queued', 'updater_command', c.id::text, NULL,
    jsonb_build_object('kind', p_kind, 'payload', c.payload), btrim(p_reason));
  PERFORM public.updater_emit('updater_command_queued', c.id::text, 'updater:' || c.id::text || ':queued');
  RETURN jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status, 'created_at', c.created_at);
END $$;

-- The host token is generated by the API, shown once to the System Admin and
-- stored only as its SHA-256 hash; the host service keeps the token in its
-- own env file. Rotating revokes the previous token immediately.
CREATE OR REPLACE FUNCTION public.updater_host_token_set(p_token_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin rotates the updater host token.'));
  END IF;
  IF p_token_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/token', 'invalid', 'token hash must be SHA-256 hex.')));
  END IF;
  UPDATE public.updater_host SET token_hash = p_token_hash, updated_by = a, updated_at = now() WHERE id = 1;
  PERFORM public.log_audit_write('updater_host_token_rotated', 'updater_host', '1', NULL,
    jsonb_build_object('rotated', true), btrim(coalesce(p_reason, 'host token rotation')));
  RETURN jsonb_build_object('rotated', true);
END $$;

CREATE OR REPLACE FUNCTION public.updater_host_check(p_token_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.updater_host WHERE id = 1 AND token_hash IS NOT NULL AND token_hash = p_token_hash)
$$;

CREATE OR REPLACE FUNCTION public.updater_host_claim(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.updater_commands%ROWTYPE;
BEGIN
  IF NOT public.updater_host_check(p_token_hash) THEN
    RAISE EXCEPTION 'updater host token refused' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.updater_commands SET status = 'claimed', claimed_at = now()
  WHERE id = (SELECT id FROM public.updater_commands WHERE status = 'pending' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING * INTO c;
  IF c.id IS NULL THEN RETURN jsonb_build_object('command', NULL, 'settings', public.updater_cfg_json()); END IF;
  RETURN jsonb_build_object('command', jsonb_build_object('id', c.id, 'kind', c.kind, 'payload', c.payload),
    'settings', public.updater_cfg_json());
END $$;

CREATE OR REPLACE FUNCTION public.updater_host_report(p_token_hash text, p_command uuid, p_status text, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.updater_runs%ROWTYPE;
BEGIN
  IF NOT public.updater_host_check(p_token_hash) THEN
    RAISE EXCEPTION 'updater host token refused' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('available','applied','rolled_back','failed','deferred') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'unknown run status.')));
  END IF;
  UPDATE public.updater_commands
  SET status = CASE WHEN p_status = 'failed' THEN 'failed' WHEN p_status = 'deferred' THEN 'deferred' ELSE 'done' END,
      result = coalesce(p_result, '{}'::jsonb), finished_at = now()
  WHERE id = p_command AND status IN ('claimed','pending');
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.updater_runs (command_id, version, status, detail, backup_dir)
  VALUES (p_command, p_result ->> 'version', p_status, coalesce(p_result, '{}'::jsonb), p_result ->> 'backup')
  RETURNING * INTO r;
  PERFORM public.updater_emit('updater_' || p_status, r.id::text, 'updater-run:' || r.id::text);
  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'version', r.version);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['updater_cfg_json()','updater_emit(text,text,text)','updater_state_json()',
    'updater_command_create(text,jsonb,text)','updater_host_token_set(text,text)','updater_host_check(text)',
    'updater_host_claim(text)','updater_host_report(text,uuid,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.updater_state_json(), public.updater_command_create(text,jsonb,text), '
      || 'public.updater_host_token_set(text,text), public.updater_host_claim(text), '
      || 'public.updater_host_report(text,uuid,text,jsonb) TO sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.updater_state_json(), public.updater_command_create(text,jsonb,text), '
      || 'public.updater_host_token_set(text,text), public.updater_host_claim(text), '
      || 'public.updater_host_report(text,uuid,text,jsonb) TO sham_app';
  END IF;
END $$;

-- Data reset: updater ledger is KEEP (update history, like audit).
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.data_reset_plan()') IS NOT NULL THEN
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''updater_commands''' IN def) = 0 AND position('''data_quality_alerts''' IN def) > 0 THEN
      def := replace(def, '''data_quality_alerts''', '''data_quality_alerts'', ''updater_commands'', ''updater_runs'', ''updater_host''');
      EXECUTE def;
    END IF;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('onprem_pull_updater_applied', 'workflow', NULL,
  jsonb_build_object('migration', 999673, 'mode_default', 'off', 'airgapped_default', false, 'require_backup_default', true),
  'On-prem pull updater + host service settings and command ledger (migration 999673).');
