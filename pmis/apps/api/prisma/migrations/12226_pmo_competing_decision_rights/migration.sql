-- 12226_pmo_competing_decision_rights: PMO8-20261214-02 + PMO8-20261214-03.
-- Mirror: db/sql/12226_pmo_competing_decision_rights.sql (kept byte-identical).
--
-- 02 COMPETING-PROJECT PRIORITISATION. pmo_funding_scenario_json() (9612) ranked scored
-- demands by total score alone, reported the crew count without binding on it, and never
-- read risk. pmo_competing_prioritisation_json() is the one ranking: priority_score
-- (0..100) = score weight x (total_score/5) + capacity weight x capacity component +
-- risk weight x risk component. Weights are settings (pmo.demand -> prioritisation
-- {score, capacity, risk}, must add to 100) with defaults 50/25/25. The capacity
-- component reads the shared capacity plan (capacity_plan_state(), 0666): crews and
-- people in the demand's region against the competing demands in that region. The risk
-- component reads the live site exposure door pmo_risk_site_exposure_json() (#3869)
-- when merged, else the scored 'risk' criterion, else an explicit neutral 0.5 with
-- risk_source naming which. Allocation is greedy in priority order under BOTH gates:
-- funding (the scenario level / ceiling passed in) and capacity (one included demand
-- consumes one crew slot in its region; no crew or no free slot excludes with a named
-- reason). Accepted demands are committed first and consume funding and capacity.
-- When no capacity plan is configured at all, capacity_configured=false and capacity
-- does not block (nothing is invented); the moment crews exist, the gate binds.
-- pmo_funding_scenario_json() now delegates to this ranking and keeps its old shape.
--
-- 03 DECISION AUTHORITY, NO SELF-APPROVAL, EXPLICIT VIEWER.
-- - 'viewer' is an explicit pmo_portfolio_members level (executive/pmo/delivery/
--   operator/viewer): a viewer reads through the existing member reads, is never a
--   decider (the route names only pmo/executive members or the admin fallback), and
--   never writes (portfolio writes stay operator/admin). pmo_portfolio_member_save()
--   accepts viewer and refuses a non-admin changing their own level (no self-escalation).
-- - pmo_governance_route() (9674) now excludes the subject owner/requester and, for a
--   demand, everyone who scored it, from the decider set in EVERY type (supportive
--   included: the owner no longer decides their own subject). An emptied set falls
--   back to the System Admins minus the excluded, reported via fallback_used and
--   excluded_deciders; it never silently returns the requester as decider.
-- - Backstops bind every route, not only the doors: a demand cannot be decided
--   (accepted/deferred/rejected) by its requester or by anyone who scored it, and a
--   requester cannot score their own demand. Withdrawal by the requester is untouched.
-- - pmo_decision_authority_json() answers for the signed-in actor: the route, whether
--   the actor may decide, and whether the actor is a viewer of the subject portfolio.
-- DEPENDENCIES. 9612 (demands/scores/scenarios), 9643 (portfolio members), 9674
-- (governance route), 0666 (capacity plan). #3869's risk door is consumed guarded.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 03a. Explicit viewer level
-- ---------------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.pmo_portfolio_members'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%level%'
    LOOP
      EXECUTE format('ALTER TABLE public.pmo_portfolio_members DROP CONSTRAINT %I', c.conname);
    END LOOP;
    EXECUTE 'ALTER TABLE public.pmo_portfolio_members ADD CONSTRAINT pmo_portfolio_members_level_check '
      || 'CHECK (level IN (''executive'', ''pmo'', ''delivery'', ''operator'', ''viewer''))';
  END IF;
END $$;

-- Member save (9643) with viewer accepted and no self level change by a non-admin.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_member_save(p_portfolio uuid, p_member uuid, p_level text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.pmo_require_portfolio_write(p_portfolio, 'members');
  IF NOT public.pmo_actor_is_portfolio_admin()
     AND (p_level = 'operator' OR public.pmo_is_portfolio_operator(p_portfolio, p_member)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an admin.settings editor may appoint or change a portfolio operator.'));
  END IF;
  IF NOT public.pmo_actor_is_portfolio_admin() AND p_member = public.app_actor() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A member may not change their own portfolio level.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_member) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/user_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_level NOT IN ('executive', 'pmo', 'delivery', 'operator', 'viewer') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/level', 'invalid', 'executive, pmo, delivery, operator or viewer.'))));
  END IF;
  before := public.pmo_portfolio_members_json(p_portfolio, public.app_actor());
  INSERT INTO public.pmo_portfolio_members (portfolio_id, user_id, level, created_by) VALUES (p_portfolio, p_member, p_level, public.app_actor())
  ON CONFLICT (portfolio_id, user_id) DO UPDATE SET level = EXCLUDED.level;
  PERFORM public.log_audit_write('pmo_portfolio_member_save', 'portfolio', p_portfolio::text, before, public.pmo_portfolio_members_json(p_portfolio, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_portfolio_members_json(p_portfolio, public.app_actor());
END $$;

-- The level one user holds in one portfolio ('admin' for a System Admin, NULL for none).
CREATE OR REPLACE FUNCTION public.pmo_member_level(p_portfolio uuid, p_user uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lvl text;
BEGIN
  IF p_user IS NULL THEN RETURN NULL; END IF;
  IF public.app_user_is_system_admin(p_user) THEN RETURN 'admin'; END IF;
  IF p_portfolio IS NULL OR to_regclass('public.pmo_portfolio_members') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT level FROM public.pmo_portfolio_members WHERE portfolio_id = $1 AND user_id = $2'
    USING p_portfolio, p_user INTO lvl;
  RETURN lvl;
END $$;

-- ---------------------------------------------------------------------------
-- 03b. Governance route without self-approval (replaces 9674's definition)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pmo_governance_route(p_subject_kind text, p_subject_id uuid, p_area text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t text := public.pmo_path_type(); g jsonb := public.pmo_governance_one(public.pmo_path_type());
  deciders uuid[] := '{}'::uuid[]; kind text; fallback boolean := false; pid uuid; owner uuid;
  quorum_area text; policy_attached boolean; requires_quorum boolean;
  excluded uuid[] := '{}'::uuid[];
BEGIN
  IF p_subject_kind NOT IN ('project', 'site', 'demand', 'gate_decision', 'allocation', 'contract') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/subject_kind', 'code', 'invalid', 'message', 'subject_kind is project, site, demand, gate_decision, allocation or contract.'))));
  END IF;
  quorum_area := CASE WHEN p_area IN ('pmo_demand', 'pmo_stage_gate', 'pmo_allocation', 'pmo_contract') THEN p_area ELSE NULL END;
  IF quorum_area IS NOT NULL AND to_regclass('public.approval_quorum_policies') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.approval_quorum_policies WHERE area = $1)' USING quorum_area INTO policy_attached;
    EXCEPTION WHEN OTHERS THEN policy_attached := NULL;
    END;
  END IF;
  -- No self-approval: the owner/requester and (for a demand) its scorers never decide it.
  owner := public.pmo_subject_owner(p_subject_kind, p_subject_id);
  IF owner IS NOT NULL THEN excluded := ARRAY[owner]; END IF;
  IF p_subject_kind = 'demand' AND to_regclass('public.pmo_demand_scores') IS NOT NULL THEN
    SELECT excluded || coalesce(array_agg(DISTINCT scored_by), '{}'::uuid[]) INTO excluded
      FROM public.pmo_demand_scores WHERE demand_id = p_subject_id;
  END IF;
  IF t = 'supportive' THEN
    kind := 'subject_owner';
    -- Supportive advises through the owner; the decision itself is independent (above).
    fallback := true;
  ELSIF t = 'controlling' THEN
    kind := 'pmo_members';
    pid := public.pmo_subject_portfolio(p_subject_kind, p_subject_id);
    IF pid IS NOT NULL AND to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(array_agg(user_id), ''{}''::uuid[]) FROM public.pmo_portfolio_members WHERE portfolio_id = $1 AND level = ''pmo''' USING pid INTO deciders;
    END IF;
  ELSIF t = 'directive' THEN
    kind := 'pmo_office';
    fallback := true;
  ELSE
    kind := 'portfolio_board';
    pid := public.pmo_subject_portfolio(p_subject_kind, p_subject_id);
    IF pid IS NOT NULL AND to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(array_agg(user_id), ''{}''::uuid[]) FROM public.pmo_portfolio_members WHERE portfolio_id=$1 AND level=''executive''' USING pid INTO deciders;
    END IF;
  END IF;
  SELECT coalesce(array_agg(x), '{}'::uuid[]) INTO deciders
    FROM unnest(deciders) AS x WHERE NOT (x = ANY (excluded));
  IF coalesce(array_length(deciders, 1), 0) = 0 THEN fallback := true; END IF;
  IF fallback THEN
    SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO deciders
      FROM public.notify_admin_ids() AS x(uid) WHERE NOT (x.uid = ANY (excluded));
  END IF;
  requires_quorum := (t IN ('controlling', 'strategic')) AND quorum_area IS NOT NULL AND policy_attached IS TRUE;
  RETURN jsonb_build_object('type', t, 'approval_routing', g ->> 'approval_routing',
    'decision_rights', g ->> 'decision_rights',
    'compliance_mandatory', (g ->> 'compliance_mandatory')::boolean,
    'direct_management', (g ->> 'direct_management')::boolean,
    'decider_kind', kind, 'deciders', coalesce(to_jsonb(deciders), '[]'::jsonb),
    'excluded_deciders', coalesce(to_jsonb(excluded), '[]'::jsonb),
    'self_approval_blocked', true, 'requires_independent_decider', true,
    'viewer_level', 'viewer', 'viewer_can_decide', false, 'viewer_can_write', false,
    'fallback_used', fallback, 'subject_kind', p_subject_kind, 'subject_id', p_subject_id,
    'area', p_area, 'quorum_area', quorum_area, 'quorum_policy_attached', policy_attached,
    'requires_quorum', requires_quorum);
END $$;

-- Decision authority for the signed-in actor on one subject.
CREATE OR REPLACE FUNCTION public.pmo_decision_authority_json(p_subject_kind text, p_subject_id uuid, p_area text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE route jsonb := public.pmo_governance_route(p_subject_kind, p_subject_id, p_area);
  actor uuid := public.app_actor(); pid uuid; lvl text;
BEGIN
  pid := public.pmo_subject_portfolio(p_subject_kind, p_subject_id);
  lvl := public.pmo_member_level(pid, actor);
  RETURN route || jsonb_build_object(
    'actor_id', actor, 'actor_level', lvl, 'actor_is_viewer', lvl = 'viewer',
    'actor_can_decide', actor IS NOT NULL AND route -> 'deciders' @> to_jsonb(actor));
END $$;

-- Backstops: no route around the doors may record a self-decision or a self-score.
CREATE OR REPLACE FUNCTION public.pmo_demand_no_self_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status IN ('accepted', 'deferred', 'rejected') AND NEW.decided_by IS NOT NULL THEN
    IF NEW.decided_by = NEW.requested_by THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not decide an own demand.'));
    END IF;
    IF EXISTS (SELECT 1 FROM public.pmo_demand_scores s WHERE s.demand_id = NEW.id AND s.scored_by = NEW.decided_by) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Whoever scored a demand may not decide it.'));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_demands') IS NOT NULL THEN
  EXECUTE 'DROP TRIGGER IF EXISTS pmo_demand_no_self_decision_trg ON public.pmo_demands';
  EXECUTE 'CREATE TRIGGER pmo_demand_no_self_decision_trg BEFORE UPDATE ON public.pmo_demands FOR EACH ROW EXECUTE FUNCTION public.pmo_demand_no_self_decision()';
END IF; END $g$;

CREATE OR REPLACE FUNCTION public.pmo_demand_no_self_score() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE req uuid;
BEGIN
  SELECT requested_by INTO req FROM public.pmo_demands WHERE id = NEW.demand_id;
  IF req IS NOT NULL AND NEW.scored_by = req THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not score an own demand.'));
  END IF;
  RETURN NEW;
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_demand_scores') IS NOT NULL THEN
  EXECUTE 'DROP TRIGGER IF EXISTS pmo_demand_no_self_score_trg ON public.pmo_demand_scores';
  EXECUTE 'CREATE TRIGGER pmo_demand_no_self_score_trg BEFORE INSERT OR UPDATE ON public.pmo_demand_scores FOR EACH ROW EXECUTE FUNCTION public.pmo_demand_no_self_score()';
END IF; END $g$;

-- ---------------------------------------------------------------------------
-- 02. Competing-project prioritisation: funding x capacity x risk
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pmo_competing_prioritisation_json(p_funding_level numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cap jsonb; cap_configured boolean := false; w jsonb;
  w_score numeric := 50; w_cap numeric := 25; w_risk numeric := 25;
  candidates jsonb := '[]'::jsonb; lines jsonb := '[]'::jsonb; r record; c jsonb;
  remaining numeric := p_funding_level; region_used jsonb := '{}'::jsonb;
  crews int; people int; competing int; cap_comp numeric; risk_comp numeric;
  risk_exposure numeric; risk_source text; exposure jsonb; priority numeric;
  included boolean; reasons jsonb; used int; rank_n int := 0;
  committed_funding numeric := 0; allocated_funding numeric := 0; included_n int := 0;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo prioritisation: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value -> 'prioritisation' INTO w FROM public.settings WHERE key = 'pmo.demand';
  IF w IS NOT NULL AND (w ->> 'score') IS NOT NULL AND (w ->> 'capacity') IS NOT NULL AND (w ->> 'risk') IS NOT NULL
     AND (w ->> 'score')::numeric + (w ->> 'capacity')::numeric + (w ->> 'risk')::numeric = 100 THEN
    w_score := (w ->> 'score')::numeric; w_cap := (w ->> 'capacity')::numeric; w_risk := (w ->> 'risk')::numeric;
  END IF;
  BEGIN SELECT public.capacity_plan_state() INTO cap; EXCEPTION WHEN OTHERS THEN cap := NULL; END;
  cap_configured := cap IS NOT NULL AND jsonb_typeof(cap -> 'crews') = 'array' AND jsonb_array_length(cap -> 'crews') > 0;
  FOR r IN
    SELECT d.id, d.code, d.title, d.site_id, s.name AS site_name, s.region_id,
           d.requested_amount, d.status, d.total_score, d.funding_amount, d.created_at,
           (SELECT sc.score FROM public.pmo_demand_scores sc
             WHERE sc.demand_id = d.id AND sc.criterion_code = 'risk') AS risk_criterion,
           (SELECT count(*)::int FROM public.pmo_demands d2 JOIN public.sites s2 ON s2.id = d2.site_id
             WHERE d2.status IN ('accepted', 'scored') AND s2.region_id = s.region_id) AS competing_in_region
      FROM public.pmo_demands d JOIN public.sites s ON s.id = d.site_id
     WHERE d.status IN ('accepted', 'scored')
  LOOP
    crews := 0; people := 0;
    IF cap_configured THEN
      SELECT count(*)::int, coalesce(sum((e ->> 'size')::int), 0)::int INTO crews, people
        FROM jsonb_array_elements(cap -> 'crews') e WHERE (e ->> 'region_id')::int = r.region_id;
    END IF;
    competing := greatest(r.competing_in_region, 1);
    cap_comp := CASE WHEN NOT cap_configured THEN 0.5
                     WHEN crews = 0 THEN 0
                     ELSE least(1, crews::numeric / competing) END;
    risk_exposure := NULL; risk_source := 'neutral_unrated'; risk_comp := 0.5;
    IF to_regprocedure('public.pmo_risk_site_exposure_json(uuid)') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT public.pmo_risk_site_exposure_json($1)' USING r.site_id INTO exposure;
        risk_exposure := (exposure ->> 'total_exposure')::numeric;
        risk_source := 'live_site_risk_exposure';
        risk_comp := greatest(0, 1 - least(coalesce(risk_exposure, 0), 100) / 100.0);
      EXCEPTION WHEN OTHERS THEN risk_exposure := NULL;
      END;
    END IF;
    IF risk_source = 'neutral_unrated' AND r.risk_criterion IS NOT NULL THEN
      risk_source := 'scored_risk_criterion'; risk_comp := r.risk_criterion / 5.0;
    END IF;
    priority := round(w_score * coalesce(r.total_score, 0) / 5.0 + w_cap * cap_comp + w_risk * risk_comp, 2);
    candidates := candidates || jsonb_build_object(
      'id', r.id, 'code', r.code, 'title', r.title, 'site_id', r.site_id, 'site_name', r.site_name,
      'region_id', r.region_id, 'crews_in_region', CASE WHEN cap_configured THEN crews ELSE NULL END,
      'crew_people_in_region', CASE WHEN cap_configured THEN people ELSE NULL END,
      'competing_in_region', competing, 'capacity_component', round(cap_comp, 4),
      'risk_exposure', risk_exposure, 'risk_source', risk_source, 'risk_component', round(risk_comp, 4),
      'requested_amount', r.requested_amount, 'status', r.status, 'total_score', r.total_score,
      'committed', r.status = 'accepted', 'priority_score', priority, 'created_at', r.created_at,
      'committed_amount', r.funding_amount);
  END LOOP;
  FOR c IN SELECT value FROM jsonb_array_elements(candidates)
    ORDER BY (value ->> 'committed')::boolean DESC, (value ->> 'priority_score')::numeric DESC,
             (value ->> 'total_score')::numeric DESC NULLS LAST, value ->> 'created_at', value ->> 'code'
  LOOP
    rank_n := rank_n + 1; reasons := '[]'::jsonb;
    used := coalesce((region_used ->> (c ->> 'region_id'))::int, 0);
    IF (c ->> 'committed')::boolean THEN
      included := true; committed_funding := committed_funding + coalesce((c ->> 'committed_amount')::numeric, 0);
      IF remaining IS NOT NULL THEN remaining := remaining - coalesce((c ->> 'committed_amount')::numeric, 0); END IF;
      region_used := region_used || jsonb_build_object(c ->> 'region_id', used + 1);
    ELSE
      IF remaining IS NOT NULL AND (c ->> 'requested_amount')::numeric > remaining THEN
        reasons := reasons || '"funding_exhausted"'::jsonb;
      END IF;
      IF cap_configured AND coalesce((c ->> 'crews_in_region')::int, 0) = 0 THEN
        reasons := reasons || '"no_capacity_in_region"'::jsonb;
      ELSIF cap_configured AND used >= (c ->> 'crews_in_region')::int THEN
        reasons := reasons || '"capacity_exhausted_in_region"'::jsonb;
      END IF;
      included := jsonb_array_length(reasons) = 0;
      IF included THEN
        allocated_funding := allocated_funding + (c ->> 'requested_amount')::numeric;
        IF remaining IS NOT NULL THEN remaining := remaining - (c ->> 'requested_amount')::numeric; END IF;
        region_used := region_used || jsonb_build_object(c ->> 'region_id', used + 1);
      END IF;
    END IF;
    IF included THEN included_n := included_n + 1; END IF;
    lines := lines || ((c - 'created_at' - 'committed_amount') || jsonb_build_object(
      'rank', rank_n, 'included', included, 'exclusion_reasons', reasons,
      'funding_amount', CASE WHEN NOT included THEN NULL
                             WHEN (c ->> 'committed')::boolean THEN (c ->> 'committed_amount')::numeric
                             ELSE (c ->> 'requested_amount')::numeric END,
      'remaining_after', CASE WHEN remaining IS NULL THEN NULL ELSE greatest(remaining, 0) END));
  END LOOP;
  RETURN jsonb_build_object(
    'funding_level', p_funding_level,
    'remaining', CASE WHEN remaining IS NULL THEN NULL ELSE greatest(remaining, 0) END,
    'capacity_configured', cap_configured,
    'weights', jsonb_build_object('score', w_score, 'capacity', w_cap, 'risk', w_risk),
    'lines', lines,
    'totals', jsonb_build_object('candidates', rank_n, 'included', included_n,
      'excluded', rank_n - included_n, 'committed_funding', committed_funding,
      'allocated_funding', allocated_funding));
END $$;

-- Funding scenario (9612 shape) on the one prioritisation ranking.
CREATE OR REPLACE FUNCTION public.pmo_funding_scenario_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc record; prio jsonb; -- 9612 sorts after 12226 lexically; record avoids a creation-time type lookup
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo funding scenarios: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO sc FROM public.pmo_funding_scenarios WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The scenario does not exist.')); END IF;
  prio := public.pmo_competing_prioritisation_json(sc.funding_level);
  RETURN jsonb_build_object('id', sc.id, 'name', sc.name, 'funding_level', sc.funding_level, 'note', sc.note,
    'is_active', sc.is_active, 'remaining', prio -> 'remaining', 'lines', prio -> 'lines',
    'capacity_configured', prio -> 'capacity_configured', 'weights', prio -> 'weights',
    'totals', prio -> 'totals');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_member_level(uuid,uuid)',
    'pmo_decision_authority_json(text,uuid,text)',
    'pmo_competing_prioritisation_json(numeric)',
    'pmo_demand_no_self_decision()', 'pmo_demand_no_self_score()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_member_level(uuid, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_decision_authority_json(text, uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_competing_prioritisation_json(numeric) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_competing_decision_rights_applied', 'workflow', NULL,
        jsonb_build_object('items', jsonb_build_array('PMO8-20261214-02', 'PMO8-20261214-03'),
          'doors', jsonb_build_array('pmo_competing_prioritisation_json', 'pmo_decision_authority_json', 'pmo_member_level'),
          'viewer_level', 'viewer', 'self_approval_blocked', true),
        'PMO competing-project prioritisation (funding x capacity x risk) and decision authority with no self-approval and an explicit viewer level (migration 12226).');
