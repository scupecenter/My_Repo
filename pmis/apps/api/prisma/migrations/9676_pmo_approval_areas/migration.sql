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

CREATE OR REPLACE FUNCTION approval_areas() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('key', 'workflow_task',      'table', 'workflow_steps',          'state_col', 'action',          'kind', 'level',  'name_en', 'Workflow tasks',            'name_ar', 'مهام سير العمل'),
    jsonb_build_object('key', 'register_record',    'table', 'register_records',        'state_col', 'state',           'kind', 'level',  'name_en', 'Register records',         'name_ar', 'سجلات السجلات'),
    jsonb_build_object('key', 'snag',               'table', 'snags',                   'state_col', 'status',          'kind', 'level',  'name_en', 'Snags',                     'name_ar', 'الملاحظات'),
    jsonb_build_object('key', 'snag_evidence',      'table', 'snag_photos',             'state_col', 'evidence_status', 'kind', 'single', 'name_en', 'Snag evidence',             'name_ar', 'أدلة الملاحظات'),
    jsonb_build_object('key', 'document_slot',      'table', 'document_slots',          'state_col', 'status',          'kind', 'single', 'name_en', 'Document slots',            'name_ar', 'مستندات'),
    jsonb_build_object('key', 'site_draft',         'table', 'site_drafts',             'state_col', 'status',          'kind', 'single', 'name_en', 'Site drafts',               'name_ar', 'مسودات المواقع'),
    jsonb_build_object('key', 'form_template',      'table', 'library_form_templates',  'state_col', 'status',          'kind', 'single', 'name_en', 'Library form templates',    'name_ar', 'قوالب النماذج'),
    jsonb_build_object('key', 'data_reset',         'table', 'data_reset_requests',     'state_col', 'status',          'kind', 'single', 'name_en', 'Data reset requests',       'name_ar', 'طلبات إعادة ضبط البيانات'),
    jsonb_build_object('key', 'access_request',     'table', 'access_requests',         'state_col', 'status',          'kind', 'single', 'name_en', 'Access requests',           'name_ar', 'طلبات الوصول'),
    jsonb_build_object('key', 'delay_period',       'table', 'task_delay_periods',      'state_col', 'status',          'kind', 'single', 'name_en', 'Delay periods',             'name_ar', 'فترات التأخير'),
    jsonb_build_object('key', 'structure_proposal', 'table', 'structure_proposals',     'state_col', 'status',          'kind', 'single', 'name_en', 'Structure proposals',       'name_ar', 'مقترحات الهيكل'),
    jsonb_build_object('key', 'import_intake',      'table', 'intake_staged',           'state_col', 'status',          'kind', 'single', 'name_en', 'Master import intake',      'name_ar', 'استلام الاستيراد'),
    jsonb_build_object('key', 'import_batch',       'table', 'import_batches',          'state_col', 'status',          'kind', 'level',  'name_en', 'Template import batches',   'name_ar', 'دفعات استيراد القوالب'),
    jsonb_build_object('key', 'email_change',       'table', 'email_change_requests',   'state_col', 'status',          'kind', 'single', 'name_en', 'Email change requests',     'name_ar', 'طلبات تغيير البريد'),
    jsonb_build_object('key', 'phone_change',       'table', 'phone_change_requests',   'state_col', 'status',          'kind', 'single', 'name_en', 'Phone change requests',     'name_ar', 'طلبات تغيير الهاتف'),
    jsonb_build_object('key', 'admin_override',     'table', 'admin_overrides',         'state_col', 'kind',            'kind', 'bypass', 'name_en', 'Direct and historical approval', 'name_ar', 'الاعتماد المباشر والتاريخي'),
    jsonb_build_object('key', 'pmo_demand',         'table',             'state_col', 'status',          'kind', 'level',  'name_en', 'PMO demands',               'name_ar', 'طلبات مكتب إدارة المشاريع'),
    jsonb_build_object('key', 'pmo_stage_gate',     'table','state_col', 'decision',        'kind', 'single', 'name_en', 'PMO stage gates',           'name_ar', 'بوابات مراحل مكتب إدارة المشاريع'),
    jsonb_build_object('key', 'pmo_allocation',     'table',         'state_col', 'status',          'kind', 'single', 'name_en', 'PMO allocations',           'name_ar', 'تخصيصات مكتب إدارة المشاريع'),
    jsonb_build_object('key', 'pmo_contract',       'table',           'state_col', 'state',           'kind', 'single', 'name_en', 'PMO contracts',             'name_ar', 'عقود مكتب إدارة المشاريع')
  )
$$;

-- The four PMO areas, for the API read. approval_areas() itself stays revoked from pmis_app,
-- exactly as #1948 grants it; this SECURITY DEFINER wrapper is the API's read door.
CREATE OR REPLACE FUNCTION public.pmo_approval_areas_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('areas', public.approval_areas(),
    'pmo_areas', (SELECT jsonb_agg(e) FROM jsonb_array_elements(public.approval_areas()) e
                  WHERE e ->> 'key' LIKE 'pmo\_%'))
$$;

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
  IF to_regproc('public.approval_quorum_evaluate(jsonb)') IS NULL THEN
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
  FOREACH f IN ARRAY ARRAY['approval_areas()', 'pmo_approval_areas_json()', 'pmo_funding_quorum_check(uuid)',
    'pmo_funding_deciders(uuid)', 'pmo_demand_funding_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_approval_areas_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION pmo_funding_quorum_check(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION pmo_funding_deciders(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION approval_areas() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_approval_areas_applied', 'workflow', NULL,
        jsonb_build_object('areas', jsonb_build_array('pmo_demand', 'pmo_stage_gate', 'pmo_allocation', 'pmo_contract'),
          'doors', jsonb_build_array('pmo_approval_areas_json', 'pmo_funding_quorum_check', 'pmo_funding_deciders')),
        'PMO path: the four PMO decision areas in approval_areas(), with funding quorum checks that respect type rights (migration 9676).');
