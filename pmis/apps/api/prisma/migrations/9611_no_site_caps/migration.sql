-- 9611_no_site_caps: no hard cap on the number of sites anywhere (owner rule of 2026-12-09, final scope: no limit anywhere).
-- Mirror: db/sql/9611_no_site_caps.sql (kept identical to prisma/migrations/9611_no_site_caps/migration.sql).
--
-- WHAT THIS CHANGES. Six functions held a number of sites that they refused to exceed. Each one is patched in place from pg_get_functiondef()
-- (never rebuilt from an old copy) by exact text replacement; a function that still holds its cap afterwards raises, and a second run finds nothing
-- to change. Owner, signature and ACL stay (CREATE OR REPLACE). Independent of 9585_remove_volume_limits: when that migration ran first, a text it
-- already removed is simply not found here.
--   1. admin_wf_migration_sites: the selection of sites to move to another workflow version is no longer limited to 1000 sites.
--   2. wiki_page_save: a wiki page may link to any number of sites (was 200).
--   3. weather_forecast_json: the forecast covers every site asked for (was the first 2000).
--   4. reg_clean_data_base: a multi_site field takes any number of sites (was 500; the message "A list of up to 500 sites." goes).
--   5. mi_stage_open: the Master sheet may have any number of rows (was 5000).
--   6. site_workflow_locks_set: a lock or unlock may name any number of sites (was 5000; at least one is still required).
-- Decisions: the page size of a list (200) stays, because every page is reachable and no row is hidden. Rate limits, the sign-in lock, the byte size of
-- a file, the top-N rankings of the dashboard and the 200 companies of company_onboarding_bulk (a company is not a site) stay. There is no cap on
-- projects: the schema has no projects table, the only project value is a 32 character label. The Settings keys of volume (prefill.max_sites and
-- the others) belong to 9585 and are not touched here. No table, grant, role or permission change.

DO $$
DECLARE
  patches text[][] := ARRAY[
    ARRAY['public.admin_wf_migration_sites(jsonb,integer)', '> 1000 THEN PERFORM public.wfe_err1',
      $q$  IF coalesce(cardinality(ids), 0) > 1000 THEN PERFORM public.wfe_err1('/selection', 'too_many_rows', 'At most 1000 sites at a time.'); END IF;
$q$, ''],
    ARRAY['public.wiki_page_save(uuid,uuid,text,text,text,jsonb,text,uuid,integer,uuid[],uuid[])', 'A page links to 200 sites',
      $q$  IF coalesce(cardinality(p_site_ids), 0) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/site_ids', 'code', 'invalid_length', 'message', 'A page links to 200 sites at most.'))));
  END IF;
$q$, ''],
    ARRAY['public.weather_forecast_json(uuid[])', 'p_sites[1:2000]', 'ANY (p_sites[1:2000])', 'ANY (p_sites)'],
    ARRAY['public.reg_clean_data_base(text,jsonb)', 'up to 500 sites',
      $q$IF items IS NULL OR cardinality(items) > 500 THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/data/' || k, 'code', 'invalid', 'message', 'A list of up to 500 sites.'));$q$,
      $q$IF items IS NULL THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/data/' || k, 'code', 'invalid', 'message', 'A list of sites.'));$q$],
    ARRAY['public.mi_stage_open(text,text,bigint,text,jsonb,jsonb,integer,text)', 'more than 5000 rows',
      $q$  IF coalesce(p_row_count, 0) > 5000 THEN
    PERFORM public.wf_err('template_rejected', jsonb_build_object('reason', 'size_or_rows_exceeded', 'detail', 'The Master sheet has more than 5000 rows.'));
  END IF;
$q$, ''],
    ARRAY['public.site_workflow_locks_set(uuid[],boolean,text)', 'cardinality(ids) > 5000',
      $q$IF ids IS NULL OR cardinality(ids) = 0 OR cardinality(ids) > 5000 THEN$q$, $q$IF ids IS NULL OR cardinality(ids) = 0 THEN$q$]
  ];
  i int; fn text; d text; mk text; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(patches, 1) LOOP
    fn := patches[i][1]; mk := patches[i][2]; o := patches[i][3]; n := patches[i][4];
    IF to_regprocedure(fn) IS NULL THEN RAISE EXCEPTION 'no_site_caps: % does not exist', fn; END IF;
    d := pg_get_functiondef(to_regprocedure(fn));
    IF position(o IN d) > 0 THEN
      d := replace(d, o, n);
      IF position(mk IN d) > 0 THEN RAISE EXCEPTION 'no_site_caps: the cap of % was not removed', fn; END IF;
      EXECUTE d;
    ELSIF position(mk IN d) > 0 THEN
      RAISE EXCEPTION 'no_site_caps: the text of % changed, patch not applied', fn;
    END IF;
  END LOOP;
  -- the second message of site_workflow_locks_set
  d := pg_get_functiondef('public.site_workflow_locks_set(uuid[],boolean,text)'::regprocedure);
  IF position('Choose 1 to 5000 sites.' IN d) > 0 THEN
    EXECUTE replace(d, 'Choose 1 to 5000 sites.', 'Choose at least one site.');
  END IF;
END $$;
