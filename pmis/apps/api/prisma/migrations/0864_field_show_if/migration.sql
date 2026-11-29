-- 0864_field_show_if (contract 0.15.864, N-084): a register column can be shown only when another column of the same register has a given value (show-if).
-- Mirror: db/sql/864_field_show_if.sql (kept byte-identical to prisma/migrations/0864_field_show_if/migration.sql).
--
--   Additive. register_fields gets show_if (jsonb, NULL = always shown): {"field": <code>, "op": "eq"|"ne"|"in"|"filled"|"empty", "value": text or list of texts}.
--   The form hides the column while the rule is false and does not send its value. It is a convenience of the screen: the server does not refuse a value for a
--   hidden column and a required column that is hidden is not asked for by the form. admin_reg_field_show_if_set(register, code, rule, reason, version) is the one
--   door (System Admin or a delegate of fields.edit). The tested column must be another active column of the same register, and no loop (A shows on B, B shows on A)
--   is accepted. rcol_json is patched in place so the Columns screen and the audit record carry the rule.
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS show_if jsonb;
COMMENT ON COLUMN register_fields.show_if IS '0864: show-if rule of the column in the register form (NULL = always shown); display only.';

CREATE OR REPLACE FUNCTION pg_temp.patch_fn(sig regprocedure, pairs text[]) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d text := pg_get_functiondef(sig); i int; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    o := pairs[2 * i - 1]; n := pairs[2 * i];
    IF position(n IN d) > 0 THEN CONTINUE; END IF;
    IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '0864: % not found exactly once in %', left(o, 60), sig; END IF;
    d := replace(d, o, n);
  END LOOP;
  EXECUTE d;
END $f$;

SELECT pg_temp.patch_fn('rcol_json(register_fields)'::regprocedure, ARRAY[
  $a$'default_value', f.default_value, 'import_aliases'$a$, $b$'default_value', f.default_value, 'show_if', f.show_if, 'import_aliases'$b$]);

CREATE OR REPLACE FUNCTION admin_reg_field_show_if_set(p_register text, p_code text, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE; v_rule jsonb := CASE WHEN p_rule = 'null'::jsonb THEN NULL ELSE p_rule END;
  v_op text; v_other text; v_back jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  IF v_rule IS NOT NULL THEN
    IF jsonb_typeof(v_rule) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_rule) k WHERE k NOT IN ('field', 'op', 'value')) THEN
      PERFORM public.rcol_err('/rule', 'invalid', 'A rule with field, op and value.');
    END IF;
    v_other := v_rule ->> 'field'; v_op := v_rule ->> 'op';
    IF v_other IS NULL OR v_other = p_code OR NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = v_other AND x.is_active) THEN
      PERFORM public.rcol_err('/rule/field', 'unknown_column', 'Another active column of this register.');
    END IF;
    IF v_op IS NULL OR v_op NOT IN ('eq', 'ne', 'in', 'filled', 'empty') THEN
      PERFORM public.rcol_err('/rule/op', 'invalid', 'One of eq, ne, in, filled, empty.');
    END IF;
    IF v_op IN ('eq', 'ne') AND (jsonb_typeof(v_rule -> 'value') IS DISTINCT FROM 'string' OR char_length(v_rule ->> 'value') > 200) THEN
      PERFORM public.rcol_err('/rule/value', 'invalid', 'A text of up to 200 characters.');
    END IF;
    IF v_op = 'in' AND (jsonb_typeof(v_rule -> 'value') IS DISTINCT FROM 'array' OR jsonb_array_length(v_rule -> 'value') NOT BETWEEN 1 AND 50
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_rule -> 'value') e WHERE jsonb_typeof(e) <> 'string' OR char_length(e #>> '{}') > 200)) THEN
      PERFORM public.rcol_err('/rule/value', 'invalid', 'A list of 1 to 50 texts.');
    END IF;
    IF v_op IN ('filled', 'empty') AND v_rule ? 'value' THEN
      PERFORM public.rcol_err('/rule/value', 'invalid', 'This operator takes no value.');
    END IF;
    -- no loop: the tested column must not itself depend on this one (directly)
    SELECT x.show_if INTO v_back FROM public.register_fields x WHERE x.register_key = p_register AND x.code = v_other;
    IF v_back IS NOT NULL AND v_back ->> 'field' = p_code THEN
      PERFORM public.rcol_err('/rule/field', 'loop', 'That column is shown only by this one. Remove its rule first.');
    END IF;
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
