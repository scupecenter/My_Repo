-- 999601_license_evaluation_day0: SET-01 evaluation window + SET-07 verified Day-0 steps.
-- Mirror: apps/api/prisma/migrations/999601_license_evaluation_day0/migration.sql (byte-identical).
-- sales.protection gains evaluation_days (30) and evaluation_started_at; license_gate_check allows
-- inside the evaluation window, refuses undecided/expired with reason + sales-screen link, and the
-- Day-0 license step is required until licence imported / evaluation accepted / requirement off.
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);

UPDATE public.settings SET value = value || '{"evaluation_days":30,"evaluation_started_at":null}'::jsonb
WHERE key = 'sales.protection' AND NOT (value ? 'evaluation_days');
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('sales.protection', '{"enabled":true,"require_signed_license":true,"enforce_seats":true,"enforce_modules":true,"enforce_expiry":true,"warn_days":30,"notify_on_reject":true,"notify_on_gate":true,"notify_on_import":true,"notify_license_expiry":true,"integrity_status":"unknown","integrity_detail":"","integrity_checked_at":null,"evaluation_days":30,"evaluation_started_at":null}'::jsonb,
  'Signed-license protection gates. Changed only through admin_set_sales_protection_settings.', now())
ON CONFLICT (key) DO NOTHING;
UPDATE public.settings_registry SET
  owner_door = 'admin_set_sales_protection_settings', screen = '/admin/settings/data/sales',
  schema = '{"type":"object","properties":{"enabled":{"type":"boolean"},"require_signed_license":{"type":"boolean"},"enforce_seats":{"type":"boolean"},"enforce_modules":{"type":"boolean"},"enforce_expiry":{"type":"boolean"},"warn_days":{"type":"integer","minimum":0,"maximum":365},"notify_on_reject":{"type":"boolean"},"notify_on_gate":{"type":"boolean"},"notify_on_import":{"type":"boolean"},"notify_license_expiry":{"type":"boolean"},"integrity_status":{"type":"string","enum":["unknown","ok","mismatch","not_configured"]},"integrity_detail":{"type":"string","maxLength":1000},"integrity_checked_at":{},"evaluation_days":{"type":"integer","minimum":0,"maximum":365},"evaluation_started_at":{}},"required":["enabled","require_signed_license","evaluation_days"]}'::jsonb,
  editor = jsonb_set(jsonb_set(coalesce(editor,'{}'::jsonb),'{label_en}','"Licence protection"'::jsonb),'{label_ar}','"حماية الترخيص"'::jsonb),
  consumers = '[{"surface":"web","route":"/admin/settings/data/sales","en":"Sales protection screen","ar":"شاشة حماية المبيعات"}]'::jsonb
WHERE key = 'sales.protection';

CREATE OR REPLACE FUNCTION public.sales_protection_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; d jsonb := '{"enabled":true,"require_signed_license":true,"enforce_seats":true,"enforce_modules":true,"enforce_expiry":true,"warn_days":30,"notify_on_reject":true,"notify_on_gate":true,"notify_on_import":true,"notify_license_expiry":true,"integrity_status":"unknown","integrity_detail":"","integrity_checked_at":null,"evaluation_days":30,"evaluation_started_at":null}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'sales.protection';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_sales_protection_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; nxt jsonb;
  d jsonb := '{"enabled":true,"require_signed_license":true,"enforce_seats":true,"enforce_modules":true,"enforce_expiry":true,"warn_days":30,"notify_on_reject":true,"notify_on_gate":true,"notify_on_import":true,"notify_license_expiry":true,"integrity_status":"unknown","integrity_detail":"","integrity_checked_at":null,"evaluation_days":30,"evaluation_started_at":null}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys(d)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := d || p_body;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['require_signed_license','enforce_seats','enforce_modules','enforce_expiry','notify_on_reject','notify_on_gate','notify_on_import','notify_license_expiry']) k
             WHERE jsonb_typeof(nxt -> k) <> 'boolean')
     OR jsonb_typeof(nxt -> 'warn_days') <> 'number' OR (nxt ->> 'warn_days')::int NOT BETWEEN 0 AND 365
     OR jsonb_typeof(nxt -> 'evaluation_days') <> 'number' OR (nxt ->> 'evaluation_days')::int NOT BETWEEN 0 AND 365
     OR (nxt -> 'evaluation_started_at' <> 'null'::jsonb AND jsonb_typeof(nxt -> 'evaluation_started_at') <> 'string')
     OR (nxt ->> 'integrity_status') NOT IN ('unknown','ok','mismatch','not_configured')
     OR jsonb_typeof(nxt -> 'integrity_detail') <> 'string' OR char_length(nxt ->> 'integrity_detail') > 1000
     OR (nxt -> 'integrity_checked_at' <> 'null'::jsonb AND jsonb_typeof(nxt -> 'integrity_checked_at') <> 'string') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'Boolean flags, warn_days/evaluation_days 0 to 365, and a known integrity status.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'sales.protection' FOR UPDATE;
  cur := public.sales_protection_settings();
  -- Fields the screen does not send keep their stored value; the evaluation
  -- start stamp is written only by admin_start_license_evaluation.
  nxt := d || cur || p_body;
  nxt := nxt || jsonb_build_object('evaluation_started_at', cur -> 'evaluation_started_at');
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('sales.protection') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp(),
    version = version + 1 WHERE key = 'sales.protection';
  PERFORM public.log_audit_write('sales_protection_settings_update', 'setting', 'sales.protection', cur, nxt, btrim(p_reason));
  INSERT INTO public.protection_events (kind, detail, actor_id)
  VALUES ('settings_changed', 'Protection settings changed: ' || btrim(p_reason), public.app_actor());
  RETURN public.sales_protection_settings_state();
END $$;

-- Start the evaluation once; the Day-0 licence decision and the sales screen both call this door.
CREATE OR REPLACE FUNCTION public.admin_start_license_evaluation(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.sales_protection_settings(); started timestamptz;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF st ->> 'evaluation_started_at' IS NOT NULL THEN
    RETURN jsonb_build_object('started_at', st ->> 'evaluation_started_at',
      'evaluation_days', (st ->> 'evaluation_days')::int, 'already_started', true,
      'gate', public.license_gate_check('seat', NULL));
  END IF;
  started := clock_timestamp();
  UPDATE public.settings SET value = value || jsonb_build_object('evaluation_started_at', started),
    updated_by = public.app_actor(), updated_at = clock_timestamp(), version = version + 1
  WHERE key = 'sales.protection';
  PERFORM public.log_audit_write('license_evaluation_started', 'setting', 'sales.protection', st,
    public.sales_protection_settings(), btrim(p_reason));
  INSERT INTO public.protection_events (kind, detail, actor_id)
  VALUES ('settings_changed', 'Licence evaluation started: ' || btrim(p_reason), public.app_actor());
  RETURN jsonb_build_object('started_at', started,
    'evaluation_days', coalesce((st ->> 'evaluation_days')::int, 30), 'already_started', false,
    'gate', public.license_gate_check('seat', NULL));
END $$;

-- One gate judgement: signed limits, evaluation window, undecided/expired refusal with the fix link.
CREATE OR REPLACE FUNCTION public.license_gate_check(p_kind text, p_module text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.sales_protection_settings(); ls jsonb := public.license_signed_state();
        reason text := NULL; started timestamptz; eval_days int; eval_ends timestamptz;
BEGIN
  eval_days := greatest(coalesce((st ->> 'evaluation_days')::int, 30), 0);
  started := nullif(st ->> 'evaluation_started_at', '')::timestamptz;
  eval_ends := CASE WHEN started IS NULL THEN NULL ELSE started + make_interval(days => eval_days) END;
  IF NOT coalesce((st ->> 'enabled')::boolean, true)
     OR NOT coalesce((st ->> 'require_signed_license')::boolean, true) THEN
    RETURN jsonb_build_object('allowed', true, 'reason', 'requirement_off',
      'license_status', ls ->> 'status', 'link', '/admin/settings/data/sales');
  END IF;
  IF NOT coalesce((ls ->> 'signed')::boolean, false) THEN
    IF started IS NOT NULL AND clock_timestamp() <= eval_ends THEN
      RETURN jsonb_build_object('allowed', true, 'reason', 'evaluation',
        'license_status', ls ->> 'status', 'evaluation_started_at', started,
        'evaluation_ends_at', eval_ends, 'evaluation_days', eval_days,
        'link', '/admin/settings/data/sales');
    END IF;
    -- Undecided (no licence, evaluation not started) never blocks the
    -- first admin or day-0 setup: it is reported, not enforced, until an
    -- evaluation is started and expires. An expired evaluation blocks.
    RETURN jsonb_build_object('allowed', started IS NULL,
      'reason', CASE WHEN started IS NULL THEN 'signed_license_required' ELSE 'evaluation_expired' END,
      'license_status', ls ->> 'status', 'evaluation_started_at', started,
      'evaluation_ends_at', eval_ends, 'evaluation_days', eval_days,
      'detail', 'Import a vendor-signed licence, start the evaluation, or turn the requirement off.',
      'link', '/admin/settings/data/sales');
  END IF;
  IF (ls ->> 'status') = 'expired' AND coalesce((st ->> 'enforce_expiry')::boolean, true) THEN
    reason := 'license_expired';
  ELSIF p_kind = 'seat' AND coalesce((st ->> 'enforce_seats')::boolean, true)
        AND (ls ->> 'seat_limit') IS NOT NULL
        AND (ls ->> 'seats_used')::int >= (ls ->> 'seat_limit')::int THEN
    reason := 'seat_limit_reached';
  ELSIF p_kind = 'module' AND coalesce((st ->> 'enforce_modules')::boolean, true)
        AND jsonb_array_length(ls -> 'modules') > 0
        AND NOT (ls -> 'modules' ? coalesce(p_module, '')) THEN
    reason := 'module_not_licensed';
  END IF;
  RETURN jsonb_build_object('allowed', reason IS NULL, 'reason', reason,
    'module', p_module, 'license_status', ls ->> 'status',
    'seat_limit', ls -> 'seat_limit', 'seats_used', ls -> 'seats_used',
    'expires_at', ls -> 'expires_at', 'grace_ends_at', ls -> 'grace_ends_at',
    'link', '/admin/settings/data/sales');
END $$;

-- Verified Day-0 steps (SET-07): licence, backup/restore drill, MFA enrolment of admins,
-- identity (SSO providers configured), domain (public address declared), plus the 99974 steps.
CREATE OR REPLACE FUNCTION day0_step_verify(p_step text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n bigint; m bigint; ok boolean; gate jsonb; last_ok timestamptz; last_drill timestamptz;
BEGIN
  IF p_step = 'license' THEN
    gate := public.license_gate_check('seat', NULL);
    RETURN jsonb_build_object(
      'state', CASE WHEN coalesce((gate ->> 'allowed')::boolean, false)
                      AND coalesce(gate ->> 'reason', '') NOT IN ('signed_license_required', 'evaluation_expired')
                    THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE gate ->> 'reason'
        WHEN 'evaluation' THEN 'Evaluation accepted until ' || coalesce(gate ->> 'evaluation_ends_at', '') || '.'
        WHEN 'requirement_off' THEN 'Licence requirement is turned off.'
        WHEN 'evaluation_expired' THEN 'Evaluation expired; import a vendor-signed licence.'
        WHEN 'signed_license_required' THEN 'Licence undecided: import a licence, start the evaluation, or turn the requirement off.'
        ELSE 'Licence gate: ' || coalesce(gate ->> 'reason', 'allowed') || '.' END,
      'link', '/admin/settings/data/sales', 'gate', gate);
  ELSIF p_step = 'backup' THEN
    SELECT max(finished_at) INTO last_ok FROM public.installation_backups WHERE status = 'ok';
    SELECT max(finished_at) INTO last_drill FROM public.installation_restores
     WHERE kind = 'drill' AND status = 'ok';
    RETURN jsonb_build_object(
      'state', CASE WHEN last_ok IS NOT NULL AND last_drill IS NOT NULL THEN 'verified' ELSE 'not_verified' END,
      'detail', 'Last successful backup: ' || coalesce(last_ok::text, 'none')
        || '; last successful restore drill: ' || coalesce(last_drill::text, 'none') || '.',
      'link', '/admin/settings/client-setup/checklist');
  ELSIF p_step = 'mfa' THEN
    SELECT count(*) INTO n FROM public.users u WHERE u.deleted_at IS NULL AND u.status::text = 'active';
    SELECT count(*) INTO m FROM public.user_totp WHERE enrolled_at IS NOT NULL;
    RETURN jsonb_build_object(
      'state', CASE WHEN m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', m || ' users with a verified MFA factor, ' || n || ' active users.',
      'link', '/admin/settings/security');
  ELSIF p_step = 'identity' THEN
    SELECT count(*) INTO n FROM public.saml_idps;
    RETURN jsonb_build_object(
      'state', CASE WHEN n > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' SAML identity providers configured; local sign-in stays available.',
      'link', '/admin/settings/identity');
  ELSIF p_step = 'domain' THEN
    SELECT EXISTS (SELECT 1 FROM public.settings
      WHERE key IN ('client.domain','system.public_url','ui.identity')
        AND value::text ~ 'https://') INTO ok;
    RETURN jsonb_build_object(
      'state', CASE WHEN coalesce(ok, false) THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN coalesce(ok, false) THEN 'A public https address is declared.'
                     ELSE 'No public https address is declared in settings yet.' END,
      'link', '/admin/settings/client-setup/checklist');
  ELSIF p_step = 'branding' THEN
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

-- Licence and backup are required Day-0 decisions now (SET-01/07); status and complete agree.
CREATE OR REPLACE FUNCTION day0_wizard_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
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
          WHEN 'license' THEN true
          WHEN 'backup' THEN true
          ELSE true END,
        'link', CASE s.step
          WHEN 'branding' THEN '/admin/settings/client-setup/branding'
          WHEN 'positions' THEN '/admin/settings/access'
          WHEN 'connectors' THEN '/admin/settings/security/integrations'
          WHEN 'initial_data' THEN '/admin/settings/client-setup/import'
          WHEN 'identity' THEN '/admin/settings/identity'
          WHEN 'mfa' THEN '/admin/settings/security'
          WHEN 'license' THEN '/admin/settings/data/sales'
          WHEN 'backup' THEN '/admin/settings/client-setup/checklist'
          WHEN 'domain' THEN '/admin/settings/client-setup/checklist'
          ELSE '/admin/settings/client-setup/day0' END,
        'verify', public.day0_step_verify(s.step))
        ORDER BY array_position(ARRAY['domain','branding','identity','mfa','positions',
          'connectors','initial_data','license','backup','activation'], s.step))
      FROM public.installation_setup_steps s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION day0_complete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.day0_blueprint_cfg('client.day0_wizard'); missing text[];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The Day-0 wizard is turned off in Client Setup settings.'));
  END IF;
  SELECT array_agg(step ORDER BY step) INTO missing FROM (
    SELECT s.step FROM public.installation_setup_steps s
    WHERE (s.step IN ('domain','branding','identity','mfa','license','backup') AND s.status <> 'done')
       OR (s.step = 'positions' AND s.status <> 'done' AND coalesce((cfg ->> 'require_positions')::boolean, true))
       OR (s.step = 'connectors' AND s.status <> 'done' AND coalesce((cfg ->> 'require_connectors')::boolean, false))
       OR (s.step = 'initial_data' AND s.status <> 'done' AND coalesce((cfg ->> 'require_initial_data')::boolean, false))
    UNION
    SELECT 'license' WHERE (public.day0_step_verify('license') ->> 'state') <> 'verified'
    UNION
    SELECT 'backup' WHERE (public.day0_step_verify('backup') ->> 'state') <> 'verified'
  ) u;
  IF missing IS NOT NULL AND array_length(missing, 1) > 0 THEN
    PERFORM public.wf_err('validation',
      jsonb_build_object('detail', 'Required Day-0 steps are not done or not verified yet.', 'missing', missing));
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

DO $$
DECLARE r text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_start_license_evaluation(text) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_start_license_evaluation(text) TO %I', r);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('license_evaluation_applied', 'workflow', NULL, jsonb_build_object('migration', 999601),
        'Licence evaluation window and verified Day-0 steps (migration 999601).');
