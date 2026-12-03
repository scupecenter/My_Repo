-- 4842_site_field_show_if (UX-4): a show-if rule per site custom field, for the site custom-field form. Additive: field_definitions gets show_if (jsonb, NULL = always shown); one function.
-- DISPLAY ONLY, exactly like 1002 for register columns. The form hides the field when the rule does not hold; the server never reads the rule when it validates, saves, exports or returns
-- a value, so a hidden field is not protected (read and write rights are exactly as before) and no value is cleared. The rule has up to two parts, both of which must hold: `when`
-- (a list of {field, op, value}: the value of another active custom field of the site; op is eq, ne, in, filled or empty) and `roles` (the role codes of the viewer for which it shows).
-- A required field cannot have a rule (it is always shown). `states` is not allowed: a site has no record states.
-- admin_field_show_if_set(id, rule, reason, version) is the only writer: System Admin or a delegate of the custom fields for all regions (site_master_col_can_admin, the rule of
-- admin_save_field), a reason, the If-Match version, an audit row. No new table, permission key, role or grant of any other kind.
ALTER TABLE field_definitions ADD COLUMN show_if jsonb;
COMMENT ON COLUMN field_definitions.show_if IS '4842: display-only show-if rule of the site custom-field form (NULL = always shown); never read by the server for validation, rights or export.';

CREATE OR REPLACE FUNCTION admin_field_show_if_set(p_id uuid, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur public.field_definitions%ROWTYPE; f public.field_definitions%ROWTYPE; v_rule jsonb := CASE WHEN p_rule = 'null'::jsonb THEN NULL ELSE p_rule END;
  c jsonb; k text; s text; n int; before jsonb;
BEGIN
  IF NOT coalesce(public.site_master_col_can_admin(), false) THEN
    RAISE EXCEPTION 'custom fields: System Admin or a delegate of the custom fields for all regions only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.field_definitions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'custom field not found' USING ERRCODE = 'no_data_found'; END IF;
  IF cur.entity_type::text <> 'site' OR cur.task_code IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'not_supported', 'A show-if rule is set on a site custom field only.')));
  END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.custom_field_json(p_id) || jsonb_build_object('show_if', cur.show_if);
  IF v_rule IS NOT NULL THEN
    IF jsonb_typeof(v_rule) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule', 'invalid', 'The rule is an object.'))); END IF;
    FOR k IN SELECT jsonb_object_keys(v_rule) LOOP
      IF k NOT IN ('when', 'roles') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule', 'invalid', 'Only when and roles are allowed.'))); END IF;
    END LOOP;
    IF cur.required THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule', 'not_supported', 'A required field is always shown.'))); END IF;
    IF v_rule ? 'when' THEN
      IF jsonb_typeof(v_rule -> 'when') <> 'array' OR jsonb_array_length(v_rule -> 'when') > 10 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/when', 'invalid', 'A list of at most 10 conditions.'))); END IF;
      FOR c IN SELECT jsonb_array_elements(v_rule -> 'when') LOOP
        IF jsonb_typeof(c) <> 'object' OR coalesce(c ->> 'field', '') = '' OR coalesce(c ->> 'op', '') NOT IN ('eq', 'ne', 'in', 'filled', 'empty') THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/when', 'invalid', 'Each condition has a field and an op (eq, ne, in, filled, empty).')));
        END IF;
        IF c ->> 'field' = cur.code THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/when', 'invalid', 'A field cannot depend on itself.'))); END IF;
        IF NOT EXISTS (SELECT 1 FROM public.field_definitions x WHERE x.entity_type::text = 'site' AND x.task_code IS NULL AND x.code = c ->> 'field' AND x.is_active) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/when', 'unknown_field', 'The condition names a field that is not an active site custom field.')));
        END IF;
        IF c ->> 'op' IN ('eq', 'ne') AND (NOT c ? 'value' OR jsonb_typeof(c -> 'value') = 'null') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/when', 'invalid', 'This op needs a value.'))); END IF;
        IF c ->> 'op' = 'in' AND (jsonb_typeof(c -> 'value') <> 'array' OR jsonb_array_length(c -> 'value') = 0 OR jsonb_array_length(c -> 'value') > 50) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/when', 'invalid', 'The op in needs a list of 1 to 50 values.'))); END IF;
      END LOOP;
    END IF;
    IF v_rule ? 'roles' THEN
      IF jsonb_typeof(v_rule -> 'roles') <> 'array' OR jsonb_array_length(v_rule -> 'roles') = 0 OR jsonb_array_length(v_rule -> 'roles') > 30 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/roles', 'invalid', 'A list of 1 to 30 role codes.'))); END IF;
      FOR s IN SELECT jsonb_array_elements_text(v_rule -> 'roles') LOOP
        SELECT count(*) INTO n FROM public.roles r WHERE r.code = s;
        IF n = 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rule/roles', 'unknown_value', 'Not a role code.'))); END IF;
      END LOOP;
    END IF;
    IF v_rule = '{}'::jsonb THEN v_rule := NULL; END IF;
  END IF;
  UPDATE public.field_definitions x SET show_if = v_rule, reason = btrim(p_reason), changed_by = public.app_actor() WHERE x.id = p_id RETURNING * INTO f;   -- config_touch bumps the version
  PERFORM public.log_audit_write('custom_field_show_if', 'custom_field', p_id::text, before, public.custom_field_json(p_id) || jsonb_build_object('show_if', f.show_if), btrim(p_reason));
  RETURN jsonb_build_object('id', f.id, 'code', f.code, 'version', f.version, 'show_if', f.show_if);
END $$;
ALTER FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
