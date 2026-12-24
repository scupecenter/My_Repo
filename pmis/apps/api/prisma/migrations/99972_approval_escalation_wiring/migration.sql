-- 99972_approval_escalation_wiring: the approval-escalation scheduler loop
-- (9920) is wired into the hourly step behind gated('approval_escalation').
-- It stays FAIL-CLOSED, like the other three loops: the registry row is
-- seeded OFF (an existing admin decision is left untouched), the gate fails
-- closed for it, and activation goes through the loop-activation screen
-- (migration 99984: prerequisites, recorded activation test, step-up,
-- audit, safe refusal). The approvals.engine switch is a second lock: the
-- tick returns 0 while the engine is off, so both the guarded loop
-- activation and the engine enable are explicit admin decisions from
-- Settings, and neither alone starts escalation notices.
-- Numbered 99972 (renumbered from 99983 on 2026-12-23: 99983 is
-- push_subscriptions_job_monitor in #4319; 99972 was free on main
-- 857ece01d963) so it sorts after 9920 in lexicographic migration order on a fresh
-- database (99985 is security_completion in #4375; the 99984 loop-activation
-- guard seeds the same registry row OFF, so either order stays fail-closed).
-- Mirror: db/sql/99972_approval_escalation_wiring.sql (byte-identical).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('approval_escalation', 'Approval escalation', 'تصعيد الاعتمادات المنتظرة', 'hourly', false)
ON CONFLICT (code) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('approval_escalation_wired_fail_closed', 'workflow', NULL,
        jsonb_build_object('migration', 99972, 'code', 'approval_escalation',
          'note', 'Approval escalation loop wired on the hourly step and seeded OFF (fail-closed); activation only through the loop-activation screen (99984) with the approvals.engine switch as second lock.'),
        'Approval escalation wiring (migration 99972): scheduled loop gated by its registry row, seeded OFF, guarded activation from Settings.');
