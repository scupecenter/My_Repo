-- 9796_pmo_path_late_binding: PMO bundle J-2 (#3916), late binding after the
-- stage-gates carrier (9795) and the risk carrier's reserved number (9794).
-- Mirror: db/sql/9796_pmo_path_late_binding.sql (kept byte-identical to
-- prisma/migrations/9796_pmo_path_late_binding/migration.sql).
--
-- WHAT THIS ADDS. Migrations 9671/9673 are consumers: they bind their foreign
-- keys, indexes and triggers only where the owning tables already exist.
-- The stage-gate tables are created by 9795, a later number than 9671/9673,
-- so on a fresh database applied in number order those bindings were skipped
-- and never installed: gate decisions would not be delivered automatically,
-- and the delivery/execution/gate-due rows would carry no foreign key.
-- This migration installs exactly those bindings once the owning tables
-- exist. Every step is guarded and idempotent: where an owning carrier is
-- still absent (allocations, risk snapshots), its binding stays pending and
-- the guarded seams in 9673 keep answering instead of failing.
-- RESET. The DELETE tables of 9670/9671/9673 take their place in data_reset_core's
-- delete order here (see the block below); no table of its own.

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_subject_idx ON public.pmo_stage_gate_decisions (subject_kind, subject_id, decided_at)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_goal_idx ON public.pmo_stage_gate_decisions (goal_id) WHERE goal_id IS NOT NULL';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_decision_deliveries_decision_id_fk') THEN
      ALTER TABLE public.pmo_gate_decision_deliveries ADD CONSTRAINT pmo_gate_decision_deliveries_decision_id_fk
        FOREIGN KEY (decision_id) REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_execution_queue_decision_id_fk') THEN
      ALTER TABLE public.pmo_gate_execution_queue ADD CONSTRAINT pmo_gate_execution_queue_decision_id_fk
        FOREIGN KEY (decision_id) REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE CASCADE;
    END IF;
    -- Every recorded gate decision is delivered automatically (9671): the
    -- trigger is the delivery path, the manual notify door is the retry.
    EXECUTE 'DROP TRIGGER IF EXISTS pmo_gate_decision_notify_trg ON public.pmo_stage_gate_decisions';
    EXECUTE 'CREATE TRIGGER pmo_gate_decision_notify_trg AFTER INSERT ON public.pmo_stage_gate_decisions
      FOR EACH ROW EXECUTE FUNCTION public.pmo_gate_decision_notify_trg()';
  END IF;
  IF to_regclass('public.pmo_maturity_assessments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS pmo_maturity_assessments_subject_idx ON public.pmo_maturity_assessments (subject_kind, subject_id, assessed_at)';
  END IF;
  IF to_regclass('public.pmo_stage_gate_definitions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_due_dates_gate_key_fk') THEN
    ALTER TABLE public.pmo_gate_due_dates ADD CONSTRAINT pmo_gate_due_dates_gate_key_fk
      FOREIGN KEY (gate_key) REFERENCES public.pmo_stage_gate_definitions (gate_key);
  END IF;
  IF to_regclass('public.pmo_allocations') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_settlements_allocation_id_fk') THEN
      ALTER TABLE public.pmo_settlements ADD CONSTRAINT pmo_settlements_allocation_id_fk
        FOREIGN KEY (allocation_id) REFERENCES public.pmo_allocations (id);
    END IF;
    EXECUTE 'DROP TRIGGER IF EXISTS pmo_settlement_alloc_trg ON public.pmo_allocations';
    EXECUTE 'CREATE TRIGGER pmo_settlement_alloc_trg AFTER INSERT OR UPDATE OF status ON public.pmo_allocations
      FOR EACH ROW EXECUTE FUNCTION public.pmo_settlement_on_allocation()';
  END IF;
  IF to_regclass('public.pmo_risk_exposure_snapshots') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS pmo_risk_exposure_snapshots_day ON public.pmo_risk_exposure_snapshots (snapshot_date, scope, COALESCE(site_id, ''00000000-0000-0000-0000-000000000000''::uuid), COALESCE(portfolio_id, ''00000000-0000-0000-0000-000000000000''::uuid))';
  END IF;
END $$;

-- Data reset delete order (the 9644 pattern): the DELETE tables 9670/9671/9673 put in
-- data_reset_plan also take their place in data_reset_core's order, before the baseline rows
-- (children first), or a real reset refuses with tables without a place in the delete order.
-- The three 9673 tables also get the DELETE grant the reset owner needs (9673 granted only
-- SELECT, UPDATE). Idempotent: a table already in the order is left alone.
DO $$
DECLARE def text; add text := ''; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  FOREACH t IN ARRAY ARRAY['pmo_gate_decision_deliveries', 'pmo_gate_execution_queue',
                           'pmo_demand_project_queue', 'pmo_demand_projects',
                           'pmo_settlements', 'pmo_gate_due_dates', 'pmo_portfolio_reviews',
                           'pmo_reprioritization_proposals', 'pmo_readiness_assessments',
                           'pmo_business_cases'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND position('''' || t || '''' IN def) = 0 THEN
      add := add || '''' || t || ''', ';
    END IF;
  END LOOP;
  IF add <> '' THEN
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found';
    END IF;
    EXECUTE replace(def, '''baseline_entries'', ''baseline_versions'',',
      add || '''baseline_entries'', ''baseline_versions'',');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    FOREACH t IN ARRAY ARRAY['pmo_settlements', 'pmo_gate_due_dates', 'pmo_portfolio_reviews'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL THEN
        EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
      END IF;
    END LOOP;
  END IF;
END $$;

-- INIT-01/INIT-08 + activation contract late binding (12083/12085): lexical
-- migration order applies those 12xxx migrations before projects (9643),
-- approval_quorum_policies (9124) and pmo_stage_gate_decisions (9795)
-- exist, so their foreign keys, the projects data correction, the
-- is_active default and the activation guard trigger are installed here,
-- once every owning table exists. Guarded and idempotent throughout.
DO $$ BEGIN
  IF to_regclass('public.plc22_initiation_packages') IS NOT NULL
     AND to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plc22_initiation_packages_project_id_fkey') THEN
    ALTER TABLE public.plc22_initiation_packages
      ADD CONSTRAINT plc22_initiation_packages_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.plc22_steering_committees') IS NOT NULL
     AND to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plc22_steering_committees_project_id_fkey') THEN
    ALTER TABLE public.plc22_steering_committees
      ADD CONSTRAINT plc22_steering_committees_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE SET NULL;
  END IF;
  IF to_regclass('public.plc22_initiation_decisions') IS NOT NULL
     AND to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plc22_initiation_decisions_gate_decision_id_fkey') THEN
    ALTER TABLE public.plc22_initiation_decisions
      ADD CONSTRAINT plc22_initiation_decisions_gate_decision_id_fkey
      FOREIGN KEY (gate_decision_id) REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.plc22_initiation_decisions') IS NOT NULL
     AND to_regclass('public.approval_quorum_policies') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plc22_initiation_decisions_quorum_policy_id_fkey') THEN
    ALTER TABLE public.plc22_initiation_decisions
      ADD CONSTRAINT plc22_initiation_decisions_quorum_policy_id_fkey
      FOREIGN KEY (quorum_policy_id) REFERENCES public.approval_quorum_policies (id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.projects') IS NOT NULL THEN
    UPDATE public.projects SET status = 'active'
     WHERE code = 'program' AND status = 'draft' AND is_active;
    IF to_regclass('public.plc22_initiation_packages') IS NOT NULL THEN
      UPDATE public.projects p SET status = 'draft'
        FROM public.plc22_initiation_packages pk
       WHERE pk.project_id = p.id AND pk.status = 'approved_inactive'
         AND p.status = 'active';
    END IF;
    ALTER TABLE public.projects ALTER COLUMN is_active SET DEFAULT false;
    UPDATE public.projects SET is_active = (status = 'active')
     WHERE is_active IS DISTINCT FROM (status = 'active');
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'project_activation_guard'
               AND pronamespace = 'public'::regnamespace) THEN
      EXECUTE 'DROP TRIGGER IF EXISTS projects_activation_guard ON public.projects';
      EXECUTE 'CREATE TRIGGER projects_activation_guard
        BEFORE INSERT OR UPDATE OF status, is_active ON public.projects
        FOR EACH ROW EXECUTE FUNCTION public.project_activation_guard()';
    END IF;
  END IF;
END $$;

-- Settings registry declaration for pmo.governance (11720): lexical migration
-- order applies 11720 before settings_registry (9639) exists, so the key is
-- declared here, once the registry exists, with its complete seed default.
-- Completeness stays empty; an admin sees the key in one place.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.governance', 'pmo', 'object',
   '{"enabled":false,"discount_rate_pct":10,"cost_of_delay_per_week_pct":1,"readiness_require_all":true,"workforce":{"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40,"succession_cover_min":1},"reprioritization":{"require_human_approval":true,"min_score_delta":5},"business_case":{"leakage_warn_pct":20,"pir_due_days":180}}'::jsonb,
   'admin_save_pmo_governance_settings', '/settings/pmo-governance',
   'PMO governance and value wiring (migration 11720): discount and cost-of-delay rates, readiness, workforce, reprioritization and business-case thresholds. Off by default.',
   'pmo path late binding (9796): key seeded by 11720, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","discount_rate_pct","cost_of_delay_per_week_pct","readiness_require_all","workforce","reprioritization","business_case"]}'::jsonb,
   '{"control":"json","section":"data/pmo-governance","label_en":"PMO governance settings","label_ar":"إعدادات حوكمة مكتب إدارة المشاريع","order":104}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/pmo","en":"PMO governance panel","ar":"لوحة حوكمة مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_late_binding_applied', 'workflow', NULL,
        jsonb_build_object('bindings', jsonb_build_array(
          'pmo_gate_decision_deliveries_decision_id_fk',
          'pmo_gate_execution_queue_decision_id_fk',
          'pmo_gate_due_dates_gate_key_fk',
          'pmo_gate_decision_notify_trg',
          'pmo_settlements_allocation_id_fk',
          'pmo_settlement_alloc_trg',
          'pmo_risk_exposure_snapshots_day')),
        'PMO path: late binding of the consumer foreign keys and triggers after the owning carriers (migration 9796).');

-- Activation contract late binding, completed (12083/12085): lexical
-- migration order applies the 12xxx migrations before the carriers that
-- first define these doors -- project_directory_json / set_default_project
-- (7226), pmo_project_json / pmo_projects_json (9643), pmo_metrics_compute
-- (9645) and portfolio_rollup (2640) -- so those later-sorting definitions
-- overwrote the 12085 activation-contract versions and the list/detail,
-- board and metrics answers lost is_active / activation_state /
-- excluded_projects. The 12085 definitions are re-issued verbatim here,
-- once every owning table exists; CREATE OR REPLACE keeps each door's
-- owner and grants. Likewise plc22_initiation_decide (12083) seats
-- project_members through its definer door, but 7226 granted pmis_definer
-- SELECT only and 12083's own grant was guarded out in lexical order
-- (project_members did not exist yet), so the decide door failed with
-- permission denied; the SELECT, INSERT grant is installed here.
DO $$ BEGIN
  IF to_regclass('public.project_members') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT ON public.project_members TO pmis_definer';
  END IF;
END $$;

SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.project_directory_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); admin boolean := public.app_actor_is_system_admin(); cfg jsonb := public.multi_project_json();
BEGIN
  RETURN jsonb_build_object(
    'settings', cfg - 'updated_by',
    'current_project_code', coalesce(
      (SELECT p.code FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
       WHERE m.user_id = actor AND m.is_default
         AND public.project_is_activated(p.status, p.is_active) LIMIT 1),
      cfg ->> 'default_project_code'),
    'projects', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
        'status', p.status, 'is_active', p.is_active,
        'is_member', m.user_id IS NOT NULL, 'is_default', coalesce(m.is_default, false),
        'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id))
        ORDER BY coalesce(m.is_default, false) DESC, p.code)
      FROM public.projects p
      LEFT JOIN public.project_members m ON m.project_id = p.id AND m.user_id = actor
      WHERE public.project_is_activated(p.status, p.is_active)
        AND (admin OR m.user_id IS NOT NULL)), '[]'::jsonb));
END
$$;

CREATE OR REPLACE FUNCTION public.set_default_project(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); pid uuid; before text;
BEGIN
  SELECT p.id INTO pid FROM public.projects p
  JOIN public.project_members m ON m.project_id = p.id AND m.user_id = actor
  WHERE p.code = p_code AND public.project_is_activated(p.status, p.is_active);
  IF pid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'required', 'A project you belong to is required.')));
  END IF;
  SELECT p.code INTO before FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
  WHERE m.user_id = actor AND m.is_default LIMIT 1;
  UPDATE public.project_members SET is_default = (project_id = pid) WHERE user_id = actor;
  PERFORM public.log_audit_write('project_default_update', 'user', actor::text,
    jsonb_build_object('code', before), jsonb_build_object('code', p_code), 'Project switcher default');
  RETURN public.project_directory_json();
END
$$;

CREATE OR REPLACE FUNCTION public.pmo_project_json(p_project uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF NOT public.pmo_can_view_project(p_user, p_project) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
      'is_active', p.is_active,
      'activation_state', CASE WHEN public.project_is_activated(p.status, p.is_active)
                               THEN 'activated' ELSE 'not_activated' END,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'portfolio_id', pp.portfolio_id,
      'portfolio_code', pf.code,
      'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'site_id', s.id, 'site_code', s.site_code, 'name', s.name, 'region_id', s.region_id,
          'overall_status', s.overall_status, 'current_milestone', s.current_milestone) ORDER BY s.site_code), '[]'::jsonb)
        FROM public.sites s WHERE s.project_id = p.id),
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id))
    INTO r
    FROM public.projects p
    LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
    LEFT JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
    WHERE p.id = p_project;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_projects_json(p_user uuid, p_portfolio uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('projects', coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
      'is_active', p.is_active,
      'activation_state', CASE WHEN public.project_is_activated(p.status, p.is_active)
                               THEN 'activated' ELSE 'not_activated' END,
      'row_version', p.row_version,
      'portfolio_id', pp.portfolio_id, 'portfolio_code', pf.code,
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id),
      'sites_completed', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'completed')
    ) ORDER BY p.code), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.projects p
      LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
      WHERE p.id = ANY (public.pmo_member_project_ids(p_user)) AND (p_portfolio IS NULL OR pp.portfolio_id = p_portfolio)))
  FROM public.projects p
  LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
  LEFT JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
  WHERE p.id = ANY (public.pmo_member_project_ids(p_user)) AND (p_portfolio IS NULL OR pp.portfolio_id = p_portfolio) $$;

CREATE OR REPLACE FUNCTION public.pmo_rollup_excluded_projects() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'status', p.status, 'is_active', p.is_active,
      'reason', CASE WHEN NOT public.project_is_activated(p.status, p.is_active)
                     THEN 'not_activated:' || p.status
                     ELSE 'no_sites_in_scope' END)
    ORDER BY p.code), '[]'::jsonb)
  FROM public.projects p
  WHERE (p.id = ANY (public.pmo_member_project_ids(public.app_actor()))
         OR EXISTS (SELECT 1 FROM public.project_members pm
                     WHERE pm.project_id = p.id AND pm.user_id = public.app_actor()))
    AND (NOT public.project_is_activated(p.status, p.is_active)
         OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id)) $$;

CREATE OR REPLACE FUNCTION portfolio_rollup(p_ref date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref, current_date); ws uuid; out_ jsonb;
BEGIN
  ws := public.weight_set_in_force('project_status', ref);
  PERFORM public.dash_build_items(ref, ws, false);
  WITH s0 AS (
    SELECT ds.id AS site_id, s.site_code, s.region_id, s.project_id
    FROM _dsite ds JOIN public.sites s ON s.id = ds.id
    WHERE NOT ds.cancelled
      -- a project's figures reach only its members and System Admins (project_members, as the projects read policy); sites of no project stay in
      AND (s.project_id IS NULL OR public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = s.project_id AND m.user_id = public.app_actor()))
      -- Activation contract (12085): a project that was never activated
      -- (draft / approved-inactive / on hold / terminated / complete) never
      -- appears as an active board row; it is named in excluded_projects.
      AND (s.project_id IS NULL OR EXISTS (SELECT 1 FROM public.projects px
             WHERE px.id = s.project_id AND px.status = 'active' AND px.is_active))
  ),
  ic AS (
    SELECT coalesce(s0.project_id::text, '') AS proj, s0.region_id, s0.site_code, c.act, c.item,
           sum(c.done) AS done, sum(c.applic) AS applic, sum(c.planned) AS planned, sum(c.plan_known) AS plan_known
    FROM _dic c JOIN s0 ON s0.site_id = c.site_id
    GROUP BY 1, 2, 3, 4, 5
  ),
  it AS (
    SELECT ic.proj, ic.region_id, ic.site_code, ic.act, w.iw, w.aw,
           least(1, ic.done::numeric / ic.applic) AS pct,
           CASE WHEN ic.plan_known = ic.applic THEN least(1, ic.planned::numeric / ic.applic) END AS ppct
    FROM ic JOIN _dwi w ON w.item = ic.item
    WHERE ic.applic > 0 AND w.iw > 0 AND NOT w.central
  ),
  act AS (
    SELECT proj, region_id, site_code, act, max(aw) AS aw, sum(iw) AS sw,
           sum(iw * pct) / sum(iw) AS apct,
           CASE WHEN count(*) FILTER (WHERE ppct IS NULL) = 0 THEN sum(iw * ppct) / sum(iw) END AS pplan
    FROM it GROUP BY 1, 2, 3, 4
  ),
  cp AS (SELECT coalesce(project_id::text, '') AS proj, count(*) AS sites FROM s0 GROUP BY 1),
  cr AS (SELECT coalesce(project_id::text, '') AS proj, region_id, count(*) AS sites FROM s0 GROUP BY 1, 2),
  ap AS (
    SELECT proj, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL) = 0 THEN sum(aw * pplan) / sum(aw) END AS planned
    FROM act GROUP BY proj
  ),
  ar AS (
    SELECT proj, region_id, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL) = 0 THEN sum(aw * pplan) / sum(aw) END AS planned
    FROM act GROUP BY proj, region_id
  ),
  tp AS (SELECT cp.proj, cp.sites, ap.actual, ap.planned FROM cp LEFT JOIN ap ON ap.proj = cp.proj),
  tr AS (SELECT cr.proj, cr.region_id, cr.sites, ar.actual, ar.planned FROM cr LEFT JOIN ar ON ar.proj = cr.proj AND ar.region_id = cr.region_id),
  ts AS (
    SELECT proj, site_code, sum(aw * apct) / sum(aw) AS actual
    FROM act GROUP BY proj, site_code
  ),
  bw AS (
    SELECT DISTINCT ON (proj, kind) proj, kind, site_code, actual
    FROM (SELECT proj, site_code, actual, 'best' AS kind FROM ts
          UNION ALL SELECT proj, site_code, actual, 'worst' AS kind FROM ts) x
    ORDER BY proj, kind, CASE WHEN kind = 'best' THEN -actual ELSE actual END, site_code
  )
  SELECT jsonb_build_object('ref_date', ref, 'weight_set_id', ws,
    'definition_version', public.pmo_metric_definition_version(),
    'excluded_projects', public.pmo_rollup_excluded_projects(),
    'projects', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'project', CASE WHEN tp.proj = '' THEN NULL ELSE jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar) END,
      'sites', tp.sites,
      'progress_pct', round(tp.actual * 100, 3),
      'planned_pct', round(tp.planned * 100, 3),
      'spi', CASE WHEN tp.planned > 0 THEN round(tp.actual / tp.planned, 3) END,
      'regions', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'region_id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
                 'sites', tr.sites,
                 'progress_pct', round(tr.actual * 100, 3),
                 'planned_pct', round(tr.planned * 100, 3),
                 'spi', CASE WHEN tr.planned > 0 THEN round(tr.actual / tr.planned, 3) END
               ) ORDER BY r.id) FROM tr JOIN public.regions r ON r.id = tr.region_id WHERE tr.proj = tp.proj), '[]'::jsonb),
      'best_site', (SELECT jsonb_build_object('site_code', b.site_code, 'progress_pct', round(b.actual * 100, 3)) FROM bw b WHERE b.proj = tp.proj AND b.kind = 'best'),
      'worst_site', (SELECT jsonb_build_object('site_code', w2.site_code, 'progress_pct', round(w2.actual * 100, 3)) FROM bw w2 WHERE w2.proj = tp.proj AND w2.kind = 'worst')
    ) ORDER BY p.code NULLS LAST) FROM tp LEFT JOIN public.projects p ON p.id::text = tp.proj
  ), '[]'::jsonb)) INTO out_;
  RETURN out_;
END
$$;

CREATE OR REPLACE FUNCTION public.pmo_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE scope_portfolio uuid;
DECLARE visible uuid[];
DECLARE excluded jsonb;
DECLARE h text;
DECLARE vals jsonb := '{}'::jsonb;
DECLARE k text; v numeric;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^portfolio:[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>''.'))));
  END IF;
  IF p_scope_key <> 'all' THEN
    scope_portfolio := (split_part(p_scope_key, ':', 2))::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = scope_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_user_is_system_admin(actor)
       AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = scope_portfolio AND m.user_id = actor) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    visible := (SELECT array_agg(pp.project_id) FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = scope_portfolio);
  ELSE
    visible := public.pmo_member_project_ids(actor)
      || coalesce((SELECT array_agg(pm.project_id) FROM public.project_members pm
                    WHERE pm.user_id = actor), '{}'::uuid[]);
  END IF;
  visible := coalesce(visible, '{}'::uuid[]);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'status', p.status,
      'reason', 'not_activated:' || p.status) ORDER BY p.code), '[]'::jsonb)
    INTO excluded
    FROM public.projects p
   WHERE p.id = ANY (visible)
     AND NOT public.project_is_activated(p.status, p.is_active);
  visible := (SELECT coalesce(array_agg(p.id), '{}'::uuid[]) FROM public.projects p
               WHERE p.id = ANY (visible)
                 AND public.project_is_activated(p.status, p.is_active));
  h := md5(coalesce(array_to_string(visible, ','), '') || '|' || ref::text
           || '|' || public.pmo_metric_definition_version()::text);
  FOR k, v IN
    SELECT 'project_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible))
    UNION ALL SELECT 'site_count', (SELECT count(*)::numeric FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'progress_weighted', (SELECT CASE WHEN count(*) = 0 THEN 0 ELSE round(100.0 * count(*) FILTER (WHERE overall_status = 'completed') / count(*), 2) END FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'on_track_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'))
    UNION ALL SELECT 'at_risk_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'))
    UNION ALL SELECT 'not_started_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id) AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status <> 'not_started'))
    UNION ALL SELECT 'sites_per_project_avg', (SELECT CASE WHEN count(DISTINCT s.project_id) = 0 THEN 0 ELSE round(count(*)::numeric / count(DISTINCT s.project_id), 2) END FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'regions_covered', (SELECT count(DISTINCT region_id)::numeric FROM public.sites s WHERE s.project_id = ANY (visible))
  LOOP
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, computed_by, portfolio_id, contributor, definition_version)
    VALUES (p_scope_key, k, ref, v, h, actor, scope_portfolio, 'pmo_metrics_compute',
            (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = k))
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value, inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by, portfolio_id = EXCLUDED.portfolio_id, contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version, status = 'available', unavailable_reason = NULL;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(),
    'inputs_hash', h, 'metrics', vals,
    'definition_version', public.pmo_metric_definition_version(),
    'excluded_projects', excluded);
END $$;

SET check_function_bodies = on;
