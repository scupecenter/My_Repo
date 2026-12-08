-- 4841_snag_register_transition (contract 0.15.4841, U-17 rest, step 8): the register 'snags' approves and rejects through the one snag rule set. Mirror: apps/api/prisma/migrations/4841_snag_register_transition/migration.sql
--
-- Additive: one function. snag_register_transition(record, record version, action, note, step-up, rejected photos) finds the snag of a copied record and calls qc_transition_snag on it, so the
-- photo minimum, the self-approval exclusion, the step-up, the eligible-voter check, the level 2 votes, the photo rejection, the audit rows and the notices are the same rules as today (no second
-- rule set). It then refreshes the register mirror of that one snag (state, level, round, return count, ball in court, approval, level 2 votes) from the snag, which stays the source of truth.
-- The register record version is checked first (If-Match). Only submit, approve and reject are accepted; review is refused as it is for snags.
-- Nothing calls it while the register 'snags' is off (the API accepts no record of an off register). No new permission key, role or widening: the snag rules decide who may act.
CREATE OR REPLACE FUNCTION snag_register_transition(p_record uuid, p_version int, p_action text, p_note text, p_stepup boolean, p_rejected_photos jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE; s public.snags%ROWTYPE; res jsonb;
BEGIN
  -- door rule (tighten only): a signed-in person is required; qc_transition_snag then applies the snag rights.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'snag_register_transition: sign in required' USING ERRCODE = 'insufficient_privilege'; END IF;
  r := public.reg_lock(p_record, p_version);
  IF r.register_key <> 'snags' OR NOT (r.data ? 'snag_id') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a record copied from a snag is moved through the snag rules.'));
  END IF;
  IF p_action NOT IN ('submit', 'approve', 'reject') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A snag has two levels: L1 submits the fix, L2 approves or rejects it.'));
  END IF;
  SELECT * INTO s FROM public.snags WHERE id = r.entity_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The snag of this record does not exist.')); END IF;
  res := public.qc_transition_snag(s.id, s.version, p_action, p_note, p_stepup, p_rejected_photos);
  SELECT * INTO s FROM public.snags WHERE id = r.entity_id;
  UPDATE public.register_records x SET
    state = CASE s.status::text WHEN 'open' THEN 'entry' WHEN 'fix_uploaded' THEN 'in_review' WHEN 'in_review' THEN 'in_approval' WHEN 'closed' THEN 'approved' ELSE 'voided' END,
    is_current = s.status::text = 'closed',
    current_level = CASE WHEN s.status::text = 'in_review' THEN 2 ELSE 1 END,
    level_round = s.level_round, return_count = s.return_count, last_return_note = s.last_return_note, ball_in_court_user_id = s.ball_in_court_user_id,
    submitted_at = s.submitted_at,
    approved_at = CASE WHEN s.status::text = 'closed' THEN s.closed_at END, approved_by = CASE WHEN s.status::text = 'closed' THEN s.closed_by END,
    updated_at = s.updated_at
  WHERE x.id = r.id;
  INSERT INTO public.register_level_voters (record_id, level, round, user_id, voted_at)
  SELECT r.id, 2, v.round, v.user_id, v.voted_at FROM public.snag_level_voters v WHERE v.snag_id = s.id
  ON CONFLICT (record_id, level, round, user_id) DO UPDATE SET voted_at = EXCLUDED.voted_at;
  RETURN res || jsonb_build_object('record_id', r.id);
END $$;

DO $$
BEGIN
  ALTER FUNCTION snag_register_transition(uuid, int, text, text, boolean, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_transition(uuid, int, text, text, boolean, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_transition(uuid, int, text, text, boolean, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_register_transition(uuid, int, text, text, boolean, jsonb) TO pmis_app;
  END IF;
END $$;
