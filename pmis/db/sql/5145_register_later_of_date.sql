-- 5145_register_later_of_date (F15 follow-up, task A5): a computed date column that holds the later of several dates, so one task source row can take "the later of two dates".
-- Mirror: db/sql/5145_register_later_of_date.sql (kept byte-identical).
--
-- The gap: register_task_sources reads ONE data key as the task date (reg_source_matches, reg_complete_task, reg_close_task, the historical feeds of 0123 and 0124). Task A5
-- (MW LOS survey and link budget, HUB / Terminal only) is dated with the later of two RF & Design dates (0155 uses greatest()). One date field cannot say that.
-- Why not change the readers: they are accumulated functions, and register_records is at its trigger budget (docs/ops/trigger-budget.json). The computed columns of 0095 /
-- 0954 already fill a column from other columns in reg_computed_apply (BEFORE INSERT OR UPDATE OF data). This migration adds one more kind of computed column to it:
--   register_fields.options = {"later_of": [field codes], "when_in": {field code: [values]}}   on an active, derived column of type date
--   later_of  the later of those date fields; the column has NO value unless every one of them holds a date (a task is never closed from half the evidence)
--   when_in   optional; the column has a value only when each named field equals one of the listed values (case-insensitive). Without it, no condition.
-- Every reader keeps reading one key, so a source row whose date_field is such a column works with no change to them, and a column without "later_of" behaves as before.
-- Steps (all additive, idempotent):
--   1. reg_computed_apply() is patched in place from its live text (anchored, same owner and rights, never a redefinition): three variables and one block before its RETURN.
--   2. register_task_sources_json() is patched in place: the date fields offered in Settings > Task source rules also include such a computed date column.
--   3. The column rf_design.a5_later_of_date (later of MW LOS Survey Date and Link Budget Date, only for site types HUB and Terminal), protected as a system column, hidden from
--      lists, filters, templates and exports; the two input columns become system columns (no delete, deactivation or type change).
--   4. The task source row rf_design -> A5 on that column, seeded OFF (is_active = false): the owner turns it on in Settings > Task source rules.
-- Values appear when a record is next saved (a new version recomputes them); records already approved are not rewritten. No table, role, permission key or grant change.

SELECT set_config('app.region_ids', '*', true);

-- 1. the computed later-of date, folded into reg_computed_apply
DO $$
DECLARE def text; blk text; pos int; p int;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('later_of' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'lo record; lw record; lv date; lm boolean; ' || substr(def, pos + 8);
    blk := E'  FOR lo IN SELECT x.code, x.options FROM public.register_fields x\n'
      || E'             WHERE x.register_key = NEW.register_key AND x.is_active AND x.derived AND x.field_type = ''date'' AND jsonb_typeof(x.options) = ''object''\n'
      || E'               AND jsonb_typeof(x.options -> ''later_of'') = ''array'' LOOP\n'
      || E'    lv := NULL; lm := true;\n'
      || E'    BEGIN\n'
      || E'      IF jsonb_typeof(lo.options -> ''when_in'') = ''object'' THEN\n'
      || E'        FOR lw IN SELECT w.key, w.value FROM jsonb_each(lo.options -> ''when_in'') w LOOP\n'
      || E'          IF jsonb_typeof(lw.value) <> ''array'' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(lw.value) e WHERE lower(e) = lower(coalesce(NEW.data ->> lw.key, ''''))) THEN lm := false; END IF;\n'
      || E'        END LOOP;\n'
      || E'      END IF;\n'
      || E'      IF lm AND jsonb_array_length(lo.options -> ''later_of'') > 0\n'
      || E'         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(lo.options -> ''later_of'') e WHERE coalesce(NEW.data ->> e, '''') !~ ''^[0-9]{4}-[0-9]{2}-[0-9]{2}$'') THEN\n'
      || E'        SELECT max((NEW.data ->> e)::date) INTO lv FROM jsonb_array_elements_text(lo.options -> ''later_of'') e;\n'
      || E'      END IF;\n'
      || E'    EXCEPTION WHEN others THEN lv := NULL;\n'
      || E'    END;\n'
      || E'    NEW.data := CASE WHEN lv IS NULL THEN NEW.data - lo.code ELSE jsonb_set(NEW.data, ARRAY[lo.code], to_jsonb(lv::text)) END;\n'
      || E'  END LOOP;\n';
    p := position(reverse('RETURN NEW;') IN reverse(def));
    IF p = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no RETURN NEW to patch'; END IF;
    pos := length(def) - p - length('RETURN NEW;') + 2;
    EXECUTE left(def, pos - 1) || blk || '  ' || substr(def, pos);
  END IF;
END $$;

-- 2. Settings > Task source rules offers the computed date column as a date field
DO $$
DECLARE def text; old text := 'f.register_key = d.register_key AND NOT f.derived'; nw text;
BEGIN
  def := pg_get_functiondef('public.register_task_sources_json()'::regprocedure);
  nw := 'f.register_key = d.register_key AND (NOT f.derived OR (f.field_type = ''date'' AND jsonb_typeof(f.options) = ''object'' AND jsonb_typeof(f.options -> ''later_of'') = ''array'' AND f.is_active))';
  IF position('later_of' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'register_task_sources_json() has no field filter to patch'; END IF;
    EXECUTE replace(def, old, nw);
  END IF;
END $$;

-- 3. the column
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order,
                             in_filter, in_template, in_export, is_system, system_reason)
SELECT 'rf_design', 'a5_later_of_date', 'MW LOS and link budget (later of the two)', 'المسح وميزانية الوصلة (الأحدث من التاريخين)', 'date', false, false, true,
       '{"later_of": ["mw_los_survey_date", "link_budget_date"], "when_in": {"site_type": ["HUB", "Terminal"]}}'::jsonb, false, 'MW', 340,
       false, false, false, true, 'Date of task A5 (migration 5145): the later of MW LOS Survey Date and Link Budget Date, HUB / Terminal sites only.'
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'rf_design')
ON CONFLICT (register_key, code) DO NOTHING;

UPDATE register_fields SET is_system = true, system_reason = coalesce(system_reason, 'Input of the A5 later-of date (migration 5145).')
WHERE register_key = 'rf_design' AND code IN ('mw_los_survey_date', 'link_budget_date', 'site_type') AND NOT is_system;

-- 4. the task source row, OFF
INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order, is_active)
SELECT 'rf_design', 'A5', 'a5_later_of_date', '{}'::jsonb, '{}'::jsonb, 30, false
WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = 'rf_design' AND f.code = 'a5_later_of_date')
ON CONFLICT (register_key, task_code) DO NOTHING;
