-- 9891_pmo_reports_registry_guard: registry declarations for the PMO
-- settings keys seeded by 9612/9643/9647, the project-isolation policy for
-- the site-bound pmo_demands table, and a dynamic programme guard in
-- pmo_project_save (the static EXISTS references tables that may not exist
-- yet, which PostgreSQL rejects at plan time).
-- Mirror: db/sql/9891_pmo_reports_registry_guard.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.metrics_dictionary', 'pmo', 'object', '{"items": []}'::jsonb, 'admin_set_pmo_metric', '/settings/data/pmo-metrics', 'PMO metrics dictionary mirror of the dictionary tables (migration 9649).', 'pmo reports registry (9891): declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["items"]}'::jsonb, '{"control":"json","section":"data/pmo-metrics","label_en":"PMO metrics dictionary","label_ar":"قاموس مقاييس مكتب إدارة المشاريع","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/pmo-metrics","en":"PMO metrics settings screen","ar":"شاشة إعدادات مقاييس مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.reports', 'pmo', 'object', '{"enabled": true, "odata_enabled": true, "scheduled_enabled": true, "unattended": false, "default_window_days": 30, "max_rows": 100, "drill_limit": 100, "max_schedules_per_owner": 20, "run_retention_days": 365, "notify_on_run": false, "notify_on_failure": true}'::jsonb, 'admin_set_pmo_reports', '/settings/data/pmo-metrics', 'PMO reports switches and defaults (migration 9649).', 'pmo reports registry (9891): declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["enabled","odata_enabled","scheduled_enabled","unattended","default_window_days","max_rows","drill_limit","max_schedules_per_owner","run_retention_days","notify_on_run","notify_on_failure"]}'::jsonb, '{"control":"json","section":"data/pmo-metrics","label_en":"PMO reports settings","label_ar":"إعدادات تقارير مكتب إدارة المشاريع","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/pmo-metrics","en":"PMO metrics settings screen","ar":"شاشة إعدادات مقاييس مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.report_schedules', 'pmo', 'object', '{"items": []}'::jsonb, 'pmo_report_schedule_save', '/settings/data/pmo-metrics', 'PMO scheduled reports of every owner (migration 9649).', 'pmo reports registry (9891): declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["items"]}'::jsonb, '{"control":"json","section":"data/pmo-metrics","label_en":"PMO report schedules","label_ar":"جداول تقارير مكتب إدارة المشاريع","order":102}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/pmo-metrics","en":"PMO metrics settings screen","ar":"شاشة إعدادات مقاييس مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.settings', 'pmo', 'object', '{"version": 0}'::jsonb, 'admin_save_pmo_settings', '/settings/pmo', 'PMO settings document (migration 9643).', 'pmo reports registry (9891): declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["version"]}'::jsonb, '{"control":"json","section":"pmo/settings","label_en":"PMO settings","label_ar":"إعدادات مكتب إدارة المشاريع","order":90}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/pmo-metrics","en":"PMO metrics settings screen","ar":"شاشة إعدادات مقاييس مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.telecom_metrics', 'pmo', 'object', '{"version": 0}'::jsonb, 'admin_save_setting', '/settings/registry', 'PMO telecom metrics settings (migration 9647).', 'pmo reports registry (9891): declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["version"]}'::jsonb, '{"control":"json","section":"pmo/telecom-metrics","label_en":"PMO telecom metrics","label_ar":"مقاييس الاتصالات لمكتب إدارة المشاريع","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/pmo-metrics","en":"PMO metrics settings screen","ar":"شاشة إعدادات مقاييس مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The three PMO report keys carry their real shapes even where an earlier
-- apply declared them: dictionary and schedules are {items}, the reports
-- setting is its switch/default keys, and the two admin doors step up.
UPDATE public.settings_registry SET
  default_value = '{"items": []}'::jsonb, validation = '{"required_keys":["items"]}'::jsonb,
  audit_policy = '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, updated_at = now()
 WHERE key = 'pmo.metrics_dictionary';
UPDATE public.settings_registry SET
  default_value = '{"enabled": true, "odata_enabled": true, "scheduled_enabled": true, "unattended": false, "default_window_days": 30, "max_rows": 100, "drill_limit": 100, "max_schedules_per_owner": 20, "run_retention_days": 365, "notify_on_run": false, "notify_on_failure": true}'::jsonb,
  validation = '{"required_keys":["enabled","odata_enabled","scheduled_enabled","unattended","default_window_days","max_rows","drill_limit","max_schedules_per_owner","run_retention_days","notify_on_run","notify_on_failure"]}'::jsonb,
  audit_policy = '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, updated_at = now()
 WHERE key = 'pmo.reports';
UPDATE public.settings_registry SET
  default_value = '{"items": []}'::jsonb, validation = '{"required_keys":["items"]}'::jsonb, updated_at = now()
 WHERE key = 'pmo.report_schedules';

DO $$
DECLARE t record; expr text;
BEGIN
  FOR t IN
    SELECT c.relname AS tbl
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND c.relname NOT IN ('projects', 'project_members', 'sites')
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'site_id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped)
  LOOP
    expr := 'NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)';
    EXECUTE format('DROP POLICY IF EXISTS project_isolation ON public.%I', t.tbl);
    EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)', t.tbl, expr, expr);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_project_save(p_id uuid, p_code text, p_name_en text, p_name_ar text, p_status text, p_portfolio_id uuid, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.projects%ROWTYPE; before jsonb; after jsonb; nid uuid; cur_pf uuid;
BEGIN
  IF public.pmo_actor_is_portfolio_admin() THEN
    NULL;
  ELSIF p_portfolio_id IS NOT NULL THEN
    -- an operator may create/edit a project only inside their own portfolio, and may not move
    -- a project out of another portfolio into theirs (or out of theirs elsewhere)
    PERFORM public.pmo_require_portfolio_write(p_portfolio_id, 'assign_projects');
    IF p_id IS NOT NULL THEN
      SELECT pp.portfolio_id INTO cur_pf FROM public.pmo_portfolio_projects pp WHERE pp.project_id = p_id;
      IF cur_pf IS DISTINCT FROM p_portfolio_id THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A portfolio operator may not move a project between portfolios.'));
      END IF;
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 3 AND 30 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '3 to 30 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active', 'on_hold', 'terminated', 'complete') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, active, on_hold, terminated or complete.'))));
  END IF;
  IF p_portfolio_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portfolio_id', 'unknown', 'No such portfolio.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.projects p WHERE p.code = btrim(p_code) AND p.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A project with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.projects (code, name_en, name_ar, status, created_by)
    VALUES (btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_status, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.projects WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_project_json(p_id, public.app_actor());
    UPDATE public.projects SET code = btrim(p_code), name_en = btrim(p_name_en), name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''),
      status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  -- Programme consistency (P5): a project in a programme stays in that programme's portfolio.
  IF p_id IS NOT NULL AND to_regclass('public.pmo_programme_projects') IS NOT NULL
     AND to_regclass('public.pmo_programmes') IS NOT NULL THEN
    DECLARE in_other boolean;
    BEGIN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp '
           || 'JOIN public.pmo_programmes pr ON pr.id = pp.programme_id '
           || 'WHERE pp.project_id = $1 AND pr.portfolio_id IS DISTINCT FROM $2)'
        INTO in_other USING nid, p_portfolio_id;
      IF in_other THEN
        PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project is in a programme of another portfolio; remove it from the programme first.'));
      END IF;
    END;
  END IF;
  DELETE FROM public.pmo_portfolio_projects WHERE project_id = nid;
  IF p_portfolio_id IS NOT NULL THEN
    INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by) VALUES (p_portfolio_id, nid, public.app_actor());
  END IF;
  after := public.pmo_project_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_project_create' ELSE 'pmo_project_update' END, 'project', nid::text, before, after, btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'project_changed',
        jsonb_build_object('occurrence_key', 'project:' || nid::text || ':v' || (after ->> 'row_version'),
          'project_id', nid::text, 'portfolio_id', p_portfolio_id::text, 'status', p_status, 'label', btrim(p_code)),
        'project:' || nid::text || ':v' || (after ->> 'row_version');
  END IF;
  RETURN after;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'ALTER FUNCTION public.pmo_project_save(uuid,text,text,text,text,uuid,text,integer) OWNER TO pmis_definer';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_reports_registry_guard_applied', 'workflow', NULL,
  jsonb_build_object('keys', jsonb_build_array('pmo.metrics_dictionary','pmo.reports','pmo.report_schedules','pmo.settings','pmo.telecom_metrics'),
    'isolation', 'project_isolation policy refreshed for site-bound tables'),
  'Settings registry completeness and project isolation for PMO demand (migration 9891).');
