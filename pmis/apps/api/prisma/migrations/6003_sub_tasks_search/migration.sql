-- 6003 sub-task search: the read door of GET /search?types=subtasks. Migration 6002 (A4) made sub_tasks
-- definer-only: the app role holds no table grant, so the search query can no longer read the table directly.
-- This function is the search door, SECURITY DEFINER like sub_tasks_json/sub_task_save, with exactly the
-- visibility rule the service used: read follows the parent - task parents by the Site Register view right
-- and region, record parents by the record's register module view right and region; a removed sub-task never
-- matches. The record parent's link resolves its latest not-voided version, as sub_task_ctx resolves the parent: a
-- record still in entry has no approved version in force yet (is_current stays false), and its sub-tasks still match.
-- The answer is the hit rows as jsonb (id, title, subtitle, region_id, href, total), or NULL when
-- the caller may see no sub-task at all (the group is then left out, never a 403).
CREATE OR REPLACE FUNCTION public.sub_tasks_search_json(p_pattern text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); rows jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  WITH mods AS (
    SELECT 'sites'::text AS module_key
    UNION SELECT rd.module_key FROM public.register_definitions rd WHERE rd.is_active AND rd.module_key <> 'sites'
  ), reach AS (
    SELECT m.module_key, public.wf_actor_regions(m.module_key, 'view') AS regs FROM mods m
  ), open AS (
    SELECT r.module_key FROM reach r WHERE r.regs IS NULL OR cardinality(r.regs) > 0
  ), m AS MATERIALIZED (
    SELECT st.id, st.parent_kind, st.task_id, st.record_entity_id, st.region_id, st.title FROM public.sub_tasks st
    WHERE st.removed_at IS NULL AND public.search_norm(st.title) LIKE p_pattern
      AND EXISTS (SELECT 1 FROM reach r WHERE r.module_key = st.module_key AND (r.regs IS NULL OR st.region_id = ANY (r.regs)))
  ), hits AS (
    SELECT m.id, m.title, d.code || ' - ' || d.name_en || ' (' || s.site_code || ')' AS subtitle, m.region_id,
      concat('/sites/', s.id::text, '?task=', t.id::text) AS href
    FROM m JOIN public.task_instances t ON t.id = m.task_id JOIN public.task_definitions d ON d.id = t.task_def_id
      JOIN public.sites s ON s.id = t.site_id AND s.is_active
    WHERE m.parent_kind = 'task'
    UNION ALL
    SELECT m.id, m.title, rd.name_en AS subtitle, m.region_id,
      '/registers/' || rr.register_key || '?record=' || rr.id::text AS href
    FROM m JOIN LATERAL (
      SELECT rr.id, rr.register_key FROM public.register_records rr
      WHERE rr.entity_id = m.record_entity_id AND rr.voided_at IS NULL
      ORDER BY rr.is_current DESC, rr.version_no DESC LIMIT 1) rr ON true
      JOIN public.register_definitions rd ON rd.register_key = rr.register_key
    WHERE m.parent_kind = 'record'
  ), counted AS (
    SELECT h.id, h.title, h.subtitle, h.region_id, h.href, (COUNT(*) OVER())::int AS total FROM hits h
  ), picked AS (
    SELECT c.id, c.title, c.subtitle, c.region_id, c.href, c.total FROM counted c ORDER BY c.title LIMIT p_limit
  ), bag AS (
    SELECT jsonb_agg(jsonb_build_object('id', p.id::text, 'title', p.title, 'subtitle', p.subtitle, 'region_id', p.region_id, 'href', p.href, 'total', p.total)) AS j FROM picked p
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM open) THEN coalesce((SELECT j FROM bag), '[]'::jsonb) END INTO rows;
  RETURN rows;
END $$;

GRANT SELECT ON public.sites, public.task_instances, public.task_definitions, public.register_records, public.register_definitions, public.sub_tasks TO pmis_definer;
DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.sub_tasks_search_json(text, integer) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.sub_tasks_search_json(text, integer) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.sub_tasks_search_json(text, integer) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.sub_tasks_search_json(text, integer) TO sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.sub_tasks_search_json(text, integer) TO pmis_app';
  END IF;
END $$;
