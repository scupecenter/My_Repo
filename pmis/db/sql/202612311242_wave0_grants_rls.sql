-- Wave 0 CORE-05/CORE-04 (Gemini ruling, 2026-12-31): NO broad direct
-- table grants, NO generic actor policies, NO USING (true). Every table
-- the API touched directly is reached through ONE definer door with an
-- internal actor/permission/job check; EXECUTE is granted only on exact
-- signatures whose internal check is recorded in the internal-check table
-- (pmis/tools/checks/wave0-internal-checks.json, enforced by
-- check-api-sql-contract.mjs). Originals without an internal check stay
-- ungranted to sham_app/pmis_app/PUBLIC and are called only inside their
-- checked wrapper door (owner sham_definer).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.wave0_can(p_module text, p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL
     AND (public.app_has_permission(public.app_actor(), p_module, p_action::"PermissionAction")
          OR public.app_actor_is_admin(p_module, p_action::"PermissionAction"))
$$;
CREATE OR REPLACE FUNCTION public.wave0_job(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = p_name
$$;
CREATE OR REPLACE FUNCTION public.wave0_require(p_ok boolean, p_what text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce(p_ok, false) THEN
    RAISE EXCEPTION '%: not permitted for this actor', p_what USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.log_audit_write_job(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid bigint;
BEGIN
  PERFORM public.wave0_require(public.app_ctx_get('via') = 'job'
     AND public.app_ctx_get('job_name') IN
        ('notification_policy','alert_rules','notifications_retention','plc_governance'),
     'job audit: one of the four signed jobs required');
  IF p_action IS NULL OR p_action !~ '^[a-z][a-z0-9_.]{1,79}$'
     OR p_entity_type IS NULL OR p_entity_type !~ '^[a-z][a-z0-9_]{1,59}$' THEN
    RAISE EXCEPTION 'audit: action and entity type are lower-case codes' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id, via, job_name)
  VALUES (p_action, p_entity_type, left(p_entity_id, 200), p_before, p_after,
          left(p_reason, 2000), NULL, 'job', public.app_ctx_get('job_name'))
  RETURNING audit_log.id INTO nid;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.dashboard_target_policy_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.dashboard_target_policy_cfg();
BEGIN
  IF public.app_actor() IS NULL AND NOT public.wave0_job('alert_rules') THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'dashboard.target_policy';
  RETURN jsonb_build_object(
    'manual_override', c -> 'manual_override',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('dashboard.target_policy'),
    'can_edit', (public.app_actor() IS NOT NULL
                 AND public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_plc_governance_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.wave0_can('admin.settings', 'view') OR public.wave0_job('plc_governance')) THEN
    RAISE EXCEPTION 'plc governance settings: admin.settings view or the signed plc_governance job required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('settings', public.pmo_plc_governance_settings(),
    'version', public.settings_etag('pmo.plc.governance'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.plc.governance'));
END $$;

CREATE OR REPLACE FUNCTION public.notifications_retention_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; arch int := 0; purged int := 0;
BEGIN
  PERFORM public.wave0_require(public.wave0_job('notifications_retention')
          OR coalesce(public.app_actor_is_system_admin(), false),
          'notifications retention: signed job or System Admin only');
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.retention';
  IF cfg IS NULL OR NOT coalesce((cfg->>'enabled')::boolean, true) THEN
    RETURN jsonb_build_object('enabled', false, 'archived', 0, 'purged', 0);
  END IF;
  UPDATE public.notifications SET archived_at = now()
   WHERE archived_at IS NULL AND read_at IS NOT NULL
     AND created_at < now() - make_interval(days => greatest(coalesce((cfg->>'archive_after_days')::int, 90), 1))
     AND NOT (kind = ANY (SELECT jsonb_array_elements_text(coalesce(cfg->'legal_hold_kinds', '[]'::jsonb))));
  GET DIAGNOSTICS arch = ROW_COUNT;
  DELETE FROM public.notifications
   WHERE archived_at IS NOT NULL
     AND archived_at < now() - make_interval(days => greatest(coalesce((cfg->>'purge_after_days')::int, 365), 1))
     AND (read_at IS NOT NULL OR NOT coalesce((cfg->>'never_purge_unread')::boolean, true))
     AND NOT (kind = ANY (SELECT jsonb_array_elements_text(coalesce(cfg->'legal_hold_kinds', '[]'::jsonb))));
  GET DIAGNOSTICS purged = ROW_COUNT;
  IF public.wave0_job('notifications_retention') THEN
    PERFORM public.log_audit_write_job('notifications_retention', 'notification', 'retention', NULL,
      jsonb_build_object('archived', arch, 'purged', purged), 'ARCH46-44 retention tick');
  ELSE
    PERFORM public.log_audit_write('notifications_retention', 'notification', 'retention', NULL,
      jsonb_build_object('archived', arch, 'purged', purged), 'ARCH46-44 retention tick');
  END IF;
  RETURN jsonb_build_object('enabled', true, 'archived', arch, 'purged', purged);
END $$;

CREATE OR REPLACE FUNCTION public.activation_setting_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.wave0_require(public.app_ctx() IS NOT NULL OR public.app_actor() IS NOT NULL,
    'activation setting');
  IF p_key IS DISTINCT FROM 'license.vendor_key' THEN
    RAISE EXCEPTION 'activation setting: only license.vendor_key is readable here'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'license.vendor_key';
  RETURN jsonb_build_object('value', v);
END $$;

CREATE OR REPLACE FUNCTION public.notif_escalation_tick_checked() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_job('notification_policy')
    OR coalesce(public.app_actor_is_system_admin(), false), 'notification escalation tick');
  RETURN public.notif_escalation_tick();
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_conditions_match_checked(p_flow uuid, p_record uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(coalesce(public.app_actor_is_system_admin(), false)
    OR public.wave0_job('automation_flows'), 'automation flow conditions');
  RETURN public.automation_flow_conditions_match(p_flow, p_record);
END $$;

CREATE OR REPLACE FUNCTION public.engines_entity_reports_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'engines entity report');
  RETURN jsonb_build_object(
    'link_gaps', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.link_column_gaps() r), '[]'::jsonb),
    'check_gaps', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.check_constraint_gaps() r), '[]'::jsonb),
    'delete_matrix', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.delete_retention_matrix() r), '[]'::jsonb),
    'attachment_owners', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.attachment_owner_report() r), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.record_lineage_checked(p_kind text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'record lineage');
  RETURN public.record_lineage(p_kind, p_id);
END $$;

CREATE OR REPLACE FUNCTION public.delete_impact_dry_run_checked(p_table text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'delete impact dry run');
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.delete_impact_dry_run(p_table) r), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.fin_balance_checked(p_advance uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('financial_advances', 'view'), 'financial advance balance');
  RETURN public.fin_balance(p_advance);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_demand_project_queue_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'demand project queue');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('demand_id', q.demand_id, 'status', q.status,
             'attempts', q.attempts, 'queued_at', q.queued_at, 'project_id', p.project_id)
             ORDER BY q.queued_at DESC)
      FROM (SELECT * FROM public.pmo_demand_project_queue ORDER BY queued_at DESC LIMIT 200) q
      LEFT JOIN public.pmo_demand_projects p ON p.demand_id = q.demand_id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_payment_milestones_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  PERFORM public.wave0_require(a IS NOT NULL AND public.wave0_can('dashboard', 'view')
    AND 'pmo' = ANY (coalesce(public.app_dashboard_tabs(a), ARRAY[]::text[])), 'payment milestones');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(x ORDER BY x ->> 'payment_status', x ->> 'created_at') FROM (
      SELECT jsonb_build_object('node_id', n.id, 'name_en', n.name, 'name_ar', n.name_ar,
               'payment_status', n.payment_status, 'payment_amount', n.payment_amount,
               'payment_currency', n.payment_currency, 'site_id', n.site_id,
               'project_id', s.project_id, 'created_at', n.created_at,
               'validation', public.payment_milestone_validate(n.id),
               'ledger_ref', l.ledger_ref) AS x
        FROM public.pmo_wbs_nodes n JOIN public.sites s ON s.id = n.site_id
        LEFT JOIN public.pmo_milestone_ledger_links l ON l.node_id = n.id
       WHERE n.payment_milestone AND n.removed_at IS NULL
         AND (coalesce(public.app_actor_is_system_admin(), false)
              OR s.project_id = ANY (coalesce(public.pmo_member_project_ids(a), ARRAY[]::uuid[])))
       ORDER BY n.payment_status, n.created_at LIMIT 500) m), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.activation_packs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'activation packs');
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('code', code, 'name_en', name_en,
        'name_ar', name_ar, 'description_en', description_en, 'description_ar', description_ar)
        ORDER BY code) FROM public.activation_packs WHERE is_active), '[]'::jsonb),
    'runs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'pack_code', pack_code,
        'action', action, 'reason', reason, 'created_at', created_at, 'undone_at', undone_at)
        ORDER BY created_at DESC) FROM (SELECT * FROM public.activation_pack_runs
        ORDER BY created_at DESC LIMIT 50) r), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.wbs_templates_checked_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'WBS templates');
  RETURN jsonb_build_object('items', coalesce(public.wbs_templates_json(), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.wbs_template_apply_json(p_site uuid, p_template text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE created int;
BEGIN
  PERFORM public.wave0_require(public.wave0_can('settings', 'edit')
    OR public.wave0_can('admin.settings', 'edit'), 'WBS template apply');
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN
    RAISE EXCEPTION 'WBS template apply: site not found' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.pmo_wbs_nodes (site_id, code, node_kind, name, name_ar,
      dictionary_description, acceptance_criteria, duration_days, created_by, updated_by)
  SELECT p_site, t.node_code,
         CASE WHEN t.kind IN ('summary','phase','deliverable','work_package','control_account','milestone','task')
              THEN t.kind ELSE 'work_package' END,
         t.name_en, t.name_ar, nullif(t.dictionary, ''), nullif(t.acceptance, ''),
         greatest(t.duration_days, 1), public.app_actor(), public.app_actor()
    FROM public.wbs_template_nodes t WHERE t.template_code = p_template
  ON CONFLICT (site_id, code) WHERE removed_at IS NULL DO NOTHING;
  GET DIAGNOSTICS created = ROW_COUNT;
  PERFORM public.log_audit_write('wbs_template_apply', 'site', p_site::text, NULL,
    jsonb_build_object('template_code', p_template, 'created', created), p_reason);
  RETURN jsonb_build_object('template_code', p_template, 'site_id', p_site, 'created', created);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_content_library_checked_json(p_kind text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'content library');
  RETURN jsonb_build_object('items', coalesce(public.pmo_content_library_json(p_kind), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_content_library_save_json(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_content_library%ROWTYPE;
BEGIN
  PERFORM public.wave0_require(public.wave0_can('settings', 'edit')
    OR public.wave0_can('admin.settings', 'edit'), 'content library save');
  IF p ->> 'id' IS NOT NULL THEN
    UPDATE public.pmo_content_library SET kind = p ->> 'kind', title_en = p ->> 'title_en',
      title_ar = p ->> 'title_ar', body_en = coalesce(p ->> 'body_en', ''),
      body_ar = coalesce(p ->> 'body_ar', ''),
      variables = coalesce((SELECT array_agg(x) FROM jsonb_array_elements_text(coalesce(p -> 'variables', '[]'::jsonb)) x), ARRAY[]::text[]),
      is_archived = coalesce((p ->> 'is_archived')::boolean, false),
      updated_at = now(), row_version = row_version + 1
     WHERE id = (p ->> 'id')::uuid RETURNING * INTO r;
    IF NOT FOUND THEN RAISE EXCEPTION 'content library: item not found' USING ERRCODE = 'no_data_found'; END IF;
  ELSE
    INSERT INTO public.pmo_content_library (kind, title_en, title_ar, body_en, body_ar, variables, created_by)
    VALUES (p ->> 'kind', p ->> 'title_en', p ->> 'title_ar', coalesce(p ->> 'body_en', ''),
      coalesce(p ->> 'body_ar', ''),
      coalesce((SELECT array_agg(x) FROM jsonb_array_elements_text(coalesce(p -> 'variables', '[]'::jsonb)) x), ARRAY[]::text[]),
      public.app_actor()) RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('pmo_content_library_save', 'pmo_content', r.id::text, NULL,
    to_jsonb(r), p ->> 'reason');
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.vendor_sla_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'vendor SLA');
  RETURN jsonb_build_object(
    'rules', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC)
        FROM (SELECT * FROM public.vendor_sla_rules ORDER BY created_at DESC LIMIT 200) r), '[]'::jsonb),
    'scorecards', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.generated_at DESC)
        FROM (SELECT * FROM public.vendor_scorecards ORDER BY generated_at DESC LIMIT 200) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_presets_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'stage gate presets');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('code', code, 'name_en', name_en, 'name_ar', name_ar,
             'gates', gates) ORDER BY code) FROM public.pmo_gate_presets), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_my_day_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); due jsonb;
BEGIN
  PERFORM public.wave0_require(a IS NOT NULL, 'My Day PMO');
  due := public.pmo_benefit_reviews_due(current_date);
  IF NOT coalesce(public.app_actor_is_system_admin(), false)
     AND jsonb_typeof(due -> 'items') = 'array' THEN
    due := jsonb_set(due, '{items}', coalesce((
      SELECT jsonb_agg(e) FROM jsonb_array_elements(due -> 'items') e
       WHERE e ->> 'reviewer_id' = a::text
          OR coalesce(e -> 'reviewer_ids', '[]'::jsonb) @> to_jsonb(a::text)), '[]'::jsonb));
  END IF;
  RETURN jsonb_build_object('benefit_reviews', due, 'risk_escalations', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', id, 'title_en', title_en, 'title_ar', title_ar,
             'due_date', due_date, 'status', status) ORDER BY due_date)
      FROM (SELECT * FROM public.pmo_risk_responses WHERE owner_id = a
             AND due_date < current_date
             AND coalesce(status, 'open') NOT IN ('done', 'closed')
             ORDER BY due_date LIMIT 50) r), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_integration_flow_counts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'PMO integration flows');
  RETURN jsonb_build_object(
    'entry->demand', (SELECT count(*) FROM public.pmo_demands),
    'demand->gates', (SELECT count(*) FROM public.pmo_demands d
        JOIN public.pmo_stage_gate_decisions g ON g.subject_kind = 'site' AND g.subject_id = d.site_id
       WHERE d.status = 'accepted' AND g.gate_key = 'idea' AND g.decision = 'go'),
    'gates->allocation', (SELECT count(*) FROM public.pmo_stage_gate_decisions g
        JOIN public.pmo_allocations al ON al.site_id = g.subject_id
       WHERE g.subject_kind = 'site' AND g.decision = 'go' AND al.status = 'committed'),
    'allocation->wbs', (SELECT count(*) FROM public.pmo_allocations al
        JOIN public.pmo_wbs_nodes w ON w.site_id = al.site_id AND w.skill_code = al.skill_code
       WHERE al.status = 'committed' AND w.removed_at IS NULL),
    'wbs->finance', (SELECT count(*) FROM public.pmo_wbs_nodes w
        JOIN public.pmo_budget_cost_class b ON b.scope = 'site' AND b.ref = w.site_id
       WHERE w.removed_at IS NULL),
    'finance->risk', (SELECT count(*) FROM public.pmo_funding_sources f
        JOIN public.pmo_risk_exposure_snapshots s ON s.scope = 'site' AND s.site_id = f.site_id),
    'risk->reports', (SELECT count(*) FROM public.pmo_risk_exposure_snapshots s
       WHERE s.scope = 'site' AND s.site_id IS NOT NULL
         AND public.pmo_in_scope_site(s.site_id, NULL)));
END $$;

CREATE OR REPLACE FUNCTION public.settings_scoped_summary_json(p_key text, p_limit int, p_offset int)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'scoped settings summary');
  IF p_key IS NULL THEN
    RETURN jsonb_build_object('count', (SELECT count(*) FROM public.settings_scoped));
  END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.settings_scoped WHERE key = p_key AND scope = 'project'),
    'projects', coalesce((SELECT jsonb_agg(scope_project ORDER BY scope_project)
        FROM (SELECT scope_project FROM public.settings_scoped
               WHERE key = p_key AND scope = 'project' ORDER BY scope_project
               LIMIT greatest(coalesce(p_limit, 50), 0) OFFSET greatest(coalesce(p_offset, 0), 0)) s),
        '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.support_cases_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'view'), 'support cases report');
  RETURN jsonb_build_object(
    'totals', (SELECT jsonb_build_object(
        'cases_total', count(*)::int,
        'cases_open', count(*) FILTER (WHERE status IN ('open','in_progress','waiting'))::int,
        'cases_breached', count(*) FILTER (WHERE breached
          OR (status IN ('open','in_progress','waiting') AND resolution_due_at < now()))::int,
        'cases_resolved', count(*) FILTER (WHERE status IN ('resolved','closed'))::int,
        'last_case_at', max(opened_at)) FROM public.support_cases),
    'by_status', coalesce((SELECT jsonb_agg(jsonb_build_object('key', status, 'count', n) ORDER BY status)
        FROM (SELECT status, count(*)::int AS n FROM public.support_cases GROUP BY status) s), '[]'::jsonb),
    'by_severity', coalesce((SELECT jsonb_agg(jsonb_build_object('key', severity, 'count', n) ORDER BY severity)
        FROM (SELECT severity, count(*)::int AS n FROM public.support_cases GROUP BY severity) s), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'status', status,
          'severity', severity, 'opened_at', opened_at, 'resolved_at', resolved_at,
          'breached', breached OR (status IN ('open','in_progress','waiting')
                      AND resolution_due_at < now())) ORDER BY opened_at DESC, id DESC)
        FROM (SELECT * FROM public.support_cases ORDER BY opened_at DESC, id DESC LIMIT 20) r), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.slack_workspace_team_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE team text;
BEGIN
  PERFORM public.wave0_require(public.wave0_can('admin.settings', 'edit'), 'Slack workspace');
  SELECT team_id INTO team FROM public.slack_workspaces WHERE id = p_id;
  IF team IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('team_id', team);
END $$;

CREATE OR REPLACE FUNCTION public.automation_outbox_queue_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(coalesce(public.app_actor_is_system_admin(), false), 'automation queue');
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('channel', channel, 'status', status, 'n', n)
             ORDER BY channel, status)
      FROM (SELECT channel, status, count(*) AS n FROM public.automation_event_outbox
             GROUP BY channel, status) q), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_skips_json(p_rule uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(coalesce(public.app_actor_is_system_admin(), false), 'automation flow skips');
  RETURN (SELECT jsonb_build_object(
      'skipped_conditions', count(*) FILTER (WHERE reason = 'conditions')::int,
      'skips', coalesce(jsonb_agg(jsonb_build_object('period_key', period_key, 'target', target,
        'reason', reason, 'detail', detail, 'at', created_at) ORDER BY created_at DESC), '[]'::jsonb))
    FROM public.automation_flow_skips WHERE rule_id = p_rule);
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_exists_json(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fid uuid;
BEGIN
  PERFORM public.wave0_require(coalesce(public.app_actor_is_system_admin(), false)
    OR public.wave0_job('automation_flows'), 'automation flow exists');
  SELECT id INTO fid FROM public.automation_flows WHERE code = p_code;
  RETURN jsonb_build_object('id', fid, 'exists', fid IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION public.automation_impact_json(p_regs text[], p_trigger_ids text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); visible text[];
BEGIN
  PERFORM public.wave0_require(a IS NOT NULL, 'automation impact');
  SELECT coalesce(array_agg(DISTINCT d.register_key), ARRAY[]::text[]) INTO visible
    FROM public.register_definitions d
   WHERE d.register_key = ANY (coalesce(p_regs, ARRAY[]::text[]))
     AND public.app_has_permission(a, d.module_key, 'view'::"PermissionAction");
  RETURN jsonb_build_object(
    'triggers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id::text,
          'register_key', t.register_key, 'field_code', t.field_code,
          'target_register', k.target_register, 'source_field', t.source_field,
          'target_field', t.target_field, 'enabled', t.enabled))
        FROM public.link_triggers t
        JOIN public.register_links k ON k.register_key = t.register_key
         AND k.field_code = t.field_code AND k.is_active
       WHERE t.register_key = ANY (visible) OR k.target_register = ANY (visible)), '[]'::jsonb),
    'flows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id::text, 'code', f.code,
          'enabled', f.enabled, 'trigger_register_key', f.trigger ->> 'register_key',
          'action_types', coalesce((SELECT jsonb_agg(x ->> 'type')
              FROM jsonb_array_elements(f.actions) x), '[]'::jsonb),
          'link_trigger_ids', coalesce((SELECT jsonb_agg(x ->> 'link_trigger_id')
              FROM jsonb_array_elements(f.actions) x
             WHERE x ->> 'link_trigger_id' IS NOT NULL), '[]'::jsonb)))
        FROM public.automation_flows f
       WHERE f.trigger ->> 'register_key' = ANY (visible)
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(f.actions) x
                      WHERE x ->> 'link_trigger_id' = ANY (coalesce(p_trigger_ids, ARRAY[]::text[])))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.intake_staged_report_json(p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regions int[] := public.wf_actor_regions('sites', 'view'::"PermissionAction");
BEGIN
  PERFORM public.wave0_require(public.app_actor() IS NOT NULL
    AND (regions IS NULL OR cardinality(regions) > 0), 'intake staged report');
  RETURN coalesce((SELECT jsonb_agg(x) FROM (
      SELECT jsonb_build_object('kind', kind, 'pending', pending, 'conflict', conflict,
               'oldest_waiting_at', oldest_waiting_at,
               'age_days', CASE WHEN oldest_waiting_at IS NULL THEN NULL
                                ELSE (CURRENT_DATE - oldest_waiting_at::date) END,
               'total', count(*) OVER ()) AS x
        FROM (SELECT kind,
                count(*) FILTER (WHERE status = 'pending')::int AS pending,
                count(*) FILTER (WHERE status = 'conflict')::int AS conflict,
                min(created_at) FILTER (WHERE status = 'pending') AS oldest_waiting_at
                FROM public.intake_staged GROUP BY kind) q
       WHERE pending > 0 OR conflict > 0
       ORDER BY kind COLLATE "C" LIMIT greatest(coalesce(p_limit, 50), 0)) r), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.trust_outbox_emit_json(p_event text, p_subject jsonb, p_dedupe text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inserted int;
BEGIN
  PERFORM public.wave0_require(public.app_ctx() IS NOT NULL, 'trust outbox emit');
  IF p_event NOT IN ('trust_kek_rewrap','trust_seal_vault_locked','trust_seal_vault_created',
                     'trust_secret_wiped','trust_settings_saved') THEN
    RAISE EXCEPTION 'trust outbox emit: unknown event' USING ERRCODE = 'check_violation';
  END IF;
  IF p_subject IS NULL OR jsonb_typeof(p_subject) <> 'object' OR length(p_subject::text) > 8000
     OR coalesce(btrim(p_dedupe), '') = '' OR length(p_dedupe) > 240 THEN
    RAISE EXCEPTION 'trust outbox emit: subject/dedupe out of bounds' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.automation_event_outbox
    (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
  VALUES ('trust', p_event,
    p_subject || jsonb_build_object('retry_policy',
      jsonb_build_object('max_attempts', 5, 'backoff_minutes', jsonb_build_array(1,5,15,60)),
      'dead_letter', true, 'delivery_log', 'intfw_events'),
    'trust:kms_hsm', p_dedupe, 'pending', 0, now())
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN jsonb_build_object('inserted', inserted > 0);
END $$;

CREATE OR REPLACE FUNCTION public.gateway_outbox_summary_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.app_actor() IS NOT NULL, 'gateway outbox summary');
  RETURN (SELECT jsonb_build_object(
      'pending', count(*) FILTER (WHERE status = 'pending')::int,
      'dead', count(*) FILTER (WHERE status = 'dead')::int,
      'done_today', count(*) FILTER (WHERE status = 'done'
                      AND processed_at >= date_trunc('day', now()))::int)
    FROM public.automation_event_outbox WHERE source = 'contractors_gateway');
END $$;

CREATE OR REPLACE FUNCTION public.intfw_connections_job_json(p_enabled_only boolean, p_limit int)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wave0_require(public.wave0_job('connector_self_healing')
    OR public.wave0_job('ext_verify') OR public.wave0_can('admin.settings', 'view'),
    'integration connections job read');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('key', key, 'enabled', enabled,
             'last_test_status', last_test_status) ORDER BY key)
      FROM (SELECT key, enabled, last_test_status FROM public.intfw_connections
             WHERE NOT coalesce(p_enabled_only, false) OR enabled
             ORDER BY key LIMIT greatest(coalesce(p_limit, 100), 0)) c), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.report_subscription_count_json(p_schedule_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0;
BEGIN
  PERFORM public.wave0_require(public.wave0_can('dashboard', 'view')
    OR public.wave0_can('admin.settings', 'view'), 'report subscription count');
  IF to_regclass('public.report_subscriptions') IS NOT NULL
     AND coalesce(cardinality(p_schedule_ids), 0) > 0 THEN
    EXECUTE 'SELECT count(*)::int FROM public.report_subscriptions '
         || 'WHERE schedule_id = ANY ($1) AND paused = false' INTO n USING p_schedule_ids;
  END IF;
  RETURN jsonb_build_object('count', n);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.log_audit_write_job(text,text,text,jsonb,jsonb,text)',
    'public.dashboard_target_policy_state()',
    'public.pmo_plc_governance_settings_state()',
    'public.notifications_retention_tick()',
    'public.activation_setting_json(text)',
    'public.notif_escalation_tick_checked()',
    'public.automation_flow_conditions_match_checked(uuid,uuid)',
    'public.engines_entity_reports_json()',
    'public.record_lineage_checked(text,text)',
    'public.delete_impact_dry_run_checked(text)',
    'public.fin_balance_checked(uuid)',
    'public.pmo_demand_project_queue_json()',
    'public.pmo_payment_milestones_json()',
    'public.activation_packs_json()',
    'public.wbs_templates_checked_json()',
    'public.wbs_template_apply_json(uuid,text,text)',
    'public.pmo_content_library_checked_json(text)',
    'public.pmo_content_library_save_json(jsonb)',
    'public.vendor_sla_json()',
    'public.pmo_gate_presets_json()',
    'public.pmo_my_day_json()',
    'public.pmo_integration_flow_counts_json()',
    'public.settings_scoped_summary_json(text,int,int)',
    'public.support_cases_report_json()',
    'public.slack_workspace_team_json(uuid)',
    'public.automation_outbox_queue_json()',
    'public.automation_flow_skips_json(uuid)',
    'public.automation_flow_exists_json(text)',
    'public.automation_impact_json(text[],text[])',
    'public.intake_staged_report_json(int)',
    'public.trust_outbox_emit_json(text,jsonb,text)',
    'public.gateway_outbox_summary_json()',
    'public.intfw_connections_job_json(boolean,int)',
    'public.report_subscription_count_json(uuid[])',
  ] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
        EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
      END IF;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.mail_send_guard(text)', 'public.meeting_carry_actions(uuid)',
    'public.log_audit_write(text,text,text,jsonb,jsonb,text,uuid,integer,uuid,boolean)'
  ] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
      END IF;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.wave0_can(text,text)', 'public.wave0_job(text)', 'public.wave0_require(boolean,text)',
    'public.notif_escalation_tick(timestamptz)',
    'public.automation_flow_conditions_match(uuid,uuid)',
    'public.link_column_gaps()', 'public.check_constraint_gaps()',
    'public.delete_retention_matrix()', 'public.attachment_owner_report()',
    'public.record_lineage(text,text)', 'public.delete_impact_dry_run(text)',
    'public.payment_milestone_validate(uuid)', 'public.pmo_benefit_reviews_due(date)',
    'public.pmo_in_scope_site(uuid,integer)', 'public.fin_balance(uuid)',
    'public.wbs_templates_json()', 'public.pmo_content_library_json(text)'
  ] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM pmis_app', f);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
      END IF;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pmo_wbs_nodes','vendor_sla_rules','vendor_scorecards','pmo_risk_responses',
    'pmo_demands','pmo_stage_gate_decisions','pmo_allocations','pmo_budget_cost_class',
    'pmo_funding_sources','pmo_risk_exposure_snapshots','settings_scoped','support_cases',
    'slack_workspaces','activation_packs','activation_pack_runs','automation_flows',
    'wbs_template_nodes','pmo_gate_presets','automation_flow_skips','link_triggers',
    'intake_staged','pmo_demand_project_queue','pmo_milestone_ledger_links',
    'automation_event_outbox','pmo_content_library','intfw_connections'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS wave0_actor_read ON public.%I', t);
      EXECUTE format('DROP POLICY IF EXISTS wave0_actor_write ON public.%I', t);
      EXECUTE format('DROP POLICY IF EXISTS wave0_actor_update ON public.%I', t);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
         AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
      END IF;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE f text; t text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.pmo_payment_milestones_json()','public.activation_packs_json()',
    'public.pmo_integration_flow_counts_json()','public.log_audit_write_job(text,text,text,jsonb,jsonb,text)',
    'public.activation_setting_json(text)'] LOOP
    IF to_regprocedure(f) IS NULL THEN
      RAISE EXCEPTION 'wave0 1242 self-check: door % missing', f;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND NOT has_function_privilege('sham_app', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'wave0 1242 self-check: sham_app cannot execute %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.notif_escalation_tick(timestamptz)','public.fin_balance(uuid)',
    'public.record_lineage(text,text)'] LOOP
    IF to_regprocedure(f) IS NOT NULL
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND has_function_privilege('sham_app', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'wave0 1242 self-check: original % still granted to sham_app', f;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['pmo_wbs_nodes','settings_scoped','support_cases','automation_event_outbox'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND has_table_privilege('sham_app', 'public.' || t, 'SELECT') THEN
      RAISE EXCEPTION 'wave0 1242 self-check: direct SELECT on % still granted', t;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
              AND policyname LIKE 'wave0_actor%') THEN
    RAISE EXCEPTION 'wave0 1242 self-check: generic wave0 actor policy remains';
  END IF;
END $$;
