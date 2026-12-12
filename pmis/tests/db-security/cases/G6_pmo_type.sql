-- PMO type setting (migration 9629, PMO-13, decision PMO-D01): the global setting `pmo.type` (supportive, controlling,
-- directive or strategic, starting in controlling) and its doors. The type changes governance behavior only — who approves,
-- whether compliance is mandatory, whether the office manages directly — and never gates a feature or a setting.
-- pmo_type_get reads the effective type with its governance (the default when the row is missing); pmo_type_set switches it
-- (System Admin or a delegate of admin.settings edit for all regions, reason, audited `pmo_type_update`); pmo_governance is
-- the pure table of the four types. No direct write to the `settings` row is possible (the table policies and trigger of
-- 0072 keep every role out); the door is the only way in.
-- ADMIN: the System Admin. ALICE: CW Team Lead in Tripoli, no settings right. Every case is rolled back.

-- @case PMO-01
-- @title No context at all: pmo_type_get is refused
-- @category pmo-type
-- @expect error 42501 System Admin or a delegation covering admin.settings required
SELECT pmo_type_get();
-- @end

-- @case PMO-02
-- @title A person with no settings right cannot read the type
-- @category pmo-type
-- @actor ALICE
-- @region 1
-- @expect error 42501 System Admin or a delegation covering admin.settings required
SELECT pmo_type_get();
-- @end

-- @case PMO-03
-- @title The System Admin reads the type: controlling, governed by the PMO approval (positive control)
-- @category pmo-type
-- @actor ADMIN
-- @region *
-- @expect output ok
SELECT CASE WHEN (pmo_type_get() ->> 'type') = 'controlling'
  AND (pmo_type_get() -> 'governance' ->> 'approval_routing') = 'pmo_approval'
  AND (pmo_type_get() -> 'governance' ->> 'compliance_mandatory') = 'true' THEN 'ok' ELSE 'no' END;
-- @end

-- @case PMO-04
-- @title A person with no settings right cannot switch the type
-- @category pmo-type
-- @actor ALICE
-- @region 1
-- @expect error 42501
SELECT pmo_type_set('supportive', 'PMO-13 case: no rights');
-- @end

-- @case PMO-05
-- @title An unknown type is refused
-- @category pmo-type
-- @actor ADMIN
-- @region *
-- @expect error P0001 validation_failed
SELECT pmo_type_set('matrix', 'PMO-13 case: bad type');
-- @end

-- @case PMO-06
-- @title The System Admin switches the type and the answer names the new type and the previous one
-- @category pmo-type
-- @actor ADMIN
-- @region *
-- @expect output ok
SELECT CASE WHEN (j ->> 'type') = 'supportive' AND (j ->> 'previous_type') = 'controlling'
  AND (j -> 'governance' ->> 'approval_routing') = 'project'
  AND (j -> 'governance' ->> 'compliance_mandatory') = 'false' THEN 'ok' ELSE 'no' END
FROM (SELECT pmo_type_set('supportive', 'PMO-13 case: switch') AS j) s;
-- @end

-- @case PMO-07
-- @title The governance table: the four types, and no type gates a feature or a setting
-- @category pmo-type
-- @actor ADMIN
-- @region *
-- @expect output ok
SELECT CASE WHEN (pmo_governance('supportive') ->> 'approval_routing') = 'project'
  AND (pmo_governance('supportive') ->> 'compliance_mandatory') = 'false'
  AND (pmo_governance('supportive') ->> 'direct_management') = 'false'
  AND (pmo_governance('supportive') ->> 'decision_rights') = 'project'
  AND (pmo_governance('controlling') ->> 'approval_routing') = 'pmo_approval'
  AND (pmo_governance('controlling') ->> 'compliance_mandatory') = 'true'
  AND (pmo_governance('controlling') ->> 'direct_management') = 'false'
  AND (pmo_governance('directive') ->> 'approval_routing') = 'pmo_decides'
  AND (pmo_governance('directive') ->> 'direct_management') = 'true'
  AND (pmo_governance('strategic') ->> 'approval_routing') = 'portfolio_board'
  AND (pmo_governance('strategic') ->> 'decision_rights') = 'portfolio_board'
  AND (SELECT bool_and((pmo_governance(t) ->> 'gates_features') = 'false' AND (pmo_governance(t) ->> 'gates_settings') = 'false')
         FROM unnest(ARRAY['supportive', 'controlling', 'directive', 'strategic']) AS t)
  THEN 'ok' ELSE 'no' END;
-- @end

-- @case PMO-08
-- @title pmo_governance, pmo_types_all, pmo_type_get, pmo_type_set: SECURITY DEFINER, owner sham_definer, search_path fixed, PUBLIC revoked, EXECUTE for pmis_app
-- @category pmo-type
-- @expect output ok
SELECT CASE WHEN count(*) = 4 THEN 'ok' ELSE 'no' END
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('pmo_governance', 'pmo_types_all', 'pmo_type_get', 'pmo_type_set')
  AND p.prosecdef
  AND pg_get_userbyid(p.proowner) = 'sham_definer'
  AND (coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=pg_catalog, public'])
  AND NOT has_function_privilege('public', p.oid, 'EXECUTE')
  AND has_function_privilege('pmis_app', p.oid, 'EXECUTE');
-- @end

-- @case PMO-09
-- @title Governance limits (P5): a person with no settings right cannot read them
-- @category pmo-type
-- @actor ALICE
-- @region 1
-- @expect error 42501 System Admin or a delegation covering admin.settings required
SELECT pmo_governance_limits_json();
-- @end

-- @case PMO-10
-- @title Governance limits (P5): all enforcement OFF by default; check doors answer enforced=false
-- @category pmo-type
-- @actor ADMIN
-- @region *
-- @expect output ok
SELECT CASE WHEN (pmo_governance_limits_json() ->> 'enabled') = 'false'
  AND (pmo_governance_limits_json() -> 'financial_delegation' ->> 'enabled') = 'false'
  AND (pmo_governance_limits_json() -> 'tolerances' ->> 'enabled') = 'false'
  AND (pmo_governance_limits_json() -> 'risk' ->> 'enabled') = 'false'
  AND (pmo_delegation_check('project_manager', 999999, 'LYD') ->> 'enforced') = 'false'
  AND (pmo_tolerance_check('cost_pct', 99) ->> 'enforced') = 'false'
  AND (pmo_risk_check(999999, 0) ->> 'enforced') = 'false' THEN 'ok' ELSE 'no' END;
-- @end
