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
