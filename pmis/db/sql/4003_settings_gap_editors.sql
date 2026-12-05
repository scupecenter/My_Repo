-- 4003_settings_gap_editors (settings editable-values audit): every seeded setting value has an editor. This migration adds the audited
--   doors for the eight non-security plus the three audit-visibility keys this screen owns (forms.blank_rows.DN/RN/PAC are three keys written by one door): approvals.digest,
--   imports.master_order_status_derived, trip.settings, views.om_team_assigned, dashboard.manual_items.roles, the form blank rows,
--   calc.timezone and dashboard.exclude_overrides. The census also found logs.audit.entity_modules,
--   logs.audit.full_reader_roles and logs.audit.team_lead_roles unedited; they are security-adjacent (audit visibility) and stay code-only
--   unless the owner says otherwise. calc.ptw_hse_check_keys is not a gap: migration 017 (owner answer Q78) deleted it and no code reads it.
--   drafts.retention_days, calc.gate_lock_exempt_tasks, calc.milestone_ge_gate and dashboard.health_approved_factors are edited by the
--   System values screen (migrations 2785-2792), not duplicated here. Every door needs `admin.settings` edit for all regions plus a
--   reason, validates a closed body, writes with audit and (for the two versioned objects) an If-Match version.
--   invitations.expiry_hours is NOT here: it is security-adjacent (how long an invite link lives) and stays code-only unless the owner
--   says otherwise (audit doc docs/spec/settings-editable-values-audit.md).
--
-- 9. logs.audit.entity_modules: which module an audit row's entity type belongs to (who may read the row). An object type -> module key.
CREATE OR REPLACE FUNCTION admin_set_audit_entity_modules(p_map jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb; k text; v text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_map) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/map', 'invalid', 'An object of entity type to module key.')));
  END IF;
  FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(p_map) LOOP
    IF btrim(k) = '' OR btrim(v) = '' OR jsonb_typeof(p_map -> k) <> 'string' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/map', 'invalid', 'Every entry maps a non-empty entity type to a non-empty module key.')));
    END IF;
  END LOOP;
  before_ := public.calc_setting('logs.audit.entity_modules', '{}'::jsonb);
  UPDATE public.settings SET value = p_map, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'logs.audit.entity_modules';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'logs.audit.entity_modules', jsonb_build_object('value', before_), jsonb_build_object('value', p_map), btrim(p_reason));
  RETURN jsonb_build_object('map', p_map);
END $$;

-- 10. logs.audit.full_reader_roles: role codes whose holders read the whole Audit Log. Roles must exist.
CREATE OR REPLACE FUNCTION admin_set_audit_full_reader_roles(p_roles jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_roles) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/roles', 'invalid', 'A list of role codes.')));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_roles) x WHERE NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = x)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/roles', 'invalid', 'Every role code must exist.')));
  END IF;
  before_ := public.calc_setting('logs.audit.full_reader_roles', '["PM"]'::jsonb);
  UPDATE public.settings SET value = p_roles, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'logs.audit.full_reader_roles';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'logs.audit.full_reader_roles', jsonb_build_object('value', before_), jsonb_build_object('value', p_roles), btrim(p_reason));
  RETURN jsonb_build_object('roles', p_roles);
END $$;

-- 11. logs.audit.team_lead_roles: role codes of the Team Leads (their own modules and regions). Roles must exist.
CREATE OR REPLACE FUNCTION admin_set_audit_team_lead_roles(p_roles jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_roles) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/roles', 'invalid', 'A list of role codes.')));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_roles) x WHERE NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = x)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/roles', 'invalid', 'Every role code must exist.')));
  END IF;
  before_ := public.calc_setting('logs.audit.team_lead_roles', '[]'::jsonb);
  UPDATE public.settings SET value = p_roles, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'logs.audit.team_lead_roles';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'logs.audit.team_lead_roles', jsonb_build_object('value', before_), jsonb_build_object('value', p_roles), btrim(p_reason));
  RETURN jsonb_build_object('roles', p_roles);
END $$;

-- The keys change only through these doors (settings_guarded_keys), like ui.features and calendar.official_confirmed.

-- A helper: true when the value is a jsonb array whose every entry is a non-empty string.
CREATE OR REPLACE FUNCTION settings_str_array_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p IS NOT NULL AND jsonb_typeof(p) = 'array'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p) e WHERE jsonb_typeof(e.value) <> 'string' OR btrim(e.value #>> '{}') = '')
$$;

-- 1. approvals.digest {enabled, stale_days, registers, version}: the registers map is kept; only enabled and stale_days change here.
CREATE OR REPLACE FUNCTION admin_set_approval_digest(p_enabled boolean, p_stale_days integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; iv integer; merged jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL OR p_stale_days IS NULL OR p_stale_days < 1 OR p_stale_days > 90 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/stale_days', 'out_of_range', 'From 1 to 90 days.')));
  END IF;
  cur := public.calc_setting('approvals.digest', '{"enabled": true, "version": 0, "stale_days": 3, "registers": {}}'::jsonb);
  iv := coalesce((cur ->> 'version')::integer, 0);
  IF p_version IS NOT NULL AND p_version <> iv THEN PERFORM public.wf_err('precondition_failed'); END IF;
  merged := jsonb_build_object('enabled', p_enabled, 'stale_days', p_stale_days, 'registers', coalesce(cur -> 'registers', '{}'::jsonb), 'version', iv + 1);
  UPDATE public.settings SET value = merged, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'approvals.digest';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'approvals.digest', jsonb_build_object('value', cur), jsonb_build_object('value', merged), btrim(p_reason));
  RETURN merged;
END $$;

-- 2. dashboard.manual_items.roles (Q118): role codes whose holders enter the manual percentage of the central Project Status items.
CREATE OR REPLACE FUNCTION admin_set_manual_items_roles(p_roles jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_roles) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/roles', 'invalid', 'A list of role codes.')));
  END IF;
  before_ := public.calc_setting('dashboard.manual_items.roles', '["PM"]'::jsonb);
  UPDATE public.settings SET value = p_roles, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'dashboard.manual_items.roles';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'dashboard.manual_items.roles', jsonb_build_object('value', before_), jsonb_build_object('value', p_roles), btrim(p_reason));
  RETURN jsonb_build_object('roles', p_roles);
END $$;

-- 3. forms.blank_rows.<kind>: the blank rows a CW form prints after its last line (DN, RN, PAC).
CREATE OR REPLACE FUNCTION admin_set_form_blank_rows(p_form text, p_rows integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_form IS NULL OR p_form NOT IN ('DN', 'RN', 'PAC') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form', 'invalid', 'One of DN, RN, PAC.')));
  END IF;
  IF p_rows IS NULL OR p_rows < 0 OR p_rows > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'out_of_range', 'From 0 to 20 rows.')));
  END IF;
  k := 'forms.blank_rows.' || p_form;
  before_ := public.calc_setting(k, '3'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_rows), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = k;
  PERFORM public.log_audit_write('settings_gap_update', 'setting', k, jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_rows)), btrim(p_reason));
  RETURN jsonb_build_object('form', p_form, 'rows', p_rows);
END $$;

-- 4. imports.master_order_status_derived (0144 rule 5): the Order Status the Master import derives for a PR-PO row.
CREATE OR REPLACE FUNCTION admin_set_master_order_status(p_open text, p_completed text, p_completion_field text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb; merged jsonb; cf text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF nullif(btrim(coalesce(p_open, '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/open', 'required', 'The open status text.')));
  END IF;
  IF nullif(btrim(coalesce(p_completed, '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/completed', 'required', 'The completed status text.')));
  END IF;
  cf := nullif(btrim(coalesce(p_completion_field, '')), '');
  before_ := public.calc_setting('imports.master_order_status_derived', '{"open": "Active", "completed": "Completed", "completion_field": null}'::jsonb);
  merged := jsonb_build_object('open', btrim(p_open), 'completed', btrim(p_completed), 'completion_field', cf);
  UPDATE public.settings SET value = merged, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.master_order_status_derived';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'imports.master_order_status_derived', jsonb_build_object('value', before_), jsonb_build_object('value', merged), btrim(p_reason));
  RETURN merged;
END $$;

-- 5. trip.settings {version, red_after_days, escalate_en, escalate_ar}: the red threshold of the plan-row dots and the escalation text.
CREATE OR REPLACE FUNCTION admin_set_trip_settings(p_red_after_days integer, p_escalate_en text, p_escalate_ar text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; iv integer; merged jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_red_after_days IS NULL OR p_red_after_days < 0 OR p_red_after_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/red_after_days', 'out_of_range', 'From 0 to 365 days.')));
  END IF;
  IF nullif(btrim(coalesce(p_escalate_en, '')), '') IS NULL OR nullif(btrim(coalesce(p_escalate_ar, '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/escalate_en', 'required', 'The escalation message in English and in Arabic.')));
  END IF;
  cur := public.calc_setting('trip.settings', '{"version": 0, "red_after_days": 0}'::jsonb);
  iv := coalesce((cur ->> 'version')::integer, 0);
  IF p_version IS NOT NULL AND p_version <> iv THEN PERFORM public.wf_err('precondition_failed'); END IF;
  merged := jsonb_build_object('version', iv + 1, 'red_after_days', p_red_after_days, 'escalate_en', btrim(p_escalate_en), 'escalate_ar', btrim(p_escalate_ar));
  UPDATE public.settings SET value = merged, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'trip.settings';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'trip.settings', jsonb_build_object('value', cur), jsonb_build_object('value', merged), btrim(p_reason));
  RETURN merged;
END $$;

-- 6. views.om_team_assigned (Q102): whether the O&M team is assigned (moves the FAC rows to the O&M view).
CREATE OR REPLACE FUNCTION admin_set_om_team_assigned(p_assigned boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_assigned IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/assigned', 'required', 'true or false.')));
  END IF;
  before_ := public.calc_setting('views.om_team_assigned', 'false'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_assigned), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'views.om_team_assigned';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'views.om_team_assigned', jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_assigned)), btrim(p_reason));
  RETURN jsonb_build_object('assigned', p_assigned);
END $$;

-- 7. calc.timezone: the IANA time zone of "today" for SLA ages and effective dates (cal_today).
CREATE OR REPLACE FUNCTION admin_set_calc_timezone(p_tz text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_tz IS NULL OR btrim(p_tz) = '' OR length(p_tz) > 64 OR btrim(p_tz) !~ '^[A-Za-z_]+(/[A-Za-z_+-]+)+$|^UTC$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/timezone', 'invalid', 'An IANA time zone name such as Africa/Tripoli.')));
  END IF;
  before_ := public.calc_setting('calc.timezone', '"Africa/Tripoli"'::jsonb);
  UPDATE public.settings SET value = to_jsonb(btrim(p_tz)), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calc.timezone';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'calc.timezone', jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(btrim(p_tz))), btrim(p_reason));
  RETURN jsonb_build_object('timezone', btrim(p_tz));
END $$;

-- 8. dashboard.exclude_overrides: whether Project Status and the health factors leave out tasks closed by an admin override.
CREATE OR REPLACE FUNCTION admin_set_exclude_overrides(p_exclude boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_exclude IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/exclude', 'required', 'true or false.')));
  END IF;
  before_ := public.calc_setting('dashboard.exclude_overrides', 'true'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_exclude), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'dashboard.exclude_overrides';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'dashboard.exclude_overrides', jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_exclude)), btrim(p_reason));
  RETURN jsonb_build_object('exclude', p_exclude);
END $$;

-- The keys change only through their audited doors (the guard passes only on the definer path, like ui.features).
CREATE TRIGGER b_settings_gapkeys_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key IN ('approvals.digest', 'calc.timezone', 'dashboard.exclude_overrides', 'dashboard.manual_items.roles',
                    'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned', 'logs.audit.entity_modules', 'logs.audit.full_reader_roles', 'logs.audit.team_lead_roles'))
  EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gapkeys_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('approvals.digest', 'calc.timezone', 'dashboard.exclude_overrides', 'dashboard.manual_items.roles',
                    'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned', 'logs.audit.entity_modules', 'logs.audit.full_reader_roles', 'logs.audit.team_lead_roles')
     OR NEW.key IN ('approvals.digest', 'calc.timezone', 'dashboard.exclude_overrides', 'dashboard.manual_items.roles',
                    'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned', 'logs.audit.entity_modules', 'logs.audit.full_reader_roles', 'logs.audit.team_lead_roles'))
  EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gapkeys_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('approvals.digest', 'calc.timezone', 'dashboard.exclude_overrides', 'dashboard.manual_items.roles',
                    'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned', 'logs.audit.entity_modules', 'logs.audit.full_reader_roles', 'logs.audit.team_lead_roles'))
  EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_str_array_ok(jsonb)',
    'admin_set_approval_digest(boolean, integer, text, integer)',
    'admin_set_manual_items_roles(jsonb, text)',
    'admin_set_form_blank_rows(text, integer, text)',
    'admin_set_master_order_status(text, text, text, text)',
    'admin_set_trip_settings(integer, text, text, text, integer)',
    'admin_set_om_team_assigned(boolean, text)',
    'admin_set_calc_timezone(text, text)',
    'admin_set_exclude_overrides(boolean, text)',
    'admin_set_audit_entity_modules(jsonb, text)',
    'admin_set_audit_full_reader_roles(jsonb, text)',
    'admin_set_audit_team_lead_roles(jsonb, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'admin_set_approval_digest(boolean, integer, text, integer)',
            'admin_set_manual_items_roles(jsonb, text)',
        'admin_set_form_blank_rows(text, integer, text)',
      'admin_set_master_order_status(text, text, text, text)',
      'admin_set_trip_settings(integer, text, text, text, integer)',
      'admin_set_om_team_assigned(boolean, text)',
    'admin_set_calc_timezone(text, text)',
    'admin_set_exclude_overrides(boolean, text)',
    'admin_set_audit_entity_modules(jsonb, text)',
    'admin_set_audit_full_reader_roles(jsonb, text)',
    'admin_set_audit_team_lead_roles(jsonb, text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_gap_editors_applied', 'workflow', NULL,
        jsonb_build_object('settings_gap_editors', 'audited doors and guarded keys for the eight non-security plus the three audit-visibility seeded settings this screen owns'),
        'Settings editable-values audit: close the non-security gaps (migration 4003).');
