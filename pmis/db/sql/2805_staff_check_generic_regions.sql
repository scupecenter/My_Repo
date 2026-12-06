-- 2805_staff_check_generic_regions: the staff registry home region and the fleet home-region list carry generic region names (split from m113, PR 2365 exclusion).
-- Mirror: db/sql/2805_staff_check_generic_regions.sql (kept byte-identical).
--
-- Before: staff_registry.region was one of 'Tripoli','Middle','WM','Zawia','Benghazi','GM','Sebha','All' (a hard-coded CHECK and the same list in the writer people_save_staff).
-- After:  the stored value is 'Region N' (N is the region id, as the display names of migration 0948) or 'All'. The writer accepts the new value, 'All', and the old names
--         and region codes as input (they are turned into 'Region N'), so an old client or import file keeps working. Region ids and codes are keys and are not touched.
-- Fleet:  the HomeRegion list keeps its codes (they are the stored vehicle home_region keys, like the region codes), only the labels become "Region N" / "منطقة N", and only
--         while the label still equals the seeded one (a label an administrator changed is kept), as 0948 did.
--
-- ROLLBACK (data only, nothing is lost): staff_registry.region_legacy keeps the value every row had before this migration. To go back:
--   ALTER TABLE staff_registry DROP CONSTRAINT staff_registry_region_check;
--   UPDATE staff_registry SET region = region_legacy WHERE region_legacy IS NOT NULL;
--   ALTER TABLE staff_registry ADD CONSTRAINT staff_registry_region_check CHECK (region IN ('Tripoli','Middle','WM','Zawia','Benghazi','GM','Sebha','All'));
-- and put the writer back from 0142. The fleet labels: UPDATE list_values SET label_en = code WHERE catalogue_code = 'HomeRegion' AND label_en ~ '^Region [0-9]$'
-- (Arabic labels from 0076). Re-running this migration is safe (idempotent).

-- 1. The legacy name or code of a region (any case) to 'Region N'; 'All' and 'Region N' (N a seeded region id) stay; anything else is NULL.
CREATE OR REPLACE FUNCTION staff_region_normalise(p_value text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_value = 'All' THEN 'All'
    WHEN p_value ~ '^Region [0-9]{1,2}$' THEN CASE WHEN EXISTS (SELECT 1 FROM public.regions r WHERE 'Region ' || r.id = p_value) THEN p_value END
    ELSE (SELECT 'Region ' || r.id FROM public.regions r
           WHERE r.id BETWEEN 1 AND 7 AND lower(p_value) IN (lower(r.code), CASE r.id WHEN 1 THEN 'tripoli' WHEN 2 THEN 'middle' WHEN 3 THEN 'wm' WHEN 4 THEN 'zawia'
                                                                                    WHEN 5 THEN 'benghazi' WHEN 6 THEN 'gm' WHEN 7 THEN 'sebha' END) LIMIT 1)
  END
$$;
ALTER FUNCTION staff_region_normalise(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION staff_region_normalise(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION staff_region_normalise(text) TO pmis_definer;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION staff_region_normalise(text) TO pmis_app; END IF; END $$;

-- 2. The stored values: the old value is kept in region_legacy, then the row is moved to the generic name (only rows that still hold an old name).
ALTER TABLE staff_registry ADD COLUMN IF NOT EXISTS region_legacy text;
COMMENT ON COLUMN staff_registry.region_legacy IS '2805: the home region this row held before the generic names (rollback note in the migration header); never read by the app.';
ALTER TABLE staff_registry DROP CONSTRAINT IF EXISTS staff_registry_region_check;
UPDATE staff_registry s SET region_legacy = s.region, region = public.staff_region_normalise(s.region)
 WHERE s.region <> 'All' AND s.region !~ '^Region [0-9]{1,2}$' AND public.staff_region_normalise(s.region) IS NOT NULL;
-- Data sanity check: a row whose region the normaliser cannot map would make the new CHECK fail with no hint. Name the values first and stop (this block
-- changes nothing; the UPDATE above only touched rows it could map, so a re-run after fixing the rows is safe).
DO $$
DECLARE n integer; vals text;
BEGIN
  SELECT count(*), string_agg(DISTINCT quote_literal(region), ', ') INTO n, vals FROM staff_registry
   WHERE region <> 'All' AND (region !~ '^Region [0-9]{1,2}$' OR public.staff_region_normalise(region) IS NULL);
  IF n > 0 THEN
    RAISE EXCEPTION '2805: % staff_registry row(s) hold a region that does not normalise to a seeded region: %. Fix these rows, then run again.', n, vals;
  END IF;
END $$;
ALTER TABLE staff_registry ADD CONSTRAINT staff_registry_region_check CHECK (region = 'All' OR region ~ '^Region [0-9]{1,2}$');
COMMENT ON COLUMN staff_registry.region IS '2805: the home region as "Region N" (the region id) or All, for display only; it never limits who sees the row (assignments do, B3). 0142 stored the old names.';

-- 3. The writer reads the value through the normaliser (stored text patched in place; idempotent).
DO $$
DECLARE def text; a text := E'IF jsonb_typeof(v) <> ''string'' OR (v #>> ''{}'') NOT IN (''Tripoli'', ''Middle'', ''WM'', ''Zawia'', ''Benghazi'', ''GM'', ''Sebha'', ''All'') THEN';
        b text := E'ELSE n.region := v #>> ''{}'';';
BEGIN
  def := pg_get_functiondef('public.people_save_staff(text,jsonb,text,integer)'::regprocedure);
  IF position('staff_region_normalise' IN def) = 0 THEN
    IF position(a IN def) = 0 OR position(b IN def) = 0 THEN RAISE EXCEPTION 'people_save_staff: the region lines were not found'; END IF;
    def := replace(def, a, E'IF jsonb_typeof(v) <> ''string'' OR public.staff_region_normalise(v #>> ''{}'') IS NULL THEN');
    def := replace(def, b, E'ELSE n.region := public.staff_region_normalise(v #>> ''{}'');');
    def := replace(def, 'One of the 7 regions, or All.', 'A region (Region 1 to Region 7, an old name is accepted) or All.');
    EXECUTE def;
  END IF;
END $$;

-- 4. The fleet home-region list: generic labels while the label is still the seeded one.
UPDATE list_values v
   SET label_en = 'Region ' || m.n
  FROM (VALUES ('Tripoli', 1), ('Middle', 2), ('WM', 3), ('Zawia', 4), ('Benghazi', 5), ('GM', 6), ('Sebha', 7)) AS m(code, n)
 WHERE v.catalogue_code = 'HomeRegion' AND v.code = m.code AND v.label_en = v.code;
UPDATE list_values v
   SET label_ar = 'منطقة ' || m.n
  FROM (VALUES ('Tripoli', 'طرابلس', 1), ('Middle', 'الوسطى', 2), ('WM', 'الغربية', 3), ('Zawia', 'الزاوية', 4), ('Benghazi', 'بنغازي', 5), ('GM', 'الجبل الأخضر', 6), ('Sebha', 'سبها', 7)) AS m(code, ar, n)
 WHERE v.catalogue_code = 'HomeRegion' AND v.code = m.code AND v.label_ar = m.ar;
