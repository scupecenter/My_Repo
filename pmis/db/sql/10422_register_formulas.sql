-- 10422_register_formulas: formulas and editable computed columns in register grids (C3-7, contract 0.15.10422).
-- Mirror: db/sql/10422_register_formulas.sql (kept identical to prisma/migrations/10422_register_formulas/migration.sql).
--
-- WHAT THIS CHANGES.
--   1. `register_definitions.formulas_enabled` (boolean, default false): the organisation setting that enables formulas per register.
--      Off by default; while off, no formula may be created or changed (the API refuses with 403 `action_forbidden`).
--   2. `rcol_json()` is patched in place to include the formula (`options -> 'formula'`) when the column is computed. One patch, two
--      wins: the columns admin screen serves the formula (so an existing formula can be loaded and edited), and the audit rows of
--      `admin_reg_field_save` carry the formula before and after (a formula change is audited with its values, not just its name).
--   3. `reg_state_json()` is patched in place to include `formulas_enabled`, so Settings > Registers can show and switch it.
--   4. `admin_reg_formulas_set(register, enabled, reason, version)`: the System Admin / fields.edit door for the switch (reason required,
--      ETag, audited as `register_formulas_set` with before and after), on the same framework as `admin_register_state` (0381).
--   5. `reg_formula_value(formula, data)`: the safe evaluator for one formula against one record. Expression trees go through
--      `reg_expr_eval` (0954); the two-column form of 0095 is evaluated here. A bad value (a non-number in a number column, a bad date)
--      gives no result instead of failing the call, so one bad record never fails a bulk recompute.
--   6. `reg_formula_test(register, formula, data)`: validates the formula against the register (`rcol_check_formula`, so an unknown column
--      or a computed source is refused with the same 422 as a save) and evaluates it against the sample data. The test-before-save endpoint.
--   7. Table `register_bulk_operations` (created by 10420, widened by 10421; created here too when 10422 lands first, so any merge order
--      works): the `kind` check grows to ('paste_create', 'fill_down', 'fill_selection', 'cut', 'recompute'). A bulk recompute is one row.
--
-- Decisions (rule 3, recorded):
--   - A computed column's VALUE is never edited directly (the trigger stores it; the grid shows it read-only). "Editable" is the formula
--     definition, admin-only, with a reason and an audit row.
--   - Dependencies and cycles are impossible by construction: `rcol_check_expr` refuses computed columns as sources, so no cycle check is
--     written here.
--   - The metrics dictionary (j-1) does not exist on main yet. Per the proposal, the link is a hook: a formula may carry an optional
--     `metric_key` (a stable key such as `pmo.risk.exposure`) naming the dictionary measure it implements; the dictionary adopts these
--     keys when it lands. No dictionary table or API is invented here.
--   - Values are STORED (the `reg_computed_apply` trigger recomputes on every write), not computed on read; a recompute is only needed
--     when the FORMULA changes, which is what the bulk endpoint does.

ALTER TABLE public.register_definitions ADD COLUMN IF NOT EXISTS formulas_enabled boolean NOT NULL DEFAULT false;

-- 2 + 3: serve the formula and the switch (patched in place, idempotent, anchored; raise if the anchor is missing).
DO $$
DECLARE def text; new_def text;
BEGIN
  def := pg_get_functiondef('public.rcol_json(public.register_fields)'::regprocedure);
  IF position('formula' IN def) = 0 THEN
    IF position('''is_active'', f.is_active, ''is_system'', f.is_system, ''version'', f.version)' IN def) = 0 THEN
      RAISE EXCEPTION 'rcol_json() has no version anchor to patch';
    END IF;
    new_def := replace(def,
      '''is_active'', f.is_active, ''is_system'', f.is_system, ''version'', f.version)',
      '''is_active'', f.is_active, ''is_system'', f.is_system, ''version'', f.version) || CASE WHEN jsonb_typeof(f.options) = ''object'' AND f.options ? ''formula'' THEN jsonb_build_object(''formula'', f.options -> ''formula'') ELSE ''{}''::jsonb END');
    EXECUTE new_def;
  END IF;

  def := pg_get_functiondef('public.reg_state_json()'::regprocedure);
  IF position('formulas_enabled' IN def) = 0 THEN
    IF position('''enabled'', d.enabled, ''locked'', d.locked,' IN def) = 0 THEN
      RAISE EXCEPTION 'reg_state_json() has no enabled/locked anchor to patch';
    END IF;
    new_def := replace(def,
      '''enabled'', d.enabled, ''locked'', d.locked,',
      '''enabled'', d.enabled, ''locked'', d.locked, ''formulas_enabled'', d.formulas_enabled,');
    EXECUTE new_def;
  END IF;
END $$;

-- 4: the door for the per-register formulas switch.
CREATE OR REPLACE FUNCTION admin_reg_formulas_set(p_register text, p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_d public.register_definitions%ROWTYPE; d public.register_definitions%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO old_d FROM public.register_definitions WHERE register_key = p_register AND is_active AND kind = 'register' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> old_d.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The register changed since you read it. Reload and try again.'));
  END IF;
  UPDATE public.register_definitions
     SET formulas_enabled = p_enabled, state_reason = btrim(p_reason),
         state_changed_at = now(), state_changed_by = public.app_actor(), version = version + 1
   WHERE register_key = p_register RETURNING * INTO d;
  PERFORM public.log_audit_write('register_formulas_set', 'register', p_register,
    jsonb_build_object('formulas_enabled', old_d.formulas_enabled), jsonb_build_object('formulas_enabled', d.formulas_enabled), p_reason);
  RETURN jsonb_build_object('register_key', d.register_key, 'formulas_enabled', d.formulas_enabled, 'reason', d.state_reason, 'changed_at', d.state_changed_at, 'version', d.version);
END $$;

-- 5 + 6: the safe evaluator and the test-before-save check.
CREATE OR REPLACE FUNCTION reg_formula_value(p_formula jsonb, p_data jsonb) RETURNS numeric
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE v numeric;
BEGIN
  IF p_formula ? 'expr' THEN
    v := public.reg_expr_eval(p_formula -> 'expr', p_data);
  ELSE
    v := CASE p_formula ->> 'op'
      WHEN 'sum' THEN (p_data ->> (p_formula ->> 'a'))::numeric + (p_data ->> (p_formula ->> 'b'))::numeric
      WHEN 'diff' THEN (p_data ->> (p_formula ->> 'a'))::numeric - (p_data ->> (p_formula ->> 'b'))::numeric
      WHEN 'product' THEN (p_data ->> (p_formula ->> 'a'))::numeric * (p_data ->> (p_formula ->> 'b'))::numeric
      WHEN 'ratio' THEN CASE WHEN (p_data ->> (p_formula ->> 'b'))::numeric = 0 THEN NULL ELSE (p_data ->> (p_formula ->> 'a'))::numeric / (p_data ->> (p_formula ->> 'b'))::numeric END
      WHEN 'days_between' THEN ((p_data ->> (p_formula ->> 'b'))::date - (p_data ->> (p_formula ->> 'a'))::date)
      ELSE NULL END;
  END IF;
  RETURN v;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR invalid_parameter_value THEN
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION reg_formula_test(p_register text, p_formula jsonb, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE v numeric;
BEGIN
  PERFORM public.rcol_check_formula(p_register, p_formula);
  v := public.reg_formula_value(p_formula, p_data);
  RETURN jsonb_build_object('value', to_jsonb(v));
END $$;

-- 7: the bulk-operations table (either merge order works).
CREATE TABLE IF NOT EXISTS public.register_bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bulk_action_id uuid NOT NULL UNIQUE,
  register_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paste_create', 'fill_down', 'fill_selection', 'cut', 'recompute')),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  rows_created integer NOT NULL DEFAULT 0 CHECK (rows_created >= 0),
  rows_rejected integer NOT NULL DEFAULT 0 CHECK (rows_rejected >= 0),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'partial', 'failed'))
);
ALTER TABLE public.register_bulk_operations OWNER TO pmis_definer;
REVOKE ALL ON TABLE public.register_bulk_operations FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE public.register_bulk_operations TO pmis_definer;
CREATE INDEX IF NOT EXISTS register_bulk_operations_register_idx ON public.register_bulk_operations (register_key, created_at DESC);

DO $$
DECLARE
  cname text;
  cdef text;
BEGIN
  -- The column CHECK is auto-named register_bulk_operations_kind_check by 10420, 10421 and this migration (a one-kind IN is stored as
  -- `kind = 'paste_create'`, so match on the name, not on the text of the check).
  SELECT conname, pg_get_constraintdef(oid) INTO cname, cdef
  FROM pg_constraint
  WHERE conrelid = 'public.register_bulk_operations'::regclass AND contype = 'c' AND conname = 'register_bulk_operations_kind_check';
  IF cname IS NOT NULL AND position('recompute' IN cdef) = 0 THEN
    EXECUTE format('ALTER TABLE public.register_bulk_operations DROP CONSTRAINT %I', cname);
    ALTER TABLE public.register_bulk_operations ADD CONSTRAINT register_bulk_operations_kind_check CHECK (kind IN ('paste_create', 'fill_down', 'fill_selection', 'cut', 'recompute'));
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_reg_formulas_set(text,boolean,text,integer)', 'reg_formula_value(jsonb,jsonb)', 'reg_formula_test(text,jsonb,jsonb)', 'rcol_json(public.register_fields)', 'reg_state_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  EXECUTE 'GRANT EXECUTE ON FUNCTION admin_reg_formulas_set(text, boolean, text, integer) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION reg_formula_value(jsonb, jsonb) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION reg_formula_test(text, jsonb, jsonb) TO pmis_app';
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_formulas_applied', 'workflow', NULL,
        jsonb_build_object('table', 'register_definitions', 'column', 'formulas_enabled', 'default', false,
                           'functions', jsonb_build_array('admin_reg_formulas_set', 'reg_formula_value', 'reg_formula_test')),
        'Formulas and editable computed columns in register grids (migration 10422, contract 0.15.10422).');
