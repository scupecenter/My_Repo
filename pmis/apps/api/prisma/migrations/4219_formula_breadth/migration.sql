-- Formula breadth (records review 2026-12-05, gap I-6; docs/plans/2026-12-05-formula-breadth.md). Builds on the expression engine of 0954.
-- A computed column's expression tree gets typed values and more operations; computed columns can read other computed columns of the same register.
--   * Value types: number, text, date (a value in the form YYYY-MM-DD) and the truth value of a test. A column part is {"field": code} (number, date, text or list column),
--     {"const": number or text}, {"date": "YYYY-MM-DD"} or an operation. The result of the whole expression must be a number (computed columns stay number columns).
--   * Operations (number): add sub mul div min max round (as before), abs, days_between(from, to), date_part(date, part year|month|day|dow), len(text).
--     Date: add_days(date, number). Text: concat (2 to 8), lower. Tests: eq ne gt ge lt le (two parts of the same type, "as" names it: number, text or date), and, or (2 to 8), not.
--     Choice: if(test, a, b) (a and b of one type). A missing value gives no result; a division by zero gives no result; if evaluates only the branch it needs.
--   * Chaining: a field part may be another computed column of the register. Saving a column checks for a loop (a column that reads itself through others) and refuses it
--     (`cycle`); the chain is at most 5 columns deep. Columns are computed in the order of their depth, so a column always sees the fresh value of the ones it reads.
--   * Aliases (from #3133): length = len, date_add = add_days, date_diff(a, b) = a minus b in days (days_between(from, to) is to minus from).
--   * Text and date breadth (ported from #3133): upper, trim, left(text, n), right(text, n), substr(text, from, count); today() (the date today); year, month, day (a date's part, as the number).
--   * Cross-register inputs (ported from #3133): a part {"link": {"field": <declared link field of this register>, "source": <field of the linked register>}} reads that field of the linked record the caller's
--     regions may read; no link, or a record the caller may not read, gives no result. The value is read when the record is saved (it is not recalculated when the linked record changes). The loop check follows
--     links into the linked registers: a column that reads itself through a linked register's computed column is refused (`cycle`); the whole chain, across registers, is at most 5 deep.
--   * The 0954 expr, the two-column form of 0095, and #1489's back-fill (which calls reg_expr_eval) keep working.
-- Additive. SAFE TO REPEAT. Patches reg_computed_apply and admin_reg_field_save_core in place (anchored, idempotent, each step checked); no new table; read grants for the definer on three registers tables.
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
  ELSIF p_node ? 'link' THEN
    IF jsonb_typeof(p_node -> 'link') <> 'object' OR coalesce(p_node -> 'link' ->> 'field', '') = '' OR coalesce(p_node -> 'link' ->> 'source', '') = '' THEN
      PERFORM public.rcol_err(p_path || '/link', 'invalid', 'A link names the link field of this register and the field of the linked register.');
    END IF;
    SELECT lf.field_type INTO f FROM public.register_links k
      JOIN public.register_fields lf ON lf.register_key = k.target_register AND lf.code = p_node -> 'link' ->> 'source' AND lf.is_active
     WHERE k.register_key = p_register AND k.field_code = p_node -> 'link' ->> 'field' AND k.is_active;
    IF NOT FOUND OR f.field_type NOT IN ('number', 'date', 'text', 'list') THEN
      PERFORM public.rcol_err(p_path || '/link', 'invalid', 'A declared link of this register and a number, date, text or list field of the linked register.');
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
    IF op NOT IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round', 'abs', 'days_between', 'date_part', 'len', 'add_days', 'concat', 'lower', 'upper', 'trim', 'left', 'right', 'substr', 'today', 'year', 'month', 'day', 'length', 'date_add', 'date_diff', 'eq', 'ne', 'gt', 'ge', 'lt', 'le', 'and', 'or', 'not', 'if')
       OR jsonb_typeof(p_node -> 'args') <> 'array' THEN
      PERFORM public.rcol_err(p_path, 'invalid', 'Unknown operation or no args.');
    END IF;
    cnt := jsonb_array_length(p_node -> 'args');
    IF (op IN ('sub', 'div', 'days_between', 'date_diff', 'date_add', 'add_days', 'eq', 'ne', 'gt', 'ge', 'lt', 'le') AND cnt <> 2) OR (op IN ('round', 'abs', 'date_part', 'len', 'length', 'lower', 'upper', 'trim', 'year', 'month', 'day', 'not') AND cnt <> 1) OR (op IN ('left', 'right') AND cnt <> 2) OR (op = 'substr' AND cnt <> 3) OR (op = 'today' AND cnt <> 0)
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
    ELSIF op IN ('days_between', 'date_diff') THEN
      IF ts <> ARRAY['date', 'date'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes two dates.'); END IF;
      RETURN 'number';
    ELSIF op = 'date_part' THEN
      IF ts <> ARRAY['date'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'date_part takes a date.'); END IF;
      RETURN 'number';
    ELSIF op IN ('len', 'length') THEN
      IF ts <> ARRAY['text'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes a text.'); END IF;
      RETURN 'number';
    ELSIF op IN ('add_days', 'date_add') THEN
      IF ts <> ARRAY['date', 'number'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes a date and a number.'); END IF;
      RETURN 'date';
    ELSIF op IN ('concat', 'lower', 'upper', 'trim') THEN
      IF EXISTS (SELECT 1 FROM unnest(ts) u WHERE u <> 'text') THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes texts.'); END IF;
      RETURN 'text';
    ELSIF op IN ('left', 'right') THEN
      IF ts <> ARRAY['text', 'number'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes a text and a number.'); END IF;
      RETURN 'text';
    ELSIF op = 'substr' THEN
      IF ts <> ARRAY['text', 'number', 'number'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', 'substr takes a text and two numbers.'); END IF;
      RETURN 'text';
    ELSIF op = 'today' THEN
      RETURN 'date';
    ELSIF op IN ('year', 'month', 'day') THEN
      IF ts <> ARRAY['date'] THEN PERFORM public.rcol_err(p_path || '/args', 'type_mismatch', op || ' takes a date.'); END IF;
      RETURN 'number';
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
CREATE OR REPLACE FUNCTION reg_expr_val(p_node jsonb, p_data jsonb, p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE op text; vals jsonb[] := ARRAY[]::jsonb[]; v jsonb; a jsonb; r numeric; s text; i int; c boolean; n numeric; d date; as_t text; x text; y text;
BEGIN
  IF p_node ? 'field' THEN
    x := p_data ->> (p_node ->> 'field');
    RETURN CASE WHEN x IS NULL OR x = '' THEN NULL ELSE to_jsonb(x) END;
  END IF;
  IF p_node ? 'const' THEN RETURN p_node -> 'const'; END IF;
  IF p_node ? 'date' THEN RETURN p_node -> 'date'; END IF;
  IF p_node ? 'link' THEN
    -- the linked record the caller's regions may read; a missing link, a missing record or an empty value gives no result
    x := p_data ->> (p_node -> 'link' ->> 'field');
    IF p_register IS NULL OR coalesce(x, '') = '' THEN RETURN NULL; END IF;
    SELECT r.data -> (p_node -> 'link' ->> 'source') INTO v FROM public.register_records r
     WHERE r.register_key = (SELECT k.target_register FROM public.register_links k WHERE k.register_key = p_register AND k.field_code = p_node -> 'link' ->> 'field' AND k.is_active)
       AND r.is_current AND r.state <> 'voided' AND (r.entity_id::text = x OR r.id::text = x)
       AND public.app_region_read(r.is_global, r.region_id) LIMIT 1;
    IF v IS NULL OR jsonb_typeof(v) = 'null' OR v = '""'::jsonb THEN RETURN NULL; END IF;
    RETURN v;
  END IF;
  op := p_node ->> 'op';
  IF op = 'today' THEN RETURN to_jsonb(to_char(current_date, 'YYYY-MM-DD')); END IF;
  IF op = 'if' THEN
    v := public.reg_expr_val(p_node -> 'args' -> 0, p_data, p_register);
    IF v IS NULL THEN RETURN NULL; END IF;
    RETURN public.reg_expr_val(CASE WHEN (v #>> '{}')::boolean THEN p_node -> 'args' -> 1 ELSE p_node -> 'args' -> 2 END, p_data, p_register);
  END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
    v := public.reg_expr_val(a, p_data, p_register);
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
  IF op = 'date_diff' THEN RETURN to_jsonb((vals[1] #>> '{}')::date - (vals[2] #>> '{}')::date); END IF; -- (a - b): the other way round from days_between(from, to)
  IF op = 'date_part' THEN
    d := (vals[1] #>> '{}')::date;
    RETURN to_jsonb(CASE p_node ->> 'part' WHEN 'year' THEN extract(year FROM d) WHEN 'month' THEN extract(month FROM d) WHEN 'day' THEN extract(day FROM d) ELSE extract(dow FROM d) END::numeric);
  END IF;
  IF op IN ('len', 'length') THEN RETURN to_jsonb(length(vals[1] #>> '{}')::numeric); END IF;
  IF op IN ('add_days', 'date_add') THEN RETURN to_jsonb(((vals[1] #>> '{}')::date + ((vals[2] #>> '{}')::numeric)::int)::text); END IF;
  IF op = 'lower' THEN RETURN to_jsonb(lower(vals[1] #>> '{}')); END IF;
  IF op = 'upper' THEN RETURN to_jsonb(upper(vals[1] #>> '{}')); END IF;
  IF op = 'trim' THEN RETURN to_jsonb(btrim(vals[1] #>> '{}')); END IF;
  IF op = 'left' THEN RETURN to_jsonb(left(vals[1] #>> '{}', greatest(0, ((vals[2] #>> '{}')::numeric)::int))); END IF;
  IF op = 'right' THEN RETURN to_jsonb(right(vals[1] #>> '{}', greatest(0, ((vals[2] #>> '{}')::numeric)::int))); END IF;
  IF op = 'substr' THEN RETURN to_jsonb(substr(vals[1] #>> '{}', greatest(1, ((vals[2] #>> '{}')::numeric)::int), greatest(0, ((vals[3] #>> '{}')::numeric)::int))); END IF;
  IF op IN ('year', 'month', 'day') THEN
    d := (vals[1] #>> '{}')::date;
    RETURN to_jsonb(CASE op WHEN 'year' THEN extract(year FROM d) WHEN 'month' THEN extract(month FROM d) ELSE extract(day FROM d) END::numeric);
  END IF;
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

-- the two-argument form keeps its name (0954 callers): no register, so a link part gives no result
CREATE OR REPLACE FUNCTION reg_expr_val(p_node jsonb, p_data jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT public.reg_expr_val(p_node, p_data, NULL::text)
$$;

-- 0954 name and signature kept (the trigger and #1489's back-fill call it): the number the expression gives
CREATE OR REPLACE FUNCTION reg_expr_eval(p_node jsonb, p_data jsonb) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT (public.reg_expr_val(p_node, p_data, NULL::text) #>> '{}')::numeric
$$;

-- with the register: a link part reads the linked record (the trigger calls this one)
CREATE OR REPLACE FUNCTION reg_expr_eval(p_node jsonb, p_data jsonb, p_register text) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT (public.reg_expr_val(p_node, p_data, p_register) #>> '{}')::numeric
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

-- the columns an expression or a two-column formula reads, as 'register.code' (a link part reads a field of the linked register, and its own link field)
CREATE OR REPLACE FUNCTION rcol_expr_refs(p_register text, p_node jsonb) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE out text[] := ARRAY[]::text[]; a jsonb; tgt text;
BEGIN
  IF jsonb_typeof(p_node) <> 'object' THEN RETURN out; END IF;
  IF p_node ? 'field' THEN RETURN ARRAY[p_register || '.' || (p_node ->> 'field')]; END IF;
  IF p_node ? 'link' AND jsonb_typeof(p_node -> 'link') = 'object' THEN
    SELECT k.target_register INTO tgt FROM public.register_links k WHERE k.register_key = p_register AND k.field_code = p_node -> 'link' ->> 'field' AND k.is_active;
    out := ARRAY[p_register || '.' || (p_node -> 'link' ->> 'field')];
    IF tgt IS NOT NULL THEN out := out || (tgt || '.' || (p_node -> 'link' ->> 'source')); END IF;
    RETURN out;
  END IF;
  IF jsonb_typeof(p_node -> 'args') = 'array' THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP out := out || public.rcol_expr_refs(p_register, a); END LOOP;
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION rcol_formula_refs(p_register text, p_formula jsonb) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT r), ARRAY[]::text[]) FROM (
    SELECT unnest(public.rcol_expr_refs(p_register, p_formula -> 'expr')) AS r WHERE p_formula ? 'expr'
    UNION SELECT p_register || '.' || (p_formula ->> 'a') WHERE p_formula ? 'a'
    UNION SELECT p_register || '.' || (p_formula ->> 'b') WHERE p_formula ? 'b') q WHERE r IS NOT NULL
$$;

-- refuse a loop and a chain deeper than 5, across registers: the column being saved, with the formula being saved
CREATE OR REPLACE FUNCTION rcol_check_chain(p_register text, p_self text, p_formula jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE seen text[] := ARRAY[]::text[]; todo text[]; nxt text[]; c text; depth int := 0; fm jsonb; me text := p_register || '.' || p_self;
BEGIN
  IF p_formula IS NULL OR jsonb_typeof(p_formula) <> 'object' THEN RETURN; END IF;
  todo := public.rcol_formula_refs(p_register, p_formula);
  WHILE array_length(todo, 1) IS NOT NULL LOOP
    depth := depth + 1;
    IF me = ANY (todo) THEN PERFORM public.rcol_err('/formula', 'cycle', 'A column cannot read itself, directly or through other computed columns or linked registers.'); END IF;
    IF depth > 5 THEN PERFORM public.rcol_err('/formula', 'too_deep', 'A chain of computed columns is at most 5 deep.'); END IF;
    nxt := ARRAY[]::text[];
    FOREACH c IN ARRAY todo LOOP
      CONTINUE WHEN c = ANY (seen);
      seen := seen || c;
      fm := NULL;
      SELECT f.options -> 'formula' INTO fm FROM public.register_fields f
       WHERE f.register_key = split_part(c, '.', 1) AND f.code = substr(c, length(split_part(c, '.', 1)) + 2) AND f.is_active AND f.derived AND f.field_type = 'number'
         AND jsonb_typeof(f.options) = 'object' AND f.options ? 'formula';
      IF fm IS NOT NULL THEN nxt := nxt || public.rcol_formula_refs(split_part(c, '.', 1), fm); END IF;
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

  -- the trigger passes the register, so a link part reads the linked record
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('reg_expr_eval(fm -> ''expr'', NEW.data, NEW.register_key)' IN def) = 0 THEN
    IF position('reg_expr_eval(fm -> ''expr'', NEW.data)' IN def) = 0 THEN RAISE EXCEPTION 'reg_computed_apply(): the expression call was not found'; END IF;
    def := replace(def, 'reg_expr_eval(fm -> ''expr'', NEW.data)', 'reg_expr_eval(fm -> ''expr'', NEW.data, NEW.register_key)');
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

-- the link read goes through the definer; the region filter of the caller still applies (app_region_read)
GRANT SELECT ON register_records, register_links, register_fields TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rcol_date_ok(text)', 'rcol_expr_type(text,jsonb,text)', 'rcol_check_expr(text,jsonb,text)', 'reg_expr_val(jsonb,jsonb)', 'reg_expr_val(jsonb,jsonb,text)', 'reg_expr_eval(jsonb,jsonb)', 'reg_expr_eval(jsonb,jsonb,text)', 'rcol_expr_refs(text,jsonb)', 'rcol_formula_refs(text,jsonb)', 'rcol_formula_inputs(jsonb)',
                           'rcol_chain_depth(text,text)', 'rcol_check_chain(text,text,jsonb)', 'reg_computed_apply()', 'admin_reg_field_save_core(text,text,boolean,jsonb,text,integer,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    NULL;
  END IF;
END $$;
