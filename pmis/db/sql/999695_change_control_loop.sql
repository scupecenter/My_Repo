-- 999695_change_control_loop: the approved change_control register record drives
-- baseline/cost/EVM/risk automatically, and tolerance/CCB is enforced from the
-- register approval path itself (gap 1 of 6, 2026-12-25).
-- Mirror: db/sql/999695_change_control_loop.sql (kept byte-identical).
--
-- WHAT THIS ADDS, over the existing owners only (no parallel table, engine or
-- committee):
--   1. The PMO layer (9692 pmo_change_requests / CCB) is folded onto the one
--      change_control register record: register_record_id links the projection
--      to the record, steering_submissions.register_record_id links the
--      escalation, baseline_versions.change_record_id links the opened draft.
--   2. At submit/approve of a change_control record the Authority & Tolerance
--      Matrix (12705, governance.authority_matrix, kind 'change') is evaluated
--      in the database (cc_authority_eval, the SQL mirror of
--      authority-matrix.rules.ts resolveAuthority). Inside tolerance the L2
--      register approval stands. Outside it a steering submission linked to
--      the record is opened at submit (cc_ensure_steering, over
--      steering_committees) and the final register approval is refused until
--      that submission carries an approved signed decision whose existing
--      baseline effect (steering_deliver_baseline_effect) has delivered.
--      Missing committee/board/portfolio/approved-baseline configuration fails
--      closed with a named error; nothing is silently approved.
--   3. On final approval (AFTER trigger, same transaction, idempotent by
--      register_record_id) cc_apply_approved_change: upserts the PMO
--      projection + decision + portfolio log, opens a DRAFT baseline version
--      copied from the approved one with the schedule impact applied to the
--      record site (the steering path instead links the baseline the existing
--      steering effect froze; this migration never approves/raises a baseline
--      itself), copies planned costs with the cost impact applied (the EVM
--      BAC candidate pmo_evm_status reads once that draft is approved through
--      the existing baseline writer), opens one linked risks register entry
--      when risk_impact is stated, and writes one transactional Outbox row
--      (automation_event_outbox, dedupe change_control:approved:<record>)
--      carrying every link for cost/EVM/risk consumers.
--   4. The four CCB holes are closed in place:
--      a. pmo_gate_enforce refuses a project/gate the change does not name
--         (project_id or an impact_jsonb affected project; gate_code match),
--         and the actor must be a chair/member of the change board.
--      b. pmo_change_request_save can no longer set approved/rejected/
--         implemented directly (create: draft/submitted/under_review only;
--         update: no move into or out of a decided state, implemented only
--         from approved with an approve decision), board/portfolio/project/
--         baseline belonging is checked, and pmo_change_decide requires CCB
--         chair/member membership (secretary records, never decides).
--      c. What-If governance links (9700) require belonging: the linked
--         change/steering decision must name the scenario project or site.
--      d. AI record reads are fenced in ai-reader.service.ts by the module
--         permission of each record (register_definitions.module_key view),
--         on top of the ai_read scope; this migration adds no AI door.
-- Lexicographic order: 999695 sorts after 9692/9700/12340/12705/4297/9681 and
-- before the 9997 policy sweep and the 9998 definer patch, so every owner
-- object exists and the sweeps stay final. Additive and safe to repeat.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.steering_submissions
  ADD COLUMN IF NOT EXISTS register_record_id uuid REFERENCES public.register_records (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS steering_submissions_register_record_idx
  ON public.steering_submissions (register_record_id) WHERE register_record_id IS NOT NULL;

ALTER TABLE public.pmo_change_requests
  ADD COLUMN IF NOT EXISTS register_record_id uuid REFERENCES public.register_records (id) ON DELETE SET NULL;
ALTER TABLE public.pmo_change_requests
  ADD COLUMN IF NOT EXISTS steering_submission_id uuid REFERENCES public.steering_submissions (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pmo_change_requests_register_record_idx
  ON public.pmo_change_requests (register_record_id) WHERE register_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pmo_change_requests_steering_idx
  ON public.pmo_change_requests (steering_submission_id) WHERE steering_submission_id IS NOT NULL;

ALTER TABLE public.baseline_versions
  ADD COLUMN IF NOT EXISTS change_record_id uuid REFERENCES public.register_records (id) ON DELETE SET NULL;
ALTER TABLE public.baseline_versions
  ADD COLUMN IF NOT EXISTS source_baseline_version_id uuid REFERENCES public.baseline_versions (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS baseline_versions_change_record_idx
  ON public.baseline_versions (change_record_id) WHERE change_record_id IS NOT NULL;

-- A numeric register field as a number, or NULL when absent/not numeric.
CREATE OR REPLACE FUNCTION public.cc_num(p_data jsonb, p_key text) RETURNS numeric
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN btrim(coalesce(p_data ->> p_key, '')) ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN (p_data ->> p_key)::numeric END
$$;

-- Authority & Tolerance Matrix evaluation for one change_control record: the
-- SQL mirror of resolveAuthority (authority-matrix.rules.ts) for kind
-- 'change'. While the matrix is off nothing changes (route pmo), exactly as
-- the TypeScript rules answer.
CREATE OR REPLACE FUNCTION public.cc_authority_eval(p_record uuid, p_data jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE; m jsonb; rowj jsonb;
  amount numeric; days numeric; cur text; reasons text[] := '{}';
  max_amount numeric; max_days numeric; tol numeric; row_cur text;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR r.register_key <> 'change_control' THEN PERFORM public.wf_err('not_found'); END IF;
  amount := abs(public.cc_num(coalesce(p_data, r.data), 'cost_impact'));
  days := abs(public.cc_num(coalesce(p_data, r.data), 'schedule_impact_days'));
  cur := upper(btrim(coalesce(nullif(coalesce(p_data, r.data) ->> 'currency', ''), nullif(coalesce(p_data, r.data) ->> 'cost_currency', ''), 'LYD')));
  SELECT value INTO m FROM public.settings WHERE key = 'governance.authority_matrix';
  IF m IS NULL OR coalesce((m ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('enabled', false, 'route', 'pmo', 'within_tolerance', true,
      'reasons', jsonb_build_array('matrix_disabled'), 'amount', amount, 'currency', cur,
      'schedule_delta_days', days, 'register_record_id', r.id);
  END IF;
  SELECT x INTO rowj FROM jsonb_array_elements(coalesce(m -> 'rows', '[]'::jsonb)) x
   WHERE x ->> 'kind' = 'change' LIMIT 1;
  rowj := coalesce(rowj, '{"kind":"change","approver_roles":["pmo_manager"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":14,"tolerance_pct":0,"always_committee":false}'::jsonb);
  max_amount := public.cc_num(rowj, 'max_amount');
  max_days := public.cc_num(rowj, 'max_schedule_days');
  tol := 1 + coalesce(public.cc_num(rowj, 'tolerance_pct'), 0) / 100.0;
  row_cur := upper(btrim(coalesce(rowj ->> 'currency', '')));
  IF coalesce((rowj ->> 'always_committee')::boolean, false) THEN reasons := reasons || 'kind_always_committee'; END IF;
  IF amount IS NOT NULL THEN
    IF max_amount IS NULL THEN reasons := reasons || 'no_pmo_financial_tolerance';
    ELSIF row_cur <> '' AND cur <> row_cur THEN reasons := reasons || 'currency_mismatch';
    ELSIF amount > max_amount * tol THEN reasons := reasons || 'amount_over_tolerance'; END IF;
  END IF;
  IF days IS NOT NULL THEN
    IF max_days IS NULL THEN reasons := reasons || 'no_pmo_time_tolerance';
    ELSIF days > max_days * tol THEN reasons := reasons || 'schedule_over_tolerance'; END IF;
  END IF;
  RETURN jsonb_build_object('enabled', true,
    'route', CASE WHEN cardinality(reasons) = 0 THEN 'pmo' ELSE 'steering_committee' END,
    'within_tolerance', cardinality(reasons) = 0, 'reasons', to_jsonb(reasons),
    'amount', amount, 'currency', cur, 'schedule_delta_days', days,
    'max_amount', max_amount, 'max_schedule_days', max_days,
    'approver_roles', coalesce(rowj -> 'approver_roles', '[]'::jsonb),
    'recommender_roles', coalesce(rowj -> 'recommender_roles', '[]'::jsonb),
    'notify_roles', coalesce(rowj -> 'notify_roles', '[]'::jsonb),
    'register_record_id', r.id);
END $$;

-- The governance context of one record, resolved from the existing owners:
-- site -> project (or the mandatory project_ref linkage, 12610), project ->
-- portfolio, the active CCB board of that portfolio, the most specific
-- enabled steering committee, and the approved baseline in force.
CREATE OR REPLACE FUNCTION public.cc_record_context(p_record uuid, p_data jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE; proj uuid; proj_code text; pf uuid;
  board uuid; committee uuid; baseline uuid;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.site_id IS NOT NULL THEN SELECT project_id INTO proj FROM public.sites WHERE id = r.site_id; END IF;
  IF proj IS NULL AND nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'project_ref', '')), '') IS NOT NULL THEN
    SELECT id INTO proj FROM public.projects
     WHERE id::text = btrim(coalesce(p_data, r.data) ->> 'project_ref')
        OR code = btrim(coalesce(p_data, r.data) ->> 'project_ref') LIMIT 1;
  END IF;
  IF proj IS NOT NULL THEN
    SELECT code INTO proj_code FROM public.projects WHERE id = proj;
    SELECT portfolio_id INTO pf FROM public.pmo_portfolio_projects WHERE project_id = proj LIMIT 1;
  END IF;
  IF pf IS NOT NULL THEN
    SELECT id INTO board FROM public.pmo_change_control_boards
     WHERE portfolio_id = pf AND status = 'active' ORDER BY code LIMIT 1;
  END IF;
  SELECT id INTO committee FROM public.steering_committees c
   WHERE c.enabled AND (
     (c.scope_kind = 'project' AND proj_code IS NOT NULL AND c.project_code = proj_code)
     OR (pf IS NOT NULL AND c.portfolio_id = pf)
     OR c.scope_kind = 'global')
   ORDER BY CASE WHEN c.scope_kind = 'project' AND c.project_code = proj_code THEN 0
                 WHEN pf IS NOT NULL AND c.portfolio_id = pf THEN 1 ELSE 2 END, c.code
   LIMIT 1;
  SELECT id INTO baseline FROM public.baseline_versions
   WHERE status = 'approved' AND project_id IS NOT DISTINCT FROM proj
   ORDER BY version DESC LIMIT 1;
  RETURN jsonb_build_object('register_record_id', r.id, 'site_id', r.site_id,
    'region_id', r.region_id, 'project_id', proj, 'project_code', proj_code,
    'portfolio_id', pf, 'board_id', board, 'committee_id', committee,
    'approved_baseline_version_id', baseline);
END $$;

-- Outside tolerance: open (once) the steering submission linked to the
-- record, over steering_committees, with the record pinned as evidence.
-- Inside tolerance or matrix off: no submission, answers route pmo.
-- Unconfigured governance fails closed, naming what is missing.
CREATE OR REPLACE FUNCTION public.cc_ensure_steering(p_record uuid, p_data jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE; ev jsonb; ctx jsonb; sid uuid; cfg jsonb;
  actor uuid := public.app_actor(); title text; summary text; presenter uuid;
  missing text[] := '{}';
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record FOR UPDATE;
  IF NOT FOUND OR r.register_key <> 'change_control' THEN PERFORM public.wf_err('not_found'); END IF;
  ev := public.cc_authority_eval(p_record, p_data);
  SELECT id INTO sid FROM public.steering_submissions WHERE register_record_id = p_record LIMIT 1;
  IF sid IS NOT NULL THEN
    RETURN jsonb_build_object('route', 'steering_committee', 'steering_submission_id', sid,
      'created', false, 'authority', ev);
  END IF;
  IF ev ->> 'route' <> 'steering_committee' THEN
    RETURN jsonb_build_object('route', 'pmo', 'steering_submission_id', NULL,
      'created', false, 'authority', ev);
  END IF;
  ctx := public.cc_record_context(p_record, p_data);
  IF ctx ->> 'committee_id' IS NULL THEN missing := missing || 'steering_committee'; END IF;
  IF ctx ->> 'portfolio_id' IS NULL THEN missing := missing || 'portfolio'; END IF;
  IF ctx ->> 'board_id' IS NULL THEN missing := missing || 'ccb_board'; END IF;
  IF ctx ->> 'approved_baseline_version_id' IS NULL THEN missing := missing || 'approved_baseline'; END IF;
  IF cardinality(missing) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'change_control_steering_not_configured',
      'missing', to_jsonb(missing), 'authority', ev,
      'hint', 'The change is outside the Authority & Tolerance Matrix limits and the steering/CCB/baseline configuration it escalates to is incomplete; approval stays closed until it is configured.'));
  END IF;
  presenter := coalesce(r.created_by, actor);
  IF presenter IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'change_control_steering_not_configured', 'missing', jsonb_build_array('presenter')));
  END IF;
  title := left(coalesce(nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'change_id', '')), ''),
                         nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'field_item', '')), ''),
                         'Change control record ' || r.id::text), 300);
  summary := left(concat_ws(E'\n',
    nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'reason', '')), ''),
    nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'scope_impact', '')), ''),
    nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'risk_impact', '')), '')), 8000);
  INSERT INTO public.steering_submissions (
    committee_id, project_code, portfolio_id, project_id, site_id, kind, title, summary,
    presenter_id, raised_by_level, deviation_summary, risks_summary, options_summary,
    recommendation, exceeds_pmo_delegation, delegation_basis, delegation_calc,
    amount, currency, schedule_delta_days, baseline_version_id, board_id,
    change_request_ref, register_record_id, stage)
  VALUES (
    (ctx ->> 'committee_id')::uuid, ctx ->> 'project_code', (ctx ->> 'portfolio_id')::uuid,
    (ctx ->> 'project_id')::uuid, r.site_id, 'change', title, summary,
    presenter, 'pmo',
    left(coalesce(nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'scope_impact', '')), ''), summary, title), 8000),
    left(coalesce(nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'risk_impact', '')), ''), 'Risk impact as stated on the change record.'), 8000),
    'Approve the change as recorded, approve with conditions, or reject it and keep the approved baseline.',
    'Decide the escalated change; the register approval follows the signed decision and its baseline effect.',
    true, 'authority_matrix:' || array_to_string(ARRAY(SELECT jsonb_array_elements_text(ev -> 'reasons')), ','),
    ev, (ev ->> 'amount')::numeric, ev ->> 'currency',
    (ev ->> 'schedule_delta_days')::numeric,
    (ctx ->> 'approved_baseline_version_id')::uuid, (ctx ->> 'board_id')::uuid,
    nullif(btrim(coalesce(coalesce(p_data, r.data) ->> 'change_id', '')), ''), r.id, 'pmo_review')
  RETURNING id INTO sid;
  INSERT INTO public.steering_evidence (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
  VALUES (sid, 'change', 'register_record:' || r.id::text, 'register_record',
    'v' || r.version_no::text,
    encode(sha256(convert_to(coalesce(p_data, r.data)::text, 'UTF8')), 'hex'), true,
    left(title, 300), presenter);
  cfg := public.steering_cfg_of(sid);
  PERFORM public.steering_event(sid, (ctx ->> 'committee_id')::uuid, actor, 'submitted',
    jsonb_build_object('kind', 'change', 'register_record_id', r.id, 'authority', ev,
      'pack', public.steering_pack_sha(sid)));
  IF coalesce((cfg ->> 'require_pmo_review')::boolean, true)
     AND EXISTS (SELECT 1 FROM public.steering_committee_members m
                  WHERE m.committee_id = (ctx ->> 'committee_id')::uuid
                    AND m.role = 'pmo_secretary' AND m.status = 'active'
                    AND m.term_start <= current_date
                    AND (m.term_end IS NULL OR m.term_end >= current_date)) THEN
    PERFORM public.steering_notify_event(sid, 'submitted',
      public.steering_recipients((ctx ->> 'committee_id')::uuid, ARRAY['pmo_secretary'], ARRAY[presenter]),
      'Steering committee inbox: ' || title,
      'A change outside the Authority & Tolerance Matrix limits was escalated from the change_control register.',
      cfg, '');
  ELSE
    PERFORM public.steering_open_round(sid, coalesce(actor, presenter));
  END IF;
  PERFORM public.log_audit_write('change_control_steering_escalated', 'register_record', r.id::text,
    NULL, jsonb_build_object('steering_submission_id', sid, 'authority', ev),
    'Change outside tolerance escalated to the steering committee from the register approval path.');
  RETURN jsonb_build_object('route', 'steering_committee', 'steering_submission_id', sid,
    'created', true, 'authority', ev);
END $$;

-- The loop status of one record: authority, escalation, projection, baseline
-- draft/frozen baseline, cost rows, risk entry and the Outbox row.
CREATE OR REPLACE FUNCTION public.cc_loop_status(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR r.register_key <> 'change_control' THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'register_record_id', r.id, 'state', r.state,
    'authority', public.cc_authority_eval(p_record),
    'context', public.cc_record_context(p_record),
    'steering_submission_id', (SELECT id FROM public.steering_submissions WHERE register_record_id = p_record LIMIT 1),
    'steering_stage', (SELECT stage FROM public.steering_submissions WHERE register_record_id = p_record LIMIT 1),
    'steering_decision', (SELECT d.outcome FROM public.steering_decisions d
                            JOIN public.steering_submissions s ON s.id = d.submission_id
                           WHERE s.register_record_id = p_record AND d.status = 'active'
                           ORDER BY d.created_at DESC LIMIT 1),
    'pmo_change_request_id', (SELECT id FROM public.pmo_change_requests WHERE register_record_id = p_record LIMIT 1),
    'pmo_change_code', (SELECT code FROM public.pmo_change_requests WHERE register_record_id = p_record LIMIT 1),
    'baseline_draft_version_id', (SELECT id FROM public.baseline_versions
                                   WHERE change_record_id = p_record AND status = 'draft' LIMIT 1),
    'baseline_version_id', coalesce(
      (SELECT new_baseline_version_id FROM public.steering_submissions WHERE register_record_id = p_record LIMIT 1),
      (SELECT id FROM public.baseline_versions WHERE change_record_id = p_record LIMIT 1)),
    'risk_record_id', (SELECT id FROM public.register_records
                        WHERE register_key = 'risks' AND data ->> 'linked_change_record_id' = p_record::text LIMIT 1),
    'outbox_dedupe_key', 'change_control:approved:' || p_record::text,
    'outbox_status', (SELECT status FROM public.automation_event_outbox
                       WHERE dedupe_key = 'change_control:approved:' || p_record::text LIMIT 1));
END $$;

-- On final approval: projection, draft baseline (or the steering-frozen one),
-- planned costs with the cost impact, the linked risk entry, one Outbox row.
-- Idempotent by register_record_id; never approves a baseline itself.
CREATE OR REPLACE FUNCTION public.cc_apply_approved_change(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE; ev jsonb; ctx jsonb; sub public.steering_submissions%ROWTYPE;
  actor uuid := public.app_actor(); cr uuid; code text; draft uuid; prev uuid; nver int;
  cost numeric; days numeric; cur text; risk_id uuid; title text; kind text;
  base_for_cost uuid; cost_rows int := 0;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record FOR UPDATE;
  IF NOT FOUND OR r.register_key <> 'change_control' THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.state <> 'approved' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'change_control_loop_requires_approved_record', 'state', r.state));
  END IF;
  ev := public.cc_authority_eval(p_record);
  ctx := public.cc_record_context(p_record);
  SELECT * INTO sub FROM public.steering_submissions WHERE register_record_id = p_record LIMIT 1;
  prev := coalesce(sub.baseline_version_id, (ctx ->> 'approved_baseline_version_id')::uuid);
  cost := public.cc_num(r.data, 'cost_impact');
  days := public.cc_num(r.data, 'schedule_impact_days');
  cur := upper(btrim(coalesce(nullif(r.data ->> 'currency', ''), nullif(r.data ->> 'cost_currency', ''), 'LYD')));
  title := left(coalesce(nullif(btrim(coalesce(r.data ->> 'change_id', '')), ''),
                         nullif(btrim(coalesce(r.data ->> 'field_item', '')), ''),
                         'Change control record ' || r.id::text), 300);
  kind := CASE WHEN cost IS NOT NULL AND cost <> 0 THEN 'cost'
               WHEN days IS NOT NULL AND days <> 0 THEN 'schedule' ELSE 'scope' END;

  -- 1. The PMO projection, folded onto the one register record. The steering
  --    baseline effect may already have created it; link that row instead of
  --    creating a second one.
  SELECT id INTO cr FROM public.pmo_change_requests WHERE register_record_id = p_record LIMIT 1;
  IF cr IS NULL AND sub.id IS NOT NULL THEN
    SELECT id INTO cr FROM public.pmo_change_requests
     WHERE steering_submission_id = sub.id
        OR impact_jsonb @> jsonb_build_array(jsonb_build_object('steering_submission_id', sub.id))
     ORDER BY created_at LIMIT 1;
  END IF;
  IF cr IS NULL AND (ctx ->> 'board_id') IS NOT NULL AND (ctx ->> 'portfolio_id') IS NOT NULL THEN
    code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (
      code, board_id, portfolio_id, project_id, baseline_version_id, title, kind,
      description, impact_jsonb, status, requested_by, decided_by, decided_at,
      register_record_id, steering_submission_id)
    VALUES (code, (ctx ->> 'board_id')::uuid, (ctx ->> 'portfolio_id')::uuid,
      (ctx ->> 'project_id')::uuid, prev, title, kind,
      left(coalesce(nullif(btrim(coalesce(r.data ->> 'reason', '')), ''), title), 2000),
      jsonb_build_array(jsonb_build_object(
        'register_record_id', r.id, 'site_id', r.site_id, 'project_id', ctx ->> 'project_id',
        'cost_impact', cost, 'currency', cur, 'schedule_impact_days', days,
        'risk_impact', r.data ->> 'risk_impact', 'scope_impact', r.data ->> 'scope_impact',
        'authority_route', ev ->> 'route', 'steering_submission_id', sub.id)),
      'approved', r.created_by, coalesce(r.approved_by, actor), coalesce(r.approved_at, now()),
      r.id, sub.id)
    RETURNING id INTO cr;
    INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
    VALUES (cr, 'approve', coalesce(r.approved_by, actor),
      CASE WHEN sub.id IS NOT NULL THEN 'Steering committee decision on submission ' || sub.id::text
           ELSE 'Approved inside the Authority & Tolerance Matrix limits on the change_control register.' END);
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES ((ctx ->> 'portfolio_id')::uuid, cr, 'decided', coalesce(r.approved_by, actor),
      jsonb_build_object('decision', 'approve', 'code', code, 'register_record_id', r.id,
        'authority_route', ev ->> 'route'));
  ELSIF cr IS NOT NULL THEN
    UPDATE public.pmo_change_requests
       SET register_record_id = coalesce(register_record_id, r.id),
           steering_submission_id = coalesce(steering_submission_id, sub.id),
           status = CASE WHEN status IN ('draft', 'submitted', 'under_review') THEN 'approved' ELSE status END,
           decided_by = coalesce(decided_by, r.approved_by, actor),
           decided_at = coalesce(decided_at, r.approved_at, now()),
           updated_at = now(), row_version = row_version + 1
     WHERE id = cr;
  END IF;

  -- 2. Baseline: the steering path links the baseline the existing steering
  --    effect froze; the inside-tolerance path opens a DRAFT copied from the
  --    approved baseline with the schedule impact on the record site. A draft
  --    is never approved here (the existing baseline writer approves it).
  IF sub.new_baseline_version_id IS NOT NULL THEN
    draft := sub.new_baseline_version_id;
    UPDATE public.baseline_versions
       SET change_record_id = coalesce(change_record_id, r.id),
           source_baseline_version_id = coalesce(source_baseline_version_id, prev)
     WHERE id = draft;
  ELSE
    SELECT id INTO draft FROM public.baseline_versions WHERE change_record_id = p_record LIMIT 1;
    IF draft IS NULL THEN
      LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;
      SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
      INSERT INTO public.baseline_versions (
        version, label, status, project_id, change_record_id, source_baseline_version_id, cut_off_date)
      VALUES (nver, left('Change ' || title || ' (draft)', 120), 'draft',
        (ctx ->> 'project_id')::uuid, r.id, prev,
        (SELECT cut_off_date FROM public.baseline_versions WHERE id = prev))
      RETURNING id INTO draft;
      IF prev IS NOT NULL THEN
        INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
        SELECT draft, site_id, region_id, milestone_code,
               CASE WHEN r.site_id IS NOT NULL AND site_id = r.site_id AND days IS NOT NULL AND baseline_date IS NOT NULL
                    THEN baseline_date + days::int ELSE baseline_date END,
               CASE WHEN r.site_id IS NOT NULL AND site_id = r.site_id AND days IS NOT NULL AND planned_start IS NOT NULL
                    THEN planned_start + days::int ELSE planned_start END
          FROM public.baseline_entries WHERE version_id = prev;
      END IF;
    END IF;
  END IF;
  base_for_cost := draft;

  -- 3. Cost/EVM link: planned costs copied to the opened/frozen baseline with
  --    the cost impact applied to the record site (or the first site row when
  --    the record is site-less). pmo_evm_status reads these as the BAC once
  --    the draft is approved; an already-costed frozen baseline is completed,
  --    never rewritten.
  IF base_for_cost IS NOT NULL AND prev IS NOT NULL AND prev <> base_for_cost THEN
    INSERT INTO public.pmo_baseline_costs (version_id, site_id, region_id, currency, planned_cost, created_by)
    SELECT base_for_cost, c.site_id, c.region_id, c.currency,
           greatest(0, c.planned_cost + CASE
             WHEN cost IS NOT NULL AND c.currency = cur
                  AND (c.site_id = r.site_id OR (r.site_id IS NULL AND c.site_id = (
                        SELECT site_id FROM public.pmo_baseline_costs
                         WHERE version_id = prev AND currency = cur ORDER BY site_id LIMIT 1)))
             THEN cost ELSE 0 END),
           coalesce(r.approved_by, actor)
      FROM public.pmo_baseline_costs c WHERE c.version_id = prev
    ON CONFLICT (version_id, site_id, currency) DO NOTHING;
    GET DIAGNOSTICS cost_rows = ROW_COUNT;
  END IF;
  IF base_for_cost IS NOT NULL AND cost IS NOT NULL AND r.site_id IS NOT NULL AND r.region_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.pmo_baseline_costs
                      WHERE version_id = base_for_cost AND site_id = r.site_id AND currency = cur) THEN
    INSERT INTO public.pmo_baseline_costs (version_id, site_id, region_id, currency, planned_cost, created_by)
    VALUES (base_for_cost, r.site_id, r.region_id, cur, greatest(0, cost), coalesce(r.approved_by, actor))
    ON CONFLICT (version_id, site_id, currency) DO NOTHING;
    GET DIAGNOSTICS cost_rows = ROW_COUNT;
  END IF;

  -- 4. Risk link: one risks register entry for the stated risk impact, on the
  --    same site/project linkage, opened in entry state for its owners.
  IF nullif(btrim(coalesce(r.data ->> 'risk_impact', '')), '') IS NOT NULL THEN
    SELECT id INTO risk_id FROM public.register_records
     WHERE register_key = 'risks' AND data ->> 'linked_change_record_id' = p_record::text LIMIT 1;
    IF risk_id IS NULL THEN
      INSERT INTO public.register_records (
        entity_id, register_key, site_id, region_id, is_global, state, current_level,
        levels_required, source, created_by, data)
      VALUES (gen_random_uuid(), 'risks', r.site_id, r.region_id, r.is_global, 'entry', 1,
        coalesce((SELECT approval_levels FROM public.register_definitions WHERE register_key = 'risks'), 3),
        'automation', coalesce(r.approved_by, actor),
        jsonb_build_object(
          'risk_id', 'CHG-' || left(r.id::text, 8),
          'title', left('Risk from approved change: ' || title, 300),
          'description', left(btrim(r.data ->> 'risk_impact'), 2000),
          'linked_change_record_id', r.id,
          'project_ref', coalesce(ctx ->> 'project_code', r.data ->> 'project_ref'),
          'plan_item_ref', coalesce(r.data ->> 'plan_item_ref', title),
          'pmo_request_ref', coalesce(r.data ->> 'pmo_request_ref', r.data ->> 'change_id', r.id::text),
          'responsible_user', coalesce(r.data ->> 'responsible_user', (coalesce(r.approved_by, actor))::text),
          'due_date', coalesce(r.data ->> 'due_date', (current_date + 30)::text)))
      RETURNING id INTO risk_id;
    END IF;
  END IF;

  -- 5. One transactional Outbox event carrying every link (cost/EVM/risk
  --    consumers recompute from it; a repeat approval inserts nothing).
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject)
  VALUES ('change_control:approved:' || r.id::text, 'change_control', 'change_approved',
    jsonb_build_object(
      'register_record_id', r.id, 'entity_id', r.entity_id, 'site_id', r.site_id,
      'project_id', ctx ->> 'project_id', 'portfolio_id', ctx ->> 'portfolio_id',
      'authority', ev, 'steering_submission_id', sub.id,
      'pmo_change_request_id', cr, 'previous_baseline_version_id', prev,
      'baseline_version_id', base_for_cost,
      'baseline_status', (SELECT status FROM public.baseline_versions WHERE id = base_for_cost),
      'cost_impact', cost, 'currency', cur, 'schedule_impact_days', days,
      'risk_impact', r.data ->> 'risk_impact', 'risk_record_id', risk_id,
      'evm_recompute', jsonb_build_object('site_id', r.site_id,
        'baseline_version_id', base_for_cost, 'currency', cur)))
  ON CONFLICT (dedupe_key) DO NOTHING;

  PERFORM public.log_audit_write('change_control_loop_applied', 'register_record', r.id::text,
    NULL, jsonb_build_object('pmo_change_request_id', cr, 'baseline_version_id', base_for_cost,
      'risk_record_id', risk_id, 'cost_rows', cost_rows, 'authority_route', ev ->> 'route'),
    'Approved change_control record applied to baseline/cost/EVM/risk with one Outbox event.');
  RETURN public.cc_loop_status(p_record);
END $$;

-- Enforcement from the register approval path itself: submit escalates,
-- final approval outside tolerance waits for the signed steering decision
-- and its delivered baseline effect. Historical direct-approved loads and
-- seeding are untouched (they never pass the live approval path).
CREATE OR REPLACE FUNCTION public.cc_register_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev jsonb; sid uuid; outcome text; newb uuid; eff text;
BEGIN
  IF NEW.register_key <> 'change_control' OR OLD.state IS NOT DISTINCT FROM NEW.state THEN
    RETURN NEW;
  END IF;
  IF public.app_is_seeding() OR coalesce(NEW.historical_direct_approved, false) THEN
    RETURN NEW;
  END IF;
  IF OLD.state = 'entry' AND NEW.state IN ('in_review', 'in_approval') THEN
    PERFORM public.cc_ensure_steering(NEW.id);
  ELSIF NEW.state = 'approved' THEN
    ev := public.cc_authority_eval(NEW.id);
    IF ev ->> 'route' = 'steering_committee' THEN
      SELECT id, new_baseline_version_id, effect_status INTO sid, newb, eff
        FROM public.steering_submissions WHERE register_record_id = NEW.id LIMIT 1;
      IF sid IS NULL THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object(
          'detail', 'change_control_steering_decision_required', 'authority', ev,
          'hint', 'The change is outside tolerance and no steering submission is linked yet; saving the record opens it, and the register approval waits for its signed decision.'));
      END IF;
      SELECT d.outcome INTO outcome FROM public.steering_decisions d
       WHERE d.submission_id = sid AND d.status = 'active'
       ORDER BY d.created_at DESC LIMIT 1;
      IF outcome IS DISTINCT FROM 'approved' AND outcome IS DISTINCT FROM 'approved_with_conditions' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object(
          'detail', 'change_control_steering_decision_required',
          'steering_submission_id', sid, 'steering_decision', outcome, 'authority', ev));
      END IF;
      IF newb IS NULL OR eff = 'effect_delivery_failed' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object(
          'detail', 'change_control_baseline_effect_pending',
          'steering_submission_id', sid, 'effect_status', eff,
          'hint', 'The steering decision is approved; its baseline effect must deliver before the register approval closes the loop.'));
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.cc_register_apply() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.register_key = 'change_control' AND NEW.state = 'approved'
     AND OLD.state IS DISTINCT FROM 'approved'
     AND NOT public.app_is_seeding()
     AND NOT coalesce(NEW.historical_direct_approved, false) THEN
    PERFORM public.cc_apply_approved_change(NEW.id);
  END IF;
  RETURN NEW;
END $$;

-- A data edit that moves an open change outside tolerance escalates in the
-- edit transaction itself, so the submission persists and can be decided.
CREATE OR REPLACE FUNCTION public.cc_register_data_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.register_key = 'change_control'
     AND NEW.state IN ('in_review', 'in_approval')
     AND OLD.data IS DISTINCT FROM NEW.data
     AND NOT public.app_is_seeding()
     AND NOT coalesce(NEW.historical_direct_approved, false) THEN
    PERFORM public.cc_ensure_steering(NEW.id, NEW.data);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cc_register_guard ON public.register_records;
CREATE TRIGGER cc_register_guard
  BEFORE UPDATE OF state ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.cc_register_guard();
DROP TRIGGER IF EXISTS cc_register_data_guard ON public.register_records;
CREATE TRIGGER cc_register_data_guard
  BEFORE UPDATE OF data ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.cc_register_data_guard();
DROP TRIGGER IF EXISTS cc_register_apply ON public.register_records;
CREATE TRIGGER cc_register_apply
  AFTER UPDATE OF state ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.cc_register_apply();

-- CCB hole (b): the save door can no longer mint a decided change. Same
-- signature and validation as 9692, plus status-transition and belonging
-- checks; decided states are reached only through pmo_change_decide (or the
-- steering baseline effect / register loop, which write as definer).
CREATE OR REPLACE FUNCTION public.pmo_change_request_save(p_id uuid, p_board_id uuid, p_portfolio_id uuid, p_programme_id uuid, p_project_id uuid, p_gate_code text, p_baseline_version_id uuid, p_title text, p_kind text, p_description text, p_impact jsonb, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_change_requests%ROWTYPE; before jsonb; after jsonb; nid uuid; code text;
  board_pf uuid; base_proj uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT portfolio_id INTO board_pf FROM public.pmo_change_control_boards WHERE id = p_board_id;
  IF board_pf IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF board_pf IS DISTINCT FROM p_portfolio_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portfolio_id', 'invalid', 'The board belongs to another portfolio.'))));
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.pmo_portfolio_projects pp
       WHERE pp.project_id = p_project_id AND pp.portfolio_id = p_portfolio_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'invalid', 'The project does not belong to this portfolio.'))));
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/title', 'invalid', '1 to 300 characters.'))));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('scope', 'schedule', 'cost', 'quality', 'other') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'scope, schedule, cost, quality or other.'))));
  END IF;
  IF p_description IS NULL OR char_length(btrim(p_description)) NOT BETWEEN 1 AND 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/description', 'invalid', '1 to 2000 characters.'))));
  END IF;
  IF p_impact IS NOT NULL AND jsonb_typeof(p_impact) IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/impact_jsonb', 'invalid', 'A list of affected projects with their effects.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'implemented') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, submitted, under_review, approved, rejected, withdrawn or implemented.'))));
  END IF;
  IF p_baseline_version_id IS NOT NULL THEN
    SELECT project_id INTO base_proj FROM public.baseline_versions WHERE id = p_baseline_version_id;
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/baseline_version_id', 'unknown', 'No such baseline version.'))));
    END IF;
    IF p_project_id IS NOT NULL AND base_proj IS NOT NULL AND base_proj IS DISTINCT FROM p_project_id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/baseline_version_id', 'invalid', 'The baseline belongs to another project.'))));
    END IF;
  END IF;
  IF p_id IS NULL THEN
    IF p_status NOT IN ('draft', 'submitted', 'under_review') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'A new change starts draft, submitted or under_review; approved, rejected and implemented are reached only through a CCB decision.'))));
    END IF;
    code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (code, board_id, portfolio_id, project_id, programme_id, gate_code, baseline_version_id, title, kind, description, impact_jsonb, status, requested_by)
    VALUES (code, p_board_id, p_portfolio_id, p_project_id, p_programme_id, NULLIF(btrim(coalesce(p_gate_code, '')), ''), p_baseline_version_id, btrim(p_title), p_kind, btrim(p_description), coalesce(p_impact, '[]'::jsonb), p_status, public.app_actor()) RETURNING id INTO nid;
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (p_portfolio_id, nid, 'submitted', public.app_actor(), jsonb_build_object('code', code, 'title', btrim(p_title)));
  ELSE
    SELECT * INTO t FROM public.pmo_change_requests WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF p_status IS DISTINCT FROM t.status THEN
      IF t.status IN ('approved', 'rejected', 'implemented') AND p_status <> 'implemented' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'A decided change cannot be moved back by saving it.'))));
      END IF;
      IF p_status IN ('approved', 'rejected') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Approved and rejected are reached only through a CCB decision.'))));
      END IF;
      IF p_status = 'implemented' AND (t.status <> 'approved' OR NOT EXISTS (
          SELECT 1 FROM public.pmo_change_decisions d WHERE d.change_id = p_id AND d.decision = 'approve')) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an approved change with an approve decision can be implemented.'))));
      END IF;
    END IF;
    before := public.pmo_change_request_json(p_id, public.app_actor());
    UPDATE public.pmo_change_requests SET board_id = p_board_id, portfolio_id = p_portfolio_id, programme_id = p_programme_id,
      project_id = p_project_id, gate_code = NULLIF(btrim(coalesce(p_gate_code, '')), ''), baseline_version_id = p_baseline_version_id,
      title = btrim(p_title), kind = p_kind, description = btrim(p_description), impact_jsonb = coalesce(p_impact, '[]'::jsonb),
      status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_change_request_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_change_create' ELSE 'pmo_change_update' END, 'change_request', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- CCB hole (b): deciding needs chair/member membership of the change board,
-- on top of the existing admin door. The secretary records, never decides.
CREATE OR REPLACE FUNCTION public.pmo_change_decide(p_change uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; missing boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_ccb_members m
                  WHERE m.board_id = c.board_id AND m.user_id = public.app_actor()
                    AND m.role IN ('chair', 'member')) THEN
    RAISE EXCEPTION 'only a chair or member of this change control board decides its changes'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject', 'hold', 'kill') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'invalid', 'approve, reject, hold or kill.'))));
  END IF;
  IF c.status NOT IN ('draft', 'submitted', 'under_review') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an open change can be decided.'))));
  END IF;
  IF c.gate_code IS NOT NULL AND c.project_id IS NOT NULL
     AND coalesce((public.pmo_feature_setting('lessons.mandatory_at_gate')::text)::boolean, false)
     AND to_regclass('public.pmo_lessons') IS NOT NULL THEN
    EXECUTE 'SELECT NOT EXISTS (SELECT 1 FROM public.pmo_lessons l WHERE l.project_id = $1 AND l.source_kind = ''gate'' AND l.source_ref = $2)' INTO missing USING c.project_id, c.gate_code;
    IF coalesce(missing, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lessons', 'required', 'A lesson for this gate must be captured before the decision.'))));
    END IF;
  END IF;
  INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason) VALUES (p_change, p_decision, public.app_actor(), btrim(p_reason));
  UPDATE public.pmo_change_requests SET status = CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' WHEN 'kill' THEN 'rejected' ELSE 'under_review' END,
    decided_by = public.app_actor(), decided_at = now(), updated_at = now(), row_version = row_version + 1 WHERE id = p_change;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (c.portfolio_id, p_change, 'decided', public.app_actor(), jsonb_build_object('decision', p_decision, 'code', c.code));
  PERFORM public.log_audit_write('pmo_change_decide', 'change_request', p_change::text, NULL,
    jsonb_build_object('decision', p_decision, 'code', c.code), btrim(p_reason));
  RETURN public.pmo_change_request_json(p_change, public.app_actor());
END $$;

-- CCB hole (a): enforcement lands only on the project (and gate) the decided
-- change actually names, by a chair/member of its board.
CREATE OR REPLACE FUNCTION public.pmo_gate_enforce(p_project uuid, p_gate_code text, p_decision text, p_change_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE has_decision boolean; c public.pmo_change_requests%ROWTYPE; new_status text; enforced boolean; basis text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_decision IS NULL OR p_decision NOT IN ('hold', 'kill') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'invalid', 'hold or kill.'))));
  END IF;
  IF NOT coalesce((public.pmo_feature_setting('change_control.enforcement_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/change_control/enforcement_enabled', 'invalid', 'Change-control enforcement is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF p_change_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/change_id', 'required', 'Enforcement needs the CCB change that decided it.'))));
  END IF;
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_ccb_members m
                  WHERE m.board_id = c.board_id AND m.user_id = public.app_actor()
                    AND m.role IN ('chair', 'member')) THEN
    RAISE EXCEPTION 'only a chair or member of this change control board enforces its decisions'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.project_id IS DISTINCT FROM p_project
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(c.impact_jsonb, '[]'::jsonb)) x
                      WHERE x ->> 'project_id' = p_project::text) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'invalid', 'This change does not name that project; enforcement on another project is refused.'))));
  END IF;
  IF c.gate_code IS NOT NULL AND c.gate_code IS DISTINCT FROM nullif(btrim(coalesce(p_gate_code, '')), '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/gate_code', 'invalid', 'This change answers another gate.'))));
  END IF;
  IF coalesce((public.pmo_feature_setting('change_control.require_ccb_decision')::text)::boolean, true) THEN
    SELECT EXISTS (SELECT 1 FROM public.pmo_change_decisions d WHERE d.change_id = p_change_id AND d.decision = p_decision) INTO has_decision;
    IF NOT coalesce(has_decision, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'required', 'No CCB decision of this kind exists for the change.'))));
    END IF;
  END IF;
  new_status := CASE p_decision WHEN 'kill' THEN 'terminated' ELSE 'on_hold' END;
  IF to_regclass('public.projects') IS NULL THEN
    enforced := false; basis := 'blocked_until_j1';
  ELSE
    UPDATE public.projects SET status = new_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_project;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    enforced := true; basis := 'enforced';
  END IF;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (c.portfolio_id, p_change_id, 'enforced', public.app_actor(),
    jsonb_build_object('project_id', p_project, 'gate_code', p_gate_code, 'decision', p_decision, 'enforced', enforced, 'basis', basis));
  PERFORM public.log_audit_write('pmo_gate_enforce', 'project', p_project::text, NULL,
    jsonb_build_object('project_id', p_project, 'gate_code', p_gate_code, 'decision', p_decision, 'enforced', enforced, 'basis', basis), btrim(p_reason));
  RETURN jsonb_build_object('project_id', p_project, 'gate_code', p_gate_code, 'decision', p_decision,
    'enforced', enforced, 'basis', basis, 'project_status', CASE WHEN enforced THEN new_status ELSE NULL END,
    'change_id', p_change_id);
END $$;

-- Re-freeze keeps its 9692 shape, plus board membership and project belonging.
CREATE OR REPLACE FUNCTION public.pmo_baseline_refreeze(p_baseline_version uuid, p_change_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bv public.baseline_versions%ROWTYPE; c public.pmo_change_requests%ROWTYPE; nver int; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO bv FROM public.baseline_versions WHERE id = p_baseline_version;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF bv.status <> 'approved' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an approved baseline can be re-frozen.'))));
  END IF;
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_ccb_members m
                  WHERE m.board_id = c.board_id AND m.user_id = public.app_actor()
                    AND m.role IN ('chair', 'member')) THEN
    RAISE EXCEPTION 'only a chair or member of this change control board re-freezes its baseline'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.status <> 'approved' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an approved change re-freezes the baseline.'))));
  END IF;
  IF c.project_id IS NOT NULL AND bv.project_id IS NOT NULL AND bv.project_id IS DISTINCT FROM c.project_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/baseline_version_id', 'invalid', 'The baseline belongs to another project.'))));
  END IF;
  SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
  UPDATE public.baseline_versions SET status = 'superseded' WHERE id = p_baseline_version;
  INSERT INTO public.baseline_versions (version, label, status, project_id, change_record_id, source_baseline_version_id)
  VALUES (nver, 'Re-frozen after change ' || c.code, 'draft', bv.project_id, c.register_record_id, p_baseline_version)
  RETURNING id INTO nid;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (c.portfolio_id, p_change_id, 'refrozen', public.app_actor(),
    jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_baseline_version_id', nid, 'new_version', nver));
  PERFORM public.log_audit_write('pmo_baseline_refreeze', 'baseline_version', nid::text, NULL,
    jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_version', nver, 'change_code', c.code), btrim(p_reason));
  RETURN jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_baseline_version_id', nid,
    'new_version', nver, 'status', 'draft', 'change_id', p_change_id);
END $$;

-- CCB hole (c): a What-If governance link must belong to the scenario. The
-- linked change (or its register record) and the linked steering decision
-- must name the scenario project or site; an approved change from elsewhere
-- no longer opens the scenario.
DROP FUNCTION IF EXISTS public.what_if_governance_ok(uuid, uuid);
CREATE OR REPLACE FUNCTION public.what_if_governance_ok(
  p_change uuid, p_steering uuid, p_scenario uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  sc public.what_if_scenarios%ROWTYPE; c public.pmo_change_requests%ROWTYPE;
  v_outcome text; sub_proj uuid; sub_site uuid;
BEGIN
  IF p_scenario IS NOT NULL THEN
    SELECT * INTO sc FROM public.what_if_scenarios WHERE id = p_scenario;
  END IF;
  IF p_change IS NOT NULL THEN
    IF to_regclass('public.pmo_change_requests') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'change_control (pmo_change_requests) is not installed.'));
    END IF;
    SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change;
    IF NOT FOUND OR c.status NOT IN ('approved', 'implemented') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked change_control request is not approved.'));
    END IF;
    IF p_scenario IS NOT NULL AND NOT (
         (sc.project_id IS NOT NULL AND c.project_id = sc.project_id)
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(c.impact_jsonb, '[]'::jsonb)) x
                     WHERE (sc.project_id IS NOT NULL AND x ->> 'project_id' = sc.project_id::text)
                        OR x ->> 'site_id' = sc.site_id::text)
         OR EXISTS (SELECT 1 FROM public.register_records r
                     WHERE r.id = c.register_record_id AND r.site_id = sc.site_id)) THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked change_control request does not belong to this scenario project or site.'));
    END IF;
  END IF;
  IF p_steering IS NOT NULL THEN
    IF to_regclass('public.steering_decisions') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'steering_decisions is not installed.'));
    END IF;
    SELECT d.outcome, s.project_id, s.site_id INTO v_outcome, sub_proj, sub_site
      FROM public.steering_decisions d
      JOIN public.steering_submissions s ON s.id = d.submission_id
     WHERE d.id = p_steering;
    IF v_outcome IS NULL OR v_outcome NOT IN ('approved', 'approved_with_conditions') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked steering_decisions record is not an approval.'));
    END IF;
    IF p_scenario IS NOT NULL AND NOT (
         (sc.project_id IS NOT NULL AND sub_proj = sc.project_id)
         OR sub_site = sc.site_id) THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked steering decision does not belong to this scenario project or site.'));
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenario_governance(
  p_id uuid, p_change uuid, p_steering uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sc FROM public.what_if_scenarios
   WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status NOT IN ('draft', 'simulated', 'approved') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Governance links attach to a draft or approved scenario only.'));
  END IF;
  PERFORM public.what_if_governance_ok(p_change, p_steering, sc.id);
  UPDATE public.what_if_scenarios SET
    change_request_id = COALESCE(p_change, change_request_id),
    steering_decision_id = COALESCE(p_steering, steering_decision_id),
    updated_at = now()
   WHERE id = sc.id RETURNING * INTO sc;
  RETURN public.what_if_scenario_json(sc.id);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'cc_num(jsonb,text)', 'cc_authority_eval(uuid,jsonb)', 'cc_record_context(uuid,jsonb)',
    'cc_ensure_steering(uuid,jsonb)', 'cc_loop_status(uuid)', 'cc_apply_approved_change(uuid)',
    'cc_register_guard()', 'cc_register_data_guard()', 'cc_register_apply()',
    'pmo_change_request_save(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text,text,jsonb,text,text,integer)',
    'pmo_change_decide(uuid,text,text)', 'pmo_gate_enforce(uuid,text,text,uuid,text)',
    'pmo_baseline_refreeze(uuid,uuid,text)',
    'what_if_governance_ok(uuid,uuid,uuid)',
    'what_if_scenario_governance(uuid,uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'change_control_loop_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999695, 'gap', 1),
        'Migration 999695: approved change_control record drives baseline draft/cost/EVM/risk with one Outbox event; tolerance/CCB enforced from the register approval path; four CCB holes closed.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'change_control_loop_applied');
