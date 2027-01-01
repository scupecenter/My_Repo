-- 202701011402_goals_record_pages_doors (P0 applied-migration repair, carrier
-- #4094): actor/job doors on the goal and record-page functions. This content
-- previously edited the already-applied migration 4245 in place; 4245 is
-- restored byte-for-byte to main and the gates land here as a new migration
-- instead. Mirror: db/sql/202701011402_goals_record_pages_doors.sql
-- (byte-identical). Definitions are the carrier's, unchanged apart from the
-- gates: goal_key_result_refresh and goal_tree require a signed-in actor;
-- goal_health and record_page_get accept a signed-in actor or a signed job
-- context. Grants stay closed: PUBLIC revoked, sham_app/pmis_app only.

CREATE OR REPLACE FUNCTION public.goal_key_result_refresh(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE kr public.goal_key_results%ROWTYPE; val numeric; total bigint;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO kr FROM public.goal_key_results WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such key result.')); END IF;
  IF NOT public.goal_may_edit((SELECT owner_user_id FROM public.goals WHERE id = kr.goal_id)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such key result.'));
  END IF;
  IF kr.source_register IS NULL THEN RETURN jsonb_build_object('id', p_id, 'current', kr.current); END IF;
  IF kr.metric = 'count' THEN
    SELECT count(*) INTO val FROM public.register_records r WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided'
      AND r.data @> kr.source_filter AND public.app_region_read(r.is_global, r.region_id);
  ELSIF kr.metric = 'pct' THEN
    SELECT count(*) INTO total FROM public.register_records r WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided'
      AND public.app_region_read(r.is_global, r.region_id);
    SELECT count(*) INTO val FROM public.register_records r WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided'
      AND r.data @> kr.source_filter AND public.app_region_read(r.is_global, r.region_id);
    val := CASE WHEN total = 0 THEN 0 ELSE val * 100.0 / total END;
  ELSIF kr.metric = 'sum' THEN
    SELECT coalesce(sum((r.data ->> kr.source_field)::numeric), 0) INTO val FROM public.register_records r
     WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided' AND r.data @> kr.source_filter
       AND (r.data ->> kr.source_field) ~ '^-?\d+(\.\d+)?$' AND public.app_region_read(r.is_global, r.region_id);
  ELSE
    SELECT coalesce(avg((r.data ->> kr.source_field)::numeric), 0) INTO val FROM public.register_records r
     WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided' AND r.data @> kr.source_filter
       AND (r.data ->> kr.source_field) ~ '^-?\d+(\.\d+)?$' AND public.app_region_read(r.is_global, r.region_id);
  END IF;
  UPDATE public.goal_key_results SET current = val, updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'current', val);
END $$;

CREATE OR REPLACE FUNCTION public.goal_health(p_goal_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE prog numeric;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'goal_health: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.goals WHERE id = p_goal_id) OR NOT public.goal_can_read(p_goal_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  SELECT coalesce(avg(CASE WHEN target = 0 THEN CASE WHEN current > 0 THEN 1 ELSE 0 END ELSE least(current / target, 1) END), 0) * 100
    INTO prog FROM public.goal_key_results WHERE goal_id = p_goal_id;
  RETURN jsonb_build_object('id', p_goal_id, 'progress_pct', round(prog, 1),
    'status', CASE WHEN prog >= 70 THEN 'on_track' WHEN prog >= 40 THEN 'at_risk' ELSE 'off_track' END,
    'key_results', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'progress_pct',
        round(CASE WHEN target = 0 THEN CASE WHEN current > 0 THEN 100 ELSE 0 END ELSE least(current / target, 1) * 100 END, 1))), '[]'::jsonb)
      FROM public.goal_key_results WHERE goal_id = p_goal_id));
END $$;

CREATE OR REPLACE FUNCTION public.goal_tree() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (WITH RECURSIVE t AS (
    SELECT g.*, 1 AS depth FROM public.goals g WHERE g.parent_goal_id IS NULL
    UNION ALL
    SELECT g.*, t.depth + 1 FROM public.goals g JOIN t ON t.id = g.parent_goal_id WHERE t.depth < 20
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'title_en', title_en, 'title_ar', title_ar, 'owner_user_id', owner_user_id,
    'period', period, 'parent_goal_id', parent_goal_id, 'status', status) ORDER BY period, title_en), '[]'::jsonb) FROM t WHERE public.goal_can_read(t.id));
END $$;

CREATE OR REPLACE FUNCTION public.record_page_get(p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; pg public.record_pages%ROWTYPE;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_page_get: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO rec FROM public.register_records WHERE entity_id = p_entity AND is_current;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT public.app_region_read(rec.is_global, rec.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  SELECT * INTO pg FROM public.record_pages WHERE entity_id = p_entity;
  RETURN jsonb_build_object('entity_id', p_entity, 'blocks', coalesce(pg.blocks, '[]'::jsonb), 'version', coalesce(pg.version, 0));
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.goal_key_result_refresh(uuid), public.goal_health(uuid),
    public.goal_tree(), public.record_page_get(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.goal_key_result_refresh(uuid), public.goal_health(uuid),
      public.goal_tree(), public.record_page_get(uuid) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.goal_key_result_refresh(uuid), public.goal_health(uuid),
      public.goal_tree(), public.record_page_get(uuid) TO pmis_app;
  END IF;
END $$;
