-- 10961_import_column_mappings_data_reset (2026-12-13): data-reset classification for import_column_mappings.
-- Mirror: db/sql/10961_import_column_mappings_data_reset.sql (kept byte-identical).
-- WHAT. The learned column mappings of 10960 are configuration (header-to-field per import profile, with
-- confirmation counts), with no site or record data, so a project data reset KEEPS them, after region_aliases in the configuration keep list of data_reset_plan()
-- (appending there keeps the 9930 anchor sequence intact). The plan is patched in place (0361 pattern), never redefined;
-- docs/ops/data-reset.md carries the same decision row. No table, column, setting or door change, and the
-- learning switch (engines.import_learning) stays off by default.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''import_column_mappings''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found'; END IF;
    def := replace(def, '''region_aliases''', '''region_aliases'', ''import_column_mappings''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.import_column_mappings TO pmis_reset_owner;
