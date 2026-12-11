-- 9674_pmo_governance_routing: PMO bundle J-2, item 2e (governance routing, the portfolio board, maturity).
-- Mirror: db/sql/9674_pmo_governance_routing.sql (kept byte-identical to prisma/migrations/9674_pmo_governance_routing/migration.sql).
--
-- WHAT THIS ADDS. pmo_governance() in #3865 is display-only: it describes the four PMO types but
-- nothing routes on them, and #3871's gate code treats Controlling and Directive as the same thing
-- (both fall through to the settings admin) — the q-4 gap. Here the types ROUTE: one approval path,
-- pmo_governance_route(), branches by the current type, and the four types are behaviourally
-- distinct — each names a different decider:
--   supportive — the subject owner decides; the PMO advises; compliance is not mandatory.
--   controlling — the PMO members of the portfolio approve; a quorum policy, when attached, binds.
--   directive — the PMO office (the System Admins) decides directly; the owner does not decide.
--   strategic — the NAMED portfolio-board members decide; a quorum policy, when attached, binds.
-- Switching type is a setting, any time, and nothing is lost: the route is computed from the
-- current type on every call, and no decision row is ever rewritten by a switch.
-- THE PORTFOLIO BOARD. A real body with NAMED members (pmo_portfolio_board_members, seats chair and
-- member); the System Admin is the fallback and the admin of the board, never a silent substitute
-- for it — when the board is empty the route says so (fallback_used) instead of pretending the
-- board decided. portfolio_id carries no FK (the #3869 precedent: the portfolio table is J-1's).
-- MATURITY (CG-06). pmo_maturity_measure() derives the level from observed state:
--   L1 — the gates are defined (always, the five seeded gates);
--   L2 — at least one gate decision is recorded for the scope;
--   L3 — every gate has a decision with evidence;
--   L4 — at least one maturity assessment is recorded for the scope;
--   L5 — an assessment whose evidence names the benefit review it rests on.
-- The target level comes from the pmo.maturity setting (default 3, #3871's). pmo_maturity_assess()
-- writes an assessment row (System Admin, reason, audited).
-- DEPENDENCIES. #3865 (pmo_governance/pmo_type — delegated to when present, copied when not),
-- #3871 (gates, decisions, maturity levels/assessments, pmo_type), J-1 (portfolios, portfolio
-- members, projects), 9670/9671 (demands, decisions), 9676 (the quorum evaluation the route
-- reports on). #3871's rebase must stop treating Controlling and Directive as the same decider and
-- must call pmo_governance_route() for its decider set.
-- RESET. Board membership is configuration (KEEP).

SELECT set_config('app.region_ids', '*', true);

-- The portfolio board: named members, one seat each. No FK on portfolio_id (the #3869 precedent).
CREATE TABLE IF NOT EXISTS public.pmo_portfolio_board_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users(id),
  seat text NOT NULL CHECK (seat IN ('chair', 'member')),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (portfolio_id, user_id)
);
CREATE INDEX IF NOT EXISTS pmo_portfolio_board_members_portfolio_idx ON public.pmo_portfolio_board_members (portfolio_id);

ALTER TABLE public.pmo_portfolio_board_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_portfolio_board_members FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_portfolio_board_members FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- The current PMO type. Delegates to #3871's pmo_type() when it exists, otherwise reads the
-- pmo.type document directly; the default is controlling (#3865's, #3871's).
CREATE OR REPLACE FUNCTION public.pmo_path_type() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t text;
BEGIN
  IF to_regproc('public.pmo_type()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_type()' INTO t;
    IF t IN ('supportive', 'controlling', 'directive', 'strategic') THEN RETURN t; END IF;
  END IF;
  SELECT value ->> 'type' INTO t FROM public.settings WHERE key = 'pmo.type';
  IF t IN ('supportive', 'controlling', 'directive', 'strategic') THEN RETURN t; END IF;
  RETURN 'controlling';
END $$;

-- One type's governance row. Delegates to #3865's pmo_governance(text) when it exists, otherwise
-- the copied four-type table (the exact #3865 values).
CREATE OR REPLACE FUNCTION public.pmo_governance_one(p_type text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g jsonb;
BEGIN
  IF to_regproc('public.pmo_governance(text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_governance($1)' USING p_type INTO g;
    IF g IS NOT NULL THEN RETURN g; END IF;
  END IF;
  RETURN CASE p_type
    WHEN 'supportive' THEN jsonb_build_object('approval_routing', 'project', 'compliance_mandatory', false, 'direct_management', false, 'decision_rights', 'project')
    WHEN 'controlling' THEN jsonb_build_object('approval_routing', 'pmo_approval', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'pmo')
    WHEN 'directive' THEN jsonb_build_object('approval_routing', 'pmo_decides', 'compliance_mandatory', true, 'direct_management', true, 'decision_rights', 'pmo')
    WHEN 'strategic' THEN jsonb_build_object('approval_routing', 'portfolio_board', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'portfolio_board')
    ELSE jsonb_build_object('approval_routing', 'pmo_approval', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'pmo')
  END;
END $$;

-- The four types, with the behavioural distinction in words, for the API read.
CREATE OR REPLACE FUNCTION public.pmo_governance_types_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t text; g jsonb; types jsonb := '[]'::jsonb;
BEGIN
  FOREACH t IN ARRAY ARRAY['supportive', 'controlling', 'directive', 'strategic'] LOOP
    g := public.pmo_governance_one(t);
    types := types || jsonb_build_object('type', t,
      'approval_routing', g ->> 'approval_routing',
      'compliance_mandatory', (g ->> 'compliance_mandatory')::boolean,
      'direct_management', (g ->> 'direct_management')::boolean,
      'decision_rights', g ->> 'decision_rights',
      'description_en', CASE t
        WHEN 'supportive' THEN 'The project decides; the PMO advises and supports.'
        WHEN 'controlling' THEN 'The PMO members approve; the project executes.'
        WHEN 'directive' THEN 'The PMO office decides and manages directly.'
        ELSE 'The named portfolio-board members decide; the PMO coordinates.' END,
      'description_ar', CASE t
        WHEN 'supportive' THEN 'المشروع يقرر؛ ومكتب إدارة المشاريع يرشد ويدعم.'
        WHEN 'controlling' THEN 'أعضاء مكتب إدارة المشاريع يعتمدون؛ والمشروع ينفذ.'
        WHEN 'directive' THEN 'مكتب إدارة المشاريع يقرر ويدير مباشرة.'
        ELSE 'أعضاء مجلس المحفظة المسمّون يقررون؛ ومكتب إدارة المشاريع ينسق.' END);
  END LOOP;
  RETURN jsonb_build_object('current', public.pmo_path_type(), 'types', types);
END $$;

-- The owner of a subject, for the supportive route: the demand's requester, the allocation's
-- requester, the contract's creator, the project's creator, or the gate decision's subject owner.
-- NULL when the subject has no single owner (a site) or the owning table is not merged yet.
CREATE OR REPLACE FUNCTION public.pmo_subject_owner(p_subject_kind text, p_subject_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid; r record;
BEGIN
  IF p_subject_kind = 'demand' THEN
    SELECT requested_by INTO o FROM public.pmo_demands WHERE id = p_subject_id;
  ELSIF p_subject_kind = 'allocation' THEN
    SELECT requested_by INTO o FROM public.pmo_allocations WHERE id = p_subject_id;
  ELSIF p_subject_kind = 'contract' THEN
    SELECT created_by INTO o FROM public.pmo_contracts WHERE id = p_subject_id;
  ELSIF p_subject_kind = 'project' AND to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'SELECT created_by FROM public.projects WHERE id = $1' USING p_subject_id INTO o;
  ELSIF p_subject_kind = 'gate_decision' THEN
    SELECT subject_kind, subject_id INTO r FROM public.pmo_stage_gate_decisions WHERE id = p_subject_id;
    IF FOUND THEN o := public.pmo_subject_owner(r.subject_kind, r.subject_id); END IF;
  END IF;
  RETURN o;
END $$;

-- The portfolio a subject belongs to, for the controlling and strategic routes: the project
-- through pmo_portfolio_projects, the site through its project, the demand through its project.
-- NULL when the portfolio table is not merged yet or the subject has none.
CREATE OR REPLACE FUNCTION public.pmo_subject_portfolio(p_subject_kind text, p_subject_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid; proj uuid;
BEGIN
  IF to_regclass('public.pmo_portfolio_projects') IS NULL THEN RETURN NULL; END IF;
  IF p_subject_kind = 'project' THEN
    EXECUTE 'SELECT portfolio_id FROM public.pmo_portfolio_projects WHERE project_id = $1 LIMIT 1' USING p_subject_id INTO pid;
    RETURN pid;
  ELSIF p_subject_kind = 'site' AND to_regclass('public.sites') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN RETURN NULL; END IF;
    EXECUTE 'SELECT project_id FROM public.sites WHERE id = $1' USING p_subject_id INTO proj;
    IF proj IS NULL THEN RETURN NULL; END IF;
    EXECUTE 'SELECT portfolio_id FROM public.pmo_portfolio_projects WHERE project_id = $1 LIMIT 1' USING proj INTO pid;
    RETURN pid;
  ELSIF p_subject_kind = 'demand' AND to_regclass('public.pmo_demand_projects') IS NOT NULL THEN
    EXECUTE 'SELECT project_id FROM public.pmo_demand_projects WHERE demand_id = $1' USING p_subject_id INTO proj;
    IF proj IS NULL THEN RETURN NULL; END IF;
    EXECUTE 'SELECT portfolio_id FROM public.pmo_portfolio_projects WHERE project_id = $1 LIMIT 1' USING proj INTO pid;
    RETURN pid;
  END IF;
  RETURN NULL;
END $$;

-- The one approval path. It branches by the current PMO type and returns who decides, whether a
-- quorum policy binds, and whether the System Admin fallback was used. The fallback is always
-- reported, never silent: an empty decider set means the route fell back to the System Admins.
CREATE OR REPLACE FUNCTION public.pmo_governance_route(p_subject_kind text, p_subject_id uuid, p_area text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t text := public.pmo_path_type(); g jsonb := public.pmo_governance_one(public.pmo_path_type());
  deciders uuid[] := '{}'::uuid[]; kind text; fallback boolean := false; pid uuid; owner uuid;
  quorum_area text; policy_attached boolean; requires_quorum boolean;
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
  IF t = 'supportive' THEN
    kind := 'subject_owner';
    owner := public.pmo_subject_owner(p_subject_kind, p_subject_id);
    IF owner IS NOT NULL THEN deciders := ARRAY[owner]; ELSE fallback := true; END IF;
  ELSIF t = 'controlling' THEN
    kind := 'pmo_members';
    pid := public.pmo_subject_portfolio(p_subject_kind, p_subject_id);
    IF pid IS NOT NULL AND to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(array_agg(user_id), ''{}''::uuid[]) FROM public.pmo_portfolio_members WHERE portfolio_id = $1 AND level = ''pmo''' USING pid INTO deciders;
    END IF;
    IF coalesce(array_length(deciders, 1), 0) = 0 THEN fallback := true; END IF;
  ELSIF t = 'directive' THEN
    kind := 'pmo_office';
    fallback := true;
  ELSE
    kind := 'portfolio_board';
    pid := public.pmo_subject_portfolio(p_subject_kind, p_subject_id);
    IF pid IS NOT NULL THEN
      SELECT coalesce(array_agg(user_id), '{}'::uuid[]) INTO deciders
        FROM public.pmo_portfolio_board_members WHERE portfolio_id = pid;
    END IF;
    IF coalesce(array_length(deciders, 1), 0) = 0 THEN fallback := true; END IF;
  END IF;
  IF fallback THEN
    SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO deciders FROM public.notify_admin_ids() AS x(uid);
  END IF;
  requires_quorum := (t IN ('controlling', 'strategic')) AND quorum_area IS NOT NULL AND policy_attached IS TRUE;
  RETURN jsonb_build_object('type', t, 'approval_routing', g ->> 'approval_routing',
    'decision_rights', g ->> 'decision_rights',
    'compliance_mandatory', (g ->> 'compliance_mandatory')::boolean,
    'direct_management', (g ->> 'direct_management')::boolean,
    'decider_kind', kind, 'deciders', coalesce(to_jsonb(deciders), '[]'::jsonb),
    'fallback_used', fallback, 'subject_kind', p_subject_kind, 'subject_id', p_subject_id,
    'area', p_area, 'quorum_area', quorum_area, 'quorum_policy_attached', policy_attached,
    'requires_quorum', requires_quorum);
END $$;

-- Seats one named member on a portfolio's board (System Admin, reason, audited). The seat is
-- chair or member; seating the same person again moves their seat, it never duplicates them.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_board_save(p_portfolio_id uuid, p_user_id uuid, p_seat text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  exists_portfolio boolean; r public.pmo_portfolio_board_members%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_seat NOT IN ('chair', 'member') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/seat', 'code', 'invalid', 'message', 'seat is chair or member.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = $1)' USING p_portfolio_id INTO exists_portfolio;
    IF NOT exists_portfolio THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  INSERT INTO public.pmo_portfolio_board_members (portfolio_id, user_id, seat, created_by)
  VALUES (p_portfolio_id, p_user_id, p_seat, a)
  ON CONFLICT (portfolio_id, user_id) DO UPDATE SET seat = EXCLUDED.seat, updated_at = now()
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_portfolio_board_save', 'pmo_portfolio_board_member', r.id::text, NULL,
    jsonb_build_object('portfolio_id', p_portfolio_id, 'user_id', p_user_id, 'seat', p_seat), why);
  RETURN jsonb_build_object('id', r.id, 'portfolio_id', p_portfolio_id, 'user_id', p_user_id, 'seat', p_seat);
END $$;

-- Removes one named member from a portfolio's board (System Admin, reason, audited).
CREATE OR REPLACE FUNCTION public.pmo_portfolio_board_remove(p_portfolio_id uuid, p_user_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  removed boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.pmo_portfolio_board_members WHERE portfolio_id = p_portfolio_id AND user_id = p_user_id RETURNING true INTO removed;
  IF removed THEN
    PERFORM public.log_audit_write('pmo_portfolio_board_remove', 'pmo_portfolio_board_member', p_portfolio_id::text || ':' || p_user_id::text, NULL,
      jsonb_build_object('portfolio_id', p_portfolio_id, 'user_id', p_user_id, 'removed', true), why);
  END IF;
  RETURN jsonb_build_object('portfolio_id', p_portfolio_id, 'user_id', p_user_id, 'removed', coalesce(removed, false));
END $$;

-- One portfolio's board, with its named members, for the API read.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_board_json(p_portfolio_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('portfolio_id', p_portfolio_id, 'members', coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'user_id', x.user_id, 'seat', x.seat, 'created_at', x.created_at)
      ORDER BY (x.seat = 'chair') DESC, x.created_at), '[]'::jsonb))
  FROM public.pmo_portfolio_board_members x WHERE x.portfolio_id = p_portfolio_id $$;

-- The subject ids a maturity scope covers: the site itself plus the projects linked from it, or
-- the portfolio's projects plus their sites. Empty when the owning tables are not merged yet.
CREATE OR REPLACE FUNCTION public.pmo_maturity_scope_ids(p_scope text, p_site_id uuid, p_portfolio_id uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[] := '{}'::uuid[]; site_ids uuid[] := '{}'::uuid[]; has_link boolean;
BEGIN
  IF p_scope = 'site' AND p_site_id IS NOT NULL THEN
    ids := ARRAY[p_site_id];
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') INTO has_link;
    IF has_link THEN
      EXECUTE 'SELECT coalesce(array_agg(project_id), ''{}''::uuid[]) FROM public.sites WHERE id = $1 AND project_id IS NOT NULL' USING p_site_id INTO ids;
      ids := ids || p_site_id;
    END IF;
  ELSIF p_scope = 'portfolio' AND p_portfolio_id IS NOT NULL THEN
    IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(array_agg(project_id), ''{}''::uuid[]) FROM public.pmo_portfolio_projects WHERE portfolio_id = $1' USING p_portfolio_id INTO ids;
      SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') INTO has_link;
      IF has_link AND coalesce(array_length(ids, 1), 0) > 0 THEN
        EXECUTE 'SELECT coalesce(array_agg(id), ''{}''::uuid[]) FROM public.sites WHERE project_id = ANY ($1)' USING ids INTO site_ids;
        ids := ids || site_ids;
      END IF;
    END IF;
  END IF;
  RETURN ids;
END $$;

-- Measures the maturity level of a scope from observed state (CG-06). L1 is always met — the five
-- gates are defined. L2 needs a recorded gate decision; L3 needs a decision with evidence on every
-- gate; L4 needs a recorded assessment; L5 needs an assessment whose evidence names the benefit
-- review it rests on (the automatic read of the benefit register lands with the #3864 seam).
CREATE OR REPLACE FUNCTION public.pmo_maturity_measure(p_scope text, p_site_id uuid, p_portfolio_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[] := public.pmo_maturity_scope_ids(p_scope, p_site_id, p_portfolio_id);
  target int := 3; decisions_n int; gates_with_evidence int; assessments_n int; l5 boolean;
  level int; t text;
BEGIN
  IF p_scope NOT IN ('site', 'portfolio') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scope', 'code', 'invalid', 'message', 'scope is site or portfolio.'))));
  END IF;
  IF to_regproc('public.pmo_maturity_target') IS NOT NULL THEN
    BEGIN EXECUTE 'SELECT public.pmo_maturity_target()' INTO target; EXCEPTION WHEN OTHERS THEN target := 3; END;
  ELSE
    SELECT coalesce((value ->> 'target')::int, 3) INTO target FROM public.settings WHERE key = 'pmo.maturity';
  END IF;
  target := least(greatest(coalesce(target, 3), 1), 5);
  SELECT count(*) INTO decisions_n FROM public.pmo_stage_gate_decisions WHERE subject_id = ANY (ids);
  SELECT count(DISTINCT gate_key) INTO gates_with_evidence FROM public.pmo_stage_gate_decisions
    WHERE subject_id = ANY (ids) AND evidence IS NOT NULL AND evidence <> '{}'::jsonb;
  SELECT count(*) INTO assessments_n FROM public.pmo_maturity_assessments WHERE subject_id = ANY (ids);
  SELECT EXISTS (SELECT 1 FROM public.pmo_maturity_assessments
    WHERE subject_id = ANY (ids) AND evidence ? 'benefit_review_id') INTO l5;
  level := 1;
  IF decisions_n > 0 THEN level := 2; END IF;
  IF gates_with_evidence >= 5 THEN level := 3; END IF;
  IF assessments_n > 0 THEN level := 4; END IF;
  IF l5 THEN level := 5; END IF;
  RETURN jsonb_build_object('scope', p_scope, 'site_id', p_site_id, 'portfolio_id', p_portfolio_id,
    'level', level, 'target', target, 'meets_target', level >= target,
    'gates_defined', 5, 'decisions', decisions_n, 'gates_with_evidence', gates_with_evidence,
    'assessments', assessments_n, 'benefit_review_attested', l5);
END $$;

-- Writes one maturity assessment (System Admin, reason, audited). The evidence may name the
-- benefit review the assessment rests on (key benefit_review_id) — that is what attests L5.
CREATE OR REPLACE FUNCTION public.pmo_maturity_assess(p_subject_kind text, p_subject_id uuid, p_level int, p_note text, p_evidence jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  r public.pmo_maturity_assessments%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_subject_kind NOT IN ('project', 'site') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/subject_kind', 'code', 'invalid', 'message', 'subject_kind is project or site.'))));
  END IF;
  IF p_level IS NULL OR p_level < 1 OR p_level > 5 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/level', 'code', 'invalid', 'message', 'level is 1 to 5.'))));
  END IF;
  IF p_note IS NULL OR char_length(btrim(p_note)) < 3 OR char_length(p_note) > 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'A note of 3 to 2000 characters.'))));
  END IF;
  IF p_subject_kind = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_subject_id) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_subject_kind = 'project' AND to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_subject_id) THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  INSERT INTO public.pmo_maturity_assessments (subject_kind, subject_id, level, assessed_by, note, evidence)
  VALUES (p_subject_kind, p_subject_id, p_level, a, btrim(p_note), coalesce(p_evidence, '{}'::jsonb))
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_maturity_assess', 'pmo_maturity_assessment', r.id::text, NULL,
    jsonb_build_object('subject_kind', p_subject_kind, 'subject_id', p_subject_id, 'level', p_level), why);
  RETURN jsonb_build_object('id', r.id, 'subject_kind', p_subject_kind, 'subject_id', p_subject_id,
    'level', p_level, 'assessed_at', r.assessed_at);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_path_type()', 'pmo_governance_one(text)', 'pmo_governance_types_json()',
    'pmo_subject_owner(text,uuid)', 'pmo_subject_portfolio(text,uuid)', 'pmo_governance_route(text,uuid,text)',
    'pmo_portfolio_board_save(uuid,uuid,text,text)', 'pmo_portfolio_board_remove(uuid,uuid,text)',
    'pmo_portfolio_board_json(uuid)', 'pmo_maturity_scope_ids(text,uuid,uuid)',
    'pmo_maturity_measure(text,uuid,uuid)', 'pmo_maturity_assess(text,uuid,int,text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_path_type()', 'pmo_governance_types_json()', 'pmo_governance_route(text,uuid,text)',
      'pmo_portfolio_board_save(uuid,uuid,text,text)', 'pmo_portfolio_board_remove(uuid,uuid,text)',
      'pmo_portfolio_board_json(uuid)', 'pmo_maturity_measure(text,uuid,uuid)',
      'pmo_maturity_assess(text,uuid,int,text,jsonb,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_portfolio_board_members TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_portfolio_board_members TO pmis_reset_owner';
END $$;

-- Data reset coverage (0152 pattern): board membership is configuration (KEEP). Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_portfolio_board_members''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_portfolio_board_members''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_governance_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_portfolio_board_members'),
          'doors', jsonb_build_array('pmo_path_type', 'pmo_governance_types_json', 'pmo_governance_route', 'pmo_portfolio_board_save', 'pmo_portfolio_board_remove', 'pmo_portfolio_board_json', 'pmo_maturity_measure', 'pmo_maturity_assess'),
          'types', jsonb_build_array('supportive', 'controlling', 'directive', 'strategic')),
        'PMO path: governance routing by type, the named portfolio board, and maturity measurement (migration 9674).');
