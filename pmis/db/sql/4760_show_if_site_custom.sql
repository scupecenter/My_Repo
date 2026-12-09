-- 4760_show_if_site_custom (UX-4 remainder): the display-only show-if rule of #1002, for the Site Master columns and the site custom fields.
-- Additive: master_columns and field_definitions each get show_if (jsonb, NULL = always shown). No new table.
-- DISPLAY ONLY, as in 1002: the screens hide a cell or a field when the rule does not hold; the server never reads the rule for validation, rights, saving, export,
-- search or templates, a hidden value is not protected and nothing is cleared. A rule has `when` (conditions on other columns of the same row or site) and
-- `roles` (the role codes of the viewer). A Site Master column or a site custom field has no record state, so `states` is refused here. A required custom field cannot have a rule.
-- The writers are admin_master_col_show_if_set (Site Master column, by its order) and admin_field_show_if_set (site custom field, by id): System Admin or an all-regions
-- delegate of `fields` edit (calc_require_admin), a reason, the version check (If-Match) and an audit row. show_if_rules_json() reads every active rule for the screens.
ALTER TABLE master_columns ADD COLUMN IF NOT EXISTS show_if jsonb;
ALTER TABLE field_definitions ADD COLUMN IF NOT EXISTS show_if jsonb;
COMMENT ON COLUMN master_columns.show_if IS '4760: display-only show-if rule of the Site Master screens (NULL = always shown); never read by the server for validation, rights or export.';
COMMENT ON COLUMN field_definitions.show_if IS '4760: display-only show-if rule of the site custom field forms (NULL = always shown); never read by the server for validation, rights or export.';

-- One shared check of a rule; kind is master (when.field = an active column order) or custom (when.field = an active site custom field code).
CREATE OR REPLACE FUNCTION show_if_rule_check(p_rule jsonb, p_kind text, p_self text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_rule jsonb := CASE WHEN p_rule = 'null'::jsonb THEN NULL ELSE p_rule END; c jsonb; k text; s text; n int;
BEGIN
  IF v_rule IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(v_rule) <> 'object' THEN PERFORM public.rcol_err('/rule', 'invalid', 'The rule is an object.'); END IF;
  FOR k IN SELECT jsonb_object_keys(v_rule) LOOP
    IF k NOT IN ('when', 'roles') THEN PERFORM public.rcol_err('/rule', 'invalid', 'Only when and roles are allowed.'); END IF;
  END LOOP;
  IF v_rule ? 'when' THEN
    IF jsonb_typeof(v_rule -> 'when') <> 'array' OR jsonb_array_length(v_rule -> 'when') > 10 THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'A list of at most 10 conditions.'); END IF;
    FOR c IN SELECT jsonb_array_elements(v_rule -> 'when') LOOP
      IF jsonb_typeof(c) <> 'object' OR coalesce(c ->> 'field', '') = '' OR coalesce(c ->> 'op', '') NOT IN ('eq', 'ne', 'in', 'filled', 'empty') THEN
        PERFORM public.rcol_err('/rule/when', 'invalid', 'Each condition has a field and an op (eq, ne, in, filled, empty).');
      END IF;
      IF c ->> 'field' = p_self THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'A column cannot depend on itself.'); END IF;
      IF p_kind = 'master' THEN
        IF (c ->> 'field') !~ '^[0-9]{1,4}$' OR NOT EXISTS (SELECT 1 FROM public.master_columns x WHERE x.ord = (c ->> 'field')::int AND x.is_active) THEN
          PERFORM public.rcol_err('/rule/when', 'unknown_field', 'The condition names a column that is not an active Site Master column.');
        END IF;
      ELSE
        IF NOT EXISTS (SELECT 1 FROM public.field_definitions x WHERE x.entity_type = 'site' AND x.code = c ->> 'field' AND x.is_active) THEN
          PERFORM public.rcol_err('/rule/when', 'unknown_field', 'The condition names a field that is not an active site custom field.');
        END IF;
      END IF;
      IF c ->> 'op' IN ('eq', 'ne') AND (NOT c ? 'value' OR jsonb_typeof(c -> 'value') = 'null') THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'This op needs a value.'); END IF;
      IF c ->> 'op' = 'in' AND (jsonb_typeof(c -> 'value') <> 'array' OR jsonb_array_length(c -> 'value') = 0 OR jsonb_array_length(c -> 'value') > 50) THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'The op in needs a list of 1 to 50 values.'); END IF;
    END LOOP;
  END IF;
  IF v_rule ? 'roles' THEN
    IF jsonb_typeof(v_rule -> 'roles') <> 'array' OR jsonb_array_length(v_rule -> 'roles') = 0 OR jsonb_array_length(v_rule -> 'roles') > 30 THEN PERFORM public.rcol_err('/rule/roles', 'invalid', 'A list of 1 to 30 role codes.'); END IF;
    FOR s IN SELECT jsonb_array_elements_text(v_rule -> 'roles') LOOP
      SELECT count(*) INTO n FROM public.roles r WHERE r.code = s;
      IF n = 0 THEN PERFORM public.rcol_err('/rule/roles', 'unknown_value', 'Not a role code.'); END IF;
    END LOOP;
  END IF;
  IF v_rule = '{}'::jsonb THEN RETURN NULL; END IF;
  RETURN v_rule;
END $$;
ALTER FUNCTION show_if_rule_check(jsonb, text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION show_if_rule_check(jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION show_if_rule_check(jsonb, text, text) TO pmis_definer;

CREATE OR REPLACE FUNCTION admin_master_col_show_if_set(p_ord integer, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE col public.master_columns%ROWTYPE; v_rule jsonb; before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO col FROM public.master_columns WHERE ord = p_ord FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.rcol_err('/ord', 'not_found', 'No such Site Master column.'); END IF;
  IF p_version IS NOT NULL AND p_version <> col.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  v_rule := public.show_if_rule_check(p_rule, 'master', p_ord::text);
  before_ := jsonb_build_object('ord', col.ord, 'show_if', col.show_if, 'version', col.version);
  UPDATE public.master_columns x SET show_if = v_rule, version = x.version + 1 WHERE x.ord = p_ord RETURNING * INTO col;
  PERFORM public.log_audit_write('site360.column_show_if_changed', 'master_column', col.letter, before_, jsonb_build_object('ord', col.ord, 'show_if', col.show_if, 'version', col.version), btrim(p_reason), NULL, NULL, NULL, false);
  RETURN jsonb_build_object('ord', col.ord, 'version', col.version, 'show_if', col.show_if);
END $$;
ALTER FUNCTION admin_master_col_show_if_set(integer, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_master_col_show_if_set(integer, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_master_col_show_if_set(integer, jsonb, text, integer) TO pmis_definer;

CREATE OR REPLACE FUNCTION admin_field_show_if_set(p_id uuid, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.field_definitions%ROWTYPE; v_rule jsonb; before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO f FROM public.field_definitions WHERE id = p_id AND entity_type = 'site' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.rcol_err('/id', 'not_found', 'No such site custom field.'); END IF;
  IF p_version IS NOT NULL AND p_version <> f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The field changed since you read it. Reload and try again.'));
  END IF;
  IF p_rule IS NOT NULL AND p_rule <> 'null'::jsonb AND f.required THEN PERFORM public.rcol_err('/rule', 'not_supported', 'A required field is always shown.'); END IF;
  v_rule := public.show_if_rule_check(p_rule, 'custom', f.code);
  before_ := jsonb_build_object('code', f.code, 'show_if', f.show_if, 'version', f.version);
  UPDATE public.field_definitions x SET show_if = v_rule, version = x.version + 1, reason = btrim(p_reason), changed_at = now() WHERE x.id = p_id RETURNING * INTO f;
  PERFORM public.log_audit_write('custom_field.show_if_changed', 'field_definition', f.id::text, before_, jsonb_build_object('code', f.code, 'show_if', f.show_if, 'version', f.version), btrim(p_reason), NULL, NULL, NULL, false);
  RETURN jsonb_build_object('id', f.id, 'code', f.code, 'version', f.version, 'show_if', f.show_if);
END $$;
ALTER FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) TO pmis_definer;

-- The reading side: every active rule, for the screens. Display metadata only (no value of any site); any signed-in caller may read it.
CREATE OR REPLACE FUNCTION show_if_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'show_if_rules_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object(
    'master', coalesce((SELECT jsonb_object_agg(m.ord::text, m.show_if) FROM public.master_columns m WHERE m.is_active AND m.show_if IS NOT NULL), '{}'::jsonb),
    'custom', coalesce((SELECT jsonb_object_agg(d.code, d.show_if) FROM public.field_definitions d WHERE d.entity_type = 'site' AND d.is_active AND d.show_if IS NOT NULL), '{}'::jsonb));
  );
END $$;
ALTER FUNCTION show_if_rules_json() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION show_if_rules_json() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION show_if_rules_json() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_master_col_show_if_set(integer, jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_field_show_if_set(uuid, jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION show_if_rules_json() TO pmis_app;
  END IF;
END $$;
