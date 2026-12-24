-- 10182: the settings-of-settings section (S2-6; contract 0.15.10182).
-- Mirror: db/sql/10182_settings_system.sql (kept byte-identical).
--
-- WHAT THIS ADDS.
--   (A) Six personal settings dimensions in ui_pref_options() / ui_pref_defaults() (0842-style patch, anchored on
--       settings_mode): settings_default_page ('start', 'all', 'last'; default 'start'), settings_show_goals,
--       settings_show_changed_by_others, settings_show_changed_dots, settings_show_defaults, settings_search_shortcut
--       (all 'on' / 'off'; default 'on'). The goals strip and the "changed by others" block are read by the S2-4 start
--       page when it lands; the default page, the dots toggle, the show-defaults toggle and the '/' shortcut are wired
--       by the web in this PR.
--   (B) The guarded setting settings.system (279 pattern): {notify: {enabled, channel, sensitive}, version}.
--       The sensitive-change notification (must-have م-13): off by default; channel in_app (default) or email; the
--       sensitive list defaults to all five categories (security, identity, mail-policy, retention, pmo). Read by
--       System Admins and delegates of admin.settings view; written only through admin_set_settings_system
--       (admin.settings edit for all regions, a reason, If-Match, one audit row with before and after).
--   (C) The notification itself: a trigger on audit_log fires when a setting in the sensitive list changes and calls
--       notify_admins() — the one call that notifies the System Admins (9486), so the policy gate, the channel
--       matrix, the rate cap and the fanout to matrix-subscribed roles and groups apply as for every producer. The
--       portfolio board (P2-4) receives it through its group subscription in the Alerts > Policy matrix; the System
--       Admins group is on by default. With channel email the trigger also mails the System Admins through the
--       engine's own mail_to_system_admins(), unless the kind would already be mailed by mail_on_notification
--       (matrix e-mail on, or listed in mail.notification_kinds) — so there is never a second mail. A failure to
--       notify never breaks the change that notified (the emission is exception-safe, as mail_on_notification is).
--       The sensitive mapping: security = keys starting with 'security' (security.*, security_alerts); identity =
--       ui.identity, ui.product_name and identity.*; mail-policy = mail.policy, mail.notification_kinds;
--       retention = logs.retention and any key containing 'retention'; pmo = pmo.* (the PMO setting audit keys,
--       which the PMO column writes when its pages land). A retention reduction ALSO raises the existing mandatory
--       retention_reduced alert (0045) — the sensitive-change notice is a second, detailed notice, not a replacement.
--   (D) The catalogue type for the kind (144 pattern): 'sensitive_setting_changed' (category security, System Admins
--       only, mandatory and immediate like every security type, no rate cap for the security category) — so the Alerts > Policy page shows the row
--       and its channels and recipient cells, and the kind is governed instead of passing through ungoverned.
--
-- Idempotent in-place patches (as 0842/0581/529): each stored function text is edited only when the addition is
-- missing. No table, no column, no permission, no role or grant change beyond the EXECUTE grants below.

-- (A) The six personal dimensions.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('settings_default_page' IN def) = 0 THEN
    -- Insert before settings_mode, preserving its exact text: on a fresh database this
    -- migration (10182) sorts before 9641_confirm_prefs, whose patch anchors on
    -- 'settings_mode', ARRAY['basic', 'advanced']) and must still find it; on an existing
    -- database 9641 already ran and the anchor ends with a comma instead.
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_default_page', ARRAY['start', 'all', 'last'],
    'settings_show_goals', ARRAY['on', 'off'],
    'settings_show_changed_by_others', ARRAY['on', 'off'],
    'settings_show_changed_dots', ARRAY['on', 'off'],
    'settings_show_defaults', ARRAY['on', 'off'],
    'settings_search_shortcut', ARRAY['on', 'off'],
    'settings_mode', ARRAY['basic', 'advanced'])$c$);
    ELSIF position($c$'settings_mode', ARRAY['basic', 'advanced'],$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'],$c$, $c$'settings_default_page', ARRAY['start', 'all', 'last'],
    'settings_show_goals', ARRAY['on', 'off'],
    'settings_show_changed_by_others', ARRAY['on', 'off'],
    'settings_show_changed_dots', ARRAY['on', 'off'],
    'settings_show_defaults', ARRAY['on', 'off'],
    'settings_search_shortcut', ARRAY['on', 'off'],
    'settings_mode', ARRAY['basic', 'advanced'],$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('settings_default_page' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "settings_default_page": "start", "settings_show_goals": "on", "settings_show_changed_by_others": "on", "settings_show_changed_dots": "on", "settings_show_defaults": "on", "settings_search_shortcut": "on"');
    EXECUTE def;
  END IF;
END $$;

SELECT set_config('app.region_ids', '*', true);

-- (B) The guarded setting settings.system.
CREATE OR REPLACE FUNCTION settings_system_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"notify": {"enabled": false, "channel": "in_app", "sensitive": ["security", "identity", "mail-policy", "retention", "pmo"]}}'::jsonb
$$;

-- Checks one notify object; appends field errors to errs. A later migration only adds a branch.
CREATE OR REPLACE FUNCTION settings_system_validate(p_notify jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; v text; seen text[] := '{}';
BEGIN
  IF p_notify IS NULL OR jsonb_typeof(p_notify) <> 'object' THEN
    RETURN public.reg_err_item('/notify', 'required', 'An object with the notification setting.') || '[]'::jsonb;
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_notify) LOOP
    IF k NOT IN ('enabled', 'channel', 'sensitive') THEN errs := errs || public.reg_err_item('/notify/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF p_notify ? 'enabled' AND jsonb_typeof(p_notify -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/notify/enabled', 'invalid', 'true or false.');
  END IF;
  IF p_notify ? 'channel' AND (p_notify ->> 'channel') NOT IN ('in_app', 'email') THEN
    errs := errs || public.reg_err_item('/notify/channel', 'invalid', 'in_app or email.');
  END IF;
  IF p_notify ? 'sensitive' THEN
    IF jsonb_typeof(p_notify -> 'sensitive') <> 'array' THEN
      errs := errs || public.reg_err_item('/notify/sensitive', 'invalid', 'A list of sensitive settings.');
    ELSE
      FOR v IN SELECT jsonb_array_elements_text(p_notify -> 'sensitive') LOOP
        IF v NOT IN ('security', 'identity', 'mail-policy', 'retention', 'pmo') THEN
          errs := errs || public.reg_err_item('/notify/sensitive', 'invalid', 'security, identity, mail-policy, retention or pmo.');
        ELSIF v = ANY (seen) THEN
          errs := errs || public.reg_err_item('/notify/sensitive', 'invalid', 'Each sensitive setting once.');
        ELSE seen := seen || v;
        END IF;
      END LOOP;
    END IF;
  END IF;
  RETURN errs;
END $$;

-- GET /settings/system: {notify, version, updated_at?, updated_by?}; fields missing from the stored value take the seed.
CREATE OR REPLACE FUNCTION settings_system_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; d jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'settings system: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('admin.settings', 'view') THEN RAISE EXCEPTION 'settings system: admin.settings view required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'settings.system';
  d := public.settings_system_seed();
  d := jsonb_set(d, '{notify}', (d -> 'notify') || coalesce(s.value -> 'notify', '{}'::jsonb));
  RETURN jsonb_build_object('notify', d -> 'notify', 'version', coalesce((s.value ->> 'version')::integer, 0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

-- PUT /settings/system. p_body = {notify: {...}} (closed; a partial notify object is merged over the current value); the reason apart.
CREATE OR REPLACE FUNCTION admin_set_settings_system(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; merged jsonb; iv integer; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('settings.system', jsonb_build_object('notify', public.settings_system_seed() -> 'notify', 'version', 0),
          'Settings of settings: the sensitive-change notification (migration 10182).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'settings.system' FOR UPDATE;
  cur := public.settings_system_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with notify.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k <> 'notify' THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  errs := errs || public.settings_system_validate(p_body -> 'notify');
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  merged := (cur -> 'notify') || coalesce(p_body -> 'notify', '{}'::jsonb);

  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'settings.system';
  UPDATE public.settings SET value = jsonb_build_object('notify', merged, 'version', iv + 1), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'settings.system';
  res := public.settings_system_json();
  PERFORM public.log_audit_write('settings_system_update', 'setting', 'settings.system', cur -> 'notify', res -> 'notify', btrim(p_reason));
  RETURN res;
END $$;

-- the key changes only through its audited door (as the other guarded settings); an UPDATE is guarded on the old and the new key
CREATE TRIGGER b_settings_system_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'settings.system') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_system_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'settings.system' OR NEW.key = 'settings.system') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_system_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'settings.system') EXECUTE FUNCTION settings_guarded_keys();

-- (C) The sensitive-change notification: a trigger on audit_log.
-- The category mapping. 'security' covers security.* and security_alerts; 'identity' covers the Identity tab
-- (ui.identity, ui.product_name); 'mail-policy' covers the mail policy and the mailed kinds; 'retention' covers
-- logs.retention and any key containing 'retention'; 'pmo' covers the PMO setting keys (pmo.*).
CREATE OR REPLACE FUNCTION settings_system_is_sensitive(p_key text, p_sensitive jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(coalesce(p_sensitive, '[]'::jsonb)) c
    WHERE (c = 'security' AND p_key LIKE 'security%')
       OR (c = 'identity' AND (p_key = 'ui.identity' OR p_key = 'ui.product_name' OR p_key LIKE 'identity.%' OR p_key LIKE 'ui.identity.%'))
       OR (c = 'mail-policy' AND (p_key IN ('mail.policy', 'mail.notification_kinds') OR p_key LIKE 'mail.policy.%'))
       OR (c = 'retention' AND (p_key = 'logs.retention' OR p_key LIKE '%retention%'))
       OR (c = 'pmo' AND p_key LIKE 'pmo.%')
  )
$$;

-- AFTER INSERT on audit_log (setting rows only): notify the System Admins when a sensitive setting changed.
-- The setting itself ('settings.system') matches no category, so saving it never notifies about itself.
-- Exception-safe: a failure to notify (no actor context during a migration, a mail failure) is logged to the System
-- Log and never breaks the change that notified.
CREATE OR REPLACE FUNCTION settings_system_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; notify_cfg jsonb; who text; title text; body text; link text := '/admin/settings/data/changes';
BEGIN
  IF NEW.entity_type IS DISTINCT FROM 'setting' THEN RETURN NEW; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'settings.system';
  notify_cfg := coalesce(cfg -> 'notify', public.settings_system_seed() -> 'notify');
  IF coalesce((notify_cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN NEW; END IF;
  IF NOT public.settings_system_is_sensitive(NEW.entity_id, notify_cfg -> 'sensitive') THEN RETURN NEW; END IF;
  SELECT coalesce(u.display_name, 'Someone') INTO who FROM public.users u WHERE u.id = NEW.actor_id;
  title := 'Sensitive setting changed: ' || NEW.entity_id;
  body := who || ' changed ' || NEW.entity_id || ' (' || NEW.action || ')'
    || CASE WHEN NEW.reason IS NOT NULL AND btrim(NEW.reason) <> '' THEN ': ' || left(NEW.reason, 500) ELSE '' END;
  BEGIN
    PERFORM public.notify_admins('sensitive_setting_changed', 'setting', NULL, title, left(body, 2000), link);
    IF (notify_cfg ->> 'channel') = 'email'
       AND NOT coalesce(public.notif_policy_email('sensitive_setting_changed'), false)
       AND NOT (coalesce(public.log_setting('mail.notification_kinds', '[]'::jsonb), '[]'::jsonb) ? 'sensitive_setting_changed') THEN
      PERFORM public.mail_to_system_admins('notification.sensitive_setting_changed', '[PMIS] ' || title,
        body || E'\n\nOpen: {{app_url}}' || link || E'\n\nYou receive this because a sensitive setting changed.',
        'sensitive-setting:' || NEW.id::text, jsonb_build_object('via', 'settings.system'));
    END IF;
  EXCEPTION WHEN others THEN
    PERFORM public.log_system_write('warn', 'settings', 'sensitive-change notice not sent',
      jsonb_build_object('audit_id', NEW.id, 'key', NEW.entity_id, 'error', left(SQLERRM, 200)), NEW.actor_id, NULL);
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS z_audit_sensitive_notify ON audit_log;
CREATE TRIGGER z_audit_sensitive_notify AFTER INSERT ON audit_log FOR EACH ROW
  WHEN (NEW.entity_type = 'setting') EXECUTE FUNCTION settings_system_notify();

-- (D) The catalogue type for the kind (144 pattern): the Alerts > Policy page shows the row, the kind is governed
-- (switch, channels, fanout) instead of passing through ungoverned, and the security category keeps it out of the
-- rate cap. Mandatory and immediate like every security type (its own on/off is settings.system); e-mail is off
-- by default here: the channel is owned by settings.system, not by this default.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('sensitive_setting_changed' IN def) = 0 THEN
    IF position(') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)' IN def) = 0 THEN
      RAISE EXCEPTION 'notif_catalogue: the VALUES closing anchor was not found';
    END IF;
    def := replace(def, ') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)',
      ',' || E'\n    (26, ''sensitive_setting_changed'', ''security'', ''Sensitive setting changed'', ''تغيّر إعداد حسّاس'', ''sensitive_setting_changed'', ARRAY[''system_admins''], true, true, true, false)'
      || E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)');
    EXECUTE def;
  END IF;
END $$;

-- Every new function is SECURITY DEFINER with search_path = pg_catalog, public, pg_temp, owned by pmis_definer, PUBLIC revoked;
-- pmis_app executes the reader and the door only. No table is added.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_system_seed()', 'settings_system_validate(jsonb)', 'settings_system_json()', 'admin_set_settings_system(jsonb,text,integer)', 'settings_system_is_sensitive(text,jsonb)', 'settings_system_notify()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_system_json()', 'admin_set_settings_system(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- (E) The settings.system key declared in the central registry (9639), so the completeness
-- check stays empty and an admin sees the key in one place. Guarded: on a fresh install this
-- migration (10182) runs before the registry (9639) in lexical order, so
-- 9944_settings_system_registry_guard declares the key there; on an existing install the
-- insert below runs. Same row, same default; ON CONFLICT keeps whichever landed first.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('settings.system', 'settings', 'object', '{"notify": {"enabled": false, "channel": "in_app", "sensitive": ["security", "identity", "mail-policy", "retention", "pmo"]}, "version": 0}'::jsonb, 'admin_set_settings_system', '/settings/data/system', 'The settings of the Settings (migration 10182): the sensitive-change notification - on or off (off by default), the channel (in_app or email) and the sensitive categories (security, identity, mail-policy, retention, pmo; all by default). A change to a sensitive key notifies the System Admins through the central notifications path.', 'settings system (10182): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["notify","version"]}'::jsonb, '{"control":"json","section":"data/system","label_en":"Settings system","label_ar":"نظام الإعدادات","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/system","en":"Settings system screen","ar":"شاشة نظام الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
