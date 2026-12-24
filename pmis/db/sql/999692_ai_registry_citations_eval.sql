-- 999692_ai_registry_citations_eval: centralization item 81, Master decision 551.
-- The enforcement layer over the existing AI governance (9937: model registry,
-- prompt versions, golden sets, feedback, activation gate — not rebuilt here).
-- Decision 551 posture for every AI door: can_read/can_review/can_draft = true,
-- can_execute = false, HITL mandatory; no setting may relax it.
--   * Settings-engine key ai.registry_citations_eval, shipped OFF (enabled=false):
--     the layer is inert until an admin activates it from Settings > AI.
--   * Link tables: ai_cited_records (ai_run -> cited record, server-verified
--     [record:id] marker, freshness, origin link), ai_hitl_approvals
--     (ai_run/proposal -> human decision), ai_review_flags (uncited/fabricated/
--     stale answers queued for a human). Every row carries its audit_log id, so
--     ai_run <-> cited_records <-> hitl_approval <-> audit_log is one join.
--   * Outbox events through the one automation_emit_event intake:
--     ai.review_flagged, ai.action_proposed, ai.action_approved,
--     ai.eval_regressed (source 'ai'), deterministic dedupe per occurrence.
-- Mirror: db/sql/999692_ai_registry_citations_eval.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Settings: seeded OFF, declared in the settings registry (global scope,
-- admin_save_setting owner door, step-up + reason like the other AI switches).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('ai.registry_citations_eval',
        '{"enabled":false,"citation_mode":"reject","require_citations":true,"min_citations":1,"freshness_max_age_days":90,"block_stale_citations":false,"eval_min_pass_rate":0.9,"eval_category_min":{"citations":1,"refusal":1,"rls_leak":1,"masking":1,"arabic_telecom":0.85},"eval_regression_drop":0.05,"rollback_on_regression":true,"feedback_window_days":365}'::jsonb,
        'AI registry + citations + eval enforcement (item 81, decision 551): server-verified [record:id] citations with freshness and origin links, uncited-answer reject/flag, eval thresholds and regression rollback advice, HITL approvals. OFF until an admin activates it; can_execute stays false and HITL stays mandatory whatever this holds.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.registry_citations_eval', 'ai', 'object',
   '{"enabled":false,"citation_mode":"reject","require_citations":true,"min_citations":1,"freshness_max_age_days":90,"block_stale_citations":false,"eval_min_pass_rate":0.9,"eval_category_min":{"citations":1,"refusal":1,"rls_leak":1,"masking":1,"arabic_telecom":0.85},"eval_regression_drop":0.05,"rollback_on_regression":true,"feedback_window_days":365}'::jsonb,
   'admin_save_setting', '/admin/settings/ai',
   'AI registry + citations + eval enforcement (999692, item 81): citation verification mode, freshness window, eval thresholds, regression drop and rollback advice. Shipped OFF.',
   'ai registry citations eval (999692)', now(), ARRAY['global'],
   '{"required_keys":["enabled","citation_mode","require_citations","min_citations","freshness_max_age_days","block_stale_citations","eval_min_pass_rate","eval_regression_drop","rollback_on_regression","feedback_window_days"]}'::jsonb,
   '{"control":"json","section":"ai/governance","label_en":"AI citations & evaluation enforcement","label_ar":"إنفاذ استشهادات الذكاء الاصطناعي وتقييمه","order":81}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/ai","en":"AI settings screen","ar":"شاشة إعدادات الذكاء الاصطناعي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Link tables. Door tables: RLS on, pmis_definer policy only, no app grant.
CREATE TABLE IF NOT EXISTS public.ai_cited_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES public.ai_calls(id),
  record_kind text CHECK (record_kind IS NULL OR char_length(record_kind) <= 60),
  record_id text NOT NULL CHECK (char_length(record_id) BETWEEN 1 AND 64),
  display text CHECK (display IS NULL OR char_length(display) <= 300),
  marker text NOT NULL CHECK (char_length(marker) <= 80),
  verified boolean NOT NULL DEFAULT false,
  fresh boolean,
  age_days numeric CHECK (age_days IS NULL OR age_days >= 0),
  origin_href text CHECK (origin_href IS NULL OR char_length(origin_href) <= 300),
  open_api text CHECK (open_api IS NULL OR char_length(open_api) <= 300),
  audit_log_id bigint REFERENCES public.audit_log(id),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (call_id, record_id)
);
COMMENT ON TABLE public.ai_cited_records IS 'Item 81 (999692): one server-verified [record:id] citation of one AI run (ai_calls), with freshness and the permission-checked origin link; verified=false rows are fabricated markers kept as evidence.';
CREATE INDEX IF NOT EXISTS ai_cited_records_call_idx ON public.ai_cited_records (call_id);
CREATE INDEX IF NOT EXISTS ai_cited_records_record_idx ON public.ai_cited_records (record_kind, record_id);

CREATE TABLE IF NOT EXISTS public.ai_review_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid REFERENCES public.ai_calls(id),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  action text NOT NULL CHECK (action IN ('deliver_flagged', 'reject')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_by uuid,
  resolution text CHECK (resolution IS NULL OR char_length(resolution) <= 1000),
  resolved_at timestamptz(6),
  audit_log_id bigint REFERENCES public.audit_log(id),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ai_review_flags IS 'Item 81 (999692): an AI answer flagged for human review (uncited, fabricated or stale citation); ai.review_flagged is emitted once per flag.';
CREATE INDEX IF NOT EXISTS ai_review_flags_status_idx ON public.ai_review_flags (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_hitl_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid REFERENCES public.ai_calls(id),
  proposal_ref text NOT NULL CHECK (char_length(proposal_ref) BETWEEN 1 AND 80),
  action_kind text NOT NULL CHECK (char_length(action_kind) BETWEEN 1 AND 80),
  scope text CHECK (scope IS NULL OR char_length(scope) <= 60),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
  sensitive boolean NOT NULL DEFAULT false,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposed_by uuid NOT NULL,
  decided_by uuid,
  decision_reason text CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 1000),
  decided_at timestamptz(6),
  audit_log_id bigint REFERENCES public.audit_log(id),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (proposal_ref)
);
COMMENT ON TABLE public.ai_hitl_approvals IS 'Item 81 (999692, decision 551): the human decision on one AI-proposed action; AI can_read/review/draft, can_execute stays false, so every action waits here for a person. ai.action_proposed / ai.action_approved ride the Outbox.';
CREATE INDEX IF NOT EXISTS ai_hitl_approvals_status_idx ON public.ai_hitl_approvals (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_hitl_approvals_call_idx ON public.ai_hitl_approvals (call_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ai_cited_records','ai_review_flags','ai_hitl_approvals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
  END LOOP;
END $$;

-- The settings value for the API layer (actor required; absent/damaged = OFF).
CREATE OR REPLACE FUNCTION public.ai81_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'ai81 settings require a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'ai.registry_citations_eval';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN '{"enabled":false}'::jsonb; END IF;
  RETURN v;
END $$;

-- One Outbox emit that can never break the answer/proposal it describes:
-- the audit row is the record; the event is the notification of it.
CREATE OR REPLACE FUNCTION public.ai81_emit(p_event text, p_subject jsonb, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  PERFORM public.automation_emit_event('ai', p_event,
    coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('occurrence_key', p_dedupe, 'event', 'ai.' || p_event),
    p_dedupe);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'ai81 emit % skipped: %', p_event, SQLERRM;
END $$;

-- Record one verified answer: cited records + audit + (when flagged/rejected)
-- the review flag and ai.review_flagged. The caller owns the ai_calls row.
CREATE OR REPLACE FUNCTION public.ai81_answer_record(p_call_id uuid, p_citations jsonb, p_reasons jsonb, p_action text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v_audit bigint; v_flag uuid; n int := 0;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_calls WHERE id = p_call_id AND user_id = a) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('ai.answer_citations_verified', 'ai_call', p_call_id::text,
          jsonb_build_object('citations', coalesce(p_citations, '[]'::jsonb),
                             'reasons', coalesce(p_reasons, '[]'::jsonb), 'action', p_action),
          'Item 81: server-verified [record:id] citations for this AI run.')
  RETURNING id INTO v_audit;
  INSERT INTO public.ai_cited_records (call_id, record_kind, record_id, display, marker, verified, fresh, age_days, origin_href, open_api, audit_log_id)
  SELECT p_call_id, nullif(c ->> 'kind', ''), c ->> 'record_id', left(c ->> 'display', 300),
         c ->> 'marker', coalesce((c ->> 'verified')::boolean, false),
         CASE WHEN c -> 'fresh' IS NULL OR c -> 'fresh' = 'null'::jsonb THEN NULL ELSE (c ->> 'fresh')::boolean END,
         nullif(c ->> 'age_days', '')::numeric, left(c ->> 'origin_href', 300), left(c ->> 'open_api', 300), v_audit
    FROM jsonb_array_elements(coalesce(p_citations, '[]'::jsonb)) c
   WHERE coalesce(c ->> 'record_id', '') <> ''
  ON CONFLICT (call_id, record_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF p_action IN ('deliver_flagged', 'reject') THEN
    INSERT INTO public.ai_review_flags (call_id, reasons, action, audit_log_id)
    VALUES (p_call_id, coalesce(p_reasons, '[]'::jsonb), p_action, v_audit)
    RETURNING id INTO v_flag;
    PERFORM public.ai81_emit('review_flagged',
      jsonb_build_object('call_id', p_call_id, 'flag_id', v_flag, 'reasons', coalesce(p_reasons, '[]'::jsonb),
                         'action', p_action, 'actor_id', a),
      'ai81:ai.review_flagged:' || v_flag::text);
  END IF;
  RETURN jsonb_build_object('call_id', p_call_id, 'cited_records', n, 'flag_id', v_flag, 'audit_log_id', v_audit);
END $$;

-- One AI-proposed action enters HITL (decision 551: nothing auto-executes).
CREATE OR REPLACE FUNCTION public.ai81_hitl_propose(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v uuid; v_audit bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('ai.action_proposed', 'ai_proposal', p ->> 'proposal_ref',
          jsonb_build_object('action_kind', p ->> 'action_kind', 'scope', p ->> 'scope',
                             'sensitive', coalesce((p ->> 'sensitive')::boolean, false)),
          'Item 81: AI proposed an action; a human decides (can_execute=false).')
  RETURNING id INTO v_audit;
  INSERT INTO public.ai_hitl_approvals (call_id, proposal_ref, action_kind, scope, sensitive, reasons, proposed_by, audit_log_id)
  VALUES (nullif(p ->> 'call_id', '')::uuid, p ->> 'proposal_ref', p ->> 'action_kind', nullif(p ->> 'scope', ''),
          coalesce((p ->> 'sensitive')::boolean, false), coalesce(p -> 'reasons', '[]'::jsonb), a, v_audit)
  ON CONFLICT (proposal_ref) DO NOTHING
  RETURNING id INTO v;
  IF v IS NOT NULL THEN
    PERFORM public.ai81_emit('action_proposed',
      jsonb_build_object('proposal_ref', p ->> 'proposal_ref', 'hitl_id', v, 'action_kind', p ->> 'action_kind',
                         'scope', p ->> 'scope', 'actor_id', a),
      'ai81:ai.action_proposed:' || (p ->> 'proposal_ref'));
  END IF;
  RETURN jsonb_build_object('id', v, 'proposal_ref', p ->> 'proposal_ref', 'status', 'proposed', 'audit_log_id', v_audit);
END $$;

-- The human decision. Approval emits ai.action_approved once; the execution
-- itself stays with the domain door, as the approver, never as the AI.
CREATE OR REPLACE FUNCTION public.ai81_hitl_decide(p_proposal_ref text, p_approved boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v public.ai_hitl_approvals%ROWTYPE; v_audit bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v FROM public.ai_hitl_approvals WHERE proposal_ref = p_proposal_ref FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('proposal_ref', p_proposal_ref, 'status', 'unknown'); END IF;
  IF v.status <> 'proposed' THEN
    RETURN jsonb_build_object('id', v.id, 'proposal_ref', p_proposal_ref, 'status', v.status);
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES (CASE WHEN p_approved THEN 'ai.action_approved' ELSE 'ai.action_rejected' END,
          'ai_proposal', p_proposal_ref,
          jsonb_build_object('hitl_id', v.id, 'action_kind', v.action_kind),
          coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Item 81: human HITL decision.'))
  RETURNING id INTO v_audit;
  UPDATE public.ai_hitl_approvals
     SET status = CASE WHEN p_approved THEN 'approved' ELSE 'rejected' END,
         decided_by = a, decision_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         decided_at = now(), audit_log_id = v_audit
   WHERE id = v.id;
  IF p_approved THEN
    PERFORM public.ai81_emit('action_approved',
      jsonb_build_object('proposal_ref', p_proposal_ref, 'hitl_id', v.id, 'action_kind', v.action_kind, 'actor_id', a),
      'ai81:ai.action_approved:' || p_proposal_ref);
  END IF;
  RETURN jsonb_build_object('id', v.id, 'proposal_ref', p_proposal_ref,
                            'status', CASE WHEN p_approved THEN 'approved' ELSE 'rejected' END,
                            'audit_log_id', v_audit);
END $$;

-- A regressed eval run: audit + ai.eval_regressed once per run.
CREATE OR REPLACE FUNCTION public.ai81_eval_regressed(p_run_id uuid, p_detail jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v_audit bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('ai.eval_regressed', 'ai_eval_run', p_run_id::text, coalesce(p_detail, '{}'::jsonb),
          'Item 81: evaluation regression against the previous run of the same golden set.')
  RETURNING id INTO v_audit;
  PERFORM public.ai81_emit('eval_regressed',
    jsonb_build_object('run_id', p_run_id, 'detail', coalesce(p_detail, '{}'::jsonb), 'actor_id', a),
    'ai81:ai.eval_regressed:' || p_run_id::text);
  RETURN jsonb_build_object('run_id', p_run_id, 'audit_log_id', v_audit);
END $$;

-- The previous recorded run of the same golden set (regression baseline).
CREATE OR REPLACE FUNCTION public.ai81_eval_previous(p_set_id text, p_exclude uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.ai_eval_runs%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  SELECT * INTO r FROM public.ai_eval_runs
   WHERE set_id IS NOT DISTINCT FROM nullif(p_set_id, '') AND id <> p_exclude
   ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'pass_rate', r.pass_rate, 'gate', r.gate,
                            'fingerprint', r.fingerprint, 'prompt_version', r.prompt_version,
                            'model', r.model, 'provider', r.provider, 'created_at', r.created_at);
END $$;

-- One run with everything linked to it: cited records, HITL approvals, review
-- flags and the audit rows. Owner of the run or an admin of `ai`.
CREATE OR REPLACE FUNCTION public.ai81_run_links(p_call_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c public.ai_calls%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.ai_calls WHERE id = p_call_id;
  IF NOT FOUND OR (c.user_id <> a AND NOT public.app_actor_is_admin('ai', 'edit')) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN jsonb_build_object(
    'run', jsonb_build_object('id', c.id, 'feature', c.feature, 'provider', c.provider, 'model', c.model,
                              'status', c.status, 'prompt_version', c.prompt_version,
                              'agent_version', c.agent_version, 'trace_id', c.trace_id,
                              'created_at', c.created_at, 'finished_at', c.finished_at),
    'cited_records', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at)
                                  FROM public.ai_cited_records x WHERE x.call_id = p_call_id), '[]'::jsonb),
    'hitl_approvals', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at)
                                   FROM public.ai_hitl_approvals x WHERE x.call_id = p_call_id), '[]'::jsonb),
    'review_flags', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at)
                                 FROM public.ai_review_flags x WHERE x.call_id = p_call_id), '[]'::jsonb),
    'audit_log', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'action', l.action,
                                                               'entity_type', l.entity_type, 'entity_id', l.entity_id,
                                                               'actor_id', l.actor_id, 'reason', l.reason)
                                             ORDER BY l.id)
                              FROM public.audit_log l
                             WHERE (l.entity_type = 'ai_call' AND l.entity_id = p_call_id::text)
                                OR l.id IN (SELECT audit_log_id FROM public.ai_cited_records WHERE call_id = p_call_id)
                                OR l.id IN (SELECT audit_log_id FROM public.ai_hitl_approvals WHERE call_id = p_call_id)
                                OR l.id IN (SELECT audit_log_id FROM public.ai_review_flags WHERE call_id = p_call_id)),
                          '[]'::jsonb));
END $$;

-- The open review queue (admin of `ai`) and its resolution.
CREATE OR REPLACE FUNCTION public.ai81_review_flags() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
                      FROM (SELECT * FROM public.ai_review_flags WHERE status = 'open'
                             ORDER BY created_at DESC LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ai81_review_resolve(p_id uuid, p_resolution text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v_audit bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('ai.review_resolved', 'ai_review_flag', p_id::text, '{}'::jsonb,
          coalesce(nullif(btrim(coalesce(p_resolution, '')), ''), 'Item 81: review flag resolved.'))
  RETURNING id INTO v_audit;
  UPDATE public.ai_review_flags
     SET status = 'resolved', resolved_by = a,
         resolution = nullif(btrim(coalesce(p_resolution, '')), ''), resolved_at = now(),
         audit_log_id = coalesce(audit_log_id, v_audit)
   WHERE id = p_id AND status = 'open';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p_id, 'status', 'resolved', 'audit_log_id', v_audit);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'ai81_settings()', 'ai81_emit(text,jsonb,text)',
    'ai81_answer_record(uuid,jsonb,jsonb,text)', 'ai81_hitl_propose(jsonb)',
    'ai81_hitl_decide(text,boolean,text)', 'ai81_eval_regressed(uuid,jsonb)',
    'ai81_eval_previous(text,uuid)', 'ai81_run_links(uuid)',
    'ai81_review_flags()', 'ai81_review_resolve(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset: governance audit tables are KEEP (9937 pattern), reset role reads.
DO $$ DECLARE def text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_cited_records''' IN def) = 0 THEN
    IF position('''ai_eval_reviews''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the ai governance keep anchor was not found';
    END IF;
    EXECUTE replace(def, '''ai_eval_reviews''',
      '''ai_eval_reviews'', ''ai_cited_records'', ''ai_review_flags'', ''ai_hitl_approvals''');
  END IF;
END $$;
DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['ai_cited_records','ai_review_flags','ai_hitl_approvals'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_reset', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %I USING (true) WITH CHECK (true)', t || '_reset', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- The activation gate also reads the run summary (item 81 thresholds): same
-- door as 9937, additive fields only (total/passed/by_category from results).
CREATE OR REPLACE FUNCTION public.ai_eval_latest(p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.ai_eval_runs%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  SELECT * INTO r FROM public.ai_eval_runs WHERE fingerprint = p_fingerprint ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'gate', r.gate, 'pass_rate', r.pass_rate,
    'borderline', r.borderline, 'created_at', r.created_at,
    'total', r.total, 'passed', r.passed,
    'by_category', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'category', cat, 'total', n, 'passed', ok,
        'pass_rate', CASE WHEN n = 0 THEN 0 ELSE ok::numeric / n END) ORDER BY cat)
      FROM (SELECT coalesce(nullif(x ->> 'category', ''), 'custom') AS cat,
                   count(*) AS n,
                   count(*) FILTER (WHERE coalesce((x ->> 'pass')::boolean, false)) AS ok
              FROM jsonb_array_elements(coalesce(r.results, '[]'::jsonb)) x
             GROUP BY 1) z), '[]'::jsonb));
END $$;
DO $$ BEGIN
  ALTER FUNCTION public.ai_eval_latest(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.ai_eval_latest(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.ai_eval_latest(text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_eval_latest(text) TO pmis_app;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'ai_registry_citations_eval_applied', 'setting', 'ai.registry_citations_eval',
        jsonb_build_object('migration', 999692, 'item', 81, 'decision', 551, 'enabled', false),
        'Migration 999692: item 81 AI registry + citations + eval enforcement layer, shipped OFF; can_execute=false, HITL mandatory.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'ai_registry_citations_eval_applied');
