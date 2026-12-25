-- 999695_ccp_change_control_authority: CCP/change-control authority loop.
-- Mirror: db/sql/999695_ccp_change_control_authority.sql (kept byte-identical
-- to prisma/migrations/999695_ccp_change_control_authority/migration.sql).
-- Sorts after 999694 and before the 9997 policy sweep / 9998 definer patch;
-- 999695 verified free on main c33874e39105 and in migration-reservations.
--
-- WHAT. One loop over the existing owners, no parallel register/engine:
--   steering_committees/steering_submissions/steering_decisions (12340),
--   governance.authority_matrix (12705/9689) + approvals.limits L2,
--   pmo_change_requests/pmo_ccb_members (9692), baseline_versions/entries,
--   pmo_baseline_costs (9681), automation Outbox (automation_emit_event).
-- 1. Authority at submit AND approve: amount/currency/schedule are derived
--    from impact_jsonb, evaluated against the authority_matrix 'change' row
--    and the approvals.limits level-2 (L2) cap. Inside the limit the CCB
--    decides (route 'l2'); outside it a steering submission linked to the
--    change record (steering_submissions.change_id, baseline_version_id =
--    the existing baseline) is opened at submit, and CCB approval is
--    refused until that steering decision approves.
-- 2. Gaps closed: gate enforcement bound to the change's own project and
--    gate (9692 pmo_gate_enforce took any project); decision bypass via
--    pmo_change_request_save status writes and decide without CCB
--    membership; What-If governance links accepted any approved change /
--    steering decision without belonging (9700 what_if_governance_ok);
--    (ai-reader unit permission is fixed in ai-reader.service.ts).
-- 3. Change Approved loop: approval emits one deduped Outbox event
--    (change_control.approved) and opens ONE baseline DRAFT linked by
--    baseline_versions.change_id, copying entries/costs of the existing
--    baseline, shifting schedule by the approved delta and carrying
--    cost/EVM/risk in the event payload. The draft is never approved and
--    the existing approved baseline is never superseded automatically:
--    final baseline approval stays a human act (HITL, can_execute=false).
--    steering_deliver_baseline_effect and pmo_baseline_refreeze are
--    restated draft-only for the same reason (they auto-approved before).
-- 4. Dead register links (1155): ncr_capa/stakeholder_directory registers
--    do not exist (NCR is a record_type of quality, 11990) and
--    site_leases/om_tickets/material_reconciliation sources do not exist.
--    The dead rows are deleted; the two NCR links are built against
--    quality/ncr (lessons_learned.ncr_record_id field added).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.pmo_change_requests
  ADD COLUMN IF NOT EXISTS amount numeric CHECK (amount IS NULL OR amount >= 0),
  ADD COLUMN IF NOT EXISTS currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS schedule_delta_days numeric CHECK (schedule_delta_days IS NULL OR schedule_delta_days >= 0),
  ADD COLUMN IF NOT EXISTS authority_route text CHECK (authority_route IS NULL OR authority_route IN ('l2', 'steering')),
  ADD COLUMN IF NOT EXISTS authority_calc jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS steering_submission_id uuid,
  ADD COLUMN IF NOT EXISTS baseline_draft_id uuid;
ALTER TABLE public.baseline_versions
  ADD COLUMN IF NOT EXISTS change_id uuid REFERENCES public.pmo_change_requests (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_baseline_version_id uuid REFERENCES public.baseline_versions (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS baseline_versions_change_draft
  ON public.baseline_versions (change_id) WHERE change_id IS NOT NULL AND status = 'draft';
DO $$ BEGIN
  IF to_regclass('public.steering_submissions') IS NOT NULL THEN
    ALTER TABLE public.steering_submissions
      ADD COLUMN IF NOT EXISTS change_id uuid REFERENCES public.pmo_change_requests (id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS steering_submissions_change_once
      ON public.steering_submissions (change_id) WHERE change_id IS NOT NULL;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_change_requests_steering_fk') THEN
      ALTER TABLE public.pmo_change_requests ADD CONSTRAINT pmo_change_requests_steering_fk
        FOREIGN KEY (steering_submission_id) REFERENCES public.steering_submissions (id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

-- Amount/currency/schedule/risk derived from the impact list: items may carry
-- cost_delta|amount, currency, schedule_delta_days, risk_delta|risk.
CREATE OR REPLACE FUNCTION public.pmo_change_impact_totals(p_impact jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'amount', (SELECT sum(abs((i ->> k)::numeric)) FROM jsonb_array_elements(coalesce(p_impact, '[]'::jsonb)) i,
                 LATERAL (SELECT CASE WHEN i ? 'cost_delta' THEN 'cost_delta' WHEN i ? 'amount' THEN 'amount' END AS k) kk
                WHERE kk.k IS NOT NULL AND (i ->> kk.k) ~ '^-?[0-9]+(\.[0-9]+)?$'),
    'currency', (SELECT upper(i ->> 'currency') FROM jsonb_array_elements(coalesce(p_impact, '[]'::jsonb)) i
                  WHERE upper(coalesce(i ->> 'currency', '')) ~ '^[A-Z]{3}$' LIMIT 1),
    'schedule_delta_days', (SELECT sum(abs((i ->> 'schedule_delta_days')::numeric))
                              FROM jsonb_array_elements(coalesce(p_impact, '[]'::jsonb)) i
                             WHERE (i ->> 'schedule_delta_days') ~ '^-?[0-9]+(\.[0-9]+)?$'),
    'risk_items', coalesce((SELECT jsonb_agg(i) FROM jsonb_array_elements(coalesce(p_impact, '[]'::jsonb)) i
                             WHERE i ? 'risk_delta' OR i ? 'risk' OR i ->> 'kind' = 'risk'), '[]'::jsonb))
$$;

-- Authority evaluation, mirroring resolveAuthority (authority-matrix.rules.ts)
-- plus the approvals.limits L2 cap: the tighter of the two limits binds.
CREATE OR REPLACE FUNCTION public.pmo_change_authority_eval(p_change uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; m jsonb; r jsonb; enabled boolean;
  max_amount numeric; max_days numeric; tol numeric; l2 numeric; reasons text[] := '{}';
BEGIN
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT value INTO m FROM public.settings WHERE key = 'governance.authority_matrix';
  enabled := coalesce((m ->> 'enabled')::boolean, false);
  SELECT e INTO r FROM jsonb_array_elements(coalesce(m -> 'rows', '[]'::jsonb)) e
   WHERE e ->> 'kind' = 'change' LIMIT 1;
  max_amount := (r ->> 'max_amount')::numeric;
  max_days := (r ->> 'max_schedule_days')::numeric;
  tol := 1 + coalesce((r ->> 'tolerance_pct')::numeric, 0) / 100;
  SELECT min((e ->> 'max_amount')::numeric) INTO l2
    FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'rows', '[]'::jsonb)) e
   WHERE s.key = 'approvals.limits' AND coalesce((e ->> 'level')::int, 1) = 2
     AND e ->> 'register_key' IN ('change_control', 'change', 'steering_committee')
     AND (e ->> 'max_amount') ~ '^[0-9]+(\.[0-9]+)?$';
  IF l2 IS NOT NULL THEN max_amount := least(coalesce(max_amount, l2), l2); END IF;
  IF enabled OR l2 IS NOT NULL THEN
    IF enabled AND coalesce((r ->> 'always_committee')::boolean, false) THEN
      reasons := reasons || ARRAY['kind_always_committee'];
    END IF;
    IF c.amount IS NOT NULL THEN
      IF max_amount IS NULL THEN reasons := reasons || ARRAY['no_l2_financial_tolerance'];
      ELSIF c.currency IS NOT NULL AND r ->> 'currency' IS NOT NULL AND c.currency <> r ->> 'currency'
        THEN reasons := reasons || ARRAY['currency_mismatch'];
      ELSIF c.amount > max_amount * tol THEN reasons := reasons || ARRAY['amount_over_l2_limit'];
      END IF;
    END IF;
    IF c.schedule_delta_days IS NOT NULL AND enabled THEN
      IF max_days IS NULL THEN reasons := reasons || ARRAY['no_l2_time_tolerance'];
      ELSIF c.schedule_delta_days > max_days * tol THEN reasons := reasons || ARRAY['schedule_over_l2_limit'];
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('route', CASE WHEN cardinality(reasons) = 0 THEN 'l2' ELSE 'steering' END,
    'within_l2', cardinality(reasons) = 0, 'reasons', to_jsonb(reasons),
    'amount', c.amount, 'currency', c.currency, 'schedule_delta_days', c.schedule_delta_days,
    'max_amount', max_amount, 'l2_limit', l2, 'max_schedule_days', max_days,
    'matrix_enabled', enabled, 'approver_roles', coalesce(r -> 'approver_roles', '[]'::jsonb),
    'recommender_roles', coalesce(r -> 'recommender_roles', '[]'::jsonb),
    'notify_roles', coalesce(r -> 'notify_roles', '[]'::jsonb), 'can_execute', false);
END $$;

-- Open (once) the steering submission for an over-L2 change, linked to the
-- record and to the existing baseline; stage forced to committee.
CREATE OR REPLACE FUNCTION public.pmo_change_steering_open(p_change uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; cid uuid; sid uuid; out jsonb;
BEGIN
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.steering_submission_id IS NOT NULL THEN RETURN c.steering_submission_id; END IF;
  SELECT id INTO sid FROM public.steering_submissions WHERE change_id = c.id LIMIT 1;
  IF sid IS NOT NULL THEN
    UPDATE public.pmo_change_requests SET steering_submission_id = sid WHERE id = c.id;
    RETURN sid;
  END IF;
  SELECT id INTO cid FROM public.steering_committees
   WHERE enabled AND ((scope_kind = 'portfolio' AND portfolio_id = c.portfolio_id)
      OR (scope_kind = 'project' AND c.project_id IS NOT NULL
          AND project_code = (SELECT code FROM public.projects WHERE id = c.project_id))
      OR scope_kind = 'global')
   ORDER BY CASE scope_kind WHEN 'portfolio' THEN 0 WHEN 'project' THEN 1 ELSE 2 END, created_at
   LIMIT 1;
  IF cid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/steering_committee', 'required',
        'This change exceeds the L2 limit and no enabled steering committee is configured for its portfolio/project. Configure one in Settings first.'))));
  END IF;
  out := public.steering_submit(jsonb_build_object(
    'committee_id', cid, 'kind', 'change', 'title', left(c.title, 300),
    'summary', left(c.description, 8000), 'portfolio_id', c.portfolio_id,
    'project_id', c.project_id, 'amount', c.amount, 'currency', c.currency,
    'schedule_delta_days', c.schedule_delta_days, 'exceeds_pmo_delegation', true,
    'delegation_basis', 'change_control authority: ' || coalesce(c.authority_calc ->> 'reasons', 'over L2'),
    'baseline_version_id', c.baseline_version_id, 'board_id', c.board_id,
    'change_request_ref', c.id::text, 'gate_ref', c.gate_code,
    'evidence', jsonb_build_array(jsonb_build_object('kind', 'change', 'ref', c.code,
      'ref_kind', 'pmo_change_request', 'version_label', 'v' || c.row_version,
      'content_text', c.code || ' ' || c.title || ' ' || c.description,
      'title', left(c.title, 300)))), btrim(p_reason));
  sid := (out ->> 'id')::uuid;
  IF sid IS NULL THEN sid := (out -> 'submission' ->> 'id')::uuid; END IF;
  IF sid IS NULL THEN
    SELECT id INTO sid FROM public.steering_submissions
     WHERE change_request_ref = c.id::text ORDER BY created_at DESC LIMIT 1;
  END IF;
  IF sid IS NULL THEN RAISE EXCEPTION 'steering submission was not created for change %', c.code; END IF;
  UPDATE public.steering_submissions SET change_id = c.id, stage = 'committee',
    exceeds_pmo_delegation = true,
    delegation_calc = coalesce(delegation_calc, '{}'::jsonb) || jsonb_build_object('authority', c.authority_calc),
    updated_at = now() WHERE id = sid;
  UPDATE public.pmo_change_requests SET steering_submission_id = sid WHERE id = c.id;
  RETURN sid;
END $$;

-- Change Approved loop: Outbox event + one baseline draft (never approved).
CREATE OR REPLACE FUNCTION public.pmo_change_approved_loop(p_change uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; prev uuid; draft uuid; nver int;
  totals jsonb; evm jsonb := NULL; first_site uuid; payload jsonb;
BEGIN
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change FOR UPDATE;
  IF NOT FOUND OR c.status <> 'approved' THEN
    RETURN jsonb_build_object('change_id', p_change, 'looped', false);
  END IF;
  IF c.baseline_draft_id IS NOT NULL THEN
    RETURN jsonb_build_object('change_id', c.id, 'baseline_draft_id', c.baseline_draft_id,
      'looped', true, 'already', true, 'can_execute', false);
  END IF;
  prev := coalesce(c.baseline_version_id,
    (SELECT id FROM public.baseline_versions WHERE status = 'approved'
       AND project_id IS NOT DISTINCT FROM c.project_id ORDER BY version DESC LIMIT 1));
  IF prev IS NOT NULL THEN
    SELECT id INTO draft FROM public.baseline_versions
     WHERE change_id = c.id AND status = 'draft' LIMIT 1;
    IF draft IS NULL THEN
      LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;
      SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
      INSERT INTO public.baseline_versions (version, label, status, project_id, change_id,
          source_baseline_version_id, approved_by, approved_at)
      VALUES (nver, left('Change ' || c.code || ' draft: ' || c.title, 120), 'draft',
        c.project_id, c.id, prev, NULL, NULL) RETURNING id INTO draft;
      INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
      SELECT draft, site_id, region_id, milestone_code,
             baseline_date + coalesce(c.schedule_delta_days, 0)::int,
             planned_start + coalesce(c.schedule_delta_days, 0)::int
        FROM public.baseline_entries WHERE version_id = prev;
      IF to_regclass('public.pmo_baseline_costs') IS NOT NULL THEN
        INSERT INTO public.pmo_baseline_costs (version_id, site_id, region_id, currency, planned_cost, created_by)
        SELECT draft, site_id, region_id, currency, planned_cost, public.app_actor()
          FROM public.pmo_baseline_costs WHERE version_id = prev
        ON CONFLICT (version_id, site_id, currency) DO NOTHING;
      END IF;
    END IF;
    UPDATE public.pmo_change_requests SET baseline_draft_id = draft WHERE id = c.id;
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (c.portfolio_id, c.id, 'refrozen', public.app_actor(),
      jsonb_build_object('old_baseline_version_id', prev, 'new_baseline_version_id', draft,
        'draft_only', true, 'final_approval', 'human'));
  END IF;
  totals := public.pmo_change_impact_totals(c.impact_jsonb);
  SELECT (i ->> 'site_id')::uuid INTO first_site
    FROM jsonb_array_elements(coalesce(c.impact_jsonb, '[]'::jsonb)) i
   WHERE (i ->> 'site_id') ~ '^[0-9a-f-]{36}$' LIMIT 1;
  IF first_site IS NOT NULL AND to_regprocedure('public.pmo_evm_status(uuid)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT public.pmo_evm_status($1)' INTO evm USING first_site;
    EXCEPTION WHEN OTHERS THEN evm := jsonb_build_object('unavailable', SQLERRM);
    END;
  END IF;
  payload := jsonb_build_object('change_id', c.id, 'code', c.code, 'portfolio_id', c.portfolio_id,
    'project_id', c.project_id, 'baseline_version_id', prev, 'baseline_draft_id', draft,
    'baseline_draft_status', CASE WHEN draft IS NULL THEN NULL ELSE 'draft' END,
    'cost_delta', c.amount, 'currency', c.currency,
    'schedule_delta_days', c.schedule_delta_days, 'risk_items', totals -> 'risk_items',
    'evm', evm, 'authority', c.authority_calc, 'can_execute', false,
    'final_baseline_approval', 'human');
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('change_control', 'change_control.approved',
      payload, 'change_control:approved:' || c.id::text);
  END IF;
  RETURN payload || jsonb_build_object('looped', true);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_change_approved_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    PERFORM public.pmo_change_approved_loop(NEW.id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pmo_change_approved_loop_trg ON public.pmo_change_requests;
CREATE TRIGGER pmo_change_approved_loop_trg AFTER UPDATE OF status ON public.pmo_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.pmo_change_approved_trg();

-- Steering approval of a linked change approves the change (decision record
-- + loop); rejection rejects it. Human decision, HITL.
CREATE OR REPLACE FUNCTION public.pmo_change_steering_decision_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ch uuid; pf uuid; code text;
BEGIN
  SELECT change_id INTO ch FROM public.steering_submissions WHERE id = NEW.submission_id;
  IF ch IS NULL THEN RETURN NEW; END IF;
  IF NEW.outcome IN ('approved', 'approved_with_conditions') THEN
    UPDATE public.pmo_change_requests SET status = 'approved',
      decided_by = coalesce(NEW.signed_by, decided_by), decided_at = now(),
      updated_at = now(), row_version = row_version + 1
     WHERE id = ch AND status IN ('submitted', 'under_review')
     RETURNING portfolio_id, code INTO pf, code;
    IF pf IS NOT NULL THEN
      INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
      VALUES (ch, 'approve', NEW.signed_by, 'Steering committee decision ' || NEW.id::text);
      INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
      VALUES (pf, ch, 'decided', NEW.signed_by,
        jsonb_build_object('decision', 'approve', 'code', code, 'steering_decision_id', NEW.id));
    END IF;
  ELSIF NEW.outcome = 'rejected' THEN
    UPDATE public.pmo_change_requests SET status = 'rejected',
      decided_by = coalesce(NEW.signed_by, decided_by), decided_at = now(),
      updated_at = now(), row_version = row_version + 1
     WHERE id = ch AND status IN ('submitted', 'under_review');
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.steering_decisions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS pmo_change_steering_decision_trg ON public.steering_decisions;
    CREATE TRIGGER pmo_change_steering_decision_trg AFTER INSERT ON public.steering_decisions
      FOR EACH ROW EXECUTE FUNCTION public.pmo_change_steering_decision_trg();
  END IF;
END $$;
-- Save restated: no status bypass, transitions whitelisted, authority
-- evaluated at submit (steering submission opened when over L2).
CREATE OR REPLACE FUNCTION public.pmo_change_request_save(p_id uuid, p_board_id uuid, p_portfolio_id uuid, p_programme_id uuid, p_project_id uuid, p_gate_code text, p_baseline_version_id uuid, p_title text, p_kind text, p_description text, p_impact jsonb, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_change_requests%ROWTYPE; before jsonb; after jsonb; nid uuid; code text;
  totals jsonb := public.pmo_change_impact_totals(coalesce(p_impact, '[]'::jsonb)); calc jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_change_control_boards b WHERE b.id = p_board_id) THEN PERFORM public.wf_err('not_found'); END IF;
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
  IF p_baseline_version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.baseline_versions bv WHERE bv.id = p_baseline_version_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/baseline_version_id', 'unknown', 'No such baseline version.'))));
  END IF;
  IF p_id IS NULL THEN
    IF p_status NOT IN ('draft', 'submitted') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'A new change starts draft or submitted; approval is a CCB/steering decision, never a save.'))));
    END IF;
    code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (code, board_id, portfolio_id, programme_id, project_id, gate_code, baseline_version_id, title, kind, description, impact_jsonb, status, requested_by, amount, currency, schedule_delta_days)
    VALUES (code, p_board_id, p_portfolio_id, p_programme_id, p_project_id, NULLIF(btrim(coalesce(p_gate_code, '')), ''), p_baseline_version_id, btrim(p_title), p_kind, btrim(p_description), coalesce(p_impact, '[]'::jsonb), p_status, public.app_actor(), (totals ->> 'amount')::numeric, totals ->> 'currency', (totals ->> 'schedule_delta_days')::numeric) RETURNING id INTO nid;
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (p_portfolio_id, nid, 'submitted', public.app_actor(), jsonb_build_object('code', code, 'title', btrim(p_title)));
  ELSE
    SELECT * INTO t FROM public.pmo_change_requests WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF NOT ((t.status = 'draft' AND p_status IN ('draft', 'submitted', 'withdrawn'))
         OR (t.status = 'submitted' AND p_status IN ('submitted', 'under_review', 'withdrawn'))
         OR (t.status = 'under_review' AND p_status IN ('under_review', 'withdrawn'))
         OR (t.status = 'approved' AND p_status IN ('approved', 'implemented'))
         OR (t.status IN ('rejected', 'withdrawn', 'implemented') AND p_status = t.status)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'This status move is not allowed here; approval/rejection is a CCB/steering decision.'))));
    END IF;
    IF t.status <> 'draft' AND (p_board_id IS DISTINCT FROM t.board_id
        OR p_portfolio_id IS DISTINCT FROM t.portfolio_id
        OR p_project_id IS DISTINCT FROM t.project_id) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'invalid', 'Board, portfolio and project are fixed once the change is submitted.'))));
    END IF;
    before := public.pmo_change_request_json(p_id, public.app_actor());
    UPDATE public.pmo_change_requests SET board_id = p_board_id, portfolio_id = p_portfolio_id, programme_id = p_programme_id,
      project_id = p_project_id, gate_code = NULLIF(btrim(coalesce(p_gate_code, '')), ''), baseline_version_id = p_baseline_version_id,
      title = btrim(p_title), kind = p_kind, description = btrim(p_description), impact_jsonb = coalesce(p_impact, '[]'::jsonb),
      status = p_status, amount = (totals ->> 'amount')::numeric, currency = totals ->> 'currency', schedule_delta_days = (totals ->> 'schedule_delta_days')::numeric, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  calc := public.pmo_change_authority_eval(nid);
  UPDATE public.pmo_change_requests SET authority_route = calc ->> 'route', authority_calc = calc WHERE id = nid;
  IF p_status IN ('submitted', 'under_review') AND calc ->> 'route' = 'steering' THEN
    PERFORM public.pmo_change_steering_open(nid, p_reason);
  END IF;
  after := public.pmo_change_request_json(nid, public.app_actor()) || jsonb_build_object('authority', calc, 'can_execute', false);
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_change_create' ELSE 'pmo_change_update' END, 'change_request', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- Decide restated: CCB membership (chair/member) required, authority
-- re-evaluated at approve; over-L2 approval needs the steering decision.
CREATE OR REPLACE FUNCTION public.pmo_change_decide(p_change uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; missing boolean; calc jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_ccb_members m
                  WHERE m.board_id = c.board_id AND m.user_id = public.app_actor()
                    AND m.role IN ('chair', 'member')) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Only a chair/member of this change control board may decide; admin.settings alone is not a CCB seat.'));
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject', 'hold', 'kill') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'invalid', 'approve, reject, hold or kill.'))));
  END IF;
  IF c.status NOT IN ('submitted', 'under_review') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only a submitted change can be decided.'))));
  END IF;
  calc := public.pmo_change_authority_eval(p_change);
  UPDATE public.pmo_change_requests SET authority_route = calc ->> 'route', authority_calc = calc WHERE id = p_change;
  IF p_decision = 'approve' AND calc ->> 'route' = 'steering'
     AND NOT EXISTS (SELECT 1 FROM public.steering_decisions d
                      JOIN public.steering_submissions s ON s.id = d.submission_id
                     WHERE s.change_id = p_change AND d.status = 'active'
                       AND d.outcome IN ('approved', 'approved_with_conditions')) THEN
    PERFORM public.pmo_change_steering_open(p_change, p_reason);
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/authority', 'steering_required',
      'This change exceeds the L2 limit; the linked steering submission must approve first.'))));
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
  RETURN public.pmo_change_request_json(p_change, public.app_actor()) || jsonb_build_object('authority', calc, 'can_execute', false);
END $$;

-- Enforce restated: project/gate bound to the change record, latest
-- decision only, CCB seat required.
CREATE OR REPLACE FUNCTION public.pmo_gate_enforce(p_project uuid, p_gate_code text, p_decision text, p_change_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; latest text; new_status text; enforced boolean; basis text;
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
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Only a chair/member of this change control board may enforce its decision.'));
  END IF;
  IF NOT (c.project_id = p_project OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(coalesce(c.impact_jsonb, '[]'::jsonb)) i
       WHERE i ->> 'project_id' = p_project::text)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'mismatch',
      'This change does not belong to that project; enforcement is bound to the change record.'))));
  END IF;
  IF c.gate_code IS NOT NULL AND p_gate_code IS DISTINCT FROM c.gate_code THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/gate_code', 'mismatch',
      'The gate does not match the change record.'))));
  END IF;
  SELECT d.decision INTO latest FROM public.pmo_change_decisions d
   WHERE d.change_id = p_change_id ORDER BY d.decided_at DESC, d.id DESC LIMIT 1;
  IF coalesce((public.pmo_feature_setting('change_control.require_ccb_decision')::text)::boolean, true)
     AND latest IS DISTINCT FROM p_decision THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'required', 'The latest CCB decision for this change is not this enforcement.'))));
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
    'change_id', p_change_id, 'can_execute', false);
END $$;

-- Refreeze restated draft-only: approved baseline stays approved until
-- a human approves the draft through the baseline door.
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
  IF c.status <> 'approved' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an approved change re-freezes the baseline.'))));
  END IF;
  IF c.baseline_version_id IS NOT NULL AND c.baseline_version_id IS DISTINCT FROM p_baseline_version THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/baseline_version_id', 'mismatch', 'This change answers a different baseline version.'))));
  END IF;
  SELECT id INTO nid FROM public.baseline_versions WHERE change_id = p_change_id AND status = 'draft' LIMIT 1;
  IF nid IS NULL THEN
    LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;
    SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
    INSERT INTO public.baseline_versions (version, label, status, project_id, change_id, source_baseline_version_id, approved_by)
    VALUES (nver, 'Re-frozen draft after change ' || c.code, 'draft', bv.project_id, p_change_id, p_baseline_version, NULL) RETURNING id INTO nid;
    INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
    SELECT nid, site_id, region_id, milestone_code,
           baseline_date + coalesce(c.schedule_delta_days, 0)::int,
           planned_start + coalesce(c.schedule_delta_days, 0)::int
      FROM public.baseline_entries WHERE version_id = p_baseline_version;
    UPDATE public.pmo_change_requests SET baseline_draft_id = nid WHERE id = p_change_id;
  ELSE
    SELECT version INTO nver FROM public.baseline_versions WHERE id = nid;
  END IF;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (c.portfolio_id, p_change_id, 'refrozen', public.app_actor(),
    jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_baseline_version_id', nid, 'new_version', nver));
  PERFORM public.log_audit_write('pmo_baseline_refreeze', 'baseline_version', nid::text, NULL,
    jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_version', nver, 'change_code', c.code), btrim(p_reason));
  RETURN jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_baseline_version_id', nid,
    'new_version', nver, 'status', 'draft', 'change_id', p_change_id, 'can_execute', false);
END $$;

-- Steering baseline effect restated draft-only, reusing the linked change.
CREATE OR REPLACE FUNCTION public.steering_deliver_baseline_effect(p_effect public.steering_effects,
    p_submission public.steering_submissions, p_cfg jsonb, p_actor uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cr uuid; code text; prev uuid; draft uuid; loop_out jsonb;
BEGIN
  IF p_effect.result ? 'change_request_id' AND p_effect.result ? 'new_baseline_version_id' THEN
    RETURN p_effect.result;
  END IF;
  IF to_regclass('public.pmo_change_requests') IS NULL OR to_regclass('public.baseline_versions') IS NULL THEN
    RAISE EXCEPTION 'baseline/CCB owner tables missing';
  END IF;
  cr := p_submission.change_id;
  IF cr IS NULL THEN
    SELECT id INTO cr FROM public.pmo_change_requests
     WHERE impact_jsonb @> jsonb_build_array(jsonb_build_object('steering_effect_key', p_effect.effect_key)) LIMIT 1;
  END IF;
  IF cr IS NULL THEN
    IF p_submission.board_id IS NULL OR p_submission.portfolio_id IS NULL THEN
      RAISE EXCEPTION 'baseline_target_missing: board_id and portfolio_id are required for a change decision';
    END IF;
    prev := coalesce(p_submission.baseline_version_id,
      (SELECT id FROM public.baseline_versions WHERE status = 'approved'
        AND project_id IS NOT DISTINCT FROM p_submission.project_id ORDER BY version DESC LIMIT 1));
    IF prev IS NULL THEN RAISE EXCEPTION 'baseline_target_missing: no approved baseline to preserve'; END IF;
    code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (code, board_id, portfolio_id, project_id, gate_code,
        baseline_version_id, title, kind, description, impact_jsonb, status, requested_by, decided_by, decided_at,
        amount, currency, schedule_delta_days, steering_submission_id)
    VALUES (code, p_submission.board_id, p_submission.portfolio_id, p_submission.project_id,
      p_submission.gate_ref, prev, left(p_submission.title, 300),
      CASE WHEN p_submission.schedule_delta_days IS NOT NULL THEN 'schedule' ELSE 'other' END,
      left(coalesce(nullif(p_submission.summary,''), p_submission.title), 2000),
      jsonb_build_array(jsonb_build_object('steering_effect_key', p_effect.effect_key,
        'steering_decision_id', p_effect.decision_id, 'steering_submission_id', p_submission.id,
        'site_id', p_submission.site_id, 'milestone_code', p_submission.milestone_code,
        'previous_date', p_submission.previous_baseline_date,
        'proposed_date', p_submission.proposed_baseline_date,
        'schedule_delta_days', p_submission.schedule_delta_days,
        'cost_delta', p_submission.amount, 'currency', p_submission.currency)),
      'approved', p_submission.presenter_id, p_actor, now(),
      p_submission.amount, p_submission.currency, p_submission.schedule_delta_days, p_submission.id)
    RETURNING id INTO cr;
    UPDATE public.steering_submissions SET change_id = cr WHERE id = p_submission.id;
    INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
    VALUES (cr, 'approve', p_actor, 'Steering committee decision ' || p_effect.decision_id::text);
  END IF;
  SELECT code, baseline_version_id INTO code, prev FROM public.pmo_change_requests WHERE id = cr;
  loop_out := public.pmo_change_approved_loop(cr);
  draft := (loop_out ->> 'baseline_draft_id')::uuid;
  UPDATE public.steering_submissions SET new_baseline_version_id = draft,
    previous_baseline_ref = coalesce(previous_baseline_ref, prev::text),
    change_request_ref = coalesce(change_request_ref, code), updated_at = now()
   WHERE id = p_submission.id;
  RETURN jsonb_build_object('change_request_id', cr, 'change_code', code,
    'previous_baseline_version_id', prev, 'new_baseline_version_id', draft,
    'new_baseline_status', 'draft', 'can_execute', false);
END $$;

-- What-If belonging: approved is not enough; the change/steering decision
-- must belong to the scenario's project/site (or to each other).
DROP FUNCTION IF EXISTS public.what_if_governance_ok(uuid, uuid);
CREATE OR REPLACE FUNCTION public.what_if_governance_ok(
  p_change uuid, p_steering uuid, p_scenario uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE; scen_project uuid;
  c_status text; c_project uuid; c_impact jsonb;
  d_outcome text; s_project uuid; s_site uuid; s_change uuid;
BEGIN
  IF p_scenario IS NOT NULL THEN
    SELECT * INTO sc FROM public.what_if_scenarios WHERE id = p_scenario;
    scen_project := coalesce(sc.project_id,
      (SELECT project_id FROM public.sites WHERE id = sc.site_id));
  END IF;
  IF p_change IS NOT NULL THEN
    IF to_regclass('public.pmo_change_requests') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'change_control (pmo_change_requests) is not installed.'));
    END IF;
    EXECUTE 'SELECT status, project_id, impact_jsonb FROM public.pmo_change_requests WHERE id = $1'
      INTO c_status, c_project, c_impact USING p_change;
    IF c_status IS NULL OR c_status NOT IN ('approved', 'implemented') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked change_control request is not approved.'));
    END IF;
    IF p_scenario IS NOT NULL AND NOT (
        (scen_project IS NOT NULL AND c_project = scen_project)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(c_impact, '[]'::jsonb)) i
                    WHERE (scen_project IS NOT NULL AND i ->> 'project_id' = scen_project::text)
                       OR i ->> 'site_id' = sc.site_id::text)) THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked change_control request does not belong to this scenario project/site.'));
    END IF;
  END IF;
  IF p_steering IS NOT NULL THEN
    IF to_regclass('public.steering_decisions') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'steering_decisions is not installed.'));
    END IF;
    EXECUTE 'SELECT d.outcome, s.project_id, s.site_id, s.change_id
               FROM public.steering_decisions d
               JOIN public.steering_submissions s ON s.id = d.submission_id
              WHERE d.id = $1 AND d.status = ''active'''
      INTO d_outcome, s_project, s_site, s_change USING p_steering;
    IF d_outcome IS NULL OR d_outcome NOT IN ('approved', 'approved_with_conditions') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked steering_decisions record is not an approval.'));
    END IF;
    IF p_scenario IS NOT NULL AND NOT (
        (scen_project IS NOT NULL AND s_project = scen_project)
        OR s_site = sc.site_id
        OR (p_change IS NOT NULL AND s_change = p_change)) THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked steering decision does not belong to this scenario project/site.'));
    END IF;
  END IF;
END $$;
-- Patch the three callers to pass the scenario (asserted, never silent).
DO $$
DECLARE f text; def text;
BEGIN
  FOREACH f IN ARRAY ARRAY['what_if_scenario_governance(uuid,uuid,uuid,text)',
                           'what_if_scenario_decide(uuid,text,text)',
                           'what_if_scenario_apply(uuid,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('what_if_governance_ok(p_change, p_steering)' IN def) > 0 THEN
      EXECUTE replace(def, 'what_if_governance_ok(p_change, p_steering)',
                           'what_if_governance_ok(p_change, p_steering, p_id)');
    ELSIF position('what_if_governance_ok(sc.change_request_id, sc.steering_decision_id)' IN def) > 0 THEN
      EXECUTE replace(def, 'what_if_governance_ok(sc.change_request_id, sc.steering_decision_id)',
                           'what_if_governance_ok(sc.change_request_id, sc.steering_decision_id, sc.id)');
    ELSIF position('what_if_governance_ok(' IN def) > 0
          AND position(', sc.id)' IN def) = 0 AND position(', p_id)' IN def) = 0 THEN
      RAISE EXCEPTION 'what-if governance caller % was not patched', f;
    END IF;
  END LOOP;
END $$;

-- Dead links (1155): delete the dead, build the NCR links on quality/ncr.
DO $$ BEGIN
  IF to_regclass('public.register_links') IS NOT NULL THEN
    DELETE FROM public.register_links
     WHERE target_register IN ('ncr_capa', 'stakeholder_directory')
        OR register_key IN ('site_leases', 'om_tickets', 'material_reconciliation');
  END IF;
  IF to_regclass('public.register_fields') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'lessons_learned') THEN
    INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
    VALUES ('lessons_learned', 'ncr_record_id', 'NCR Record', 'سجل عدم المطابقة', 'text', false, false, false, NULL, false, 'Links', 110)
    ON CONFLICT (register_key, code) DO NOTHING;
  END IF;
  IF to_regclass('public.register_links') IS NOT NULL THEN
    INSERT INTO public.register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
    SELECT v.register_key, 'ncr_record_id', 'quality', 'ncr', v.same_site, ARRAY['ncr_status'], false, v.sort_order
      FROM (VALUES ('hse_indicators', true, 503), ('lessons_learned', false, 541)) AS v(register_key, same_site, sort_order)
     WHERE EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = v.register_key AND f.code = 'ncr_record_id')
       AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'quality')
       AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = 'quality' AND f.code = 'ncr_status')
    ON CONFLICT (register_key, field_code) DO UPDATE
      SET target_register = EXCLUDED.target_register,
          target_record_type = EXCLUDED.target_record_type,
          label_fields = EXCLUDED.label_fields;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_change_impact_totals(jsonb)', 'pmo_change_authority_eval(uuid)',
                           'pmo_change_steering_open(uuid,text)', 'pmo_change_approved_loop(uuid)',
                           'pmo_change_approved_trg()', 'pmo_change_steering_decision_trg()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_change_authority_eval(uuid) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.what_if_governance_ok(uuid,uuid,uuid) TO pmis_app';
  END IF;
END $$;
