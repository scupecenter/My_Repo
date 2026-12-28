-- 8038_automation_gaps: the I-1 gaps of #3070 (auditor list, 2026-12-05) on top of the slice-1 builder (4240, PR #3061).
-- STACKED on #3061: this migration raises when the 4240 objects are missing, so it applies only after #3061 merges.
-- Mirror: db/sql/8038_automation_gaps.sql (kept byte-identical to apps/api/prisma/migrations/8038_automation_gaps/migration.sql).
--
-- What it adds (all Settings-configurable, System Admin editors, suggest-only by default — an approved record is never rewritten in place):
--   Gap 1 — triggers: date_reached (a date field reaches n days before/after, calendar days), record_idle (a record idle n BUSINESS days,
--     cal_workdays_between on the working-day calendar, not the calendar days of alert_rules record_idle), weekly_status_missing (a region
--     with no weekly status update for the current working week). All three are evaluated by the daily job inside automation_recipes_run()
--     (one run per recipe per day); no new row trigger, so the trigger budget does not move.
--   Gap 2 — conditions: trigger_conditions, the saved-view filter tree (FilterCatalog grammar: and/or groups, two levels, field + operator +
--     value) on EVERY trigger kind, not just the one-field eq/ne filter of scheduled recipes. Built-ins: state, region, record_type, register;
--     register fields by their type (date / number / yes_no / text+list). Evaluated by automation_condition_matches() in the row trigger and
--     in the runner; the old trigger_filter stays for scheduled recipes and is AND-ed with the conditions.
--   Gap 3 — actions: propose_link_copy (a link_triggers back end: writes link_trigger_proposals for the firing record, never writes the
--     target record), create_pm_draft (job runner only: creates an entry draft from a pm.schedules schedule and moves its next_due on),
--     comment (writes a row of the existing comments table, entity_type='register_record', authored by the recipe creator — the plan doc's
--     "no record-comments table exists" is wrong), notify audiences by Matrix role (roles.code) or group (groups.id) or System Admins, and
--     EN/AR notify templates with {{placeholders}} (rendered per recipient locale). Email is opt-in twice: the action needs email=true AND the
--     admin lists the kind 'automation_mail' in mail.notification_kinds (added to mail_kind_catalogue here); the mail_on_notification trigger
--     does the sending, as for alert_rule. set_status / create_task / webhook stay validated-and-stored (phase 2 of the 4240 plan).
--   Gap 5 (engine half): automation_overview_json() — one read of recipes + alert_rules + link_triggers for the unified Settings list — and
--     automation_record_json() — the recipes and runs that touched one record, for the per-record Automations tab (the API gates readability
--     with rowFor first; the door itself takes no admin check). The Settings list UI, the record tab UI, the template library and the G-C10
--     seeds are PR 4281.
-- Additive. SAFE TO REPEAT. No grant, role or permission key changes: the doors require a System Admin (admin.settings), the same gate as 4240.

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'automation_recipes') THEN
    RAISE EXCEPTION '8038 stacks on 4240 (#3061): automation_recipes is missing';
  END IF;
END $$;

ALTER TABLE public.automation_recipes
  ADD COLUMN IF NOT EXISTS trigger_days integer CHECK (trigger_days IS NULL OR trigger_days BETWEEN 0 AND 3650),
  ADD COLUMN IF NOT EXISTS trigger_direction text CHECK (trigger_direction IS NULL OR trigger_direction IN ('before', 'after')),
  ADD COLUMN IF NOT EXISTS trigger_conditions jsonb;
COMMENT ON COLUMN public.automation_recipes.trigger_days IS '8038: date_reached / record_idle — the number of days (0..3650; business days for record_idle).';
COMMENT ON COLUMN public.automation_recipes.trigger_direction IS '8038: date_reached — before (fire n days before the date) or after (fire n days after it).';
COMMENT ON COLUMN public.automation_recipes.trigger_conditions IS '8038: the saved-view filter tree (and/or, two levels) every trigger kind must also match; NULL or empty matches all.';

-- The trigger_event check grows to the three job-evaluated kinds (the old constraint is dropped by name lookup, then re-added).
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.automation_recipes'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%trigger_event%';
  IF c IS NOT NULL THEN EXECUTE 'ALTER TABLE public.automation_recipes DROP CONSTRAINT ' || quote_ident(c); END IF;
  ALTER TABLE public.automation_recipes
    ADD CONSTRAINT automation_recipes_trigger_event_check
    CHECK (trigger_event IN ('record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled', 'date_reached', 'record_idle', 'weekly_status_missing'));
END $$;

GRANT SELECT, DELETE ON public.automation_runs TO pmis_reset_owner;

-- The operator sets of the saved-view grammar, by field type (filter-compiler.ts OPERATORS).
CREATE OR REPLACE FUNCTION public.automation_condition_ops(p_type text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_type
    WHEN 'date' THEN ARRAY['is', 'before', 'after', 'between', 'in_last_days', 'in_next_days', 'empty', 'not_empty']
    WHEN 'number' THEN ARRAY['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'between', 'empty', 'not_empty']
    WHEN 'bool' THEN ARRAY['is', 'empty', 'not_empty']
    ELSE ARRAY['is', 'is_not', 'in', 'not_in', 'contains', 'not_contains', 'empty', 'not_empty'] END
$$;

-- The type of a condition field for one register: the built-ins, else the active register field (derived fields read fine — conditions never write).
CREATE OR REPLACE FUNCTION public.automation_condition_type(p_register text, p_field text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE p_field
    WHEN 'state' THEN 'text' WHEN 'record_type' THEN 'text' WHEN 'register' THEN 'text'
    WHEN 'region' THEN 'number'
    ELSE (SELECT CASE f.field_type WHEN 'date' THEN 'date' WHEN 'number' THEN 'number' WHEN 'yes_no' THEN 'bool' ELSE 'text' END
            FROM public.register_fields f WHERE f.register_key = p_register AND f.code = p_field AND f.is_active LIMIT 1) END
$$;

-- Validate one node of a conditions tree (depth 0 = root). Returns the errors array, empty when valid.
CREATE OR REPLACE FUNCTION public.automation_condition_check(p_tree jsonb, p_register text, p_depth integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; it jsonb; i int := 0; conds int := 0; groups int := 0;
  fld text; ftype text; op text; v jsonb; n int;
BEGIN
  IF p_tree IS NULL OR p_tree = '{}'::jsonb THEN RETURN '[]'::jsonb; END IF;
  IF jsonb_typeof(p_tree) <> 'object' OR NOT (p_tree ->> 'op' IN ('and', 'or')) OR jsonb_typeof(p_tree -> 'items') <> 'array' THEN
    RETURN jsonb_build_array(public.reg_err_item('/trigger_conditions', 'invalid', 'A group {op: and|or, items: [...]}.'));
  END IF;
  IF jsonb_array_length(p_tree -> 'items') > 20 THEN
    errs := errs || public.reg_err_item('/trigger_conditions/items', 'too_many', 'At most 20 items per group.');
  END IF;
  FOR it IN SELECT value FROM jsonb_array_elements(p_tree -> 'items') LOOP
    IF jsonb_typeof(it) = 'object' AND it ? 'items' THEN
      groups := groups + 1;
      IF p_depth >= 1 THEN
        errs := errs || public.reg_err_item('/trigger_conditions/items/' || i, 'too_deep', 'Filters nest 2 levels at most.');
      ELSE
        errs := errs || public.automation_condition_check(it, p_register, p_depth + 1);
      END IF;
    ELSIF jsonb_typeof(it) = 'object' THEN
      conds := conds + 1;
      fld := it ->> 'field';
      IF fld IS NULL OR fld !~ '^[a-z][a-z0-9_]{0,60}$' THEN
        errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/field', 'invalid', 'A field code.');
        i := i + 1; CONTINUE;
      END IF;
      ftype := public.automation_condition_type(p_register, fld);
      IF ftype IS NULL THEN
        errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/field', 'unknown_field', 'Not a field of this register.');
        i := i + 1; CONTINUE;
      END IF;
      op := it ->> 'operator';
      IF op IS NULL OR NOT (op = ANY (public.automation_condition_ops(ftype))) THEN
        errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/operator', 'invalid_operator', op || ' is not an operator of a ' || ftype || ' field.');
        i := i + 1; CONTINUE;
      END IF;
      v := it -> 'value';
      IF op IN ('empty', 'not_empty') THEN
        IF v IS NOT NULL AND v <> 'null'::jsonb THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'empty takes no value.');
        END IF;
      ELSIF op = 'between' THEN
        IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 2 THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'between takes two values [from, to].');
        END IF;
      ELSIF op IN ('in', 'not_in') THEN
        IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) < 1 OR jsonb_array_length(v) > 100 THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'Give 1 to 100 values.');
        END IF;
      ELSE
        IF v IS NULL OR jsonb_typeof(v) = 'array' THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'This operator takes one value.');
        ELSIF op IN ('in_last_days', 'in_next_days') AND (jsonb_typeof(v) NOT IN ('number', 'string') OR (v #>> '{}') !~ '^[0-9]+$' OR (v #>> '{}')::numeric > 3650) THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'A number of days from 0 to 3650 is expected.');
        ELSIF ftype = 'date' AND jsonb_typeof(v) = 'object' THEN
          IF NOT (v ->> 'rel' = 'today' AND (NOT (v ? 'offset') OR (jsonb_typeof(v -> 'offset') = 'number' AND (v ->> 'offset')::numeric BETWEEN -3650 AND 3650 AND (v ->> 'offset')::numeric = trunc((v ->> 'offset')::numeric)))) THEN
            errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'A date (YYYY-MM-DD) or {rel: today, offset: days}.');
          END IF;
        ELSIF ftype = 'date' AND jsonb_typeof(v) <> 'string' THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'A date (YYYY-MM-DD) or {rel: today, offset: days}.');
        ELSIF ftype = 'date' AND (v #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'A date (YYYY-MM-DD) or {rel: today, offset: days}.');
        ELSIF ftype = 'number' AND jsonb_typeof(v) = 'string' AND v #>> '{}' !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'A number is expected.');
        ELSIF ftype = 'number' AND jsonb_typeof(v) NOT IN ('number', 'string') THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'A number is expected.');
        ELSIF ftype = 'bool' AND jsonb_typeof(v) NOT IN ('boolean', 'string') THEN
          errs := errs || public.reg_err_item('/trigger_conditions/items/' || i || '/value', 'invalid', 'true or false is expected.');
        END IF;
      END IF;
    ELSE
      errs := errs || public.reg_err_item('/trigger_conditions/items/' || i, 'invalid', 'A condition or a group.');
    END IF;
    i := i + 1;
  END LOOP;
  IF groups > 10 OR conds > 50 THEN
    errs := errs || public.reg_err_item('/trigger_conditions', 'too_many', 'At most 10 groups and 50 conditions.');
  END IF;
  RETURN errs;
END $$;

-- One condition against one record. Unknown field, bad value or bad date answers false (a condition fails closed, never throws in a trigger).
CREATE OR REPLACE FUNCTION public.automation_condition_one(p_cond jsonb, p_record public.register_records) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE fld text := p_cond ->> 'field'; op text := p_cond ->> 'operator'; v jsonb := p_cond -> 'value';
  ftype text; fv text; n numeric; d date; d1 date; d2 date; b boolean; arr text[]; pat text; i int;
BEGIN
  ftype := public.automation_condition_type(p_record.register_key, fld);
  IF ftype IS NULL THEN RETURN false; END IF;
  fv := CASE fld WHEN 'state' THEN p_record.state WHEN 'region' THEN p_record.region_id::text
                 WHEN 'record_type' THEN coalesce(p_record.record_type, '') WHEN 'register' THEN p_record.register_key
                 ELSE p_record.data ->> fld END;
  IF op = 'empty' THEN RETURN coalesce(fv, '') = '';
  ELSIF op = 'not_empty' THEN RETURN coalesce(fv, '') <> '';
  END IF;
  IF ftype = 'date' THEN
    BEGIN d := fv::date; EXCEPTION WHEN others THEN RETURN false; END;
    IF op = 'between' THEN
      IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 2 THEN RETURN false; END IF;
      BEGIN d1 := (v ->> 0)::date; d2 := (v ->> 1)::date; EXCEPTION WHEN others THEN RETURN false; END;
      RETURN d BETWEEN d1 AND d2;
    END IF;
    IF op IN ('in_last_days', 'in_next_days') THEN
      IF jsonb_typeof(v) NOT IN ('number', 'string') OR (v #>> '{}') !~ '^[0-9]+$' THEN RETURN false; END IF;
      n := (v #>> '{}')::numeric;
      IF op = 'in_last_days' THEN RETURN d BETWEEN public.cal_today() - n::int AND public.cal_today();
      ELSE RETURN d BETWEEN public.cal_today() AND public.cal_today() + n::int; END IF;
    END IF;
    IF jsonb_typeof(v) = 'object' THEN d2 := public.cal_today() + coalesce((v ->> 'offset')::int, 0);
    ELSE
      BEGIN d2 := (v #>> '{}')::date; EXCEPTION WHEN others THEN RETURN false; END;
    END IF;
    RETURN CASE op WHEN 'is' THEN d = d2 WHEN 'before' THEN d < d2 WHEN 'after' THEN d > d2 ELSE false END;
  ELSIF ftype = 'number' THEN
    IF fv IS NULL OR fv !~ '^-?[0-9]+(\.[0-9]+)?$' THEN RETURN false; END IF;
    n := fv::numeric;
    IF op = 'between' THEN
      IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 2 THEN RETURN false; END IF;
      RETURN n BETWEEN (v ->> 0)::numeric AND (v ->> 1)::numeric;
    END IF;
    IF jsonb_typeof(v) NOT IN ('number', 'string') OR (v #>> '{}') !~ '^-?[0-9]+(\.[0-9]+)?$' THEN RETURN false; END IF;
    RETURN CASE op WHEN 'eq' THEN n = (v #>> '{}')::numeric WHEN 'ne' THEN n IS DISTINCT FROM (v #>> '{}')::numeric
      WHEN 'lt' THEN n < (v #>> '{}')::numeric WHEN 'lte' THEN n <= (v #>> '{}')::numeric
      WHEN 'gt' THEN n > (v #>> '{}')::numeric WHEN 'gte' THEN n >= (v #>> '{}')::numeric ELSE false END;
  ELSIF ftype = 'bool' THEN
    b := CASE lower(coalesce(fv, '')) WHEN 'true' THEN true WHEN 'yes' THEN true WHEN '1' THEN true
           WHEN 'false' THEN false WHEN 'no' THEN false WHEN '0' THEN false ELSE NULL END;
    IF op = 'is' THEN
      IF jsonb_typeof(v) = 'boolean' THEN RETURN b IS NOT DISTINCT FROM (v #>> '{}')::boolean; END IF;
      RETURN b IS NOT DISTINCT FROM ((v #>> '{}') IN ('true', 'yes', '1'));
    END IF;
    RETURN false;
  ELSE
    IF op = 'in' OR op = 'not_in' THEN
      IF jsonb_typeof(v) <> 'array' THEN RETURN false; END IF;
      SELECT array_agg(x #>> '{}') INTO arr FROM jsonb_array_elements(v) x;
      IF op = 'in' THEN RETURN fv = ANY (arr); ELSE RETURN NOT coalesce(fv = ANY (arr), false); END IF;
    END IF;
    IF jsonb_typeof(v) NOT IN ('string', 'number', 'boolean') THEN RETURN false; END IF;
    IF op = 'is' THEN RETURN fv = (v #>> '{}');
    ELSIF op = 'is_not' THEN RETURN fv IS DISTINCT FROM (v #>> '{}');
    ELSIF op = 'contains' OR op = 'not_contains' THEN
      pat := '%' || replace(replace(replace(v #>> '{}', '\', '\\'), '%', '\%'), '_', '\_') || '%';
      IF op = 'contains' THEN RETURN fv ILIKE pat; ELSE RETURN coalesce(fv NOT ILIKE pat, true); END IF;
    END IF;
    RETURN false;
  END IF;
END $$;

-- A whole conditions tree against one record. NULL or empty matches everything.
CREATE OR REPLACE FUNCTION public.automation_condition_matches(p_tree jsonb, p_record public.register_records) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE it jsonb; ok boolean; acc boolean;
BEGIN
  IF p_tree IS NULL OR p_tree = '{}'::jsonb THEN RETURN true; END IF;
  IF jsonb_typeof(p_tree) <> 'object' OR jsonb_typeof(p_tree -> 'items') <> 'array' THEN RETURN false; END IF;
  acc := (p_tree ->> 'op' = 'and');
  FOR it IN SELECT value FROM jsonb_array_elements(p_tree -> 'items') LOOP
    IF jsonb_typeof(it) = 'object' AND it ? 'items' THEN ok := public.automation_condition_matches(it, p_record);
    ELSE ok := public.automation_condition_one(it, p_record); END IF;
    IF p_tree ->> 'op' = 'or' THEN acc := acc OR ok; ELSE acc := acc AND ok; END IF;
  END LOOP;
  RETURN acc;
END $$;

-- The shared shape check for a recipe object (8038: new kinds, conditions, new actions). Returns the errors array, empty when valid.
CREATE OR REPLACE FUNCTION public.automation_recipe_check(p_recipe jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; ev text; a jsonb; i int := 0; k text; kinds text[] := ARRAY[]::text[];
  fld text; val text; tgt jsonb; n int; sched jsonb; lt public.link_triggers%ROWTYPE;
BEGIN
  IF jsonb_typeof(p_recipe) <> 'object' THEN RETURN jsonb_build_array(public.reg_err_item('/', 'invalid', 'A recipe is an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_recipe) LOOP
    IF k NOT IN ('name', 'register_key', 'trigger_event', 'trigger_field', 'trigger_value', 'schedule_every_hours', 'trigger_filter', 'actions', 'enabled',
                 'trigger_days', 'trigger_direction', 'trigger_conditions') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF char_length(btrim(coalesce(p_recipe ->> 'name', ''))) NOT BETWEEN 1 AND 120 THEN
    errs := errs || public.reg_err_item('/name', 'invalid', 'A name of 1 to 120 characters.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_recipe ->> 'register_key') THEN
    errs := errs || public.reg_err_item('/register_key', 'unknown_register', 'Not a register.');
  END IF;
  ev := p_recipe ->> 'trigger_event';
  IF ev NOT IN ('record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled', 'date_reached', 'record_idle', 'weekly_status_missing') THEN
    errs := errs || public.reg_err_item('/trigger_event', 'invalid', 'record_created, record_updated, field_changed, status_entered, scheduled, date_reached, record_idle or weekly_status_missing.');
  END IF;
  IF ev = 'field_changed' THEN
    IF coalesce(p_recipe ->> 'trigger_field', '') = '' THEN
      errs := errs || public.reg_err_item('/trigger_field', 'required', 'A field_changed trigger names one field.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = p_recipe ->> 'trigger_field' AND f.is_active AND NOT f.derived) THEN
      errs := errs || public.reg_err_item('/trigger_field', 'invalid', 'An active field of the register (not derived).');
    END IF;
  ELSIF ev = 'status_entered' THEN
    IF coalesce(p_recipe ->> 'trigger_value', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved', 'voided') THEN
      errs := errs || public.reg_err_item('/trigger_value', 'invalid', 'A record state.');
    END IF;
  ELSIF ev = 'scheduled' THEN
    IF jsonb_typeof(p_recipe -> 'schedule_every_hours') <> 'number' OR (p_recipe ->> 'schedule_every_hours')::numeric NOT BETWEEN 1 AND 720
       OR (p_recipe ->> 'schedule_every_hours')::numeric <> trunc((p_recipe ->> 'schedule_every_hours')::numeric) THEN
      errs := errs || public.reg_err_item('/schedule_every_hours', 'invalid', 'Whole hours, 1 to 720.');
    END IF;
  ELSIF ev = 'date_reached' THEN
    IF coalesce(p_recipe ->> 'trigger_field', '') = '' THEN
      errs := errs || public.reg_err_item('/trigger_field', 'required', 'A date_reached trigger names one date field.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = p_recipe ->> 'trigger_field' AND f.is_active AND NOT f.derived AND f.field_type = 'date') THEN
      errs := errs || public.reg_err_item('/trigger_field', 'invalid', 'An active date field of the register (not derived).');
    END IF;
    IF p_recipe ? 'trigger_days' AND p_recipe -> 'trigger_days' IS NOT NULL AND (jsonb_typeof(p_recipe -> 'trigger_days') <> 'number' OR (p_recipe ->> 'trigger_days')::numeric NOT BETWEEN 0 AND 3650
       OR (p_recipe ->> 'trigger_days')::numeric <> trunc((p_recipe ->> 'trigger_days')::numeric)) THEN
      errs := errs || public.reg_err_item('/trigger_days', 'invalid', 'Whole days, 0 to 3650.');
    END IF;
    IF p_recipe ? 'trigger_direction' AND p_recipe -> 'trigger_direction' IS NOT NULL AND p_recipe ->> 'trigger_direction' NOT IN ('before', 'after') THEN
      errs := errs || public.reg_err_item('/trigger_direction', 'invalid', 'before or after.');
    END IF;
  ELSIF ev = 'record_idle' THEN
    IF p_recipe ? 'trigger_field' AND p_recipe -> 'trigger_field' IS NOT NULL AND p_recipe ->> 'trigger_field' <> '' THEN
      errs := errs || public.reg_err_item('/trigger_field', 'invalid', 'A record_idle trigger names no field.');
    END IF;
    IF coalesce(p_recipe ->> 'trigger_value', '') <> '' AND p_recipe ->> 'trigger_value' NOT IN ('entry', 'in_review', 'in_approval', 'approved', 'voided') THEN
      errs := errs || public.reg_err_item('/trigger_value', 'invalid', 'A record state, or empty for any state.');
    END IF;
    IF jsonb_typeof(p_recipe -> 'trigger_days') <> 'number' OR (p_recipe ->> 'trigger_days')::numeric NOT BETWEEN 1 AND 3650
       OR (p_recipe ->> 'trigger_days')::numeric <> trunc((p_recipe ->> 'trigger_days')::numeric) THEN
      errs := errs || public.reg_err_item('/trigger_days', 'invalid', 'Whole business days, 1 to 3650.');
    END IF;
  ELSIF ev = 'weekly_status_missing' THEN
    IF (p_recipe ? 'trigger_field' AND p_recipe -> 'trigger_field' IS NOT NULL AND p_recipe ->> 'trigger_field' <> '')
       OR (p_recipe ? 'trigger_value' AND p_recipe -> 'trigger_value' IS NOT NULL AND p_recipe ->> 'trigger_value' <> '')
       OR (p_recipe ? 'trigger_days' AND p_recipe -> 'trigger_days' IS NOT NULL) THEN
      errs := errs || public.reg_err_item('/trigger_event', 'invalid', 'A weekly_status_missing trigger takes no field, state or days.');
    END IF;
  END IF;
  IF jsonb_typeof(p_recipe -> 'trigger_filter') NOT IN ('object', 'null') THEN
    errs := errs || public.reg_err_item('/trigger_filter', 'invalid', 'An object, or empty.');
  ELSIF jsonb_typeof(p_recipe -> 'trigger_filter') = 'object' AND p_recipe -> 'trigger_filter' <> '{}'::jsonb THEN
    fld := p_recipe -> 'trigger_filter' ->> 'field';
    IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld AND f.is_active) THEN
      errs := errs || public.reg_err_item('/trigger_filter/field', 'invalid', 'An active field of the register.');
    END IF;
    IF coalesce(p_recipe -> 'trigger_filter' ->> 'op', '') NOT IN ('eq', 'ne', 'empty', 'not_empty') THEN
      errs := errs || public.reg_err_item('/trigger_filter/op', 'invalid', 'eq, ne, empty or not_empty.');
    END IF;
  END IF;
  IF p_recipe -> 'trigger_conditions' IS NOT NULL AND p_recipe -> 'trigger_conditions' <> 'null'::jsonb THEN
    errs := errs || public.automation_condition_check(p_recipe -> 'trigger_conditions', p_recipe ->> 'register_key');
  END IF;
  IF jsonb_typeof(p_recipe -> 'actions') <> 'array' THEN
    errs := errs || public.reg_err_item('/actions', 'invalid', 'A list of actions.');
    RETURN errs;
  END IF;
  n := jsonb_array_length(p_recipe -> 'actions');
  IF n < 1 OR n > 10 THEN errs := errs || public.reg_err_item('/actions', 'invalid', '1 to 10 actions.'); END IF;
  IF ev = 'weekly_status_missing' THEN
    FOR a IN SELECT value FROM jsonb_array_elements(p_recipe -> 'actions') LOOP
      IF a ->> 'kind' <> 'notify' THEN
        errs := errs || public.reg_err_item('/actions', 'invalid', 'A weekly_status_missing recipe notifies only (there is no record to act on).');
        EXIT;
      END IF;
    END LOOP;
  END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_recipe -> 'actions') LOOP
    k := a ->> 'kind';
    IF k NOT IN ('assign', 'set_field', 'notify', 'set_status', 'comment', 'create_task', 'create_record', 'webhook', 'propose_link_copy', 'create_pm_draft') THEN
      errs := errs || public.reg_err_item('/actions/' || i || '/kind', 'invalid', 'assign, set_field, notify, set_status, comment, create_task, create_record, webhook, propose_link_copy or create_pm_draft.');
    ELSE
      IF k = 'assign' AND 'assign' = ANY (kinds) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/kind', 'duplicate', 'One assign action at most.');
      ELSIF k = 'set_field' AND ('set_field:' || coalesce(a ->> 'field', '')) = ANY (kinds) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/field', 'duplicate', 'One set_field per field at most.');
      ELSIF k = 'propose_link_copy' AND ('propose_link_copy:' || coalesce(a ->> 'link_trigger_id', '')) = ANY (kinds) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/link_trigger_id', 'duplicate', 'One proposal per link trigger at most.');
      ELSIF k = 'create_pm_draft' AND ('create_pm_draft:' || coalesce(a ->> 'schedule_id', '')) = ANY (kinds) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/schedule_id', 'duplicate', 'One draft per PM schedule at most.');
      ELSE
        kinds := kinds || CASE WHEN k = 'set_field' THEN 'set_field:' || coalesce(a ->> 'field', '')
          WHEN k = 'propose_link_copy' THEN 'propose_link_copy:' || coalesce(a ->> 'link_trigger_id', '')
          WHEN k = 'create_pm_draft' THEN 'create_pm_draft:' || coalesce(a ->> 'schedule_id', '') ELSE k END;
      END IF;
    END IF;
    IF k = 'assign' THEN
      IF coalesce(a ->> 'user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (a ->> 'user_id')::uuid) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/user_id', 'invalid', 'A user id.');
      END IF;
    ELSIF k = 'set_field' THEN
      fld := a ->> 'field';
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld AND f.is_active AND NOT f.derived) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/field', 'invalid', 'An active field of the register (not derived).');
      ELSE
        val := a ->> 'value';
        IF val IS NULL THEN errs := errs || public.reg_err_item('/actions/' || i || '/value', 'required', 'A value.');
        ELSIF (SELECT f.field_type FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld) = 'number'
              AND val !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/value', 'invalid', 'A number.');
        ELSIF (SELECT f.field_type FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld) = 'date'
              AND val !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/value', 'invalid', 'A date (YYYY-MM-DD).');
        ELSIF char_length(val) > 1000 THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/value', 'invalid', 'At most 1000 characters.');
        END IF;
      END IF;
    ELSIF k = 'notify' THEN
      tgt := a -> 'target';
      IF NOT (tgt = '"entry_holders"'::jsonb OR tgt = '"ball_in_court"'::jsonb OR tgt = '"system_admin"'::jsonb
              OR (jsonb_typeof(tgt) = 'object' AND (tgt ->> 'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (tgt ->> 'user_id')::uuid))
              OR (jsonb_typeof(tgt) = 'object' AND tgt ? 'matrix_role' AND EXISTS (SELECT 1 FROM public.roles r WHERE r.code = tgt ->> 'matrix_role'))
              OR (jsonb_typeof(tgt) = 'object' AND (tgt ->> 'group') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  AND EXISTS (SELECT 1 FROM public.groups g WHERE g.id = (tgt ->> 'group')::uuid AND g.is_active))) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/target', 'invalid', 'entry_holders, ball_in_court, system_admin, a Matrix role, a group or a user id.');
      END IF;
      IF char_length(btrim(coalesce(a ->> 'title', coalesce(a ->> 'title_en', a ->> 'title_ar', '')))) < 1 THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/title', 'invalid', 'A title of 1 to 120 characters (title, or title_en / title_ar).');
      END IF;
      IF a ? 'title' AND char_length(btrim(a ->> 'title')) > 120 THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/title', 'invalid', 'A title of 1 to 120 characters.');
      END IF;
      IF a ? 'title_en' AND (jsonb_typeof(a -> 'title_en') <> 'string' OR char_length(btrim(a ->> 'title_en')) NOT BETWEEN 1 AND 200) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/title_en', 'invalid', 'A title of 1 to 200 characters.');
      END IF;
      IF a ? 'title_ar' AND (jsonb_typeof(a -> 'title_ar') <> 'string' OR char_length(btrim(a ->> 'title_ar')) NOT BETWEEN 1 AND 200) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/title_ar', 'invalid', 'A title of 1 to 200 characters.');
      END IF;
      IF a ? 'body_en' AND (jsonb_typeof(a -> 'body_en') <> 'string' OR char_length(a ->> 'body_en') > 2000) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/body_en', 'invalid', 'At most 2000 characters.');
      END IF;
      IF a ? 'body_ar' AND (jsonb_typeof(a -> 'body_ar') <> 'string' OR char_length(a ->> 'body_ar') > 2000) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/body_ar', 'invalid', 'At most 2000 characters.');
      END IF;
      IF a ? 'body' AND (jsonb_typeof(a -> 'body') <> 'string' OR char_length(a ->> 'body') > 2000) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/body', 'invalid', 'At most 2000 characters.');
      END IF;
      IF a ? 'email' AND jsonb_typeof(a -> 'email') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/email', 'invalid', 'true or false.');
      END IF;
    ELSIF k = 'set_status' THEN
      IF coalesce(a ->> 'status', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved', 'voided') THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/status', 'invalid', 'A record state.');
      END IF;
    ELSIF k = 'comment' THEN
      IF char_length(btrim(coalesce(a ->> 'text', ''))) NOT BETWEEN 1 AND 1000 THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/text', 'invalid', 'A comment of 1 to 1000 characters.');
      END IF;
    ELSIF k = 'create_task' THEN
      IF coalesce(a ->> 'task_code', '') = '' OR NOT EXISTS (SELECT 1 FROM public.task_definitions d WHERE d.code = a ->> 'task_code') THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/task_code', 'invalid', 'A task code.');
      END IF;
    ELSIF k = 'create_record' THEN
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = a ->> 'register_key') THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/register_key', 'unknown_register', 'Not a register.');
      END IF;
    ELSIF k = 'webhook' THEN
      IF coalesce(a ->> 'url', '') !~ '^https://[^/[:space:]]+' THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/url', 'invalid', 'An https URL.');
      END IF;
    ELSIF k = 'propose_link_copy' THEN
      IF coalesce(a ->> 'link_trigger_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/link_trigger_id', 'invalid', 'A link trigger id.');
      ELSE
        SELECT * INTO lt FROM public.link_triggers t WHERE t.id = (a ->> 'link_trigger_id')::uuid;
        IF NOT FOUND THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/link_trigger_id', 'invalid', 'There is no such link trigger.');
        ELSIF lt.register_key IS DISTINCT FROM p_recipe ->> 'register_key' THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/link_trigger_id', 'invalid', 'The link trigger belongs to the recipe register.');
        END IF;
      END IF;
    ELSIF k = 'create_pm_draft' THEN
      IF coalesce(a ->> 'schedule_id', '') !~ '^[a-z0-9-]{3,40}$' THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/schedule_id', 'invalid', 'A PM schedule id.');
      ELSE
        SELECT s.value INTO sched FROM jsonb_array_elements(coalesce((SELECT value -> 'schedules' FROM public.settings WHERE key = 'pm.schedules'), '[]'::jsonb)) s
          WHERE s.value ->> 'id' = a ->> 'schedule_id' LIMIT 1;
        IF sched IS NULL THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/schedule_id', 'invalid', 'There is no such PM schedule.');
        ELSIF sched ->> 'register_key' IS DISTINCT FROM p_recipe ->> 'register_key' THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/schedule_id', 'invalid', 'The PM schedule belongs to the recipe register.');
        END IF;
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN errs;
END $$;

-- Whether a job-evaluated recipe matches one record: the saved-view conditions, then the trigger's own match (date reached, idle, scheduled filter).
CREATE OR REPLACE FUNCTION public.automation_recipe_matches(p_recipe public.automation_recipes, p_record public.register_records) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f jsonb; d date; days int;
BEGIN
  IF NOT public.automation_condition_matches(p_recipe.trigger_conditions, p_record) THEN RETURN false; END IF;
  IF p_recipe.trigger_event = 'date_reached' THEN
    BEGIN d := (p_record.data ->> p_recipe.trigger_field)::date; EXCEPTION WHEN others THEN RETURN false; END;
    days := coalesce(p_recipe.trigger_days, 0);
    IF coalesce(p_recipe.trigger_direction, 'before') = 'before' THEN RETURN public.cal_today() = d - days;
    ELSE RETURN public.cal_today() = d + days; END IF;
  ELSIF p_recipe.trigger_event = 'record_idle' THEN
    IF p_recipe.trigger_value IS NOT NULL AND p_record.state IS DISTINCT FROM p_recipe.trigger_value THEN RETURN false; END IF;
    RETURN public.cal_workdays_between(p_record.updated_at::date, public.cal_today()) >= p_recipe.trigger_days;
  ELSIF p_recipe.trigger_event = 'scheduled' THEN
    f := p_recipe.trigger_filter;
    IF jsonb_typeof(f) = 'object' AND f <> '{}'::jsonb THEN
      RETURN CASE f ->> 'op'
        WHEN 'eq' THEN (p_record.data ->> (f ->> 'field')) = (f ->> 'value')
        WHEN 'ne' THEN (p_record.data ->> (f ->> 'field')) IS DISTINCT FROM (f ->> 'value')
        WHEN 'empty' THEN coalesce(p_record.data ->> (f ->> 'field'), '') = ''
        WHEN 'not_empty' THEN coalesce(p_record.data ->> (f ->> 'field'), '') <> ''
        ELSE true END;
    END IF;
    RETURN true;
  END IF;
  RETURN true;
END $$;

-- Render one notify action for one record in one language: EN/AR templates with {{placeholders}} (unknown placeholders stay as written).
CREATE OR REPLACE FUNCTION public.automation_render_notify(p_action jsonb, p_record public.register_records, p_recipe public.automation_recipes, p_locale text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE title text; body text; rec_label text; reg_name text; loc text := CASE WHEN p_locale = 'ar' THEN 'ar' ELSE 'en' END;
BEGIN
  title := coalesce(nullif(p_action ->> ('title_' || loc), ''), nullif(p_action ->> 'title', ''), nullif(p_action ->> 'title_en', ''), nullif(p_action ->> 'title_ar', ''));
  body := coalesce(nullif(p_action ->> ('body_' || loc), ''), nullif(p_action ->> 'body', ''), nullif(p_action ->> 'body_en', ''), nullif(p_action ->> 'body_ar', ''));
  rec_label := coalesce(p_record.data ->> 'code', p_record.data ->> 'name', p_record.entity_id::text);
  SELECT CASE WHEN loc = 'ar' THEN coalesce(rg.name_ar, rg.name_en) ELSE rg.name_en END INTO reg_name FROM public.regions rg WHERE rg.id = p_record.region_id;
  title := coalesce(title, '');
  body := coalesce(body, '');
  title := replace(title, '{{record}}', rec_label);
  title := replace(title, '{{register}}', p_record.register_key);
  title := replace(title, '{{state}}', p_record.state);
  title := replace(title, '{{field}}', coalesce(p_recipe.trigger_field, ''));
  title := replace(title, '{{value}}', coalesce(p_recipe.trigger_value, ''));
  title := replace(title, '{{region}}', coalesce(reg_name, ''));
  title := replace(title, '{{days}}', coalesce(p_recipe.trigger_days::text, ''));
  body := replace(body, '{{record}}', rec_label);
  body := replace(body, '{{register}}', p_record.register_key);
  body := replace(body, '{{state}}', p_record.state);
  body := replace(body, '{{field}}', coalesce(p_recipe.trigger_field, ''));
  body := replace(body, '{{value}}', coalesce(p_recipe.trigger_value, ''));
  body := replace(body, '{{region}}', coalesce(reg_name, ''));
  body := replace(body, '{{days}}', coalesce(p_recipe.trigger_days::text, ''));
  RETURN jsonb_build_object('title', left(title, 200), 'body', nullif(body, ''));
END $$;

-- The builder's read: recipes plus the catalogues the builder needs (registers and their writable fields, states, link triggers, PM
-- schedules, Matrix roles, groups). System Admin only.
CREATE OR REPLACE FUNCTION public.automation_recipes_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'register_key', r.register_key, 'trigger_event', r.trigger_event,
        'trigger_field', r.trigger_field, 'trigger_value', r.trigger_value, 'schedule_every_hours', r.schedule_every_hours,
        'trigger_days', r.trigger_days, 'trigger_direction', r.trigger_direction, 'trigger_conditions', r.trigger_conditions,
        'trigger_filter', r.trigger_filter,
        'actions', r.actions, 'enabled', r.enabled, 'rev', r.rev, 'runs', (SELECT count(*) FROM public.automation_runs x WHERE x.recipe_id = r.id),
        'last_fired', (SELECT max(x.created_at) FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.status = 'fired'))
        ORDER BY r.register_key, r.name), '[]'::jsonb) FROM public.automation_recipes r),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
        'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type, 'derived', f.derived,
            'options', f.options) ORDER BY f.code), '[]'::jsonb)
                    FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active))
        ORDER BY d.register_key), '[]'::jsonb) FROM public.register_definitions d WHERE d.enabled),
    'states', '["entry", "in_review", "in_approval", "approved", "voided"]'::jsonb,
    'executed_now', '["assign", "set_field", "notify", "propose_link_copy", "create_pm_draft", "comment"]'::jsonb,
    'phase_2', '["set_status", "create_task", "create_record", "webhook"]'::jsonb,
    'link_triggers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'register_key', t.register_key, 'field_code', t.field_code,
        'target_register', k.target_register, 'source_field', t.source_field, 'target_field', t.target_field, 'enabled', t.enabled)
        ORDER BY t.register_key, t.field_code, t.target_field), '[]'::jsonb)
      FROM public.link_triggers t JOIN public.register_links k ON k.register_key = t.register_key AND k.field_code = t.field_code),
    'pm_schedules', (SELECT coalesce((SELECT s.value -> 'schedules' FROM public.settings s WHERE s.key = 'pm.schedules'), '[]'::jsonb)),
    'matrix_roles', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name_en', r.name_en) ORDER BY r.code), '[]'::jsonb) FROM public.roles r),
    'groups', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) ORDER BY g.name), '[]'::jsonb) FROM public.groups g WHERE g.is_active));
END $$;

-- The save door: insert or update one recipe. System Admin, reason, audit, rev bump on update.
CREATE OR REPLACE FUNCTION public.automation_recipe_save(p_id uuid, p_recipe jsonb, p_reason text, p_enabled boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb; cur public.automation_recipes%ROWTYPE; before jsonb; after jsonb; rid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  errs := public.automation_recipe_check(p_recipe);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.automation_recipes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such recipe.')); END IF;
    SELECT to_jsonb(cur) - 'created_at' - 'updated_at' INTO before;
    UPDATE public.automation_recipes SET name = btrim(p_recipe ->> 'name'), register_key = p_recipe ->> 'register_key',
      trigger_event = p_recipe ->> 'trigger_event', trigger_field = nullif(p_recipe ->> 'trigger_field', ''), trigger_value = nullif(p_recipe ->> 'trigger_value', ''),
      schedule_every_hours = CASE WHEN jsonb_typeof(p_recipe -> 'schedule_every_hours') = 'number' THEN (p_recipe ->> 'schedule_every_hours')::int END,
      trigger_days = CASE WHEN jsonb_typeof(p_recipe -> 'trigger_days') = 'number' THEN (p_recipe ->> 'trigger_days')::int END,
      trigger_direction = nullif(p_recipe ->> 'trigger_direction', ''),
      trigger_conditions = CASE WHEN p_recipe -> 'trigger_conditions' IS NULL OR p_recipe -> 'trigger_conditions' = 'null'::jsonb THEN NULL ELSE p_recipe -> 'trigger_conditions' END,
      trigger_filter = coalesce(p_recipe -> 'trigger_filter', '{}'::jsonb), actions = p_recipe -> 'actions',
      enabled = coalesce(p_enabled, cur.enabled), rev = cur.rev + 1, updated_at = now() WHERE id = p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_recipes x WHERE x.id = p_id;
    PERFORM public.log_audit_write('automation_recipe_update', 'automation_recipe', p_id::text, before, after, btrim(p_reason));
    rid := p_id;
  ELSE
    INSERT INTO public.automation_recipes (name, register_key, trigger_event, trigger_field, trigger_value, schedule_every_hours, trigger_days, trigger_direction, trigger_conditions, trigger_filter, actions, enabled, created_by)
    VALUES (btrim(p_recipe ->> 'name'), p_recipe ->> 'register_key', p_recipe ->> 'trigger_event', nullif(p_recipe ->> 'trigger_field', ''),
      nullif(p_recipe ->> 'trigger_value', ''),
      CASE WHEN jsonb_typeof(p_recipe -> 'schedule_every_hours') = 'number' THEN (p_recipe ->> 'schedule_every_hours')::int END,
      CASE WHEN jsonb_typeof(p_recipe -> 'trigger_days') = 'number' THEN (p_recipe ->> 'trigger_days')::int END,
      nullif(p_recipe ->> 'trigger_direction', ''),
      CASE WHEN p_recipe -> 'trigger_conditions' IS NULL OR p_recipe -> 'trigger_conditions' = 'null'::jsonb THEN NULL ELSE p_recipe -> 'trigger_conditions' END,
      coalesce(p_recipe -> 'trigger_filter', '{}'::jsonb), p_recipe -> 'actions', coalesce(p_enabled, false), public.app_actor())
    RETURNING id INTO rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_recipes x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_recipe_create', 'automation_recipe', rid::text, NULL, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', rid);
END $$;

-- The dry run: what a recipe would fire on now. Writes nothing.
CREATE OR REPLACE FUNCTION public.automation_recipe_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_recipes%ROWTYPE; total int; matching int; sample jsonb; wk date; missing int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO r FROM public.automation_recipes WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such recipe.')); END IF;
  SELECT count(*) INTO total FROM public.register_records x WHERE x.register_key = r.register_key AND x.is_current AND x.state <> 'voided';
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'code', q.data ->> 'code') ORDER BY q.created_at DESC), '[]'::jsonb) INTO sample
    FROM (SELECT x.id, x.data, x.created_at FROM public.register_records x WHERE x.register_key = r.register_key AND x.is_current AND x.state <> 'voided' ORDER BY x.created_at DESC LIMIT 5) q;
  IF r.trigger_event IN ('scheduled', 'date_reached', 'record_idle') THEN
    SELECT count(*) INTO matching FROM public.register_records x
      WHERE x.register_key = r.register_key AND x.is_current AND x.state <> 'voided' AND public.automation_recipe_matches(r, x);
  ELSE
    matching := total;
  END IF;
  missing := 0;
  IF r.trigger_event = 'weekly_status_missing' THEN
    wk := public.cal_today() - extract(dow FROM public.cal_today())::int;
    SELECT count(*) INTO missing FROM public.regions rg
      WHERE NOT EXISTS (SELECT 1 FROM public.status_updates s WHERE s.scope = 'region' AND s.region_id = rg.id AND s.week_start = wk);
  END IF;
  RETURN jsonb_build_object('dry_run', true, 'recipe', r.name, 'register_key', r.register_key, 'trigger_event', r.trigger_event,
    'trigger_days', r.trigger_days, 'trigger_direction', r.trigger_direction,
    'current_records', total, 'matching_records', matching, 'regions_missing', missing, 'sample', sample,
    'executed_now', (SELECT coalesce(jsonb_agg(DISTINCT a ->> 'kind'), '[]'::jsonb) FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' IN ('assign', 'set_field', 'notify', 'propose_link_copy', 'create_pm_draft', 'comment')),
    'phase_2', (SELECT coalesce(jsonb_agg(DISTINCT a ->> 'kind'), '[]'::jsonb) FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' NOT IN ('assign', 'set_field', 'notify', 'propose_link_copy', 'create_pm_draft', 'comment')));
END $$;

-- One notify action: the recipients of a recipe action. entry_holders = the Matrix entry holders of the record's register+region
-- (same source as the link-trigger proposals); ball_in_court = whoever holds the record now; system_admin = the System Admins group;
-- matrix_role = the active users whose current assignment holds that Matrix role in the region; group = the members of an active group.
-- (8038: the signature changes from (recipe, record, action) to (register, region, holder, action); the old form is dropped.)
DROP FUNCTION IF EXISTS public.automation_notify_targets(public.automation_recipes, public.register_records, jsonb);
CREATE OR REPLACE FUNCTION public.automation_notify_targets(p_register_key text, p_region_id integer, p_ball_in_court uuid, p_action jsonb) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE tgt jsonb := p_action -> 'target'; out uuid[] := ARRAY[]::uuid[];
BEGIN
  IF tgt = '"entry_holders"'::jsonb THEN
    SELECT array_agg(DISTINCT e.user_id) INTO out FROM public.reg_entry_holders(p_register_key, p_region_id) e;
  ELSIF tgt = '"ball_in_court"'::jsonb THEN
    IF p_ball_in_court IS NOT NULL THEN out := ARRAY[p_ball_in_court]; END IF;
  ELSIF tgt = '"system_admin"'::jsonb THEN
    SELECT array_agg(DISTINCT u.user_id) INTO out FROM public.notif_admin_users() u;
  ELSIF jsonb_typeof(tgt) = 'object' AND tgt ? 'user_id' THEN
    out := ARRAY[(tgt ->> 'user_id')::uuid];
  ELSIF jsonb_typeof(tgt) = 'object' AND tgt ? 'matrix_role' THEN
    SELECT array_agg(DISTINCT a.user_id) INTO out
      FROM public.user_role_assignments a
      JOIN public.roles r ON r.id = a.role_id AND r.code = tgt ->> 'matrix_role'
      JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (p_region_id IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region_id));
  ELSIF jsonb_typeof(tgt) = 'object' AND tgt ? 'group' THEN
    SELECT array_agg(DISTINCT gm.user_id) INTO out
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.is_active
      JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE gm.group_id = (tgt ->> 'group')::uuid;
  END IF;
  RETURN coalesce(out, ARRAY[]::uuid[]);
END $$;

-- Apply the executable actions of one recipe to one record. NEW is the row being saved (trigger) or the row the runner already holds.
-- Returns the (possibly changed) record plus, in p_applied / p_skipped, what ran. Mutations only while entry/in_review. p_runner is true
-- only inside automation_recipes_run(): the PM-draft action executes there and nowhere else.
-- (8038: the old two-argument form is dropped; the new form adds the runner flag.)
DROP FUNCTION IF EXISTS public.automation_apply_actions(public.automation_recipes, public.register_records);
CREATE OR REPLACE FUNCTION public.automation_apply_actions(p_recipe public.automation_recipes, p_record public.register_records, p_runner boolean DEFAULT false,
  OUT o_record public.register_records, OUT o_applied jsonb, OUT o_skipped jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a jsonb; applied jsonb := '[]'::jsonb; skipped jsonb := '[]'::jsonb; u uuid; mk text; mutable boolean;
  rendered jsonb; loc text; kind text; pend record; sched jsonb; nxt date; step interval; cur jsonb; out jsonb := '[]'::jsonb;
  e jsonb; new_id uuid; n int; lt_id uuid; prop_id uuid;
BEGIN
  -- grant-gate: internal. Not granted to pmis_app or PUBLIC; only automation_recipe_fire() (row trigger, checks the editor) and automation_recipes_run() (signed job context) call it, so there is no caller to check here.
  -- In-DB proof as well (tighten only): a trigger context (the row trigger) or the signed job context; a plain call from a session is refused.
  IF pg_trigger_depth() = 0 AND NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT DISTINCT FROM 'automation_recipes') AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'automation_apply_actions: trigger or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  o_record := p_record;
  mutable := p_record.state IN ('entry', 'in_review');
  SELECT d.module_key INTO mk FROM public.register_definitions d WHERE d.register_key = p_record.register_key;
  FOR a IN SELECT value FROM jsonb_array_elements(p_recipe.actions) LOOP
    IF a ->> 'kind' = 'assign' THEN
      IF NOT mutable THEN skipped := skipped || jsonb_build_object('kind', 'assign', 'reason', 'record_not_mutable');
      ELSIF o_record.ball_in_court_user_id IS DISTINCT FROM (a ->> 'user_id')::uuid THEN
        o_record.ball_in_court_user_id := (a ->> 'user_id')::uuid;
        applied := applied || jsonb_build_object('kind', 'assign');
      END IF;
    ELSIF a ->> 'kind' = 'set_field' THEN
      IF NOT mutable THEN skipped := skipped || jsonb_build_object('kind', 'set_field', 'reason', 'record_not_mutable');
      ELSIF (o_record.data ->> (a ->> 'field')) IS DISTINCT FROM (a ->> 'value') THEN
        o_record.data := jsonb_set(o_record.data, ARRAY[a ->> 'field'], to_jsonb(a ->> 'value'), true);
        applied := applied || jsonb_build_object('kind', 'set_field', 'field', a ->> 'field');
      END IF;
    ELSIF a ->> 'kind' = 'notify' THEN
      kind := CASE WHEN coalesce((a ->> 'email')::boolean, false) THEN 'automation_mail' ELSE 'automation' END;
      FOREACH u IN ARRAY public.automation_notify_targets(o_record.register_key, o_record.region_id, o_record.ball_in_court_user_id, a) LOOP
        SELECT ux.locale INTO loc FROM public.users ux WHERE ux.id = u;
        rendered := public.automation_render_notify(a, o_record, p_recipe, coalesce(loc, 'en'));
        IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = u AND n.kind IN ('automation', 'automation_mail')
                         AND n.link = '/registers/' || p_record.register_key || '/records/' || p_record.id
                         AND n.read_at IS NULL AND n.created_at > now() - interval '1 hour' AND n.title = (rendered ->> 'title')) THEN
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key, region_id)
          VALUES (u, 'in_app', kind, (rendered ->> 'title'), nullif(rendered ->> 'body', ''), '/registers/' || p_record.register_key || '/records/' || p_record.id, mk, p_record.region_id);
          applied := applied || jsonb_build_object('kind', 'notify', 'user_id', u::text);
        END IF;
      END LOOP;
    ELSIF a ->> 'kind' = 'comment' THEN
      IF p_recipe.created_by IS NULL THEN
        skipped := skipped || jsonb_build_object('kind', 'comment', 'reason', 'no_author');
      ELSIF p_record.region_id IS NULL THEN
        skipped := skipped || jsonb_build_object('kind', 'comment', 'reason', 'no_region');
      ELSIF EXISTS (SELECT 1 FROM public.comments c WHERE c.entity_type = 'register_record' AND c.entity_id = p_record.entity_id
                      AND c.author_id = p_recipe.created_by AND c.body = a ->> 'text' AND c.created_at > now() - interval '1 hour') THEN
        skipped := skipped || jsonb_build_object('kind', 'comment', 'reason', 'duplicate');
      ELSE
        INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
        VALUES (p_record.region_id, 'register_record', p_record.entity_id, p_recipe.created_by, a ->> 'text') RETURNING id INTO prop_id;
        applied := applied || jsonb_build_object('kind', 'comment', 'comment_id', prop_id::text);
      END IF;
    ELSIF a ->> 'kind' = 'propose_link_copy' THEN
      lt_id := (a ->> 'link_trigger_id')::uuid;
      IF p_record.state <> 'approved' THEN
        skipped := skipped || jsonb_build_object('kind', 'propose_link_copy', 'reason', 'source_not_approved');
      ELSE
        n := 0;
        FOR pend IN SELECT * FROM public.link_trigger_pending(lt_id) WHERE source_record = p_record.id LOOP
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
          VALUES (lt_id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register, pend.target_field, pend.before_value, pend.after_value)
          ON CONFLICT (trigger_id, source_record) DO NOTHING;
          IF FOUND THEN
            n := n + 1;
            FOR u IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(pend.target_register, pend.target_region) e LOOP
              IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = u AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                               AND x.title = 'Proposed update from a linked record') THEN
                INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
                VALUES (u, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                        'A linked record changed. Review the proposed new version of ' || coalesce(pend.target_code, pend.target_register) || ' (' || pend.target_field || ').', '/link-proposals',
                        (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = pend.target_register));
              END IF;
            END LOOP;
          END IF;
        END LOOP;
        IF n > 0 THEN applied := applied || jsonb_build_object('kind', 'propose_link_copy', 'proposals', n);
        ELSE skipped := skipped || jsonb_build_object('kind', 'propose_link_copy', 'reason', 'no_pending'); END IF;
      END IF;
    ELSIF a ->> 'kind' = 'create_pm_draft' THEN
      IF NOT p_runner THEN
        skipped := skipped || jsonb_build_object('kind', 'create_pm_draft', 'reason', 'job_only');
      ELSE
        SELECT s.value INTO sched FROM jsonb_array_elements(coalesce((SELECT value -> 'schedules' FROM public.settings WHERE key = 'pm.schedules'), '[]'::jsonb)) s
          WHERE s.value ->> 'id' = a ->> 'schedule_id' LIMIT 1;
        IF sched IS NULL THEN
          skipped := skipped || jsonb_build_object('kind', 'create_pm_draft', 'reason', 'schedule_missing');
        ELSE
          BEGIN
            INSERT INTO public.register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, source, record_type)
            VALUES (gen_random_uuid(), 1, sched ->> 'register_key', nullif(sched ->> 'site_id', '')::uuid, p_record.region_id, 'entry', true,
                    coalesce(sched -> 'data', '{}'::jsonb), 'automation', nullif(sched ->> 'record_type', '')) RETURNING id INTO new_id;
            PERFORM 1 FROM public.settings WHERE key = 'pm.schedules' FOR UPDATE;
            cur := public.pm_schedules_json();
            step := CASE sched ->> 'unit' WHEN 'week' THEN make_interval(weeks => (sched ->> 'every')::int) ELSE make_interval(months => (sched ->> 'every')::int) END;
            nxt := (sched ->> 'next_due')::date;
            WHILE nxt <= public.cal_today() LOOP nxt := (nxt + step)::date; END LOOP;
            FOR e IN SELECT x FROM jsonb_array_elements(cur -> 'schedules') x LOOP
              IF e ->> 'id' = a ->> 'schedule_id' THEN
                e := e || jsonb_build_object('next_due', nxt, 'last_generated_at', now(), 'last_record_id', new_id);
              END IF;
              out := out || e;
            END LOOP;
            UPDATE public.settings SET value = jsonb_build_object('version', (cur ->> 'version')::int + 1, 'schedules', out),
              updated_by = p_recipe.created_by, updated_at = now() WHERE key = 'pm.schedules';
            PERFORM public.log_audit_write('pm_schedule_generated', 'setting', 'pm.schedules', cur - 'catalogue' - 'updated_at' - 'updated_by' - 'today',
              public.pm_schedules_json() - 'catalogue' - 'updated_at' - 'updated_by' - 'today', 'draft ' || new_id::text);
            applied := applied || jsonb_build_object('kind', 'create_pm_draft', 'schedule_id', a ->> 'schedule_id', 'record_id', new_id::text);
          EXCEPTION WHEN others THEN
            skipped := skipped || jsonb_build_object('kind', 'create_pm_draft', 'reason', 'failed', 'detail', left(SQLERRM, 200));
          END;
        END IF;
      END IF;
    ELSE
      skipped := skipped || jsonb_build_object('kind', a ->> 'kind', 'reason', 'phase_2');
    END IF;
  END LOOP;
  o_applied := applied; o_skipped := skipped;
END $$;

-- The synchronous engine: one row trigger, early in the order (a_ sorts before b_register_links and register_records_computed, so a
-- set_field/assign is still seen by the link check, the computed fields and the validation of the same save).
CREATE OR REPLACE FUNCTION public.automation_recipe_fire() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_recipes%ROWTYPE; events text[] := ARRAY[]::text[]; changed text[] := ARRAY[]::text[];
  ev text; applied jsonb; skipped jsonb; rec public.register_records%ROWTYPE; k text; aa record;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  -- The runner flag only bypasses the trigger inside the signed job context (a plain session GUC alone no longer does; a superuser session is the same exception the runner itself allows).
  IF coalesce(current_setting('app.automation_runner', true), '') = '1' AND ((public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = 'automation_recipes') OR coalesce(current_setting('is_superuser', true), 'off') = 'on') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.data IS NOT DISTINCT FROM NEW.data AND OLD.state IS NOT DISTINCT FROM NEW.state THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN events := ARRAY['record_created'];
  ELSE
    IF OLD.state IS DISTINCT FROM NEW.state THEN events := array_append(events, 'status_entered'); END IF;
    IF OLD.data IS DISTINCT FROM NEW.data THEN
      events := array_append(events, 'record_updated');
      SELECT array_agg(k) INTO changed FROM (
        SELECT k FROM jsonb_object_keys(NEW.data) k WHERE (OLD.data ->> k) IS DISTINCT FROM (NEW.data ->> k)
        UNION SELECT k FROM jsonb_object_keys(OLD.data) k WHERE NOT (NEW.data ? k)) x;
      IF coalesce(array_length(changed, 1), 0) > 0 THEN events := array_append(events, 'field_changed'); END IF;
    END IF;
  END IF;
  IF events = ARRAY[]::text[] THEN RETURN NEW; END IF;
  FOR r IN SELECT * FROM public.automation_recipes WHERE register_key = NEW.register_key AND enabled AND trigger_event NOT IN ('scheduled', 'date_reached', 'record_idle', 'weekly_status_missing') ORDER BY name, id LOOP
    IF NOT (r.trigger_event = ANY (events)) THEN CONTINUE; END IF;
    IF r.trigger_event = 'field_changed' AND NOT (r.trigger_field = ANY (changed)) THEN CONTINUE; END IF;
    IF r.trigger_event = 'status_entered' AND r.trigger_value IS DISTINCT FROM NEW.state THEN CONTINUE; END IF;
    IF NOT public.automation_condition_matches(r.trigger_conditions, NEW) THEN CONTINUE; END IF;
    SELECT * INTO aa FROM public.automation_apply_actions(r, NEW) aa;
    rec := aa.o_record; applied := aa.o_applied; skipped := aa.o_skipped;
    NEW := rec;
    INSERT INTO public.automation_runs (recipe_id, record_id, event, status, detail)
    VALUES (r.id, NEW.id, r.trigger_event, CASE WHEN jsonb_array_length(applied) > 0 THEN 'fired' ELSE 'skipped' END,
            jsonb_build_object('applied', applied, 'skipped', skipped));
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_automation_recipes ON public.register_records;
CREATE TRIGGER a_automation_recipes BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.automation_recipe_fire();

-- The job: scheduled recipes whose interval has passed, plus the daily kinds (date_reached, record_idle once per recipe per day, and
-- weekly_status_missing once per recipe per day per region). The runner flag stops the row trigger re-firing on the updates the runner makes.
-- A matching record gets assign/set_field/notify/propose_link_copy/comment on entry/in_review rows (notify and comment on any state), plus
-- create_record and create_pm_draft (a new entry-state record, which then goes through the normal validation triggers). Returns the actions applied.
CREATE OR REPLACE FUNCTION public.automation_recipes_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_recipes%ROWTYPE; rec public.register_records%ROWTYPE; total int := 0; applied jsonb; skipped jsonb;
  out_rec public.register_records%ROWTYPE; a jsonb; n int := 0; today date := public.cal_today();
  wk date := today - extract(dow FROM today)::int; rg record; u uuid; rendered jsonb; loc text; kind text; mk text; wtitle text; wbody text; aa record;
BEGIN
  -- grant-gate: job runner only. The caller must carry the signed job context (via = job, job_name = automation_recipes, set by JobRunsService) or be a superuser session.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_recipes' THEN
    IF coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN RAISE EXCEPTION 'automation_recipes_run: job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  PERFORM set_config('app.automation_runner', '1', true);
  FOR r IN SELECT * FROM public.automation_recipes WHERE enabled AND trigger_event = 'scheduled'
           AND (last_run_at IS NULL OR now() >= last_run_at + make_interval(hours => schedule_every_hours)) ORDER BY name, id LOOP
    n := 0;
    FOR rec IN SELECT * FROM public.register_records WHERE register_key = r.register_key AND is_current AND state <> 'voided' ORDER BY created_at LOOP
      IF NOT public.automation_recipe_matches(r, rec) THEN CONTINUE; END IF;
      -- Lock the row and re-read it: the loop snapshot may be stale (a user may have saved or approved the record meanwhile).
      SELECT * INTO rec FROM public.register_records WHERE id = rec.id AND is_current AND state <> 'voided' FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF NOT public.automation_recipe_matches(r, rec) THEN CONTINUE; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' = 'create_record') THEN
        FOR a IN SELECT value FROM jsonb_array_elements(r.actions) WHERE value ->> 'kind' = 'create_record' LOOP
          INSERT INTO public.register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, source)
          VALUES (gen_random_uuid(), 1, a ->> 'register_key', rec.site_id, rec.region_id, 'entry', true,
                  coalesce(a -> 'field_values', '{}'::jsonb), 'automation');
          n := n + 1;
        END LOOP;
      END IF;
      IF rec.state IN ('entry', 'in_review') OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' IN ('notify', 'comment', 'propose_link_copy', 'create_pm_draft')) THEN
        SELECT * INTO aa FROM public.automation_apply_actions(r, rec, true) aa;
        out_rec := aa.o_record; applied := aa.o_applied; skipped := aa.o_skipped;
        IF out_rec.data IS DISTINCT FROM rec.data OR out_rec.ball_in_court_user_id IS DISTINCT FROM rec.ball_in_court_user_id THEN
          UPDATE public.register_records SET data = out_rec.data, ball_in_court_user_id = out_rec.ball_in_court_user_id WHERE id = rec.id AND is_current AND state IN ('entry', 'in_review');
        END IF;
        IF jsonb_array_length(applied) > 0 THEN
          n := n + jsonb_array_length(applied);
          INSERT INTO public.automation_runs (recipe_id, record_id, event, status, detail)
          VALUES (r.id, rec.id, 'scheduled', 'fired', jsonb_build_object('applied', applied, 'skipped', skipped));
        END IF;
      END IF;
    END LOOP;
    UPDATE public.automation_recipes SET last_run_at = now() WHERE id = r.id;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('automation_recipe_run', 'automation_recipe', r.id::text, jsonb_build_object('register', r.register_key, 'actions', n),
              'Scheduled run of an automation recipe', 'job', 'automation_recipes');
      total := total + n;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM public.automation_recipes WHERE enabled AND trigger_event IN ('date_reached', 'record_idle')
           AND (last_run_at IS NULL OR last_run_at::date < today) ORDER BY name, id LOOP
    n := 0;
    FOR rec IN SELECT * FROM public.register_records WHERE register_key = r.register_key AND is_current AND state <> 'voided' ORDER BY created_at LOOP
      IF NOT public.automation_recipe_matches(r, rec) THEN CONTINUE; END IF;
      -- Lock the row and re-read it: the loop snapshot may be stale (a user may have saved or approved the record meanwhile).
      SELECT * INTO rec FROM public.register_records WHERE id = rec.id AND is_current AND state <> 'voided' FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF NOT public.automation_recipe_matches(r, rec) THEN CONTINUE; END IF;
      IF EXISTS (SELECT 1 FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.record_id = rec.id AND x.event = r.trigger_event
                  AND x.created_at >= today AND x.created_at < today + 1) THEN CONTINUE; END IF;
      IF rec.state IN ('entry', 'in_review') OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' IN ('notify', 'comment', 'propose_link_copy', 'create_pm_draft')) THEN
        SELECT * INTO aa FROM public.automation_apply_actions(r, rec, true) aa;
        out_rec := aa.o_record; applied := aa.o_applied; skipped := aa.o_skipped;
        IF out_rec.data IS DISTINCT FROM rec.data OR out_rec.ball_in_court_user_id IS DISTINCT FROM rec.ball_in_court_user_id THEN
          UPDATE public.register_records SET data = out_rec.data, ball_in_court_user_id = out_rec.ball_in_court_user_id WHERE id = rec.id AND is_current AND state IN ('entry', 'in_review');
        END IF;
        INSERT INTO public.automation_runs (recipe_id, record_id, event, status, detail)
        VALUES (r.id, rec.id, r.trigger_event, CASE WHEN jsonb_array_length(applied) > 0 THEN 'fired' ELSE 'skipped' END,
                jsonb_build_object('applied', applied, 'skipped', skipped));
        IF jsonb_array_length(applied) > 0 THEN n := n + jsonb_array_length(applied); END IF;
      END IF;
    END LOOP;
    UPDATE public.automation_recipes SET last_run_at = now() WHERE id = r.id;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('automation_recipe_run', 'automation_recipe', r.id::text, jsonb_build_object('register', r.register_key, 'actions', n),
              'Daily run of an automation recipe', 'job', 'automation_recipes');
      total := total + n;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM public.automation_recipes WHERE enabled AND trigger_event = 'weekly_status_missing'
           AND (last_run_at IS NULL OR last_run_at::date < today) ORDER BY name, id LOOP
    n := 0;
    SELECT d.module_key INTO mk FROM public.register_definitions d WHERE d.register_key = r.register_key;
    FOR rg IN SELECT rg2.id, rg2.name_en, rg2.name_ar FROM public.regions rg2
              WHERE NOT EXISTS (SELECT 1 FROM public.status_updates s WHERE s.scope = 'region' AND s.region_id = rg2.id AND s.week_start = wk)
              ORDER BY rg2.id LOOP
      IF EXISTS (SELECT 1 FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.record_id IS NULL AND x.event = 'weekly_status_missing'
                  AND x.created_at >= today AND x.created_at < today + 1 AND x.detail ->> 'region_id' = rg.id::text) THEN CONTINUE; END IF;
      applied := '[]'::jsonb; skipped := '[]'::jsonb;
      FOR a IN SELECT value FROM jsonb_array_elements(r.actions) LOOP
        IF a ->> 'kind' <> 'notify' THEN skipped := skipped || jsonb_build_object('kind', a ->> 'kind', 'reason', 'needs_record'); CONTINUE; END IF;
        kind := CASE WHEN coalesce((a ->> 'email')::boolean, false) THEN 'automation_mail' ELSE 'automation' END;
        FOREACH u IN ARRAY public.automation_notify_targets(r.register_key, rg.id, NULL, a) LOOP
          SELECT ux.locale INTO loc FROM public.users ux WHERE ux.id = u;
          loc := CASE WHEN loc = 'ar' THEN 'ar' ELSE 'en' END;
          wtitle := coalesce(nullif(a ->> ('title_' || loc), ''), nullif(a ->> 'title', ''), nullif(a ->> 'title_en', ''), nullif(a ->> 'title_ar', ''));
          wbody := coalesce(nullif(a ->> ('body_' || loc), ''), nullif(a ->> 'body', ''), nullif(a ->> 'body_en', ''), nullif(a ->> 'body_ar', ''));
          wtitle := replace(replace(replace(coalesce(wtitle, ''), '{{region}}', CASE WHEN loc = 'ar' THEN coalesce(rg.name_ar, rg.name_en) ELSE rg.name_en END), '{{week}}', wk::text), '{{register}}', r.register_key);
          wbody := replace(replace(replace(coalesce(wbody, ''), '{{region}}', CASE WHEN loc = 'ar' THEN coalesce(rg.name_ar, rg.name_en) ELSE rg.name_en END), '{{week}}', wk::text), '{{register}}', r.register_key);
          rendered := jsonb_build_object('title', left(wtitle, 200), 'body', nullif(wbody, ''));
          IF NOT EXISTS (SELECT 1 FROM public.notifications n2 WHERE n2.user_id = u AND n2.kind IN ('automation', 'automation_mail')
                           AND n2.link = '/status-updates' AND n2.read_at IS NULL AND n2.created_at > now() - interval '1 hour' AND n2.title = (rendered ->> 'title')) THEN
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key, region_id)
            VALUES (u, 'in_app', kind, (rendered ->> 'title'), nullif(rendered ->> 'body', ''), '/status-updates', mk, rg.id);
            applied := applied || jsonb_build_object('kind', 'notify', 'user_id', u::text, 'region_id', rg.id);
          END IF;
        END LOOP;
      END LOOP;
      INSERT INTO public.automation_runs (recipe_id, record_id, event, status, detail)
      VALUES (r.id, NULL, 'weekly_status_missing', CASE WHEN jsonb_array_length(applied) > 0 THEN 'fired' ELSE 'skipped' END,
              jsonb_build_object('region_id', rg.id, 'applied', applied, 'skipped', skipped));
      IF jsonb_array_length(applied) > 0 THEN n := n + jsonb_array_length(applied); END IF;
    END LOOP;
    UPDATE public.automation_recipes SET last_run_at = now() WHERE id = r.id;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('automation_recipe_run', 'automation_recipe', r.id::text, jsonb_build_object('register', r.register_key, 'actions', n),
              'Daily run of an automation recipe', 'job', 'automation_recipes');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

-- The recipes and runs that touched one record (per-record Automations tab). No admin check: the API verifies first that the caller can
-- read the record (registers rowFor); this door only reads what that record's runs already say.
CREATE OR REPLACE FUNCTION public.automation_record_json(p_register text, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'automation_record_json: signed-in user required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records x WHERE x.id = p_record AND x.register_key = p_register;
  -- A record outside the caller's regions answers as not found (the definer owner would otherwise read across regions).
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  RETURN jsonb_build_object(
    'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'trigger_event', r.trigger_event,
        'trigger_field', r.trigger_field, 'trigger_value', r.trigger_value, 'trigger_days', r.trigger_days,
        'enabled', r.enabled, 'runs', (SELECT count(*) FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.record_id = p_record),
        'last_fired', (SELECT max(x.created_at) FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.record_id = p_record AND x.status = 'fired'))
        ORDER BY r.name), '[]'::jsonb) FROM public.automation_recipes r WHERE r.register_key = p_register),
    'runs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'recipe_id', x.recipe_id,
        'recipe_name', (SELECT r.name FROM public.automation_recipes r WHERE r.id = x.recipe_id),
        'event', x.event, 'status', x.status, 'detail', x.detail, 'created_at', x.created_at)
        ORDER BY x.created_at DESC, x.id), '[]'::jsonb)
      FROM (SELECT * FROM public.automation_runs WHERE record_id = p_record ORDER BY created_at DESC LIMIT 50) x));
END $$;

-- The unified Automations list: recipes + alert rules + link triggers, read through their own doors. System Admin only.
CREATE OR REPLACE FUNCTION public.automation_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'register_key', r.register_key,
        'trigger_event', r.trigger_event, 'enabled', r.enabled, 'runs', (SELECT count(*) FROM public.automation_runs x WHERE x.recipe_id = r.id),
        'last_fired', (SELECT max(x.created_at) FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.status = 'fired'))
        ORDER BY r.register_key, r.name), '[]'::jsonb) FROM public.automation_recipes r),
    'alert_rules', public.alert_rules_json(),
    'link_triggers', (SELECT t -> 'triggers' FROM (SELECT public.link_triggers_json() AS t) q));
END $$;

-- The mail kind of recipe notifications (1070 pattern): an admin who lists 'automation_mail' in mail.notification_kinds gets the
-- email=true notifications mailed as well (mail_on_notification does the sending); 'automation' stays in-app only.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''automation_mail''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''automation_mail''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.automation_recipes OWNER TO pmis_definer;
ALTER TABLE public.automation_runs OWNER TO pmis_definer;
GRANT SELECT ON public.link_triggers, public.link_trigger_proposals, public.roles, public.groups, public.group_members,
  public.user_role_assignments, public.user_role_assignment_regions, public.user_role_assignment_modules,
  public.regions, public.status_updates, public.settings, public.register_links TO pmis_definer;
GRANT SELECT, INSERT ON public.link_trigger_proposals, public.comments TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
GRANT INSERT ON public.audit_log TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.automation_condition_ops(text) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_condition_type(text, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_condition_check(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_condition_one(jsonb, public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_condition_matches(jsonb, public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_check(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_matches(public.automation_recipes, public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_render_notify(jsonb, public.register_records, public.automation_recipes, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipes_json() OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_save(uuid, jsonb, text, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_notify_targets(text, integer, uuid, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_apply_actions(public.automation_recipes, public.register_records, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_fire() OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipes_run() OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_record_json(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_overview_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.automation_condition_ops(text), public.automation_condition_type(text, text),
    public.automation_condition_check(jsonb, text, integer), public.automation_condition_one(jsonb, public.register_records),
    public.automation_condition_matches(jsonb, public.register_records), public.automation_recipe_check(jsonb),
    public.automation_recipe_matches(public.automation_recipes, public.register_records),
    public.automation_render_notify(jsonb, public.register_records, public.automation_recipes, text),
    public.automation_recipes_json(), public.automation_recipe_save(uuid, jsonb, text, boolean),
    public.automation_recipe_preview(uuid), public.automation_notify_targets(text, integer, uuid, jsonb),
    public.automation_apply_actions(public.automation_recipes, public.register_records, boolean),
    public.automation_recipe_fire(), public.automation_recipes_run(),
    public.automation_record_json(text, uuid), public.automation_overview_json() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.automation_condition_ops(text), public.automation_condition_type(text, text),
    public.automation_condition_check(jsonb, text, integer), public.automation_condition_one(jsonb, public.register_records),
    public.automation_condition_matches(jsonb, public.register_records), public.automation_recipe_check(jsonb),
    public.automation_recipe_matches(public.automation_recipes, public.register_records),
    public.automation_render_notify(jsonb, public.register_records, public.automation_recipes, text),
    public.automation_recipes_json(), public.automation_recipe_save(uuid, jsonb, text, boolean),
    public.automation_recipe_preview(uuid), public.automation_notify_targets(text, integer, uuid, jsonb),
    public.automation_apply_actions(public.automation_recipes, public.register_records, boolean),
    public.automation_recipe_fire(), public.automation_recipes_run(),
    public.automation_record_json(text, uuid), public.automation_overview_json() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.automation_recipes_json(), public.automation_recipe_save(uuid, jsonb, text, boolean),
      public.automation_recipe_preview(uuid), public.automation_recipe_runs_json(uuid),
      public.automation_record_json(text, uuid), public.automation_overview_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.automation_recipes_run() TO pmis_app;   -- guarded in the body: signed job context only
  END IF;
END $$;

-- The daily runner tick, OFF by default (an admin switches it on in the scheduler registry).
INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('automation_recipes', 'Automation recipes runner', 'مشغّل وصفات الأتمتة', 'daily', false)
ON CONFLICT (code) DO NOTHING;
