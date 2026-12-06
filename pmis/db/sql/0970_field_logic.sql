-- 0970_field_logic (contract 0.15.970, N-084 part 2): a register column can be required only when another column of the same register matches (required-if), and
-- can take its default from another column of the same record (default-from). Extends 0864 (show-if): same rule shape, same Settings screen.
-- Mirror: db/sql/970_field_logic.sql (kept byte-identical to prisma/migrations/0970_field_logic/migration.sql).
--
--   Additive. register_fields gets required_if (jsonb {"field","op","value"}, NULL = not conditional) and default_from (jsonb {"field"}, NULL = none).
--   Both are empty on every column until an admin sets them, so nothing changes for existing registers.
--   The rule is enforced in the database, on the merged data of the record, so the form, the API and the template upload all meet it:
--   required-if refuses a save (422, `required_if`, path /data/<code>) when the rule holds and the column is empty; a column hidden by its own show-if rule
--   (0864) is not asked for. default-from fills an empty column from the other one when a record is created. A save that does not change the data is not checked.
--   admin_reg_field_logic_set(register, code, required_if, default_from, reason, version) is the one door (same admin check as 0864). rcol_json carries both rules.
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS required_if jsonb;
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS default_from jsonb;
COMMENT ON COLUMN register_fields.required_if IS '0970: the column is required only while this rule holds (NULL = no condition).';
COMMENT ON COLUMN register_fields.default_from IS '0970: a new record takes the value of this other column when the column is empty (NULL = none).';

CREATE OR REPLACE FUNCTION pg_temp.patch_fn(sig regprocedure, pairs text[]) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d text := pg_get_functiondef(sig); i int; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    o := pairs[2 * i - 1]; n := pairs[2 * i];
    IF position(n IN d) > 0 THEN CONTINUE; END IF;
    IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '0970: % not found exactly once in %', left(o, 60), sig; END IF;
    d := replace(d, o, n);
  END LOOP;
  EXECUTE d;
END $f$;

SELECT pg_temp.patch_fn('rcol_json(register_fields)'::regprocedure, ARRAY[
  $a$'show_if', f.show_if,$a$, $b$'show_if', f.show_if, 'required_if', f.required_if, 'default_from', f.default_from,$b$]);

-- True when the rule {field, op, value} holds for the data (the same operators as the form: eq, ne, in, filled, empty).
CREATE OR REPLACE FUNCTION reg_rule_holds(p_rule jsonb, p_data jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE v jsonb := p_data -> (p_rule ->> 'field'); t text;
BEGIN
  IF p_rule IS NULL THEN RETURN true; END IF;
  t := CASE WHEN v IS NULL OR jsonb_typeof(v) = 'null' THEN '' WHEN jsonb_typeof(v) = 'string' THEN v #>> '{}' ELSE v::text END;
  RETURN CASE p_rule ->> 'op'
    WHEN 'filled' THEN public.rcol_present(v) AND v <> 'false'::jsonb
    WHEN 'empty' THEN NOT (public.rcol_present(v) AND v <> 'false'::jsonb)
    WHEN 'eq' THEN t = coalesce(p_rule ->> 'value', '')
    WHEN 'ne' THEN t <> coalesce(p_rule ->> 'value', '')
    WHEN 'in' THEN CASE WHEN jsonb_typeof(v) = 'array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(v) a WHERE p_rule -> 'value' ? a)
                        ELSE jsonb_typeof(p_rule -> 'value') = 'array' AND (p_rule -> 'value') ? t END
    ELSE false END;
END $$;

CREATE OR REPLACE FUNCTION admin_reg_field_logic_set(p_register text, p_code text, p_required_if jsonb, p_default_from jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
  v_req jsonb := CASE WHEN p_required_if = 'null'::jsonb THEN NULL ELSE p_required_if END;
  v_def jsonb := CASE WHEN p_default_from = 'null'::jsonb THEN NULL ELSE p_default_from END;
  v_op text; v_other text;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  IF v_req IS NOT NULL THEN
    IF jsonb_typeof(v_req) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_req) k WHERE k NOT IN ('field', 'op', 'value')) THEN
      PERFORM public.rcol_err('/required_if', 'invalid', 'A rule with field, op and value.');
    END IF;
    v_other := v_req ->> 'field'; v_op := v_req ->> 'op';
    IF v_other IS NULL OR v_other = p_code OR NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = v_other AND x.is_active) THEN
      PERFORM public.rcol_err('/required_if/field', 'unknown_column', 'Another active column of this register.');
    END IF;
    IF v_op IS NULL OR v_op NOT IN ('eq', 'ne', 'in', 'filled', 'empty') THEN
      PERFORM public.rcol_err('/required_if/op', 'invalid', 'One of eq, ne, in, filled, empty.');
    END IF;
    IF v_op IN ('eq', 'ne') AND (jsonb_typeof(v_req -> 'value') IS DISTINCT FROM 'string' OR char_length(v_req ->> 'value') > 200) THEN
      PERFORM public.rcol_err('/required_if/value', 'invalid', 'A text of up to 200 characters.');
    END IF;
    IF v_op = 'in' AND (jsonb_typeof(v_req -> 'value') IS DISTINCT FROM 'array' OR jsonb_array_length(v_req -> 'value') NOT BETWEEN 1 AND 50
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_req -> 'value') e WHERE jsonb_typeof(e) <> 'string' OR char_length(e #>> '{}') > 200)) THEN
      PERFORM public.rcol_err('/required_if/value', 'invalid', 'A list of 1 to 50 texts.');
    END IF;
    IF v_op IN ('filled', 'empty') AND v_req ? 'value' THEN
      PERFORM public.rcol_err('/required_if/value', 'invalid', 'This operator takes no value.');
    END IF;
  END IF;
  IF v_def IS NOT NULL THEN
    IF jsonb_typeof(v_def) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_def) k WHERE k <> 'field') THEN
      PERFORM public.rcol_err('/default_from', 'invalid', 'A rule with field.');
    END IF;
    v_other := v_def ->> 'field';
    IF v_other IS NULL OR v_other = p_code OR NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = v_other AND x.is_active) THEN
      PERFORM public.rcol_err('/default_from/field', 'unknown_column', 'Another active column of this register.');
    END IF;
    -- no loop: the source column must not itself take its default from this one
    IF EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = v_other AND x.default_from ->> 'field' = p_code) THEN
      PERFORM public.rcol_err('/default_from/field', 'loop', 'That column takes its default from this one. Remove its rule first.');
    END IF;
  END IF;
  UPDATE public.register_fields x SET required_if = v_req, default_from = v_def, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_logic', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'required_if', f.required_if, 'default_from', f.default_from);
END $$;
ALTER FUNCTION admin_reg_field_logic_set(text, text, jsonb, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_logic_set(text, text, jsonb, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_logic_set(text, text, jsonb, jsonb, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_logic_set(text, text, jsonb, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- The enforcement: on every insert and every change of the data of a record, whatever the door (form, API, template upload).
CREATE OR REPLACE FUNCTION reg_logic_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; errs jsonb := '[]'::jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.data IS NOT DISTINCT FROM OLD.data THEN RETURN NEW; END IF;
  FOR f IN SELECT x.code, x.show_if, x.required_if, x.default_from FROM public.register_fields x
           WHERE x.register_key = NEW.register_key AND x.is_active AND (x.required_if IS NOT NULL OR x.default_from IS NOT NULL) ORDER BY x.sort_order, x.code LOOP
    IF TG_OP = 'INSERT' AND f.default_from IS NOT NULL AND NOT public.rcol_present(NEW.data -> f.code) AND public.rcol_present(NEW.data -> (f.default_from ->> 'field')) THEN
      NEW.data := jsonb_set(NEW.data, ARRAY[f.code], NEW.data -> (f.default_from ->> 'field'));
    END IF;
    IF f.required_if IS NOT NULL AND public.reg_rule_holds(f.required_if, NEW.data) AND NOT public.rcol_present(NEW.data -> f.code)
       AND (f.show_if IS NULL OR public.reg_rule_holds(f.show_if, NEW.data)) THEN
      errs := errs || public.reg_err_item('/data/' || f.code, 'required_if', 'Required when ' || (f.required_if ->> 'field') || ' matches the rule set in Settings.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION reg_logic_apply() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_logic_apply() FROM PUBLIC;
DROP TRIGGER IF EXISTS register_records_logic ON register_records;
CREATE TRIGGER register_records_logic BEFORE INSERT OR UPDATE OF data ON register_records FOR EACH ROW EXECUTE FUNCTION reg_logic_apply();
