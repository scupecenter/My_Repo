-- 0971_field_rules (contract 0.15.971, E8 / R3-8): per-field rules of a register column: a number range (min, max), a text pattern and a unique value.
-- Mirror: db/sql/971_field_rules.sql (kept byte-identical to prisma/migrations/0971_field_rules/migration.sql).
--
--   Additive. register_fields gets rules (jsonb, NULL = none): {"min": number, "max": number, "pattern": regex text, "unique": true}. Required is the column's existing
--   required flag (0864/0970 add the conditional one). Empty on every column until an admin sets it, so nothing changes for existing registers.
--   The rules are enforced in the database on the merged data of the record, so the form, the API and the template upload meet the same rule:
--   422 `out_of_range`, `pattern` or `not_unique` on /data/<code>. The form shows the same rules while typing (min, max, pattern in the browser; unique by a lookup
--   of the records the person may see; the database checks all records on save). A value is checked only when it is present and changed, so an old record that
--   already breaks a new rule can still be saved without touching that column. Unique ignores voided records and the other versions of the same record.
--   admin_reg_field_rules_set(register, code, rules, reason, version) is the one door (same admin check as 0864 and 0970). rcol_json carries the rules.
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS rules jsonb;
COMMENT ON COLUMN register_fields.rules IS '0971: min, max, pattern and unique rules of the column (NULL = none).';

CREATE OR REPLACE FUNCTION pg_temp.patch_fn(sig regprocedure, pairs text[]) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d text := pg_get_functiondef(sig); i int; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    o := pairs[2 * i - 1]; n := pairs[2 * i];
    IF position(n IN d) > 0 THEN CONTINUE; END IF;
    IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '0971: % not found exactly once in %', left(o, 60), sig; END IF;
    d := replace(d, o, n);
  END LOOP;
  EXECUTE d;
END $f$;

SELECT pg_temp.patch_fn('rcol_json(register_fields)'::regprocedure, ARRAY[
  $a$'default_from', f.default_from,$a$, $b$'default_from', f.default_from, 'rules', f.rules,$b$]);

CREATE OR REPLACE FUNCTION admin_reg_field_rules_set(p_register text, p_code text, p_rules jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
  v jsonb := CASE WHEN p_rules = 'null'::jsonb OR p_rules = '{}'::jsonb THEN NULL ELSE p_rules END;
  pat text;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  IF v IS NOT NULL THEN
    IF jsonb_typeof(v) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(v) k WHERE k NOT IN ('min', 'max', 'pattern', 'unique')) THEN
      PERFORM public.rcol_err('/rules', 'invalid', 'Rules with min, max, pattern and unique.');
    END IF;
    IF (v ? 'min' AND jsonb_typeof(v -> 'min') <> 'number') OR (v ? 'max' AND jsonb_typeof(v -> 'max') <> 'number') THEN
      PERFORM public.rcol_err('/rules', 'invalid', 'min and max are numbers.');
    END IF;
    IF (v ? 'min' OR v ? 'max') AND old_f.field_type <> 'number' THEN
      PERFORM public.rcol_err('/rules/min', 'invalid', 'A range applies to number columns.');
    END IF;
    IF v ? 'min' AND v ? 'max' AND (v ->> 'min')::numeric > (v ->> 'max')::numeric THEN
      PERFORM public.rcol_err('/rules/min', 'invalid', 'min cannot be above max.');
    END IF;
    IF v ? 'pattern' THEN
      pat := v ->> 'pattern';
      IF jsonb_typeof(v -> 'pattern') <> 'string' OR char_length(pat) NOT BETWEEN 1 AND 200 THEN
        PERFORM public.rcol_err('/rules/pattern', 'invalid', 'A pattern of 1 to 200 characters.');
      END IF;
      IF old_f.field_type NOT IN ('text', 'list') THEN
        PERFORM public.rcol_err('/rules/pattern', 'invalid', 'A pattern applies to text columns.');
      END IF;
      BEGIN PERFORM '' ~ pat; EXCEPTION WHEN others THEN PERFORM public.rcol_err('/rules/pattern', 'invalid', 'Not a valid pattern.'); END;
    END IF;
    IF v ? 'unique' AND jsonb_typeof(v -> 'unique') <> 'boolean' THEN
      PERFORM public.rcol_err('/rules/unique', 'invalid', 'unique is true or false.');
    END IF;
    IF v ? 'unique' AND NOT (v -> 'unique')::boolean THEN v := v - 'unique'; END IF;
    IF v = '{}'::jsonb THEN v := NULL; END IF;
  END IF;
  UPDATE public.register_fields x SET rules = v, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_rules', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'rules', f.rules);
END $$;
ALTER FUNCTION admin_reg_field_rules_set(text, text, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_rules_set(text, text, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_rules_set(text, text, jsonb, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_rules_set(text, text, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- The enforcement: on every insert and every change of the data of a record, whatever the door (form, API, template upload).
CREATE OR REPLACE FUNCTION reg_rules_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; nv jsonb; ov jsonb; n numeric; errs jsonb := '[]'::jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.data IS NOT DISTINCT FROM OLD.data THEN RETURN NEW; END IF;
  FOR f IN SELECT x.code, x.rules FROM public.register_fields x WHERE x.register_key = NEW.register_key AND x.is_active AND x.rules IS NOT NULL ORDER BY x.sort_order, x.code LOOP
    nv := NEW.data -> f.code;
    ov := CASE WHEN TG_OP = 'UPDATE' THEN OLD.data -> f.code END;
    IF NOT public.rcol_present(nv) OR nv IS NOT DISTINCT FROM ov THEN CONTINUE; END IF;
    IF f.rules ? 'min' OR f.rules ? 'max' THEN
      BEGIN n := (nv #>> '{}')::numeric; EXCEPTION WHEN others THEN n := NULL; END;
      IF n IS NOT NULL AND ((f.rules ? 'min' AND n < (f.rules ->> 'min')::numeric) OR (f.rules ? 'max' AND n > (f.rules ->> 'max')::numeric)) THEN
        errs := errs || public.reg_err_item('/data/' || f.code, 'out_of_range', 'Outside the range set in Settings.');
      END IF;
    END IF;
    IF f.rules ? 'pattern' AND jsonb_typeof(nv) = 'string' AND (nv #>> '{}') !~ (f.rules ->> 'pattern') THEN
      errs := errs || public.reg_err_item('/data/' || f.code, 'pattern', 'Does not match the pattern set in Settings.');
    END IF;
    IF f.rules ? 'unique' AND EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key = NEW.register_key AND r.entity_id <> NEW.entity_id AND r.state <> 'voided' AND r.data -> f.code = nv) THEN
      errs := errs || public.reg_err_item('/data/' || f.code, 'not_unique', 'Another record already has this value.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION reg_rules_apply() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_rules_apply() FROM PUBLIC;
DROP TRIGGER IF EXISTS register_records_rules ON register_records;
CREATE TRIGGER register_records_rules BEFORE INSERT OR UPDATE OF data ON register_records FOR EACH ROW EXECUTE FUNCTION reg_rules_apply();
