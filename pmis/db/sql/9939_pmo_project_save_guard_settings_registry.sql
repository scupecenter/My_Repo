-- 9939_pmo_project_save_guard_settings_registry (contract 0.15.9939): the PMO repair
-- that main still owes after 9643/9647 landed frozen.
-- Mirror: db/sql/9939_pmo_project_save_guard_settings_registry.sql (kept byte-identical).
--
-- WHAT THIS FIXES.
--   1. pmo_project_save (9643) programme consistency: the static EXISTS referenced
--      pmo_programme_projects / pmo_programmes behind an AND guard, and AND does not
--      short-circuit a static EXISTS, so on an install where the programme tables do
--      not exist yet every project create/update answered 500. The check now runs
--      dynamically (EXECUTE) only when both tables exist; the function body is
--      otherwise identical to 9643, and CREATE OR REPLACE keeps its owner and grants.
--   2. The two PMO settings keys seeded by 9643 (pmo.settings, door
--      admin_save_pmo_settings, screen /settings/pmo/overview) and 9647
--      (pmo.telecom_metrics, off by default, screen /settings/pmo/advanced) are
--      declared in the central settings registry (9639) with their complete seed
--      defaults, validation, global scope, Arabic/English editor labels, audit
--      policy and where-used consumers, so the completeness check stays empty and
--      an admin sees them in one place. Guarded on the registry table existing.
-- The number 9939 is free on main and in the lane carriers and keeps lexical
-- migration order after 9639 creates settings_registry and after 9643/9647 seed
-- the keys. No default value changes and an admin-set value is never touched.
-- No new table, permission, role or grant change; RLS on settings_registry is
-- unchanged (9639). Data reset: registry rows are configuration, KEEP with
-- settings_registry (already classified); nothing else is stored.
-- Notifications stay central (notify_emit); nothing here notifies.

SELECT set_config('app.region_ids', '*', true);

-- 1. pmo_project_save with the dynamic programme guard (9643 body otherwise).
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
  -- Dynamic: the programme tables may not exist yet (AND does not short-circuit a static EXISTS).
  DECLARE programme_conflict boolean := false;
  BEGIN
    IF p_id IS NOT NULL AND to_regclass('public.pmo_programme_projects') IS NOT NULL
       AND to_regclass('public.pmo_programmes') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp
                 JOIN public.pmo_programmes pr ON pr.id = pp.programme_id
                 WHERE pp.project_id = $1 AND pr.portfolio_id IS DISTINCT FROM $2)'
        INTO programme_conflict USING nid, p_portfolio_id;
    END IF;
    IF programme_conflict THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project is in a programme of another portfolio; remove it from the programme first.'));
    END IF;
  END;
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

-- 2. Declare the two PMO settings keys in the central registry (9639).
-- Settings registry (9639): declare the two PMO settings keys seeded by 9643/9647
-- so the completeness check stays empty and an admin sees them in one place.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('pmo.settings', 'pmo', 'object', '{"version":0,"export":{"default_format":"xlsx","notify_on_done":false,"include_audit":false},"allocation":{"default_weekly_hours":40,"allow_overload":false},"reports":{"default_scope":"all","include_unverified":false},"rounding":{"deviation_bound":0.01},"reconciliation":{"enabled":true},"strategy":{"fit_weight":30},"contracts":{"contractor_freshness_days":365},"metrics":{"scope_default":"all"},"portfolio":{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}}'::jsonb,
       'admin_save_pmo_settings', '/settings/pmo/overview', 'PMO settings document (migration 9643): export, allocation, reports, rounding, reconciliation, strategy, contracts, metrics, portfolio operator. Notify, audit inclusion, overload and unverified inclusion off by default.',
       'pmo settings registry (9939): PMO keys seeded by 9643/9647 declared in the settings registry', now(), ARRAY['global'], '{"required_keys":["version","export","allocation","reports"]}'::jsonb,
       '{"control":"json","section":"pmo/overview","label_en":"PMO settings","label_ar":"إعدادات مكتب إدارة المشاريع","order":100}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/pmo/overview","en":"PMO settings screen","ar":"شاشة إعدادات مكتب إدارة المشاريع"}]'::jsonb),
      ('pmo.telecom_metrics', 'pmo', 'object', '{"enabled":false,"forecast_horizon_weeks":4,"trailing_rate_weeks":4,"show_not_recomputable":true}'::jsonb,
       'admin_save_setting', '/settings/pmo/advanced', 'Telecom metrics dictionary surface (migration 9647): forecast horizon and trailing-rate window. Off by default.',
       'pmo settings registry (9939): PMO keys seeded by 9643/9647 declared in the settings registry', now(), ARRAY['global'], '{"required_keys":["enabled","forecast_horizon_weeks","trailing_rate_weeks"]}'::jsonb,
       '{"control":"json","section":"pmo/advanced","label_en":"Telecom metrics settings","label_ar":"إعدادات مقاييس الاتصالات","order":110}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/pmo/advanced","en":"PMO advanced settings screen","ar":"شاشة إعدادات مكتب إدارة المشاريع المتقدمة"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_pmo_keys_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9939, 'registered', 2),
        'The PMO settings keys registered in the central registry and the pmo_project_save programme guard made dynamic (migration 9939, contract 0.15.9939).');
