-- 202701021741_knowledge_values (contract 0.15.8603, FT2-16): the settings of the Knowledge screen as a new group `knowledge` of the
-- Settings > Data > System values screen. Mirror: apps/api/prisma/migrations/202701021741_knowledge_values/migration.sql (kept identical).
--
-- Adds two rows to system_values_catalogue() and nothing else. The function is patched in place from its own live body (the rows already there,
-- including those of other groups, stay as they are) and is skipped when the group is already in it. Same owner and grants (CREATE OR REPLACE keeps them).
-- No table, no RLS change, no role, no permission key, no grant. The reader (system_values_json) and the guarded writer (admin_save_system_values) are the generic ones.
--   knowledge.page_size      int 5 to 50, default 20   (lessons in one page of the Knowledge screen)
--   knowledge.only_approved  bool, default true        (show only approved lessons; off also shows lessons still in entry or review)

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"group": "knowledge"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "knowledge", "key": "knowledge.page_size", "kind": "int", "min": 5, "max": 50, "default": 20},
    {"group": "knowledge", "key": "knowledge.only_approved", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;
