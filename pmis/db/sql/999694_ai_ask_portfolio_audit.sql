-- 999694_ai_ask_portfolio_audit: item 131 -- portfolio scope on every AI/Ask request audit.
-- Mirror: db/sql/999694_ai_ask_portfolio_audit.sql (kept byte-identical to
-- prisma/migrations/999694_ai_ask_portfolio_audit/migration.sql).
--   * ask_portfolio_scope(project, portfolio): the one definer door that proves/derives
--     the portfolio scope of an Ask request. A named portfolio needs portfolio
--     membership (pmo_portfolio_members) or System Admin; a named project needs
--     project membership (project_members) or System Admin and yields its one
--     portfolio (NULL while unassigned); both named must agree, else refused.
--     When both are named and agree, project membership is the proof: the
--     portfolio is the project's own (derived by the door on the first pass),
--     and records stay narrowed to that one project, so portfolio membership
--     is not demanded a second time.
--     The pmo portfolio tables stay closed to the app role (9643); this door is
--     the only read path and it answers for the signed-in actor alone.
--   * ai_calls.portfolio_id + can_execute: every AI call audit row carries its
--     portfolio scope (NULL while unscoped) and the hard can_execute=false
--     (CHECK: no row may ever record true; HITL mandatory).
--   * ai_call_trace redefined additively: the stamp now also stores
--     portfolio_id; every previously stamped field keeps its exact behaviour.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.ask_portfolio_scope(p_project uuid, p_portfolio uuid)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  v_portfolio uuid;
BEGIN
  IF a IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project IS NOT NULL THEN
    -- The project scope itself is membership-proven here too, so the
    -- project -> portfolio mapping never leaks to a non-member.
    IF NOT EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id = p_project
        AND (public.app_actor_is_system_admin()
             OR EXISTS (SELECT 1 FROM public.project_members pm
                        WHERE pm.project_id = p.id AND pm.user_id = a))
    ) THEN
      PERFORM public.wf_err('action_forbidden',
        jsonb_build_object('detail', 'Ask project scope needs membership in that project.'));
    END IF;
    SELECT pp.portfolio_id INTO v_portfolio
    FROM public.pmo_portfolio_projects pp
    WHERE pp.project_id = p_project;
  END IF;
  IF p_portfolio IS NOT NULL THEN
    IF p_project IS NOT NULL AND v_portfolio IS DISTINCT FROM p_portfolio THEN
      PERFORM public.wf_err('action_forbidden',
        jsonb_build_object('detail', 'The named project does not belong to the named portfolio.'));
    END IF;
    -- Portfolio membership is demanded only for a portfolio-only scope; a
    -- project-scoped request already proved project membership above and
    -- reads that project's records alone.
    IF p_project IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.pmo_portfolios pf
      WHERE pf.id = p_portfolio
        AND (public.app_actor_is_system_admin()
             OR EXISTS (SELECT 1 FROM public.pmo_portfolio_members m
                        WHERE m.portfolio_id = pf.id AND m.user_id = a))
    ) THEN
      PERFORM public.wf_err('action_forbidden',
        jsonb_build_object('detail', 'Ask portfolio scope needs membership in that portfolio.'));
    END IF;
    RETURN p_portfolio;
  END IF;
  RETURN v_portfolio;
END $$;

-- Which of the given record ids belong to the portfolio, as source:id keys
-- (the PMO39 project-scope mapping, one level up): a record belongs only
-- through its site's project; global kinds have no key and never pass.
-- Membership is re-proven through ask_portfolio_scope for the actor.
CREATE OR REPLACE FUNCTION public.ask_portfolio_record_keys(p_portfolio uuid, p_ids text[])
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ask_portfolio_scope(NULL, p_portfolio);
  RETURN coalesce((
    SELECT array_agg(k) FROM (
      SELECT 'site:' || s.id::text AS k FROM public.sites s
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id
        WHERE pp.portfolio_id = p_portfolio AND s.id::text = ANY (p_ids)
      UNION
      SELECT 'register:' || r.id::text FROM public.register_records r
        JOIN public.sites s ON s.id = r.site_id
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id
        WHERE pp.portfolio_id = p_portfolio AND r.id::text = ANY (p_ids)
      UNION
      SELECT 'register:' || r.entity_id::text FROM public.register_records r
        JOIN public.sites s ON s.id = r.site_id
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id
        WHERE pp.portfolio_id = p_portfolio AND r.entity_id::text = ANY (p_ids)
      UNION
      SELECT 'document:' || f.id::text FROM public.document_files f
        JOIN public.document_slots sl ON sl.id = f.slot_id
        JOIN public.sites s ON s.id = sl.site_id
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id
        WHERE pp.portfolio_id = p_portfolio AND f.id::text = ANY (p_ids)
      UNION
      SELECT 'task:' || t.id::text FROM public.task_instances t
        JOIN public.sites s ON s.id = t.site_id
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id
        WHERE pp.portfolio_id = p_portfolio AND t.id::text = ANY (p_ids)
      UNION
      SELECT 'snag:' || sg.id::text FROM public.snags sg
        JOIN public.sites s ON s.id = sg.site_id
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id
        WHERE pp.portfolio_id = p_portfolio AND sg.id::text = ANY (p_ids)
    ) keys
  ), '{}'::text[]);
END $$;

ALTER TABLE public.ai_calls
  ADD COLUMN IF NOT EXISTS portfolio_id uuid
    REFERENCES public.pmo_portfolios (id) ON DELETE SET NULL;
ALTER TABLE public.ai_calls
  ADD COLUMN IF NOT EXISTS can_execute boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_calls_can_execute_false') THEN
    ALTER TABLE public.ai_calls
      ADD CONSTRAINT ai_calls_can_execute_false CHECK (can_execute = false);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ai_calls_portfolio_idx
  ON public.ai_calls (portfolio_id) WHERE portfolio_id IS NOT NULL;
COMMENT ON COLUMN public.ai_calls.portfolio_id IS
  'Item 131 (999694): the portfolio scope the AI/Ask request was audited under; NULL while unscoped.';
COMMENT ON COLUMN public.ai_calls.can_execute IS
  'Item 131 (999694): hard false on every AI call; a human executes and finally approves (HITL).';

-- The stamp door now also carries the portfolio scope; a null portfolio in
-- the stamp keeps any scope already stamped (fallback re-stamps included).
CREATE OR REPLACE FUNCTION public.ai_call_trace(p_id uuid, p_trace jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ai_calls SET trace_id = coalesce(nullif(p_trace ->> 'trace_id', '')::uuid, trace_id),
    prompt_version = coalesce(left(p_trace ->> 'prompt_version', 60), prompt_version),
    agent_version = coalesce(left(p_trace ->> 'agent_version', 60), agent_version),
    prompt_hash = coalesce(left(p_trace ->> 'prompt_hash', 64), prompt_hash),
    routing_reason = coalesce(left(p_trace ->> 'routing_reason', 500), routing_reason),
    language = coalesce(nullif(p_trace ->> 'language', ''), language),
    sensitivity = coalesce(nullif(p_trace ->> 'sensitivity', ''), sensitivity),
    portfolio_id = coalesce(nullif(p_trace ->> 'portfolio_id', '')::uuid, portfolio_id),
    can_execute = false
  WHERE id = p_id AND user_id = a AND status = 'running';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

DO $$ DECLARE f text; r text; BEGIN
  FOREACH f IN ARRAY ARRAY['ask_portfolio_scope(uuid,uuid)', 'ask_portfolio_record_keys(uuid,text[])', 'ai_call_trace(uuid,jsonb)'] LOOP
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
SELECT 'ai_ask_portfolio_audit_applied', 'setting', 'ai.ask.portfolio_scope',
        jsonb_build_object('migration', 999694, 'item', 131, 'can_execute', false),
        'Migration 999694: item 131 portfolio scope proven by ask_portfolio_scope and stamped on every ai_calls audit row; can_execute hard false.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'ai_ask_portfolio_audit_applied');
