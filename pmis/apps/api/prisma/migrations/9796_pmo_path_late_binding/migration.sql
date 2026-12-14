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
-- RESET. None: constraints, indexes and one trigger only.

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
