-- 3913_level_engine_resolve (FR-7 phases 2 and 3): one read function that answers, for a workflow task, a register record or a snag, which cell, which rule
-- and which people hold a level. Mirror: db/sql/3913_level_engine_resolve.sql (kept identical to prisma/migrations/3913_level_engine_resolve/migration.sql).
--
-- level_engine_people is the internal people list (no gate, no grant beyond the definer); level_engine_resolve wraps it behind the gate.
-- It only calls the functions that already decide (wf_cell, wf_rule, wf_eligible, reg_cell, reg_rule, reg_eligible, qc_snag_cell, qc_snag_actors); it stores
-- nothing, changes no table and no deciding function, and adds no table, role or permission key. Gate: System Admin or a delegate of the Responsibility
-- Matrix (same as level_engine_overview). Levels: entry, review, approve (review only for snags and tasks that have it). A snag's people are its actors (the eligible holders less the people excluded from approving), as the snag path reads them.

CREATE OR REPLACE FUNCTION level_engine_people(p_kind text, p_ref uuid, p_level text) RETURNS TABLE (user_id uuid, via_group uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_kind = 'task' THEN RETURN QUERY SELECT e.user_id, e.via_group FROM public.wf_eligible(p_ref, p_level) e;
  ELSIF p_kind = 'register' THEN RETURN QUERY SELECT e.user_id, e.via_group FROM public.reg_eligible(p_ref, p_level) e;
  ELSIF p_kind = 'snag' THEN
    RETURN QUERY SELECT e.user_id, e.via_group FROM public.qc_snag_eligible(p_ref, p_level) e
      WHERE p_level <> 'approve' OR e.user_id = ANY (SELECT a.user_id FROM public.qc_snag_actors(p_ref, p_level) a);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION level_engine_resolve(p_kind text, p_ref uuid, p_level text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cell uuid; rl text; ppl jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('matrix', 'view') OR public.app_actor_is_admin('matrix', 'edit')) THEN
    RAISE EXCEPTION 'level resolve: System Admin or a delegate of the Responsibility Matrix required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('task', 'register', 'snag') THEN
    RAISE EXCEPTION 'level resolve: kind must be task, register or snag' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_level IS NULL OR p_level NOT IN ('entry', 'review', 'approve') THEN
    RAISE EXCEPTION 'level resolve: level must be entry, review or approve' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_kind = 'task' THEN
    cell := public.wf_cell(p_ref, p_level); rl := public.wf_rule(p_ref, p_level)::text;
  ELSIF p_kind = 'register' THEN
    cell := public.reg_cell(p_ref, p_level); rl := public.reg_rule(p_ref, p_level)::text;
  ELSE
    cell := public.qc_snag_cell(p_ref, p_level);
    rl := coalesce((SELECT c.rule::text FROM public.matrix_cells c WHERE c.id = cell), 'any_one');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', e.user_id, 'via_group', e.via_group) ORDER BY e.user_id, e.via_group), '[]'::jsonb)
    INTO ppl FROM public.level_engine_people(p_kind, p_ref, p_level) e;
  RETURN jsonb_build_object('kind', p_kind, 'ref', p_ref, 'level', p_level, 'cell_id', cell, 'rule', rl, 'people', ppl);
END $$;

DO $$
BEGIN
  ALTER FUNCTION level_engine_people(text, uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION level_engine_people(text, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION level_engine_people(text, uuid, text) TO pmis_definer;
  ALTER FUNCTION level_engine_resolve(text, uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION level_engine_resolve(text, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION level_engine_resolve(text, uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION level_engine_resolve(text, uuid, text) TO pmis_app;
  END IF;
END $$;
