-- 1631_library_page_limit: the Library list page cap joins the operational limits (Settings deep review item 9).
-- Mirror: apps/api/prisma/migrations/1631_library_page_limit/migration.sql (kept byte-identical).
--
-- WHY. The Library archive list capped one page at 200 rows in the code (parseLimit in the API). A System Admin could not see or change the number. It now
-- lives in the guarded setting ops.limits as library.page_max, edited in Settings > Security > Limits like every operational limit (0402). The default is
-- 200, the number the code used before, so nothing changes until an admin changes a value.
--
-- WHAT THIS ADDS. One key in ops_limits_catalogue(): an accumulating function, patched in place, anchored on the first key of its list, and idempotent
-- (the pattern of 0563, 0571 and 0531). The API reads the value through its 30-second ops-limits cache, so a change applies within 30 seconds. Only the
-- Library list reads the key; every other list keeps the cap of 200 in the code.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''library.page_max'', ''group'', ''media'', ''unit'', ''rows'', ''default'', 200, ''min'', 10, ''max'', 1000),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('library.page_max' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;
