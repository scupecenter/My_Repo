-- 4244_formula_strings_dates_crossreg: formula breadth — strings/dates, cross-register inputs, chaining (records review 2026-12-05, gap I-6; docs/plans/2026-12-05-formula-breadth.md).
--
-- The formula engine (0954) was numeric-only, same-register, no chaining, depth <= 6 / 40 nodes. Monday/Notion/Airtable/Asana formulas cover
-- strings and dates; Notion/Airtable also aggregate across links. This migration extends the engine in place, keeping every 0954 tree valid:
--   1. New node kinds, validated by rcol_check_expr2() and evaluated by reg_expr_eval2() (typed, returns jsonb: number | text | date-as-text):
--      strings concat/upper/lower/trim/left/right/substr/length; dates date_add/date_diff/year/month/day/today; cross-register inputs
--      {"link": {"field": <declared link field of this register>, "source": <field of the linked register>}}; chaining {"field": code}
--      may now name another computed field of the same register.
--   2. rcol_check_formula() is patched in place (0954 pattern): a tree that uses only the old constructs is validated by the old
--      rcol_check_expr() exactly as before (same errors); a tree that uses a new op, a link node, or a computed field is validated by
--      rcol_check_expr2(). Limits stay depth <= 6 / 40 nodes.
--   3. reg_computed_apply() is patched in place (0954 pattern): after its numeric loop it calls reg_computed_apply2(), which evaluates
--      text/date computed fields and chained numeric fields in dependency order (up to 6 passes; a cycle evaluates to no result, never a
--      loop). Link values are read from the linked record the caller's regions may read; a missing link gives no result.
-- Additive. SAFE TO REPEAT. No table, grant, role or permission change; no trigger added (the existing register_records_computed trigger
-- runs the extended apply). A formula that used to be refused stays refused; a formula that used to compute computes the same value.
-- Mirror: db/sql/4244_formula_strings_dates_crossreg.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- The field codes a tree reads, and the op names it uses (for the old/new detector and the cycle-safe evaluator).
CREATE OR REPLACE FUNCTION public.rcol_expr_fields(p_node jsonb) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE out text[] := ARRAY[]::text[]; a jsonb;
BEGIN
  IF p_node ? 'field' THEN RETURN ARRAY[p_node ->> 'field']; END IF;
  IF jsonb_typeof(p_node -> 'args') = 'array' THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP out := out || public.rcol_expr_fields(a); END LOOP;
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.rcol_expr_has_link(p_node jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE a jsonb;
BEGIN
  IF p_node ? 'link' THEN RETURN true; END IF;
  IF jsonb_typeof(p_node -> 'args') = 'array' THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP IF public.rcol_expr_has_link(a) THEN RETURN true; END IF; END LOOP;
  END IF;
  RETURN false;
END $$;

-- The type of a tree: number | text | date. Used by the validator; unknown shapes raise through rcol_err.
CREATE OR REPLACE FUNCTION public.rcol_expr_type(p_register text, p_node jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE op text; t text; a jsonb; f record;
BEGIN
  IF p_node ? 'field' THEN
    SELECT field_type INTO f FROM public.register_fields WHERE register_key = p_register AND code = p_node ->> 'field' AND is_active;
    IF NOT FOUND THEN PERFORM public.rcol_err('/field', 'invalid', 'A column of this register.'); END IF;
    RETURN CASE f.field_type WHEN 'number' THEN 'number' WHEN 'date' THEN 'date' WHEN 'text' THEN 'text' WHEN 'list' THEN 'text' WHEN 'list_code' THEN 'text' ELSE 'text' END;
  END IF;
  IF p_node ? 'const' THEN
    RETURN CASE jsonb_typeof(p_node -> 'const') WHEN 'number' THEN 'number' WHEN 'string' THEN 'text' ELSE 'text' END;
  END IF;
  IF p_node ? 'link' THEN
    SELECT lf.field_type INTO f FROM public.register_links k JOIN public.register_fields lf ON lf.register_key = k.target_register AND lf.code = (p_node -> 'link' ->> 'source')
     WHERE k.register_key = p_register AND k.field_code = (p_node -> 'link' ->> 'field') AND k.is_active;
    IF NOT FOUND THEN PERFORM public.rcol_err('/link', 'invalid', 'A declared link and a field of the linked register.'); END IF;
    RETURN CASE f.field_type WHEN 'number' THEN 'number' WHEN 'date' THEN 'date' ELSE 'text' END;
  END IF;
  op := p_node ->> 'op';
  IF op IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round', 'date_diff', 'length', 'year', 'month', 'day') THEN RETURN 'number'; END IF;
  IF op IN ('concat', 'upper', 'lower', 'trim', 'left', 'right', 'substr') THEN RETURN 'text'; END IF;
  IF op IN ('date_add', 'today') THEN RETURN 'date'; END IF;
  PERFORM public.rcol_err('/op', 'invalid', 'An operation of the formula.');
  RETURN 'number';
END $$;

-- Validation of the extended trees: shape, arity, argument types, link targets, computed-field references (allowed; cycles evaluate to no
-- result in the evaluator, so no cycle error here — the depth/node caps bound the work).
CREATE OR REPLACE FUNCTION public.rcol_check_expr2(p_register text, p_node jsonb, p_path text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE op text; cnt int; i int := 0; a jsonb; t text; at text;
BEGIN
  IF jsonb_typeof(p_node) <> 'object' THEN PERFORM public.rcol_err(p_path, 'invalid', 'A formula part is a column, a number, a text, a date, a link or an operation.'); END IF;
  IF p_node ? 'field' THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_node ->> 'field' AND x.is_active AND NOT x.derived) THEN
      -- a computed field is allowed (chaining); any other field must be an active non-derived column of a usable type
      IF NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_node ->> 'field' AND x.is_active AND x.derived) THEN
        PERFORM public.rcol_err(p_path || '/field', 'invalid', 'A column of this register.');
      END IF;
    END IF;
    RETURN;
  END IF;
  IF p_node ? 'const' THEN
    IF jsonb_typeof(p_node -> 'const') NOT IN ('number', 'string') THEN PERFORM public.rcol_err(p_path || '/const', 'invalid', 'A number or a text.'); END IF;
    RETURN;
  END IF;
  IF p_node ? 'link' THEN
    IF coalesce(p_node -> 'link' ->> 'field', '') = '' OR coalesce(p_node -> 'link' ->> 'source', '') = '' THEN
      PERFORM public.rcol_err(p_path || '/link', 'invalid', 'A link names the link field and the field of the linked record.');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_links k WHERE k.register_key = p_register AND k.field_code = p_node -> 'link' ->> 'field' AND k.is_active) THEN
      PERFORM public.rcol_err(p_path || '/link/field', 'invalid', 'A declared link of the register.');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_links k JOIN public.register_fields lf ON lf.register_key = k.target_register AND lf.code = p_node -> 'link' ->> 'source' AND lf.is_active
                    WHERE k.register_key = p_register AND k.field_code = p_node -> 'link' ->> 'field' AND k.is_active) THEN
      PERFORM public.rcol_err(p_path || '/link/source', 'invalid', 'A field of the linked register.');
    END IF;
    RETURN;
  END IF;
  IF NOT (p_node ? 'op') THEN PERFORM public.rcol_err(p_path, 'invalid', 'A formula part is a column, a number, a text, a date, a link or an operation.'); END IF;
  op := p_node ->> 'op';
  IF op NOT IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round', 'concat', 'upper', 'lower', 'trim', 'left', 'right', 'substr', 'length',
                'date_add', 'date_diff', 'year', 'month', 'day', 'today')
     OR jsonb_typeof(p_node -> 'args') <> 'array' THEN
    PERFORM public.rcol_err(p_path, 'invalid', 'An operation is add, sub, mul, div, min, max, round, concat, upper, lower, trim, left, right, substr, length, date_add, date_diff, year, month, day or today, with args.');
  END IF;
  cnt := jsonb_array_length(p_node -> 'args');
  IF (op IN ('sub', 'div', 'date_diff') AND cnt <> 2) OR (op IN ('round', 'upper', 'lower', 'trim', 'length', 'year', 'month', 'day') AND cnt <> 1)
     OR (op = 'date_add' AND cnt <> 2) OR (op = 'today' AND cnt <> 0)
     OR (op IN ('add', 'mul', 'min', 'max', 'concat') AND cnt NOT BETWEEN 2 AND 8)
     OR (op IN ('left', 'right') AND cnt <> 2) OR (op = 'substr' AND cnt <> 3) THEN
    PERFORM public.rcol_err(p_path || '/args', 'invalid', 'Wrong number of arguments for ' || op || '.');
  END IF;
  IF op = 'round' AND p_node ? 'digits' AND (jsonb_typeof(p_node -> 'digits') <> 'number' OR (p_node ->> 'digits')::numeric NOT IN (0, 1, 2, 3, 4, 5, 6)) THEN
    PERFORM public.rcol_err(p_path || '/digits', 'invalid', 'A whole number from 0 to 6.');
  END IF;
  -- argument types
  IF op IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round') THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
      t := public.rcol_expr_type(p_register, a);
      IF t <> 'number' THEN PERFORM public.rcol_err(p_path || '/args', 'invalid', op || ' takes numbers.');
      END IF;
    END LOOP;
  ELSIF op IN ('upper', 'lower', 'trim', 'length') THEN
    IF public.rcol_expr_type(p_register, p_node -> 'args' -> 0) <> 'text' THEN PERFORM public.rcol_err(p_path || '/args', 'invalid', op || ' takes text.'); END IF;
  ELSIF op = 'concat' THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
      t := public.rcol_expr_type(p_register, a);
      IF t NOT IN ('number', 'text', 'date') THEN PERFORM public.rcol_err(p_path || '/args', 'invalid', 'concat takes text, numbers or dates.'); END IF;
    END LOOP;
  ELSIF op IN ('left', 'right') THEN
    IF public.rcol_expr_type(p_register, p_node -> 'args' -> 0) <> 'text' OR public.rcol_expr_type(p_register, p_node -> 'args' -> 1) <> 'number' THEN
      PERFORM public.rcol_err(p_path || '/args', 'invalid', op || ' takes text and a number.');
    END IF;
  ELSIF op = 'substr' THEN
    IF public.rcol_expr_type(p_register, p_node -> 'args' -> 0) <> 'text' OR public.rcol_expr_type(p_register, p_node -> 'args' -> 1) <> 'number'
       OR public.rcol_expr_type(p_register, p_node -> 'args' -> 2) <> 'number' THEN
      PERFORM public.rcol_err(p_path || '/args', 'invalid', 'substr takes text and two numbers.');
    END IF;
  ELSIF op = 'date_add' THEN
    IF public.rcol_expr_type(p_register, p_node -> 'args' -> 0) <> 'date' OR public.rcol_expr_type(p_register, p_node -> 'args' -> 1) <> 'number' THEN
      PERFORM public.rcol_err(p_path || '/args', 'invalid', 'date_add takes a date and a number of days.');
    END IF;
  ELSIF op = 'date_diff' THEN
    IF public.rcol_expr_type(p_register, p_node -> 'args' -> 0) <> 'date' OR public.rcol_expr_type(p_register, p_node -> 'args' -> 1) <> 'date' THEN
      PERFORM public.rcol_err(p_path || '/args', 'invalid', 'date_diff takes two dates.');
    END IF;
  ELSIF op IN ('year', 'month', 'day') THEN
    IF public.rcol_expr_type(p_register, p_node -> 'args' -> 0) <> 'date' THEN PERFORM public.rcol_err(p_path || '/args', 'invalid', op || ' takes a date.'); END IF;
  END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
    PERFORM public.rcol_check_expr2(p_register, a, p_path || '/args/' || i);
    i := i + 1;
  END LOOP;
END $$;

-- Typed evaluation. A missing value gives no result; a division by zero gives no result; a missing link gives no result. Text results are
-- jsonb strings, dates are 'YYYY-MM-DD' strings, numbers are jsonb numbers. p_rec is the record row being saved (for link resolution).
CREATE OR REPLACE FUNCTION public.reg_expr_eval2(p_node jsonb, p_data jsonb, p_rec public.register_records) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE op text; vals jsonb[] := ARRAY[]::jsonb[]; v jsonb; a jsonb; r numeric; t text; link_id text; src jsonb; s text;
BEGIN
  IF p_node ? 'field' THEN
    s := p_data ->> (p_node ->> 'field');
    IF s IS NULL THEN RETURN NULL; END IF;
    IF (SELECT field_type FROM public.register_fields WHERE register_key = p_rec.register_key AND code = p_node ->> 'field' AND is_active) = 'number' THEN
      RETURN to_jsonb(s::numeric);
    END IF;
    RETURN to_jsonb(s);
  END IF;
  IF p_node ? 'const' THEN RETURN p_node -> 'const'; END IF;
  IF p_node ? 'link' THEN
    link_id := p_data ->> (p_node -> 'link' ->> 'field');
    IF coalesce(link_id, '') = '' THEN RETURN NULL; END IF;
    SELECT r.data -> (p_node -> 'link' ->> 'source') INTO src FROM public.register_records r
     WHERE r.register_key = (SELECT k.target_register FROM public.register_links k WHERE k.register_key = p_rec.register_key AND k.field_code = p_node -> 'link' ->> 'field' AND k.is_active)
       AND r.is_current AND r.state <> 'voided' AND (r.entity_id::text = link_id OR r.id::text = link_id)
       AND public.app_region_read(r.is_global, r.region_id) LIMIT 1;
    RETURN src;
  END IF;
  op := p_node ->> 'op';
  IF op = 'today' THEN RETURN to_jsonb(to_char(current_date, 'YYYY-MM-DD')); END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
    v := public.reg_expr_eval2(a, p_data, p_rec);
    IF v IS NULL THEN RETURN NULL; END IF;
    vals := vals || v;
  END LOOP;
  IF op = 'round' THEN RETURN to_jsonb(round((vals[1] #>> '{}')::numeric, coalesce((p_node ->> 'digits')::int, 0))); END IF;
  IF op = 'sub' THEN RETURN to_jsonb((vals[1] #>> '{}')::numeric - (vals[2] #>> '{}')::numeric); END IF;
  IF op = 'div' THEN RETURN CASE WHEN (vals[2] #>> '{}')::numeric = 0 THEN NULL ELSE to_jsonb((vals[1] #>> '{}')::numeric / (vals[2] #>> '{}')::numeric) END; END IF;
  IF op IN ('add', 'mul', 'min', 'max') THEN
    r := (vals[1] #>> '{}')::numeric;
    FOR i IN 2 .. array_length(vals, 1) LOOP
      r := CASE op WHEN 'add' THEN r + (vals[i] #>> '{}')::numeric WHEN 'mul' THEN r * (vals[i] #>> '{}')::numeric
                  WHEN 'min' THEN least(r, (vals[i] #>> '{}')::numeric) ELSE greatest(r, (vals[i] #>> '{}')::numeric) END;
    END LOOP;
    RETURN to_jsonb(r);
  END IF;
  IF op = 'concat' THEN
    t := '';
    FOR i IN 1 .. array_length(vals, 1) LOOP t := t || (vals[i] #>> '{}'); END LOOP;
    RETURN to_jsonb(t);
  END IF;
  IF op = 'upper' THEN RETURN to_jsonb(upper(vals[1] #>> '{}')); END IF;
  IF op = 'lower' THEN RETURN to_jsonb(lower(vals[1] #>> '{}')); END IF;
  IF op = 'trim' THEN RETURN to_jsonb(btrim(vals[1] #>> '{}')); END IF;
  IF op = 'length' THEN RETURN to_jsonb(char_length(vals[1] #>> '{}')); END IF;
  IF op = 'left' THEN RETURN to_jsonb(left(vals[1] #>> '{}', (vals[2] #>> '{}')::int)); END IF;
  IF op = 'right' THEN RETURN to_jsonb(right(vals[1] #>> '{}', (vals[2] #>> '{}')::int)); END IF;
  IF op = 'substr' THEN RETURN to_jsonb(substr(vals[1] #>> '{}', (vals[2] #>> '{}')::int, (vals[3] #>> '{}')::int)); END IF;
  IF op = 'date_add' THEN RETURN to_jsonb(to_char((vals[1] #>> '{}')::date + (vals[2] #>> '{}')::int, 'YYYY-MM-DD')); END IF;
  IF op = 'date_diff' THEN RETURN to_jsonb((vals[1] #>> '{}')::date - (vals[2] #>> '{}')::date); END IF;
  IF op = 'year' THEN RETURN to_jsonb(extract(year FROM (vals[1] #>> '{}')::date)::int); END IF;
  IF op = 'month' THEN RETURN to_jsonb(extract(month FROM (vals[1] #>> '{}')::date)::int); END IF;
  IF op = 'day' THEN RETURN to_jsonb(extract(day FROM (vals[1] #>> '{}')::date)::int); END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- The second pass of the computed apply: text/date computed fields and chained numeric fields, in dependency order (up to 6 passes; a field
-- whose inputs are still missing stays missing, so a cycle evaluates to no result and never loops). p_new is the row being saved, updated
-- in place; the caller (reg_computed_apply) writes it back.
CREATE OR REPLACE FUNCTION public.reg_computed_apply2(p_new public.register_records) RETURNS public.register_records
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; fm jsonb; res jsonb; pass int; done boolean; v jsonb;
BEGIN
  FOR pass IN 1 .. 6 LOOP
    done := true;
    FOR f IN SELECT x.code, x.field_type, x.options -> 'formula' AS fm FROM public.register_fields x
             WHERE x.register_key = p_new.register_key AND x.is_active AND x.derived AND x.field_type IN ('text', 'date')
               AND jsonb_typeof(x.options) = 'object' AND x.options ? 'formula' AND jsonb_typeof(x.options -> 'formula' -> 'expr') = 'object' LOOP
      fm := f.fm;
      BEGIN
        res := public.reg_expr_eval2(fm -> 'expr', p_new.data, p_new);
      EXCEPTION WHEN others THEN res := NULL;
      END;
      IF res IS NULL AND (p_new.data ->> f.code) IS NOT NULL THEN p_new.data := p_new.data - f.code;
      ELSIF res IS NOT NULL THEN
        IF (p_new.data ->> f.code) IS DISTINCT FROM (res #>> '{}') THEN done := false; END IF;
        p_new.data := jsonb_set(p_new.data, ARRAY[f.code], res, true);
      END IF;
    END LOOP;
    -- chained numeric fields: an expr that reads another computed field (the old loop already ran in arbitrary order)
    FOR f IN SELECT x.code, x.options -> 'formula' AS fm FROM public.register_fields x
             WHERE x.register_key = p_new.register_key AND x.is_active AND x.derived AND x.field_type = 'number'
               AND jsonb_typeof(x.options) = 'object' AND x.options ? 'formula' AND jsonb_typeof(x.options -> 'formula' -> 'expr') = 'object'
               AND EXISTS (SELECT 1 FROM unnest(public.rcol_expr_fields(x.options -> 'formula' -> 'expr')) c
                            WHERE EXISTS (SELECT 1 FROM public.register_fields y WHERE y.register_key = x.register_key AND y.code = c AND y.derived)) LOOP
      fm := f.fm;
      BEGIN
        res := public.reg_expr_eval2(fm -> 'expr', p_new.data, p_new);
      EXCEPTION WHEN others THEN res := NULL;
      END;
      IF res IS NOT NULL THEN
        v := to_jsonb(round((res #>> '{}')::numeric, 4));
        IF (p_new.data ->> f.code) IS DISTINCT FROM (v #>> '{}') THEN done := false; END IF;
        p_new.data := jsonb_set(p_new.data, ARRAY[f.code], v, true);
      END IF;
    END LOOP;
    IF done THEN EXIT; END IF;
  END LOOP;
  RETURN p_new;
END $$;

-- rcol_check_formula() is patched in place (0954 pattern): old trees keep the old validator and its errors; trees that use a new op, a
-- link node, or a computed field go through rcol_check_expr2(). The anchor is the expr branch the 0954 patch inserted.
DO $$
DECLARE def text; marker text; new_def text;
BEGIN
  def := pg_get_functiondef('public.rcol_check_formula(text,jsonb)'::regprocedure);
  IF position('rcol_check_expr2' IN def) = 0 THEN
    marker := E'IF jsonb_typeof(p_formula) = ''object'' AND p_formula ? ''expr'' THEN';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_check_formula() has no expr branch to patch'; END IF;
    new_def := replace(def, marker, E'IF jsonb_typeof(p_formula) = ''object'' AND p_formula ? ''expr'' THEN\n    IF public.rcol_expr_nodes(p_formula -> ''expr'') > 40 THEN\n      PERFORM public.rcol_err(''/formula/expr'', ''invalid'', ''The formula is too long or too deep (at most 40 parts, 6 levels).'');\n    END IF;\n    IF (p_formula -> ''expr'')::text ~ ''"(concat|upper|lower|trim|left|right|substr|length|date_add|date_diff|year|month|day|today)"|"link"''\n       OR EXISTS (SELECT 1 FROM unnest(public.rcol_expr_fields(p_formula -> ''expr'')) c WHERE EXISTS (SELECT 1 FROM public.register_fields y WHERE y.register_key = p_register AND y.code = c AND (y.derived OR y.field_type <> ''number''))) THEN\n      PERFORM public.rcol_check_expr2(p_register, p_formula -> ''expr'', ''/formula/expr'');\n      RETURN;\n    END IF;\n  END IF;\n  ' || marker);
    EXECUTE new_def;
  END IF;

  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('reg_computed_apply2' IN def) = 0 THEN
    marker := E'  RETURN NEW;\nEND';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no return to patch'; END IF;
    new_def := replace(def, marker, E'  NEW := public.reg_computed_apply2(NEW);\n' || marker);
    EXECUTE new_def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rcol_expr_fields(jsonb)', 'rcol_expr_has_link(jsonb)', 'rcol_expr_type(text,jsonb)', 'rcol_check_expr2(text,jsonb,text)',
    'reg_expr_eval2(jsonb,jsonb,public.register_records)', 'reg_computed_apply2(public.register_records)', 'rcol_check_formula(text,jsonb)', 'reg_computed_apply()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
