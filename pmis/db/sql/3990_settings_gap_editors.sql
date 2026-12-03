-- 3990_settings_gap_editors (settings editable-values audit): every seeded setting value has an editor. Eleven seeded keys had no writer
--   door, no API write and no web editor; the security-classified ones stay code-only. This migration adds the audited doors for the ten
--   non-security keys (forms.blank_rows.DN/RN/PAC are three keys written by one door). Every door needs `admin.settings` edit for all
--   regions plus a reason, validates a closed body, writes with audit and (for the two versioned objects) an If-Match version.
--   invitations.expiry_hours is NOT here: it is security-adjacent (how long an invite link lives) and stays code-only unless the owner
--   says otherwise (audit doc docs/spec/settings-editable-values-audit.md).
--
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

-- 2. calc.gate_lock_exempt_tasks: task codes a closed gate does not lock; an entry ending in * is a prefix.
CREATE OR REPLACE FUNCTION admin_set_gate_lock_exempt_tasks(p_tasks jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_tasks) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/tasks', 'invalid', 'A list of task codes (a code may end in *).')));
  END IF;
  before_ := public.calc_setting('calc.gate_lock_exempt_tasks', '["C1","C2","C3","C4"]'::jsonb);
  UPDATE public.settings SET value = p_tasks, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calc.gate_lock_exempt_tasks';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'calc.gate_lock_exempt_tasks', jsonb_build_object('value', before_), jsonb_build_object('value', p_tasks), btrim(p_reason));
  RETURN jsonb_build_object('tasks', p_tasks);
END $$;

-- 3. calc.milestone_ge_gate: milestones that stay uncalculated when their latest condition date is earlier than their gate.
CREATE OR REPLACE FUNCTION admin_set_milestone_ge_gate(p_milestones jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_milestones) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/milestones', 'invalid', 'A list of milestone codes.')));
  END IF;
  before_ := public.calc_setting('calc.milestone_ge_gate', '["MS3","MS5","MS6","MS7","MS8","MS9","MS10"]'::jsonb);
  UPDATE public.settings SET value = p_milestones, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calc.milestone_ge_gate';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'calc.milestone_ge_gate', jsonb_build_object('value', before_), jsonb_build_object('value', p_milestones), btrim(p_reason));
  RETURN jsonb_build_object('milestones', p_milestones);
END $$;

-- 4. dashboard.health_approved_factors (D16): the health index factors the owner approved; others show a draft label.
CREATE OR REPLACE FUNCTION admin_set_health_approved_factors(p_factors jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_factors) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors', 'invalid', 'A list of factor codes.')));
  END IF;
  before_ := public.calc_setting('dashboard.health_approved_factors', '["D","I"]'::jsonb);
  UPDATE public.settings SET value = p_factors, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'dashboard.health_approved_factors';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'dashboard.health_approved_factors', jsonb_build_object('value', before_), jsonb_build_object('value', p_factors), btrim(p_reason));
  RETURN jsonb_build_object('factors', p_factors);
END $$;

-- 5. dashboard.manual_items.roles (Q118): role codes whose holders enter the manual percentage of the central Project Status items.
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

-- 6. drafts.retention_days: how long a saved draft is kept.
CREATE OR REPLACE FUNCTION admin_set_drafts_retention(p_days integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/days', 'out_of_range', 'From 1 to 365 days.')));
  END IF;
  before_ := public.calc_setting('drafts.retention_days', '30'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_days), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'drafts.retention_days';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'drafts.retention_days', jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_days)), btrim(p_reason));
  RETURN jsonb_build_object('days', p_days);
END $$;

-- 7. forms.blank_rows.<kind>: the blank rows a CW form prints after its last line (DN, RN, PAC).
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

-- 8. imports.master_order_status_derived (0144 rule 5): the Order Status the Master import derives for a PR-PO row.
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

-- 9. trip.settings {version, red_after_days, escalate_en, escalate_ar}: the red threshold of the plan-row dots and the escalation text.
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

-- 10. views.om_team_assigned (Q102): whether the O&M team is assigned (moves the FAC rows to the O&M view).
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

-- The keys change only through their audited doors (the guard passes only on the definer path, like ui.features).
CREATE TRIGGER b_settings_gapkeys_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key IN ('approvals.digest', 'calc.gate_lock_exempt_tasks', 'calc.milestone_ge_gate', 'dashboard.health_approved_factors',
                    'dashboard.manual_items.roles', 'drafts.retention_days', 'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned'))
  EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gapkeys_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('approvals.digest', 'calc.gate_lock_exempt_tasks', 'calc.milestone_ge_gate', 'dashboard.health_approved_factors',
                    'dashboard.manual_items.roles', 'drafts.retention_days', 'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned')
     OR NEW.key IN ('approvals.digest', 'calc.gate_lock_exempt_tasks', 'calc.milestone_ge_gate', 'dashboard.health_approved_factors',
                    'dashboard.manual_items.roles', 'drafts.retention_days', 'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned'))
  EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gapkeys_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('approvals.digest', 'calc.gate_lock_exempt_tasks', 'calc.milestone_ge_gate', 'dashboard.health_approved_factors',
                    'dashboard.manual_items.roles', 'drafts.retention_days', 'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                    'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned'))
  EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_str_array_ok(jsonb)',
    'admin_set_approval_digest(boolean, integer, text, integer)',
    'admin_set_gate_lock_exempt_tasks(jsonb, text)',
    'admin_set_milestone_ge_gate(jsonb, text)',
    'admin_set_health_approved_factors(jsonb, text)',
    'admin_set_manual_items_roles(jsonb, text)',
    'admin_set_drafts_retention(integer, text)',
    'admin_set_form_blank_rows(text, integer, text)',
    'admin_set_master_order_status(text, text, text, text)',
    'admin_set_trip_settings(integer, text, text, text, integer)',
    'admin_set_om_team_assigned(boolean, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'admin_set_approval_digest(boolean, integer, text, integer)',
      'admin_set_gate_lock_exempt_tasks(jsonb, text)',
      'admin_set_milestone_ge_gate(jsonb, text)',
      'admin_set_health_approved_factors(jsonb, text)',
      'admin_set_manual_items_roles(jsonb, text)',
      'admin_set_drafts_retention(integer, text)',
      'admin_set_form_blank_rows(text, integer, text)',
      'admin_set_master_order_status(text, text, text, text)',
      'admin_set_trip_settings(integer, text, text, text, integer)',
      'admin_set_om_team_assigned(boolean, text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_gap_editors_applied', 'workflow', NULL,
        jsonb_build_object('settings_gap_editors', 'audited doors and guarded keys for the ten non-security seeded settings that had no editor'),
        'Settings editable-values audit: close the non-security gaps (migration 3990).');
