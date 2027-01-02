-- 202701011401_p0_public_execute_closure (P0 broad grants): no SECURITY
-- DEFINER function in schema public is EXECUTE-able by PUBLIC, and neither
-- are the two predicate helpers the audit named (data_reset_deleting,
-- system_user_id). Mirror: db/sql/202701011401_p0_public_execute_closure.sql
-- (byte-identical).
--
-- Audit basis (full incomplete-code audit, main 55ec7659): 31 broad-grant
-- hits in production context. Classified live: 6 are the words "grant all"
-- inside refusal messages, 1 is the catalogue checker's own diagnostic
-- string, and 20 are GRANT ALL to the table/function owner role itself
-- (pmis_definer / pmis_reset_owner and their sham_* successors, including
-- the sequence copy in the role-rename sweep) -- an owner already holds
-- every privilege on its own objects, so those lines widen nothing. The
-- remaining 4 mirrored lines are real: EXECUTE granted to PUBLIC on
-- data_reset_deleting() (0146) and system_user_id() (1368). The live
-- catalogue is wider than the text scan: tools/checks/
-- public-execute-allowlist.txt carried 85 SECURITY DEFINER signatures that
-- PUBLIC could execute, each with a body-side caller check as the only
-- gate. A body check is not a grant boundary: any database login could
-- reach those doors. This sweep closes the grant itself.
--
-- Every affected function loses PUBLIC and gains EXECUTE for exactly the
-- named system roles that exist (sham_* / pmis_* application, definer,
-- identity, reset and migrator roles), which are the only sessions that
-- ever call them: the API and jobs connect as sham_app, definer doors run
-- under their owner role, triggers need no EXECUTE grant, and seeding runs
-- as the migrator. app_grants.sql re-runs the sweep on every deployment,
-- so a later carrier that reopens a door to PUBLIC is closed again at
-- deploy time and fails the public-execute gate in CI. No allowlist entry
-- remains: the gate now requires the empty list.
-- Self-check: after the sweep the count of PUBLIC-executable definer
-- functions (plus the two named helpers) must be 0, and sham_app must
-- still execute both helpers.

CREATE OR REPLACE FUNCTION public.p0_public_execute_sweep() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $p0$
DECLARE
  r record;
  role_name text;
  changed integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig
      FROM pg_proc p
      JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
     WHERE p.prokind IN ('f', 'p')
       AND (p.prosecdef OR p.proname IN ('data_reset_deleting', 'system_user_id'))
       AND has_function_privilege('public', p.oid, 'EXECUTE')
     ORDER BY 1
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    FOR role_name IN
      SELECT rolname FROM pg_roles WHERE rolname ~ '^(sham|pmis)_' ORDER BY 1
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', r.sig, role_name);
    END LOOP;
    changed := changed + 1;
  END LOOP;
  RETURN changed;
END
$p0$;
REVOKE ALL ON FUNCTION public.p0_public_execute_sweep() FROM PUBLIC;

DO $$
DECLARE
  changed integer;
  left_public integer;
BEGIN
  changed := public.p0_public_execute_sweep();
  SELECT count(*)::int INTO left_public
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
   WHERE p.prokind IN ('f', 'p')
     AND (p.prosecdef OR p.proname IN ('data_reset_deleting', 'system_user_id'))
     AND has_function_privilege('public', p.oid, 'EXECUTE');
  IF left_public <> 0 THEN
    RAISE EXCEPTION 'P0 public execute: % definer/helper function(s) still EXECUTE-able by PUBLIC after closing %', left_public, changed;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    IF to_regprocedure('public.data_reset_deleting()') IS NOT NULL
       AND NOT has_function_privilege('sham_app', 'public.data_reset_deleting()', 'EXECUTE') THEN
      RAISE EXCEPTION 'P0 public execute: sham_app lost EXECUTE on data_reset_deleting()';
    END IF;
    IF to_regprocedure('public.system_user_id()') IS NOT NULL
       AND NOT has_function_privilege('sham_app', 'public.system_user_id()', 'EXECUTE') THEN
      RAISE EXCEPTION 'P0 public execute: sham_app lost EXECUTE on system_user_id()';
    END IF;
  END IF;
END $$;
