-- 1002_register_show_if (UX-4): a show-if rule per register column, for the record form. Additive: register_fields gets show_if (jsonb, NULL = always shown).
-- DISPLAY ONLY. The form hides the column when the rule does not hold; the server never reads the rule when it validates, saves, exports or returns a record, so a
-- hidden column is not protected (read and write rights are exactly as before) and no value is cleared. The rule is an object with up to three parts, all of which
-- must hold: `when` (a list of {field, op, value}: the value of another column of the record; op is eq, ne, in, filled or empty), `states` (the record states
-- in which the column shows) and `roles` (the role codes of the viewer for which it shows). A required column cannot have a rule (it is always shown).
-- admin_reg_field_show_if_set(register, code, rule, reason, version) is the only writer: System Admin or a delegate of fields.edit, a reason, the ETag, an audit row.
ALTER TABLE register_fields ADD COLUMN show_if jsonb;
COMMENT ON COLUMN register_fields.show_if IS '1002: display-only show-if rule of the record form (NULL = always shown); never read by the server for validation, rights or export.';

-- rcol_json (the audit and answer shape of a column) gets show_if, patched from its live definition exactly like migration 0640 did, so import_aliases and every earlier addition stay.
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(sig regprocedure, pairs text[]) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d text := pg_get_functiondef(sig); i int; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    o := pairs[2 * i - 1]; n := pairs[2 * i];
    IF position(n IN d) > 0 THEN CONTINUE; END IF;
    IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '1002: % not found exactly once in %', left(o, 60), sig; END IF;
    d := replace(d, o, n);
  END LOOP;
  EXECUTE d;
END $f$;

SELECT pg_temp.patch_fn('rcol_json(register_fields)'::regprocedure, ARRAY[
  $a$'default_value', f.default_value,$a$, $b$'default_value', f.default_value, 'show_if', f.show_if,$b$]);

CREATE OR REPLACE FUNCTION admin_reg_field_show_if_set(p_register text, p_code text, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE; v_rule jsonb := CASE WHEN p_rule = 'null'::jsonb THEN NULL ELSE p_rule END;
  c jsonb; k text; s text; n int;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  IF v_rule IS NOT NULL THEN
    IF jsonb_typeof(v_rule) <> 'object' THEN PERFORM public.rcol_err('/rule', 'invalid', 'The rule is an object.'); END IF;
    FOR k IN SELECT jsonb_object_keys(v_rule) LOOP
      IF k NOT IN ('when', 'states', 'roles') THEN PERFORM public.rcol_err('/rule', 'invalid', 'Only when, states and roles are allowed.'); END IF;
    END LOOP;
    IF old_f.required THEN PERFORM public.rcol_err('/rule', 'not_supported', 'A required column is always shown.'); END IF;
    IF v_rule ? 'when' THEN
      IF jsonb_typeof(v_rule -> 'when') <> 'array' OR jsonb_array_length(v_rule -> 'when') > 10 THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'A list of at most 10 conditions.'); END IF;
      FOR c IN SELECT jsonb_array_elements(v_rule -> 'when') LOOP
        IF jsonb_typeof(c) <> 'object' OR coalesce(c ->> 'field', '') = '' OR coalesce(c ->> 'op', '') NOT IN ('eq', 'ne', 'in', 'filled', 'empty') THEN
          PERFORM public.rcol_err('/rule/when', 'invalid', 'Each condition has a field and an op (eq, ne, in, filled, empty).');
        END IF;
        IF c ->> 'field' = p_code THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'A column cannot depend on itself.'); END IF;
        IF NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = c ->> 'field' AND x.is_active) THEN
          PERFORM public.rcol_err('/rule/when', 'unknown_field', 'The condition names a column that is not an active column of this register.');
        END IF;
        IF c ->> 'op' IN ('eq', 'ne') AND (NOT c ? 'value' OR jsonb_typeof(c -> 'value') = 'null') THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'This op needs a value.'); END IF;
        IF c ->> 'op' = 'in' AND (jsonb_typeof(c -> 'value') <> 'array' OR jsonb_array_length(c -> 'value') = 0 OR jsonb_array_length(c -> 'value') > 50) THEN PERFORM public.rcol_err('/rule/when', 'invalid', 'The op in needs a list of 1 to 50 values.'); END IF;
      END LOOP;
    END IF;
    IF v_rule ? 'states' THEN
      IF jsonb_typeof(v_rule -> 'states') <> 'array' OR jsonb_array_length(v_rule -> 'states') = 0 THEN PERFORM public.rcol_err('/rule/states', 'invalid', 'A list of states.'); END IF;
      FOR s IN SELECT jsonb_array_elements_text(v_rule -> 'states') LOOP
        IF s NOT IN ('new', 'entry', 'in_review', 'in_approval', 'approved', 'voided') THEN PERFORM public.rcol_err('/rule/states', 'invalid', 'Not a record state.'); END IF;
      END LOOP;
    END IF;
    IF v_rule ? 'roles' THEN
      IF jsonb_typeof(v_rule -> 'roles') <> 'array' OR jsonb_array_length(v_rule -> 'roles') = 0 OR jsonb_array_length(v_rule -> 'roles') > 30 THEN PERFORM public.rcol_err('/rule/roles', 'invalid', 'A list of 1 to 30 role codes.'); END IF;
      FOR s IN SELECT jsonb_array_elements_text(v_rule -> 'roles') LOOP
        SELECT count(*) INTO n FROM public.roles r WHERE r.code = s;
        IF n = 0 THEN PERFORM public.rcol_err('/rule/roles', 'unknown_value', 'Not a role code.'); END IF;
      END LOOP;
    END IF;
    IF v_rule = '{}'::jsonb THEN v_rule := NULL; END IF;
  END IF;
  UPDATE public.register_fields x SET show_if = v_rule, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_show_if', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'show_if', f.show_if);
END $$;
ALTER FUNCTION admin_reg_field_show_if_set(text, text, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_show_if_set(text, text, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_show_if_set(text, text, jsonb, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_show_if_set(text, text, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
