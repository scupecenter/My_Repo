-- 8602_unified_query_values (contract 0.15.8602, FT2-15): the settings of the Unified query screen as a new group `unified_query` of the
-- Settings > Data > System values screen. Mirror: apps/api/prisma/migrations/8602_unified_query_values/migration.sql (kept identical).
--
-- Adds two rows to system_values_catalogue() and nothing else. The function is patched in place from its own live body (the rows already there,
-- including those of other groups, stay as they are) and is skipped when the group is already in it. Same owner and grants (CREATE OR REPLACE keeps them).
-- No table, no RLS change, no role, no permission key, no grant. It also maps the saved-views screen `unified-query` to module `my_work`
-- in sv_screen_module (patched in place, idempotent, the 0366 pattern) so a shared saved query is readable only by a caller who may view
-- my_work and a shared region filter stays inside the sharer's my_work regions; saved-view changes keep the existing audit (sv_record). The reader (system_values_json) and the guarded writer (admin_save_system_values) are the generic ones.
--   unified_query.page_size      int 10 to 50, default 25  (results per group on one page of the Unified query screen)
--   unified_query.show_snippets  bool, default true         (show the text found inside a document under its hit)

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"group": "unified_query"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "unified_query", "key": "unified_query.page_size", "kind": "int", "min": 10, "max": 50, "default": 25},
    {"group": "unified_query", "key": "unified_query.show_snippets", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.sv_screen_module(text)'::regprocedure);
  IF position('WHEN ''unified-query'' THEN' IN def) = 0 THEN
    IF position('ELSE NULL END' IN def) = 0 THEN RAISE EXCEPTION 'sv_screen_module: the ELSE branch was not found'; END IF;
    def := replace(def, 'ELSE NULL END', 'WHEN ''unified-query'' THEN ''my_work''' || chr(10) || '    ELSE NULL END');
    EXECUTE def;
  END IF;
END $$;
