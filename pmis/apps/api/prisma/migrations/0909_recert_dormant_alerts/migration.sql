-- 0909: access recertification reminders, the dormant-account alert with a configurable auto-disable, and an alert to all
-- System Admins when a System Admin is granted (S-8 of the security review; part of the security section).
--
-- WHAT THIS ADDS.
--   1. Two kinds of the generic alert rules (0342), notifications only, managed in Settings > Security > Alerts:
--      role_assignment_old {days 7..365, default 90}  fires once per working week for every current role assignment
--          (valid_to empty or in the future) older than days: the recertification reminder. Placeholders {{user}}, {{role}}, {{days}}.
--      account_dormant {days 7..365, default 90}  fires once per working week for every active account that has not
--          signed in for days (never-signed-in counts from created_at). Placeholders {{user}}, {{days}}.
--      The kind list of the table, alert_rule_params_errs() and alert_rules_run() are patched in place at anchors (0801 pattern).
--   2. An alert on the privilege change itself: a trigger on group_members, when someone joins the System Admins group,
--      writes one in-app notification (kind security_admin_granted) to every other active System Admin. No rule needed.
--   3. Dormant-account auto-disable, OFF by default and configurable in Settings: guarded setting
--      security.dormant_disable = {"enabled": false, "days": 90} with dormant_disable_state() and
--      admin_set_dormant_disable(p_enabled, p_days, p_reason, p_version) (System Admin, reason 3+, If-Match, change-only,
--      audited dormant_disable_update) and dormant_disable_run() for the daily job: while on, an active account with no
--      sign-in for days becomes disabled, one audit row dormant_account_disabled per account. Break-glass accounts and
--      System Admins are never disabled this way; re-enabling stays the manual audited action.
-- Mirror: db/sql/909_recert_dormant_alerts.sql (kept identical to prisma/migrations/0909_recert_dormant_alerts/migration.sql).
SELECT set_config('app.region_ids', '*', true);

-- 1a. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('role_assignment_old' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname,
                   replace(def, '''record_idle''', '''record_idle'', ''role_assignment_old'', ''account_dormant'''));
  END IF;
END $$;

-- 1b. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('role_assignment_old' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'role_assignment_old' OR p_kind = 'account_dormant' THEN
    IF p_params - 'days' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only days.');
    END IF;
    IF p_params ? 'days' AND (coalesce(p_params ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days')::numeric BETWEEN 7 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/params/days', 'code', 'invalid', 'message', 'days is 7 to 365.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 1c. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('role_assignment_old' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'role_assignment_old' THEN
      FOR c IN SELECT a.id AS aid, u.display_name AS uname, ro.name_en AS ren, coalesce(ro.name_ar, ro.name_en) AS rar,
                      (d - a.assigned_at::date) AS age
               FROM public.user_role_assignments a
               JOIN public.users u ON u.id = a.user_id AND u.status = 'active'
               JOIN public.roles ro ON ro.id = a.role_id
               WHERE (a.valid_to IS NULL OR a.valid_to > now())
                 AND a.assigned_at::date <= d - coalesce(nullif(r.params ->> 'days', '')::int, 90)
               ORDER BY a.assigned_at LOOP
        t_en := replace(replace(replace(r.title_en, '{{user}}', c.uname), '{{role}}', c.ren), '{{days}}', c.age::text);
        t_ar := replace(replace(replace(r.title_ar, '{{user}}', c.uname), '{{role}}', c.rar), '{{days}}', c.age::text);
        b_en := replace(replace(replace(r.body_en, '{{user}}', c.uname), '{{role}}', c.ren), '{{days}}', c.age::text);
        b_ar := replace(replace(replace(r.body_ar, '{{user}}', c.uname), '{{role}}', c.rar), '{{days}}', c.age::text);
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.aid::text, NULL,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/admin/users'), 'admin');
      END LOOP;
    ELSIF r.kind = 'account_dormant' THEN
      FOR c IN SELECT u.id AS uid2, u.display_name AS uname, (d - coalesce(u.last_login_at, u.created_at)::date) AS idle
               FROM public.users u
               WHERE u.status = 'active'
                 AND coalesce(u.last_login_at, u.created_at)::date <= d - coalesce(nullif(r.params ->> 'days', '')::int, 90)
               ORDER BY u.display_name LOOP
        t_en := replace(replace(r.title_en, '{{user}}', c.uname), '{{days}}', c.idle::text);
        t_ar := replace(replace(r.title_ar, '{{user}}', c.uname), '{{days}}', c.idle::text);
        b_en := replace(replace(r.body_en, '{{user}}', c.uname), '{{days}}', c.idle::text);
        b_ar := replace(replace(r.body_ar, '{{user}}', c.uname), '{{days}}', c.idle::text);
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.uid2::text, NULL,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/admin/users'), 'admin');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;

-- 2. the privilege-change alert: joining the System Admins group notifies every other active System Admin at once.
CREATE OR REPLACE FUNCTION trg_security_admin_granted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE u record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = NEW.group_id AND g.is_system_admins AND g.is_active) THEN RETURN NEW; END IF;
  FOR u IN SELECT gm.user_id, x.locale, (SELECT display_name FROM public.users WHERE id = NEW.user_id) AS who
           FROM public.group_members gm
           JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
           JOIN public.users x ON x.id = gm.user_id AND x.status = 'active'
           WHERE gm.user_id IS DISTINCT FROM NEW.user_id LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (u.user_id, 'in_app', 'security_admin_granted',
            CASE WHEN u.locale = 'ar' THEN 'منح صلاحية مدير نظام: ' || u.who ELSE 'System Admin granted: ' || u.who END,
            CASE WHEN u.locale = 'ar'
                 THEN 'انضم ' || u.who || ' إلى مجموعة مديري النظام. إن لم يكن ذلك مقصودًا فأزله وراجع سجل التدقيق.'
                 ELSE u.who || ' joined the System Admins group. If this was not intended, remove the membership and review the audit log.' END,
            '/admin/users', 'admin');
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_group_members_admin_granted ON public.group_members;
CREATE TRIGGER a_group_members_admin_granted AFTER INSERT ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION trg_security_admin_granted();

-- 3. dormant-account auto-disable (off by default): guarded setting + state/set functions + the daily run.
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.dormant_disable', '{"enabled": false, "days": 90}'::jsonb,
        'S-8 (0909): dormant-account auto-disable. Changed only through admin_set_dormant_disable.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_dormant_disable ON settings;
DROP TRIGGER IF EXISTS b_settings_dormant_disable_update ON settings;
DROP TRIGGER IF EXISTS b_settings_dormant_disable_delete ON settings;
CREATE TRIGGER b_settings_dormant_disable BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.dormant_disable') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dormant_disable_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.dormant_disable' OR NEW.key = 'security.dormant_disable') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dormant_disable_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.dormant_disable') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION dormant_disable_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d integer;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.dormant_disable';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  BEGIN d := (v ->> 'days')::integer; EXCEPTION WHEN OTHERS THEN d := NULL; END;
  RETURN jsonb_build_object('enabled', coalesce((v ->> 'enabled')::boolean, false), 'days', coalesce(d, 90));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('enabled', false, 'days', 90);
END $$;

CREATE OR REPLACE FUNCTION dormant_disable_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the dormant-account policy.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.dormant_disable';
  RETURN jsonb_build_object(
    'enabled', public.dormant_disable_value() -> 'enabled',
    'days', public.dormant_disable_value() -> 'days',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.dormant_disable'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_dormant_disable(p_enabled boolean, p_days integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before_cfg jsonb; after_cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the dormant-account policy.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_days IS NULL OR p_days < 7 OR p_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('fields', jsonb_build_array(jsonb_build_object('path', '/days', 'code', 'invalid', 'message', 'days is 7 to 365.'))));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.dormant_disable', '{"enabled": false, "days": 90}'::jsonb,
          'S-8 (0909): dormant-account auto-disable. Changed only through admin_set_dormant_disable.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.dormant_disable' FOR UPDATE;
  cur := public.dormant_disable_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.dormant_disable_value();
  after_cfg := jsonb_build_object('enabled', coalesce(p_enabled, false), 'days', p_days);
  IF before_cfg = after_cfg THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the dormant-account policy in force.'));
  END IF;
  UPDATE public.settings
     SET value = after_cfg, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.dormant_disable';
  res := public.dormant_disable_state();
  PERFORM public.log_audit_write('dormant_disable_update', 'setting', 'security.dormant_disable', before_cfg, after_cfg, btrim(p_reason));
  RETURN res;
END $$;

-- The daily run (jobs.service calls it next to alert_rules_run). While the switch is on, an active account with no sign-in
-- for `days` becomes disabled. Break-glass accounts and System Admins are never disabled this way. Returns the count.
CREATE OR REPLACE FUNCTION dormant_disable_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; u record; n integer := 0;
BEGIN
  cfg := public.dormant_disable_value();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  FOR u IN SELECT u2.id, u2.display_name FROM public.users u2
           WHERE u2.status = 'active' AND NOT u2.is_break_glass
             AND coalesce(u2.last_login_at, u2.created_at) <= now() - make_interval(days => (cfg ->> 'days')::int)
             AND NOT coalesce(public.app_user_is_system_admin(u2.id), false)
           ORDER BY u2.display_name LOOP
    UPDATE public.users SET status = 'disabled', updated_at = clock_timestamp() WHERE id = u.id AND status = 'active';
    IF FOUND THEN
      n := n + 1;
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('dormant_account_disabled', 'user', u.id::text,
              jsonb_build_object('user', u.display_name, 'days', (cfg ->> 'days')::int),
              'S-8 (0909): no sign-in for the configured number of days (security.dormant_disable).');
    END IF;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['trg_security_admin_granted()', 'dormant_disable_value()', 'dormant_disable_state()', 'admin_set_dormant_disable(boolean, integer, text, integer)', 'dormant_disable_run()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dormant_disable_state(), admin_set_dormant_disable(boolean, integer, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION trg_security_admin_granted(), dormant_disable_value(), dormant_disable_run() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('recert_dormant_alerts_applied', 'workflow', NULL,
        jsonb_build_object('kinds', jsonb_build_array('role_assignment_old', 'account_dormant'), 'trigger', 'security_admin_granted',
          'setting', 'security.dormant_disable', 'enabled', false, 'days', 90,
          'write', 'admin_set_dormant_disable', 'audit', jsonb_build_array('dormant_disable_update', 'dormant_account_disabled')),
        'S-8 (0909): recertification reminders, the dormant-account alert with a configurable auto-disable (off), and an alert to all System Admins when a System Admin is granted.');
