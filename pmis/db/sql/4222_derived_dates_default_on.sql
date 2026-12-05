-- Derived dates ON by default (full-automation review 2026-12-05, gap G7; approved: warranty_end and equipment_next_due only, template_tokens stays OFF).
-- Stacked on 4215 (derived dates on the server). Additive, SAFE TO REPEAT, no new table, setting, grant, permission or trigger:
--   1. ui_features_seed() (patched in place from 1531): derived_dates.warranty_end and derived_dates.equipment_next_due now seed true.
--   2. derived_dates_cfg() (4215): the same two defaults are true when the setting holds no value for them.
--   3. An existing ui.features row keeps a deliberate choice. A flag is set to true only when it still holds the seeded false AND no ui_features_update entry
--      of the audit trail ever changed that flag (before and after differ). A flag an admin turned on, or on and back off, is left as it is.
-- Mirror: apps/api/prisma/migrations/4222_derived_dates_default_on/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; old_s text := '"warranty_end": false, "equipment_next_due": false'; new_s text := '"warranty_end": true, "equipment_next_due": true';
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position(old_s IN def) > 0 THEN
    EXECUTE replace(def, old_s, new_s);
  ELSIF position(new_s IN def) = 0 THEN
    RAISE EXCEPTION 'derived dates default on: the derived_dates seed anchor is not in ui_features_seed() (migration 1531 missing or changed)';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION derived_dates_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('warranty_end', true, 'equipment_next_due', true, 'equipment_interval_months', 12)
         || coalesce((SELECT value -> 'sections' -> 'derived_dates' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb)
$$;

-- one-time flip of the seeded false, run as the definer (the key is guarded), then removed
CREATE OR REPLACE FUNCTION derived_dates_default_on_flip() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f text; n integer := 0; cur jsonb;
BEGIN
  FOREACH f IN ARRAY ARRAY['warranty_end', 'equipment_next_due'] LOOP
    SELECT value INTO cur FROM public.settings WHERE key = 'ui.features';
    IF cur IS NULL OR jsonb_typeof(cur -> 'sections' -> 'derived_dates') IS DISTINCT FROM 'object' THEN CONTINUE; END IF;
    IF (cur -> 'sections' -> 'derived_dates' -> f) IS DISTINCT FROM 'false'::jsonb THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.audit_log
                WHERE action = 'ui_features_update' AND entity_id = 'ui.features'
                  AND (before -> 'derived_dates' -> f) IS DISTINCT FROM (after -> 'derived_dates' -> f)) THEN CONTINUE; END IF;
    UPDATE public.settings SET value = jsonb_set(value, ARRAY['sections', 'derived_dates', f], 'true'::jsonb) WHERE key = 'ui.features';
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE n integer;
BEGIN
  ALTER FUNCTION derived_dates_default_on_flip() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION derived_dates_default_on_flip() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION derived_dates_default_on_flip() TO pmis_definer;
  n := public.derived_dates_default_on_flip();
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('derived_dates_default_on', 'workflow', NULL, jsonb_build_object('flags_flipped', n, 'template_tokens', 'stays off'),
          'Derived dates on by default for warranty_end and equipment_next_due (gap G7, migration 4222).');
END $$;
DROP FUNCTION IF EXISTS derived_dates_default_on_flip();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'derived_dates_cfg()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
