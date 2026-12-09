-- 9504_definer_doors_c (tighten only): the door rule on sla_rule_in_use, sla_rule_lock_share (gate runs before the row lock), field_has_values, ps_central_items and dash_snapshot_kind_list (dashboard view), team_scope_match_json, fleet_readiness, tpl_columns, wf_weight_totals and wf_sla_weight_items.
-- Same signatures, owners and results; the three bodies that were LANGUAGE sql move to plpgsql so they can raise. Door: a signed-in person, the signed job or a migration (module view where the caller is a screen).
-- EXECUTE is explicit in app_grants.sql (REVOKE FROM PUBLIC, GRANT to sham_app).
-- Mirror: db/sql/9504_definer_doors_c.sql (byte-identical to prisma/migrations/9504_definer_doors_c/migration.sql).

CREATE OR REPLACE FUNCTION sla_rule_in_use(p_rule uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'sla_rule_in_use: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.sla_rules WHERE id = p_rule FOR UPDATE;
  RETURN EXISTS (SELECT 1 FROM public.task_instances WHERE sla_rule_id = p_rule);
END 
$$;

CREATE OR REPLACE FUNCTION sla_rule_lock_share(p_rule uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'sla_rule_lock_share: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.sla_rules WHERE id = p_rule FOR SHARE;
END 
$$;

CREATE OR REPLACE FUNCTION field_has_values(e "FieldEntityType", p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE r boolean;
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'field_has_values: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE custom ? $1)', public.field_table(e)) INTO r USING p_code;
  RETURN r;
END 
$$;

CREATE OR REPLACE FUNCTION ps_central_items(p_on date)
 RETURNS TABLE(item_code text, name_en text, name_ar text, weight numeric, activity_code text, activity_name_en text, activity_name_ar text, sort integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9504, tighten only): the signed job, a migration, or a signed-in person with dashboard view in at least one region.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('dashboard', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'ps_central_items: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN QUERY
SELECT i.code, i.name, i.name_ar, i.weight, a.code, a.name, a.name_ar, (a.sort * 1000 + i.sort)
  FROM public.weight_activities a JOIN public.weight_items i ON i.activity_id = a.id
  WHERE a.weight_set_id = public.weight_set_in_force('project_status', p_on)
    AND jsonb_typeof(i.measure_rule) = 'object' AND coalesce((i.measure_rule ->> 'central')::boolean, false) AND coalesce(i.measure_rule ->> 'method', 'none') <> 'tasks';
END
$$;

CREATE OR REPLACE FUNCTION dash_snapshot_kind_list(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9504, tighten only): the signed job, a migration, or a signed-in person with dashboard view in at least one region.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('dashboard', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'dash_snapshot_kind_list: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(jsonb_build_object('date', q.d, 'kinds', q.kinds,
      'kind', CASE WHEN 'month_end' = ANY (q.kinds) THEN 'month_end' WHEN 'weekly' = ANY (q.kinds) THEN 'weekly' ELSE 'manual' END,
      'rebuilt', public.dash_local_date(q.taken_at) <> q.d, 'taken_at', q.taken_at) ORDER BY q.d DESC), '[]'::jsonb)
  FROM (SELECT s.d, s.taken_at, coalesce((SELECT array_agg(r.kind ORDER BY r.kind) FROM public.dash_snapshot_runs r WHERE r.snapshot_date = s.d), ARRAY[]::text[]) AS kinds
        FROM (SELECT snapshot_date AS d, min(created_at) AS taken_at FROM public.site_snapshots GROUP BY snapshot_date ORDER BY snapshot_date DESC LIMIT p_limit) s) q
  );
END
$$;

CREATE OR REPLACE FUNCTION team_scope_match_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'team_scope_match_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_build_object(
    'specializations', coalesce((SELECT jsonb_agg(t.code ORDER BY t.sort_order, t.code) FROM public.team_specializations t WHERE t.is_active), '[]'::jsonb),
    'groups', '["CW", "TE"]'::jsonb,
    'catalogue', coalesce((SELECT jsonb_agg(jsonb_build_object('code', t.code, 'label_en', t.label_en, 'label_ar', t.label_ar, 'group', t.func_groups[1], 'groups', to_jsonb(t.func_groups),
                                                               'aliases', to_jsonb(t.aliases), 'is_active', t.is_active) ORDER BY t.is_active DESC, t.sort_order, t.code)
                           FROM public.team_specializations t), '[]'::jsonb),
    'scopes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'scope', s.scope, 'exempt', s.exempt,
               'allowed', coalesce((SELECT jsonb_agg(c.specialization ORDER BY t.sort_order, t.code) FROM public.team_scope_match c
                                    JOIN public.team_specializations t ON t.code = c.specialization AND t.is_active WHERE c.scope = s.scope AND c.allowed), '[]'::jsonb),
               'allowed_groups', coalesce((SELECT jsonb_agg(g.func_group ORDER BY g.func_group) FROM public.team_scope_match_groups g WHERE g.scope = s.scope), '[]'::jsonb))
             ORDER BY s.sort_order, s.scope COLLATE "C")
      FROM public.team_scope_match_scopes s), '[]'::jsonb),
    'version', m.version, 'updated_at', m.updated_at, 'updated_by', m.updated_by)
  FROM public.team_scope_match_meta m WHERE m.id
  );
END
$$;

CREATE OR REPLACE FUNCTION fleet_readiness(p_entity uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'fleet_readiness: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT c || jsonb_build_object('ready_date', CASE WHEN c ->> 'readiness' = 'ready_to_mobilize' THEN (SELECT ar.ready_date FROM public.assignment_readiness ar WHERE ar.procurement_entity_id = p_entity) END)
  FROM (SELECT public.fleet_readiness_calc(p_entity) AS c) x
  );
END
$$;

CREATE OR REPLACE FUNCTION tpl_columns(p_register text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'tpl_columns: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(CASE WHEN t.e ->> 'kind' = 'field'
      THEN t.e || jsonb_build_object('data_type', (SELECT public.rcol_eff_type(f.field_type, f.options) FROM public.register_fields f WHERE f.register_key = p_register AND f.code = t.e ->> 'code'))
      ELSE t.e END ORDER BY t.o), '[]'::jsonb)
  FROM jsonb_array_elements(public.tpl_columns_core(p_register)) WITH ORDINALITY AS t(e, o)
  );
END
$$;

CREATE OR REPLACE FUNCTION wf_weight_totals(p_wf uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'wf_weight_totals: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(jsonb_build_object('group', s.g, 'total', s.t, 'tasks', s.n, 'ok', s.t = 100) ORDER BY s.g), '[]'::jsonb)
  FROM (SELECT td.weight_group AS g, sum(td.weight_value) AS t, count(*) AS n
        FROM public.task_definitions td
        WHERE td.workflow_id = p_wf AND td.is_active AND td.counts_in_weight AND td.weight_group IS NOT NULL
        GROUP BY td.weight_group) s
  );
END
$$;

CREATE OR REPLACE FUNCTION wf_sla_weight_items(p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  -- door rule (9504, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'wf_sla_weight_items: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(s.x ORDER BY s.x ->> 'task_code'), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object('task_code', td.code, 'counts_in_weight', td.counts_in_weight, 'weight_value', td.weight_value, 'weight_group', td.weight_group, 'est_man_days', td.est_man_days, 'planned_duration_days', td.planned_duration_days,
      'suggested_weight', CASE WHEN td.counts_in_weight AND td.weight_group IS NOT NULL AND td.est_man_days IS NOT NULL AND td.est_man_days > 0
        AND sum(td.est_man_days) OVER (PARTITION BY td.workflow_id, td.weight_group) > 0
        THEN round(100 * td.est_man_days / sum(td.est_man_days) OVER (PARTITION BY td.workflow_id, td.weight_group), 1) END,
      'sla', (SELECT public.wf_sla_rule_json(r, td.code) FROM public.sla_rules r
              WHERE r.task_def_id = td.id AND r.scenario IS NULL AND r.region_id IS NULL AND r.effective_to IS NULL AND r.is_active
              ORDER BY r.effective_from DESC LIMIT 1)) AS x
    FROM public.task_definitions td JOIN public.workflow_definitions w ON w.id = td.workflow_id
    WHERE w.version = p_version AND td.is_active
  ) s
  );
END
$$;
