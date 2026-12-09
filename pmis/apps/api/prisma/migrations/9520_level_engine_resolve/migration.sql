-- 9520_level_engine_resolve (FR-7 phase 2 and 3): one read function that answers, for any workflow task, register record or snag and for a level, which rule
-- decides and who may act. Mirror: db/sql/9520_level_engine_resolve.sql (kept identical to prisma/migrations/9520_level_engine_resolve/migration.sql).
--
-- It only calls the functions the three paths already use: the task path (wf_cell, wf_rule, wf_eligible), the register path (reg_cell, reg_rule, reg_eligible) and
-- the snag path (qc_snag_cell, qc_snag_actors, which already leaves out the people who raised, found or fixed the snag). Nothing that decides who may act is
-- changed, no table is added, nothing is written and nothing is granted beyond EXECUTE on this one function. The gate is the one of level_engine_overview and
-- matrix_simulate: a System Admin or a delegate of the Responsibility Matrix. A test walks the cells and compares this answer with each path's own answer.
-- Not in this phase (they change who may approve and wait for the owner's go): the three paths calling this function, editing the rule, claim, delegate and cover.

CREATE OR REPLACE FUNCTION level_engine_resolve(p_kind text, p_ref uuid, p_level text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; cell uuid; v_rule text; ppl jsonb; excl jsonb := '[]'::jsonb; c record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('matrix', 'view') OR public.app_actor_is_admin('matrix', 'edit')) THEN
    RAISE EXCEPTION 'level resolve: System Admin or a delegate of the Responsibility Matrix required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('task', 'register', 'snag') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'task, register or snag.')));
  END IF;
  IF p_level IS NULL OR p_level NOT IN ('L1', 'L2') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/level', 'invalid', 'L1 or L2.')));
  END IF;
  k := CASE p_level WHEN 'L1' THEN 'entry' ELSE 'approve' END;
  IF p_kind = 'task' THEN
    IF p_ref IS NULL OR NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_ref) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist.'));
    END IF;
    cell := public.wf_cell(p_ref, k);
    v_rule := public.wf_rule(p_ref, k)::text;
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', e.user_id, 'name', u.display_name, 'email', u.email, 'via_group', e.via_group) ORDER BY u.display_name, e.user_id), '[]'::jsonb)
      INTO ppl FROM public.wf_eligible(p_ref, k) e LEFT JOIN public.users u ON u.id = e.user_id;
  ELSIF p_kind = 'register' THEN
    IF p_ref IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = p_ref) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The register record does not exist.'));
    END IF;
    cell := public.reg_cell(p_ref, k);
    v_rule := public.reg_rule(p_ref, k)::text;
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', e.user_id, 'name', u.display_name, 'email', u.email, 'via_group', e.via_group) ORDER BY u.display_name, e.user_id), '[]'::jsonb)
      INTO ppl FROM public.reg_eligible(p_ref, k) e LEFT JOIN public.users u ON u.id = e.user_id;
  ELSE
    IF p_ref IS NULL OR NOT EXISTS (SELECT 1 FROM public.snags s WHERE s.id = p_ref) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The snag does not exist.'));
    END IF;
    cell := public.qc_snag_cell(p_ref, k);
    -- the snag path reads the rule of the approve cell only (an L2 cell set to all members is honoured, Q231); entry is always any one
    v_rule := CASE WHEN k = 'entry' THEN 'any_one'
                   ELSE coalesce((SELECT m.rule::text FROM public.matrix_cells m WHERE m.id = cell), 'any_one') END;
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'name', u.display_name, 'email', u.email, 'via_group', g.via_group) ORDER BY u.display_name, a.user_id), '[]'::jsonb)
      INTO ppl FROM public.qc_snag_actors(p_ref, k) a
      LEFT JOIN public.users u ON u.id = a.user_id
      LEFT JOIN public.qc_snag_eligible(p_ref, k) g ON g.user_id = a.user_id;
    excl := to_jsonb(public.qc_snag_excluded(p_ref));
  END IF;
  SELECT m.region_id, m.task_def_id INTO c FROM public.matrix_cells m WHERE m.id = cell;
  RETURN jsonb_build_object(
    'kind', p_kind, 'ref', p_ref, 'level_code', p_level, 'level_kind', k,
    'cell_id', cell,
    'source', CASE WHEN cell IS NULL THEN 'none' WHEN c.region_id IS NULL THEN 'default' ELSE 'region' END,
    'task_specific', coalesce(c.task_def_id IS NOT NULL, false),
    'rule', CASE WHEN cell IS NULL THEN NULL ELSE v_rule END,
    'people', ppl,
    'excluded_user_ids', excl);
END $$;

DO $$
BEGIN
  ALTER FUNCTION level_engine_resolve(text, uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION level_engine_resolve(text, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION level_engine_resolve(text, uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION level_engine_resolve(text, uuid, text) TO pmis_app;
  END IF;
END $$;
