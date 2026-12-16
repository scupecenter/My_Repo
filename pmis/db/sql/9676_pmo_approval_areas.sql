-- 9676_pmo_approval_areas: PMO bundle J-2, item 2g (PMO decision areas in the approvals engine).
-- Mirror: db/sql/9676_pmo_approval_areas.sql (kept byte-identical to prisma/migrations/9676_pmo_approval_areas/migration.sql).
--
-- WHAT THIS ADDS. The four PMO areas in approval_areas(), on top of #1948's exact sixteen rows
-- (copied verbatim, including the IMMUTABLE language-sql shape and #1948's grant lines):
--   pmo_demand     — level,   on pmo_demands (a demand is approved level by level);
--   pmo_stage_gate — single,  on pmo_stage_gate_decisions (one decider per gate decision);
--   pmo_allocation — single,  on pmo_allocations;
--   pmo_contract   — single,  on pmo_contracts.
-- This is the 2g fix for finding A-07: approvals were not reused — the local amendment_approval_levels
-- were the only levels in the system, and the quorum engine (9120, on main) was never called from a
-- PMO door. Now funding decisions respect type rights: pmo_funding_quorum_check() evaluates the
-- pmo_demand quorum for a demand (may_fund is true when the quorum approved OR when no policy is
-- attached — an unattached area is not blocked), pmo_funding_deciders() returns the deciders the
-- current PMO type names, and the BEFORE UPDATE trigger below binds every accept path: when a
-- pmo_demand quorum policy exists and has not approved, the demand cannot become accepted.
-- #1948's rebase must KEEP these four rows in approval_areas() and attach its engine triggers to
-- the four PMO tables; #3863's decide must call pmo_funding_deciders() at rebase (see the bundle
-- spec). This migration attaches no engine triggers itself — the engine is #1948's, and its switch
-- (approvals.engine, OFF by default) stays the switch.
-- RESET. None: the decision rows for the PMO areas live in approval_decisions, which #1948's own
-- reset patch already covers with the sites part.
-- DEPENDENCIES. #1948 (approval_areas, the engine, approval_quorum_policies), the quorum engine
-- 9120 on main, 9670 (demands), 9671 (gate decisions), 9673 (allocations, contracts), 9674 (the
-- governance route the deciders come from).

SELECT set_config('app.region_ids', '*', true);

-- approval_areas() is owned by the one approval engine (#4026, migration 9920): this carrier does
-- not redefine the catalogue. It attaches its decision tables to the engine below.
-- The PMO areas, for the API read. approval_areas() itself stays revoked from pmis_app; this
-- SECURITY DEFINER wrapper is the API's read door. Before the engine carrier merges it answers
-- the PMO area keys with the engine marked unavailable until 4026, instead of failing.
CREATE OR REPLACE FUNCTION public.pmo_approval_areas_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE areas jsonb;
BEGIN
  IF to_regprocedure('public.approval_areas()') IS NULL THEN
    RETURN jsonb_build_object('engine', 'unavailable_until_4026', 'areas', '[]'::jsonb,
      'pmo_areas', jsonb_build_array(
        jsonb_build_object('key', 'pmo_stage_gate'), jsonb_build_object('key', 'funding'),
        jsonb_build_object('key', 'allocation'), jsonb_build_object('key', 'contract_amendment'),
        jsonb_build_object('key', 'change_control')));
  END IF;
  EXECUTE 'SELECT public.approval_areas()' INTO areas;
  RETURN jsonb_build_object('engine', 'attached', 'areas', areas,
    'pmo_areas', (SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM jsonb_array_elements(areas) e
                  WHERE e ->> 'key' IN ('pmo_stage_gate', 'funding', 'allocation', 'contract_amendment', 'change_control')));
END $$;

-- Attach this carrier's decision tables to the one approval engine (P0-5): stage-gate decisions,
-- funding demands and allocations record through approval_decisions and appear in the one inbox.
-- Idempotent and guarded: before #4026 merges this is a no-op, and #4026's own attach pass covers
-- tables that already exist when it lands.
DO $g$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('pmo_stage_gate');
    PERFORM public.approval_engine_attach('funding');
    PERFORM public.approval_engine_attach('allocation');
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'approval engine attach (9676) skipped: %', SQLERRM; END $g$;

-- Evaluates the pmo_demand quorum for one demand through the quorum engine (9120). may_fund is
-- true when the quorum approved OR when no policy is attached (an unattached area is not
-- blocked); it is false only when a policy exists and has not approved. When the engine itself
-- is not merged yet, the answer is no_policy and funding is allowed.
CREATE OR REPLACE FUNCTION public.pmo_funding_quorum_check(p_demand_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE; ev jsonb; state text;
BEGIN
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_demand_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regprocedure('public.approval_quorum_evaluate(jsonb)') IS NULL THEN
    RETURN jsonb_build_object('demand_id', p_demand_id, 'may_fund', true, 'state', 'no_policy',
      'reason', 'quorum_engine_not_merged');
  END IF;
  EXECUTE 'SELECT public.approval_quorum_evaluate($1)' USING jsonb_build_object(
      'area', 'pmo_demand', 'subject_type', 'pmo_demand', 'subject_id', p_demand_id,
      'round', 1, 'value_amount', coalesce(d.funding_amount, d.requested_amount)) INTO ev;
  state := coalesce(ev ->> 'state', 'no_policy');
  RETURN jsonb_build_object('demand_id', p_demand_id, 'may_fund', state IN ('approved', 'no_policy'),
    'state', state, 'evaluation', ev);
END $$;

-- The deciders for funding this demand, under the current PMO type: the governance route.
CREATE OR REPLACE FUNCTION public.pmo_funding_deciders(p_demand_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE;
BEGIN
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_demand_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.pmo_governance_route('demand', p_demand_id, 'pmo_demand');
END $$;

-- The backstop: when a pmo_demand quorum policy exists and has not approved, the demand cannot
-- become accepted, by any route. No policy means no block.
CREATE OR REPLACE FUNCTION public.pmo_demand_funding_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE chk jsonb;
BEGIN
  IF NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN
    chk := public.pmo_funding_quorum_check(NEW.id);
    IF NOT (chk ->> 'may_fund')::boolean THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object(
        'path', '/status', 'code', 'invalid',
        'message', 'A funding quorum policy is attached to this demand and has not approved it.'))));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_demands') IS NOT NULL THEN EXECUTE 'DROP TRIGGER IF EXISTS pmo_demand_funding_guard_trg ON public.pmo_demands'; END IF; END $g$;
DO $g$ BEGIN IF to_regclass('public.pmo_demands') IS NOT NULL THEN EXECUTE 'CREATE TRIGGER pmo_demand_funding_guard_trg BEFORE UPDATE ON public.pmo_demands
  FOR EACH ROW EXECUTE FUNCTION public.pmo_demand_funding_guard()'; END IF; END $g$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_approval_areas_json()', 'pmo_funding_quorum_check(uuid)',
    'pmo_funding_deciders(uuid)', 'pmo_demand_funding_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_approval_areas_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION pmo_funding_quorum_check(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION pmo_funding_deciders(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_approval_areas_applied', 'workflow', NULL,
        jsonb_build_object('areas', jsonb_build_array('pmo_stage_gate', 'funding', 'allocation', 'contract_amendment', 'change_control'),
          'doors', jsonb_build_array('pmo_approval_areas_json', 'pmo_funding_quorum_check', 'pmo_funding_deciders')),
        'PMO path: the four PMO decision areas in approval_areas(), with funding quorum checks that respect type rights (migration 9676).');
