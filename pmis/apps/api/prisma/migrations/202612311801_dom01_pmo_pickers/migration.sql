-- 202612311801_dom01_pmo_pickers (DOM-01): picker records for the PMO screens.
-- GET /pmo-features/refs stays the dependency record only; this door returns
-- the actual records the pickers list, inside the caller's rights:
-- portfolios/programmes/boards by portfolio membership (System Admin: all),
-- projects by pmo_member_project_ids, sites/documents/benefits/risks by the
-- caller's region scope, goals by goal_can_read, users active only.
-- Each kind is {id, code, name_en, name_ar}; search matches code/name EN/AR;
-- the limit is clamped to 1..50. Mirror: db/sql byte-identical.
CREATE OR REPLACE FUNCTION public.pmo_pickers_json(p_kinds text[], p_q text, p_limit int)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  admin boolean;
  lim int := least(greatest(coalesce(p_limit, 50), 1), 50);
  q text := nullif(btrim(coalesce(p_q, '')), '');
  kinds text[] := CASE WHEN p_kinds IS NULL OR coalesce(array_length(p_kinds, 1), 0) = 0
    THEN ARRAY['portfolios','projects','sites','programmes','users','goals','benefits','boards','documents','risks']
    ELSE p_kinds END;
  visible_projects uuid[];
  result jsonb := '{}'::jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  admin := public.app_user_is_system_admin(actor);
  visible_projects := public.pmo_member_project_ids(actor);

  IF 'portfolios' = ANY (kinds) THEN
    result := result || jsonb_build_object('portfolios', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar) AS x
        FROM public.pmo_portfolios p
        WHERE (admin OR EXISTS (SELECT 1 FROM public.pmo_portfolio_members m
                                 WHERE m.portfolio_id = p.id AND m.user_id = actor))
          AND (q IS NULL OR p.code ILIKE '%' || q || '%' OR p.name_en ILIKE '%' || q || '%'
               OR coalesce(p.name_ar, '') ILIKE '%' || q || '%')
        ORDER BY p.code LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'projects' = ANY (kinds) THEN
    result := result || jsonb_build_object('projects', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar) AS x
        FROM public.projects p
        WHERE p.id = ANY (visible_projects)
          AND (q IS NULL OR p.code ILIKE '%' || q || '%' OR p.name_en ILIKE '%' || q || '%'
               OR coalesce(p.name_ar, '') ILIKE '%' || q || '%')
        ORDER BY p.code LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'sites' = ANY (kinds) THEN
    result := result || jsonb_build_object('sites', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', s.id, 'code', s.site_code, 'name_en', s.name, 'name_ar', s.name_ar) AS x
        FROM public.sites s
        WHERE s.is_active AND public.app_region_check(s.region_id)
          AND (q IS NULL OR s.site_code ILIKE '%' || q || '%' OR s.name ILIKE '%' || q || '%'
               OR coalesce(s.name_ar, '') ILIKE '%' || q || '%')
        ORDER BY s.site_code LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'programmes' = ANY (kinds) THEN
    result := result || jsonb_build_object('programmes', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', g.id, 'code', g.code, 'name_en', g.name_en, 'name_ar', g.name_ar) AS x
        FROM public.pmo_programmes g
        WHERE (admin OR EXISTS (SELECT 1 FROM public.pmo_portfolio_members m
                                 WHERE m.portfolio_id = g.portfolio_id AND m.user_id = actor))
          AND (q IS NULL OR g.code ILIKE '%' || q || '%' OR g.name_en ILIKE '%' || q || '%'
               OR coalesce(g.name_ar, '') ILIKE '%' || q || '%')
        ORDER BY g.code LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'users' = ANY (kinds) THEN
    result := result || jsonb_build_object('users', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'name_en') FROM (
        SELECT jsonb_build_object('id', u.id, 'code', coalesce(u.employee_id, u.email),
                                  'name_en', u.display_name, 'name_ar', u.display_name) AS x
        FROM public.users u
        WHERE u.status = 'active' AND u.deleted_at IS NULL
          AND (q IS NULL OR u.display_name ILIKE '%' || q || '%' OR u.email ILIKE '%' || q || '%'
               OR coalesce(u.employee_id, '') ILIKE '%' || q || '%')
        ORDER BY u.display_name LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'goals' = ANY (kinds) THEN
    result := result || jsonb_build_object('goals', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'name_en') FROM (
        SELECT jsonb_build_object('id', g.id, 'code', g.period, 'name_en', g.title_en, 'name_ar', g.title_ar) AS x
        FROM public.goals g
        WHERE g.status <> 'closed' AND public.goal_can_read(g.id)
          AND (q IS NULL OR g.title_en ILIKE '%' || q || '%' OR coalesce(g.title_ar, '') ILIKE '%' || q || '%')
        ORDER BY g.title_en LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'benefits' = ANY (kinds) THEN
    result := result || jsonb_build_object('benefits', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', r.entity_id, 'code', r.data ->> 'benefit_code',
                                  'name_en', r.data ->> 'title', 'name_ar', r.data ->> 'title_ar') AS x
        FROM public.register_records r
        WHERE r.register_key = 'benefits_realization' AND r.is_current AND r.state <> 'voided'
          AND public.app_region_read(r.is_global, r.region_id)
          AND (q IS NULL OR coalesce(r.data ->> 'benefit_code', '') ILIKE '%' || q || '%'
               OR coalesce(r.data ->> 'title', '') ILIKE '%' || q || '%')
        ORDER BY r.data ->> 'benefit_code' LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'boards' = ANY (kinds) THEN
    result := result || jsonb_build_object('boards', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', b.id, 'code', b.code, 'name_en', b.name_en, 'name_ar', b.name_ar) AS x
        FROM public.pmo_change_control_boards b
        WHERE b.status = 'active'
          AND (admin OR EXISTS (SELECT 1 FROM public.pmo_portfolio_members m
                                 WHERE m.portfolio_id = b.portfolio_id AND m.user_id = actor))
          AND (q IS NULL OR b.code ILIKE '%' || q || '%' OR b.name_en ILIKE '%' || q || '%'
               OR coalesce(b.name_ar, '') ILIKE '%' || q || '%')
        ORDER BY b.code LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'documents' = ANY (kinds) THEN
    result := result || jsonb_build_object('documents', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'name_en') FROM (
        SELECT jsonb_build_object('id', d.id, 'code', d.stored_name,
                                  'name_en', d.original_name, 'name_ar', d.original_name) AS x
        FROM public.document_files d
        JOIN public.document_slots sl ON sl.id = d.slot_id
        WHERE d.is_current AND d.withdrawn_at IS NULL
          AND (admin OR public.app_region_check(sl.region_id))
          AND (q IS NULL OR d.original_name ILIKE '%' || q || '%' OR d.stored_name ILIKE '%' || q || '%')
        ORDER BY d.original_name LIMIT lim) s), '[]'::jsonb));
  END IF;

  IF 'risks' = ANY (kinds) THEN
    result := result || jsonb_build_object('risks', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'code') FROM (
        SELECT jsonb_build_object('id', r.entity_id, 'code', r.data ->> 'risk_id',
                                  'name_en', r.data ->> 'risk_statement',
                                  'name_ar', r.data ->> 'risk_statement_ar') AS x
        FROM public.register_records r
        WHERE r.register_key = 'risks' AND r.is_current AND r.state <> 'voided'
          AND public.app_region_read(r.is_global, r.region_id)
          AND (q IS NULL OR coalesce(r.data ->> 'risk_id', '') ILIKE '%' || q || '%'
               OR coalesce(r.data ->> 'risk_statement', '') ILIKE '%' || q || '%')
        ORDER BY r.data ->> 'risk_id' LIMIT lim) s), '[]'::jsonb));
  END IF;

  RETURN result;
END $$;

DO $$
DECLARE r text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_pickers_json(text[], text, int) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.pmo_pickers_json(text[], text, int) TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.pmo_pickers_json(text[], text, int) OWNER TO sham_definer';
  END IF;
END $$;

-- DOM-01 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_pickers_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_pickers_json'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
