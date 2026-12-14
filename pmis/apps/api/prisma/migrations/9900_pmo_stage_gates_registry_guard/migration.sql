-- 9900_pmo_stage_gates_registry_guard: registry declarations for the PMO stage-gates settings keys seeded by 9795/11620 and the foundation keys 9643/9647, the project-isolation policy for site-bound tables, a dynamic programme guard in pmo_project_save (the static EXISTS references tables that may not exist yet, which PostgreSQL rejects at plan time), and the data-reset classification of pmo_gate_assurance and pmo_decision_register (11620).
-- Mirror: db/sql/9900_pmo_stage_gates_registry_guard.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.maturity', 'pmo', 'object', '{"target_level": 3}'::jsonb, 'admin_set_pmo_maturity', '/settings/pmo/advanced', 'PMO maturity target level, 1 to 5 (migration 9795).', 'pmo stage gates registry (9900): key seeded by 9795, declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["target_level"]}'::jsonb, '{"control":"json","section":"pmo/advanced","label_en":"PMO maturity target","label_ar":"هدف نضج مكتب إدارة المشاريع","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/advanced","en":"PMO advanced settings","ar":"الإعدادات المتقدمة لمكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.gate_assurance', 'pmo', 'object', '{"enabled":false,"require_independent_assurer":true,"assurance_expiry_days":90,"evidence_require_hash":true,"decision_register":{"enabled":false,"require_rationale":true,"require_evidence_link":true}}'::jsonb, 'admin_save_setting', '/settings/pmo/advanced', 'Gate assurance and unified decision register settings (migration 11620). Off by default.', 'pmo stage gates registry (9900): key seeded by 11620, declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["enabled","decision_register"]}'::jsonb, '{"control":"json","section":"pmo/advanced","label_en":"Gate assurance","label_ar":"ضمان البوابات","order":101}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/advanced","en":"PMO advanced settings","ar":"الإعدادات المتقدمة لمكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.settings', 'pmo', 'object', '{"version": 0}'::jsonb, 'admin_save_pmo_settings', '/settings/pmo', 'PMO settings document (migration 9643).', 'pmo stage gates registry (9900): key seeded by 9643, declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["version"]}'::jsonb, '{"control":"json","section":"pmo/settings","label_en":"PMO settings","label_ar":"إعدادات مكتب إدارة المشاريع","order":90}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo","en":"PMO settings screen","ar":"شاشة إعدادات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.telecom_metrics', 'pmo', 'object', '{}'::jsonb, 'admin_save_setting', '/settings/registry', 'PMO telecom metrics settings (migration 9647).', 'pmo stage gates registry (9900): key seeded by 9647, declared with its seed shape', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"pmo/telecom-metrics","label_en":"PMO telecom metrics","label_ar":"مقاييس الاتصالات لمكتب إدارة المشاريع","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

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
VALUES ('pmo_demand_registry_isolation_applied', 'workflow', NULL,
  jsonb_build_object('keys', jsonb_build_array('pmo.demand','pmo.settings','pmo.telecom_metrics'),
    'isolation', 'project_isolation policy refreshed for site-bound tables'),
  'Settings registry completeness and project isolation for PMO demand (migration 9887).');

-- Data reset classification (9900): register rows are project data
-- (DELETE, part 'sites'); the reset owner may delete them.
DO $$
DECLARE def text; missing text[] := '{}'; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_gate_assurance''' IN def) = 0 THEN missing := array_append(missing, 'pmo_gate_assurance'); END IF;
  IF position('''pmo_decision_register''' IN def) = 0 THEN missing := array_append(missing, 'pmo_decision_register'); END IF;
  IF array_length(missing, 1) IS NOT NULL THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    FOREACH t IN ARRAY missing LOOP
      def := replace(def, '(''baseline_entries'', ''delete''',
        format('(''%s'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''', t));
    END LOOP;
    EXECUTE def;
  END IF;
    EXECUTE 'GRANT SELECT, DELETE ON public.pmo_gate_assurance TO pmis_reset_owner';
    EXECUTE 'GRANT SELECT, DELETE ON public.pmo_decision_register TO pmis_reset_owner';
END $$;

-- Data reset delete order: a DELETE classification alone is not enough, the
-- tables must also take their place in data_reset_core's order (children
-- first, before the baseline rows), or the reset refuses them outright.
DO $$
DECLARE r record; def text; t text;
  marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_gate_assurance', 'pmo_decision_register'] LOOP
    FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
      def := pg_get_functiondef(r.oid);
      IF position('''' || t || '''' IN def) = 0 THEN
        IF position(marker IN def) = 0 THEN
          RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
        EXECUTE replace(def, marker, '''' || t || ''', ' || marker);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_stage_gates_registry_guard_applied', 'workflow', NULL,
  jsonb_build_object('keys', jsonb_build_array('pmo.maturity', 'pmo.gate_assurance', 'pmo.settings', 'pmo.telecom_metrics'),
    'isolation', 'project_isolation policy refreshed for site-bound tables'),
  'Settings registry completeness, project isolation and reset classification (migration 9900).');
