-- 10340_settings_reset (contract 0.15.10342, C2-3): reset at section and system level, and the gate key for a system reset.
-- Mirror: apps/api/prisma/migrations/10340_settings_reset/migration.sql (kept identical).
--
-- A section reset restores that section's settings to their shipped values; a system reset restores every section at once. The shipped values are
-- derived at runtime, never hardcoded: the system values from system_values_catalogue() (timing, knowledge and backup rows are picked up
-- automatically when a later group adds them), the interface features from ui_features_seed(), the notification policy from its stored seed
-- {"version": 0}, the idle-task alert from its stored seed {"enabled": true, "version": 0} and the dashboard's stale idle days from its shipped 2.
-- The security tab has no catalogue section, so a system reset never touches it; identity and brand reset separately by their own decision; personal
-- settings live in users.ui_prefs, not in the settings table, so they are out of reach by construction.
-- Adds only functions and one seeded key. No table, no RLS change, no role, no permission key.
--   1. settings_reset_catalogue(): the section, key, shipped value and (for one field of a stored object) the field of every resettable setting.
--   2. settings_reset_catalogue_json() / settings_reset_preview(p_section) / settings_reset_all_preview(): the catalogue and the dry runs:
--      what would change, with the value now and the shipped value. A section with no catalogue entries answers 422
--      (field error /section:nothing_to_reset, naming the resettable sections).
--   3. settings_reset_section(p_section, p_reason) / settings_reset_all(p_reason): the resets. One audit row per reset key
--      (settings_reset, before and after); reset-all adds one aggregate row and tells the System Admins in-app. A versioned value is written back
--      with its version moved by one, so a stale save is refused after a reset.
--   4. settings_allow_system_reset_json() / admin_set_allow_system_reset(p_enabled, p_reason): the gate key in the settings of settings: whether
--      a System Admin may reset all settings at once. Seeded true.
-- Rights: a section reset needs admin.settings edit for all regions and a reason; a system reset needs a System Admin, a step-up, a reason and the
-- gate key open. The previews ask the same rights as the reset they preview, so a hidden setting's value is never shown to a caller who may not
-- see it. Every new function is SECURITY DEFINER with search_path = pg_catalog, public, owned by pmis_definer, PUBLIC revoked; pmis_app executes
-- the readers and the doors only.

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. Rights of the definer role
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON groups, group_members, users TO pmis_definer;
GRANT INSERT ON notifications TO pmis_definer;
GRANT INSERT ON audit_log TO pmis_definer;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The catalogue
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_reset_catalogue() RETURNS TABLE (section text, key text, shipped jsonb, field text)
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT 'data/values'::text, e ->> 'key', e -> 'default', NULL::text
    FROM jsonb_array_elements(public.system_values_catalogue()) e
  UNION ALL
  SELECT 'data/values', 'settings.allow_system_reset', 'true'::jsonb, NULL
  UNION ALL
  SELECT 'screens/interface', 'ui.features', jsonb_build_object('sections', public.ui_features_seed(), 'version', 0), NULL
  UNION ALL
  SELECT 'alerts/policy', 'notifications.policy', '{"version": 0}'::jsonb, NULL
  UNION ALL
  SELECT 'workflow/idle', 'tasks.idle_alert', '{"enabled": true, "version": 0}'::jsonb, NULL
  UNION ALL
  SELECT 'workflow/idle', 'dashboard.settings', '2'::jsonb, 'stale_idle_days'
  ORDER BY 1, 2
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The previews (dry run)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_reset_catalogue_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'settings reset: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin may read the shipped values.'));
  END IF;
  RETURN (SELECT jsonb_build_object('sections', coalesce(jsonb_agg(jsonb_build_object('section', section, 'entries',
    (SELECT coalesce(jsonb_agg(jsonb_build_object('key', key, 'shipped', shipped, 'field', field) ORDER BY key), '[]'::jsonb)
       FROM public.settings_reset_catalogue() c WHERE c.section = s.section)) ORDER BY section), '[]'::jsonb))
    FROM (SELECT DISTINCT section FROM public.settings_reset_catalogue()) s);
END
$$;

CREATE OR REPLACE FUNCTION settings_reset_preview(p_section text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  entries jsonb := '[]'::jsonb;
  r record; cur jsonb; before_v jsonb; after_v jsonb; changed boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'settings reset: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT EXISTS (SELECT 1 FROM public.settings_reset_catalogue() WHERE section = p_section) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/section', 'nothing_to_reset',
      'This section has no settings to reset. Resettable sections: ' || (SELECT string_agg(DISTINCT section, ', ' ORDER BY section) FROM public.settings_reset_catalogue()) || '.')));
  END IF;
  FOR r IN SELECT * FROM public.settings_reset_catalogue() WHERE section = p_section ORDER BY key LOOP
    SELECT value INTO cur FROM public.settings WHERE key = r.key;
    IF r.field IS NULL THEN
      before_v := cur;
      after_v := r.shipped;
      -- the version moves when the setting is written back, so it is ignored when deciding whether the setting already holds its shipped value
      IF after_v ? 'version' AND cur IS NOT NULL THEN
        after_v := jsonb_set(after_v, '{version}', to_jsonb(coalesce((cur ->> 'version')::integer, 0) + 1));
      END IF;
      changed := cur IS NOT NULL AND (CASE WHEN jsonb_typeof(cur) = 'object' THEN cur - 'version' ELSE cur END) IS DISTINCT FROM (CASE WHEN jsonb_typeof(r.shipped) = 'object' THEN r.shipped - 'version' ELSE r.shipped END);
    ELSE
      -- the only field row today is dashboard.settings.stale_idle_days; its effective value (the shipped default merged in) comes from its reader
      before_v := public.dashboard_settings_cfg() -> r.field;
      after_v := r.shipped;
      changed := (before_v)::text IS DISTINCT FROM (r.shipped)::text;
    END IF;
    IF changed THEN
      entries := entries || jsonb_build_object('key', r.key, 'before', before_v, 'after', after_v, 'field', r.field);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('section', p_section, 'entries', entries);
END
$$;

CREATE OR REPLACE FUNCTION settings_reset_all_preview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  sections jsonb := '[]'::jsonb;
  s text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'settings reset: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin may reset all settings at once.'));
  END IF;
  FOR s IN SELECT DISTINCT section FROM public.settings_reset_catalogue() ORDER BY section LOOP
    sections := sections || public.settings_reset_preview(s);
  END LOOP;
  RETURN jsonb_build_object('sections', sections);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The resets
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settings_reset_section(p_section text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  preview jsonb; e jsonb; r record; cur jsonb; new_v jsonb; reset_keys text[] := ARRAY[]::text[];
  actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  -- the rows of the section are locked first (one lock order: key), so two resets cannot interleave; the preview then reads the locked rows
  PERFORM 1 FROM public.settings WHERE key IN (SELECT key FROM public.settings_reset_catalogue() WHERE section = p_section) ORDER BY key FOR UPDATE;
  preview := public.settings_reset_preview(p_section);
  FOR e IN SELECT x FROM jsonb_array_elements(preview -> 'entries') x LOOP
    SELECT * INTO r FROM public.settings_reset_catalogue() WHERE section = p_section AND key = e ->> 'key';
    SELECT value INTO cur FROM public.settings WHERE key = e ->> 'key';
    IF r.field IS NULL THEN
      new_v := e -> 'after';
      INSERT INTO public.settings (key, value, description, updated_by, updated_at)
      VALUES (e ->> 'key', new_v, 'Reset to the shipped value (migration 10340).', actor, clock_timestamp())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    ELSE
      new_v := jsonb_set(cur, ARRAY[r.field], e -> 'after');
      IF new_v ? 'version' THEN
        new_v := jsonb_set(new_v, '{version}', to_jsonb(coalesce((cur ->> 'version')::integer, 0) + 1));
      END IF;
      UPDATE public.settings SET value = new_v, updated_by = actor, updated_at = clock_timestamp() WHERE key = e ->> 'key';
    END IF;
    PERFORM public.log_audit_write('settings_reset', 'setting', e ->> 'key', e -> 'before', e -> 'after', btrim(p_reason));
    reset_keys := reset_keys || (e ->> 'key');
  END LOOP;
  RETURN jsonb_build_object('section', p_section, 'reset', to_jsonb(reset_keys), 'count', coalesce(array_length(reset_keys, 1), 0));
END
$$;

CREATE OR REPLACE FUNCTION settings_reset_all(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  s text; one jsonb; reset_keys text[] := ARRAY[]::text[]; sections_done text[] := ARRAY[]::text[];
  actor uuid := public.app_actor(); who text; u uuid; gate jsonb; n int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin may reset all settings at once.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT value INTO gate FROM public.settings WHERE key = 'settings.allow_system_reset';
  IF gate IS NOT NULL AND (gate #>> '{}')::boolean IS NOT TRUE THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'System reset is turned off (settings.allow_system_reset). Turn it on to reset all settings.'));
  END IF;
  FOR s IN SELECT DISTINCT section FROM public.settings_reset_catalogue() ORDER BY section LOOP
    one := public.settings_reset_section(s, p_reason);
    sections_done := sections_done || s;
    reset_keys := reset_keys || ARRAY(SELECT jsonb_array_elements_text(one -> 'reset'));
  END LOOP;
  n := coalesce(array_length(reset_keys, 1), 0);
  PERFORM public.log_audit_write('settings_reset', 'setting', 'all',
    '{}'::jsonb, jsonb_build_object('sections', to_jsonb(sections_done), 'keys', to_jsonb(reset_keys), 'count', n), btrim(p_reason));
  IF n > 0 THEN
    SELECT u2.display_name || coalesce(' (' || nullif(btrim(u2.employee_id), '') || ')', '') INTO who FROM public.users u2 WHERE u2.id = actor;
    FOR u IN SELECT DISTINCT gm.user_id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND NOT x.is_break_glass LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'security_alert', 'Settings: all settings were reset',
              'Reset by ' || coalesce(who, 'a System Admin') || '. Reason: ' || left(btrim(p_reason), 500) || '. ' || n || ' settings restored to their shipped values.',
              '/admin/settings/data/changes');
    END LOOP;
  END IF;
  RETURN jsonb_build_object('sections', to_jsonb(sections_done), 'reset', to_jsonb(reset_keys), 'count', n);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The gate key: whether a System Admin may reset all settings at once
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('settings.allow_system_reset', 'true'::jsonb, 'Whether a System Admin may reset all settings at once (migration 10340).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION settings_allow_system_reset_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((SELECT (s.value #>> '{}')::boolean FROM public.settings s WHERE s.key = 'settings.allow_system_reset'), true))
$$;

CREATE OR REPLACE FUNCTION admin_set_allow_system_reset(p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin may allow or forbid a system reset.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('settings.allow_system_reset', to_jsonb(p_enabled), 'Whether a System Admin may reset all settings at once (migration 10340).', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO cur FROM public.settings WHERE key = 'settings.allow_system_reset' FOR UPDATE;
  UPDATE public.settings SET value = to_jsonb(p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'settings.allow_system_reset';
  PERFORM public.log_audit_write('allow_system_reset_update', 'setting', 'settings.allow_system_reset', cur, to_jsonb(p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('enabled', p_enabled);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Ownership and rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_reset_catalogue()', 'settings_reset_catalogue_json()', 'settings_reset_preview(text)', 'settings_reset_all_preview()',
    'settings_reset_section(text,text)', 'settings_reset_all(text)',
    'settings_allow_system_reset_json()', 'admin_set_allow_system_reset(boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_reset_catalogue_json()', 'settings_reset_preview(text)', 'settings_reset_all_preview()',
      'settings_reset_section(text,text)', 'settings_reset_all(text)',
      'settings_allow_system_reset_json()', 'admin_set_allow_system_reset(boolean,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_reset_applied', 'workflow', NULL,
        jsonb_build_object('settings_reset', 'section and system reset with the gate key settings.allow_system_reset; read-only defaults reference on Settings > Data > Defaults'),
        'Settings reset (migration 10340, contract 0.15.10342).');
