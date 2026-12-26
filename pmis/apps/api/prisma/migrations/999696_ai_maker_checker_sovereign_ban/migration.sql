-- 999696_ai_maker_checker_sovereign_ban: item 37, forward migration inside
-- #4416. The applied 2020_ai_write.sql / 9661_ai_write_governance.sql are
-- NOT edited; this migration redefines their doors in place.
--
-- Before this migration maker-checker was scope-based only
-- (maker_checker_scopes, default status_moves/documents) and the sensitive
-- classification in the API only added reasons: a sensitive draft_records
-- proposal (invoice, custody, contract, asset, operational state) could be
-- settled by the asker alone, and nothing hard-banned an AI proposal that
-- writes into a PAC/FAC/custody/retention register.
--
-- Item 37, hard rules, no setting relaxes either:
--   * Sensitive write (Asset / Custody / Contract / Financial /
--     Operational State target, status move, document, or sensitive field)
--     requires a second, independent approver: ai_write_second by a
--     different ai.write holder before ai_write_decide may approve, even
--     when second_approver is off and the scope is not listed in
--     maker_checker_scopes. Low-risk drafts keep normal single review.
--   * Hard AI ban: proposing PAC/FAC issuance, custody transfer or
--     retention release is refused at propose time and again at decide
--     time (a row stored before this migration cannot be approved).
--     Commenting on such a register only mentions it and stays allowed,
--     under maker-checker. can_execute stays false throughout.
-- The API twin is classifyProposal in ai-hitl-policy.ts; this door is the
-- enforcement of record, so bypassing the API layer changes nothing.
-- No new table, no new setting key: a hard rule is not a switch.
-- Mirror: apps/api/prisma/migrations/999696_ai_maker_checker_sovereign_ban/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Pure classification of one closed proposal. Reasons name the axis that
-- fired and never echo field values.
CREATE OR REPLACE FUNCTION public.ai_write_sensitive(p_scope text, p_kind text, p_target jsonb, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  reg text := coalesce(p_payload ->> 'register_key', p_target ->> 'register_key', '');
  reasons text[] := '{}';
  ban text[] := '{}';
  field text;
BEGIN
  -- Hard ban: sovereign register write (comments only mention) or a
  -- sovereign action field in the proposed body, any scope.
  IF reg <> '' AND p_scope <> 'comments' AND coalesce(p_kind, '') <> 'comment_record'
     AND reg ~* '(^|[._-])(pac|fac|custody|retention|handover)([._-]|$)|custody_transfer|retention_release|handover_batch' THEN
    ban := ban || 'sovereign_register';
  END IF;
  IF jsonb_typeof(p_payload -> 'body') = 'object' THEN
    FOR field IN SELECT jsonb_object_keys(p_payload -> 'body') LOOP
      IF field ~* '(^|[._-])(pac|fac)([._-]|$)|pac_(issue|issued|date|status)|fac_(issue|issued|date|status)|custody_(transfer|owner|handover)|retention_(release|released|amount)|contract_owner|operational_custody' THEN
        ban := ban || ('sovereign_field:' || left(field, 60));
      END IF;
      IF field ~* '(amount|price|cost|budget|salary|wage|payment|invoice|bank|iban|account_no|tax|discount|total|balance|password|secret|token|api_?key|private_?key|credential|national|passport|identity|phone|mobile|email|address|birth|medical|health|compensation|retention|custody|asset|serial)' THEN
        reasons := reasons || ('sensitive_field:' || left(field, 60));
      END IF;
    END LOOP;
  END IF;
  IF p_scope = 'status_moves' OR p_kind IN ('record_transition', 'task_transition') THEN
    reasons := reasons || 'status_move';
  END IF;
  IF p_scope = 'documents' OR p_kind = 'task_document' THEN
    reasons := reasons || 'document_attachment';
  END IF;
  IF reg <> '' THEN
    IF reg ~* '(asset|warehouse|serial|inventory|spare)' THEN reasons := reasons || 'sensitive_asset'; END IF;
    IF reg ~* '(custody|handover)' THEN reasons := reasons || 'sensitive_custody'; END IF;
    IF reg ~* '(contract|procurement|purchase|tender|bid|vendor|supplier)' THEN reasons := reasons || 'sensitive_contract'; END IF;
    IF reg ~* '(invoice|payment|financial|finance|budget|salary|payroll|bank|retention|billing)' THEN reasons := reasons || 'sensitive_financial'; END IF;
    IF reg ~* '(operational|operations|maintenance|ticket|incident|outage|sla|noc|permit|work_order)' THEN reasons := reasons || 'sensitive_operational'; END IF;
  END IF;
  IF coalesce(p_payload ->> 'text', '') ~* '\m(password|secret|token|api[_ -]?key|private[_ -]?key|iban|bank account|salary)\M' THEN
    reasons := reasons || 'sensitive_text';
  END IF;
  RETURN jsonb_build_object(
    'sensitive', cardinality(reasons) > 0,
    'reasons', to_jsonb(reasons),
    'maker_checker_required', cardinality(reasons) > 0,
    'hard_banned', cardinality(ban) > 0,
    'ban_reasons', to_jsonb(ban));
END $$;

-- Propose (9661 door, unchanged allowlists) + hard-ban refusal before insert.
CREATE OR REPLACE FUNCTION public.ai_write_propose(p_client_id text, p_scope text, p_kind text, p_target jsonb, p_payload jsonb, p_dry jsonb, p_instruction text, p_provider text, p_model text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); g jsonb; r public.ai_write_requests%ROWTYPE; scfg jsonb; verdict jsonb;
BEGIN
  -- grant-gate: the caller gate. ai_write_gate() checks the signed-in actor, the AI write switch and the caller's right for the scope before any row is written; the row is owned by app_actor().
  g := public.ai_write_gate(p_scope, true);
  verdict := public.ai_write_sensitive(p_scope, p_kind, coalesce(p_target, '{}'::jsonb), coalesce(p_payload, '{}'::jsonb));
  IF (verdict ->> 'hard_banned')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI may not propose PAC/FAC issuance, custody transfer or retention release. A person does that through its own door.'));
  END IF;
  scfg := public.ai_write_cfg() -> 'scopes' -> p_scope;
  IF p_provider IS NULL OR jsonb_array_length(coalesce(scfg -> 'providers', '[]'::jsonb)) = 0 OR NOT (scfg -> 'providers' ? p_provider) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope allows no such provider (governance allowlist).'));
  END IF;
  IF p_model IS NULL OR jsonb_array_length(coalesce(scfg -> 'models', '[]'::jsonb)) = 0 OR NOT (scfg -> 'models' ? p_model) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope allows no such model (governance allowlist).'));
  END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE user_id = a AND client_id = p_client_id;
  IF NOT FOUND THEN
    INSERT INTO public.ai_write_requests (user_id, client_id, scope, kind, target, payload, dry_run, instruction, approval_required, provider, model)
    VALUES (a, p_client_id, p_scope, p_kind, coalesce(p_target, '{}'::jsonb), coalesce(p_payload, '{}'::jsonb), coalesce(p_dry, '{}'::jsonb),
            CASE WHEN (public.ai_cfg() ->> 'keep_text')::boolean THEN left(p_instruction, 4000) END, (g ->> 'approval_required')::boolean, p_provider, left(p_model, 120))
    RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_write_proposed', 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind, 'target', r.target, 'approval_required', r.approval_required, 'sensitive', verdict -> 'sensitive', 'maker_checker_required', verdict -> 'maker_checker_required'), 'AI write proposal');
  END IF;
  RETURN to_jsonb(r) - 'user_id'
    || jsonb_build_object('sensitive', verdict -> 'sensitive', 'maker_checker_required', verdict -> 'maker_checker_required');
END $$;

-- Decide (2020 door) + hard ban and mandatory independent checker for
-- sensitive writes, re-classified on the stored payload at settle time.
CREATE OR REPLACE FUNCTION public.ai_write_decide(p_id uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE; verdict jsonb;
BEGIN
  -- grant-gate: owner decision. app_actor() must be signed in and the request row is read only where user_id is that actor.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id AND user_id = a FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status <> 'proposed' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal is already settled.')); END IF;
  IF coalesce((public.ai_write_cfg() ->> 'require_reason')::boolean, false) AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wfe_err1('/reason', 'invalid', 'A reason of at least 3 characters is required for this decision.');
  END IF;
  IF p_approve THEN
    PERFORM public.ai_write_gate(r.scope, false);
    verdict := public.ai_write_sensitive(r.scope, r.kind, r.target, r.payload);
    IF (verdict ->> 'hard_banned')::boolean THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI may not propose PAC/FAC issuance, custody transfer or retention release. Reject this proposal.'));
    END IF;
    IF ((public.ai_write_cfg() ->> 'second_approver')::boolean
        OR coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb) ? r.scope
        OR (verdict ->> 'maker_checker_required')::boolean)
       AND (r.second_by IS NULL OR r.second_by = r.user_id) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Maker-checker: a second, independent person with the ai.write right must approve this first.'));
    END IF;
    IF r.created_at < now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24)) THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal has expired. Ask again.')); END IF;
  END IF;
  UPDATE public.ai_write_requests SET status = CASE WHEN p_approve THEN 'running' ELSE 'rejected' END, decided_by = a, decided_at = clock_timestamp(),
         decision_reason = left(btrim(p_reason), 1000), finished_at = CASE WHEN p_approve THEN NULL ELSE clock_timestamp() END WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write(CASE WHEN p_approve THEN 'ai_write_approved' ELSE 'ai_write_rejected' END, 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind, 'second_by', r.second_by), coalesce(nullif(btrim(p_reason), ''), 'AI write decision'));
  RETURN to_jsonb(r) - 'user_id';
END $$;

-- Second approval (2020 door): also open for every sensitive proposal,
-- whatever the switches say; never the asker, never runs anything itself.
CREATE OR REPLACE FUNCTION public.ai_write_second(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE; verdict jsonb;
BEGIN
  -- grant-gate: second approver. app_actor() must be signed in, the actor must not be the requester, and ai_write_gate() checks the AI write right for the scope.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.user_id = a THEN PERFORM public.wf_err('not_found'); END IF;
  verdict := public.ai_write_sensitive(r.scope, r.kind, r.target, r.payload);
  IF (verdict ->> 'hard_banned')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI may not propose PAC/FAC issuance, custody transfer or retention release. Reject this proposal.'));
  END IF;
  IF NOT (public.ai_write_cfg() ->> 'second_approver')::boolean
     AND NOT (coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb) ? r.scope)
     AND NOT (verdict ->> 'maker_checker_required')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A second approval is not switched on for this scope.'));
  END IF;
  IF r.status <> 'proposed' OR r.second_by IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal is already settled or already has a second approval.')); END IF;
  IF r.created_at < now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24)) THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal has expired.')); END IF;
  PERFORM public.ai_write_gate(r.scope, false);
  UPDATE public.ai_write_requests SET second_by = a, second_at = clock_timestamp(), second_reason = left(btrim(p_reason), 1000) WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_write_second_approved', 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind, 'sensitive', verdict -> 'sensitive'), coalesce(nullif(btrim(p_reason), ''), 'AI write second approval'));
  RETURN to_jsonb(r) - 'user_id';
END $$;

-- List (2020 door): pending-for-checker includes sensitive proposals even
-- with both switches off, and every row carries its classification so the
-- screen can show why a checker is needed.
CREATE OR REPLACE FUNCTION public.ai_write_list(p_all boolean DEFAULT false, p_pending boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); allv boolean; pend boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  allv := p_all AND public.app_actor_is_admin('ai', 'edit');
  pend := p_pending AND public.app_has_permission(public.app_actor(), 'ai', 'create');
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
    SELECT q.id, q.scope, q.kind, q.target, q.payload, q.dry_run, q.status, q.approval_required, q.error_code, q.result, q.created_at, q.decided_at, q.finished_at,
           q.provider, q.model, CASE WHEN allv THEN public.wfe_user_ref(q.user_id) ELSE NULL END AS requested_by, q.user_id = a AS mine, q.second_by IS NOT NULL AS second_approved,
           (public.ai_write_sensitive(q.scope, q.kind, q.target, q.payload) ->> 'sensitive')::boolean AS sensitive,
           (public.ai_write_sensitive(q.scope, q.kind, q.target, q.payload) ->> 'maker_checker_required')::boolean AS maker_checker_required
      FROM public.ai_write_requests q
     WHERE CASE WHEN pend THEN q.status = 'proposed' AND q.second_by IS NULL AND q.user_id <> a AND q.created_at >= now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24)) AND ((public.ai_write_cfg() ->> 'second_approver')::boolean OR coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '[]'::jsonb) ? q.scope OR (public.ai_write_sensitive(q.scope, q.kind, q.target, q.payload) ->> 'maker_checker_required')::boolean) ELSE allv OR q.user_id = a END
     ORDER BY q.created_at DESC LIMIT 100) x), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_write_sensitive(text,text,jsonb,jsonb)',
                           'ai_write_propose(text,text,text,jsonb,jsonb,jsonb,text,text,text)',
                           'ai_write_decide(uuid,boolean,text)', 'ai_write_second(uuid,text)',
                           'ai_write_list(boolean,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'ai_maker_checker_sovereign_ban_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999696, 'item', 37,
                           'doors', jsonb_build_array('ai_write_sensitive', 'ai_write_propose', 'ai_write_decide', 'ai_write_second', 'ai_write_list')),
        'Migration 999696: item 37 independent maker-checker for sensitive AI writes and hard AI ban on PAC/FAC issuance, custody transfer and retention release. No setting relaxes either; can_execute stays false.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'ai_maker_checker_sovereign_ban_applied');
