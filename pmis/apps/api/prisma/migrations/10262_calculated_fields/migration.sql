-- 10262_calculated_fields (combined proposal v2, C1-3 — "Free calculated fields in reports", needs expansion).
-- Mirror: db/sql/10262_calculated_fields.sql (kept byte-identical).
--
-- WHAT THIS CHANGES. Free calculated fields in reports: a small, safe formula language (maths, dates,
-- text and conditions — no access outside the report's own data) with validation before saving, server-side
-- evaluation at run time, and storage with the report definition. A report is a saved view
-- (saved_views.id); a calculated field belongs to one report and dies with it.
--   Table: report_calculated_fields (report_id, name, slug, formula text + parsed AST, output_type,
--   format, position). No physical column is added to any register: a field is evaluated, never stored.
--   Formula language (AST jsonb; the API parses the text, the database checks the AST):
--     column refs [code] (a column of the report, or another calculated field of the same report),
--     numbers, strings, true/false, dates 'YYYY-MM-DD'; operators + - * / % = != < <= > >= AND OR NOT;
--     IF(cond, a, b), COALESCE(...), NULLIF(a, b); ABS, ROUND(x[, n]), CEIL, FLOOR, MIN, MAX, SQRT,
--     POWER, UPPER, LOWER, TRIM, CONCAT, LENGTH, YEAR, MONTH, DAY, DATE_DIFF_DAYS(a, b), TODAY().
--     No SQL, no subqueries, no access to any other report or table. Depth and node count are capped
--     (settings below); a formula that fails at run time yields NULL for that cell, never an error.
--   Reads: report_calculated_fields_json (the fields of a report, with their definitions — shown on
--   drill-down), report_formula_validate (valid + errors, before saving), report_run_columns (the
--   report's columns with the calculated fields folded in, in order, for running and exporting).
--   Writes (all audited, reason required): report_calculated_field_save (create / edit — a new version
--   of the field), report_calculated_field_delete.
--   Evaluation: report_formula_eval (AST + one row as jsonb -> value, NULL on any type error) runs
--   server-side; the export engine calls the same rules through the API's formula module, so a field
--   evaluates the same everywhere. The metrics dictionary (g-1) is not on main yet: a metric:<code>
--   reference is refused until the dictionary lands (fail-closed, no second dictionary is created).
--   Gates: reading a field needs reports.view on the report (sv_can_read); creating, editing or deleting
--   a field needs reports.edit (the report owner, a saved-view manager or a System Admin). A field of a
--   report the caller may not read is never listed or evaluated.
--   Settings (seeded): reports.calculated_fields.enabled (true), reports.calculated_fields.max_per_report
--   (20), reports.calculated_fields.max_formula_depth (10). Per-role narrowing is a roles setting on the
--   same keys; the doors read the enabled key.
--   ADR 0016 section 7 listed free computed fields as rejected; the approved combined proposal v2 (Dec 12)
--   builds them, so the ADR text is amended separately — this migration does not rewrite the ADR.
-- Additive, SAFE TO REPEAT. No table, grant, role or permission change outside the one table below.

CREATE TABLE IF NOT EXISTS report_calculated_fields (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid NOT NULL REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  slug        text NOT NULL CHECK (slug ~ '^[a-z][a-z0-9_]{0,60}$'),
  formula     text NOT NULL CHECK (char_length(formula) BETWEEN 1 AND 2000),
  formula_ast jsonb NOT NULL CHECK (jsonb_typeof(formula_ast) = 'object'),
  output_type text NOT NULL CHECK (output_type IN ('number', 'text', 'date', 'boolean')),
  format      text CHECK (format IS NULL OR char_length(format) BETWEEN 1 AND 40),
  position    integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  UNIQUE (report_id, slug)
);
CREATE INDEX IF NOT EXISTS report_calculated_fields_report ON report_calculated_fields (report_id, position);

ALTER TABLE report_calculated_fields ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON report_calculated_fields TO pmis_definer;

-- The edit gate of one report (action reports.edit): its owner, a saved-view manager or a System Admin.
CREATE OR REPLACE FUNCTION public.report_can_edit_report(p_report_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND public.sv_can_read(p_report_id, public.app_actor())
     AND ((SELECT owner_id FROM public.saved_views WHERE id = p_report_id) = public.app_actor()
          OR public.sv_is_manager() OR public.app_actor_is_system_admin())
$$;

-- The settings of calculated fields, read from the settings table (seeded below).
CREATE OR REPLACE FUNCTION public.report_calc_max_per_report() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.calculated_fields.max_per_report'), '')::integer, 20)
$$;
CREATE OR REPLACE FUNCTION public.report_calc_max_depth() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.calculated_fields.max_formula_depth'), '')::integer, 10)
$$;
CREATE OR REPLACE FUNCTION public.report_calc_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.calculated_fields.enabled'), '')::boolean, true)
$$;

-- The columns of a report the caller may read (from sv_dto, which already strips hidden columns).
CREATE OR REPLACE FUNCTION public.report_visible_columns(p_report_id uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN '{}'::text[] ELSE
    coalesce((SELECT array_agg(x::text) FROM jsonb_array_elements_text(coalesce((public.sv_dto(p_report_id) -> 'columns' -> 'order'), '[]'::jsonb)) x), '{}'::text[]) END
$$;

-- The depth of a formula AST (1 for a leaf). Used by the validator. Malformed branches count as leaves, never raise.
CREATE OR REPLACE FUNCTION public.report_formula_depth(p_ast jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(p_ast -> 'args') = 'array' THEN 1 + coalesce((SELECT max(public.report_formula_depth(a)) FROM jsonb_array_elements(p_ast -> 'args') a), 0)
              WHEN jsonb_typeof(p_ast -> 'if') = 'array' THEN 1 + coalesce((SELECT max(public.report_formula_depth(a)) FROM jsonb_array_elements(p_ast -> 'if') a), 0)
              ELSE 1 END
$$;

-- The node count of a formula AST. Used by the validator (a formula is bounded work, so evaluation is bounded).
CREATE OR REPLACE FUNCTION public.report_formula_nodes(p_ast jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT 1 + coalesce((SELECT sum(public.report_formula_nodes(a)) FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(p_ast -> 'args') = 'array' THEN p_ast -> 'args'
         WHEN jsonb_typeof(p_ast -> 'if') = 'array' THEN p_ast -> 'if' ELSE '[]'::jsonb END) a), 0)
$$;

-- The column codes a formula reads ([code] refs and calculated-field refs), for the cycle check.
CREATE OR REPLACE FUNCTION public.report_formula_refs(p_ast jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT array_agg(DISTINCT r) FROM (
    SELECT p_ast ->> 'col' AS r WHERE p_ast ? 'col'
    UNION ALL
    SELECT unnest(public.report_formula_refs(a)) FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_ast -> 'args') = 'array' THEN p_ast -> 'args'
           WHEN jsonb_typeof(p_ast -> 'if') = 'array' THEN p_ast -> 'if' ELSE '[]'::jsonb END) a
  ) s WHERE r IS NOT NULL
$$;

-- Coerces a value to boolean for conditions (false for anything unusable, never an error).
CREATE OR REPLACE FUNCTION public.report_formula_bool(p_value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN p_value IS NULL OR p_value = 'null'::jsonb THEN false
              WHEN jsonb_typeof(p_value) = 'boolean' THEN (p_value::text)::boolean
              WHEN jsonb_typeof(p_value) = 'number' THEN (p_value::text)::numeric <> 0
              WHEN jsonb_typeof(p_value) = 'string' THEN lower(p_value #>> '{}') IN ('true', 'yes', '1')
              ELSE false END
$$;

-- Coerces a value to number for arithmetic (NULL for anything unusable, never an error).
CREATE OR REPLACE FUNCTION public.report_formula_num(p_value jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN p_value IS NULL OR p_value = 'null'::jsonb THEN NULL
              WHEN jsonb_typeof(p_value) = 'number' THEN (p_value::text)::numeric
              WHEN jsonb_typeof(p_value) = 'string' AND (p_value #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (p_value #>> '{}')::numeric
              ELSE NULL END
$$;

-- Validates a formula AST against one report: known operators and functions, known columns, no cycles,
-- depth and node caps, no metric: references (the metrics dictionary is not on main yet). Returns
-- {valid, errors[]}. A column the caller may not see is unknown, exactly like an unknown column.
CREATE OR REPLACE FUNCTION public.report_formula_validate(p_report_id uuid, p_ast jsonb, p_self_slug text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errors text[] := '{}'; cols text[]; fns text[] := ARRAY['abs','round','ceil','floor','min','max','sqrt','power','upper','lower','trim','concat','length','year','month','day','date_diff_days','today','coalesce','nullif'];
        ops text[] := ARRAY['+','-','*','/','%','=','!=','<','<=','>','>=','and','or','not'];
        refs text[]; r text;
BEGIN
  IF p_ast IS NULL OR jsonb_typeof(p_ast) <> 'object' THEN RETURN jsonb_build_object('valid', false, 'errors', to_jsonb(ARRAY['A formula must be an object.'])); END IF;
  IF public.report_formula_depth(p_ast) > public.report_calc_max_depth() THEN errors := errors || format('A formula is at most %s levels deep.', public.report_calc_max_depth()); END IF;
  IF public.report_formula_nodes(p_ast) > 200 THEN errors := errors || 'A formula has at most 200 parts.'; END IF;
  IF NOT (p_ast ? 'col' OR p_ast ? 'lit' OR p_ast ? 'op' OR p_ast ? 'fn' OR p_ast ? 'if') THEN errors := errors || 'A formula needs a column, a value, an operator or a function.'; END IF;
  IF p_ast ? 'op' AND NOT ((p_ast ->> 'op') = ANY (ops)) THEN errors := errors || format('Unknown operator: %s.', p_ast ->> 'op'); END IF;
  IF p_ast ? 'fn' AND NOT ((p_ast ->> 'fn') = ANY (fns)) THEN errors := errors || format('Unknown function: %s.', p_ast ->> 'fn'); END IF;
  cols := public.report_visible_columns(p_report_id);
  refs := public.report_formula_refs(p_ast);
  FOREACH r IN ARRAY coalesce(refs, '{}') LOOP
    IF r LIKE 'metric:%' THEN errors := errors || 'Metric references need the metrics dictionary, which is not built yet.';
    ELSIF r LIKE 'calc:%' THEN
      IF 'calc:' || coalesce(p_self_slug, '') = r THEN errors := errors || 'A field cannot refer to itself.';
      ELSIF NOT EXISTS (SELECT 1 FROM public.report_calculated_fields WHERE report_id = p_report_id AND 'calc:' || slug = r) THEN
        errors := errors || format('Unknown calculated field: %s.', r); END IF;
    ELSIF NOT (r = ANY (cols)) THEN errors := errors || format('Unknown column: %s.', r); END IF;
  END LOOP;
  -- Cycle check: follow calc: references from this field through the report's other fields; if the
  -- walk reaches this field again, the fields refer to each other in a circle.
  IF p_self_slug IS NOT NULL THEN
    IF EXISTS (
      WITH RECURSIVE reach(slug) AS (
        SELECT substr(x, 6) FROM unnest(coalesce(refs, '{}')) x WHERE x LIKE 'calc:%'
        UNION
        SELECT substr(y, 6) FROM public.report_calculated_fields f
          JOIN reach r ON f.slug = r.slug AND f.report_id = p_report_id,
          unnest(public.report_formula_refs(f.formula_ast)) y WHERE y LIKE 'calc:%'
      )
      SELECT 1 FROM reach WHERE slug = p_self_slug
    ) THEN errors := errors || 'Calculated fields cannot refer to each other in a circle.'; END IF;
  END IF;
  RETURN jsonb_build_object('valid', coalesce(array_length(errors, 1), 0) = 0, 'errors', to_jsonb(errors));
END $$;

-- Evaluates a formula AST over one row (jsonb of column code -> value). A calc:<slug> reference reads
-- the pre-evaluated value of that field from the same row object (the caller evaluates fields in
-- dependency order, so a field never sees a stale value). Any type error yields NULL for that cell,
-- never an error, so one bad value cannot break a whole report. Dates are 'YYYY-MM-DD' text.
-- Any unexpected error also yields NULL (the top-level handler), never a failed report run.
CREATE OR REPLACE FUNCTION public.report_formula_eval(p_ast jsonb, p_row jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT AS $$
DECLARE kind text; a jsonb[]; v jsonb; w jsonb; n numeric; m numeric; d date; e date; s text;
BEGIN
  IF p_ast IS NULL OR jsonb_typeof(p_ast) <> 'object' THEN RETURN 'null'::jsonb; END IF;
  IF p_ast ? 'lit' THEN RETURN p_ast -> 'lit'; END IF;
  IF p_ast ? 'col' THEN
    v := p_row -> (p_ast ->> 'col');
    RETURN CASE WHEN v IS NULL THEN 'null'::jsonb ELSE v END;
  END IF;
  IF p_ast ? 'if' THEN
    a := ARRAY(SELECT jsonb_array_elements(p_ast -> 'if'));
    IF array_length(a, 1) <> 3 THEN RETURN 'null'::jsonb; END IF;
    RETURN CASE WHEN public.report_formula_bool(public.report_formula_eval(a[1], p_row)) THEN public.report_formula_eval(a[2], p_row) ELSE public.report_formula_eval(a[3], p_row) END;
  END IF;
  IF p_ast ? 'fn' THEN
    a := ARRAY(SELECT jsonb_array_elements(coalesce(p_ast -> 'args', '[]'::jsonb)));
    kind := p_ast ->> 'fn';
    IF kind = 'today' THEN RETURN to_jsonb(to_char(current_date, 'YYYY-MM-DD')); END IF;
    IF kind = 'coalesce' THEN
      FOREACH v IN ARRAY a LOOP v := public.report_formula_eval(v, p_row); IF v IS NOT NULL AND v <> 'null'::jsonb THEN RETURN v; END IF; END LOOP;
      RETURN 'null'::jsonb;
    END IF;
    IF kind = 'nullif' AND array_length(a, 1) = 2 THEN
      v := public.report_formula_eval(a[1], p_row);
      RETURN CASE WHEN v IS DISTINCT FROM public.report_formula_eval(a[2], p_row) THEN v ELSE 'null'::jsonb END;
    END IF;
    IF array_length(a, 1) < 1 THEN RETURN 'null'::jsonb; END IF;
    v := public.report_formula_eval(a[1], p_row);
    n := public.report_formula_num(v);
    IF kind IN ('abs', 'ceil', 'floor', 'sqrt') THEN
      IF n IS NULL OR (kind = 'sqrt' AND n < 0) THEN RETURN 'null'::jsonb; END IF;
      RETURN to_jsonb(CASE kind WHEN 'abs' THEN abs(n) WHEN 'ceil' THEN ceil(n) WHEN 'floor' THEN floor(n) ELSE sqrt(n) END);
    ELSIF kind = 'round' THEN
      IF n IS NULL THEN RETURN 'null'::jsonb; END IF;
      m := CASE WHEN array_length(a, 1) >= 2 THEN public.report_formula_num(public.report_formula_eval(a[2], p_row)) ELSE 0 END;
      RETURN to_jsonb(round(n, coalesce(m, 0)::integer));
    ELSIF kind = 'power' AND array_length(a, 1) = 2 THEN
      m := public.report_formula_num(public.report_formula_eval(a[2], p_row));
      IF n IS NULL OR m IS NULL THEN RETURN 'null'::jsonb; END IF;
      RETURN to_jsonb(power(n, m));
    ELSIF kind = 'min' OR kind = 'max' THEN
      SELECT CASE kind WHEN 'min' THEN min(x) ELSE max(x) END INTO n
        FROM (SELECT public.report_formula_num(public.report_formula_eval(x, p_row)) AS x FROM unnest(a) x) s;
      RETURN to_jsonb(n);
    ELSIF kind IN ('upper', 'lower', 'trim', 'length') THEN
      IF v IS NULL OR v = 'null'::jsonb THEN RETURN 'null'::jsonb; END IF;
      s := CASE WHEN jsonb_typeof(v) = 'string' THEN v #>> '{}' ELSE v::text END;
      RETURN CASE kind WHEN 'upper' THEN to_jsonb(upper(s)) WHEN 'lower' THEN to_jsonb(lower(s)) WHEN 'trim' THEN to_jsonb(btrim(s)) ELSE to_jsonb(char_length(s)) END;
    ELSIF kind = 'concat' THEN
      RETURN to_jsonb((SELECT string_agg(CASE WHEN jsonb_typeof(public.report_formula_eval(x, p_row)) = 'string' THEN (public.report_formula_eval(x, p_row)) #>> '{}' ELSE coalesce((public.report_formula_eval(x, p_row))::text, '') END, '') FROM unnest(a) x));
    ELSIF kind IN ('year', 'month', 'day') THEN
      BEGIN d := (CASE WHEN jsonb_typeof(v) = 'string' THEN v #>> '{}' ELSE v::text END)::date;
      EXCEPTION WHEN OTHERS THEN RETURN 'null'::jsonb; END;
      RETURN to_jsonb(CASE kind WHEN 'year' THEN date_part('year', d) WHEN 'month' THEN date_part('month', d) ELSE date_part('day', d) END);
    ELSIF kind = 'date_diff_days' AND array_length(a, 1) = 2 THEN
      BEGIN
        d := (CASE WHEN jsonb_typeof(v) = 'string' THEN v #>> '{}' ELSE v::text END)::date;
        w := public.report_formula_eval(a[2], p_row);
        e := (CASE WHEN jsonb_typeof(w) = 'string' THEN w #>> '{}' ELSE w::text END)::date;
        RETURN to_jsonb(e - d);
      EXCEPTION WHEN OTHERS THEN RETURN 'null'::jsonb; END;
    END IF;
    RETURN 'null'::jsonb;
  END IF;
  IF p_ast ? 'op' THEN
    a := ARRAY(SELECT jsonb_array_elements(coalesce(p_ast -> 'args', '[]'::jsonb)));
    kind := p_ast ->> 'op';
    IF kind = 'not' AND array_length(a, 1) = 1 THEN
      RETURN to_jsonb(NOT public.report_formula_bool(public.report_formula_eval(a[1], p_row)));
    ELSIF kind = 'and' THEN
      RETURN to_jsonb(coalesce((SELECT bool_and(public.report_formula_bool(public.report_formula_eval(x, p_row))) FROM unnest(a) x), true));
    ELSIF kind = 'or' THEN
      RETURN to_jsonb(coalesce((SELECT bool_or(public.report_formula_bool(public.report_formula_eval(x, p_row))) FROM unnest(a) x), false));
    ELSIF array_length(a, 1) = 2 THEN
      v := public.report_formula_eval(a[1], p_row);
      w := public.report_formula_eval(a[2], p_row);
      IF kind IN ('+', '-', '*', '/', '%') THEN
        n := public.report_formula_num(v); m := public.report_formula_num(w);
        IF n IS NULL OR m IS NULL THEN RETURN 'null'::jsonb; END IF;
        RETURN to_jsonb(CASE kind WHEN '+' THEN n + m WHEN '-' THEN n - m WHEN '*' THEN n * m
          WHEN '/' THEN CASE WHEN m = 0 THEN NULL ELSE n / m END ELSE n % m END);
      END IF;
      RETURN to_jsonb(CASE kind
        WHEN '=' THEN v IS NOT DISTINCT FROM w
        WHEN '!=' THEN v IS DISTINCT FROM w
        WHEN '<' THEN (v::text) < (w::text)
        WHEN '<=' THEN (v::text) <= (w::text)
        WHEN '>' THEN (v::text) > (w::text)
        WHEN '>=' THEN (v::text) >= (w::text)
        ELSE NULL END);
    END IF;
  END IF;
  RETURN 'null'::jsonb;
EXCEPTION WHEN OTHERS THEN RETURN 'null'::jsonb;
END $$;


-- The calculated fields of a report, with their definitions (shown on drill-down), in position order.
-- A report the caller may not read yields an empty list.
CREATE OR REPLACE FUNCTION public.report_calculated_fields_json(p_report_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN '[]'::jsonb ELSE
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'report_id', f.report_id, 'name', f.name,
                 'slug', f.slug, 'code', 'calc:' || f.slug, 'formula', f.formula, 'formula_ast', f.formula_ast,
                 'output_type', f.output_type, 'format', f.format, 'position', f.position,
                 'row_version', f.row_version) ORDER BY f.position, f.name)
      FROM public.report_calculated_fields f WHERE f.report_id = p_report_id), '[]'::jsonb) END
$$;

-- The columns of a report for running and exporting: the report's own columns (hidden ones already
-- stripped by sv_dto) plus the calculated fields, in order. The export engine resolves the calc: codes
-- from this list, so a calculated field is exported as an ordinary column.
CREATE OR REPLACE FUNCTION public.report_run_columns(p_report_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN NULL ELSE
    jsonb_build_object('screen_key', (public.sv_dto(p_report_id) ->> 'screen_key'),
      'columns', coalesce((public.sv_dto(p_report_id) -> 'columns' -> 'order'), '[]'::jsonb),
      'calculated_fields', public.report_calculated_fields_json(p_report_id)) END
$$;

-- Creates or edits a calculated field (reports.edit, reason, If-Match on row_version for an existing
-- field). The formula AST is validated before anything is written; a field is versioned with the report
-- (its row_version rises on every edit). At most reports.calculated_fields.max_per_report fields per report.
CREATE OR REPLACE FUNCTION public.report_calculated_field_save(p_id uuid, p_report_id uuid, p_name text, p_slug text, p_formula text, p_formula_ast jsonb, p_output_type text, p_format text, p_position integer, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); f public.report_calculated_fields%ROWTYPE; chk jsonb; before jsonb; s text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.report_calc_enabled() THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/formula', 'code', 'disabled', 'message', 'Calculated fields are switched off.')))); END IF;
  IF NOT public.report_can_edit_report(p_report_id) THEN RAISE EXCEPTION 'report calculated fields: editing needs reports.edit on this report' USING ERRCODE = 'insufficient_privilege'; END IF;
  s := lower(btrim(coalesce(p_slug, '')));
  IF s !~ '^[a-z][a-z0-9_]{0,60}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/slug', 'code', 'invalid', 'message', 'A field code starts with a letter and holds letters, digits and underscores.')))); END IF;
  IF p_output_type NOT IN ('number', 'text', 'date', 'boolean') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/output_type', 'code', 'invalid', 'message', 'number, text, date or boolean.')))); END IF;
  chk := public.report_formula_validate(p_report_id, p_formula_ast, s);
  IF NOT coalesce((chk ->> 'valid')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', (SELECT jsonb_agg(jsonb_build_object('path', '/formula', 'code', 'invalid', 'message', e)) FROM jsonb_array_elements_text(chk -> 'errors') e))); END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.report_calculated_fields WHERE report_id = p_report_id) >= public.report_calc_max_per_report() THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/report', 'code', 'too_many', 'message', format('At most %s calculated fields per report.', public.report_calc_max_per_report()))))); END IF;
    INSERT INTO public.report_calculated_fields (report_id, name, slug, formula, formula_ast, output_type, format, position, created_by, updated_by)
      VALUES (p_report_id, btrim(p_name), s, btrim(p_formula), p_formula_ast, p_output_type, nullif(btrim(coalesce(p_format, '')), ''), coalesce(p_position, 0), a, a) RETURNING * INTO f;
    PERFORM public.log_audit_write('report_calculated_field_saved', 'report_calculated_field', f.id::text, NULL,
      jsonb_build_object('report_id', p_report_id, 'name', btrim(p_name), 'slug', s, 'formula', btrim(p_formula)), btrim(p_reason));
  ELSE
    SELECT * INTO f FROM public.report_calculated_fields WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The calculated field does not exist.')); END IF;
    IF f.report_id <> p_report_id THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/report_id', 'code', 'invalid', 'message', 'A field cannot move to another report.')))); END IF;
    IF p_version IS NOT NULL AND p_version <> f.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := jsonb_build_object('name', f.name, 'slug', f.slug, 'formula', f.formula, 'output_type', f.output_type);
    UPDATE public.report_calculated_fields SET name = btrim(p_name), slug = s, formula = btrim(p_formula), formula_ast = p_formula_ast,
      output_type = p_output_type, format = nullif(btrim(coalesce(p_format, '')), ''), position = coalesce(p_position, f.position),
      updated_at = now(), updated_by = a, row_version = row_version + 1 WHERE id = p_id RETURNING * INTO f;
    PERFORM public.log_audit_write('report_calculated_field_saved', 'report_calculated_field', f.id::text, before,
      jsonb_build_object('name', btrim(p_name), 'slug', s, 'formula', btrim(p_formula), 'output_type', p_output_type), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', f.id, 'report_id', f.report_id, 'name', f.name, 'slug', f.slug, 'code', 'calc:' || f.slug,
    'formula', f.formula, 'output_type', f.output_type, 'format', f.format, 'position', f.position, 'row_version', f.row_version);
EXCEPTION WHEN unique_violation THEN
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/slug', 'code', 'duplicate', 'message', 'A calculated field with this code already exists on this report.'))));
END $$;

-- Deletes a calculated field (reports.edit, reason, audited).
CREATE OR REPLACE FUNCTION public.report_calculated_field_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.report_calculated_fields%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO f FROM public.report_calculated_fields WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The calculated field does not exist.')); END IF;
  IF NOT public.report_can_edit_report(f.report_id) THEN RAISE EXCEPTION 'report calculated fields: deleting needs reports.edit on this report' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.report_calculated_fields WHERE id = p_id;
  PERFORM public.log_audit_write('report_calculated_field_deleted', 'report_calculated_field', p_id::text,
    jsonb_build_object('report_id', f.report_id, 'name', f.name, 'slug', f.slug, 'formula', f.formula), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_can_edit_report(uuid)', 'report_calc_max_per_report()', 'report_calc_max_depth()', 'report_calc_enabled()',
                           'report_visible_columns(uuid)', 'report_formula_depth(jsonb)', 'report_formula_nodes(jsonb)',
                           'report_formula_refs(jsonb)', 'report_formula_bool(jsonb)', 'report_formula_num(jsonb)',
                           'report_formula_validate(uuid,jsonb,text)', 'report_formula_eval(jsonb,jsonb)',
                           'report_calculated_fields_json(uuid)', 'report_run_columns(uuid)',
                           'report_calculated_field_save(uuid,uuid,text,text,text,jsonb,text,text,integer,integer,text)',
                           'report_calculated_field_delete(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Calculated-field settings (Settings > Data > Reports): the switch, the per-report cap and the formula depth cap.
INSERT INTO public.settings (key, value) VALUES
  ('reports.calculated_fields.enabled', 'true'::jsonb),
  ('reports.calculated_fields.max_per_report', '20'::jsonb),
  ('reports.calculated_fields.max_formula_depth', '10'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152): calculated fields are configuration of reports (which are never deleted by
-- a reset except through their own rules), so KEEP, next to marketplace_releases.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_calculated_fields''' IN def) = 0 THEN
    IF position('''marketplace_releases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: marketplace_releases anchor was not found'; END IF;
    def := replace(def, '''marketplace_releases''', '''marketplace_releases'', ''report_calculated_fields''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT ON public.report_calculated_fields TO pmis_reset_owner;
