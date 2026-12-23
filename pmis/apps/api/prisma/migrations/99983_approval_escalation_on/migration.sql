-- 99983_approval_escalation_on: the approval-escalation scheduler loop
-- (9920) is wired into the hourly step behind gated('approval_escalation')
-- and its registry row is seeded ON. This is not a blind opening:
-- approval_escalation_tick() returns 0 while the approvals.engine switch
-- is off (the declared activation lock, OFF by default), so enabling the
-- engine in Settings is the one activation decision; the registry row
-- remains the admin pause switch (Settings > Logs > Scheduler).
-- Numbered 99983 (renumbered from 99996 on 2026-12-23 union with main b3c5b6349e3b because 99996 is state_kind_colours on main) so it sorts after 9920 and before the 99990 loop-activation guard in lexicographic migration order
-- on a fresh database (9920 seeds the row OFF, this flips it ON), and an
-- existing database gets the same flip here. Mirror:
-- db/sql/99983_approval_escalation_on.sql (byte-identical).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('approval_escalation', 'Approval escalation', 'تصعيد الاعتمادات المنتظرة', 'hourly', true)
ON CONFLICT (code) DO UPDATE SET is_active = true;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('approval_escalation_seeded_on', 'workflow', NULL,
        jsonb_build_object('migration', 99983, 'code', 'approval_escalation',
          'note', 'Approval escalation loop wired on the hourly step and seeded ON; the tick is a no-op while approvals.engine is off.'),
        'Approval escalation activation (migration 99983): scheduled loop gated by its registry row, engine switch remains the activation lock.');
