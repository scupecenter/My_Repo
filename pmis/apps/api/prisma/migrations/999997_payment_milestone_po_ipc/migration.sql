-- 999997: Payment Milestone linked to contract/PO/IPC (Ahmed, Coding priority 1, 2026-12-25).
--
-- Gap closed: a milestone weight was display only (10030) and no payment milestone linked a
-- tranche to an existing contract/order/IPC (payment_milestone/IPC search on main: zero).
-- Built only over the existing tables/services, no parallel table, register or engine:
--   * A payment-milestone tranche is an existing Invoices register record carrying the new
--     optional fields milestone_code (workflow milestone/stage code), contract_id
--     (pmo_contracts) and payment_milestone_pct, beside the existing procurement_record_id
--     (the PO/order). An IPC (Interim Payment Certificate) is the same record with the new
--     InvoiceKind value 'IPC' plus ipc_no; saving one emits through the one existing
--     automation_emit_event intake into automation_event_outbox (dedupe per record version).
--   * Optional from Settings: finance_hub.payment_milestones (default OFF, fields inert,
--     nothing validated or emitted) and finance_hub.payment_milestone_weight_computational
--     (default OFF, milestone weight stays display only; ON, it counts computationally in
--     the earned-weight figure of GET /finance-hub/payment-milestones, feeding EVM reading
--     without changing task-weight progress math).
--   * When ON, the API refuses (422, save rolls back) a tranche whose milestone does not
--     exist in a published workflow version, whose order/contract does not exist, whose
--     percent is outside (0,100], or whose cumulative percent for the milestone on the
--     order exceeds 100.
-- Only ui_features_seed()/ui_features_validate() are patched in place (idempotent, anchors
-- checked, written to survive the other finance_hub patches, as 1065). No new table, no
-- permission change. Contract 0.15.999997. Mirror: db/sql/999997_payment_milestone_po_ipc.sql
-- (byte-identical; check-mirrors.sh enforces it).
-- FOLDED from the duplicate payment carrier #4451 (its migration 999695
-- collided with the change-control 999695 of #4444/#4447 and is not
-- used; this carrier is the payment survivor, #4451 closes only after
-- both survivors merge with a 100% no-loss proof): the WBS-milestone
-- payment leg -- pmo_wbs_nodes payment columns + CHECK link guard,
-- stage_definitions.weight_computational opt-in, payment_milestone_validate
-- (valid PO + approved IPC naming that PO and covering the amount +
-- independent approval, authority matrix consulted when enabled),
-- payment_milestone_transition door (approve/pay/close, creator never
-- approves, no pay/close without all three), the WBS guard (dictionary
-- on publish + no direct pay/close bypass), milestone_weighted_progress
-- (null while no computational weight is configured; EVM stays the
-- pmo_evm_status answer) and payment_milestone_auto_date (CPM,
-- predecessors, milestone-task actual; approved baseline variance
-- read-only). The pmo.project_orchestration settings seed/reader and
-- readiness/emit definitions are identical to survivor #4450 (999715,
-- orchestration half); the transition door is active while either
-- finance_hub.payment_milestones or pmo.project_orchestration
-- (enabled + payment_milestone.enabled) is on. can_execute hard false.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE src text; blk text := $blk$
      IF s ? 'payment_milestones' AND jsonb_typeof(s -> 'payment_milestones') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/finance_hub/payment_milestones', 'invalid', 'On or off.');
      END IF;
      IF s ? 'payment_milestone_weight_computational' AND jsonb_typeof(s -> 'payment_milestone_weight_computational') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/finance_hub/payment_milestone_weight_computational', 'invalid', 'On or off.');
      END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('payment_milestones' IN src) = 0 THEN
    IF position('"block_payment": false' IN src) > 0 THEN
      src := replace(src, '"block_payment": false',
        '"block_payment": false, "payment_milestones": false, "payment_milestone_weight_computational": false');
    ELSIF position('"block_payment": true' IN src) > 0 THEN
      src := replace(src, '"block_payment": true',
        '"block_payment": true, "payment_milestones": false, "payment_milestone_weight_computational": false');
    ELSE
      RAISE EXCEPTION 'ui_features_seed(): the finance_hub block_payment seed is missing';
    END IF;
    EXECUTE src;
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('payment_milestones' IN src) = 0 THEN
    IF position('''match_tolerance_pct'', ''block_payment'')' IN src) = 0
       OR position(E'      IF s ? ''settle_warn_days'' THEN' IN src) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate(): the finance_hub block is missing';
    END IF;
    src := replace(src, '''match_tolerance_pct'', ''block_payment'')',
      '''match_tolerance_pct'', ''block_payment'', ''payment_milestones'', ''payment_milestone_weight_computational'')');
    src := replace(src, E'      IF s ? ''settle_warn_days'' THEN', blk || E'      IF s ? ''settle_warn_days'' THEN');
    EXECUTE src;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- IPC over the existing Invoices register: a kind, not a new register.
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('InvoiceKind', 'IPC', 'IPC (Interim Payment Certificate)', 'شهادة دفع مرحلية (IPC)', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- The optional link fields on the existing Invoices register (form is generated from these).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'milestone_code',        'Payment milestone (code)',       'معلم الدفع (الرمز)',          'text',   false, false, false, NULL, true,  'Payment milestone', 140, NULL),
  ('invoices', 'contract_id',           'Contract (id)',                  'العقد (المعرف)',              'text',   false, false, false, NULL, false, 'Payment milestone', 150, NULL),
  ('invoices', 'payment_milestone_pct', 'Payment milestone %',            'نسبة معلم الدفع %',           'number', false, false, false, NULL, true,  'Payment milestone', 160, NULL),
  ('invoices', 'ipc_no',                'IPC No.',                        'رقم شهادة الدفع (IPC)',       'text',   false, false, false, NULL, true,  'Payment milestone', 170, NULL)
ON CONFLICT (register_key, code) DO NOTHING;


-- ------------------------------------------------------------ folded #4451
-- ------------------------------------------------------------ settings
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('pmo.project_orchestration',
   '{"enabled": false, "require_plc_package": true, "require_initiation_plans": true, "initiation_plan_domains": ["risk", "resource", "quality", "communications"], "require_wbs": true, "require_wbs_dictionary": true, "require_stage_gates": true, "stage_gate_keys": ["idea", "business_case", "plan"], "require_steering": true, "payment_milestone": {"enabled": true, "require_po": true, "require_ipc": true, "require_approval": true, "weight_group": null}, "can_execute": false}'::jsonb,
   'Project establishment orchestration (PLC -> initiation plans -> WBS -> stage gates -> steering) and payment milestones (folded from duplicate #4451 into survivors #4450/#4452). Off by default; every require_* defaults true. Edited only through admin_save_setting.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.project_orchestration', 'pmo', 'object',
   '{"enabled": false, "require_plc_package": true, "require_initiation_plans": true, "initiation_plan_domains": ["risk", "resource", "quality", "communications"], "require_wbs": true, "require_wbs_dictionary": true, "require_stage_gates": true, "stage_gate_keys": ["idea", "business_case", "plan"], "require_steering": true, "payment_milestone": {"enabled": true, "require_po": true, "require_ipc": true, "require_approval": true, "weight_group": null}, "can_execute": false}'::jsonb,
   'admin_save_setting', '/settings/approval-limits',
   'Project establishment orchestration and payment milestones (folded from duplicate #4451 into survivors #4450/#4452): the PLC -> initiation plans -> WBS -> stage gates -> steering chain enforced at activation, and PO/IPC-linked payment milestones with optional computational weight. Off by default.',
   'settings registry project orchestration key (999715/999997)', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_plc_package","require_initiation_plans","require_wbs","require_stage_gates","require_steering","payment_milestone","can_execute"]}'::jsonb,
   '{"control":"json","section":"pmo/governance","label_en":"Project orchestration & payment milestones","label_ar":"تنسيق تأسيس المشروع ومراحل الدفع","order":104}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/approval-limits","en":"Approval limits and PMO governance settings","ar":"حدود الاعتماد وإعدادات حوكمة PMO"},{"surface":"api","route":"pmo/plc-creation","en":"PLC initiation and activation doors","ar":"أبواب بدء PLC والتفعيل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.project_orchestration_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"enabled": false, "require_plc_package": true, "require_initiation_plans": true, "initiation_plan_domains": ["risk", "resource", "quality", "communications"], "require_wbs": true, "require_wbs_dictionary": true, "require_stage_gates": true, "stage_gate_keys": ["idea", "business_case", "plan"], "require_steering": true, "payment_milestone": {"enabled": true, "require_po": true, "require_ipc": true, "require_approval": true, "weight_group": null}, "can_execute": false}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.project_orchestration';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  -- can_execute is never configurable: hard false whatever was stored.
  RETURN (d || v) || jsonb_build_object(
    'payment_milestone', (d -> 'payment_milestone') || coalesce(v -> 'payment_milestone', '{}'::jsonb),
    'can_execute', false);
END $$;

-- ------------------------------------------------- payment milestone columns
-- On the existing WBS node; PO/IPC are logical register-record links with no
-- FK (9636 precedent: register rows are versioned and reset with the site).
ALTER TABLE public.pmo_wbs_nodes
  ADD COLUMN IF NOT EXISTS payment_milestone boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'draft'
    CHECK (payment_status IN ('draft', 'approved', 'paid', 'closed', 'cancelled')),
  ADD COLUMN IF NOT EXISTS payment_amount numeric(19,2) CHECK (payment_amount IS NULL OR payment_amount >= 0),
  ADD COLUMN IF NOT EXISTS payment_currency text CHECK (payment_currency IS NULL OR payment_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS po_record_id uuid,
  ADD COLUMN IF NOT EXISTS ipc_record_id uuid,
  ADD COLUMN IF NOT EXISTS payment_approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payment_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_paid_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_wbs_nodes_payment_link_guard'
                 AND conrelid = 'public.pmo_wbs_nodes'::regclass) THEN
    ALTER TABLE public.pmo_wbs_nodes ADD CONSTRAINT pmo_wbs_nodes_payment_link_guard CHECK (
      (payment_status <> 'approved' OR payment_approved_by IS NOT NULL)
      AND (payment_status NOT IN ('paid', 'closed')
           OR (po_record_id IS NOT NULL AND ipc_record_id IS NOT NULL
               AND payment_approved_by IS NOT NULL AND payment_paid_at IS NOT NULL)));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS pmo_wbs_nodes_payment_idx
  ON public.pmo_wbs_nodes (site_id, payment_status) WHERE payment_milestone AND removed_at IS NULL;

-- Opt-in computational weight over the 10030 display weight.
ALTER TABLE public.stage_definitions
  ADD COLUMN IF NOT EXISTS weight_computational boolean NOT NULL DEFAULT false;

-- ------------------------------------------------------------ readiness
CREATE OR REPLACE FUNCTION public.project_orchestration_readiness(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  proj public.projects%ROWTYPE; pkg public.plc22_initiation_packages%ROWTYPE;
  missing text[] := '{}'; plans jsonb := '{}'::jsonb; gates jsonb := '{}'::jsonb;
  dom text; gk text; ok boolean; wbs_count int; dict_missing int; steering_ok boolean;
BEGIN
  SELECT * INTO proj FROM public.projects WHERE id = p_project;
  IF proj.id IS NULL THEN
    RETURN jsonb_build_object('project_id', p_project, 'enabled', (st ->> 'enabled')::boolean,
      'ready', false, 'missing', jsonb_build_array('project'), 'can_execute', false);
  END IF;
  SELECT * INTO pkg FROM public.plc22_initiation_packages
   WHERE project_id = p_project AND status IN ('approved_inactive', 'active')
   ORDER BY updated_at DESC LIMIT 1;
  IF (st ->> 'require_plc_package')::boolean AND pkg.id IS NULL THEN
    missing := missing || 'plc_package'::text;
  END IF;
  IF (st ->> 'require_initiation_plans')::boolean THEN
    FOR dom IN SELECT jsonb_array_elements_text(coalesce(st -> 'initiation_plan_domains', '[]'::jsonb)) LOOP
      SELECT EXISTS (SELECT 1 FROM public.initiation_ai_drafts d
                      WHERE d.domain = dom AND d.status = 'approved'
                        AND (d.project_ref IN (p_project::text, proj.code)
                             OR (pkg.id IS NOT NULL AND d.initiation_card_ref = pkg.id::text)))
        INTO ok;
      plans := plans || jsonb_build_object(dom, ok);
      IF NOT ok THEN missing := missing || ('initiation_plan:' || dom); END IF;
    END LOOP;
  END IF;
  SELECT count(*), count(*) FILTER (WHERE n.node_kind IN ('work_package', 'milestone')
        AND (nullif(btrim(coalesce(n.dictionary_description, '')), '') IS NULL
             OR nullif(btrim(coalesce(n.acceptance_criteria, '')), '') IS NULL))
    INTO wbs_count, dict_missing
    FROM public.pmo_wbs_nodes n JOIN public.sites s ON s.id = n.site_id
   WHERE s.project_id = p_project AND n.removed_at IS NULL;
  IF (st ->> 'require_wbs')::boolean AND wbs_count = 0 THEN
    missing := missing || 'wbs'::text;
  END IF;
  IF (st ->> 'require_wbs')::boolean AND (st ->> 'require_wbs_dictionary')::boolean
     AND wbs_count > 0 AND dict_missing > 0 THEN
    missing := missing || 'wbs_dictionary'::text;
  END IF;
  IF (st ->> 'require_stage_gates')::boolean THEN
    FOR gk IN SELECT jsonb_array_elements_text(coalesce(st -> 'stage_gate_keys', '[]'::jsonb)) LOOP
      SELECT (SELECT d.decision FROM public.pmo_stage_gate_decisions d
               WHERE d.gate_key = gk AND d.subject_kind = 'project' AND d.subject_id = p_project
               ORDER BY d.round DESC LIMIT 1) = 'go' INTO ok;
      gates := gates || jsonb_build_object(gk, coalesce(ok, false));
      IF NOT coalesce(ok, false) THEN missing := missing || ('stage_gate:' || gk); END IF;
    END LOOP;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.steering_committees c
                  WHERE c.enabled AND c.scope_kind = 'project' AND c.project_code = proj.code)
      OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                  WHERE c.project_id = p_project AND c.status IN ('formed', 'active'))
    INTO steering_ok;
  IF (st ->> 'require_steering')::boolean AND NOT steering_ok THEN
    missing := missing || 'steering'::text;
  END IF;
  RETURN jsonb_build_object('project_id', p_project, 'project_code', proj.code,
    'enabled', (st ->> 'enabled')::boolean, 'ready', cardinality(missing) = 0,
    'missing', to_jsonb(missing),
    'settings', st,
    'checks', jsonb_build_object('plc_package', pkg.id IS NOT NULL,
      'initiation_plans', plans, 'wbs_nodes', wbs_count,
      'wbs_dictionary_missing', dict_missing, 'stage_gates', gates,
      'steering', steering_ok),
    'can_execute', false);
END $$;

-- Signed-in read door: project membership or System Admin, nothing wider.
CREATE OR REPLACE FUNCTION public.project_orchestration_readiness_json(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR EXISTS (SELECT 1 FROM public.project_members pm
                      WHERE pm.project_id = p_project AND pm.user_id = actor)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN public.project_orchestration_readiness(p_project);
END $$;

-- ------------------------------------------------------------ emit (once)
CREATE OR REPLACE FUNCTION public.project_orchestration_emit(
  p_project uuid, p_event text, p_dedupe text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inserted boolean := false; emit jsonb; v_dedupe text;
BEGIN
  IF NOT (public.project_orchestration_settings() ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'disabled', 'event', p_event, 'can_execute', false);
  END IF;
  -- Item 19: automation_event_outbox is the ONE automation queue. The
  -- integration outbox is for ERP linkage and never carries this event;
  -- project_created and the founding emit share the canonical dedupe
  -- 'project-initiation:<project>', so the same founding emitted by two
  -- doors is one Outbox row, never two.
  v_dedupe := CASE WHEN p_event = 'project_created'
                   THEN 'project-initiation:' || p_project::text ELSE p_dedupe END;
  IF EXISTS (SELECT 1 FROM public.audit_log
              WHERE action = 'project_orchestration_' || p_event
                AND entity_id = p_project::text
                AND after ->> 'dedupe_key' = v_dedupe) THEN
    RETURN jsonb_build_object('status', 'duplicate', 'event', p_event,
      'dedupe_key', v_dedupe, 'can_execute', false);
  END IF;
  emit := public.automation_emit_event('pmo', 'project_orchestration_' || p_event,
    coalesce(p_payload, '{}'::jsonb) || jsonb_build_object(
      'occurrence_key', v_dedupe, 'event', p_event,
      'project_id', p_project::text, 'can_execute', false), v_dedupe);
  IF coalesce(emit ->> 'status', '') IN ('off', 'suppressed') THEN
    -- OFF gate spoke: no audit marker, so a later re-emit after the admin
    -- enables the intake is not lost as a false duplicate.
    RETURN jsonb_build_object('status', emit ->> 'status', 'event', p_event,
      'dedupe_key', v_dedupe, 'emit', emit, 'can_execute', false);
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  SELECT 'project_orchestration_' || p_event, 'project', p_project::text,
         coalesce(p_payload, '{}'::jsonb) || jsonb_build_object(
           'dedupe_key', v_dedupe, 'can_execute', false,
           'readiness', public.project_orchestration_readiness(p_project)),
         'Project orchestration event ' || p_event || ' (migration 999715/999997).'
   WHERE NOT EXISTS (SELECT 1 FROM public.audit_log
                      WHERE action = 'project_orchestration_' || p_event
                        AND entity_id = p_project::text
                        AND after ->> 'dedupe_key' = v_dedupe);
  inserted := FOUND;
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'emitted' ELSE 'duplicate' END,
    'event', p_event, 'dedupe_key', v_dedupe, 'emit', emit, 'can_execute', false);
END $$;

-- Form the steering_committees row for an approved package when absent.
CREATE OR REPLACE FUNCTION public.project_orchestration_ensure_steering(p_package uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  pkg public.plc22_initiation_packages%ROWTYPE; proj public.projects%ROWTYPE;
  v_code text; v_id uuid; plc_committee uuid;
BEGIN
  IF NOT ((st ->> 'enabled')::boolean AND (st ->> 'require_steering')::boolean) THEN
    RETURN NULL; END IF;
  SELECT * INTO pkg FROM public.plc22_initiation_packages WHERE id = p_package;
  IF pkg.id IS NULL OR pkg.project_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO proj FROM public.projects WHERE id = pkg.project_id;
  IF proj.id IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM public.steering_committees
   WHERE scope_kind = 'project' AND project_code = proj.code ORDER BY created_at LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_code := left('p-' || lower(regexp_replace(proj.code, '[^A-Za-z0-9_-]', '-', 'g')), 64);
  INSERT INTO public.steering_committees (code, name_en, scope_kind, project_code, created_by)
  VALUES (v_code, 'Steering Committee - ' || proj.name_en, 'project', proj.code, pkg.created_by)
  ON CONFLICT (code) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.steering_committees WHERE code = v_code;
  END IF;
  SELECT id INTO plc_committee FROM public.plc22_steering_committees WHERE package_id = pkg.id;
  IF v_id IS NOT NULL AND plc_committee IS NOT NULL THEN
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status)
    SELECT v_id, m.user_id,
           CASE WHEN m.interest = 'executive' THEN 'sponsor' ELSE 'member' END, 'active'
      FROM public.plc22_steering_members m
     WHERE m.committee_id = plc_committee AND m.status = 'active'
    ON CONFLICT (committee_id, user_id) DO NOTHING;
  END IF;
  RETURN v_id;
END $$;

-- ------------------------------------------------------------ triggers: chain
CREATE OR REPLACE FUNCTION public.project_orchestration_project_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.project_orchestration_settings(); r jsonb;
BEGIN
  -- grant-gate: trigger guard on projects; refuses activation while the
  -- orchestration chain is incomplete, beside the 12085 guard.
  IF (st ->> 'enabled')::boolean AND NOT public.app_is_seeding()
     AND NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status <> 'active') THEN
    r := public.project_orchestration_readiness(NEW.id);
    IF NOT coalesce((r ->> 'ready')::boolean, false) THEN
      -- PMO-06 one guard (folded project_activation_chain_guard): refuse
      -- exactly when readiness says not ready, naming its machine keys.
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/status', 'invalid',
          'Activation refused by project orchestration; missing: '
          || coalesce((SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(r -> 'missing') x), '')
          || '.'))));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projects_orchestration_guard ON public.projects;
CREATE TRIGGER projects_orchestration_guard
  BEFORE INSERT OR UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_project_guard();

CREATE OR REPLACE FUNCTION public.project_orchestration_project_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Founding chain first (folded projects_initiation_orchestration
    -- trigger): PLC package, plans, WBS, stage gates, steering, in the
    -- same transaction as the project insert, by any door.
    IF coalesce(current_setting('app.initiation_orchestration', true), '') <> '1'
       AND NOT public.app_is_seeding()
       AND to_regprocedure('public.project_initiation_orchestrate(uuid)') IS NOT NULL THEN
      PERFORM public.project_initiation_orchestrate(NEW.id);
    END IF;
    PERFORM public.project_orchestration_emit(NEW.id, 'project_created',
      'orchestration:project_created:' || NEW.id::text,
      jsonb_build_object('project_code', NEW.code, 'status', NEW.status));
  ELSIF NEW.status = 'active' AND OLD.status <> 'active' THEN
    PERFORM public.project_orchestration_emit(NEW.id, 'project_activated',
      'orchestration:project_activated:' || NEW.id::text,
      jsonb_build_object('project_code', NEW.code, 'status', NEW.status));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projects_orchestration_event ON public.projects;
CREATE TRIGGER projects_orchestration_event
  AFTER INSERT OR UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_project_event();

CREATE OR REPLACE FUNCTION public.project_orchestration_package_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE dom text;
BEGIN
  IF NEW.project_id IS NULL THEN RETURN NEW; END IF;
  -- Founding chain on package link/approval (folded
  -- plc22_packages_initiation_orchestration trigger).
  IF coalesce(current_setting('app.initiation_orchestration', true), '') <> '1'
     AND NOT public.app_is_seeding()
     AND to_regprocedure('public.project_initiation_orchestrate(uuid)') IS NOT NULL THEN
    PERFORM public.project_initiation_orchestrate(NEW.project_id);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.project_orchestration_emit(NEW.project_id, 'plc_package_' || NEW.status,
      'orchestration:plc_package:' || NEW.id::text || ':' || NEW.status || ':' || NEW.version::text,
      jsonb_build_object('package_id', NEW.id, 'status', NEW.status));
    IF NEW.status = 'approved_inactive' THEN
      PERFORM public.project_orchestration_ensure_steering(NEW.id);
      FOR dom IN SELECT jsonb_array_elements_text(coalesce(
          public.project_orchestration_settings() -> 'initiation_plan_domains', '[]'::jsonb)) LOOP
        PERFORM public.project_orchestration_emit(NEW.project_id, 'initiation_plan_required',
          'orchestration:initiation_plan_required:' || NEW.id::text || ':' || dom,
          jsonb_build_object('package_id', NEW.id, 'domain', dom));
      END LOOP;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS plc22_packages_orchestration_event ON public.plc22_initiation_packages;
CREATE TRIGGER plc22_packages_orchestration_event
  AFTER INSERT OR UPDATE OF project_id, status ON public.plc22_initiation_packages
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_package_event();

CREATE OR REPLACE FUNCTION public.project_orchestration_plan_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE proj uuid;
BEGIN
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    SELECT id INTO proj FROM public.projects
     WHERE id::text = NEW.project_ref OR code = NEW.project_ref LIMIT 1;
    IF proj IS NOT NULL THEN
      PERFORM public.project_orchestration_emit(proj, 'initiation_plan_approved',
        'orchestration:initiation_plan_approved:' || NEW.id::text,
        jsonb_build_object('draft_id', NEW.id, 'domain', NEW.domain));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS initiation_drafts_orchestration_event ON public.initiation_ai_drafts;
CREATE TRIGGER initiation_drafts_orchestration_event
  AFTER UPDATE OF status ON public.initiation_ai_drafts
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_plan_event();

CREATE OR REPLACE FUNCTION public.project_orchestration_gate_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.subject_kind = 'project' THEN
    PERFORM public.project_orchestration_emit(NEW.subject_id, 'stage_gate_decided',
      'orchestration:stage_gate_decided:' || NEW.id::text,
      jsonb_build_object('decision_id', NEW.id, 'gate_key', NEW.gate_key,
        'decision', NEW.decision, 'round', NEW.round));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS stage_gate_decisions_orchestration_event ON public.pmo_stage_gate_decisions;
CREATE TRIGGER stage_gate_decisions_orchestration_event
  AFTER INSERT ON public.pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_gate_event();

-- ------------------------------------------- payment milestone validation
CREATE OR REPLACE FUNCTION public.payment_milestone_validate(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  pay jsonb := st -> 'payment_milestone';
  n public.pmo_wbs_nodes%ROWTYPE; po record; ipc record; missing text[] := '{}';
  authority jsonb; plan_row jsonb; proj_code text;
BEGIN
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node AND removed_at IS NULL;
  IF n.id IS NULL THEN
    RETURN jsonb_build_object('node_id', p_node, 'valid', false,
      'missing', jsonb_build_array('milestone'), 'can_execute', false);
  END IF;
  IF NOT n.payment_milestone THEN missing := missing || 'payment_milestone'::text; END IF;
  IF (pay ->> 'require_po')::boolean THEN
    IF n.po_record_id IS NULL THEN
      missing := missing || 'po'::text;
    ELSE
      SELECT r.id, r.entity_id, r.site_id, r.state, r.data INTO po
        FROM public.register_records r
       WHERE r.register_key = 'procurement'
         AND (r.id = n.po_record_id OR r.entity_id = n.po_record_id)
       ORDER BY r.version_no DESC LIMIT 1;
      IF po.id IS NULL OR po.site_id IS DISTINCT FROM n.site_id
         OR lower(coalesce(po.data ->> 'po_state', po.data ->> 'state', po.state, ''))
            IN ('draft', 'cancelled', 'canceled', 'rejected') THEN
        missing := missing || 'valid_po'::text;
      END IF;
    END IF;
  END IF;
  IF (pay ->> 'require_ipc')::boolean THEN
    IF n.ipc_record_id IS NULL THEN
      missing := missing || 'ipc'::text;
    ELSE
      SELECT r.id, r.entity_id, r.site_id, r.state, r.data INTO ipc
        FROM public.register_records r
       WHERE r.register_key = 'invoices'
         AND (r.id = n.ipc_record_id OR r.entity_id = n.ipc_record_id)
       ORDER BY r.version_no DESC LIMIT 1;
      IF ipc.id IS NULL OR ipc.site_id IS DISTINCT FROM n.site_id
         OR coalesce(ipc.data ->> 'invoice_state', '') NOT IN ('Approved', 'Paid') THEN
        missing := missing || 'approved_ipc'::text;
      ELSIF n.po_record_id IS NOT NULL
         AND coalesce(ipc.data ->> 'procurement_record_id', '')
             NOT IN (n.po_record_id::text, coalesce(po.id::text, ''), coalesce(po.entity_id::text, '')) THEN
        missing := missing || 'ipc_po_link'::text;
      ELSIF n.payment_amount IS NOT NULL
         AND coalesce(nullif(ipc.data ->> 'amount', '')::numeric, 0) < n.payment_amount THEN
        missing := missing || 'ipc_amount'::text;
      END IF;
    END IF;
  END IF;
  IF (pay ->> 'require_approval')::boolean THEN
    IF n.payment_approved_by IS NULL OR n.payment_approved_at IS NULL THEN
      missing := missing || 'approval'::text;
    ELSIF n.payment_approved_by = n.created_by THEN
      missing := missing || 'independent_approval'::text;
    END IF;
    SELECT s.value INTO authority FROM public.settings s WHERE s.key = 'governance.authority_matrix';
    IF coalesce((authority ->> 'enabled')::boolean, false) THEN
      SELECT e INTO plan_row FROM jsonb_array_elements(coalesce(authority -> 'rows', '[]'::jsonb)) e
       WHERE e ->> 'kind' = 'plan' LIMIT 1;
      IF coalesce((plan_row ->> 'always_committee')::boolean, false) THEN
        SELECT p.code INTO proj_code FROM public.sites s
          JOIN public.projects p ON p.id = s.project_id WHERE s.id = n.site_id;
        IF proj_code IS NULL OR NOT EXISTS (SELECT 1 FROM public.steering_committees c
             WHERE c.enabled AND c.scope_kind = 'project' AND c.project_code = proj_code) THEN
          missing := missing || 'steering_committee'::text;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('node_id', n.id, 'valid', cardinality(missing) = 0,
    'missing', to_jsonb(missing), 'payment_status', n.payment_status,
    'amount', n.payment_amount, 'currency', n.payment_currency, 'can_execute', false);
END $$;

-- The one transition door. A human approves, pays and closes; AI never does.
CREATE OR REPLACE FUNCTION public.payment_milestone_transition(
  p_node uuid, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  actor uuid := public.app_actor(); n public.pmo_wbs_nodes%ROWTYPE; v jsonb; proj uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (((st ->> 'enabled')::boolean
          AND coalesce((st #>> '{payment_milestone,enabled}')::boolean, false))
       OR coalesce((public.ui_features_json() -> 'sections' -> 'finance_hub'
                    ->> 'payment_milestones')::boolean, false)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_action NOT IN ('approve', 'pay', 'close') THEN
    RAISE EXCEPTION 'payment milestone: action must be approve, pay or close'
      USING ERRCODE = 'check_violation'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'payment milestone: reason required' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node AND removed_at IS NULL FOR UPDATE;
  IF n.id IS NULL OR NOT n.payment_milestone THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_action = 'approve' THEN
    IF n.payment_status <> 'draft' THEN
      RAISE EXCEPTION 'payment milestone: only a draft milestone is approved'
        USING ERRCODE = 'check_violation'; END IF;
    IF actor = n.created_by THEN
      RAISE EXCEPTION 'payment milestone: creator cannot approve their own milestone'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.pmo_wbs_nodes SET payment_status = 'approved',
      payment_approved_by = actor, payment_approved_at = now(),
      version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = n.id RETURNING * INTO n;
  ELSIF p_action = 'pay' THEN
    IF n.payment_status <> 'approved' THEN
      RAISE EXCEPTION 'payment milestone: only an approved milestone is paid'
        USING ERRCODE = 'check_violation'; END IF;
    v := public.payment_milestone_validate(n.id);
    IF NOT (v ->> 'valid')::boolean THEN
      RAISE EXCEPTION 'payment milestone: payment refused, missing %',
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v -> 'missing') x)
        USING ERRCODE = 'check_violation'; END IF;
    UPDATE public.pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now(),
      version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = n.id RETURNING * INTO n;
  ELSE
    IF n.payment_status <> 'paid' THEN
      RAISE EXCEPTION 'payment milestone: only a paid milestone is closed'
        USING ERRCODE = 'check_violation'; END IF;
    v := public.payment_milestone_validate(n.id);
    IF NOT (v ->> 'valid')::boolean THEN
      RAISE EXCEPTION 'payment milestone: closure refused, missing %',
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v -> 'missing') x)
        USING ERRCODE = 'check_violation'; END IF;
    UPDATE public.pmo_wbs_nodes SET payment_status = 'closed',
      version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = n.id RETURNING * INTO n;
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = n.site_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('payment_milestone_' || p_action, 'pmo_wbs_node', n.id::text, actor,
          jsonb_build_object('payment_status', n.payment_status, 'can_execute', false),
          btrim(p_reason));
  IF proj IS NOT NULL THEN
    PERFORM public.project_orchestration_emit(proj, 'payment_milestone_' || p_action,
      'orchestration:payment_milestone:' || n.id::text || ':' || p_action || ':' || n.version::text,
      jsonb_build_object('node_id', n.id, 'payment_status', n.payment_status));
  END IF;
  RETURN jsonb_build_object('node_id', n.id, 'payment_status', n.payment_status,
    'validation', public.payment_milestone_validate(n.id), 'can_execute', false);
END $$;

-- Guard: dictionary on publish + no direct pay/close bypass.
CREATE OR REPLACE FUNCTION public.pmo_wbs_node_orchestration_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.project_orchestration_settings(); v jsonb;
BEGIN
  -- grant-gate: trigger guard on pmo_wbs_nodes; dictionary and payment links only.
  IF (st ->> 'enabled')::boolean AND NOT public.app_is_seeding() THEN
    IF (st ->> 'require_wbs_dictionary')::boolean
       AND NEW.node_kind IN ('work_package', 'milestone')
       AND NEW.status IN ('active', 'done') AND NEW.removed_at IS NULL
       AND (nullif(btrim(coalesce(NEW.dictionary_description, '')), '') IS NULL
            OR nullif(btrim(coalesce(NEW.acceptance_criteria, '')), '') IS NULL) THEN
      RAISE EXCEPTION 'wbs dictionary: description and acceptance criteria are required before publish'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.payment_milestone AND NEW.payment_status IN ('paid', 'closed')
       AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM NEW.payment_status) THEN
      v := public.payment_milestone_validate(NEW.id);
      -- On INSERT the row is not visible to the validator yet; the CHECK
      -- constraint carries the link guard and the transition door validates
      -- the stored row. On UPDATE the stored row is validated here.
      IF TG_OP = 'UPDATE' AND NOT (v ->> 'valid')::boolean THEN
        RAISE EXCEPTION 'payment milestone: refused, missing %',
          (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v -> 'missing') x)
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pmo_wbs_nodes_orchestration_guard ON public.pmo_wbs_nodes;
CREATE TRIGGER pmo_wbs_nodes_orchestration_guard
  BEFORE INSERT OR UPDATE ON public.pmo_wbs_nodes
  FOR EACH ROW EXECUTE FUNCTION public.pmo_wbs_node_orchestration_guard();

-- ------------------------------------------- computational weight / EVM
CREATE OR REPLACE FUNCTION public.milestone_weighted_progress(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  grp text := nullif(st #>> '{payment_milestone,weight_group}', '');
  site_row public.sites%ROWTYPE; total_w numeric; weighted numeric; evm jsonb;
BEGIN
  SELECT * INTO site_row FROM public.sites WHERE id = p_site;
  IF site_row.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT sum(sd.weight_value),
         sum(sd.weight_value * coalesce((
           SELECT CASE WHEN count(*) FILTER (WHERE td.counts_in_weight AND NOT t.is_na
                          AND t.state NOT IN ('na', 'skipped')) > 0
                       THEN count(*) FILTER (WHERE td.counts_in_weight AND t.state = 'approved')::numeric
                            / count(*) FILTER (WHERE td.counts_in_weight AND NOT t.is_na
                          AND t.state NOT IN ('na', 'skipped'))
                       ELSE 0 END
             FROM public.task_instances t
             JOIN public.task_definitions td ON td.id = t.task_def_id
            WHERE t.site_id = p_site AND td.stage_id = sd.id), 0))
    INTO total_w, weighted
    FROM public.stage_definitions sd
   WHERE sd.workflow_id = site_row.workflow_version_id
     AND sd.is_active AND sd.counts_in_weight AND sd.weight_computational
     AND sd.weight_value > 0 AND (grp IS NULL OR sd.weight_group = grp);
  IF total_w IS NULL OR total_w <= 0 THEN
    RETURN jsonb_build_object('site_id', p_site, 'status', 'unavailable',
      'reason', 'weight_not_configured', 'progress_pct', NULL, 'evm', NULL,
      'can_execute', false);
  END IF;
  BEGIN
    evm := public.pmo_evm_status(p_site);
    IF coalesce(evm ->> 'status', '') <> 'valid' THEN evm := NULL; END IF;
  EXCEPTION WHEN OTHERS THEN evm := NULL;
  END;
  RETURN jsonb_build_object('site_id', p_site, 'status', 'valid',
    'progress_pct', round(weighted * 100.0 / total_w, 1),
    'weight_total', total_w, 'weight_group', grp, 'evm', evm, 'can_execute', false);
END $$;

-- ------------------------------------------------------------ auto-date
CREATE OR REPLACE FUNCTION public.payment_milestone_auto_date(
  p_node uuid, p_apply boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); n public.pmo_wbs_nodes%ROWTYPE;
  cpm jsonb; cpm_date date; pred_date date; task_date date; chosen date;
  baseline date; src text;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node AND removed_at IS NULL;
  IF n.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  BEGIN
    cpm := public.pmo_wbs_cpm(n.site_id, NULL);
    SELECT max((e ->> 'ef')::date) INTO cpm_date
      FROM jsonb_array_elements(coalesce(cpm -> 'nodes', '[]'::jsonb)) e
     WHERE e ->> 'id' IN (SELECT d.from_node_id::text FROM public.pmo_wbs_dependencies d
                           WHERE d.to_node_id = n.id AND d.removed_at IS NULL);
  EXCEPTION WHEN OTHERS THEN cpm_date := NULL;
  END;
  SELECT max(coalesce(p.actual_finish, p.planned_finish)) INTO pred_date
    FROM public.pmo_wbs_dependencies d
    JOIN public.pmo_wbs_nodes p ON p.id = d.from_node_id AND p.removed_at IS NULL
   WHERE d.to_node_id = n.id AND d.removed_at IS NULL;
  SELECT max(t.actual_date) INTO task_date
    FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_milestone_task
    JOIN public.stage_definitions sd ON sd.id = td.stage_id
   WHERE t.site_id = n.site_id AND n.milestone_code IS NOT NULL
     AND sd.code = n.milestone_code AND t.state = 'approved';
  chosen := greatest(cpm_date, pred_date, task_date);
  src := CASE WHEN chosen IS NULL THEN NULL
              WHEN chosen = task_date THEN 'milestone_task'
              WHEN chosen = cpm_date THEN 'cpm' ELSE 'predecessor' END;
  SELECT e.baseline_date INTO baseline
    FROM public.baseline_entries e
    JOIN public.baseline_versions v ON v.id = e.version_id AND v.status = 'approved'
   WHERE e.site_id = n.site_id AND n.milestone_code IS NOT NULL
     AND e.milestone_code = n.milestone_code
   ORDER BY v.version DESC LIMIT 1;
  IF coalesce(p_apply, false) AND chosen IS NOT NULL AND n.status <> 'done' THEN
    UPDATE public.pmo_wbs_nodes SET planned_finish = chosen,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = n.id;
  END IF;
  RETURN jsonb_build_object('node_id', n.id, 'auto_date', chosen, 'source', src,
    'cpm_date', cpm_date, 'predecessor_date', pred_date, 'task_date', task_date,
    'baseline_date', baseline,
    'variance_days', CASE WHEN chosen IS NOT NULL AND baseline IS NOT NULL
                          THEN chosen - baseline END,
    'applied', coalesce(p_apply, false) AND chosen IS NOT NULL AND n.status <> 'done',
    'can_execute', false);
END $$;


DO $$ DECLARE f text; r text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'project_orchestration_settings()',
    'project_orchestration_readiness(uuid)',
    'project_orchestration_readiness_json(uuid)',
    'project_orchestration_emit(uuid,text,text,jsonb)',
    'project_orchestration_ensure_steering(uuid)',
    'project_orchestration_project_guard()',
    'project_orchestration_project_event()',
    'project_orchestration_package_event()',
    'project_orchestration_plan_event()',
    'project_orchestration_gate_event()',
    'payment_milestone_validate(uuid)',
    'payment_milestone_transition(uuid,text,text)',
    'pmo_wbs_node_orchestration_guard()',
    'milestone_weighted_progress(uuid)',
    'payment_milestone_auto_date(uuid,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'project_orchestration_readiness_json(uuid)',
    'payment_milestone_transition(uuid,text,text)',
    'milestone_weighted_progress(uuid)',
    'payment_milestone_auto_date(uuid,boolean)'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('payment_milestone_po_ipc_applied', 'migration', '999997_payment_milestone_po_ipc',
        jsonb_build_object('migration', '999997_payment_milestone_po_ipc',
          'settings', ARRAY['finance_hub.payment_milestones', 'finance_hub.payment_milestone_weight_computational'],
          'invoice_fields', ARRAY['milestone_code', 'contract_id', 'payment_milestone_pct', 'ipc_no'],
          'invoice_kind', 'IPC', 'outbox_event', 'finance/payment_milestone_ipc',
          'default_off', true, 'new_table', false),
        'Migration 999997: payment milestone linked to contract/PO/IPC over the existing Invoices register and Outbox, settings-gated, default off.');
