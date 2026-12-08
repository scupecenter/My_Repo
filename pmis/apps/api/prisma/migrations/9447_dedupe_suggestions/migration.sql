-- 9447 (data intake DI-5, contract 0.15.9447): dedupe suggestions for sites, contractors and people. Read only: it lists pairs of records that look like one, with the score and
-- the reason (same: equal after alias_norm; same_code: a Site ID equal without separators; similar: trigram similarity from the `review` threshold of imports.match (0931) up to 90).
-- It merges nothing, links nothing and changes no record. Who may merge is not decided here: a merge is a separate step that is not built yet. Same right as the review queue (templates edit for all regions).
-- Similar names are compared only inside a block (the first three letters of the normalised name) to keep the work bounded; a pair is listed once.

CREATE OR REPLACE FUNCTION data_dedupe_suggestions(p_kind text, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 500); cfg jsonb := public.imports_match_cfg(); minsim numeric := greatest(0.4, (cfg ->> 'review')::numeric / 90.0);
  out jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_can('templates', 'edit') OR public.wf_actor_regions('templates', 'edit') IS NOT NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The dedupe suggestions need templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'))));
  END IF;
  WITH r AS (
    SELECT s.id, s.site_code::text AS code, s.name::text AS label, public.alias_norm(s.name) AS nm, regexp_replace(upper(s.site_code), '[^A-Z0-9]', '', 'g') AS cd FROM public.sites s WHERE p_kind = 'site'
    UNION ALL SELECT e.id, e.name::text, e.name::text, public.alias_norm(e.name), NULL FROM public.external_parties e WHERE p_kind = 'contractor'
    UNION ALL SELECT u.id, u.email::text, u.display_name::text, public.alias_norm(u.display_name), NULL FROM public.users u WHERE p_kind = 'user'
  ), pairs AS (
    SELECT a.id AS a_id, a.code AS a_code, a.label AS a_label, b.id AS b_id, b.code AS b_code, b.label AS b_label,
      CASE WHEN a.nm <> '' AND a.nm = b.nm THEN 'same' WHEN a.cd IS NOT NULL AND a.cd <> '' AND a.cd = b.cd THEN 'same_code' ELSE 'similar' END AS why,
      CASE WHEN a.nm <> '' AND a.nm = b.nm THEN 100 WHEN a.cd IS NOT NULL AND a.cd <> '' AND a.cd = b.cd THEN 95 ELSE round(90 * similarity(a.nm, b.nm))::int END AS score
    FROM r a JOIN r b ON a.id::text < b.id::text AND a.nm <> '' AND b.nm <> '' AND left(a.nm, 3) = left(b.nm, 3)
    WHERE a.nm = b.nm OR (a.cd IS NOT NULL AND a.cd <> '' AND a.cd = b.cd) OR similarity(a.nm, b.nm) >= minsim
  )
  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.score DESC, p.a_label, p.b_label), '[]'::jsonb) INTO out FROM (SELECT * FROM pairs ORDER BY score DESC, a_label, b_label LIMIT lim) p;
  RETURN jsonb_build_object('kind', p_kind, 'pairs', out, 'min_similarity', round(minsim * 90)::int);
END $$;

DO $$
BEGIN
  ALTER FUNCTION data_dedupe_suggestions(text,integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION data_dedupe_suggestions(text,integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION data_dedupe_suggestions(text,integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_dedupe_suggestions(text,integer) TO pmis_app;
  END IF;
END $$;
