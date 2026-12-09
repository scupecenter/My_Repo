-- Derived dates on the server (full-automation review 2026-12-05, gap G7; docs/plans/2026-12-05-derived-dates-server.md).
-- ui.features.derived_dates (1531, every flag OFF by default) was applied only by the web form (apps/web/src/lib/derivedDates.ts): a record that came by import,
-- master import, API token, bulk or range edit or paste kept the target date empty, and the calendar feed (1444), the expiry radar and the DLP alerts read it.
-- The same two rules now run in the database, whatever the way in, and only when the same flags are on (nothing changes while they are off):
--   * warranty_dlp.end_date = start_date + months (flag warranty_end);
--   * tools_equipment.next_due_date = last_checked_date + equipment_interval_months (flag equipment_next_due).
-- A day that does not exist in the target month ends on its last day (31 Jan + 1 month = 28 or 29 Feb). A typed value is never overwritten: the target is filled
-- only when it is empty or still equals what the rule produced from the previous inputs. Cleared inputs leave the target as it is (as the form does).
-- No new table, setting, grant, permission or trigger: reg_computed_apply() (register_records_computed, BEFORE INSERT OR UPDATE OF data) is patched in place, once,
-- anchored on its BEGIN. Mirror: apps/api/prisma/migrations/4215_derived_dates_server/migration.sql (byte-identical). SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION derived_dates_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('warranty_end', false, 'equipment_next_due', false, 'equipment_interval_months', 12)
         || coalesce((SELECT value -> 'sections' -> 'derived_dates' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb)
$$;

-- whole months added to an ISO date, NULL when the date or the months are not valid (the helper of the form: months 0 to 1200, whole)
CREATE OR REPLACE FUNCTION derived_add_months(p_date text, p_months text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE d date; m numeric;
BEGIN
  IF p_date IS NULL OR p_date !~ '^\d{4}-\d{2}-\d{2}$' OR p_months IS NULL OR btrim(p_months) = '' THEN RETURN NULL; END IF;
  d := p_date::date;
  IF to_char(d, 'YYYY-MM-DD') <> p_date THEN RETURN NULL; END IF;
  m := btrim(p_months)::numeric;
  IF m <> trunc(m) OR m < 0 OR m > 1200 THEN RETURN NULL; END IF;
  RETURN to_char(d + make_interval(months => m::integer), 'YYYY-MM-DD');
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- the value of the rule of this register for these inputs (NULL: no rule, flag off or inputs not usable) and the target field
CREATE OR REPLACE FUNCTION derived_dates_rule(p_register text, p_data jsonb, OUT target text, OUT value text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb;
BEGIN
  target := NULL; value := NULL;
  IF p_data IS NULL THEN RETURN; END IF;
  IF p_register = 'warranty_dlp' THEN
    c := public.derived_dates_cfg();
    IF coalesce((c ->> 'warranty_end')::boolean, false) THEN target := 'end_date'; value := public.derived_add_months(p_data ->> 'start_date', p_data ->> 'months'); END IF;
  ELSIF p_register = 'tools_equipment' THEN
    c := public.derived_dates_cfg();
    IF coalesce((c ->> 'equipment_next_due')::boolean, false) THEN target := 'next_due_date'; value := public.derived_add_months(p_data ->> 'last_checked_date', c ->> 'equipment_interval_months'); END IF;
  END IF;
END $$;

-- the data of a record after the rule: fills the target when it is empty or still holds what the rule gave for the previous inputs; anything else is kept
CREATE OR REPLACE FUNCTION derived_dates_apply(p_register text, p_new jsonb, p_old jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n record; o record; cur text;
BEGIN
  IF p_register NOT IN ('warranty_dlp', 'tools_equipment') THEN RETURN p_new; END IF;
  SELECT * INTO n FROM public.derived_dates_rule(p_register, p_new);
  IF n.target IS NULL OR n.value IS NULL THEN RETURN p_new; END IF;
  cur := nullif(btrim(coalesce(p_new ->> n.target, '')), '');
  IF cur IS NULL THEN RETURN jsonb_set(p_new, ARRAY[n.target], to_jsonb(n.value)); END IF;
  IF p_old IS NOT NULL THEN
    SELECT * INTO o FROM public.derived_dates_rule(p_register, p_old);
    IF o.value IS NOT NULL AND cur = o.value THEN RETURN jsonb_set(p_new, ARRAY[n.target], to_jsonb(n.value)); END IF;
  END IF;
  RETURN p_new;
END $$;

DO $$
DECLARE def text; pos int;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('derived_dates_apply' IN def) = 0 THEN
    pos := position(E'BEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos + 5)
      || E'  IF NEW.register_key IN (''warranty_dlp'', ''tools_equipment'') THEN\n'
      || E'    NEW.data := public.derived_dates_apply(NEW.register_key, NEW.data, CASE WHEN TG_OP = ''UPDATE'' THEN OLD.data END);\n'
      || E'  END IF;\n'
      || substr(def, pos + 6);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['derived_dates_cfg()', 'derived_add_months(text,text)', 'derived_dates_rule(text,jsonb)', 'derived_dates_apply(text,jsonb,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
