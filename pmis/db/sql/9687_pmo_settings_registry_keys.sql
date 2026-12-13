-- 9687_pmo_settings_registry_keys (contract 0.15.9687): the PMO settings keys registered in
-- the central registry, and the programme-consistency check in pmo_project_save made safe when
-- the programme tables do not exist yet.
-- Mirror: db/sql/9687_pmo_settings_registry_keys.sql (kept byte-identical).
--
-- The PMO foundation carrier seeds pmo.settings (9643) and pmo.telecom_metrics (9647) while the
-- central settings registry (9639-9659) does not declare them, so the completeness check flags
-- both keys and an admin cannot see them in one place. Each key is declared once with the
-- complete default its seed carries today, global scope only, an editor with Arabic and English
-- labels, its owner door, its screen, its audit policy and its where-used consumers. No default
-- value changes and an admin-set value is never touched.
--
-- pmo_project_save referenced public.pmo_programme_projects statically behind a to_regclass
-- guard in the same IF condition; PostgreSQL still plans the relation, so every project save
-- failed with relation-does-not-exist until the programme tables land. The check now runs as
-- dynamic SQL only when both tables exist; behaviour is unchanged once they do.
-- No permission, role or grant change; RLS is unchanged. Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.settings', 'pmo', 'object', '{"version":0,"export":{"default_format":"xlsx","notify_on_done":false,"include_audit":false},"allocation":{"default_weekly_hours":40,"allow_overload":false},"reports":{"default_scope":"all","include_unverified":false},"rounding":{"deviation_bound":0.01},"reconciliation":{"enabled":true},"strategy":{"fit_weight":30},"contracts":{"contractor_freshness_days":365},"metrics":{"scope_default":"all"},"portfolio":{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}}'::jsonb, 'admin_save_pmo_settings', '/settings/pmo', 'PMO settings document (migration 9643): export, allocation, reports, rounding, reconciliation, strategy, contracts, metrics and portfolio operator switches. Every behaviour switch is off by default.',
   'settings registry PMO keys (9687): key seeded by the PMO foundation carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","export","allocation","reports","rounding","reconciliation","strategy","contracts","metrics","portfolio"]}'::jsonb, '{"control":"json","section":"pmo","label_en":"PMO settings","label_ar":"إعدادات مكتب إدارة المشاريع","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/pmo","en":"PMO settings screen","ar":"شاشة إعدادات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.telecom_metrics', 'pmo', 'object', '{"enabled":false,"forecast_horizon_weeks":4,"trailing_rate_weeks":4,"show_not_recomputable":true}'::jsonb, 'admin_save_setting', '/settings/registry', 'Telecom metrics dictionary surface (migration 9647): forecast horizon and trailing-rate window. Off by default.',
   'settings registry PMO keys (9687): key seeded by the PMO foundation carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","forecast_horizon_weeks","trailing_rate_weeks","show_not_recomputable"]}'::jsonb, '{"control":"json","section":"pmo","label_en":"Telecom metrics","label_ar":"مقاييس الاتصالات","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/registry","en":"Settings registry screen","ar":"شاشة سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_project_save(p_id uuid, p_code text, p_name_en text, p_name_ar text, p_status text, p_portfolio_id uuid, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.projects%ROWTYPE; before jsonb; after jsonb; nid uuid; cur_pf uuid; prog_conflict boolean;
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
  -- Dynamic SQL: the programme tables may not exist yet, and a static reference would fail
  -- planning even behind a to_regclass guard in the same condition.
  IF p_id IS NOT NULL AND to_regclass('public.pmo_programme_projects') IS NOT NULL
     AND to_regclass('public.pmo_programmes') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp
       JOIN public.pmo_programmes pr ON pr.id = pp.programme_id
       WHERE pp.project_id = $1 AND pr.portfolio_id IS DISTINCT FROM $2)'
      INTO prog_conflict USING nid, p_portfolio_id;
    IF prog_conflict THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project is in a programme of another portfolio; remove it from the programme first.'));
    END IF;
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_registry_keys_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9687, 'registered', 2),
        'The PMO settings keys registered in the central registry and the programme check made dynamic (migration 9687, contract 0.15.9687).');
