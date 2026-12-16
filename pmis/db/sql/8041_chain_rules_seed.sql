-- 8041_chain_rules_seed (G5, full-automation gap: on-approval chains ship OFF in 4116): seed the first on-approval chain rule, OFF by default (Report2 Opp3).
-- Mirror: db/sql/8041_chain_rules_seed.sql (kept identical).
-- Renumbered 8040 -> 8041 on 2026-12-16: 8040 was also carried by 8040_worker_registry_complete on main.
--
--   The gap (#2694, migration 4116, REG-PROP-8): the chain engine is built but ships OFF -- no rule is seeded and new
--   rules default to inactive, so nothing fires until the owner switches a rule on. This seeds the one chain, inactive until an admin enables it in Settings (defaults OFF): that is
--   fully grounded in the repo and proven end-to-end by the 4116 test (issues -> risks, the same pair the test
--   exercises): when an issue is finally approved, one prefilled risks draft (entry, never an approved record) opens.
--   Prefill uses only non-derived fields of the same type, so the seeded rule is exactly what the Settings door
--   (admin_save_register_chain_rules) accepts and lists: risk_statement <- root_cause, mitigation_action <- corrective_action
--   (both text). risk_id stays for the draft owner to fill (a required risks field; drafts are entry by design).
--   One draft per source record and rule: register_chain_log (4116) is the idempotency key and the evidence.
--
--   Dependency: this applies AFTER #2694 (migration 4116) merges. The INSERT is guarded on the table existing, so on a
--   branch without 4116 it is a no-op and CI stays green; in migration order (4116 < 8041) it seeds. Idempotent:
--   ON CONFLICT DO NOTHING -- an owner-edited row is never overwritten.
--   Data reset: rules are configuration (KEEP, 4116 patches data_reset_plan); the log cascades with its record.
--   No grant, role or permission change; no deployment; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'register_chain_rules') THEN
    INSERT INTO public.register_chain_rules (register_key, target_register, record_type, prefill, sort_order, is_active)
    VALUES ('issues', 'risks', '', '{"risk_statement": "root_cause", "mitigation_action": "corrective_action"}'::jsonb, 10, false)
    ON CONFLICT (register_key, target_register, record_type) DO NOTHING;
  END IF;
END $$;
