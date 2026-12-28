-- 999990_governance_duplication_closure (O&M carrier 1/8): governance
-- duplication closed behind the one steering_* entity (12340) and the one
-- authority_matrix settings key (12705).
--
-- What was duplicated: the SQL delegation door computed PMO tolerance from
-- steering settings + approvals.limits only, while the TypeScript rules and
-- the PMO decision register enforced governance.authority_matrix -- two
-- resolvers that could disagree on the same decision. This migration makes
-- steering_authority_resolve() the one SQL resolver of the 12705 matrix,
-- steering_delegation_calc() follows it when the matrix is enabled (the
-- global steering limits remain the fallback while it is off, exactly as
-- the TypeScript delegationCalc already behaved), and the one decision
-- door steering_route_decision() re-checks the matrix at decision time.
--
-- Dual decision path: accept or reject, always with a stated reason
-- (rationale >= 3 chars) and the audited p_reason. Unknown outcomes are
-- refused at the door instead of silently landing on 'deferred'; the
-- legacy mirror mapper keeps its deferred fallback for historical rows.
-- Over authority tolerance an approval must rise to the steering
-- committee; a rejection with reason may still be recorded by PMO.
--
-- Single owner: pmo14 owns the governance decision concern (see
-- ownership.rules.ts); pmo-governance and the legacy registers are
-- consumers/mirrors behind steering_*, never a second writer of record.
--
-- No table is dropped, created or renamed here and no row is deleted:
-- the nine legacy committee/decision tables and every steering_* table
-- keep their data and doors, linked and mirrored by 12623 as before.
-- steering_governance_closure_status() proves it live: every table
-- exists, its row count, and FORCE ROW LEVEL SECURITY on each.
-- Mirror: db/sql/999990_governance_duplication_closure.sql (byte-identical).
-- Sorts after 99998 and before 99999/999999 in lexicographic order, so it
-- is the final definition of the doors it restates and no later guard
-- redefines them.

SELECT set_config('app.region_ids', '*', true);

-- Accept/reject aliases on the one outcome vocabulary.
CREATE OR REPLACE FUNCTION public.steering_unification_outcome(p_outcome text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT CASE lower(coalesce(p_outcome, ''))
    WHEN 'approved' THEN 'approved' WHEN 'approve' THEN 'approved'
    WHEN 'accept' THEN 'approved' WHEN 'accepted' THEN 'approved'
    WHEN 'approved_with_conditions' THEN 'approved_with_conditions'
    WHEN 'rejected' THEN 'rejected' WHEN 'reject' THEN 'rejected'
    WHEN 'returned' THEN 'returned' WHEN 'advice' THEN 'advice'
    ELSE 'deferred' END
$$;


-- O&M kinds preserved (999720): pac/fac/... must reach
-- steering_authority_resolve as themselves, never collapsed to 'other'.
CREATE OR REPLACE FUNCTION public.steering_unification_kind(p_kind text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT CASE lower(coalesce(p_kind, ''))
    WHEN 'business_case' THEN 'business_case' WHEN 'investment' THEN 'business_case'
    WHEN 'charter' THEN 'charter' WHEN 'initiation' THEN 'charter'
    WHEN 'plan' THEN 'plan' WHEN 'reprioritization' THEN 'plan'
    WHEN 'report' THEN 'report' WHEN 'risk' THEN 'risk' WHEN 'change' THEN 'change'
    WHEN 'gate' THEN 'gate_pmbok' WHEN 'gate_pmbok' THEN 'gate_pmbok'
    WHEN 'gate_prince2' THEN 'gate_prince2' WHEN 'document' THEN 'document'
    WHEN 'pac' THEN 'pac' WHEN 'fac' THEN 'fac'
    WHEN 'dlp_extension' THEN 'dlp_extension'
    WHEN 'retention_release' THEN 'retention_release'
    WHEN 'capex_approval' THEN 'capex_approval'
    WHEN 'om_contract_award' THEN 'om_contract_award'
    WHEN 'waiver' THEN 'waiver'
    ELSE 'other' END
$$;

-- The one authority resolver: governance.authority_matrix (12705) read in
-- SQL, mirroring authority-matrix.rules.ts resolveAuthority field for
-- field. Off by default; while off the route is PMO and nothing changes.
CREATE OR REPLACE FUNCTION public.steering_authority_resolve(
  p_kind text, p_amount numeric, p_currency text, p_schedule_days numeric)
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE
  m jsonb := coalesce((SELECT value FROM public.settings
                        WHERE key = 'governance.authority_matrix'),
                       '{"enabled":false,"rows":[]}'::jsonb);
  r jsonb;
  tol numeric;
  reasons text[] := '{}';
  amount_over numeric;
  schedule_over numeric;
BEGIN
  SELECT x INTO r FROM jsonb_array_elements(coalesce(m -> 'rows', '[]'::jsonb)) x
   WHERE x ->> 'kind' = p_kind LIMIT 1;
  IF r IS NULL THEN
    SELECT x INTO r FROM jsonb_array_elements(coalesce(m -> 'rows', '[]'::jsonb)) x
     WHERE x ->> 'kind' = 'other' LIMIT 1;
  END IF;
  r := coalesce(r, jsonb_build_object(
    'kind', 'other', 'approver_roles', jsonb_build_array('chair'),
    'recommender_roles', jsonb_build_array('pmo_secretary'),
    'notify_roles', jsonb_build_array('sponsor','pmo_secretary'),
    'max_amount', NULL, 'currency', NULL, 'max_schedule_days', NULL,
    'tolerance_pct', 0, 'always_committee', true));
  IF NOT coalesce((m ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object(
      'kind', p_kind, 'enabled', false, 'route', 'pmo',
      'within_tolerance', true, 'reasons', jsonb_build_array('matrix_disabled'),
      'approver_roles', r -> 'approver_roles',
      'recommender_roles', r -> 'recommender_roles',
      'notify_roles', r -> 'notify_roles',
      'max_amount', r -> 'max_amount', 'currency', r -> 'currency',
      'max_schedule_days', r -> 'max_schedule_days',
      'amount_over', NULL, 'schedule_over_days', NULL, 'owner', 'pmo14');
  END IF;
  tol := 1 + coalesce((r ->> 'tolerance_pct')::numeric, 0) / 100;
  IF coalesce((r ->> 'always_committee')::boolean, false) THEN
    reasons := reasons || ARRAY['kind_always_committee'];
  END IF;
  IF p_amount IS NOT NULL THEN
    IF (r ->> 'max_amount') IS NULL THEN
      reasons := reasons || ARRAY['no_pmo_financial_tolerance'];
    ELSIF p_currency IS NOT NULL AND (r ->> 'currency') IS NOT NULL
          AND p_currency <> (r ->> 'currency') THEN
      reasons := reasons || ARRAY['currency_mismatch'];
    ELSIF p_amount > (r ->> 'max_amount')::numeric * tol THEN
      reasons := reasons || ARRAY['amount_over_tolerance'];
      amount_over := round(p_amount - (r ->> 'max_amount')::numeric, 2);
    END IF;
  END IF;
  IF p_schedule_days IS NOT NULL THEN
    IF (r ->> 'max_schedule_days') IS NULL THEN
      reasons := reasons || ARRAY['no_pmo_time_tolerance'];
    ELSIF p_schedule_days > (r ->> 'max_schedule_days')::numeric * tol THEN
      reasons := reasons || ARRAY['schedule_over_tolerance'];
      schedule_over := p_schedule_days - (r ->> 'max_schedule_days')::numeric;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'kind', p_kind, 'enabled', true,
    'route', CASE WHEN cardinality(reasons) = 0 THEN 'pmo'
                  ELSE 'steering_committee' END,
    'within_tolerance', cardinality(reasons) = 0,
    'reasons', to_jsonb(reasons),
    'approver_roles', r -> 'approver_roles',
    'recommender_roles', r -> 'recommender_roles',
    'notify_roles', r -> 'notify_roles',
    'max_amount', r -> 'max_amount', 'currency', r -> 'currency',
    'max_schedule_days', r -> 'max_schedule_days',
    'amount_over', amount_over, 'schedule_over_days', schedule_over,
    'owner', 'pmo14');
END $$;

-- Delegation calculation, currency-aware. When the authority matrix is
-- enabled its per-kind row is the tolerance (one resolver, above); the
-- steering settings + central approvals.limits remain the fallback while
-- it is off. The snapshot records which source decided the route.
CREATE OR REPLACE FUNCTION public.steering_delegation_calc(
  p_cfg jsonb, p_kind text, p_amount numeric, p_schedule_days numeric,
  p_claimed boolean, p_currency text) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE
  auth jsonb := public.steering_authority_resolve(
    p_kind, p_amount, p_currency, p_schedule_days);
  d jsonb := coalesce(p_cfg -> 'delegation', '{}'::jsonb);
  max_amount numeric := (d ->> 'pmo_max_amount')::numeric;
  max_days numeric := (d ->> 'pmo_max_schedule_days')::numeric;
  tol numeric := coalesce((d ->> 'tolerance_pct')::numeric, 0);
  central numeric;
  reasons text[] := '{}';
  exceeds boolean := false;
BEGIN
  IF coalesce((auth ->> 'enabled')::boolean, false) THEN
    exceeds := (auth ->> 'route') = 'steering_committee';
    RETURN jsonb_build_object(
      'exceeds_pmo_delegation', exceeds,
      'reasons', auth -> 'reasons',
      'amount', p_amount, 'currency', p_currency,
      'pmo_max_amount', auth -> 'max_amount',
      'amount_over', auth -> 'amount_over',
      'schedule_delta_days', p_schedule_days,
      'pmo_max_schedule_days', auth -> 'max_schedule_days',
      'schedule_over_days', auth -> 'schedule_over_days',
      'central_approval_limit', NULL,
      'claimed_by_presenter', coalesce(p_claimed, false),
      'authority_matrix', auth,
      'basis', CASE WHEN exceeds
        THEN 'computed over authority matrix tolerance: '
             || (SELECT string_agg(x, ', ')
                   FROM jsonb_array_elements_text(auth -> 'reasons') x)
        ELSE 'computed within authority matrix tolerance' END);
  END IF;
  SELECT min((r ->> 'max_amount')::numeric) INTO central
  FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'rows', '[]'::jsonb)) r
  WHERE s.key = 'approvals.limits'
    AND r ->> 'register_key' IN ('steering_committee', p_kind)
    AND r ->> 'role' IN ('pmo', 'pmo_secretary')
    AND coalesce((r ->> 'level')::int, 1) = 1;
  IF central IS NOT NULL THEN
    max_amount := least(coalesce(max_amount, central), central);
  END IF;
  IF coalesce(d -> 'kinds_always_committee', '[]'::jsonb) @> to_jsonb(p_kind) THEN
    exceeds := true; reasons := reasons || ARRAY['kind_always_committee'];
  END IF;
  IF p_amount IS NOT NULL AND max_amount IS NOT NULL
     AND p_amount > max_amount * (1 + tol / 100) THEN
    exceeds := true; reasons := reasons || ARRAY['amount_over_pmo_limit'];
  END IF;
  IF p_schedule_days IS NOT NULL AND max_days IS NOT NULL
     AND p_schedule_days > max_days * (1 + tol / 100) THEN
    exceeds := true; reasons := reasons || ARRAY['schedule_over_pmo_limit'];
  END IF;
  RETURN jsonb_build_object(
    'exceeds_pmo_delegation', exceeds, 'reasons', to_jsonb(reasons),
    'amount', p_amount, 'currency', p_currency,
    'pmo_max_amount', max_amount,
    'amount_over', CASE WHEN p_amount IS NOT NULL AND max_amount IS NOT NULL
                        THEN greatest(p_amount - max_amount, 0) END,
    'schedule_delta_days', p_schedule_days,
    'pmo_max_schedule_days', max_days,
    'schedule_over_days', CASE WHEN p_schedule_days IS NOT NULL AND max_days IS NOT NULL
                               THEN greatest(p_schedule_days - max_days, 0) END,
    'central_approval_limit', central,
    'claimed_by_presenter', coalesce(p_claimed, false),
    'authority_matrix', auth,
    'basis', CASE WHEN exceeds
      THEN 'computed over PMO delegation: ' || array_to_string(reasons, ', ')
      ELSE 'computed within PMO delegation' END);
END $$;

-- Five-argument door kept for existing callers; currency unknown there, so
-- an enabled matrix row with a currency fails closed to the committee
-- (currency_mismatch is only raised on a stated different currency, and
-- the amount tolerance itself is still enforced).
CREATE OR REPLACE FUNCTION public.steering_delegation_calc(
  p_cfg jsonb, p_kind text, p_amount numeric, p_schedule_days numeric,
  p_claimed boolean) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT public.steering_delegation_calc(
    p_cfg, p_kind, p_amount, p_schedule_days, p_claimed, NULL)
$$;

CREATE OR REPLACE FUNCTION public.steering_route_proposal(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); cid uuid; sid uuid; lid uuid; e jsonb;
        resolved jsonb; cfg jsonb; calc jsonb; stg text; v_kind text;
        existing public.steering_submissions%ROWTYPE;
        proj_id uuid := nullif(p_body ->> 'project_id', '')::uuid;
        site_id_v uuid := nullif(p_body ->> 'site_id', '')::uuid;
        proj_code text; site_proj uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.steering_unification_cfg() ->> 'enabled')::boolean, true) THEN
    RAISE EXCEPTION 'steering unification is off' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Idempotent replay: the same key returns the same routed proposal, never
  -- a second file; a key owned by another presenter is refused.
  IF nullif(btrim(coalesce(p_body ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO existing FROM public.steering_submissions
     WHERE idempotency_key = btrim(p_body ->> 'idempotency_key');
    IF FOUND THEN
      IF existing.presenter_id <> a THEN
        RAISE EXCEPTION 'idempotency_key_belongs_to_another_presenter'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = existing.id;
      RETURN jsonb_build_object('submission_id', existing.id, 'committee_id', existing.committee_id,
        'plc_decision_id', lid, 'stage', existing.stage,
        'next_level', CASE existing.stage WHEN 'within_delegation' THEN 'pmo'
                        WHEN 'pmo_review' THEN 'pmo' WHEN 'sponsor_review' THEN 'sponsor'
                        ELSE 'committee' END,
        'exceeds_pmo_delegation', existing.exceeds_pmo_delegation,
        'delegation_calc', existing.delegation_calc, 'idempotent_replay', true);
    END IF;
  END IF;
  cid := coalesce(nullif(p_body ->> 'committee_id', '')::uuid,
                  public.steering_unification_default_committee());
  IF nullif(p_body ->> 'parent_submission_id', '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.steering_submissions
                      WHERE id = (p_body ->> 'parent_submission_id')::uuid
                        AND committee_id = cid) THEN
    RAISE EXCEPTION 'parent_submission_not_in_committee' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = cid AND enabled) THEN
    RAISE EXCEPTION 'no such enabled committee' USING ERRCODE = 'no_data_found';
  END IF;
  v_kind := public.steering_unification_kind(p_body ->> 'kind');
  IF v_kind IN ('pac','fac','dlp_extension','retention_release','capex_approval','om_contract_award')
     AND NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings
                        WHERE key = 'om.governance'), false) THEN
    RAISE EXCEPTION 'om governance is off' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Project identity, never display text (same rule as steering_submit).
  IF proj_id IS NOT NULL THEN
    SELECT code INTO proj_code FROM public.projects WHERE id = proj_id;
    IF proj_code IS NULL THEN
      RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF nullif(btrim(coalesce(p_body ->> 'project_code', '')), '') IS NOT NULL
       AND btrim(p_body ->> 'project_code') <> proj_code THEN
      RAISE EXCEPTION 'project_code_mismatch' USING ERRCODE = 'invalid_parameter_value'; END IF;
  ELSIF nullif(btrim(coalesce(p_body ->> 'project_code', '')), '') IS NOT NULL THEN
    SELECT id, code INTO proj_id, proj_code FROM public.projects
     WHERE code = btrim(p_body ->> 'project_code');
    IF proj_id IS NULL THEN
      RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'invalid_parameter_value'; END IF;
  END IF;
  IF site_id_v IS NOT NULL THEN
    SELECT project_id INTO site_proj FROM public.sites WHERE id = site_id_v;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'site_not_found' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF proj_id IS NOT NULL AND site_proj IS DISTINCT FROM proj_id THEN
      RAISE EXCEPTION 'site_belongs_to_another_project' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF proj_id IS NULL AND site_proj IS NOT NULL THEN
      proj_id := site_proj;
      SELECT code INTO proj_code FROM public.projects WHERE id = proj_id;
    END IF;
  END IF;
  resolved := public.steering_settings_resolve_full(cid, proj_code, p_body ->> 'party_key',
    v_kind, nullif(p_body ->> 'portfolio_id', '')::uuid, NULL);
  cfg := resolved -> 'values';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    RAISE EXCEPTION 'steering committee is off for this scope' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  calc := public.steering_delegation_calc(cfg, v_kind,
    nullif(p_body ->> 'amount', '')::numeric,
    nullif(p_body ->> 'schedule_delta_days', '')::numeric,
    coalesce((p_body ->> 'exceeds_pmo_delegation')::boolean, false),
    nullif(p_body ->> 'currency', ''));
  stg := CASE WHEN NOT (calc ->> 'exceeds_pmo_delegation')::boolean
                   AND coalesce((cfg ->> 'allow_delegation')::boolean, true)
                THEN 'within_delegation'
              WHEN coalesce((cfg ->> 'require_pmo_review')::boolean, true) THEN 'pmo_review'
              WHEN coalesce((cfg ->> 'require_sponsor_review')::boolean, false) THEN 'sponsor_review'
              ELSE 'committee' END;
  INSERT INTO public.steering_submissions
    (committee_id, project_code, party_key, portfolio_id, project_id, site_id, kind, title, summary,
     presenter_id, sponsor_id, amount, currency, schedule_delta_days, stage, raised_by_level, due_at,
     deviation_summary, risks_summary, options_summary, recommendation,
     exceeds_pmo_delegation, delegation_basis, delegation_calc, gate_ref,
     quorum_policy_id, baseline_ref, previous_baseline_ref, change_request_ref,
     baseline_version_id, board_id, milestone_code, proposed_baseline_date,
     previous_baseline_date, parent_submission_id, idempotency_key,
     settings_snapshot, settings_sources, meeting_mode)
  VALUES (cid, proj_code, nullif(p_body ->> 'party_key', ''),
          nullif(p_body ->> 'portfolio_id', '')::uuid, proj_id, site_id_v, v_kind,
          left(coalesce(nullif(btrim(p_body ->> 'title'), ''), 'Proposal'), 300),
          left(coalesce(nullif(btrim(coalesce(p_body ->> 'summary', '')), ''),
            btrim(concat_ws(E'\n', nullif(p_body ->> 'deviation_summary', ''),
              nullif(p_body ->> 'risks_summary', ''), nullif(p_body ->> 'options_summary', ''),
              nullif(p_body ->> 'recommendation', '')))), 8000), a,
          nullif(p_body ->> 'sponsor_id', '')::uuid,
          nullif(p_body ->> 'amount', '')::numeric, nullif(p_body ->> 'currency', ''),
          nullif(p_body ->> 'schedule_delta_days', '')::numeric, stg,
          CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members
                             WHERE committee_id = cid AND user_id = a AND role = 'pmo_secretary'
                               AND status = 'active') THEN 'pmo' ELSE 'presenter' END,
          coalesce(nullif(p_body ->> 'due_at', '')::timestamptz,
                   now() + make_interval(days => coalesce((cfg ->> 'decision_due_days')::int, 14))),
          left(coalesce(p_body ->> 'deviation_summary', ''), 8000),
          left(coalesce(p_body ->> 'risks_summary', ''), 8000),
          left(coalesce(p_body ->> 'options_summary', ''), 8000),
          left(coalesce(p_body ->> 'recommendation', ''), 8000),
          (calc ->> 'exceeds_pmo_delegation')::boolean,
          left(coalesce(nullif(p_body ->> 'delegation_basis', ''), calc ->> 'basis'), 2000), calc,
          nullif(p_body ->> 'gate_ref', ''),
          nullif(p_body ->> 'quorum_policy_id', '')::uuid,
          nullif(p_body ->> 'baseline_ref', ''), nullif(p_body ->> 'previous_baseline_ref', ''),
          nullif(p_body ->> 'change_request_ref', ''),
          nullif(p_body ->> 'baseline_version_id', '')::uuid,
          nullif(p_body ->> 'board_id', '')::uuid, nullif(p_body ->> 'milestone_code', ''),
          nullif(p_body ->> 'proposed_baseline_date', '')::date,
          nullif(p_body ->> 'previous_baseline_date', '')::date,
          nullif(p_body ->> 'parent_submission_id', '')::uuid,
          nullif(btrim(coalesce(p_body ->> 'idempotency_key', '')), ''),
          cfg, resolved -> 'sources',
          coalesce(nullif(p_body ->> 'meeting_mode', ''), cfg ->> 'meeting_mode', 'async'))
  RETURNING id INTO sid;
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_body -> 'evidence', '[]'::jsonb)) LOOP
    INSERT INTO public.steering_evidence
      (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
    VALUES (sid,
      CASE e ->> 'kind' WHEN 'gate_pmbok' THEN 'gate' WHEN 'gate_prince2' THEN 'gate'
                        WHEN 'business_case' THEN 'business_case' WHEN 'charter' THEN 'charter'
                        WHEN 'plan' THEN 'plan' WHEN 'report' THEN 'report' WHEN 'risk' THEN 'risk'
                        WHEN 'change' THEN 'change' WHEN 'document' THEN 'document' ELSE 'other' END,
      left(coalesce(nullif(btrim(e ->> 'ref'), ''), 'proposal'), 500),
      coalesce(nullif(e ->> 'ref_kind', ''), 'legacy'),
      left(coalesce(nullif(btrim(e ->> 'version_label'), ''), '1'), 80),
      CASE WHEN nullif(e ->> 'content_text', '') IS NOT NULL
           THEN public.steering_unification_sha(e ->> 'content_text')
           ELSE coalesce(lower(e ->> 'sha256'), public.steering_unification_sha(e ->> 'ref')) END,
      nullif(e ->> 'content_text', '') IS NOT NULL,
      left(coalesce(e ->> 'title', ''), 300), a);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = sid) THEN
    RAISE EXCEPTION 'a submission needs at least one pinned evidence item'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = sid;
  PERFORM public.steering_event(sid, cid, a, 'proposal_routed',
    jsonb_build_object('plc_decision_id', lid, 'kind', v_kind,
                       'stage', stg, 'chain', 'project>pmo>committee',
                       'delegation_calc', calc));
  PERFORM public.log_audit_write('steering_route_proposal','steering_submission',sid::text,
    '{}'::jsonb, jsonb_build_object('committee_id', cid, 'plc_decision_id', lid,
      'stage', stg, 'kind', v_kind, 'delegation_calc', calc), btrim(p_reason));
  -- Central notifications: the next level hears about the file at once.
  IF stg = 'within_delegation' THEN
    PERFORM public.steering_notify_event(sid, 'within_delegation',
      public.steering_recipients(cid, ARRAY['pmo_secretary'], ARRAY[a]),
      'Within PMO delegation: ' || (p_body ->> 'title'),
      'Computed within PMO delegation (' || (calc ->> 'basis') || '); PMO decides, the committee inbox does not see this file.',
      cfg, '');
  ELSIF stg = 'committee' THEN
    PERFORM public.steering_open_round(sid, a);
  ELSE
    PERFORM public.steering_notify_event(sid, 'submitted',
      public.steering_recipients(cid,
        CASE WHEN stg = 'pmo_review' THEN ARRAY['pmo_secretary'] ELSE ARRAY['sponsor'] END,
        ARRAY[a]),
      'Steering committee inbox: ' || (p_body ->> 'title'),
      'A ' || v_kind || ' submission entered at stage ' || stg || '. Basis: ' || (calc ->> 'basis') || '.',
      cfg, '');
  END IF;
  RETURN jsonb_build_object('submission_id', sid, 'committee_id', cid, 'plc_decision_id', lid,
    'stage', stg,
    'next_level', CASE stg WHEN 'within_delegation' THEN 'pmo' WHEN 'pmo_review' THEN 'pmo'
                           WHEN 'sponsor_review' THEN 'sponsor' ELSE 'committee' END,
    'exceeds_pmo_delegation', (calc ->> 'exceeds_pmo_delegation')::boolean,
    'delegation_calc', calc);
END $$;

CREATE OR REPLACE FUNCTION public.steering_route_decision(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); sid uuid := nullif(p_body ->> 'submission_id', '')::uuid;
        did uuid; v_outcome text := public.steering_unification_outcome(p_body ->> 'outcome');
        s public.steering_submissions%ROWTYPE; cfg jsonb; ack_dl timestamptz;
        v_stage text; v_pmo uuid; v_plc uuid; v_init uuid; act jsonb; idx int := 0;
        ekind text; pack text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  -- Dual decision path (999990): accept or reject, always with a stated
  -- reason. Unknown outcomes are refused here, never silently deferred;
  -- the legacy mirror mapper keeps its deferred fallback for old data only.
  IF lower(coalesce(p_body ->> 'outcome', '')) NOT IN
      ('accept','accepted','approve','approved','approved_with_conditions',
       'reject','rejected','returned','advice','deferred') THEN
    RAISE EXCEPTION 'decision_outcome_required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(btrim(coalesce(p_body ->> 'rationale', ''))) < 3 THEN
    RAISE EXCEPTION 'decision_reason_required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = sid;
  IF sid IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'no such submission' USING ERRCODE = 'no_data_found';
  END IF;
  -- Idempotent replay: the same key returns the recorded decision and every
  -- routed id, even though the stage has already descended to decided.
  IF nullif(btrim(coalesce(p_body ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT id INTO did FROM public.steering_decisions
     WHERE idempotency_key = btrim(p_body ->> 'idempotency_key');
    IF did IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.steering_decisions
                      WHERE id = did AND submission_id = sid) THEN
        RAISE EXCEPTION 'idempotency_key_belongs_to_another_submission'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      SELECT id INTO v_pmo FROM public.pmo_decision_register WHERE steering_decision_id = did;
      SELECT id INTO v_plc FROM public.plc_decisions WHERE steering_decision_id = did;
      SELECT id INTO v_init FROM public.plc22_initiation_decisions WHERE steering_decision_id = did;
      RETURN jsonb_build_object('decision_id', did, 'decision_ref', 'SC-' || did::text,
        'submission_id', sid, 'stage', s.stage, 'returned_to_id', s.presenter_id,
        'ack_deadline', s.ack_deadline, 'pmo_register_id', v_pmo,
        'plc_decision_id', v_plc, 'initiation_decision_id', v_init,
        'idempotent_replay', true);
    END IF;
  END IF;
  IF s.stage NOT IN ('committee','within_delegation') THEN
    RAISE EXCEPTION 'decision only at committee stage or within PMO delegation (stage %)', s.stage
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF s.stage = 'committee' THEN
    -- The one decision engine; it enforces chair/quorum/veto/conditions,
    -- writes actions and effects, notifies centrally and descends the
    -- decision to the presenter with the settings acknowledgement deadline.
    PERFORM public.steering_decide(sid,
      (p_body - 'submission_id') || jsonb_build_object('outcome', v_outcome), p_reason);
    SELECT id INTO did FROM public.steering_decisions
     WHERE submission_id = sid AND status IN ('active','closed')
     ORDER BY created_at DESC LIMIT 1;
  ELSE
    -- Authority re-check at decision time (999990): the matrix row in force
    -- now governs approval. Over tolerance an approval is refused and must
    -- rise to the steering committee; a rejection with reason may still be
    -- recorded by PMO, so refusal is never blocked by escalation.
    IF v_outcome IN ('approved','approved_with_conditions')
       AND (public.steering_authority_resolve(s.kind, s.amount, s.currency,
              s.schedule_delta_days) ->> 'route') = 'steering_committee' THEN
      RAISE EXCEPTION 'authority_matrix_requires_steering'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    -- Within PMO delegation: only the active PMO secretary, never the
    -- presenter approving their own file, conditions as tracked actions.
    IF NOT EXISTS (SELECT 1 FROM public.steering_committee_members
                    WHERE committee_id = s.committee_id AND user_id = a AND status = 'active'
                      AND term_start <= current_date
                      AND (term_end IS NULL OR term_end >= current_date)
                      AND role = 'pmo_secretary') THEN
      RAISE EXCEPTION 'only the active PMO secretary decides within delegation'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    cfg := public.steering_cfg_of(s.id);
    IF coalesce((cfg ->> 'prevent_self_approval')::boolean, true) AND a = s.presenter_id
       AND v_outcome IN ('approved','approved_with_conditions') THEN
      RAISE EXCEPTION 'self_approval_forbidden' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_outcome = 'approved_with_conditions'
       AND jsonb_array_length(coalesce(p_body -> 'actions', '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'conditions_required' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF v_outcome NOT IN ('approved','approved_with_conditions')
       AND jsonb_array_length(coalesce(p_body -> 'actions', '[]'::jsonb)) > 0 THEN
      RAISE EXCEPTION 'actions_only_on_approval' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    ack_dl := now() + make_interval(days => coalesce((cfg ->> 'ack_deadline_days')::int, 3));
    pack := public.steering_pack_sha(sid);
    UPDATE public.steering_decisions SET status = 'superseded'
     WHERE submission_id = sid AND status IN ('active','suspended');
    INSERT INTO public.steering_decisions
      (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at,
       binding, returned_to_id, ack_deadline, decided_by_role, votes_snapshot, settings_snapshot,
       effect_status, idempotency_key)
    VALUES (sid, v_outcome,
            left(rpad(btrim(coalesce(p_body ->> 'rationale', '')), 3, '.'), 8000),
            pack,
            public.steering_unification_sha(sid::text || '|' || v_outcome || '|' ||
              coalesce(p_body ->> 'rationale', '') || '|' || pack),
            CASE WHEN coalesce((cfg ->> 'sign_decision')::boolean, true) THEN a END,
            CASE WHEN coalesce((cfg ->> 'sign_decision')::boolean, true) THEN now() END,
            v_outcome IN ('approved','approved_with_conditions','rejected'),
            s.presenter_id, ack_dl, 'pmo_secretary', '[]'::jsonb, cfg,
            CASE WHEN v_outcome IN ('approved','approved_with_conditions')
                 THEN 'effect_pending' ELSE 'none' END,
            nullif(p_body ->> 'idempotency_key', ''))
    RETURNING id INTO did;
    FOR act IN SELECT * FROM jsonb_array_elements(coalesce(p_body -> 'actions', '[]'::jsonb)) LOOP
      idx := idx + 1;
      ekind := 'pmis_task:' || coalesce(act ->> 'kind', 'condition') || ':' || idx;
      INSERT INTO public.steering_actions (decision_id, kind, title, owner_id, due_at,
          evidence_pack_sha256, pmis_task_ref, pmis_task_id, site_id, task_def_id,
          effect_kind, effect_key, evidence_required)
      VALUES (did, coalesce(act ->> 'kind', 'condition'), act ->> 'title',
        (act ->> 'owner_id')::uuid,
        coalesce((act ->> 'due_at')::timestamptz,
                 now() + make_interval(days => coalesce((cfg ->> 'condition_due_days')::int, 30))),
        pack, act ->> 'pmis_task_ref', nullif(act ->> 'pmis_task_id', '')::uuid,
        nullif(act ->> 'site_id', '')::uuid, nullif(act ->> 'task_def_id', '')::uuid,
        ekind, did::text || ':' || ekind,
        coalesce((act ->> 'evidence_required')::boolean, true))
      ON CONFLICT (decision_id, kind, title, owner_id) DO NOTHING;
    END LOOP;
    IF v_outcome IN ('approved','approved_with_conditions') THEN
      INSERT INTO public.steering_effects (decision_id, submission_id, action_id, effect_kind, effect_key)
      SELECT did, sid, ac.id, ac.effect_kind, ac.effect_key
        FROM public.steering_actions ac WHERE ac.decision_id = did
      ON CONFLICT (effect_key) DO NOTHING;
      INSERT INTO public.steering_effects (decision_id, submission_id, effect_kind, effect_key)
      VALUES (did, sid, 'next_level', did::text || ':next_level')
      ON CONFLICT (effect_key) DO NOTHING;
    END IF;
    UPDATE public.steering_submissions
       SET stage = CASE WHEN v_outcome = 'deferred' THEN 'within_delegation'
                        WHEN v_outcome = 'returned' THEN 'returned' ELSE 'decided' END,
           effect_status = CASE WHEN v_outcome IN ('approved','approved_with_conditions')
                                THEN 'effect_pending' ELSE 'none' END,
           ack_deadline = ack_dl, ack_escalated_at = NULL,
           version = version + 1, updated_at = now()
     WHERE id = sid;
    PERFORM public.steering_notify_event(sid,
      CASE WHEN v_outcome IN ('approved','approved_with_conditions') THEN 'decision_approved'
           WHEN v_outcome = 'rejected' THEN 'decision_rejected'
           ELSE 'decision_' || v_outcome END,
      public.steering_recipients(s.committee_id,
        ARRAY['chair','vice_chair','member','sponsor','pmo_secretary','observer'],
        ARRAY[s.presenter_id]),
      'PMO decision within delegation: ' || s.title,
      'Outcome: ' || v_outcome || '. ' || coalesce(p_body ->> 'rationale', '') ||
        ' Acknowledge receipt by ' || ack_dl::date::text || '.',
      cfg, did::text);
    IF v_outcome IN ('approved','approved_with_conditions') THEN
      PERFORM public.steering_effects_deliver(did, a);
    END IF;
  END IF;
  SELECT stage, ack_deadline INTO v_stage, ack_dl FROM public.steering_submissions WHERE id = sid;
  SELECT id INTO v_pmo FROM public.pmo_decision_register WHERE steering_decision_id = did;
  SELECT id INTO v_plc FROM public.plc_decisions WHERE steering_decision_id = did;
  SELECT id INTO v_init FROM public.plc22_initiation_decisions WHERE steering_decision_id = did;
  PERFORM public.steering_event(sid, s.committee_id, a, 'decision_routed',
    jsonb_build_object('decision_id', did, 'outcome', v_outcome, 'from_stage', s.stage,
      'to_stage', v_stage, 'returned_to_id', s.presenter_id, 'ack_deadline', ack_dl,
      'pmo_register_id', v_pmo, 'plc_decision_id', v_plc, 'initiation_decision_id', v_init,
      'chain', 'committee>pmo>project'));
  PERFORM public.log_audit_write('steering_route_decision','steering_decision',did::text,
    jsonb_build_object('stage', s.stage),
    jsonb_build_object('outcome', v_outcome, 'stage', v_stage, 'returned_to_id', s.presenter_id,
      'ack_deadline', ack_dl, 'pmo_register_id', v_pmo, 'plc_decision_id', v_plc,
      'initiation_decision_id', v_init), btrim(p_reason));
  RETURN jsonb_build_object('decision_id', did, 'decision_ref', 'SC-' || did::text,
    'submission_id', sid, 'stage', v_stage, 'returned_to_id', s.presenter_id,
    'ack_deadline', ack_dl,
    'pmo_register_id', v_pmo, 'plc_decision_id', v_plc,
    'initiation_decision_id', v_init);
END $$;

-- Live proof that nothing was dropped: every legacy and steering_* table
-- with its row count and FORCE RLS state, the matrix state, the one owner.
CREATE OR REPLACE FUNCTION public.steering_governance_closure_status()
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE
  t text;
  tables jsonb := '{}'::jsonb;
  n bigint;
  forced boolean;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'plc22_steering_committees','plc22_steering_members',
    'plc22_steering_meetings','plc22_steering_attendance',
    'plc22_steering_votes','plc22_initiation_decisions','plc_decisions',
    'plc_decision_votes','pmo_decision_register','steering_committees',
    'steering_committee_members','steering_submissions','steering_votes',
    'steering_decisions','steering_origin_links'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      tables := tables || jsonb_build_object(t,
        jsonb_build_object('exists', false, 'rows', NULL,
                           'force_rls', false));
    ELSE
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      SELECT relforcerowsecurity INTO forced FROM pg_class
       WHERE oid = ('public.' || t)::regclass;
      tables := tables || jsonb_build_object(t,
        jsonb_build_object('exists', true, 'rows', n,
                           'force_rls', coalesce(forced, false)));
    END IF;
  END LOOP;
  RETURN jsonb_build_object(
    'migration', 999990,
    'owner', 'pmo14',
    'reference', 'steering_* (12340)',
    'authority_key', 'governance.authority_matrix (12705)',
    'authority_matrix_enabled', coalesce(
      (SELECT (value ->> 'enabled')::boolean FROM public.settings
        WHERE key = 'governance.authority_matrix'), false),
    'decision_path', jsonb_build_array('accept', 'reject'),
    'baseline_true_readable', (SELECT count(*) FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND p.polcmd IN ('r','*') AND p.polpermissive
       AND pg_get_expr(p.polqual, p.polrelid) = 'true'
       AND (p.polroles = '{0}' OR EXISTS (SELECT 1 FROM pg_roles gr
              WHERE gr.oid = ANY (p.polroles)
                AND gr.rolname IN ('sham_app','pmis_app')))
       AND (c.relname LIKE 'steering\_%' OR c.relname LIKE 'plc%' OR c.relname = 'pmo_decision_register')),
    'decision_reason_required', true,
    'dropped_tables', jsonb_build_array(),
    'created_tables', jsonb_build_array(),
    'tables', tables);
END $$;

-- FORCE RLS on the whole governance surface, legacy mirrors included.
-- Policies are untouched; this only closes the owner-bypass gap.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'plc22_steering_committees','plc22_steering_members',
    'plc22_steering_meetings','plc22_steering_attendance',
    'plc22_steering_votes','plc22_initiation_decisions','plc_decisions',
    'plc_decision_votes','pmo_decision_register','steering_committees',
    'steering_committee_members','steering_committee_settings',
    'steering_settings_history','steering_submissions','steering_evidence',
    'steering_reviews','steering_votes','steering_decisions',
    'steering_actions','steering_effects','steering_events',
    'steering_acknowledgements','steering_responses',
    'steering_notifications','steering_origin_links'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    END IF;
  END LOOP;
END $$;


-- FORCE RLS on later tables + no readable baseline USING(true) (items
-- 15/180/185 share of this carrier). force_rls_sweep() forces every public
-- table that has RLS enabled but not forced -- including tables created by
-- migrations sorting after 999990 and by the later O&M carriers -- and
-- db/sql/app_grants.sql re-runs it on every deployment, before the blanket
-- grants, so a later table can never stay owner-bypassable. Tables without
-- RLS (the rls-allowlist, closed by grants) are untouched.
CREATE OR REPLACE FUNCTION public.force_rls_sweep() RETURNS integer
  LANGUAGE plpgsql SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind IN ('r','p')
       AND c.relrowsecurity AND NOT c.relforcerowsecurity
     ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- A baseline USING(true) read policy that names the application role (or
-- PUBLIC) makes the whole governance surface directly readable, FORCE or
-- not. Drop exactly those permissive true policies on the governance
-- surface; the definer/reset door-owner USING(true) policies stay, so the
-- one steering_* door keeps working and direct app reads fail closed.
CREATE OR REPLACE FUNCTION public.rls_baseline_true_sweep() RETURNS integer
  LANGUAGE plpgsql SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT p.polname, c.relname
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public'
       AND c.relname = ANY (ARRAY[
         'plc22_steering_committees','plc22_steering_members',
         'plc22_steering_meetings','plc22_steering_attendance',
         'plc22_steering_votes','plc22_initiation_decisions','plc_decisions',
         'plc_decision_votes','pmo_decision_register','steering_committees',
         'steering_committee_members','steering_committee_settings',
         'steering_settings_history','steering_submissions','steering_evidence',
         'steering_reviews','steering_votes','steering_decisions',
         'steering_actions','steering_effects','steering_events',
         'steering_acknowledgements','steering_responses',
         'steering_notifications','steering_origin_links'])
       AND p.polcmd IN ('r','*') AND p.polpermissive
       AND pg_get_expr(p.polqual, p.polrelid) = 'true'
       AND (p.polroles = '{0}' OR EXISTS (
              SELECT 1 FROM pg_roles gr
               WHERE gr.oid = ANY (p.polroles)
                 AND gr.rolname IN ('sham_app','pmis_app')))
     ORDER BY c.relname, p.polname
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.polname, r.relname);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

SELECT public.force_rls_sweep();
SELECT public.rls_baseline_true_sweep();

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'steering_unification_outcome(text)',
    'steering_authority_resolve(text,numeric,text,numeric)',
    'steering_delegation_calc(jsonb,text,numeric,numeric,boolean,text)',
    'steering_delegation_calc(jsonb,text,numeric,numeric,boolean)',
    'steering_route_proposal(jsonb,text)',
    'steering_route_decision(jsonb,text)',
    'steering_governance_closure_status()',
    'force_rls_sweep()', 'rls_baseline_true_sweep()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    SELECT 'governance_duplication_closure_applied', 'setting',
           'governance.authority_matrix',
           public.steering_governance_closure_status(),
           'Migration 999990 (O&M 1/8): one authority resolver behind steering_* (12340) + authority_matrix (12705), dual accept/reject decision path with reason, single pmo14 owner, no table dropped or created, FORCE RLS on the governance surface.'
    WHERE NOT EXISTS (SELECT 1 FROM public.audit_log
                       WHERE action = 'governance_duplication_closure_applied');
  END IF;
END $$;
