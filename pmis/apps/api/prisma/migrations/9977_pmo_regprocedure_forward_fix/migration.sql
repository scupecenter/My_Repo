-- 9977_pmo_regprocedure_forward_fix: forward fix for the to_regproc() probes in the
-- already-merged migrations 9670, 9671, 9674 and 9676. Those four migrations are
-- historical: they are on main, so their files (and their db/sql mirrors) are not
-- edited here or anywhere else, and their checksums stay exactly as applied.
-- Mirror: db/sql/9977_pmo_regprocedure_forward_fix.sql (kept byte-identical).
--
-- NUMBER AND SEQUENCE. Renumbered from 12233: that number's keeper is
-- 202701021247_site_sign_logistics in #2506 (12234 #3811 and 12235 #4026 follow it),
-- and a 12xxx number would in any case sort before 9670-9676 in the official
-- lexicographic migration order, no-op on a fresh database, and let the
-- historical migrations recreate the bug. 9977 continues the late-binding
-- 997x series (9970/9973 #3811, 9971 main, 9972 #4026, 9974 #2506, 9975 #4015,
-- 9976 #4025) and sorts after every migration it patches.
--
-- THE BUG. to_regproc() takes a bare function name; given a full signature such as
-- 'public.pmo_automation_emit(text,jsonb)' it never matches and always returns
-- NULL. Eight probes in 9670 (2), 9671 (1), 9674 (2) and 9676 (3) therefore always
-- took the "not there" branch: the capacity source was always reported as none,
-- the demand-accepted and gate-decided automation events were never emitted, the
-- governance route never read pmo_governance()/pmo_types_all(), the approval
-- areas always answered unavailable, the funding quorum always answered
-- no_policy, and the 9676 approval-engine attach never ran. The signature-aware
-- probe is to_regprocedure(). (The bare-name probe to_regproc(
-- 'public.pmo_maturity_target') in 9674 is valid and is left alone.)
--
-- THE FIX. The seven stored functions that carry those probes are patched in
-- place from their live definitions (pg_get_functiondef + replace, the 0845
-- pattern), so nothing else in their bodies changes and a later redefinition is
-- never clobbered back. Idempotent: a body with no to_regproc( left is untouched.
-- Owner and grants are re-applied exactly as 9670/9671/9674/9676 set them. The
-- migration-time attach block of 9676 is then re-run with the corrected probe;
-- it stays a guarded no-op until the approval engine carrier merges, and that
-- carrier's own attach pass still covers tables that already exist.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  f text;
  def text;
  patched int := 0;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pmo_demand_intake_capacity(uuid,numeric)',
    'pmo_demand_accept_trg()',
    'pmo_gate_decision_notify(uuid)',
    'pmo_governance_one(text)',
    'pmo_governance_types_json()',
    'pmo_approval_areas_json()',
    'pmo_funding_quorum_check(uuid)'
  ] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN
      RAISE WARNING '9977: public.% not present, skipped', f;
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
      'pmo_demand_intake_capacity(uuid,numeric)',
      'pmo_gate_decision_notify(uuid)',
      'pmo_governance_types_json()',
      'pmo_approval_areas_json()',
      'pmo_funding_quorum_check(uuid)'
    ] LOOP
      IF to_regprocedure('public.' || f) IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
      END IF;
    END LOOP;
  END IF;
  RAISE NOTICE '9977: % of 7 stored functions patched from to_regproc( to to_regprocedure(', patched;
END $$;

-- Re-run of the 9676 attach block with the corrected probe (idempotent, guarded).
DO $g$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('pmo_stage_gate');
    PERFORM public.approval_engine_attach('funding');
    PERFORM public.approval_engine_attach('allocation');
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'approval engine attach (9977) skipped: %', SQLERRM; END $g$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_regprocedure_forward_fix_applied', 'workflow', NULL,
        jsonb_build_object('historical_migrations_untouched', jsonb_build_array(9670, 9671, 9674, 9676),
          'probes_corrected', 8,
          'functions', jsonb_build_array('pmo_demand_intake_capacity', 'pmo_demand_accept_trg',
            'pmo_gate_decision_notify', 'pmo_governance_one', 'pmo_governance_types_json',
            'pmo_approval_areas_json', 'pmo_funding_quorum_check')),
        'Forward fix: signature probes in 9670/9671/9674/9676 corrected to to_regprocedure() without editing the historical migrations (migration 9977).');
