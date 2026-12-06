-- 4125_derived_dates_trigger: T-3 (automatic-derivation mandate, joint review 2026-12-05). The derived dates of item 14 (migration 1531)
-- are computed by the server, not only in the open form: a Warranty / DLP End Date (start + months) and a Tools & Equipment Next Due
-- Date (last checked + the interval) are filled on EVERY write path (form, import, master-import, API token, bulk / range edit, Excel
-- paste), so the calendar feed (1444), the expiry radar and the dlp_ending alert see them no matter how the record arrived.
-- Mirror: db/sql/4125_derived_dates_trigger.sql (kept byte-identical).
--
-- Same rule as the client helper (apps/web/src/lib/derivedDates.ts, kept untouched for the live preview):
--   * gated by the same ui.features.derived_dates flags (1531), both OFF by default, so the rule is inert until switched on;
--   * a derived value fills only an empty target or one that still holds the value derived from the previous inputs; a typed date
--     always wins ("previously derived" = the stored target equals the derivation of the OLD row's inputs, no marker stored);
--   * whole months, clamped to the target month's last day (31 Jan + 1 month = 28 or 29 Feb), as the client does.
--
-- No new trigger: the register save trigger budget (docs/ops/trigger-budget.json, cap 49) is full, and the cap is never raised, so the
-- rule is FOLDED into reg_computed_apply() (the derived-fields host behind register_records_computed, BEFORE INSERT OR UPDATE OF data,
-- 0095), patched in place from its live text, anchored and idempotent, exactly as 1369 folded the auto numbers. The host fires on the
-- same events as the folded rule (INSERT, UPDATE OF data); the register_key gate of the folded WHEN clause is the first test inside the
-- block. The host fires after the b_* guards and before register_records_lock; nothing between those reads end_date or next_due_date,
-- so the later slot changes nothing. The block runs before the formula loop: formulas never reference the two date fields.
-- Additive: one in-place patch, no new trigger. No table, column, grant or permission change; nothing existing is redefined.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; blk text; pos int;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('derived_dates_cfg' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'dd_cfg jsonb; dd_interval integer; dd_v date; dd_old date; ' || substr(def, pos + 8);
    blk := E'BEGIN\n'
      || E'  -- 4125 (T-3): the derived dates of item 14, folded into the computed host (see migration 4125_derived_dates_trigger). Gated by the\n'
      || E'  -- ui.features.derived_dates flags (both OFF by default); a typed date always wins over a derived one.\n'
      || E'  IF NEW.register_key IN (''warranty_dlp'', ''tools_equipment'') AND (TG_OP = ''INSERT'' OR NEW.data IS DISTINCT FROM OLD.data) THEN\n'
      || E'    -- one source of the defaults: derived_dates_cfg() (4215, server derived dates, defaults on since 4222) when it exists, else the stored setting alone\n'
      || E'    IF to_regprocedure(''public.derived_dates_cfg()'') IS NOT NULL THEN\n'
      || E'      EXECUTE ''SELECT public.derived_dates_cfg()'' INTO dd_cfg;\n'
      || E'    ELSE\n'
      || E'      SELECT s.value -> ''sections'' -> ''derived_dates'' INTO dd_cfg FROM public.settings s WHERE s.key = ''ui.features'';\n'
      || E'    END IF;\n'
      || E'    dd_cfg := coalesce(dd_cfg, ''{}''::jsonb);\n'
      || E'    dd_v := NULL; dd_old := NULL;\n'
      || E'    IF NEW.register_key = ''warranty_dlp'' AND coalesce((dd_cfg ->> ''warranty_end'')::boolean, false) THEN\n'
      || E'      -- End Date = Start + Months (months 0 to 1200, whole; invalid or missing inputs derive nothing, as on the client).\n'
      || E'      IF coalesce(NEW.data ->> ''start_date'', '''') ~ ''^\d{4}-\d{2}-\d{2}$''\n'
      || E'         AND coalesce(NEW.data ->> ''months'', '''') ~ ''^\d{1,4}$'' AND (NEW.data ->> ''months'')::integer BETWEEN 0 AND 1200 THEN\n'
      || E'        BEGIN\n'
      || E'          dd_v := ((NEW.data ->> ''start_date'')::date + make_interval(months => (NEW.data ->> ''months'')::integer))::date;\n'
      || E'        EXCEPTION WHEN others THEN dd_v := NULL;\n'
      || E'        END;\n'
      || E'      END IF;\n'
      || E'      IF TG_OP = ''UPDATE''\n'
      || E'         AND coalesce(OLD.data ->> ''start_date'', '''') ~ ''^\d{4}-\d{2}-\d{2}$''\n'
      || E'         AND coalesce(OLD.data ->> ''months'', '''') ~ ''^\d{1,4}$'' AND (OLD.data ->> ''months'')::integer BETWEEN 0 AND 1200 THEN\n'
      || E'        BEGIN\n'
      || E'          dd_old := ((OLD.data ->> ''start_date'')::date + make_interval(months => (OLD.data ->> ''months'')::integer))::date;\n'
      || E'        EXCEPTION WHEN others THEN dd_old := NULL;\n'
      || E'        END;\n'
      || E'      END IF;\n'
      || E'      IF dd_v IS NOT NULL AND (coalesce(NEW.data ->> ''end_date'', '''') = ''''\n'
      || E'         OR (TG_OP = ''UPDATE'' AND dd_old IS NOT NULL AND NEW.data ->> ''end_date'' = dd_old::text)) THEN\n'
      || E'        NEW.data := jsonb_set(NEW.data, ''{end_date}'', to_jsonb(dd_v::text), true);\n'
      || E'      END IF;\n'
      || E'    ELSIF NEW.register_key = ''tools_equipment'' AND coalesce((dd_cfg ->> ''equipment_next_due'')::boolean, false) THEN\n'
      || E'      -- Next Due Date = Last Calibrated or Inspected + equipment_interval_months (default 12, 1 to 120 as the setting validates).\n'
      || E'      dd_interval := coalesce(nullif(dd_cfg ->> ''equipment_interval_months'', '''')::integer, 12);\n'
      || E'      IF dd_interval NOT BETWEEN 1 AND 120 THEN dd_interval := 12; END IF;\n'
      || E'      IF coalesce(NEW.data ->> ''last_checked_date'', '''') ~ ''^\d{4}-\d{2}-\d{2}$'' THEN\n'
      || E'        BEGIN\n'
      || E'          dd_v := ((NEW.data ->> ''last_checked_date'')::date + make_interval(months => dd_interval))::date;\n'
      || E'        EXCEPTION WHEN others THEN dd_v := NULL;\n'
      || E'        END;\n'
      || E'      END IF;\n'
      || E'      IF TG_OP = ''UPDATE'' AND coalesce(OLD.data ->> ''last_checked_date'', '''') ~ ''^\d{4}-\d{2}-\d{2}$'' THEN\n'
      || E'        BEGIN\n'
      || E'          dd_old := ((OLD.data ->> ''last_checked_date'')::date + make_interval(months => dd_interval))::date;\n'
      || E'        EXCEPTION WHEN others THEN dd_old := NULL;\n'
      || E'        END;\n'
      || E'      END IF;\n'
      || E'      IF dd_v IS NOT NULL AND (coalesce(NEW.data ->> ''next_due_date'', '''') = ''''\n'
      || E'         OR (TG_OP = ''UPDATE'' AND dd_old IS NOT NULL AND NEW.data ->> ''next_due_date'' = dd_old::text)) THEN\n'
      || E'        NEW.data := jsonb_set(NEW.data, ''{next_due_date}'', to_jsonb(dd_v::text), true);\n'
      || E'      END IF;\n'
      || E'    END IF;\n'
      || E'  END IF;\n';
    pos := position(E'BEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos - 1) || blk || substr(def, pos + 6);
  END IF;
  -- The standalone trigger and function of the first cut of this migration are gone: the rule lives in the computed host now.
  DROP TRIGGER IF EXISTS b_reg_derive_dates ON public.register_records;
  DROP FUNCTION IF EXISTS public.reg_derive_dates();
END $$;
