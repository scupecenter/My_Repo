-- 4125_derived_dates_trigger: T-3 (automatic-derivation mandate, joint review 2026-12-05). The derived dates of item 14 (migration 1531)
-- are computed by the server, not only in the open form: a Warranty / DLP End Date (start + months) and a Tools & Equipment Next Due
-- Date (last checked + the interval) are filled on EVERY write path (form, import, master-import, API token, bulk / range edit, Excel
-- paste), so the calendar feed (1444), the expiry radar and the dlp_ending alert see them no matter how the record arrived.
-- Mirror: db/sql/4125_derived_dates_trigger.sql (kept byte-identical).
--
-- Same rule as the client helper (apps/web/src/lib/derivedDates.ts, kept untouched for the live preview):
--   * gated by the same ui.features.derived_dates flags (1531), both OFF by default, so the trigger is inert until switched on;
--   * a derived value fills only an empty target or one that still holds the value derived from the previous inputs; a typed date
--     always wins ("previously derived" = the stored target equals the derivation of the OLD row's inputs, no marker stored);
--   * whole months, clamped to the target month's last day (31 Jan + 1 month = 28 or 29 Feb), as the client does.
-- Additive: one function, one row trigger on register_records (fires only for the two register_keys, only when data changes).
-- No table, column, grant or permission change; nothing existing is redefined.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.reg_derive_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb;
  interval_n integer;
  v date;
  old_v date;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.data IS NOT DISTINCT FROM OLD.data THEN RETURN NEW; END IF;
  -- one source of the defaults: derived_dates_cfg() (4215, server derived dates, defaults on since 4222) when it exists, else the stored setting alone
  IF to_regprocedure('public.derived_dates_cfg()') IS NOT NULL THEN
    EXECUTE 'SELECT public.derived_dates_cfg()' INTO cfg;
  ELSE
    SELECT s.value -> 'sections' -> 'derived_dates' INTO cfg FROM public.settings s WHERE s.key = 'ui.features';
  END IF;
  cfg := coalesce(cfg, '{}'::jsonb);

  IF NEW.register_key = 'warranty_dlp' THEN
    IF NOT coalesce((cfg ->> 'warranty_end')::boolean, false) THEN RETURN NEW; END IF;
    -- End Date = Start + Months (months 0 to 1200, whole; invalid or missing inputs derive nothing, as on the client).
    v := NULL; old_v := NULL;
    IF coalesce(NEW.data ->> 'start_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
       AND coalesce(NEW.data ->> 'months', '') ~ '^\d{1,4}$' AND (NEW.data ->> 'months')::integer BETWEEN 0 AND 1200 THEN
      BEGIN
        v := ((NEW.data ->> 'start_date')::date + make_interval(months => (NEW.data ->> 'months')::integer))::date;
      EXCEPTION WHEN others THEN v := NULL;
      END;
    END IF;
    IF TG_OP = 'UPDATE'
       AND coalesce(OLD.data ->> 'start_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
       AND coalesce(OLD.data ->> 'months', '') ~ '^\d{1,4}$' AND (OLD.data ->> 'months')::integer BETWEEN 0 AND 1200 THEN
      BEGIN
        old_v := ((OLD.data ->> 'start_date')::date + make_interval(months => (OLD.data ->> 'months')::integer))::date;
      EXCEPTION WHEN others THEN old_v := NULL;
      END;
    END IF;
    IF v IS NOT NULL AND (coalesce(NEW.data ->> 'end_date', '') = ''
       OR (TG_OP = 'UPDATE' AND old_v IS NOT NULL AND NEW.data ->> 'end_date' = old_v::text)) THEN
      NEW.data := jsonb_set(NEW.data, '{end_date}', to_jsonb(v::text), true);
    END IF;

  ELSIF NEW.register_key = 'tools_equipment' THEN
    IF NOT coalesce((cfg ->> 'equipment_next_due')::boolean, false) THEN RETURN NEW; END IF;
    -- Next Due Date = Last Calibrated or Inspected + equipment_interval_months (default 12, 1 to 120 as the setting validates).
    interval_n := coalesce(nullif(cfg ->> 'equipment_interval_months', '')::integer, 12);
    IF interval_n NOT BETWEEN 1 AND 120 THEN interval_n := 12; END IF;
    v := NULL; old_v := NULL;
    IF coalesce(NEW.data ->> 'last_checked_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
      BEGIN
        v := ((NEW.data ->> 'last_checked_date')::date + make_interval(months => interval_n))::date;
      EXCEPTION WHEN others THEN v := NULL;
      END;
    END IF;
    IF TG_OP = 'UPDATE' AND coalesce(OLD.data ->> 'last_checked_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
      BEGIN
        old_v := ((OLD.data ->> 'last_checked_date')::date + make_interval(months => interval_n))::date;
      EXCEPTION WHEN others THEN old_v := NULL;
      END;
    END IF;
    IF v IS NOT NULL AND (coalesce(NEW.data ->> 'next_due_date', '') = ''
       OR (TG_OP = 'UPDATE' AND old_v IS NOT NULL AND NEW.data ->> 'next_due_date' = old_v::text)) THEN
      NEW.data := jsonb_set(NEW.data, '{next_due_date}', to_jsonb(v::text), true);
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_reg_derive_dates ON public.register_records;
CREATE TRIGGER b_reg_derive_dates BEFORE INSERT OR UPDATE OF data ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('warranty_dlp', 'tools_equipment')) EXECUTE FUNCTION public.reg_derive_dates();

-- Rights (house convention, as 0883/0062): the definer owns the function, PUBLIC is closed, only the definer executes it.
ALTER FUNCTION public.reg_derive_dates() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.reg_derive_dates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reg_derive_dates() TO pmis_definer;
