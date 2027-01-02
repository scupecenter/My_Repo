-- 202701011210_notification_policy_methodology_job: the hourly
-- notification_policy job failed with 'not allowed' whenever the
-- database held a hybrid release or an in-flight agile item:
-- methodology_linkage_scan (202612302015) reads its hybrid Fix/Flex
-- tolerance and per-class SLA hours through
-- methodology_effective_config (97033), whose door requires a
-- signed-in actor with dashboard view, but the job runs with no
-- actor (signed job context only). The whole notification_policy
-- transaction rolled back, so every hourly step in it (policy tick,
-- media, share links, escalation, quiet summary) was lost.
-- Fix: admit exactly the signed notification_policy job context to
-- the read door, the share_link_tick / notif_quiet_tick precedent.
-- Person access is unchanged. CREATE OR REPLACE preserves owner
-- and grants. No table, no RLS, no grant change.
-- Mirror: db/sql/202701011210_notification_policy_methodology_job.sql
-- (byte-identical to the prisma migration).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.methodology_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.projects%ROWTYPE; gov jsonb; cfg jsonb; roles jsonb;
  meth text; tabs jsonb; missing jsonb; handover jsonb;
BEGIN
  -- The hourly notification_policy job (methodology_linkage_scan, called
  -- from JobsService.notificationPolicyStep) reads the hybrid/SLA
  -- thresholds through this door with no signed-in actor; admit exactly
  -- that signed job context (the share_link_tick / notif_quiet_tick
  -- precedent). Every person still needs dashboard view on the project.
  IF NOT (public.app_ctx_get('via') = 'job'
          AND public.app_ctx_get('job_name') = 'notification_policy')
     AND (public.app_actor() IS NULL
          OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'view')) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO p FROM public.projects WHERE id = p_project_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  gov := public.governance_effective_config(p_project_id);
  cfg := public.methodology_settings_read();
  IF gov -> 'methodology_config' IS NOT NULL
     AND jsonb_typeof(gov -> 'methodology_config') = 'object' THEN
    cfg := public.methodology_config_merge(cfg, gov -> 'methodology_config');
  END IF;
  cfg := public.methodology_config_merge(cfg, coalesce(p.agile_board_config, '{}'::jsonb));
  meth := p.delivery_methodology;
  SELECT coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object(
      'display_name', u.display_name, 'employee_id', u.employee_id)
      ORDER BY r.role, r.is_primary DESC), '[]'::jsonb)
    INTO roles FROM public.project_methodology_roles r
    LEFT JOIN public.users u ON u.id = r.user_id WHERE r.project_id = p.id;
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO missing
    FROM jsonb_array_elements_text(coalesce(cfg -> 'required_roles', '[]'::jsonb)) x
   WHERE meth IN ('scrum','hybrid')
     AND NOT EXISTS (SELECT 1 FROM public.project_methodology_roles r
                      WHERE r.project_id = p.id AND r.role = x);
  IF meth IN ('scrum','hybrid')
     AND coalesce((cfg #>> '{scrum,require_product_owner}')::boolean, true)
     AND NOT (missing @> '"product_owner"'::jsonb)
     AND NOT EXISTS (SELECT 1 FROM public.project_methodology_roles r
                      WHERE r.project_id = p.id AND r.role = 'product_owner') THEN
    missing := missing || '"product_owner"'::jsonb;
  END IF;
  IF meth IN ('scrum','hybrid')
     AND coalesce((cfg #>> '{scrum,require_scrum_master}')::boolean, true)
     AND NOT (missing @> '"scrum_master"'::jsonb)
     AND NOT EXISTS (SELECT 1 FROM public.project_methodology_roles r
                      WHERE r.project_id = p.id AND r.role = 'scrum_master') THEN
    missing := missing || '"scrum_master"'::jsonb;
  END IF;
  tabs := CASE meth
    WHEN 'waterfall' THEN '["stages","wbs","tasks"]'::jsonb
    WHEN 'scrum' THEN '["backlog","sprints","board","releases","agile_metrics"]'::jsonb
    WHEN 'kanban' THEN '["backlog","board","releases","agile_metrics"]'::jsonb
    ELSE '["stages","backlog","sprints","board","releases","agile_metrics"]'::jsonb END;
  IF NOT coalesce((cfg ->> 'hide_irrelevant_tabs')::boolean, true) THEN
    tabs := '["stages","wbs","tasks","backlog","sprints","board","releases","agile_metrics"]'::jsonb;
  END IF;
  SELECT jsonb_build_object(
      'mode', p.handover_mode,
      'open_releases', count(*) FILTER (WHERE status IN ('planned','ready')),
      'handed_over_releases', count(*) FILTER (WHERE status = 'handed_over'),
      'latest_status', (SELECT status FROM public.agile_releases
                         WHERE project_id = p.id ORDER BY updated_at DESC LIMIT 1))
    INTO handover FROM public.agile_releases WHERE project_id = p.id;
  RETURN jsonb_build_object(
    'project_id', p.id, 'code', p.code,
    'delivery_methodology', meth,
    'inherited_default_methodology',
      coalesce(gov ->> 'default_methodology', cfg ->> 'default_methodology', 'waterfall'),
    'methodology_source', coalesce(gov #>> '{source_map,default_methodology}', 'org'),
    'agile_board_config', p.agile_board_config,
    'handover_mode', p.handover_mode,
    'handover', handover,
    'version', p.methodology_version,
    'config', cfg,
    'roles', roles,
    'missing_required_roles', missing,
    'visible_tabs', tabs,
    'governance', gov);
END $$;
