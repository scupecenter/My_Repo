-- 3272: Settings deep review item 27, the retention of the non-security logs in one place (contract 0.15.3272). Additive: two
-- functions, no table and no new settings key. The existing keys are only read here (recycle_bin.settings, mail.retention_days,
-- notifications.policy, logs.retention). The mail outbox retention (mail.retention_days, 0055) gains its first editor through the
-- audited door admin_set_mail_retention and becomes a guarded key like the other settings keys. The view log stays with the Audit
-- Log (10 years, never purged); a browser push is a transient signal and is not logged. Security > Retention is untouched.

CREATE OR REPLACE FUNCTION log_retention_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'log retention overview: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'recycle_bin_days', coalesce((SELECT (s.value ->> 'retention_days')::integer FROM public.settings s WHERE s.key = 'recycle_bin.settings'), 90),
    'mail_outbox_days', greatest(coalesce((SELECT (s.value #>> '{}')::integer FROM public.settings s WHERE s.key = 'mail.retention_days'), 30), 7),
    'mail_outbox_version', public.settings_etag('mail.retention_days'),
    'inbox_days', coalesce((SELECT (s.value -> 'thresholds' ->> 'retention_days')::integer FROM public.settings s WHERE s.key = 'notifications.policy'), 180),
    'system_log_days', coalesce((SELECT (s.value ->> 'system_log_days')::integer FROM public.settings s WHERE s.key = 'logs.retention'), 365),
    'view_log_years', 10,
    'push_logged', false,
    'push_subscription_failures', 10);
END $$;

CREATE OR REPLACE FUNCTION admin_set_mail_retention(p_days integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_days IS NULL OR p_days < 7 OR p_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/retention_days', 'out_of_range', 'A whole number of days from 7 to 365.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'mail.retention_days' FOR UPDATE;
  cur := jsonb_build_object('retention_days', (SELECT (s.value #>> '{}')::integer FROM public.settings s WHERE s.key = 'mail.retention_days'), 'version', public.settings_etag('mail.retention_days'));
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'retention_days')::integer = p_days THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The retention is already ' || p_days || ' days.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_days), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'mail.retention_days';
  PERFORM public.log_audit_write('mail_retention_update', 'setting', 'mail.retention_days',
    jsonb_build_object('retention_days', (cur ->> 'retention_days')::integer), jsonb_build_object('retention_days', p_days), btrim(p_reason));
  RETURN jsonb_build_object('retention_days', p_days, 'version', public.settings_etag('mail.retention_days'));
END $$;

-- The key now changes only through the audited door above (the same guard as the other settings keys, migration 0072).
DROP TRIGGER IF EXISTS b_settings_mail_retention ON settings;
DROP TRIGGER IF EXISTS b_settings_mail_retention_update ON settings;
DROP TRIGGER IF EXISTS b_settings_mail_retention_delete ON settings;
CREATE TRIGGER b_settings_mail_retention BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'mail.retention_days') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mail_retention_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'mail.retention_days' OR NEW.key = 'mail.retention_days') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mail_retention_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'mail.retention_days') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, UPDATE ON settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['log_retention_overview()', 'admin_set_mail_retention(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION log_retention_overview(), admin_set_mail_retention(integer, text, integer) TO pmis_app;
  END IF;
END $$;
