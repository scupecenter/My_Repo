-- 7111_lessons_similar: similar lessons for a site (GR-10, part of the Lessons loop). Read only, additive: one function, no table, no grant of a role changes.
-- U-18: the orders are read from the approved Procurement register records (the typed procurement_records table is retired by migration 3991).
-- Mirror: db/sql/7111_lessons_similar.sql (kept identical to prisma/migrations/7111_lessons_similar/migration.sql).
--
-- lessons_similar(site, limit): the current, not voided Lessons Learned records of the sites that share the given site's site type, or one of its contractors (the party of
-- an approved, current Procurement register record of the site, external_party_id, the one site-to-contractor relation there is), so a phase on a site starts with what went wrong or right on sites of
-- its kind or with the same contractor. The lessons of the site itself come first, then the most recent; `reason` says why a lesson is shown (site, contractor, site_type).
-- SECURITY INVOKER: row-level security and the Lessons Learned view right (register view + region rule) apply as for the lists; the contractor match only reads orders the
-- caller may see under the Procurement view right and region rule, so it never adds a lesson the caller could not read. A site the caller cannot read gives an empty list.
-- The limit is 1 to 20 (default 5).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION lessons_similar(p_site uuid, p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; pregs int[]; st text; parties uuid[]; lim integer := least(greatest(coalesce(p_limit, 5), 1), 20);
BEGIN
  SELECT s.site_type INTO st FROM public.sites s WHERE s.id = p_site;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  IF st IS NOT NULL AND btrim(st) = '' THEN st := NULL; END IF;
  regs := public.wf_actor_regions('lessons_learned', 'view');
  pregs := public.wf_actor_regions('procurement', 'view');
  SELECT coalesce(array_agg(DISTINCT p.party_id), ARRAY[]::uuid[]) INTO parties FROM (SELECT pr0.site_id, pr0.region_id, pr0.external_party_id AS party_id FROM public.register_records pr0 WHERE pr0.register_key = 'procurement' AND pr0.state = 'approved' AND pr0.is_current AND pr0.voided_at IS NULL) p
   WHERE p.site_id = p_site AND p.party_id IS NOT NULL AND public.app_region_read(false, p.region_id) AND (pregs IS NULL OR p.region_id = ANY (pregs));
  IF st IS NULL AND cardinality(parties) = 0 THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(x.j ORDER BY x.rank, x.d DESC NULLS LAST, x.id), '[]'::jsonb) FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id, 'site_id', r.site_id, 'site_code', s.site_code, 'same_site', r.site_id = p_site,
             'reason', CASE WHEN r.site_id = p_site THEN 'site' WHEN m.by_contractor THEN 'contractor' ELSE 'site_type' END,
             'lesson_date', r.data ->> 'lesson_date', 'title', r.data ->> 'title', 'category', r.data ->> 'category', 'lesson', r.data ->> 'lesson',
             'recommendation', r.data ->> 'recommendation', 'applied_to', r.data ->> 'applied_to')) AS j,
           CASE WHEN r.site_id = p_site THEN 0 WHEN m.by_contractor THEN 1 ELSE 2 END AS rank, r.data ->> 'lesson_date' AS d, r.id
      FROM public.register_records r JOIN public.sites s ON s.id = r.site_id
      CROSS JOIN LATERAL (SELECT cardinality(parties) > 0 AND EXISTS (
        SELECT 1 FROM (SELECT pr1.site_id, pr1.region_id, pr1.external_party_id AS party_id FROM public.register_records pr1 WHERE pr1.register_key = 'procurement' AND pr1.state = 'approved' AND pr1.is_current AND pr1.voided_at IS NULL) q WHERE q.site_id = r.site_id AND q.party_id = ANY (parties)
           AND public.app_region_read(false, q.region_id) AND (pregs IS NULL OR q.region_id = ANY (pregs))) AS by_contractor) m
     WHERE r.register_key = 'lessons_learned' AND r.is_current AND r.state <> 'voided'
       AND (r.site_id = p_site OR (st IS NOT NULL AND s.site_type = st) OR m.by_contractor)
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs))
     ORDER BY 3, r.data ->> 'lesson_date' DESC NULLS LAST, r.id LIMIT lim) x);
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION lessons_similar(uuid, integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION lessons_similar(uuid, integer) TO pmis_app;
  END IF;
END $$;
