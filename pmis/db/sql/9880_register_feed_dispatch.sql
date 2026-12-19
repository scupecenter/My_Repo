-- 9880: register feed dispatch after the projection tables retire (3991).
--
-- WHY A LATE MIGRATION. 3991 drops the zz_p4a_feed trigger and folds its dispatch (the p4a approval
-- feeds, the calculation refresh for permits/HLC orders, the warehouse installed quantity) into the
-- existing register_records AFTER INSERT OR UPDATE trigger function outbound_on_register_record(),
-- patched in place. Migrations 8110 and 8111 then CREATE OR REPLACE that function with a full body
-- written from the pre-3991 text, so the dispatch patched in at 3991 is gone by the end of the
-- migration run and approving a record applies no side effects. This migration runs after every
-- current definition of outbound_on_register_record() and re-applies the dispatch at the start of
-- its body, before the outbound-sending switch: the feeds are register behaviour, not outbound
-- behaviour, so they run whether sending is on or off.
--
-- The gate_passed scan for a permit change also runs here: 8108 created it as its own row trigger
-- on register_records (z_gate_passed_permit), which took the register save over its row-trigger
-- budget (docs/ops/trigger-budget.json); the scan is folded into this dispatch instead and 8108 no
-- longer creates that trigger. Same condition as the trigger had: a permits_hse row inserted or
-- updated. The task_instances and change_requests gate triggers of 8108 are untouched.
--
-- Idempotent and anchor-checked, the 3991 technique: when the dispatch is already present the
-- migration does nothing; when the BEGIN anchor is missing it aborts loudly. No table, setting,
-- grant, role or contract change. Mirror: apps/api/prisma/migrations/9880_register_feed_dispatch/migration.sql
-- (kept identical).

DO $$
DECLARE def text; pos int;
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('p4a_feed_on_approved_record' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION '9880: outbound_on_register_record has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos + 6)
      || E'  IF TG_OP = \'INSERT\' THEN\n'
      || E'    PERFORM public.calc_after_register_record_change(\'INSERT\', NULL, NEW);\n'
      || E'    PERFORM public.wh_installed_on_as_built_record(\'INSERT\', NULL, NEW);\n'
      || E'    IF NEW.register_key = \'permits_hse\' THEN PERFORM public.gate_passed_scan(NEW.site_id); END IF;\n'
      || E'  ELSE\n'
      || E'    PERFORM public.calc_after_register_record_change(\'UPDATE\', OLD, NEW);\n'
      || E'    PERFORM public.wh_installed_on_as_built_record(\'UPDATE\', OLD, NEW);\n'
      || E'    IF NEW.state = \'approved\' AND OLD.state IS DISTINCT FROM \'approved\' THEN PERFORM public.p4a_feed_on_approved_record(NEW.id, NEW.register_key, NEW.site_id); END IF;\n'
      || E'    IF NEW.register_key = \'permits_hse\' THEN PERFORM public.gate_passed_scan(NEW.site_id); END IF;\n'
      || E'  END IF;\n'
      || substr(def, pos + 7);
  END IF;
END $$;
