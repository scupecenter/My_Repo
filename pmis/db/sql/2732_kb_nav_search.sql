-- 2732_kb_nav_search: the Knowledge Base menu item and its group in global search (N-135).
-- Mirror: db/sql/2732_kb_nav_search.sql (kept identical to prisma/migrations/2732_kb_nav_search/migration.sql).
-- Depends on 2730 (kb_can_read(), kb_articles) and 0098 (search_norm()).
--   1. nav_item_catalogue: the menu key knowledge_base (heading library). The screen shows it only while the module is on (or to a person who may edit pages).
--   2. kb_search_rows(pattern, limit): the pages of the Knowledge Base the signed-in user may read whose title, summary or body match a normalised LIKE
--      pattern (the same rule as the other groups of global search), newest-sorted by title. Row-level readability is kb_can_read(): drafts and archived
--      pages and audiences the user does not belong to never appear. No permission, RLS or workflow change.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('knowledge_base', 'library', 102, '2732')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION kb_search_rows(p_pattern text, p_limit integer DEFAULT 10)
RETURNS TABLE (id text, title text, subtitle text, region_id integer, href text, total integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.id::text, a.title_en, a.category, NULL::int, concat('/knowledge-base?article=', a.id::text), (count(*) OVER())::int
  FROM public.kb_articles a
  WHERE public.app_actor() IS NOT NULL AND public.kb_can_read(a.status, a.roles)
    AND public.search_norm(a.title_en || ' ' || coalesce(a.title_ar, '') || ' ' || coalesce(a.summary_en, '') || ' ' || coalesce(a.summary_ar, '') || ' '
                           || a.body_en || ' ' || coalesce(a.body_ar, '')) LIKE p_pattern
  ORDER BY a.sort, a.title_en, a.id
  LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
$$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION kb_search_rows(text, integer) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION kb_search_rows(text, integer) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION kb_search_rows(text, integer) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION kb_search_rows(text, integer) TO pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('kb_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('kb_articles', 'kb_article_revisions', 'kb_article_files'), 'setting', 'knowledge_base.settings', 'default', 'off',
                           'write_right', 'document_types edit (all regions), no new permission key', 'nav_key', 'knowledge_base', 'search_group', 'knowledge'),
        'Knowledge Base, SOP wiki (migrations 2730 to 2732).');
