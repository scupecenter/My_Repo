-- 9978_rollout_contract_regprocedure_forward_fix: forward fix for the remaining
-- to_regproc() signature probes in the already-merged migrations 9799 and 9636.
-- Those two migrations are historical: they are on main, so their files (and
-- their db/sql mirrors) are not edited here or anywhere else, and their
-- checksums stay exactly as applied.
-- Mirror: db/sql/9978_rollout_contract_regprocedure_forward_fix.sql (kept
-- byte-identical).
--
-- THE BUG. to_regproc() takes a bare function name; given a full signature such
-- as 'public.pmo_automation_emit(text,jsonb)' it never matches and always
-- returns NULL. Three probes in 9799 therefore always took the "not there"
-- branch: rollout_emit_event() never emitted the approved/applied automation
-- event, rollout_plan_decide() never recognised a System Admin decider through
-- app_actor_is_system_admin(), and rollout_plan_apply() never enforced the
-- pmo_wbs_enabled() gate. One migration-time probe in 9636
-- (approval_engine_attach(text) for contract_amendment) likewise never ran.
-- The signature-aware probe is to_regprocedure().
--
-- THE FIX. The three stored rollout functions are patched in place from their
-- live definitions (pg_get_functiondef + replace, the 0845/9977 pattern), so
-- nothing else in their bodies changes and a later redefinition is never
-- clobbered back. Idempotent: a body with no to_regproc( left is untouched.
-- Owner and grants are re-applied exactly as 9799 set them (pmis_definer owns
-- all three; pmis_app may execute decide/apply only, emit stays internal).
-- The 9636 contract-amendment attach is then re-run with the corrected probe;
-- it stays a guarded no-op until the approval engine carrier merges, and that
-- carrier's own attach pass still covers tables that already exist.
--
-- NUMBER AND SEQUENCE. Migrations apply in lexicographic name order (see
-- docs/reference/migration-reservations.md), so a 12xxx number would sort
-- before 9636/9799, no-op on a fresh database, and the historical migrations
-- would then recreate the bug. 9978 continues the late-binding 997x series
-- (9970/9973 #3811, 9971 main, 9972 #4026, 9974 #2506, 9975 #4015, 9976 #4025,
-- 9977 #805) and sorts after both historical migrations, so the patched
-- definitions are the final ones on fresh and upgraded databases alike.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  f text;
  def text;
  patched int := 0;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'rollout_emit_event(uuid,text)',
    'rollout_plan_decide(uuid,jsonb)',
    'rollout_plan_apply(uuid,jsonb)'
  ] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN
      RAISE WARNING '9978: public.% not present, skipped', f;
      CONTINUE;
    END IF;
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('to_regproc(' IN def) > 0 THEN
      EXECUTE replace(def, 'to_regproc(', 'to_regprocedure(');
      patched := patched + 1;
    END IF;
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'rollout_plan_decide(uuid,jsonb)',
      'rollout_plan_apply(uuid,jsonb)'
    ] LOOP
      IF to_regprocedure('public.' || f) IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
      END IF;
    END LOOP;
  END IF;
  RAISE NOTICE '9978: % of 3 stored functions patched from to_regproc( to to_regprocedure(', patched;
END $$;

-- Re-run of the 9636 contract-amendment attach with the corrected probe
-- (idempotent, guarded).
DO $g$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('contract_amendment');
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'approval engine attach (9978) skipped: %', SQLERRM; END $g$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rollout_contract_regprocedure_forward_fix_applied', 'workflow', NULL,
        jsonb_build_object('historical_migrations_untouched', jsonb_build_array(9799, 9636),
          'probes_corrected', 4,
          'functions', jsonb_build_array('rollout_emit_event', 'rollout_plan_decide',
            'rollout_plan_apply'),
          'attach_area', 'contract_amendment'),
        'Forward fix: signature probes in 9799/9636 corrected to to_regprocedure() without editing the historical migrations (migration 9978).');
