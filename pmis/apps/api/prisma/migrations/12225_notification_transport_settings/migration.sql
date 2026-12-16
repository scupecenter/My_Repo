-- 12225_notification_transport_settings (contract 0.15.12225): the sealed dormant store for the SMTP and VAPID
-- settings, plus the catalogue rows the matrix was missing (expiry_radar, daily_digest, weekly_digest,
-- approval_digest). Mirror: db/sql/12225_notification_transport_settings.sql (kept byte-identical).
--
-- Everything is OFF after this migration and nothing is activated: both transport rows start disabled with an
-- empty config and no secret, and the runtime still reads SMTP/VAPID only from the server environment (the
-- activation gate is unchanged; JOBS is untouched). The admin enters the complete values in Settings, the
-- secret is sealed by the API (AES-256-GCM, the same store pattern as outbound_channels.secret_enc of
-- migration 4038) and is never returned (has_secret only), and the stored choice takes effect only when the
-- activation gate is lifted. Doors are admin.settings with a reason, audited without the secret.
-- The four new catalogue types are not mandatory, not immediate, email off by default; every matrix channel
-- of migration 9623 defaults off for them, so existing behaviour is unchanged until the admin switches one on.

CREATE TABLE IF NOT EXISTS notification_transport_settings (
  channel text PRIMARY KEY CHECK (channel IN ('smtp', 'vapid')),
  enabled boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  secret_enc text,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO notification_transport_settings (channel) VALUES ('smtp'), ('vapid') ON CONFLICT (channel) DO NOTHING;
REVOKE ALL ON notification_transport_settings FROM PUBLIC;
ALTER TABLE notification_transport_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_transport_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON notification_transport_settings;
CREATE POLICY rls_definer ON notification_transport_settings TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION notification_transport_json(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('channel', t.channel, 'enabled', t.enabled, 'config', t.config,
    'has_secret', t.secret_enc IS NOT NULL, 'version', t.version, 'updated_at', t.updated_at,
    'effective_enabled', false, 'activation_gate', 'server_environment')
  FROM public.notification_transport_settings t WHERE t.channel = p_channel
$$;

CREATE OR REPLACE FUNCTION admin_notification_transport(p_channel text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_channel NOT IN ('smtp', 'vapid') THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.notification_transport_json(p_channel);
END $$;

-- p_secret_enc NULL keeps the stored secret; p_clear_secret removes it (and the row must then be off).
-- The secret never appears in the audit row or the answer.
CREATE OR REPLACE FUNCTION admin_save_notification_transport(p_channel text, p_enabled boolean, p_config jsonb,
  p_secret_enc text, p_clear_secret boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.notification_transport_settings; errs jsonb := '[]'::jsonb; cfg jsonb := coalesce(p_config, '{}'::jsonb);
  k text; hassecret boolean; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.notification_transport_settings WHERE channel = p_channel FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(cfg) <> 'object' THEN errs := errs || public.reg_err_item('/config', 'invalid', 'An object of settings.'); cfg := '{}'::jsonb; END IF;
  FOR k IN SELECT jsonb_object_keys(cfg) LOOP
    IF p_channel = 'smtp' AND k NOT IN ('host', 'port', 'tls', 'from', 'username', 'verify_certificate', 'timeout_ms', 'helo_name', 'allow_plain_auth') THEN
      errs := errs || public.reg_err_item('/config/' || k, 'unknown_key', 'Unknown SMTP setting.');
    END IF;
    IF p_channel = 'vapid' AND k NOT IN ('public_key', 'subject') THEN
      errs := errs || public.reg_err_item('/config/' || k, 'unknown_key', 'Unknown VAPID setting.');
    END IF;
  END LOOP;
  IF p_channel = 'smtp' THEN
    IF cfg ? 'host' AND coalesce(cfg ->> 'host', '') !~ '^[A-Za-z0-9.-]{1,253}$' THEN errs := errs || public.reg_err_item('/config/host', 'invalid', 'A host name.'); END IF;
    IF cfg ? 'port' AND (jsonb_typeof(cfg -> 'port') <> 'number' OR (cfg ->> 'port')::integer NOT BETWEEN 1 AND 65535) THEN errs := errs || public.reg_err_item('/config/port', 'out_of_range', '1 to 65535.'); END IF;
    IF cfg ? 'tls' AND coalesce(cfg ->> 'tls', '') NOT IN ('starttls', 'tls', 'none') THEN errs := errs || public.reg_err_item('/config/tls', 'invalid', 'starttls, tls or none.'); END IF;
    IF cfg ? 'from' AND coalesce(cfg ->> 'from', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN errs := errs || public.reg_err_item('/config/from', 'invalid', 'A valid from address.'); END IF;
    IF cfg ? 'username' AND char_length(coalesce(cfg ->> 'username', '')) > 320 THEN errs := errs || public.reg_err_item('/config/username', 'invalid', 'At most 320 characters.'); END IF;
    IF cfg ? 'verify_certificate' AND jsonb_typeof(cfg -> 'verify_certificate') <> 'boolean' THEN errs := errs || public.reg_err_item('/config/verify_certificate', 'required', 'true or false.'); END IF;
    IF cfg ? 'allow_plain_auth' AND jsonb_typeof(cfg -> 'allow_plain_auth') <> 'boolean' THEN errs := errs || public.reg_err_item('/config/allow_plain_auth', 'required', 'true or false.'); END IF;
    IF cfg ? 'timeout_ms' AND (jsonb_typeof(cfg -> 'timeout_ms') <> 'number' OR (cfg ->> 'timeout_ms')::integer NOT BETWEEN 1000 AND 120000) THEN errs := errs || public.reg_err_item('/config/timeout_ms', 'out_of_range', '1000 to 120000.'); END IF;
    IF cfg ? 'helo_name' AND coalesce(cfg ->> 'helo_name', '') !~ '^[A-Za-z0-9.-]{1,253}$' THEN errs := errs || public.reg_err_item('/config/helo_name', 'invalid', 'A host name.'); END IF;
  ELSE
    IF cfg ? 'public_key' AND coalesce(cfg ->> 'public_key', '') !~ '^[A-Za-z0-9_-]{80,100}$' THEN errs := errs || public.reg_err_item('/config/public_key', 'invalid', 'The VAPID public key.'); END IF;
    IF cfg ? 'subject' AND coalesce(cfg ->> 'subject', '') !~ '^(mailto:[^@\s]+@[^@\s]+|https://[^\s]+)$' THEN errs := errs || public.reg_err_item('/config/subject', 'invalid', 'mailto: or https:.'); END IF;
  END IF;
  hassecret := CASE WHEN coalesce(p_clear_secret, false) THEN false ELSE (p_secret_enc IS NOT NULL OR cur.secret_enc IS NOT NULL) END;
  IF coalesce(p_enabled, false) AND p_channel = 'smtp' THEN
    IF NOT (cfg ? 'host' AND cfg ? 'port' AND cfg ? 'tls' AND cfg ? 'from') THEN
      errs := errs || public.reg_err_item('/config', 'required', 'Host, port, TLS mode and from address before turning the stored choice on.');
    END IF;
    IF coalesce(cfg ->> 'username', '') <> '' AND NOT hassecret THEN errs := errs || public.reg_err_item('/secret', 'required', 'Enter the SMTP password before turning the stored choice on.'); END IF;
    IF coalesce(cfg ->> 'username', '') <> '' AND coalesce(cfg ->> 'tls', '') = 'none' AND coalesce((cfg ->> 'allow_plain_auth')::boolean, false) IS NOT TRUE THEN
      errs := errs || public.reg_err_item('/config/tls', 'invalid', 'TLS none would send the password in clear: use starttls or tls, or allow plain auth for a relay on the same host.');
    END IF;
  END IF;
  IF coalesce(p_enabled, false) AND p_channel = 'vapid' THEN
    IF NOT (cfg ? 'public_key' AND cfg ? 'subject') THEN errs := errs || public.reg_err_item('/config', 'required', 'Public key and subject before turning the stored choice on.'); END IF;
    IF NOT hassecret THEN errs := errs || public.reg_err_item('/secret', 'required', 'Enter the VAPID private key before turning the stored choice on.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := jsonb_build_object('enabled', cur.enabled, 'config', cur.config, 'has_secret', cur.secret_enc IS NOT NULL);
  UPDATE public.notification_transport_settings SET enabled = p_enabled, config = cfg,
    secret_enc = CASE WHEN coalesce(p_clear_secret, false) THEN NULL ELSE coalesce(p_secret_enc, secret_enc) END,
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE channel = p_channel;
  PERFORM public.log_audit_write('notification_transport_save', 'notification_transport', p_channel, before,
    jsonb_build_object('enabled', p_enabled, 'config', cfg, 'has_secret', hassecret,
      'secret_changed', p_secret_enc IS NOT NULL OR coalesce(p_clear_secret, false), 'effective_enabled', false),
    btrim(p_reason));
  RETURN public.notification_transport_json(p_channel);
END $$;

-- The catalogue gains the four types that had no matrix row. Patched in place, asserted, idempotent.
DO $do$
DECLARE def text; anchor text; repl text; target text;
BEGIN
  -- 10870 wraps the catalogue (notif_catalogue_base_10870 holds the VALUES list this patch anchors on);
  -- on a database where 12225 ran first there is no wrapper and the catalogue itself is the target.
  target := CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notif_catalogue_base_10870' AND pronamespace = 'public'::regnamespace)
    THEN 'public.notif_catalogue_base_10870()' ELSE 'public.notif_catalogue()' END;
  def := pg_get_functiondef(target::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '12225: function notif_catalogue not found'; END IF;
  IF position('expiry_radar' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)$a$;
  repl := $a$, (30, 'expiry_radar', 'registers', 'Expiry radar', 'رادار انتهاء الصلاحية', 'expiry_radar', ARRAY['holder'], false, false, false, false),
    (31, 'daily_digest', 'system', 'Daily digest', 'الملخص اليومي', 'daily_digest', ARRAY['affected_user'], false, false, false, false),
    (32, 'weekly_digest', 'system', 'Weekly digest', 'الملخص الأسبوعي', 'weekly_digest', ARRAY['affected_user'], false, false, false, false),
    (33, 'approval_digest', 'approvals', 'Approval digest', 'ملخص الاعتمادات', 'approval_digest', ARRAY['holder'], false, false, false, false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)$a$;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '12225: anchor not found in notif_catalogue'; END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN RAISE EXCEPTION '12225: anchor not unique in notif_catalogue'; END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notification_transport_json(text)', 'admin_notification_transport(text)',
    'admin_save_notification_transport(text,boolean,jsonb,text,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON notification_transport_settings TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_notification_transport(text),
      admin_save_notification_transport(text, boolean, jsonb, text, boolean, text, integer) TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, SELECT ON notification_transport_settings FROM sham_app, pmis_app;
    GRANT SELECT (channel, enabled, config, version, updated_at, updated_by) ON notification_transport_settings TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_notification_transport(text),
      admin_save_notification_transport(text, boolean, jsonb, text, boolean, text, integer) TO sham_app;
    GRANT SELECT (channel, enabled, config, version, updated_at, updated_by) ON notification_transport_settings TO sham_app;
  END IF;
END $$;

-- Data reset: the stored transport settings are configuration (KEEP), like outbound_channels.
GRANT SELECT, UPDATE ON notification_transport_settings TO pmis_reset_owner;
DO $$
DECLARE def text; n text := '''outbound_destinations'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('notification_transport_settings' IN def) = 0 AND position(n IN def) > 0 THEN
    EXECUTE replace(def, n, n || '''notification_transport_settings'', ');
  END IF;
END $$;
