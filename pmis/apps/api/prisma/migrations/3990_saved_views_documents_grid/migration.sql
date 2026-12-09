-- 3990: the Documents grid joins the saved views family (unification U-14).
--
-- WHAT. The Documents grid kept one private column set per person in its own table (document_grid_views, 0097). Its filters and its columns now live in
--   the one saved views store, screen key `documents-grid` (module sites.documents, like library-archive and library-media). A person gets the same Views
--   bar as every other list: save, name, share, version, import, default. No table, no key, no permission, no grant, no data change.
-- HOW. sv_screen_module(screen) is extended in place with one WHEN (the definition in force is patched, never copied whole, so no screen added by another
--   migration is lost; the same way as 0366 and 0396). The old table and its two doors (GET and PUT /documents/grid/view, docs_grid_view_save) stay as they
--   are: the grid reads the old column set once, as the person's first view "My columns", and writes only to saved views from then on.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.sv_screen_module(text)'::regprocedure);
  IF position('''documents-grid''' IN d) = 0 THEN
    IF position('ELSE NULL END' IN d) = 0 THEN RAISE EXCEPTION 'sv_screen_module: the ELSE branch was not found'; END IF;
    d := replace(d, 'ELSE NULL END', 'WHEN ''documents-grid'' THEN ''sites.documents'' -- 3990 (U-14)' || chr(10) || '    ELSE NULL END');
    EXECUTE d;
  END IF;
END $$;
