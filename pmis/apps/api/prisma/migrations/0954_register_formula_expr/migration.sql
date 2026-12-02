-- 0954_register_formula_expr: Register columns, formula expressions.
-- Mirror: db/sql/954_register_formula_expr.sql (kept identical to prisma/migrations/0954_register_formula_expr/migration.sql).
--
-- A computed column may hold {"expr": tree} next to the two-column form {"op","a","b"} of 0095 (which keeps working unchanged).
--   node = {"field": code} | {"const": number} | {"op": add|sub|mul|div|min|max|round, "args": [node, ...], "digits": 0..6 (round only)}
--   add, mul, min, max take 2 to 8 arguments; sub and div take 2; round takes 1.
-- Limits: depth 6, 40 nodes. Fields must be active number columns of the register and not computed themselves.
-- A missing value gives no result; a division by zero gives no result. The result is rounded to 4 decimals.
-- Additive: patches rcol_check_formula and reg_computed_apply in place (same owner, same rights), adds three helpers. No table or permission change.

CREATE OR REPLACE FUNCTION rcol_expr_nodes(p_node jsonb, p_depth int DEFAULT 1) RETURNS int
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE n int := 1; a jsonb;
BEGIN
  IF p_depth > 6 THEN RETURN 1000; END IF;
  IF jsonb_typeof(p_node) = 'object' AND jsonb_typeof(p_node -> 'args') = 'array' THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
      n := n + public.rcol_expr_nodes(a, p_depth + 1);
    END LOOP;
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION rcol_check_expr(p_register text, p_node jsonb, p_path text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE op text; cnt int; i int := 0; a jsonb;
BEGIN
  IF jsonb_typeof(p_node) <> 'object' THEN PERFORM public.rcol_err(p_path, 'invalid', 'A formula part is a column, a number or an operation.'); END IF;
  IF p_node ? 'field' THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_node ->> 'field' AND x.is_active AND NOT x.derived AND x.field_type = 'number') THEN
      PERFORM public.rcol_err(p_path || '/field', 'invalid', 'A number column of this register (not computed).');
    END IF;
  ELSIF p_node ? 'const' THEN
    IF jsonb_typeof(p_node -> 'const') <> 'number' THEN PERFORM public.rcol_err(p_path || '/const', 'invalid', 'A number.'); END IF;
  ELSIF p_node ? 'op' THEN
    op := p_node ->> 'op';
    IF op NOT IN ('add', 'sub', 'mul', 'div', 'min', 'max', 'round') OR jsonb_typeof(p_node -> 'args') <> 'array' THEN
      PERFORM public.rcol_err(p_path, 'invalid', 'An operation is add, sub, mul, div, min, max or round with args.');
    END IF;
    cnt := jsonb_array_length(p_node -> 'args');
    IF (op IN ('sub', 'div') AND cnt <> 2) OR (op = 'round' AND cnt <> 1) OR (op IN ('add', 'mul', 'min', 'max') AND cnt NOT BETWEEN 2 AND 8) THEN
      PERFORM public.rcol_err(p_path || '/args', 'invalid', 'Wrong number of arguments for ' || op || '.');
    END IF;
    IF op = 'round' AND p_node ? 'digits' AND (jsonb_typeof(p_node -> 'digits') <> 'number' OR (p_node ->> 'digits')::numeric NOT IN (0, 1, 2, 3, 4, 5, 6)) THEN
      PERFORM public.rcol_err(p_path || '/digits', 'invalid', 'A whole number from 0 to 6.');
    END IF;
    FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
      PERFORM public.rcol_check_expr(p_register, a, p_path || '/args/' || i);
      i := i + 1;
    END LOOP;
  ELSE
    PERFORM public.rcol_err(p_path, 'invalid', 'A formula part is a column, a number or an operation.');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION reg_expr_eval(p_node jsonb, p_data jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE op text; vals numeric[] := ARRAY[]::numeric[]; v numeric; a jsonb; r numeric;
BEGIN
  IF p_node ? 'field' THEN RETURN (p_data ->> (p_node ->> 'field'))::numeric; END IF;
  IF p_node ? 'const' THEN RETURN (p_node ->> 'const')::numeric; END IF;
  op := p_node ->> 'op';
  FOR a IN SELECT value FROM jsonb_array_elements(p_node -> 'args') LOOP
    v := public.reg_expr_eval(a, p_data);
    IF v IS NULL THEN RETURN NULL; END IF;
    vals := vals || v;
  END LOOP;
  IF op = 'round' THEN RETURN round(vals[1], coalesce((p_node ->> 'digits')::int, 0)); END IF;
  IF op = 'sub' THEN RETURN vals[1] - vals[2]; END IF;
  IF op = 'div' THEN RETURN CASE WHEN vals[2] = 0 THEN NULL ELSE vals[1] / vals[2] END; END IF;
  r := vals[1];
  FOR i IN 2 .. array_length(vals, 1) LOOP
    r := CASE op WHEN 'add' THEN r + vals[i] WHEN 'mul' THEN r * vals[i] WHEN 'min' THEN least(r, vals[i]) ELSE greatest(r, vals[i]) END;
  END LOOP;
  RETURN r;
END $$;

-- rcol_check_formula and reg_computed_apply are patched in place (never a whole redefinition), anchored on a marker and idempotent.
DO $$
DECLARE def text; marker text; new_def text;
BEGIN
  def := pg_get_functiondef('public.rcol_check_formula(text,jsonb)'::regprocedure);
  IF position('rcol_check_expr' IN def) = 0 THEN
    marker := 'IF p_formula IS NULL OR jsonb_typeof(p_formula) <> ''object''';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_check_formula() has no formula check to patch'; END IF;
    new_def := replace(def, marker, E'IF jsonb_typeof(p_formula) = ''object'' AND p_formula ? ''expr'' THEN\n    IF public.rcol_expr_nodes(p_formula -> ''expr'') > 40 THEN\n      PERFORM public.rcol_err(''/formula/expr'', ''invalid'', ''The formula is too long or too deep (at most 40 parts, 6 levels).'');\n    END IF;\n    PERFORM public.rcol_check_expr(p_register, p_formula -> ''expr'', ''/formula/expr'');\n    RETURN;\n  END IF;\n  ' || marker);
    EXECUTE new_def;
  END IF;

  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('reg_expr_eval' IN def) = 0 THEN
    marker := 'IF fm ->> ''op'' = ''days_between'' THEN';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no formula branch to patch'; END IF;
    new_def := replace(def, marker, E'IF fm ? ''expr'' THEN\n        res := round(public.reg_expr_eval(fm -> ''expr'', NEW.data), 4);\n      ELSIF fm ->> ''op'' = ''days_between'' THEN');
    EXECUTE new_def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rcol_expr_nodes(jsonb,int)', 'rcol_check_expr(text,jsonb,text)', 'reg_expr_eval(jsonb,jsonb)', 'rcol_check_formula(text,jsonb)', 'reg_computed_apply()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
