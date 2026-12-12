-- 5060_neutral_seed_regions (Seed-9): a fresh install starts with ONE placeholder region instead of the seven test regions.
-- 0013_reference_seed is an applied migration and stays as it is; this migration carries the change.
-- Additive and safe on a live database: it acts ONLY on a database with no site yet, and only on the untouched seed rows
-- (same id and code as seeded by 0013, English name as seeded by 0013 or the generic name migration 0948 gave it). A region that anything points to is kept (the delete is skipped on a
-- foreign key violation). A database that already has sites, or regions that were renamed or created in Settings > Lists, is unchanged.
-- Rollback: re-insert the seven rows of 0013 (ids 1 to 7) and their aliases; no other data is touched.
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.sites') IS NULL OR EXISTS (SELECT 1 FROM sites) THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT id FROM regions
     WHERE (id, code) IN ((2,'MIDDLE'),(3,'WM'),(4,'ZAWIA'),(5,'BENGHAZI'),(6,'GM'),(7,'SEBHA'))
       AND name_en IN ('Middle','WM','Zawia','Benghazi','GM','Sebha','Region ' || id)
  LOOP
    BEGIN
      DELETE FROM region_aliases WHERE region_id = r.id;
      DELETE FROM regions WHERE id = r.id;
    EXCEPTION WHEN foreign_key_violation THEN
      NULL; -- in use: keep it (the sub-block rolls the alias delete back too)
    END;
  END LOOP;
  UPDATE regions SET code = 'REGION-1', name_en = 'Region 1', name_ar = 'منطقة 1'
   WHERE id = 1 AND code = 'TRIPOLI' AND name_en IN ('Tripoli','Region 1');
  UPDATE region_aliases SET alias = 'region-1', label = 'Region 1' WHERE region_id = 1 AND alias = 'tripoli' AND NOT EXISTS (SELECT 1 FROM region_aliases WHERE alias = 'region-1');
END
$$;
