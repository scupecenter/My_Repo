-- 7111_lessons_similar: similar lessons for a site (GR-10, part of the Lessons loop). Read only, additive: one function, no table, no grant of a role changes.
-- Mirror: db/sql/7111_lessons_similar.sql (kept identical to prisma/migrations/7111_lessons_similar/migration.sql).
--
-- lessons_similar(site, limit): the current, not voided Lessons Learned records of the sites that have the same site type as the given site (the lessons of the site
-- itself come first, then the most recent), so a phase on a site starts with what went wrong or right on sites of its kind. SECURITY INVOKER: row-level security and the
-- Lessons Learned view right (register view + region rule) apply as for the lists; a site the caller cannot read gives an empty list. The limit is 1 to 20 (default 5).
-- The same contractor is not a criterion yet: a site has no contractor column; it can follow once a site-to-contractor link exists.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION lessons_similar(p_site uuid, p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; st text; lim integer := least(greatest(coalesce(p_limit, 5), 1), 20);
BEGIN
  SELECT s.site_type INTO st FROM public.sites s WHERE s.id = p_site;
  IF st IS NULL OR btrim(st) = '' THEN RETURN '[]'::jsonb; END IF;
  regs := public.wf_actor_regions('lessons_learned', 'view');
  RETURN (SELECT coalesce(jsonb_agg(x.j ORDER BY x.same DESC, x.d DESC NULLS LAST, x.id), '[]'::jsonb) FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id, 'site_id', r.site_id, 'site_code', s.site_code, 'same_site', r.site_id = p_site,
             'lesson_date', r.data ->> 'lesson_date', 'title', r.data ->> 'title', 'category', r.data ->> 'category', 'lesson', r.data ->> 'lesson',
             'recommendation', r.data ->> 'recommendation', 'applied_to', r.data ->> 'applied_to')) AS j,
           (r.site_id = p_site) AS same, r.data ->> 'lesson_date' AS d, r.id
      FROM public.register_records r JOIN public.sites s ON s.id = r.site_id
     WHERE r.register_key = 'lessons_learned' AND r.is_current AND r.state <> 'voided' AND s.site_type = st
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs))
     ORDER BY (r.site_id = p_site) DESC, r.data ->> 'lesson_date' DESC NULLS LAST, r.id LIMIT lim) x);
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION lessons_similar(uuid, integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION lessons_similar(uuid, integer) TO pmis_app;
  END IF;
END $$;
