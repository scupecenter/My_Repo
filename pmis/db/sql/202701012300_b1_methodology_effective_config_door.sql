-- 202701012300_b1_methodology_effective_config_door (B1, deep root): the
-- scan door (202701011300) admits the signed notification_policy job, but
-- methodology_linkage_scan then calls methodology_effective_config(p.id)
-- per project in its hybrid Fix/Flex and per-class SLA loops. That door
-- required a signed-in actor with dashboard/view, so the job (no actor)
-- was refused with insufficient_privilege (42501) as soon as hybrid
-- release or agile work-item data existed; an empty database never
-- reached the call. The door is now explicit, like the scan door: the
-- signed notification_policy job alone, an actor with dashboard/view on
-- the project (the original manual path), or an actor with settings/edit
-- (the manual scan door). The original body moves to
-- methodology_effective_config_core_b1 with only its actor guard removed
-- (body restated explicitly below); the wrapper is the sole caller
-- surface and its refusal names itself so a job_runs row is self-identifying.
-- Deeper check, so the rejection does not repeat one level down:
-- governance_effective_config carries no actor guard (project/CCB
-- triggers and the pmo/view + settings/view API doors call it), so the
-- signed job passes it; methodology_settings_read carries no actor guard
-- either and is internal only (EXECUTE revoked from PUBLIC and never
-- granted to sham_app/pmis_app, re-asserted below), reached solely from
-- definer doors that already checked their caller.
-- Mirror: db/sql/202701012300_b1_methodology_effective_config_door.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regprocedure('public.methodology_effective_config_core_b1(uuid)') IS NULL THEN
    ALTER FUNCTION public.methodology_effective_config(uuid)
      RENAME TO methodology_effective_config_core_b1;
  END IF;
END $$;

-- The core body, verbatim from 97033 with only the actor guard removed;
-- the wrapper below re-imposes it plus the signed-job and settings/edit
-- paths, so no caller reaches this body unchecked.
CREATE OR REPLACE FUNCTION public.methodology_effective_config_core_b1(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.projects%ROWTYPE; gov jsonb; cfg jsonb; roles jsonb;
  meth text; tabs jsonb; missing jsonb; handover jsonb;
BEGIN
  -- grant-gate: internal core, EXECUTE revoked from PUBLIC/sham_app/pmis_app;
  -- the methodology_effective_config wrapper below is the sole door.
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

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
      FROM sham_app;
    REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
      FROM pmis_app;
    REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.methodology_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'notification_policy'
     AND NOT (public.app_actor() IS NOT NULL
              AND (public.app_assignment_project_visible(
                     p_project_id, 'dashboard', 'view')
                   OR public.app_can('settings', 'edit'))) THEN
    RAISE EXCEPTION 'methodology_effective_config: signed notification_policy job, dashboard/view actor or settings/edit actor required (job_name=%, actor=%)',
      coalesce(public.app_ctx_get('job_name'), ''),
      coalesce(public.app_actor()::text, '')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.methodology_effective_config_core_b1(p_project_id);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_effective_config(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_effective_config(uuid)
      TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_effective_config(uuid)
      TO pmis_app;
  END IF;
END $$;
