-- Formula breadth (records review 2026-12-05, gap I-6; docs/plans/2026-12-05-formula-breadth.md). Builds on the expression engine of 0954.
-- A computed column's expression tree gets typed values and more operations; computed columns can read other computed columns of the same register.
--   * Value types: number, text, date (a value in the form YYYY-MM-DD) and the truth value of a test. A column part is {"field": code} (number, date, text or list column),
--     {"const": number or text}, {"date": "YYYY-MM-DD"} or an operation. The result of the whole expression must be a number (computed columns stay number columns).
--   * Operations (number): add sub mul div min max round (as before), abs, days_between(from, to), date_part(date, part year|month|day|dow), len(text).
--     Date: add_days(date, number). Text: concat (2 to 8), lower. Tests: eq ne gt ge lt le (two parts of the same type, "as" names it: number, text or date), and, or (2 to 8), not.
--     Choice: if(test, a, b) (a and b of one type). A missing value gives no result; a division by zero gives no result; if evaluates only the branch it needs.
--   * Chaining: a field part may be another computed column of the register. Saving a column checks for a loop (a column that reads itself through others) and refuses it
--     (`cycle`); the chain is at most 5 columns deep. Columns are computed in the order of their depth, so a column always sees the fresh value of the ones it reads.
--   * Cross-register inputs stay out (that is the lookup/rollup gap, I-2). The 0954 expr, the two-column form of 0095, and #1489's back-fill (which calls reg_expr_eval) keep working.
-- Additive. SAFE TO REPEAT. Patches reg_computed_apply and admin_reg_field_save_core in place (anchored, idempotent, each step checked); no table, grant or permission change.
-- Mirror: apps/api/prisma/migrations/4219_formula_breadth/migration.sql (byte-identical).

-- a valid calendar date written YYYY-MM-DD
CREATE OR REPLACE FUNCTION rcol_date_ok(p text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN p ~ '^\d{4}-\d{2}-\d{2}$' AND to_char(p::date, 'YYYY-MM-DD') = p;
EXCEPTION WHEN others THEN RETURN false;
END $$;

-- the input columns an expression may name: number (typed in or computed), date, text, list
CREATE OR REPLACE FUNCTION rcol_expr_type(p_register text, p_node jsonb, p_path text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE op text; cnt int; i int := 0; a jsonb; t text; ts text[] := ARRAY[]::text[]; f record; part text;
BEGIN
  IF jsonb_typeof(p_node) <> 'object' THEN PERFORM public.rcol_err(p_path, 'invalid', 'A formula part is a column, a value or an operation.'); END IF;
  IF p_node ? 'field' THEN
    SELECT x.field_type, x.derived, x.options INTO f FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_node ->> 'field' AND x.is_active;
    IF NOT FOUND OR f.field_type NOT IN ('number', 'date', 'text', 'list') OR (f.derived AND NOT (f.field_type = 'number' AND jsonb_typeof(f.options) = 'object' AND f.options ? 'formula')) THEN
      PERFORM public.rcol_err(p_path || '/field', 'invalid', 'A number, date, text or list column of this register (a computed one must be a number).');
    END IF;
    RETURN CASE WHEN f.field_type = 'list' THEN 'text' ELSE f.field_type END;
  ELSIF p_node ? 'const' THEN
    IF jsonb_typeof(p_node -> 'const') = 'number' THEN RETURN 'number'; END IF;
    IF jsonb_typeof(p_node -> 'const') = 'string' AND length(p_node ->> 'const') <= 200 THEN RETURN 'text'; END IF;
    PERFORM public.rcol_err(p_path || '/const', 'invalid', 'A number or a text of at most 200 characters.');
  ELSIF p_node ? 'date' THEN
    IF jsonb_typeof(p_node -> 'date') <> 'string' OR NOT public.rcol_date_ok(p_node ->> 'date') THEN PERFORM public.rcol_err(p_path || '/date', 'invalid', 'A date as YYYY-MM-DD.'); END IF;
    RETURN 'date';
  ELSIF p_node ? 'op' THEN
    op := p_node ->> 'op';
    IF op NOT IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round', 'abs', 'days_between', 'date_part', 'len', 'add_days', 'concat', 'lower', 'eq', 'ne', 'gt', 'ge', 'lt', 'le', 'and', 'or', 'not', 'if')
       OR jsonb_typeof(p_node -> 'args') <> 'array' THEN
      PERFORM public.rcol_err(p_path, 'invalid', 'Unknown operation or no args.');
    END IF;
    cnt := jsonb_array_length(p_node -> 'args');
    IF (op IN ('sub', 'div', 'days_between', 'add_days', 'eq', 'ne', 'gt', 'ge', 'lt', 'le') AND cnt <> 2) OR (op IN ('round', 'abs', 'date_part', 'len', 'lower', 'not') AND cnt <> 1)
       OR (op IN ('add', 'mul', 'min', 'max', 'concat', 'and', 'or') AND cnt NOT BETWEEN 2 AND 8) OR (op = 'if' AND cnt <> 3) THEN
      PERFORM public.rcol_err(p_path || '/args', 'invalid', 'Wrong number of arguments for ' || op || '.');
    END IF;
    IF op = 'round' AND p_node ? 'digits' AND (jsonb_typeof(p_node -> 'digits') <> 'number' OR (p_node ->> 'digits')::numeric NOT IN (0, 1, 2, 3, 4, 5, 6)) THEN
      PERFORM public.rcol_err(p_path || '/digits', 'invalid', 'A whole number from 0 to 6.');
    END IF;
    IF op = 'date_part' AND coalesce(p_node ->> 'part', '') NOT IN ('year', 'month', 'day', 'dow') THEN
      PERFORM public.rcol_err(p_path || '/part', 'invalid', 'year, month, day or dow.');
    END IF;
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
      ts := ts || public.rcol_expr_type(p_register, a, p_path || '/args/' || i);
      i := i + 1;
    END LOOP;
    IF op IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round', 'abs') THEN
      IF EXISTS (SELECT 1 FROM unnest(ts) u WHERE u <> 'number') THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes numbers.'); END IF;
      RETURN 'number';
    ELSIF op = 'days_between' THEN
      IF ts <> ARRAY['date', 'date'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'days_between takes two dates.'); END IF;
      RETURN 'number';
    ELSIF op = 'date_part' THEN
      IF ts <> ARRAY['date'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'date_part takes a date.'); END IF;
      RETURN 'number';
    ELSIF op = 'len' THEN
      IF ts <> ARRAY['text'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'len takes a text.'); END IF;
      RETURN 'number';
    ELSIF op = 'add_days' THEN
      IF ts <> ARRAY['date', 'number'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'add_days takes a date and a number.'); END IF;
      RETURN 'date';
    ELSIF op IN ('concat', 'lower') THEN
      IF EXISTS (SELECT 1 FROM unnest(ts) u WHERE u <> 'text') THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes texts.'); END IF;
      RETURN 'text';
    ELSIF op IN ('eq', 'ne', 'gt', 'ge', 'lt', 'le') THEN
      IF ts[1] <> ts[2] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'A test compares two parts of the same type.'); END IF;
      IF coalesce(p_node ->> 'as', '') <> ts[1] THEN PERFORM public.rcol_err(p_path || '/as', 'invalid', 'as must name the type of the parts: ' || ts[1] || '.'); END IF;
      RETURN 'bool';
    ELSIF op IN ('and', 'or', 'not') THEN
      IF EXISTS (SELECT 1 FROM unnest(ts) u WHERE u <> 'bool') THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes tests.'); END IF;
      RETURN 'bool';
    ELSE
      IF ts[1] <> 'bool' OR ts[2] <> ts[3] OR ts[2] = 'bool' THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'if takes a test and two parts of one type.'); END IF;
      RETURN ts[2];
    END IF;
  ELSE
    PERFORM public.rcol_err(p_path, 'invalid', 'A formula part is a column, a value or an operation.');
  END IF;
  RETURN NULL;
END $$;

-- 0954 name and signature kept: the expression must give a number
CREATE OR REPLACE FUNCTION rcol_check_expr(p_register text, p_node jsonb, p_path text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.rcol_expr_type(p_register, p_node, p_path) IS DISTINCT FROM 'number' THEN
    PERFORM public.rcol_err(p_path, 'type_mismatch', 'The result of a computed column is a number.');
  END IF;
END $$;

-- the typed value of a part: NULL for a missing value (a text or a date as jsonb string, a number as jsonb number, a test as jsonb boolean)
CREATE OR REPLACE FUNCTION reg_expr_val(p_node jsonb, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE op text; vals jsonb[] := ARRAY[]::jsonb[]; v jsonb; a jsonb; r numeric; s text; i int; c boolean; n numeric; d date; as_t text; x text; y text;
BEGIN
  IF p_node ? 'field' THEN
    x := p_data ->> (p_node ->> 'field');
    RETURN CASE WHEN x IS NULL OR x = '' THEN NULL ELSE to_jsonb(x) END;
  END IF;
  IF p_node ? 'const' THEN RETURN p_node -> 'const'; END IF;
  IF p_node ? 'date' THEN RETURN p_node -> 'date'; END IF;
  op := p_node ->> 'op';
  IF op = 'if' THEN
    v := public.reg_expr_val(p_node -> 'args' -> 0, p_data);
    IF v IS NULL THEN RETURN NULL; END IF;
    RETURN public.reg_expr_val(CASE WHEN (v #>> '{}')::boolean THEN p_node -> 'args' -> 1 ELSE p_node -> 'args' -> 2 END, p_data);
  END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
    v := public.reg_expr_val(a, p_data);
    IF v IS NULL THEN RETURN NULL; END IF;
    vals := vals || v;
  END LOOP;
  IF op = 'round' THEN RETURN to_jsonb(round((vals[1] #>> '{}')::numeric, coalesce((p_node ->> 'digits')::int, 0))); END IF;
  IF op = 'abs' THEN RETURN to_jsonb(abs((vals[1] #>> '{}')::numeric)); END IF;
  IF op = 'sub' THEN RETURN to_jsonb((vals[1] #>> '{}')::numeric - (vals[2] #>> '{}')::numeric); END IF;
  IF op = 'div' THEN n := (vals[2] #>> '{}')::numeric; RETURN CASE WHEN n = 0 THEN NULL ELSE to_jsonb((vals[1] #>> '{}')::numeric / n) END; END IF;
  IF op IN ('add', 'mul', 'min', 'max') THEN
    r := (vals[1] #>> '{}')::numeric;
    FOR i IN 2 .. array_length(vals, 1) LOOP
      n := (vals[i] #>> '{}')::numeric;
      r := CASE op WHEN 'add' THEN r + n WHEN 'mul' THEN r * n WHEN 'min' THEN least(r, n) ELSE greatest(r, n) END;
    END LOOP;
    RETURN to_jsonb(r);
  END IF;
  IF op = 'days_between' THEN RETURN to_jsonb((vals[2] #>> '{}')::date - (vals[1] #>> '{}')::date); END IF;
  IF op = 'date_part' THEN
    d := (vals[1] #>> '{}')::date;
    RETURN to_jsonb(CASE p_node ->> 'part' WHEN 'year' THEN extract(year FROM d) WHEN 'month' THEN extract(month FROM d) WHEN 'day' THEN extract(day FROM d) ELSE extract(dow FROM d) END::numeric);
  END IF;
  IF op = 'len' THEN RETURN to_jsonb(length(vals[1] #>> '{}')::numeric); END IF;
  IF op = 'add_days' THEN RETURN to_jsonb(((vals[1] #>> '{}')::date + ((vals[2] #>> '{}')::numeric)::int)::text); END IF;
  IF op = 'lower' THEN RETURN to_jsonb(lower(vals[1] #>> '{}')); END IF;
  IF op = 'concat' THEN
    s := '';
    FOR i IN 1 .. array_length(vals, 1) LOOP s := s || (vals[i] #>> '{}'); END LOOP;
    RETURN to_jsonb(s);
  END IF;
  IF op IN ('eq', 'ne', 'gt', 'ge', 'lt', 'le') THEN
    as_t := p_node ->> 'as';
    IF as_t = 'number' THEN
      c := CASE op WHEN 'eq' THEN (vals[1] #>> '{}')::numeric = (vals[2] #>> '{}')::numeric WHEN 'ne' THEN (vals[1] #>> '{}')::numeric <> (vals[2] #>> '{}')::numeric
                   WHEN 'gt' THEN (vals[1] #>> '{}')::numeric > (vals[2] #>> '{}')::numeric WHEN 'ge' THEN (vals[1] #>> '{}')::numeric >= (vals[2] #>> '{}')::numeric
                   WHEN 'lt' THEN (vals[1] #>> '{}')::numeric < (vals[2] #>> '{}')::numeric ELSE (vals[1] #>> '{}')::numeric <= (vals[2] #>> '{}')::numeric END;
    ELSIF as_t = 'date' THEN
      c := CASE op WHEN 'eq' THEN (vals[1] #>> '{}')::date = (vals[2] #>> '{}')::date WHEN 'ne' THEN (vals[1] #>> '{}')::date <> (vals[2] #>> '{}')::date
                   WHEN 'gt' THEN (vals[1] #>> '{}')::date > (vals[2] #>> '{}')::date WHEN 'ge' THEN (vals[1] #>> '{}')::date >= (vals[2] #>> '{}')::date
                   WHEN 'lt' THEN (vals[1] #>> '{}')::date < (vals[2] #>> '{}')::date ELSE (vals[1] #>> '{}')::date <= (vals[2] #>> '{}')::date END;
    ELSE
      x := vals[1] #>> '{}'; y := vals[2] #>> '{}';
      c := CASE op WHEN 'eq' THEN x = y WHEN 'ne' THEN x <> y WHEN 'gt' THEN x COLLATE "C" > y WHEN 'ge' THEN x COLLATE "C" >= y WHEN 'lt' THEN x COLLATE "C" < y ELSE x COLLATE "C" <= y END;
    END IF;
    RETURN to_jsonb(c);
  END IF;
  IF op = 'not' THEN RETURN to_jsonb(NOT (vals[1] #>> '{}')::boolean); END IF;
  IF op IN ('and', 'or') THEN
    c := (vals[1] #>> '{}')::boolean;
    FOR i IN 2 .. array_length(vals, 1) LOOP
      c := CASE op WHEN 'and' THEN c AND (vals[i] #>> '{}')::boolean ELSE c OR (vals[i] #>> '{}')::boolean END;
    END LOOP;
    RETURN to_jsonb(c);
  END IF;
  RETURN NULL;
END $$;

-- 0954 name and signature kept (the trigger and #1489's back-fill call it): the number the expression gives
CREATE OR REPLACE FUNCTION reg_expr_eval(p_node jsonb, p_data jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT (public.reg_expr_val(p_node, p_data) #>> '{}')::numeric
$$;

-- the columns an expression or a two-column formula reads
CREATE OR REPLACE FUNCTION rcol_formula_inputs(p_formula jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT c), ARRAY[]::text[]) FROM (
    SELECT m[1] AS c FROM regexp_matches(coalesce(p_formula -> 'expr', '{}'::jsonb)::text, '"field": "([a-z][a-z0-9_]*)"', 'g') m
    UNION SELECT p_formula ->> 'a' WHERE p_formula ? 'a'
    UNION SELECT p_formula ->> 'b' WHERE p_formula ? 'b') q WHERE c IS NOT NULL
$$;

-- how many computed columns deep a column's value is (0 = reads typed values only); a loop gives 99
CREATE OR REPLACE FUNCTION rcol_chain_depth(p_register text, p_code text) RETURNS int
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE best int := 0; d int; inp text; fm jsonb;
BEGIN
  WITH RECURSIVE walk(code, depth, path) AS (
    SELECT p_code, 0, ARRAY[p_code]
    UNION ALL
    SELECT i.c, walk.depth + 1, walk.path || i.c
    FROM walk
    JOIN public.register_fields f ON f.register_key = p_register AND f.code = walk.code AND f.is_active AND f.derived AND f.field_type = 'number' AND jsonb_typeof(f.options) = 'object' AND f.options ? 'formula'
    CROSS JOIN LATERAL unnest(public.rcol_formula_inputs(f.options -> 'formula')) AS i(c)
    JOIN public.register_fields g ON g.register_key = p_register AND g.code = i.c AND g.is_active AND g.derived AND g.field_type = 'number' AND jsonb_typeof(g.options) = 'object' AND g.options ? 'formula'
    WHERE walk.depth < 8 AND NOT (i.c = ANY (walk.path))
  )
  SELECT max(depth) INTO best FROM walk;
  RETURN coalesce(best, 0);
END $$;

-- refuse a loop and a chain deeper than 5: the column being saved, with the formula being saved
CREATE OR REPLACE FUNCTION rcol_check_chain(p_register text, p_self text, p_formula jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE seen text[] := ARRAY[]::text[]; todo text[]; nxt text[]; c text; depth int := 0; fm jsonb;
BEGIN
  IF p_formula IS NULL OR jsonb_typeof(p_formula) <> 'object' THEN RETURN; END IF;
  todo := public.rcol_formula_inputs(p_formula);
  WHILE array_length(todo, 1) IS NOT NULL LOOP
    depth := depth + 1;
    IF p_self = ANY (todo) THEN PERFORM public.rcol_err('/formula', 'cycle', 'A column cannot read itself, directly or through other computed columns.'); END IF;
    IF depth > 5 THEN PERFORM public.rcol_err('/formula', 'too_deep', 'A chain of computed columns is at most 5 deep.'); END IF;
    nxt := ARRAY[]::text[];
    FOREACH c IN ARRAY todo LOOP
      CONTINUE WHEN c = ANY (seen);
      seen := seen || c;
      SELECT f.options -> 'formula' INTO fm FROM public.register_fields f
       WHERE f.register_key = p_register AND f.code = c AND f.is_active AND f.derived AND f.field_type = 'number' AND jsonb_typeof(f.options) = 'object' AND f.options ? 'formula';
      IF fm IS NOT NULL THEN nxt := nxt || public.rcol_formula_inputs(fm); END IF;
    END LOOP;
    todo := nxt;
  END LOOP;
END $$;

-- patched in place: columns are computed in order of depth; a save checks the chain
DO $$
DECLARE def text; prev text; cnt int;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('rcol_chain_depth' IN def) = 0 THEN
    IF position('AND x.options ? ''formula'' LOOP' IN def) = 0 THEN RAISE EXCEPTION 'reg_computed_apply(): the computed-column loop was not found'; END IF;
    prev := def;
    def := replace(def, 'AND x.options ? ''formula'' LOOP', 'AND x.options ? ''formula'' ORDER BY public.rcol_chain_depth(x.register_key, x.code), x.code COLLATE "C" LOOP');
    IF def = prev THEN RAISE EXCEPTION 'reg_computed_apply(): the order step changed nothing'; END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.admin_reg_field_save_core(text,text,boolean,jsonb,text,integer,boolean)'::regprocedure);
  IF position('rcol_check_chain' IN def) = 0 THEN
    cnt := (length(def) - length(replace(def, 'PERFORM public.rcol_check_formula(p_register, p_patch -> ''formula'');', ''))) / length('PERFORM public.rcol_check_formula(p_register, p_patch -> ''formula'');');
    IF cnt <> 2 THEN RAISE EXCEPTION 'admin_reg_field_save_core(): expected 2 formula checks, found %', cnt; END IF;
    prev := def;
    def := replace(def, 'PERFORM public.rcol_check_formula(p_register, p_patch -> ''formula'');', 'PERFORM public.rcol_check_formula(p_register, p_patch -> ''formula''); PERFORM public.rcol_check_chain(p_register, p_code, p_patch -> ''formula'');');
    IF def = prev THEN RAISE EXCEPTION 'admin_reg_field_save_core(): the chain step changed nothing'; END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rcol_date_ok(text)', 'rcol_expr_type(text,jsonb,text)', 'rcol_check_expr(text,jsonb,text)', 'reg_expr_val(jsonb,jsonb)', 'reg_expr_eval(jsonb,jsonb)', 'rcol_formula_inputs(jsonb)',
                           'rcol_chain_depth(text,text)', 'rcol_check_chain(text,text,jsonb)', 'reg_computed_apply()', 'admin_reg_field_save_core(text,text,boolean,jsonb,text,integer,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    NULL;
  END IF;
END $$;
