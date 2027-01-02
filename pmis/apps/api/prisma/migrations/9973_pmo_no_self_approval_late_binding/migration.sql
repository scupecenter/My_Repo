-- 9973_pmo_no_self_approval_late_binding: repair the no-self-approval decision
-- rights of 12226 (PMO8-20261214-03), lost to lexicographic migration order.
-- Mirror: db/sql/9973_pmo_no_self_approval_late_binding.sql (kept byte-identical).
--
-- WHY. Migrations apply in lexicographic name order (migration-reservations.md,
-- 2026-12-14), so 12226 runs BEFORE the four-digit migrations it builds on:
-- 9612 (demands/scores), 9643 (portfolio members) and 9674 (governance routing)
-- all sort after it. On a fresh database that ordering silently undid 12226's
-- section 03: 9674 redefined pmo_governance_route() without the exclusion of the
-- subject owner/requester and the demand scorers (under Supportive the owner
-- decided their own subject again, and a scorer could be named decider), 9643
-- redefined pmo_portfolio_member_save() without the viewer level and without
-- the no-self-level-change rule and recreated the level check without 'viewer',
-- and the two backstop triggers were never created at all because their
-- to_regclass guards ran before pmo_demands / pmo_demand_scores existed.
-- 9795 (stage gates) does not redefine the route; it sorts before this repair
-- and its gate decision rights are untouched.
--
-- WHAT. This migration sorts after 9674 and 9795 (and after 9971, the previous
-- late repair) and re-applies 12226 section 03 verbatim, now that every table
-- and door it references exists: the explicit viewer level, member save with
-- viewer accepted and no self level change, pmo_member_level(), the governance
-- route excluding the owner/requester and (for a demand) its scorers from the
-- decider set in EVERY PMO type with the System Admin fallback minus the
-- excluded reported via fallback_used / excluded_deciders,
-- pmo_decision_authority_json(), and both backstop triggers (a demand cannot
-- be decided by its requester or a scorer; a requester cannot score an own
-- demand). The four PMO types keep routing exactly as 9674/12226 define them:
-- supportive subject_owner, controlling pmo_members, directive pmo_office,
-- strategic portfolio_board; only the excluded people are removed. Idempotent:
-- every statement is CREATE OR REPLACE, a guarded constraint swap, or a
-- drop-and-recreate trigger, so re-applying it changes nothing.
-- DEPENDENCIES. 9612, 9643, 9674, 12226 (all applied before this number).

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


DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_portfolio_member_save(uuid,uuid,text,text)',
    'pmo_member_level(uuid,uuid)', 'pmo_governance_route(text,uuid,text)',
    'pmo_decision_authority_json(text,uuid,text)',
    'pmo_demand_no_self_decision()', 'pmo_demand_no_self_score()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_portfolio_member_save(uuid,uuid,text,text)',
      'pmo_member_level(uuid,uuid)', 'pmo_governance_route(text,uuid,text)',
      'pmo_decision_authority_json(text,uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_no_self_approval_late_binding_applied', 'workflow', NULL,
        jsonb_build_object('items', jsonb_build_array('PMO8-20261214-03'),
          'doors', jsonb_build_array('pmo_governance_route', 'pmo_decision_authority_json', 'pmo_member_level', 'pmo_portfolio_member_save'),
          'viewer_level', 'viewer', 'self_approval_blocked', true),
        'PMO decision authority with no self-approval and an explicit viewer level, late-bound after 9674/9795 so lexicographic order cannot undo it (migration 9973, repairing 12226).');
