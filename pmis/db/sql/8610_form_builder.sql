-- 8610: Form builder for the registers (FT2-10). Mirror: apps/api/prisma/migrations/8610_form_builder/migration.sql (kept byte-identical).
--
-- Additive. The columns, sections and order of a register form already live in register_fields and register_sections (0095). This adds the design of one
-- field on that form, on the same row (no new table, no new grant):
--   help_en, help_ar   a short line under the label (up to 300 characters)
--   form_width         'full' (a whole row) or 'half' (two to a row); null = the screen decides as before
--   show_when          the field is on the form only when every condition holds (up to 5); a hidden field is not sent and is not asked for
--   required_when      the field is needed to submit only when every condition holds (up to 5); a column that is already required stays required
-- A condition is {"field": <another column of the register>, "op": eq | ne | in | filled | empty, "value": <text, yes/no or a list for in>}.
-- admin_reg_form_save(register, rules, reason) is the one door (System Admin or a delegate of fields.edit, as admin_reg_field_prefill_set): one call saves the
-- design of every field named in rules, checks each one (the field and the fields it reads exist and are active, a field never reads itself, no loop between
-- show_when rules, a required column is never hidden, the condition shape), bumps the version of the changed columns and writes one audit row with the
-- before and after. Nothing is written to any record and no permission is widened. The submit of a record checks required_when and show_when in the API
-- (the same rule as the form), and the form shows the same result before the person submits.
ALTER TABLE register_fields
  ADD COLUMN help_en text CHECK (help_en IS NULL OR char_length(help_en) BETWEEN 1 AND 300),
  ADD COLUMN help_ar text CHECK (help_ar IS NULL OR char_length(help_ar) BETWEEN 1 AND 300),
  ADD COLUMN form_width text CHECK (form_width IS NULL OR form_width IN ('full', 'half')),
  ADD COLUMN show_when jsonb CHECK (show_when IS NULL OR (jsonb_typeof(show_when) = 'array' AND jsonb_array_length(show_when) BETWEEN 1 AND 5)),
  ADD COLUMN required_when jsonb CHECK (required_when IS NULL OR (jsonb_typeof(required_when) = 'array' AND jsonb_array_length(required_when) BETWEEN 1 AND 5));
COMMENT ON COLUMN register_fields.help_en IS '8610 (FT2-10): the line under the label on the register form (English).';
COMMENT ON COLUMN register_fields.help_ar IS '8610 (FT2-10): the line under the label on the register form (Arabic).';
COMMENT ON COLUMN register_fields.form_width IS '8610 (FT2-10): full or half of a form row; null = the screen decides.';
COMMENT ON COLUMN register_fields.show_when IS '8610 (FT2-10): the field is on the form only when all of these conditions hold.';
COMMENT ON COLUMN register_fields.required_when IS '8610 (FT2-10): the field is needed to submit only when all of these conditions hold.';

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last,
    'help_en', f.help_en, 'help_ar', f.help_ar, 'form_width', f.form_width, 'show_when', f.show_when, 'required_when', f.required_when, 'version', f.version)
$$;

-- The conditions of one field, checked: shape, operators, the fields they read.
CREATE OR REPLACE FUNCTION reg_form_conds_check(p_register text, p_code text, p_conds jsonb, p_kind text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb; fld text; op text; v jsonb; i integer := 0; path text;
BEGIN
  IF p_conds IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(p_conds) <> 'array' OR jsonb_array_length(p_conds) NOT BETWEEN 1 AND 5 THEN
    PERFORM public.wfe_err1('/rules/' || p_code || '/' || p_kind, 'invalid', 'Give one to five conditions, or none.');
  END IF;
  FOR c IN SELECT x FROM jsonb_array_elements(p_conds) x LOOP
    path := '/rules/' || p_code || '/' || p_kind || '/' || i;
    i := i + 1;
    IF jsonb_typeof(c) <> 'object' THEN PERFORM public.wfe_err1(path, 'invalid', 'A condition is an object.'); END IF;
    fld := c ->> 'field'; op := c ->> 'op'; v := c -> 'value';
    IF fld IS NULL OR fld = p_code THEN PERFORM public.wfe_err1(path || '/field', 'invalid', 'A condition reads another column of the register.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_fields WHERE register_key = p_register AND code = fld AND is_active) THEN
      PERFORM public.wfe_err1(path || '/field', 'invalid', 'This column does not exist in the register or is switched off.');
    END IF;
    IF op IS NULL OR op NOT IN ('eq', 'ne', 'in', 'filled', 'empty') THEN PERFORM public.wfe_err1(path || '/op', 'invalid', 'The operator is eq, ne, in, filled or empty.'); END IF;
    IF op IN ('eq', 'ne') AND (v IS NULL OR jsonb_typeof(v) NOT IN ('string', 'number', 'boolean') OR char_length(v #>> '{}') > 200) THEN
      PERFORM public.wfe_err1(path || '/value', 'invalid', 'Give the value to compare with (text, number or yes/no, up to 200 characters).');
    END IF;
    IF op = 'in' AND (v IS NULL OR jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) NOT BETWEEN 1 AND 50
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e) NOT IN ('string', 'number', 'boolean') OR char_length(e #>> '{}') > 200)) THEN
      PERFORM public.wfe_err1(path || '/value', 'invalid', 'Give a list of one to 50 values.');
    END IF;
    IF op IN ('filled', 'empty') AND v IS NOT NULL AND jsonb_typeof(v) <> 'null' THEN
      PERFORM public.wfe_err1(path || '/value', 'invalid', 'This operator takes no value.');
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION admin_reg_form_save(p_register text, p_rules jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k text; r jsonb; old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
  bef jsonb := '{}'::jsonb; aft jsonb := '{}'::jsonb; changed integer := 0;
  n_help_en text; n_help_ar text; n_width text; n_show jsonb; n_req jsonb; looped boolean;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF p_rules IS NULL OR jsonb_typeof(p_rules) <> 'object' OR p_rules = '{}'::jsonb THEN
    PERFORM public.wfe_err1('/rules', 'required', 'Give the design of at least one column.');
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_rules)) > 300 THEN PERFORM public.wfe_err1('/rules', 'invalid', 'At most 300 columns in one save.'); END IF;
  FOR k, r IN SELECT x.key, x.value FROM jsonb_each(p_rules) x LOOP
    IF jsonb_typeof(r) <> 'object' THEN PERFORM public.wfe_err1('/rules/' || k, 'invalid', 'The design of a column is an object.'); END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(r) z WHERE z NOT IN ('help_en', 'help_ar', 'form_width', 'show_when', 'required_when', 'version')) THEN
      PERFORM public.wfe_err1('/rules/' || k, 'invalid', 'Only help_en, help_ar, form_width, show_when and required_when can be set here.');
    END IF;
    old_f := public.rcol_lock(p_register, k);
    IF r ? 'version' AND jsonb_typeof(r -> 'version') = 'number' AND (r ->> 'version')::integer <> old_f.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column ' || k || ' changed since you read it. Reload and try again.'));
    END IF;
    IF NOT old_f.is_active THEN PERFORM public.wfe_err1('/rules/' || k, 'invalid', 'This column is switched off.'); END IF;
    n_help_en := CASE WHEN r ? 'help_en' THEN nullif(btrim(r ->> 'help_en'), '') ELSE old_f.help_en END;
    n_help_ar := CASE WHEN r ? 'help_ar' THEN nullif(btrim(r ->> 'help_ar'), '') ELSE old_f.help_ar END;
    n_width   := CASE WHEN r ? 'form_width' THEN nullif(r ->> 'form_width', '') ELSE old_f.form_width END;
    n_show    := CASE WHEN r ? 'show_when' THEN CASE WHEN jsonb_typeof(r -> 'show_when') = 'null' THEN NULL ELSE r -> 'show_when' END ELSE old_f.show_when END;
    n_req     := CASE WHEN r ? 'required_when' THEN CASE WHEN jsonb_typeof(r -> 'required_when') = 'null' THEN NULL ELSE r -> 'required_when' END ELSE old_f.required_when END;
    IF char_length(coalesce(n_help_en, '')) > 300 OR char_length(coalesce(n_help_ar, '')) > 300 THEN
      PERFORM public.wfe_err1('/rules/' || k || '/help_en', 'invalid', 'The help line is at most 300 characters.');
    END IF;
    IF n_width IS NOT NULL AND n_width NOT IN ('full', 'half') THEN PERFORM public.wfe_err1('/rules/' || k || '/form_width', 'invalid', 'The width is full or half.'); END IF;
    PERFORM public.reg_form_conds_check(p_register, k, n_show, 'show_when');
    PERFORM public.reg_form_conds_check(p_register, k, n_req, 'required_when');
    IF n_show IS NOT NULL AND (old_f.required OR old_f.derived) THEN
      PERFORM public.wfe_err1('/rules/' || k || '/show_when', 'required_hidden', 'A required or system-filled column cannot be hidden by a condition. Use "required when" instead.');
    END IF;
    IF n_req IS NOT NULL AND old_f.derived THEN
      PERFORM public.wfe_err1('/rules/' || k || '/required_when', 'invalid', 'A system-filled column cannot be required by a condition.');
    END IF;
    IF n_help_en IS NOT DISTINCT FROM old_f.help_en AND n_help_ar IS NOT DISTINCT FROM old_f.help_ar AND n_width IS NOT DISTINCT FROM old_f.form_width
       AND n_show IS NOT DISTINCT FROM old_f.show_when AND n_req IS NOT DISTINCT FROM old_f.required_when THEN
      CONTINUE;
    END IF;
    UPDATE public.register_fields x SET help_en = n_help_en, help_ar = n_help_ar, form_width = n_width, show_when = n_show, required_when = n_req, version = x.version + 1
    WHERE x.register_key = p_register AND x.code = k RETURNING * INTO f;
    bef := bef || jsonb_build_object(k, public.rcol_json(old_f));
    aft := aft || jsonb_build_object(k, public.rcol_json(f));
    changed := changed + 1;
  END LOOP;
  -- no loop between show_when rules (A shown when B, B shown when A)
  WITH RECURSIVE g AS (
    SELECT x.code AS src, c ->> 'field' AS dst FROM public.register_fields x, jsonb_array_elements(x.show_when) c
    WHERE x.register_key = p_register AND x.is_active AND x.show_when IS NOT NULL
  ), w(start, cur, path) AS (
    SELECT g.src, g.dst, ARRAY[g.src] FROM g
    UNION ALL
    SELECT w.start, g.dst, w.path || w.cur FROM w JOIN g ON g.src = w.cur WHERE w.cur <> w.start AND NOT (w.cur = ANY (w.path))
  )
  SELECT EXISTS (SELECT 1 FROM w WHERE w.cur = w.start) INTO looped;
  IF looped THEN
    PERFORM public.wfe_err1('/rules', 'loop', 'Two or more columns show each other. A column cannot depend, directly or through others, on itself.');
  END IF;
  IF changed > 0 THEN
    PERFORM public.log_audit_write('register_form_save', 'register', p_register, bef, aft, p_reason);
  END IF;
  RETURN jsonb_build_object('register_key', p_register, 'changed', changed);
END $$;
ALTER FUNCTION reg_form_conds_check(text, text, jsonb, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_form_conds_check(text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reg_form_conds_check(text, text, jsonb, text) TO pmis_definer;
ALTER FUNCTION admin_reg_form_save(text, jsonb, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_form_save(text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_form_save(text, jsonb, text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_form_save(text, jsonb, text) TO pmis_app;
  END IF;
END $$;
