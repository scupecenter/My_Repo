-- CORE-12: correct 26 PL/pgSQL functions that failed when their code path
-- was reached (wrong columns, ambiguous names, text appended to arrays,
-- wrong types, and faults hidden by exception handlers). Each function is
-- replaced with its current body plus the minimal correction; owners and
-- ACLs are preserved by CREATE OR REPLACE. perf_settings_* were corrected
-- in 202612311241 (DOM-34) and register_approval_task_link_trg in
-- 202612311244 (LINK-04), so they are not repeated here. The plpgsql_check
-- gate that keeps this class of fault out is CORE-17.

CREATE OR REPLACE FUNCTION public.pmo_gate_executions_json(p_state text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', q.decision_id, 'decision_id', q.decision_id, 'subject_kind', q.subject_kind,
      'subject_id', q.subject_id, 'requested_action', q.requested_action,
      'state', q.state, 'requested_by', q.requested_by,
      'requested_at', q.requested_at, 'gate_key', d.gate_key,
      'decision', d.decision, 'note', d.note, 'evidence', d.evidence)
      ORDER BY q.requested_at)
    FROM public.pmo_gate_execution_queue q
    LEFT JOIN public.pmo_stage_gate_decisions d ON d.id = q.decision_id
    WHERE p_state IS NULL OR q.state = p_state), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.link_rule_open_drafts(p_source uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  src public.register_records%ROWTYPE; rule record; data jsonb; k text;
  rid uuid; opened int := 0; dedupe text; who uuid; levels int;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = p_source OR entity_id = p_source
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF src.state <> 'approved' THEN
    RETURN jsonb_build_object('opened', 0, 'skipped', 'not_approved',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  FOR rule IN
    SELECT * FROM public.automation_link_rules r
     WHERE r.enabled AND r.action_kind = 'open_draft'
       AND r.register_key = src.register_key
       AND (r.record_type = '' OR r.record_type = coalesce(src.record_type, ''))
     ORDER BY r.sort_order
  LOOP
    dedupe := 'link-rule:' || rule.id::text || ':' || src.entity_id::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(dedupe, 0));
    IF EXISTS (SELECT 1 FROM public.register_records x
                WHERE x.register_key = rule.target_register
                  AND x.custom -> 'link_rule' ->> 'dedupe' = dedupe) THEN
      CONTINUE;
    END IF;
    data := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(rule.prefill) LOOP
      IF src.data ? (rule.prefill ->> k) THEN
        data := data || jsonb_build_object(k, src.data -> (rule.prefill ->> k));
      END IF;
    END LOOP;
    IF rule.link_field IS NOT NULL THEN
      data := data || jsonb_build_object(rule.link_field, src.entity_id::text);
    END IF;
    SELECT coalesce(d.approval_levels, 2) INTO levels
      FROM public.register_definitions d WHERE d.register_key = rule.target_register;
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global,
       is_current, state, current_level, levels_required, data, custom,
       created_by, level_opened_at, source)
    VALUES (gen_random_uuid(), rule.target_register,
       nullif(rule.record_type, ''), src.site_id, src.region_id,
       src.site_id IS NULL, false, 'entry', 1, coalesce(levels, 2), data,
       jsonb_build_object('link_rule', jsonb_build_object(
         'dedupe', dedupe, 'rule_id', rule.id,
         'source_entity_id', src.entity_id, 'can_execute', false)),
       who, now(), 'automation')
    RETURNING id INTO rid;
    IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
      EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
        USING rid, who;
    END IF;
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text,
            'link_rules', 'link_rule_draft_opened',
            jsonb_build_object('rule_id', rule.id, 'source_entity_id', src.entity_id,
              'target_register', rule.target_register, 'draft_id', rid,
              'can_execute', false),
            public.automation_event_subject_key(
              jsonb_build_object('source_entity_id', src.entity_id::text),
              'link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text))
    ON CONFLICT (dedupe_key) DO NOTHING;
    opened := opened + 1;
  END LOOP;
  RETURN jsonb_build_object('opened', opened, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.record_lineage(p_kind text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k record; ver text; last_audit jsonb;
BEGIN
  SELECT * INTO k FROM public.entity_kinds WHERE is_active AND (kind = p_kind OR source_table = p_kind) LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'known', false); END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns c
             JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
             JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
             WHERE c.table_schema='public' AND c.table_name=k.source_table AND c.column_name='version') THEN
    EXECUTE format('SELECT version::text FROM public.%I WHERE %I::text = $1', k.source_table, k.id_column) INTO ver USING p_id;
  END IF;
  SELECT jsonb_build_object('action', a.action, 'at', a.at) INTO last_audit
    FROM public.audit_log a WHERE a.entity_id::text = p_id ORDER BY a.at DESC LIMIT 1;
  RETURN jsonb_build_object('kind', k.kind, 'id', p_id, 'known', true,
    'source_table', k.source_table, 'version', ver, 'last_audit', last_audit,
    'valid', public.entity_ref_valid(p_kind, p_id));
END $$;

CREATE OR REPLACE FUNCTION public.excel_retention_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; n integer;
BEGIN
  PERFORM public.arc19_caller_check('excel_retention_purge');
  days := greatest(1, coalesce((public.excel_security_cfg() ->> 'retention_days')::integer, 30));
  DELETE FROM public.system_log
   WHERE context ->> 'excel_artefact' = 'true'
     AND at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.access_explain(p_user uuid, p_module text, p_action "PermissionAction") RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sources jsonb := '[]'::jsonb; r record; regions jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF actor IS DISTINCT FROM p_user AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin explains someone else''s access.'));
  END IF;
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.status = 'active') THEN
    PERFORM public.wfe_err1('/user_id', 'not_found', 'No active user with this id.');
  END IF;
  IF public.app_user_is_system_admin(p_user) THEN
    sources := sources || jsonb_build_array(jsonb_build_object('source', 'system_admin', 'detail', 'Member of the System Admins group'));
  END IF;
  FOR r IN
    SELECT d.id, d.is_full, d.all_regions, d.from_user_id,
           (SELECT array_agg(DISTINCT dg.module_key) FROM public.delegation_grants dg
             WHERE dg.delegation_id = d.id AND dg.action = p_action
               AND (dg.module_key = '*' OR p_module = dg.module_key OR p_module LIKE dg.module_key || '.%')) AS grants,
           (SELECT array_agg(dr.region_id) FROM public.delegation_regions dr WHERE dr.delegation_id = d.id) AS region_ids
    FROM public.app_user_delegations(p_user) x(id)
    JOIN public.delegations d ON d.id = x.id
    WHERE d.is_full OR public.deleg_covers(d.id, p_module, p_action)
  LOOP
    regions := CASE WHEN r.all_regions THEN to_jsonb('*'::text) ELSE coalesce(to_jsonb(r.region_ids), '[]'::jsonb) END;
    sources := sources || jsonb_build_array(jsonb_build_object(
      'source', 'delegation', 'grantor', public.wfe_user_ref(r.from_user_id), 'full', r.is_full,
      'grants', coalesce(to_jsonb(r.grants), '[]'::jsonb), 'regions', regions));
  END LOOP;
  FOR r IN
    SELECT a.id, ro.code AS role_code, ro.name_en AS role_name, a.all_regions,
           (SELECT array_agg(ar.region_id) FROM public.user_role_assignment_regions ar WHERE ar.assignment_id = a.id) AS region_ids,
           (SELECT jsonb_agg(DISTINCT pp.name_en) FROM public.user_role_assignment_profiles ap
              JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
              JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                AND (g.module_key = '*' OR p_module = g.module_key OR p_module LIKE g.module_key || '.%')
             WHERE ap.assignment_id = a.id
               AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                      WHERE m.assignment_id = a.id AND m.module_key = split_part(g.module_key, '.', 1)))) AS profiles,
           (SELECT array_agg(DISTINCT g.module_key) FROM public.user_role_assignment_profiles ap
              JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
              JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                AND (g.module_key = '*' OR p_module = g.module_key OR p_module LIKE g.module_key || '.%')
             WHERE ap.assignment_id = a.id
               AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                      WHERE m.assignment_id = a.id AND m.module_key = split_part(g.module_key, '.', 1)))) AS grants
    FROM public.user_role_assignments a
    JOIN public.users u ON u.id = a.user_id AND u.status = 'active'
    JOIN public.roles ro ON ro.id = a.role_id
    WHERE a.user_id = p_user AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
  LOOP
    IF r.grants IS NULL THEN CONTINUE; END IF;
    regions := CASE WHEN r.all_regions THEN to_jsonb('*'::text) ELSE coalesce(to_jsonb(r.region_ids), '[]'::jsonb) END;
    sources := sources || jsonb_build_array(jsonb_build_object(
      'source', 'assignment', 'role', r.role_code, 'role_name', r.role_name,
      'profiles', coalesce(r.profiles, '[]'::jsonb), 'grants', to_jsonb(r.grants), 'regions', regions));
  END LOOP;
  RETURN jsonb_build_object(
    'user', public.wfe_user_ref(p_user), 'module', p_module, 'action', p_action::text,
    'allowed', public.app_has_permission(p_user, p_module, p_action), 'sources', sources);
END $$;

CREATE OR REPLACE FUNCTION public.admin_sla_rule_save(p_version integer, p_etag integer, p_task text, p_payload jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; t public.task_definitions%ROWTYPE; cur public.sla_rules%ROWTYPE; cal uuid; nr public.sla_rules%ROWTYPE;
  mn integer; mx integer; st text; v_unit text; wp integer; before_ jsonb := NULL; cal_code text; today date := current_date; found_cur boolean := false;
  owner_r text; esc_r text; pause_w boolean;
BEGIN
  PERFORM public.wfe_require('sla_rules', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The SLA rule is an object.'); END IF;
  w := public.wfe_lock(p_version, p_etag);
  SELECT * INTO t FROM public.task_definitions WHERE workflow_id = w.id AND code = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist in this version.')); END IF;
  mn := (p_payload ->> 'min_working_days')::integer; mx := (p_payload ->> 'max_working_days')::integer;
  IF mn IS NULL OR mx IS NULL OR mn < 0 OR mx < mn OR mx > 365 THEN PERFORM public.wfe_err1('/max_working_days', 'invalid', 'Use 0 <= min <= max <= 365.'); END IF;
  st := coalesce(p_payload ->> 'start_event', '');
  IF NOT public.sla_start_ref_valid(st, w.id) THEN PERFORM public.wfe_err1('/start_event', 'invalid', 'The start event is not known in this version.'); END IF;
  v_unit := coalesce(p_payload ->> 'unit', 'working');
  IF v_unit NOT IN ('working', 'calendar') THEN PERFORM public.wfe_err1('/unit', 'invalid', 'The unit is working or calendar days.'); END IF;
  cal_code := coalesce(p_payload ->> 'calendar_code', 'default');
  SELECT id INTO cal FROM public.work_calendars WHERE code = cal_code;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/calendar_code', 'invalid', 'The calendar does not exist.'); END IF;
  wp := CASE WHEN p_payload ->> 'warning_pct' IS NULL THEN NULL ELSE (p_payload ->> 'warning_pct')::integer END;
  IF wp IS NOT NULL AND (wp < 0 OR wp > 100) THEN PERFORM public.wfe_err1('/warning_pct', 'invalid', 'The warning threshold is 0 to 100 percent.'); END IF;
  owner_r := nullif(btrim(coalesce(p_payload ->> 'breach_owner_role', '')), '');
  esc_r := nullif(btrim(coalesce(p_payload ->> 'escalation_role', '')), '');
  pause_w := coalesce((p_payload ->> 'pause_on_client_wait')::boolean, false);

  SELECT * INTO cur FROM public.sla_rules
    WHERE task_def_id = t.id AND scenario IS NULL AND region_id IS NULL AND is_active AND effective_from <= today AND (effective_to IS NULL OR effective_to > today)
    ORDER BY effective_from DESC LIMIT 1;
  found_cur := FOUND;
  IF found_cur THEN before_ := public.wf_sla_rule_json(cur, p_task); END IF;

  IF found_cur AND cur.effective_from = today AND NOT public.sla_rule_in_use(cur.id) THEN
    -- same-day correction of a row no task has used yet: updated in place
    UPDATE public.sla_rules SET min_working_days = mn, max_working_days = mx, start_event = st, start_ref = st, calendar_id = cal, unit = v_unit,
      warning_pct = wp, breach_owner_role = owner_r, escalation_role = esc_r, pause_on_client_wait = pause_w,
      reason = btrim(p_reason), changed_by = public.app_actor(), changed_at = now()
      WHERE id = cur.id RETURNING * INTO nr;
  ELSE
    -- a new version: the open row ends the day before today's, the new row starts today (the tasks that took the old row keep it)
    IF found_cur THEN UPDATE public.sla_rules SET effective_to = today WHERE id = cur.id; END IF;
    INSERT INTO public.sla_rules (task_def_id, min_working_days, max_working_days, start_event, start_ref, scenario, region_id, calendar_id, effective_from,
      reason, changed_by, unit, warning_pct, breach_owner_role, escalation_role, pause_on_client_wait, is_active)
    VALUES (t.id, mn, mx, st, st, NULL, NULL, cal, today, btrim(p_reason), public.app_actor(), v_unit, wp, owner_r, esc_r, pause_w, true)
    RETURNING * INTO nr;
  END IF;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('sla_rule_saved', 'sla_rule', p_task, before_, public.wf_sla_rule_json(nr, p_task), p_reason);
  RETURN jsonb_build_object('rule', public.wf_sla_rule_json(nr, p_task), 'weight_totals', public.wf_weight_totals(w.id), 'version', w.version);
END $$;

CREATE OR REPLACE FUNCTION public.rollout_plan_apply(p_plan uuid, p_body jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; p public.rollout_plans%ROWTYPE; doc jsonb;
  l public.rollout_plan_lines%ROWTYPE; s public.sites%ROWTYPE; td record;
  ti public.task_instances%ROWTYPE; wn public.pmo_wbs_nodes%ROWTYPE; v_parent_id uuid;
  created_tasks int := 0; created_nodes int := 0; updated int := 0; skipped int := 0; errors int := 0;
  dep text; from_node uuid; to_node uuid; v_summary jsonb;
BEGIN
  regs := public.rollout_scope(true);
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p.status = 'applied' THEN
    RETURN jsonb_build_object('id', p.id, 'status', 'applied', 'v_summary', p.v_summary, 'idempotent_replay', true);
  END IF;
  doc := public.rollout_effective_settings(p.project_id, NULL);
  IF coalesce((doc #>> '{approval,require_approval}')::boolean, true) AND p.status <> 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','The plan must be approved before it is applied.'));
  END IF;
  IF p.status NOT IN ('approved','previewed') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','Only an approved (or, with approval off, previewed) plan can be applied.'));
  END IF;
  IF coalesce((doc #>> '{generation,create_wbs_nodes}')::boolean, true)
     AND coalesce((doc #>> '{generation,require_wbs_enabled}')::boolean, true)
     AND to_regprocedure('public.pmo_wbs_enabled()') IS NOT NULL AND NOT public.pmo_wbs_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','WBS is off (ui.features pmo_wbs); enable it or switch require_wbs_enabled off in the rollout settings.'));
  END IF;
  FOR l IN SELECT * FROM public.rollout_plan_lines WHERE plan_id = p.id ORDER BY line_no LOOP
    IF l.diff_action IN ('error','conflict') OR l.site_id IS NULL THEN errors := errors + 1; CONTINUE; END IF;
    IF l.diff_action = 'skip_done' THEN skipped := skipped + 1; CONTINUE; END IF;
    SELECT * INTO s FROM public.sites WHERE id = l.site_id;
    IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN errors := errors + 1; CONTINUE; END IF;
    SELECT td2.id, td2.approval_levels, st.approval_levels AS stage_levels INTO td
      FROM public.task_definitions td2 JOIN public.stage_definitions st ON st.id = td2.stage_id
     WHERE td2.workflow_id = s.workflow_version_id AND td2.code = l.activity_code AND td2.is_active;
    IF td.id IS NULL THEN errors := errors + 1; CONTINUE; END IF;
    -- The one site-task engine: ensure exactly one task_instance for this site and template.
    SELECT * INTO ti FROM public.task_instances WHERE site_id = s.id AND task_def_id = td.id FOR UPDATE;
    IF coalesce((doc #>> '{generation,create_task_instances}')::boolean, true) THEN
      IF ti.id IS NULL THEN
        INSERT INTO public.task_instances (site_id, region_id, task_def_id, state, levels_required,
            planned_start, planned_date, baseline_date, updated_at)
        VALUES (s.id, s.region_id, td.id, 'locked', coalesce(td.approval_levels, td.stage_levels),
            l.planned_start, l.planned_finish, l.planned_finish, now())
        ON CONFLICT (site_id, task_def_id) DO NOTHING RETURNING * INTO ti;
        IF ti.id IS NULL THEN
          SELECT * INTO ti FROM public.task_instances WHERE site_id = s.id AND task_def_id = td.id;
        ELSE
          created_tasks := created_tasks + 1;
        END IF;
      ELSIF ti.state <> 'approved' AND coalesce((doc #>> '{generation,update_planned_dates}')::boolean, true) THEN
        UPDATE public.task_instances SET planned_start = coalesce(l.planned_start, planned_start),
          planned_date = coalesce(l.planned_finish, planned_date), updated_at = now(),
          version = version + 1 WHERE id = ti.id RETURNING * INTO ti;
        updated := updated + 1;
      END IF;
    END IF;
    -- The one WBS engine: ensure exactly one live node for this site and code.
    SELECT * INTO wn FROM public.pmo_wbs_nodes WHERE site_id = s.id AND removed_at IS NULL
      AND code = coalesce(l.wbs_code, l.activity_code) FOR UPDATE;
    IF coalesce((doc #>> '{generation,create_wbs_nodes}')::boolean, true) THEN
      v_parent_id := NULL;
      IF l.parent_wbs_code IS NOT NULL THEN
        SELECT id INTO v_parent_id FROM public.pmo_wbs_nodes WHERE site_id = s.id
          AND removed_at IS NULL AND code = l.parent_wbs_code;
      END IF;
      IF wn.id IS NULL THEN
        INSERT INTO public.pmo_wbs_nodes (site_id, parent_id, code, name, name_ar, milestone_code,
            planned_start, planned_finish, duration_days, effort_days, skill_code, status,
            created_by, updated_by)
        VALUES (s.id, v_parent_id, coalesce(l.wbs_code, l.activity_code),
            coalesce(l.activity_name_en, l.activity_code), l.activity_name_ar, l.milestone_code,
            l.planned_start, l.planned_finish, l.duration_days, l.effort_days, l.skill_code,
            'planned', actor, actor)
        ON CONFLICT (site_id, code) WHERE removed_at IS NULL DO NOTHING
        RETURNING * INTO wn;
        IF wn.id IS NULL THEN
          SELECT * INTO wn FROM public.pmo_wbs_nodes WHERE site_id = s.id AND removed_at IS NULL
            AND code = coalesce(l.wbs_code, l.activity_code);
        ELSE
          created_nodes := created_nodes + 1;
        END IF;
      ELSIF wn.status <> 'done' AND coalesce((doc #>> '{generation,update_planned_dates}')::boolean, true) THEN
        UPDATE public.pmo_wbs_nodes SET parent_id = coalesce(v_parent_id, parent_id),
          planned_start = coalesce(l.planned_start, planned_start),
          planned_finish = coalesce(l.planned_finish, planned_finish),
          duration_days = l.duration_days, effort_days = l.effort_days,
          milestone_code = coalesce(l.milestone_code, milestone_code),
          version = version + 1, updated_by = actor, updated_at = now()
        WHERE id = wn.id RETURNING * INTO wn;
      END IF;
    END IF;
    UPDATE public.rollout_plan_lines SET generated_task_id = ti.id, generated_wbs_node_id = wn.id,
      updated_at = now() WHERE id = l.id;
  END LOOP;
  -- Sequence: predecessor activity codes become WBS dependencies (FS) inside the same site.
  FOR l IN SELECT * FROM public.rollout_plan_lines WHERE plan_id = p.id
             AND generated_wbs_node_id IS NOT NULL
             AND jsonb_array_length(predecessor_activity_codes) > 0 LOOP
    to_node := l.generated_wbs_node_id;
    FOR dep IN SELECT value FROM jsonb_array_elements_text(l.predecessor_activity_codes) LOOP
      SELECT generated_wbs_node_id INTO from_node FROM public.rollout_plan_lines
       WHERE plan_id = p.id AND site_id = l.site_id AND activity_code = dep
         AND generated_wbs_node_id IS NOT NULL LIMIT 1;
      IF from_node IS NOT NULL AND from_node <> to_node THEN
        INSERT INTO public.pmo_wbs_dependencies (from_node_id, to_node_id, kind, lag_days, created_by, updated_by)
        VALUES (from_node, to_node, 'FS', 0, actor, actor)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;
  v_summary := jsonb_build_object('created_tasks', created_tasks, 'created_wbs_nodes', created_nodes,
    'updated', updated, 'skip_done', skipped, 'errors', errors, 'diff', p.diff);
  UPDATE public.rollout_plans SET status = 'applied', summary = v_summary,
    applied_by = actor, applied_at = now(), row_version = row_version + 1, updated_at = now()
  WHERE id = p.id;
  -- Older applied versions of the same plan code are superseded, never deleted.
  UPDATE public.rollout_plans SET status = 'superseded', updated_at = now()
   WHERE project_id = p.project_id AND code = p.code AND id <> p.id AND status = 'applied';
  PERFORM public.log_audit_write('rollout_plan_apply', 'rollout_plan', p.id::text,
    jsonb_build_object('status', p.status), v_summary, nullif(btrim(coalesce(p_body ->> 'reason','')), ''));
  RETURN jsonb_build_object('id', p.id, 'status', 'applied', 'v_summary', v_summary,
    'idempotent_replay', false, 'emit', public.rollout_emit_event(p.id, 'rollout_plan_applied'));
END $$;

CREATE OR REPLACE FUNCTION public.steering_deliver_baseline_effect(p_effect public.steering_effects,
    p_submission public.steering_submissions, p_cfg jsonb, p_actor uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cr uuid; v_code text; prev uuid; draft uuid; nver int; reg uuid;
BEGIN
  PERFORM public.arc19_caller_check('steering_deliver_baseline_effect');
  IF p_effect.result ? 'change_request_id' AND p_effect.result ? 'new_baseline_version_id' THEN
    RETURN p_effect.result;
  END IF;
  IF to_regclass('public.pmo_change_requests') IS NULL OR to_regclass('public.baseline_versions') IS NULL THEN
    RAISE EXCEPTION 'baseline/CCB owner tables missing';
  END IF;
  reg := p_submission.register_record_id;
  cr := p_submission.change_id;
  IF cr IS NULL AND reg IS NOT NULL THEN
    SELECT id INTO cr FROM public.pmo_change_requests WHERE register_record_id = reg LIMIT 1;
  END IF;
  IF cr IS NULL THEN
    SELECT id INTO cr FROM public.pmo_change_requests
     WHERE steering_submission_id = p_submission.id
        OR impact_jsonb @> jsonb_build_array(jsonb_build_object('steering_effect_key', p_effect.effect_key))
     ORDER BY created_at LIMIT 1;
  END IF;
  prev := coalesce(p_submission.baseline_version_id,
    (SELECT id FROM public.baseline_versions WHERE status = 'approved'
      AND project_id IS NOT DISTINCT FROM p_submission.project_id ORDER BY version DESC LIMIT 1));
  IF cr IS NULL THEN
    IF p_submission.board_id IS NULL OR p_submission.portfolio_id IS NULL THEN
      RAISE EXCEPTION 'baseline_target_missing: board_id and portfolio_id are required for a change decision';
    END IF;
    IF prev IS NULL THEN RAISE EXCEPTION 'baseline_target_missing: no approved baseline to preserve'; END IF;
    v_code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (code, board_id, portfolio_id, project_id, gate_code,
        baseline_version_id, title, kind, description, impact_jsonb, status, requested_by, decided_by, decided_at,
        amount, currency, schedule_delta_days, steering_submission_id, register_record_id)
    VALUES (v_code, p_submission.board_id, p_submission.portfolio_id, p_submission.project_id,
      p_submission.gate_ref, prev, left(p_submission.title, 300),
      CASE WHEN p_submission.schedule_delta_days IS NOT NULL THEN 'schedule' ELSE 'other' END,
      left(coalesce(nullif(p_submission.summary,''), p_submission.title), 2000),
      jsonb_build_array(jsonb_build_object('steering_effect_key', p_effect.effect_key,
        'steering_decision_id', p_effect.decision_id, 'steering_submission_id', p_submission.id,
        'site_id', p_submission.site_id, 'milestone_code', p_submission.milestone_code,
        'previous_date', p_submission.previous_baseline_date,
        'proposed_date', p_submission.proposed_baseline_date,
        'schedule_delta_days', p_submission.schedule_delta_days,
        'cost_delta', p_submission.amount, 'currency', p_submission.currency)),
      'approved', p_submission.presenter_id, p_actor, now(),
      abs(p_submission.amount),
      CASE WHEN upper(coalesce(p_submission.currency, '')) ~ '^[A-Z]{3}$'
           THEN upper(p_submission.currency) END,
      abs(p_submission.schedule_delta_days), p_submission.id, reg)
    RETURNING id INTO cr;
    INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
    VALUES (cr, 'approve', p_actor, 'Steering committee decision ' || p_effect.decision_id::text);
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (p_submission.portfolio_id, cr, 'decided', p_actor,
      jsonb_build_object('decision', 'approve', 'code', v_code, 'steering_effect_key', p_effect.effect_key));
  ELSE
    SELECT code, coalesce(prev, baseline_version_id) INTO v_code, prev
      FROM public.pmo_change_requests WHERE id = cr;
    UPDATE public.pmo_change_requests
       SET steering_submission_id = coalesce(steering_submission_id, p_submission.id),
           register_record_id = coalesce(register_record_id, reg),
           status = CASE WHEN status IN ('draft', 'submitted', 'under_review')
                         THEN 'approved' ELSE status END,
           decided_by = coalesce(decided_by, p_actor),
           decided_at = coalesce(decided_at, now()), updated_at = now()
     WHERE id = cr;
  END IF;
  IF prev IS NULL THEN RAISE EXCEPTION 'baseline_target_missing: no approved baseline to preserve'; END IF;
  SELECT baseline_draft_id INTO draft FROM public.pmo_change_requests WHERE id = cr;
  IF draft IS NULL THEN
    SELECT id INTO draft FROM public.baseline_versions
     WHERE status = 'draft' AND (change_id = cr
        OR (reg IS NOT NULL AND change_record_id = reg)) LIMIT 1;
  END IF;
  IF draft IS NULL THEN
    LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;
    SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
    INSERT INTO public.baseline_versions (version, label, status, project_id, change_id,
        change_record_id, source_baseline_version_id, approved_by, approved_at)
    VALUES (nver, left('Steering change ' || v_code || ': ' || p_submission.title, 120), 'draft',
      p_submission.project_id, cr, reg, prev, NULL, NULL) RETURNING id INTO draft;
    INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
    SELECT draft, site_id, region_id, milestone_code,
           CASE WHEN p_submission.site_id IS NOT NULL AND site_id = p_submission.site_id
                     AND p_submission.milestone_code IS NOT NULL
                     AND milestone_code = p_submission.milestone_code
                     AND p_submission.proposed_baseline_date IS NOT NULL
                THEN p_submission.proposed_baseline_date
                ELSE baseline_date + coalesce(p_submission.schedule_delta_days, 0)::int END,
           planned_start + coalesce(p_submission.schedule_delta_days, 0)::int
      FROM public.baseline_entries WHERE version_id = prev;
    IF NOT EXISTS (SELECT 1 FROM public.baseline_entries WHERE version_id = draft) THEN
      RAISE EXCEPTION 'baseline_target_missing: previous baseline has no entries to freeze';
    END IF;
  END IF;
  UPDATE public.pmo_change_requests SET baseline_draft_id = draft WHERE id = cr;
  UPDATE public.steering_submissions SET change_id = coalesce(change_id, cr),
    new_baseline_version_id = draft,
    previous_baseline_ref = coalesce(previous_baseline_ref, prev::text),
    change_request_ref = coalesce(change_request_ref, v_code), updated_at = now()
   WHERE id = p_submission.id;
  RETURN jsonb_build_object('change_request_id', cr, 'change_code', v_code,
    'previous_baseline_version_id', prev, 'new_baseline_version_id', draft,
    'new_baseline_status', 'draft', 'can_execute', false,
    'final_baseline_approval', 'human');
END $$;

CREATE OR REPLACE FUNCTION public.sales_readiness_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE expiry_n integer := 0; sealed integer := 0; purged integer := 0; n integer;
        interval_h integer; last_seal timestamptz; from_at timestamptz; to_at timestamptz;
        v_first_id bigint; v_last_id bigint; h text; r public.installation_audit_seals%ROWTYPE;
        backup_days integer; export_days integer; v_sqlstate text; v_err text;
BEGIN
  -- Job door: the scheduler runs with no actor; a signed-in caller must be an
  -- admin.settings editor. Any other actor is refused, never silently served.
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'sales_readiness_tick: job context or admin.settings edit required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  expiry_n := public.sales_protection_expiry_notify() + public.sales_entitlements_expiry_notify();
  interval_h := greatest(coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'sales.audit.seal_interval_hours'), 24), 1);
  SELECT max(sealed_at) INTO last_seal FROM public.installation_audit_seals;
  IF last_seal IS NULL OR last_seal + make_interval(hours => interval_h) <= now() THEN
    -- Seal by id exactly like audit_log_seal (9964): start after the previous seal's last
    -- id under the same advisory lock, so concurrent/late rows are sealed once, never
    -- dropped by a time boundary and never double-sealed.
    PERFORM pg_advisory_xact_lock(hashtext('sales_audit_seal'));
    SELECT coalesce(max(last_id) + 1, (SELECT min(id) FROM public.audit_log)) INTO v_first_id
    FROM public.installation_audit_seals;
    SELECT max(id) INTO v_last_id FROM public.audit_log;
    IF v_first_id IS NOT NULL AND v_last_id IS NOT NULL AND v_last_id >= v_first_id THEN
      SELECT row_count, sha256 INTO n, h FROM public.audit_log_id_range_hash(v_first_id, v_last_id);
      SELECT min(at), max(at) INTO from_at, to_at FROM public.audit_log WHERE id BETWEEN v_first_id AND v_last_id;
      IF n > 0 THEN
        INSERT INTO public.installation_audit_seals (sealed_from, sealed_to, first_id, last_id, row_count, sha256, sealed_by)
        VALUES (from_at, to_at, v_first_id, v_last_id, n, h, NULL) RETURNING * INTO r;
        BEGIN
          -- Evidence for the seal, never swallowed: a signed-in admin writes
          -- the audit row; the job context (no actor, so log_audit_write
          -- would refuse) writes the same evidence to the System Log door.
          IF public.app_actor() IS NOT NULL THEN
            PERFORM public.log_audit_write('audit_log_seal', 'installation_audit_seal', r.id::text, NULL,
              jsonb_build_object('sealed_from', from_at, 'sealed_to', to_at, 'row_count', n, 'sha256', h, 'via', 'sales_readiness_tick'),
              'Periodic audit seal (sales_readiness tick).');
          ELSE
            PERFORM public.log_system_write('info', 'sales_readiness_tick',
              'audit_log_seal: periodic audit seal recorded',
              jsonb_build_object('seal_id', r.id, 'sealed_from', from_at, 'sealed_to', to_at,
                'row_count', n, 'sha256', h, 'job_name', public.app_ctx_get('job_name')),
              NULL, public.log_ctx('request_id'));
          END IF;
        EXCEPTION WHEN OTHERS THEN
          -- Zero swallow: capture the failure and record it durably in the
          -- System Log with the seal id, so the seal row stands and the
          -- evidence failure is explicit. If that record itself fails, the
          -- error propagates and the whole tick rolls back, so the same id
          -- range is sealed again on the next tick instead of being lost.
          GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_err = MESSAGE_TEXT;
          PERFORM public.log_system_write('error', 'sales_readiness_tick',
            'audit_log_seal evidence write failed: ' || left(v_err, 500),
            jsonb_build_object('seal_id', r.id, 'sealed_from', from_at, 'sealed_to', to_at,
              'row_count', n, 'sha256', h, 'sqlstate', v_sqlstate, 'error', left(v_err, 1000),
              'job_name', public.app_ctx_get('job_name')),
            public.app_actor(), public.log_ctx('request_id'));
        END;
        sealed := 1;
      END IF;
    END IF;
  END IF;
  backup_days := greatest(coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'sales.backup.retention_days'), 365), 30);
  export_days := greatest(coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'sales.audit.export_retention_days'), 365), 30);
  DELETE FROM public.installation_restores WHERE requested_at < now() - make_interval(days => backup_days);
  GET DIAGNOSTICS n = ROW_COUNT; purged := purged + n;
  DELETE FROM public.installation_backups b
   WHERE b.recorded_at < now() - make_interval(days => backup_days)
     AND NOT EXISTS (SELECT 1 FROM public.installation_restores x WHERE x.backup_id = b.id);
  GET DIAGNOSTICS n = ROW_COUNT; purged := purged + n;
  DELETE FROM public.installation_audit_exports WHERE exported_at < now() - make_interval(days => export_days);
  GET DIAGNOSTICS n = ROW_COUNT; purged := purged + n;
  RETURN jsonb_build_object('expiry_notices', expiry_n, 'sealed', sealed, 'retention_purged', purged);
END $$;

CREATE OR REPLACE FUNCTION public.audit_log_seal(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE from_at timestamptz; to_at timestamptz; n bigint; v_first_id bigint; v_last_id bigint; h text; r public.installation_audit_seals%ROWTYPE;
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  -- Seal by id, never by time: the next seal starts right after the previous seal's last id, so a
  -- row committed late with an earlier timestamp is still sealed exactly once, and concurrent
  -- seals serialize on the advisory lock instead of overlapping.
  PERFORM pg_advisory_xact_lock(hashtext('sales_audit_seal'));
  SELECT coalesce(max(last_id) + 1, (SELECT min(id) FROM public.audit_log)) INTO v_first_id
  FROM public.installation_audit_seals;
  IF v_first_id IS NULL THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'There are no audit rows to seal yet.'));
  END IF;
  SELECT max(id) INTO v_last_id FROM public.audit_log;
  IF v_last_id IS NULL OR v_last_id < v_first_id THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Nothing new to seal.'));
  END IF;
  SELECT row_count, sha256 INTO n, h FROM public.audit_log_id_range_hash(v_first_id, v_last_id);
  SELECT min(at), max(at) INTO from_at, to_at FROM public.audit_log WHERE id BETWEEN v_first_id AND v_last_id;
  INSERT INTO public.installation_audit_seals (sealed_from, sealed_to, first_id, last_id, row_count, sha256, sealed_by)
  VALUES (from_at, to_at, v_first_id, v_last_id, n::int, h, public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('audit_log_seal', 'installation_audit_seal', r.id::text, NULL,
    jsonb_build_object('sealed_from', from_at, 'sealed_to', to_at, 'row_count', n, 'sha256', h), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

CREATE OR REPLACE FUNCTION public.inbound_ingest(p_request uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; one jsonb; op jsonb;
  results jsonb := '[]'::jsonb; fails int := 0; first_reason text; first_record uuid; st text; why text; v_mapped jsonb;
BEGIN
  PERFORM public.arc19_caller_check('inbound_ingest');
  SELECT * INTO r FROM public.inbound_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('accepted', 'retry') OR r.payload IS NULL THEN RETURN coalesce(r.status, 'missing'); END IF;
  SELECT * INTO s FROM public.inbound_sources WHERE id = r.source_id;
  IF NOT s.enabled OR s.archived_at IS NOT NULL THEN
    UPDATE public.inbound_requests SET status = 'dead', reason = 'source_off', payload = NULL, next_attempt_at = NULL WHERE id = r.id;
    RETURN 'dead';
  END IF;
  IF jsonb_typeof(r.payload -> 'ops') = 'array' THEN
    IF NOT s.ops_enabled THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = 'ops_disabled', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    END IF;
    FOR op IN SELECT * FROM jsonb_array_elements(r.payload -> 'ops') LOOP
      one := public.integration_ingest_one(s, op, r.id);
      results := results || jsonb_build_array(one);
      IF one ->> 'status' IN ('rejected', 'error') THEN
        fails := fails + 1; first_reason := coalesce(first_reason, one ->> 'reason');
      ELSE
        first_record := coalesce(first_record, (one ->> 'record_id')::uuid);
      END IF;
    END LOOP;
    v_mapped := jsonb_build_object('ops', results);
    IF fails > 0 THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = first_reason, mapped = v_mapped, record_id = first_record, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    END IF;
    st := CASE WHEN s.dry_run THEN 'dry_run' ELSE 'accepted' END;
    UPDATE public.inbound_requests SET status = st, mapped = v_mapped, record_id = first_record, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1, reason = NULL WHERE id = r.id;
    RETURN st;
  END IF;
  one := public.integration_ingest_one(s, r.payload, r.id);
  CASE one ->> 'status'
    WHEN 'rejected' THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = one ->> 'reason', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    WHEN 'dry_run' THEN
      UPDATE public.inbound_requests SET status = 'dry_run', mapped = one -> 'mapped', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'dry_run';
    WHEN 'accepted' THEN
      UPDATE public.inbound_requests SET status = 'accepted', mapped = coalesce(one -> 'mapped', '{}'::jsonb), record_id = (one ->> 'record_id')::uuid,
        reason = one ->> 'reason', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'accepted';
    ELSE
      why := left(coalesce(one ->> 'reason', 'unknown'), 200);
      st := CASE WHEN r.attempts + 1 >= 5 THEN 'dead' ELSE 'retry' END;
      UPDATE public.inbound_requests SET status = st, reason = why, attempts = attempts + 1,
        next_attempt_at = CASE WHEN st = 'retry' THEN now() + (interval '1 minute' * power(3, least(attempts, 3))) END WHERE id = r.id;
      RETURN st;
  END CASE;
END $$;

CREATE OR REPLACE FUNCTION public.intake_form_save(p_id uuid, p_version int, p jsonb, p_hash text, p_hint text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor(); f public.intake_forms%ROWTYPE; d public.register_definitions%ROWTYPE; s public.sites%ROWTYPE; rid uuid; code text; k text;
  codes text[]; v_fixed jsonb; adm boolean; v_owner uuid; rkey text; sid uuid; rtype text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := coalesce(public.app_user_is_system_admin(a), false);
  IF p_id IS NOT NULL THEN
    SELECT * INTO f FROM public.intake_forms WHERE id = p_id FOR UPDATE;
    IF f.id IS NULL OR NOT (adm OR f.owner_id = a OR f.created_by = a) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The form does not exist or is not visible to you.'));
    END IF;
    IF p_version IS DISTINCT FROM f.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  END IF;
  rkey := coalesce(p ->> 'register_key', f.register_key); sid := coalesce((p ->> 'site_id')::uuid, f.site_id);
  rtype := CASE WHEN p ? 'record_type' THEN nullif(p ->> 'record_type', '') ELSE f.record_type END;
  IF p_id IS NOT NULL AND (rkey <> f.register_key OR sid <> f.site_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/register_key', 'immutable', 'The register and the site of a form cannot change: make a new form.')));
  END IF;
  SELECT * INTO d FROM public.register_definitions WHERE register_key = rkey AND is_active AND enabled AND triage_enabled;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/register_key', 'no_triage', 'Only a register with a triage queue takes records from a public form.')));
  END IF;
  IF rtype IS NOT NULL AND NOT (rtype = ANY (d.record_types)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/record_type', 'not_in_list', 'Not a record type of this register.')));
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = sid AND public.app_region_check(region_id);
  IF s.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.')); END IF;
  v_owner := coalesce(f.owner_id, a);
  IF p_id IS NULL OR rkey IS NOT NULL THEN
    -- the owner (the person the records are created as) must be able to create here: the same checks as reg_save_record
    IF v_owner = a THEN PERFORM public.reg_require_grant(rkey, s.region_id, 'create'); END IF;
    IF NOT (EXISTS (SELECT 1 FROM public.reg_entry_holders(rkey, s.region_id) h WHERE h.user_id = v_owner)
            OR (public.app_user_is_system_admin(v_owner) AND NOT EXISTS (SELECT 1 FROM public.reg_entry_holders(rkey, s.region_id)))) THEN
      PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'The owner of the form is not an entry holder of the ' || d.name_en || ' row of the Matrix.'));
    END IF;
  END IF;
  codes := coalesce(ARRAY(SELECT jsonb_array_elements_text(p -> 'field_codes')), f.field_codes);
  IF codes IS NULL OR cardinality(codes) NOT BETWEEN 1 AND 20 OR cardinality(codes) <> (SELECT count(DISTINCT c) FROM unnest(codes) c) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/field_codes', 'invalid', 'Choose between 1 and 20 different fields.')));
  END IF;
  FOREACH code IN ARRAY codes LOOP
    IF NOT public.intake_field_ok(rkey, code) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/field_codes', 'unknown_field', 'The field ' || code || ' cannot be asked on a public form.')));
    END IF;
  END LOOP;
  v_fixed := coalesce(p -> 'fixed', f.fixed, '{}'::jsonb);
  IF jsonb_typeof(v_fixed) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fixed', 'invalid', 'An object of field values.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(v_fixed) LOOP
    IF k = ANY (codes) OR NOT public.intake_field_ok(rkey, k) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fixed', 'unknown_field', 'The preset ' || k || ' is not a field a form can preset (or it is also asked).')));
    END IF;
  END LOOP;
  IF p_id IS NULL THEN
    IF p_hash IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/token', 'required', 'A link is needed.'))); END IF;
    INSERT INTO public.intake_forms (name, register_key, site_id, record_type, field_codes, fixed, intro_en, intro_ar, thanks_en, thanks_ar, owner_id, token_hash, token_hint,
      expires_at, max_per_hour, ask_contact, created_by)
    VALUES (btrim(p ->> 'name'), rkey, sid, rtype, codes, v_fixed, nullif(btrim(p ->> 'intro_en'), ''), nullif(btrim(p ->> 'intro_ar'), ''), nullif(btrim(p ->> 'thanks_en'), ''),
      nullif(btrim(p ->> 'thanks_ar'), ''), a, p_hash, p_hint, (p ->> 'expires_at')::timestamptz, coalesce((p ->> 'max_per_hour')::int, 20), coalesce((p ->> 'ask_contact')::boolean, true), a)
    RETURNING id INTO rid;
    PERFORM public.log_audit_write('intake_form_create', 'intake_form', rid::text, NULL, jsonb_build_object('name', btrim(p ->> 'name'), 'register_key', rkey, 'site_id', sid, 'fields', codes), NULL);
    RETURN rid;
  END IF;
  UPDATE public.intake_forms SET name = coalesce(btrim(p ->> 'name'), name), record_type = rtype, field_codes = codes, fixed = v_fixed,
    intro_en = CASE WHEN p ? 'intro_en' THEN nullif(btrim(p ->> 'intro_en'), '') ELSE intro_en END, intro_ar = CASE WHEN p ? 'intro_ar' THEN nullif(btrim(p ->> 'intro_ar'), '') ELSE intro_ar END,
    thanks_en = CASE WHEN p ? 'thanks_en' THEN nullif(btrim(p ->> 'thanks_en'), '') ELSE thanks_en END, thanks_ar = CASE WHEN p ? 'thanks_ar' THEN nullif(btrim(p ->> 'thanks_ar'), '') ELSE thanks_ar END,
    expires_at = CASE WHEN p ? 'expires_at' THEN (p ->> 'expires_at')::timestamptz ELSE expires_at END, max_per_hour = coalesce((p ->> 'max_per_hour')::int, max_per_hour),
    ask_contact = coalesce((p ->> 'ask_contact')::boolean, ask_contact), is_active = coalesce((p ->> 'is_active')::boolean, is_active),
    token_hash = coalesce(p_hash, token_hash), token_hint = CASE WHEN p_hash IS NULL THEN token_hint ELSE p_hint END, version = version + 1, updated_at = now()
  WHERE id = p_id;
  PERFORM public.log_audit_write(CASE WHEN p_hash IS NOT NULL THEN 'intake_form_link_replace' WHEN p ? 'is_active' THEN 'intake_form_switch' ELSE 'intake_form_update' END,
    'intake_form', p_id::text, jsonb_build_object('is_active', f.is_active), jsonb_build_object('is_active', coalesce((p ->> 'is_active')::boolean, f.is_active)), NULL);
  RETURN p_id;
END $$;

CREATE OR REPLACE FUNCTION public.report_assign_tags(p_report_id uuid, p_tag_ids uuid[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v public.saved_views%ROWTYPE; old uuid[]; tid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.saved_views WHERE id = p_report_id;
  IF NOT FOUND OR NOT public.sv_can_read(p_report_id, a) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The report does not exist.')); END IF;
  IF v.owner_id <> a AND NOT public.report_can_manage_folders() THEN
    RAISE EXCEPTION 'report library: only the owner or a library manager tags a report' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(cardinality(p_tag_ids), 0) > 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/tag_ids', 'code', 'invalid_length', 'message', 'At most 50 tags on a report.')))); END IF;
  FOREACH tid IN ARRAY coalesce(p_tag_ids, '{}') LOOP
    IF NOT EXISTS (SELECT 1 FROM public.report_tags WHERE id = tid) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'One of the tags does not exist.')); END IF;
  END LOOP;
  SELECT coalesce(array_agg(tag_id ORDER BY tag_id), '{}') INTO old FROM public.report_tag_links WHERE report_id = p_report_id;
  DELETE FROM public.report_tag_links WHERE report_id = p_report_id;
  INSERT INTO public.report_tag_links (report_id, tag_id, linked_by)
    SELECT p_report_id, t.tid, a FROM unnest(coalesce(p_tag_ids, '{}')) AS t(tid) ON CONFLICT DO NOTHING;
  PERFORM public.log_audit_write('report_tags_assigned', 'report', p_report_id::text,
    jsonb_build_object('tag_ids', old), jsonb_build_object('tag_ids', coalesce(p_tag_ids, '{}')), btrim(p_reason));
  RETURN jsonb_build_object('report_id', p_report_id, 'tag_ids', coalesce(p_tag_ids, '{}'));
END $$;

CREATE OR REPLACE FUNCTION public.report_layout_design_save(p_report_key text, p_elements jsonb, p_print_layout jsonb, p_shared boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); norm jsonb; old jsonb; nw public.report_layout_designs%ROWTYPE; v_shared boolean := coalesce(p_shared, false);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key of 1 to 120 characters.')));
  END IF;
  IF v_shared AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report design: the shared default is written by a System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  norm := public.report_layout_design_normalize(p_elements, p_print_layout);
  SELECT * INTO nw FROM public.report_layout_designs WHERE report_key = p_report_key AND owner_id IS NOT DISTINCT FROM (CASE WHEN v_shared THEN NULL ELSE me END) FOR UPDATE;
  IF nw.id IS NULL THEN
    INSERT INTO public.report_layout_designs (report_key, owner_id, version, elements, print_layout, is_shared)
    VALUES (p_report_key, CASE WHEN v_shared THEN NULL ELSE me END, 1, norm -> 'elements', norm -> 'print_layout', v_shared)
    RETURNING * INTO nw;
    old := NULL;
  ELSE
    old := jsonb_build_object('version', nw.version, 'elements', nw.elements, 'print_layout', nw.print_layout);
    UPDATE public.report_layout_designs SET version = nw.version + 1, elements = norm -> 'elements',
      print_layout = norm -> 'print_layout', updated_at = clock_timestamp() WHERE id = nw.id RETURNING * INTO nw;
  END IF;
  PERFORM public.log_audit_write('report_layout_design_save', 'report_layout_design', nw.id::text, old,
    jsonb_build_object('report_key', p_report_key, 'version', nw.version, 'shared', v_shared), NULL);
  RETURN jsonb_build_object('id', nw.id, 'report_key', p_report_key, 'version', nw.version,
    'elements', nw.elements, 'print_layout', nw.print_layout, 'shared', v_shared, 'updated_at', nw.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.report_layout_design_delete(p_report_key text, p_shared boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.report_layout_designs%ROWTYPE; v_shared boolean := coalesce(p_shared, false);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF v_shared AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report design: the shared default is deleted by a System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO old FROM public.report_layout_designs WHERE report_key = p_report_key AND owner_id IS NOT DISTINCT FROM (CASE WHEN v_shared THEN NULL ELSE me END) FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.report_layout_designs WHERE id = old.id;
  PERFORM public.log_audit_write('report_layout_design_delete', 'report_layout_design', old.id::text,
    jsonb_build_object('report_key', p_report_key, 'version', old.version, 'shared', v_shared), NULL, NULL);
  RETURN public.report_layout_designs_json(p_report_key);
END $$;

CREATE OR REPLACE FUNCTION public.portal_redeem_download_link(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
        l public.external_portal_download_links; v_file public.document_files; scan text;
BEGIN
  -- grant-gate: redemption re-checks everything at use time: portal on,
  -- member active, company unsuspended (portal_require_member), link issued
  -- to this account, unexpired, unrevoked, file still clean and its task
  -- still opened for this user by a live started assignment
  -- (portal_task_visible). A suspension, a withdrawn actual start or a
  -- suspended PO/WO therefore kills live links at once.
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'signed_links_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal signed links are switched off.'));
  END IF;
  SELECT * INTO l FROM public.external_portal_download_links
   WHERE token_hash = p_token_hash AND issued_to = m.user_id AND party_id = m.party_id FOR UPDATE;
  IF NOT FOUND OR l.revoked_at IS NOT NULL OR l.expires_at <= now() THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT df.* INTO v_file FROM public.document_files df
    JOIN public.document_slots ds ON ds.id = df.slot_id
    JOIN public.task_instances t ON t.id = ds.task_id AND t.external_party_id = m.party_id
   WHERE df.id = l.file_id AND df.withdrawn_at IS NULL
     AND public.portal_task_visible(m.user_id, m.party_id, t.id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce((SELECT scan_status FROM public.stored_object_meta WHERE storage_key = v_file.storage_key), 'legacy') INTO scan;
  IF scan <> 'clean' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The file waits for the virus scan and cannot be downloaded yet.'));
  END IF;
  UPDATE public.external_portal_download_links SET last_used_at = now(), use_count = use_count + 1 WHERE id = l.id;
  RETURN jsonb_build_object('file_id', v_file.id, 'storage_key', v_file.storage_key, 'original_name', v_file.original_name,
    'mime_type', v_file.mime_type, 'size_bytes', v_file.size_bytes, 'sha256', v_file.sha256, 'version', v_file.version);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_evm_status(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.sites%ROWTYPE; cfg jsonb := public.pmo_baseline_cfg(); v public.baseline_versions%ROWTYPE;
  today date := public.cal_today(); as_of date; reasons text[] := '{}'; warnings text[] := '{}'; curs jsonb := '[]'::jsonb;
  c record; m public.pmo_baseline_cost_matches%ROWTYPE; lab jsonb; tot bigint; done bigint; prog numeric; pv numeric; ev numeric;
  due_share numeric; n_dated int; n_due int; ac numeric; cpi numeric; spi numeric; eac numeric; vac numeric; all_valid boolean := true;
BEGIN
  regs := public.pmo_baseline_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site_id;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT bv.* INTO v FROM public.baseline_versions bv
   WHERE bv.status = 'approved' AND EXISTS (SELECT 1 FROM public.baseline_entries e WHERE e.version_id = bv.id AND e.site_id = p_site_id)
   ORDER BY bv.version DESC LIMIT 1;
  IF v.id IS NULL THEN
    RETURN jsonb_build_object('site_id', p_site_id, 'status', 'unavailable', 'reasons', jsonb_build_array('no_approved_baseline'),
      'warnings', '[]'::jsonb, 'baseline_version_id', NULL, 'cut_off_date', NULL, 'period_id', NULL, 'currency', NULL,
      'planned', NULL, 'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL,
      'progress_pct', NULL, 'as_of', today, 'currencies', '[]'::jsonb);
  END IF;
  as_of := coalesce(v.cut_off_date, today);
  IF v.cut_off_date IS NULL THEN reasons := array_append(reasons, 'no_cut_off'); all_valid := false; END IF;
  SELECT count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')),
         count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')
    INTO tot, done FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id WHERE t.site_id = p_site_id;
  IF tot > 0 THEN prog := round(done * 100.0 / tot, 1); ELSE prog := NULL; warnings := array_append(warnings, 'no_progress_source'); END IF;
  SELECT count(*) FILTER (WHERE baseline_date IS NOT NULL), count(*) FILTER (WHERE baseline_date IS NOT NULL AND baseline_date <= as_of)
    INTO n_dated, n_due FROM public.baseline_entries WHERE version_id = v.id AND site_id = p_site_id;
  due_share := CASE WHEN n_dated > 0 THEN n_due::numeric / n_dated ELSE NULL END;
  FOR c IN SELECT * FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id ORDER BY currency LOOP
    SELECT * INTO m FROM public.pmo_baseline_cost_matches WHERE version_id = v.id AND site_id = p_site_id AND currency = c.currency;
    ev := CASE WHEN prog IS NULL THEN NULL ELSE round(c.planned_cost * prog / 100, 2) END;
    pv := CASE WHEN due_share IS NULL THEN NULL ELSE round(c.planned_cost * due_share, 2) END;
    IF m.id IS NULL THEN
      IF (cfg ->> 'require_cost_match')::boolean THEN
        reasons := array_append(reasons, 'no_cost_match'); all_valid := false;
        curs := curs || jsonb_build_object('currency', c.currency, 'status', 'unavailable', 'planned', c.planned_cost,
          'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL, 'period_id', NULL, 'match', 'missing');
      ELSE
        lab := public.pmo_labour_actual(p_site_id, c.currency, as_of);
        SELECT coalesce(sum(CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric ELSE 0 END)
                 FILTER (WHERE coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'), 0)
          INTO ac FROM public.register_records r
         WHERE r.register_key = 'invoices' AND r.site_id = p_site_id
           AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
        IF (lab ->> 'complete')::boolean THEN
          ac := round(ac + coalesce((lab ->> 'cost')::numeric, 0), 2);
          cpi := CASE WHEN ev IS NULL OR ac <= 0 THEN NULL ELSE round(ev / ac, 2) END;
          spi := CASE WHEN ev IS NULL OR pv IS NULL OR pv <= 0 THEN NULL ELSE round(ev / pv, 2) END;
          eac := CASE WHEN cpi IS NULL OR cpi <= 0 THEN NULL ELSE round(c.planned_cost / cpi, 2) END;
          vac := CASE WHEN eac IS NULL THEN NULL ELSE round(c.planned_cost - eac, 2) END;
          curs := curs || jsonb_build_object('currency', c.currency, 'status', 'valid', 'planned', c.planned_cost,
            'earned', ev, 'actual', ac, 'cpi', cpi, 'spi', spi, 'eac', eac, 'vac', vac, 'period_id', NULL, 'match', 'live');
        ELSE
          reasons := array_append(reasons, 'labour_cost_incomplete'); all_valid := false;
          curs := curs || jsonb_build_object('currency', c.currency, 'status', 'unavailable', 'planned', c.planned_cost,
            'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL, 'period_id', NULL, 'match', 'live');
        END IF;
      END IF;
    ELSE
      IF NOT m.labour_cost_complete THEN
        reasons := array_append(reasons, 'labour_cost_incomplete'); all_valid := false;
        curs := curs || jsonb_build_object('currency', c.currency, 'status', 'unavailable', 'planned', c.planned_cost,
          'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL, 'period_id', m.period_id, 'match', 'stored');
      ELSE
        ac := m.actual_cost;
        cpi := CASE WHEN ev IS NULL OR ac IS NULL OR ac <= 0 THEN NULL ELSE round(ev / ac, 2) END;
        spi := CASE WHEN ev IS NULL OR pv IS NULL OR pv <= 0 THEN NULL ELSE round(ev / pv, 2) END;
        eac := CASE WHEN cpi IS NULL OR cpi <= 0 THEN NULL ELSE round(c.planned_cost / cpi, 2) END;
        vac := CASE WHEN eac IS NULL THEN NULL ELSE round(c.planned_cost - eac, 2) END;
        curs := curs || jsonb_build_object('currency', c.currency, 'status', 'valid', 'planned', c.planned_cost,
          'earned', ev, 'actual', ac, 'cpi', cpi, 'spi', spi, 'eac', eac, 'vac', vac, 'period_id', m.period_id, 'match', 'stored');
      END IF;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id) THEN
    reasons := array_append(reasons, 'no_planned_cost'); all_valid := false;
  END IF;
  RETURN jsonb_build_object('site_id', p_site_id, 'status', CASE WHEN all_valid THEN 'valid' ELSE 'unavailable' END,
    'reasons', to_jsonb(reasons), 'warnings', to_jsonb(warnings), 'baseline_version_id', v.id, 'cut_off_date', v.cut_off_date,
    'period_id', (SELECT period_id FROM public.pmo_baseline_cost_matches WHERE version_id = v.id AND site_id = p_site_id ORDER BY currency LIMIT 1),
    'currency', (SELECT currency FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id ORDER BY currency LIMIT 1),
    'planned', (SELECT sum(planned_cost) FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id),
    'earned', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'earned' ELSE NULL END,
    'actual', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'actual' ELSE NULL END,
    'cpi', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'cpi' ELSE NULL END,
    'spi', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'spi' ELSE NULL END,
    'eac', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'eac' ELSE NULL END,
    'vac', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'vac' ELSE NULL END,
    'progress_pct', prog, 'as_of', as_of, 'currencies', curs);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_setting_enforce_json(p_kind text, p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb;
  reasons text[] := '{}';
  score numeric := 0;
  weight_total numeric := 0;
  k text;
  w numeric;
BEGIN
  IF p_kind NOT IN ('gate_assurance', 'value_control', 'telecom_metrics') THEN
    RAISE EXCEPTION 'unknown pmo setting kind %', p_kind USING ERRCODE = '22023';
  END IF;
  cfg := public.settings_effective('pmo.' || p_kind, NULL, NULL, NULL);
  IF cfg IS NULL OR coalesce((cfg ->> 'enabled')::boolean, false) = false THEN
    RETURN jsonb_build_object('kind', p_kind, 'enabled', false, 'ok', true,
      'reasons', '[]'::jsonb, 'score', NULL);
  END IF;
  IF p_kind = 'gate_assurance' THEN
    IF coalesce(p_input ->> 'evidence_hash', '') = '' THEN
      reasons := array_append(reasons, 'evidence_hash is required');
    END IF;
    IF coalesce(p_input ->> 'assurer', '') = ''
       OR (p_input ->> 'assurer') = coalesce(p_input ->> 'submitter', '') THEN
      reasons := array_append(reasons, 'assurer must be independent of the submitter');
    END IF;
    IF (p_input ->> 'assured_at') IS NULL
       OR (p_input ->> 'assured_at')::timestamptz
          + make_interval(days => coalesce((cfg ->> 'validity_days')::int, 90)) < now() THEN
      reasons := array_append(reasons, 'assurance is expired or undated');
    END IF;
    RETURN jsonb_build_object('kind', p_kind, 'enabled', true,
      'ok', cardinality(reasons) = 0, 'reasons', to_jsonb(reasons), 'score', NULL);
  END IF;
  -- value_control / telecom_metrics: weighted score from the setting weights.
  FOR k, w IN SELECT key, value::numeric
                FROM jsonb_each_text(coalesce(cfg -> 'weights', '{}'::jsonb))
               WHERE value ~ '^-?[0-9]+(\.[0-9]+)?$'
  LOOP
    IF (p_input ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      score := score + w * (p_input ->> k)::numeric;
      weight_total := weight_total + abs(w);
    ELSE
      reasons := array_append(reasons, ('missing metric ' || k));
    END IF;
  END LOOP;
  IF weight_total = 0 THEN
    reasons := array_append(reasons, 'no weights configured');
  END IF;
  RETURN jsonb_build_object('kind', p_kind, 'enabled', true,
    'ok', cardinality(reasons) = 0, 'reasons', to_jsonb(reasons),
    'score', CASE WHEN weight_total > 0 THEN round(score / weight_total, 4) END);
END $$;

CREATE OR REPLACE FUNCTION public.asset_disposal_candidate(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE; st jsonb := public.asset_settings('assets.decommission');
        age_years numeric; failures int; repair numeric; ratio numeric; reasons text[] := '{}';
BEGIN
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('candidate', false, 'reasons', '[]'::jsonb); END IF;
  age_years := CASE WHEN coalesce(a.commissioned_at, a.installed_date) IS NOT NULL
    THEN round((current_date - coalesce(a.commissioned_at, a.installed_date)) / 365.25, 2) END;
  SELECT count(*) INTO failures FROM public.register_records r
   WHERE r.register_key = 'corrective_work_orders' AND r.is_current
     AND (r.data ->> 'asset_id' = a.id::text OR r.data ->> 'asset_ref' = a.code);
  repair := coalesce(nullif(a.custom ->> 'repair_cost_total', '')::numeric, 0);
  ratio := CASE WHEN a.purchase_cost IS NOT NULL AND a.purchase_cost > 0
                THEN round(repair / a.purchase_cost, 3) END;
  IF age_years IS NOT NULL AND age_years >= coalesce((st ->> 'min_age_years')::numeric, 10)
    THEN reasons := array_append(reasons, 'age'); END IF;
  IF a.condition IN ('poor','failed') THEN reasons := array_append(reasons, 'condition'); END IF;
  IF a.warranty_end IS NOT NULL AND a.warranty_end < current_date
    THEN reasons := array_append(reasons, 'warranty_ended'); END IF;
  IF failures >= 3 THEN reasons := array_append(reasons, 'repeated_failures'); END IF;
  IF ratio IS NOT NULL AND ratio >= coalesce((st ->> 'cost_ratio')::numeric, 0.6)
    THEN reasons := array_append(reasons, 'repair_cost'); END IF;
  IF a.replacement_due IS NOT NULL AND a.replacement_due <= current_date
    THEN reasons := array_append(reasons, 'replacement_due'); END IF;
  RETURN jsonb_build_object('age_years', age_years, 'condition', a.condition,
    'warranty_end', a.warranty_end, 'failures', failures,
    'repair_cost_total', repair, 'repair_cost_ratio', ratio,
    'reasons', to_jsonb(reasons), 'candidate', cardinality(reasons) > 0);
END $$;

CREATE OR REPLACE FUNCTION public.steering_notify(p_users uuid[], p_title text, p_body text, p_link text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
BEGIN
  PERFORM public.arc19_caller_check('steering_notify');
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT DISTINCT x.id, 'in_app'::"NotifyChannel", 'system', left(p_title, 200), left(p_body, 2000), p_link
  FROM public.users x WHERE x.id = ANY (p_users) AND x.status = 'active' AND x.deleted_at IS NULL;
END $$;

CREATE OR REPLACE FUNCTION public.asset_row_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE;
        st jsonb := public.asset_settings('assets.register'); age_months numeric; book numeric;
BEGIN
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  age_months := CASE WHEN coalesce(a.commissioned_at, a.installed_date) IS NOT NULL
    THEN greatest(0, ((current_date - coalesce(a.commissioned_at, a.installed_date))::numeric / 30.4375)) END;
  book := CASE WHEN a.purchase_cost IS NOT NULL AND a.useful_life_months IS NOT NULL AND age_months IS NOT NULL
    THEN greatest(coalesce(a.salvage_value, 0),
      a.purchase_cost - (a.purchase_cost - coalesce(a.salvage_value, 0))
        * least(1, age_months / a.useful_life_months)) END;
  RETURN to_jsonb(a) || jsonb_build_object(
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = a.site_id),
    'site_name', (SELECT s.name FROM public.sites s WHERE s.id = a.site_id),
    'item_code', (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = a.item_id),
    'item_name', (SELECT i.name FROM public.warehouse_items i WHERE i.id = a.item_id),
    'parent_code', (SELECT p.code FROM public.asset_lifecycle p WHERE p.id = a.parent_asset_id),
    'age_years', CASE WHEN age_months IS NULL THEN NULL ELSE round(age_months / 12.0, 2) END,
    'book_value', CASE WHEN book IS NULL THEN NULL ELSE round(book, 2) END,
    'warranty_days_left', CASE WHEN a.warranty_end IS NOT NULL THEN a.warranty_end - current_date END,
    'warranty_expiring', (a.warranty_end IS NOT NULL AND a.warranty_end >= current_date
      AND a.warranty_end - current_date <= coalesce((st ->> 'warranty_alert_days')::int, 60)
      AND a.status NOT IN ('retired','disposed')),
    'next_maintenance_date', CASE WHEN a.last_maintenance_date IS NOT NULL AND a.maintenance_interval_days IS NOT NULL
      THEN a.last_maintenance_date + a.maintenance_interval_days END,
    'maintenance_due', (a.last_maintenance_date IS NOT NULL AND a.maintenance_interval_days IS NOT NULL
      AND a.last_maintenance_date + a.maintenance_interval_days
          <= current_date + coalesce((st ->> 'maintenance_alert_days')::int, 30)
      AND a.status NOT IN ('retired','disposed')));
END $$;

CREATE OR REPLACE FUNCTION public.updater_outbox_record(
  p_event text, p_dedupe text, p_status text, p_attempt int, p_error text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.arc19_caller_check('updater_outbox_record');
  IF p_status NOT IN ('pending', 'done', 'dead') THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
     available_at, processed_at)
  VALUES (left(p_dedupe, 240), 'updater_support', left(p_event, 120),
    jsonb_build_object('attempt', p_attempt),
    public.automation_event_subject_key(jsonb_build_object('attempt', p_attempt, 'event', p_event), left(p_dedupe, 240)),
    p_status, greatest(0, p_attempt), left(p_error, 500),
    CASE WHEN p_status = 'pending'
      THEN clock_timestamp() + make_interval(secs => least(3600, 30 * power(2, greatest(0, p_attempt - 1))::int))
      ELSE clock_timestamp() END,
    CASE WHEN p_status IN ('done', 'dead') THEN clock_timestamp() ELSE NULL END)
  ON CONFLICT (dedupe_key) DO UPDATE SET status = EXCLUDED.status,
    attempts = EXCLUDED.attempts, last_error = EXCLUDED.last_error,
    available_at = EXCLUDED.available_at, processed_at = EXCLUDED.processed_at,
    updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', p_status, 'outbox', 'automation_event_outbox');
END
$$;

CREATE OR REPLACE FUNCTION public.pmo_milestone_post_ledger(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.pmo_wbs_nodes%ROWTYPE; ref text;
BEGIN
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node;
  IF NOT FOUND OR n.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('posted', false, 'reason', 'not_paid'); END IF;
  ref := 'PM-' || substr(p_node::text, 1, 8);
  INSERT INTO public.pmo_milestone_ledger_links (node_id, ledger_ref, amount, currency)
    VALUES (p_node, ref, n.payment_amount, n.payment_currency)
    ON CONFLICT (node_id) DO NOTHING;
  IF n.payment_amount IS NOT NULL AND n.payment_amount <> 0
     AND n.payment_currency ~ '^[A-Z]{3}$' THEN
    INSERT INTO public.pmo_ledger_entries
      (source, entry_ref, entry_date, amount, currency, description, created_by)
    VALUES ('manual', ref, current_date, n.payment_amount, n.payment_currency,
      'Payment milestone ' || ref, public.app_actor())
    ON CONFLICT (source, entry_ref) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('posted', true, 'ledger_ref', ref, 'amount', n.payment_amount, 'currency', n.payment_currency);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_telecom_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE cfg jsonb; visible uuid[]; h text; vals jsonb := '{}'::jsonb;
DECLARE planned numeric; actual numeric; trailing_n numeric; total_sites numeric;
DECLARE trailing_weeks numeric; horizon_weeks numeric;
DECLARE on_air_pat text; power_pat text; fiber_pat text; hoto_pat text;
DECLARE k text; v numeric; num numeric; den numeric; cost numeric;
BEGIN
  IF actor IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF p_scope_key IS NULL OR p_scope_key <> 'all' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/scope_key','invalid','''all'' for the telecom keys.'))));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.telecom_metrics';
  cfg := coalesce(cfg, '{}'::jsonb);
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Telecom metrics are off.'));
  END IF;
  trailing_weeks := greatest(coalesce((cfg ->> 'trailing_rate_weeks')::numeric, 4), 1);
  horizon_weeks := greatest(coalesce((cfg ->> 'forecast_horizon_weeks')::numeric, 4), 0);
  on_air_pat := coalesce(cfg -> 'milestone_codes' ->> 'on_air', '%on_air%');
  power_pat := coalesce(cfg -> 'milestone_codes' ->> 'grid_power', '%power%');
  fiber_pat := coalesce(cfg -> 'milestone_codes' ->> 'optical_fiber', '%fiber%');
  hoto_pat := coalesce(cfg -> 'milestone_codes' ->> 'hoto', '%hoto%');
  visible := coalesce(public.pmo_member_project_ids(actor), '{}'::uuid[]);
  IF actor IS NULL THEN
    SELECT coalesce(array_agg(DISTINCT project_id), '{}'::uuid[]) INTO visible
    FROM public.sites WHERE is_active AND project_id IS NOT NULL;
  END IF;
  h := md5(coalesce(array_to_string(visible, ','), '') || '|telecom|' || ref::text);

  CREATE TEMP TABLE IF NOT EXISTS pmo_telecom_ms ON COMMIT DROP AS (
    SELECT s.id AS site_id, s.project_id, s.overall_status::text AS status,
      s.scope_gecol_power, s.scope_hlc_fiber, s.scope_tower_erection,
      s.scope_site_adaption, s.scope_te_full, s.cw_delivery_model,
      min(t.planned_date) FILTER (WHERE sd.code ILIKE on_air_pat) AS on_air_planned_date,
      min(t.actual_date) FILTER (WHERE sd.code ILIKE on_air_pat AND t.state = 'approved') AS on_air_actual_date,
      bool_or(sd.code ILIKE power_pat AND t.state = 'approved') AS power_done,
      bool_or(sd.code ILIKE fiber_pat AND t.state = 'approved') AS fiber_done,
      min(t.planned_date) FILTER (WHERE sd.code ILIKE hoto_pat) AS hoto_planned_date,
      min(t.actual_date) FILTER (WHERE sd.code ILIKE hoto_pat AND t.state = 'approved') AS hoto_actual_date
    FROM public.sites s
    LEFT JOIN public.task_instances t ON t.site_id = s.id
    LEFT JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_milestone_task
    LEFT JOIN public.stage_definitions sd ON sd.id = td.stage_id
    WHERE s.project_id = ANY (visible) AND s.is_active AND s.overall_status <> 'cancelled'
    GROUP BY s.id
  );
  SELECT
    count(*) FILTER (WHERE on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref),
    count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref),
    count(*) FILTER (WHERE on_air_actual_date IS NOT NULL
      AND on_air_actual_date > ref - (trailing_weeks * 7)::int AND on_air_actual_date <= ref),
    count(*)
  INTO planned, actual, trailing_n, total_sites FROM pmo_telecom_ms;

  FOR k, v, num, den IN
    SELECT 'on_air_planned', planned, planned, total_sites
    UNION ALL SELECT 'on_air_actual', actual, actual, planned
    UNION ALL SELECT 'on_air_rate_pct',
      CASE WHEN planned > 0 THEN round(100 * actual / planned, 2) END, actual, planned
    UNION ALL SELECT 'on_air_forecast',
      least(total_sites, actual + round(trailing_n / trailing_weeks * horizon_weeks)), actual, planned
    UNION ALL SELECT 'grid_power_ready_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE scope_gecol_power = 'yes' AND coalesce(power_done, false))::numeric AS num,
        count(*) FILTER (WHERE scope_gecol_power = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_gecol_power = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE scope_gecol_power = 'yes' AND coalesce(power_done, false))
            / count(*) FILTER (WHERE scope_gecol_power = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'optical_fiber_ready_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE scope_hlc_fiber = 'yes' AND coalesce(fiber_done, false))::numeric AS num,
        count(*) FILTER (WHERE scope_hlc_fiber = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_hlc_fiber = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE scope_hlc_fiber = 'yes' AND coalesce(fiber_done, false))
            / count(*) FILTER (WHERE scope_hlc_fiber = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'cw_complete_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE (scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')
          AND status = 'completed')::numeric AS num,
        count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE (scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')
            AND status = 'completed')
            / count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'te_complete_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE scope_te_full = 'yes' AND status = 'completed')::numeric AS num,
        count(*) FILTER (WHERE scope_te_full = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_te_full = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE scope_te_full = 'yes' AND status = 'completed')
            / count(*) FILTER (WHERE scope_te_full = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'hoto_complete_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE hoto_actual_date IS NOT NULL AND hoto_actual_date <= ref)::numeric AS num,
        count(*) FILTER (WHERE hoto_planned_date IS NOT NULL AND hoto_planned_date <= ref)::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE hoto_planned_date IS NOT NULL AND hoto_planned_date <= ref) > 0
          THEN round(100.0 * count(*) FILTER (WHERE hoto_actual_date IS NOT NULL AND hoto_actual_date <= ref)
            / count(*) FILTER (WHERE hoto_planned_date IS NOT NULL AND hoto_planned_date <= ref), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'contractor_on_air_share_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
          AND on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref)::numeric AS num,
        count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref)::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref) > 0
          THEN round(100.0 * count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
              AND on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref)
            / count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'contractor_late_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
          AND on_air_planned_date IS NOT NULL AND on_air_planned_date < ref
          AND (on_air_actual_date IS NULL OR on_air_actual_date > ref))::numeric AS num,
        count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
          AND on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref)::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
            AND on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref) > 0
          THEN round(100.0 * count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
              AND on_air_planned_date IS NOT NULL AND on_air_planned_date < ref
              AND (on_air_actual_date IS NULL OR on_air_actual_date > ref))
            / count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
              AND on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref), 2) END AS pct FROM pmo_telecom_ms) x
  LOOP
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash,
      computed_by, contributor, definition_version, status, unavailable_reason, coverage_num, coverage_den)
    VALUES (p_scope_key, k, ref, v, h, actor, 'pmo_telecom_metrics_compute',
      (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = k),
      CASE WHEN v IS NULL THEN 'unavailable' ELSE 'available' END,
      CASE WHEN v IS NULL THEN 'no sites in this scope' ELSE NULL END, num, den)
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value,
      inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by,
      contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version,
      status = EXCLUDED.status, unavailable_reason = EXCLUDED.unavailable_reason,
      coverage_num = EXCLUDED.coverage_num, coverage_den = EXCLUDED.coverage_den;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;

  -- cost_per_on_air: recognised cost / on-air actual; NULL when no cost.
  SELECT sum(m.actual_cost) INTO cost
    FROM public.pmo_baseline_cost_matches m
    JOIN public.sites s ON s.id = m.site_id
   WHERE s.project_id = ANY (visible);
  v := CASE WHEN cost IS NOT NULL AND actual > 0 THEN round(cost / actual, 2) END;
  INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash,
    computed_by, contributor, definition_version, status, unavailable_reason, coverage_num, coverage_den)
  VALUES (p_scope_key, 'cost_per_on_air', ref, v, h, actor, 'pmo_telecom_metrics_compute',
    (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = 'cost_per_on_air'),
    CASE WHEN v IS NULL THEN 'unavailable' ELSE 'available' END,
    CASE WHEN v IS NULL THEN 'no recognised cost in scope' ELSE NULL END, cost, actual)
  ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value,
    inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by,
    contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version,
    status = EXCLUDED.status, unavailable_reason = EXCLUDED.unavailable_reason,
    coverage_num = EXCLUDED.coverage_num, coverage_den = EXCLUDED.coverage_den;
  vals := vals || jsonb_build_object('cost_per_on_air', v);
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(),
    'inputs_hash', h, 'metrics', vals,
    'basis', 'planned/actual On-Air milestone dates; power/fibre/HOTO from their own milestones; settings trailing/horizon weeks');
END $$;

CREATE OR REPLACE FUNCTION public.pmo_delegation_expiry_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE notified int := 0; r record; recips uuid[];
BEGIN
  IF to_regclass('public.plc_delegations') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'delegations_not_merged', 'notified', 0);
  END IF;
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  BEGIN
    FOR r IN EXECUTE $q$
      SELECT id, delegator_id, delegate_id, valid_to FROM public.plc_delegations
      WHERE valid_to::date BETWEEN now()::date AND now()::date + 3
        AND revoked_at IS NULL $q$
    LOOP
      IF coalesce(array_length(recips, 1), 0) > 0 THEN
        PERFORM public.notify_emit(recips, 'pmo_delegation_expiry',
          'Delegation expiring soon',
          left('A delegation expires on ' || r.valid_to::text
            || '. Open /steering-committee to renew or revoke.', 2000),
          NULL, NULL, NULL, 'pmo', 'title', NULL);
        notified := notified + 1;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'pmo_delegation_expiry_tick failed: %', SQLERRM;
    RETURN jsonb_build_object('status', 'error', 'reason', left(SQLERRM, 200), 'notified', notified);
  END;
  RETURN jsonb_build_object('status', 'done', 'notified', notified);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_control_tower_scan() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; opened int := 0; resolved int := 0; escalated int := 0; r record;
  ack_hours int; esc_hours int; max_level int; recips uuid[];
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo control tower scan: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT (public.pmo_predictive_settings_json() -> 'settings') INTO cfg;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'predictive_control_off',
      'opened', 0, 'resolved', 0, 'escalated', 0);
  END IF;
  ack_hours := coalesce((cfg -> 'control_tower' ->> 'ack_sla_hours')::int, 24);
  esc_hours := coalesce((cfg -> 'control_tower' ->> 'escalation_sla_hours')::int, 72);
  max_level := coalesce((cfg -> 'control_tower' ->> 'max_escalation_level')::int, 3);

  -- Desired open set, one subject_key per cause.
  CREATE TEMP TABLE IF NOT EXISTS pmo_ct_desired (
    subject_key text PRIMARY KEY, title_en text, severity text, project_id uuid
  ) ON COMMIT DROP;
  DELETE FROM pmo_ct_desired;

  IF to_regclass('public.pmo_gate_due_dates') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'gate_overdue:' || g.gate_key || ':' || g.subject_id::text,
      'Gate overdue: ' || g.gate_key, 'high',
      CASE WHEN g.subject_kind = 'project' THEN g.subject_id END
    FROM public.pmo_gate_due_dates g WHERE g.due_date < now()::date
    ON CONFLICT DO NOTHING;
  END IF;
  IF to_regclass('public.pmo_contracts') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'contract_expiry:' || c.id::text,
      'Contract expiring: ' || coalesce(c.contract_ref, c.id::text), 'medium', NULL
    FROM public.pmo_contracts c
    WHERE c.end_date IS NOT NULL AND c.end_date <= now()::date + 30
      AND coalesce(c.state, 'active') NOT IN ('terminated', 'closed')
    ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO pmo_ct_desired
  SELECT 'deviation:' || d.id::text, 'Budget/tolerance deviation', 'high', NULL
  FROM public.plc_deviations d WHERE d.status IN ('escalated', 'stopped')
  ON CONFLICT DO NOTHING;
  -- Critical risks with overdue responses, finance overrun and late
  -- milestones read through their existing registers when present.
  INSERT INTO pmo_ct_desired
  SELECT 'critical_risk:' || x.entity_id::text,
    'Critical risk with overdue response', 'critical', st.project_id
  FROM public.register_records x
  LEFT JOIN public.sites st ON st.id = x.site_id
  WHERE x.register_key = 'risks' AND x.is_current
    AND coalesce(x.data ->> 'band', x.data ->> 'severity', '') IN ('critical', 'high')
    AND coalesce(x.data ->> 'status', x.state, 'open') NOT IN ('closed', 'resolved', 'approved')
    AND EXISTS (SELECT 1 FROM public.pmo_risk_responses rr
                WHERE rr.risk_entity_id = x.entity_id
                  AND rr.due_date < now()::date
                  AND rr.status IN ('planned', 'in_progress'))
  ON CONFLICT DO NOTHING;
  IF to_regclass('public.task_instances') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'late_milestone:' || t.site_id::text || ':' || sd.code,
      'Late milestone: ' || sd.code, 'medium', s.project_id
    FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_milestone_task
    JOIN public.stage_definitions sd ON sd.id = td.stage_id
    JOIN public.sites s ON s.id = t.site_id
    WHERE t.planned_date IS NOT NULL AND t.planned_date < now()::date
      AND t.state NOT IN ('approved', 'na', 'skipped')
    ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO pmo_ct_desired
  SELECT 'finance_overrun:' || c.version_id::text, 'Finance overrun against baseline', 'high', NULL
  FROM public.pmo_baseline_costs c
  JOIN public.pmo_baseline_cost_matches m
    ON m.version_id = c.version_id AND m.site_id = c.site_id AND m.currency = c.currency
  GROUP BY c.version_id
  HAVING sum(coalesce(m.actual_cost, 0)) > sum(c.planned_cost)
     AND sum(c.planned_cost) > 0
  ON CONFLICT DO NOTHING;

  INSERT INTO public.pmo_control_tower_exceptions
    (subject_key, title_en, severity, project_id, sla_due_at)
  SELECT d.subject_key, d.title_en, d.severity, d.project_id,
    now() + make_interval(hours => ack_hours)
  FROM pmo_ct_desired d
  ON CONFLICT (subject_key) DO UPDATE
    SET status = CASE WHEN public.pmo_control_tower_exceptions.status = 'resolved'
                      THEN 'open' ELSE public.pmo_control_tower_exceptions.status END,
        resolved_at = CASE WHEN public.pmo_control_tower_exceptions.status = 'resolved'
                           THEN NULL ELSE public.pmo_control_tower_exceptions.resolved_at END,
        title_en = EXCLUDED.title_en, updated_at = now()
  RETURNING (xmax = 0) INTO r;
  GET DIAGNOSTICS opened = ROW_COUNT;

  UPDATE public.pmo_control_tower_exceptions e
  SET status = 'resolved', resolved_at = now(), updated_at = now()
  WHERE e.status <> 'resolved'
    AND e.subject_key LIKE ANY (ARRAY['gate_overdue:%', 'contract_expiry:%', 'deviation:%',
      'critical_risk:%', 'late_milestone:%', 'finance_overrun:%'])
    AND NOT EXISTS (SELECT 1 FROM pmo_ct_desired d WHERE d.subject_key = e.subject_key);
  GET DIAGNOSTICS resolved = ROW_COUNT;

  -- Escalate past SLA, one level per pass, capped; notify admins + owner.
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  FOR r IN
    UPDATE public.pmo_control_tower_exceptions e
    SET status = 'escalated', escalation_level = e.escalation_level + 1, updated_at = now()
    WHERE e.status IN ('open', 'acknowledged', 'escalated')
      AND e.escalation_level < max_level
      AND ((e.status = 'open' AND e.created_at < now() - make_interval(hours => ack_hours))
        OR e.created_at < now() - make_interval(hours => esc_hours))
    RETURNING e.*
  LOOP
    escalated := escalated + 1;
    IF coalesce(array_length(recips, 1), 0) > 0 THEN
      PERFORM public.notify_emit(recips, 'pmo_control_tower_escalation',
        left('Control tower escalation L' || r.escalation_level || ': ' || r.title_en, 200),
        left(r.title_en || ' (' || r.subject_key || ') escalated to level '
          || r.escalation_level || '. Open /pmo/risks to act.', 2000),
        NULL, NULL, NULL, 'pmo', 'title', NULL);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('status', 'done', 'opened', opened,
    'resolved', resolved, 'escalated', escalated);
END $$;

-- ARC-19: the five writing doors above were wrapped by
-- 202612282203_definer_caller_wrap; replacing their bodies here must not
-- unwrap them, so each performs arc19_caller_check first (the wrapper's
-- exact check: signed context, or a session holding an app/definer role).
-- Teach the live missing-check to recognise that call, as the static
-- checkers now do; every other condition is unchanged.
CREATE OR REPLACE FUNCTION public.definer_caller_check_missing()
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.proname
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
   WHERE p.prosecdef AND p.prokind IN ('f', 'p')
     AND p.prorettype <> 'trigger'::regtype
     AND p.proname !~ '_(arc19_core)$'
     AND p.proname !~ '^(auth_|idm_)'
     AND p.proname NOT IN ('rl_hit', 'rl_fail_add', 'rl_reset', 'rl_sweep',
                           'sec_log_write', 'log_system_write', 'storage_meta_put')
     AND (has_function_privilege('sham_app', p.oid, 'EXEC' || 'UTE')
          OR has_function_privilege('pmis_app', p.oid, 'EXEC' || 'UTE'))
     AND p.prosrc ~* '\m(INSERT\s+INTO|UPDATE\s+[a-z0-9_.]+\s+SET|DELETE\s+FROM)\M'
     AND p.prosrc !~* '\m(app_actor|app_ctx_user|app_is_seeding|app_has_session|calc_require_admin|definer_door_guard|arc19_caller_check|[a-z0-9_]*_require(_[a-z0-9_]+)?|[a-z0-9_]*_can_[a-z0-9_]+|[a-z0-9_]+_check_[a-z0-9_]+)\s*\('
     AND p.prosrc !~ '--\s*grant-gate:'
   ORDER BY p.proname
$$;
