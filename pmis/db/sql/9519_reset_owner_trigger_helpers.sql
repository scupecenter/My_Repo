-- 9519_reset_owner_trigger_helpers: the project-reset roles can run the helpers that the INVOKER guard triggers call.
--
-- WHY. list_values (a_severity_guard -> severity_catalogue_guard, a_fixed_codes_guard_ins_upd -> fixed_codes_list_guard) and workflow_definitions
-- (workflow_definitions_guard) fire SECURITY INVOKER trigger functions as the role that runs the DML. When the DML role is a reset role
-- (sham_reset_owner, with its pmis_reset_owner alias), the guard's own call to wf_err / reg_err_item / wf_version_delete_open failed with
-- "permission denied for function" instead of the guard's validation error, because EXECUTE on those helpers was revoked from PUBLIC (9498 family) and
-- never granted to the reset roles. The live invoker-trigger check (tools/checks/check-definer-callee-grants.mjs, rule 5) reports this.
--
-- WHAT THIS CHANGES. GRANT EXECUTE on the three helpers to sham_reset_owner and pmis_reset_owner only. Not sham_app, not pmis_app, not PUBLIC. No table,
-- no policy, no body change. Roles that do not exist on a deployment are skipped. Idempotent.
-- Mirror: db/sql/9519_reset_owner_trigger_helpers.sql (kept identical to prisma/migrations/9519_reset_owner_trigger_helpers/migration.sql).

DO $$
DECLARE
  fn regprocedure;
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN CONTINUE; END IF;
    FOR fn IN
      SELECT x FROM unnest(ARRAY[
        to_regprocedure('public.wf_err(text,jsonb)'),
        to_regprocedure('public.reg_err_item(text,text,text)'),
        to_regprocedure('public.wf_version_delete_open(uuid)')]) AS x
      WHERE x IS NOT NULL
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', fn, r);
    END LOOP;
  END LOOP;
END $$;
