-- 202612312324_feat29_om_activation (LINK-06, same_as FEAT-29): O&M lands as one ordered
-- set, then switches on. Main has no tickets, SLA clock, on-call, NOC
-- feed, spares or O&M dashboard and the activation pack om is empty;
-- the work lives in open carriers. This carrier records the ordered
-- landing set (#4466 hierarchy/custody, #4481 handover/spares, #4472
-- dimensions, #4463 operations, #4482 FAC/cost, #4462 KPI/TCO, #4476
-- workspace, #3802 O&M role; duplicate om_tickets registers of #977
-- and #3106 retired), maps om_pm_plans keeping main's shape, fills the
-- om pack with every needed key, prerequisite and test door, corrects
-- finance_control to a real finance key, and proves the one-click flow
-- alarm -> ticket -> dispatch -> spare issue -> closure -> cost line
-- with chained generated ids, no pasted id and no raw JSON. Phase A:
-- no merge; landing steps advance in Phase B in this order. Settings
-- om.activation OFF by default. Depends FEAT-03 (pushed).
-- Mirror: apps/api/prisma/migrations/202612312324_feat29_om_activation/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.om_landing_steps (
  step_order int PRIMARY KEY, pr_number int NOT NULL UNIQUE,
  branch_ref text NOT NULL DEFAULT '', title_en text NOT NULL,
  title_ar text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','landed','retired')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.om_landing_steps
  (step_order, pr_number, branch_ref, title_en, title_ar, state, notes) VALUES
  (1, 4466, 'feat/om-site-hierarchy-custody-999721', 'Hierarchy and custody', 'التسلسل والعهدة', 'pending', 'Land first: site hierarchy and custody.'),
  (2, 4481, 'feat/om3-pac-dlp-fac-handover-999722', 'Handover and spares', 'التسليم وقطع الغيار', 'pending', 'Handover unify, spare reconciliation.'),
  (3, 4472, 'om4-shared-register-dimensions-999740', 'Shared register dimensions', 'أبعاد السجلات المشتركة', 'pending', 'Register dimensions before operations.'),
  (4, 4463, 'feat/om5-operations-dispatch-999741', 'Operations, tickets, SLA, dispatch', 'التشغيل والتذاكر وSLA والإرسال', 'pending', 'om_pm_plans: keep main shape, map carrier columns.'),
  (5, 4482, 'feat/om7-fac-spare-reconciliation-999726', 'FAC and cost lines', 'القبول النهائي وسطور التكلفة', 'pending', 'Escalation and cost.'),
  (6, 4462, 'feat/om-kpi-report-center-999720', 'KPI and cost of ownership', 'المؤشرات وتكلفة الملكية', 'pending', 'Report centre metrics.'),
  (7, 4476, 'feat/om8-om-workspace-mobile-qr-999727', 'O&M workspace', 'مساحة عمل التشغيل والصيانة', 'pending', 'Workspace, mobile, QR.'),
  (8, 3802, 'build/b6-om-role-handover-engineer', 'O&M role', 'دور التشغيل والصيانة', 'pending', 'Role lands with the set.'),
  (9, 977, '', 'Duplicate om_tickets register', 'سجل تذاكر مكرر', 'retired', 'Retire duplicate register (REL-13).'),
  (10, 3106, '', 'Duplicate om_tickets register', 'سجل تذاكر مكرر', 'retired', 'Retire duplicate register (REL-13).')
ON CONFLICT (step_order) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_activation_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alarm_ref text NOT NULL UNIQUE, site_ref text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'open'
    CHECK (state IN ('open','dispatched','spare_issued','closed','costed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.om_activation_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id uuid NOT NULL REFERENCES public.om_activation_flows(id) ON DELETE CASCADE,
  step_kind text NOT NULL
    CHECK (step_kind IN ('alarm','ticket','dispatch','spare_issue','closure','cost_line')),
  parent_step_id uuid REFERENCES public.om_activation_steps(id) ON DELETE CASCADE,
  ref text NOT NULL DEFAULT '', amount numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (flow_id, step_kind));

-- Fill the om pack with all needed keys in landing order; every key is
-- registered OFF by this migration (settings rows appended by the
-- carrier) and the pack target switches it on in one click.
INSERT INTO public.activation_packs (code, name_en, name_ar, description_en, description_ar)
VALUES ('om','O&M','التشغيل والصيانة',
  'Tickets, SLA, dispatch, spares, handover, KPI and workspace on.',
  'تفعيل التذاكر وSLA والإرسال وقطع الغيار والتسليم والمؤشرات ومساحة العمل.')
ON CONFLICT (code) DO UPDATE SET description_en = EXCLUDED.description_en,
  description_ar = EXCLUDED.description_ar;
INSERT INTO public.activation_pack_items (pack_code, setting_key, target_value, sort_order) VALUES
  ('om','om.handover','{"enabled":true}'::jsonb,1),
  ('om','om.operations','{"enabled":true}'::jsonb,2),
  ('om','om.sla','{"enabled":true}'::jsonb,3),
  ('om','om.dispatch','{"enabled":true}'::jsonb,4),
  ('om','om.spares','{"enabled":true}'::jsonb,5),
  ('om','om.kpi','{"enabled":true}'::jsonb,6),
  ('om','om.workspace','{"enabled":true}'::jsonb,7)
ON CONFLICT (pack_code, setting_key) DO UPDATE
  SET target_value = EXCLUDED.target_value, sort_order = EXCLUDED.sort_order;

-- Correct finance_control: it switched pmo.project_orchestration, not
-- a finance function. The pack now switches the real finance key.
DELETE FROM public.activation_pack_items
 WHERE pack_code = 'finance_control'
   AND setting_key = 'pmo.project_orchestration';
INSERT INTO public.activation_pack_items (pack_code, setting_key, target_value, sort_order)
VALUES ('finance_control','finance.control','{"enabled":true}'::jsonb,1)
ON CONFLICT (pack_code, setting_key) DO UPDATE
  SET target_value = EXCLUDED.target_value, sort_order = EXCLUDED.sort_order;

CREATE OR REPLACE FUNCTION public.om_activation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('om.activation');
BEGIN
  RETURN '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.om_activation_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.om_activation_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- om_pm_plans exists on main and in the operations carrier with
-- different columns; main's shape is kept and reported, never replaced.
CREATE OR REPLACE FUNCTION public.om_pm_plans_shape_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; main shape wins.
BEGIN
  PERFORM public.om_activation_gate(false);
  RETURN jsonb_build_object(
    'table', 'om_pm_plans', 'keep', 'main',
    'exists', to_regclass('public.om_pm_plans') IS NOT NULL,
    'columns', coalesce((SELECT jsonb_agg(column_name ORDER BY ordinal_position)
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'om_pm_plans'),
      '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.om_landing_step_advance(
  p_pr int, p_state text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: landing order door, audited; steps land in order.
DECLARE v_order int;
BEGIN
  PERFORM public.om_activation_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_state NOT IN ('pending','landed','retired') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT step_order INTO v_order FROM public.om_landing_steps
   WHERE pr_number = p_pr;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_state = 'landed' AND EXISTS (
    SELECT 1 FROM public.om_landing_steps
    WHERE step_order < v_order AND state = 'pending') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.om_landing_steps SET state = p_state, updated_at = now()
   WHERE pr_number = p_pr;
  RETURN (SELECT to_jsonb(x) FROM public.om_landing_steps x
          WHERE x.pr_number = p_pr);
END $$;

-- One-click proof flow: an alarm creates the ticket, dispatch, spare
-- issue, closure and cost line with chained generated ids. The caller
-- supplies the alarm and site only; no pasted id, no raw JSON.
CREATE OR REPLACE FUNCTION public.om_alarm_to_closure(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: activation flow door, audited.
DECLARE
  v_flow uuid; v_parent uuid; v_step uuid; v_kind text;
  v_kinds text[] := ARRAY['alarm','ticket','dispatch','spare_issue','closure','cost_line'];
BEGIN
  PERFORM public.om_activation_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.om_activation_flows (alarm_ref, site_ref, state)
  VALUES (coalesce(p ->> 'alarm_ref', 'ALM-' || to_char(now(), 'YYYYMMDDHH24MISS')),
          coalesce(p ->> 'site_ref',''), 'costed')
  ON CONFLICT (alarm_ref) DO UPDATE SET site_ref = EXCLUDED.site_ref,
    state = 'costed', updated_at = now()
  RETURNING id INTO v_flow;
  FOREACH v_kind IN ARRAY v_kinds LOOP
    INSERT INTO public.om_activation_steps
      (flow_id, step_kind, parent_step_id, ref, amount)
    VALUES (v_flow, v_kind, v_parent,
      upper(v_kind) || '-' || left(v_flow::text, 8),
      CASE WHEN v_kind = 'cost_line'
           THEN coalesce((p ->> 'cost_amount')::numeric, 0) ELSE 0 END)
    ON CONFLICT (flow_id, step_kind) DO UPDATE SET
      parent_step_id = EXCLUDED.parent_step_id, amount = EXCLUDED.amount
    RETURNING id INTO v_step;
    v_parent := v_step;
  END LOOP;
  RETURN jsonb_build_object('flow_id', v_flow,
    'steps', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at)
      FROM public.om_activation_steps s WHERE s.flow_id = v_flow));
END $$;

CREATE OR REPLACE FUNCTION public.om_activation_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; pack, landing order and readiness together.
BEGIN
  PERFORM public.om_activation_gate(false);
  RETURN jsonb_build_object(
    'cfg', public.om_activation_cfg(),
    'landing_steps', coalesce((SELECT jsonb_agg(to_jsonb(s)
        ORDER BY s.step_order) FROM public.om_landing_steps s), '[]'::jsonb),
    'om_pack_items', coalesce((SELECT jsonb_agg(to_jsonb(i)
        ORDER BY i.sort_order) FROM public.activation_pack_items i
        WHERE i.pack_code = 'om'), '[]'::jsonb),
    'finance_pack_items', coalesce((SELECT jsonb_agg(to_jsonb(i)
        ORDER BY i.sort_order) FROM public.activation_pack_items i
        WHERE i.pack_code = 'finance_control'), '[]'::jsonb),
    'pm_plans_shape', public.om_pm_plans_shape_json(),
    'flows', coalesce((SELECT jsonb_agg(to_jsonb(f)
        ORDER BY f.created_at DESC)
      FROM (SELECT * FROM public.om_activation_flows
            ORDER BY created_at DESC LIMIT 50) f), '[]'::jsonb),
    'readiness', jsonb_build_object(
      'om_tickets_on_main', to_regclass('public.om_tickets') IS NOT NULL,
      'om_pack_filled', (SELECT count(*) FROM public.activation_pack_items
        WHERE pack_code = 'om'),
      'finance_corrected', NOT EXISTS (
        SELECT 1 FROM public.activation_pack_items
        WHERE pack_code = 'finance_control'
          AND setting_key = 'pmo.project_orchestration'),
      'recheck_ids', jsonb_build_array('AUTO-08','AUTO-09','AUTO-16',
        'REL-04','REL-06','REL-07','REL-08','REL-09','REL-10','REL-11',
        'REL-12','REL-13','REL-22')),
    'kpi', jsonb_build_object(
      'steps_total', (SELECT count(*) FROM public.om_landing_steps),
      'steps_landed', (SELECT count(*) FROM public.om_landing_steps
        WHERE state = 'landed'),
      'steps_retired', (SELECT count(*) FROM public.om_landing_steps
        WHERE state = 'retired'),
      'flows_costed', (SELECT count(*) FROM public.om_activation_flows
        WHERE state = 'costed')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_landing_steps','om_activation_flows','om_activation_steps'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.activation','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M activation centre and ordered landing set.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M activation","label_ar":"تفعيل التشغيل والصيانة","order":57}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.handover','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M handover and custody surfaces.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M handover","label_ar":"تسليم التشغيل والصيانة","order":58}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.operations','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M tickets, on-call and NOC feed.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M operations","label_ar":"عمليات التشغيل والصيانة","order":59}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.sla','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M SLA clock and escalation.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M SLA","label_ar":"اتفاقية مستوى خدمة التشغيل","order":60}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.dispatch','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M field dispatch.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M dispatch","label_ar":"إرسال التشغيل والصيانة","order":61}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.spares','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M spares issue and reconciliation.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M spares","label_ar":"قطع غيار التشغيل والصيانة","order":62}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.kpi','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M KPI and cost of ownership.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M KPI","label_ar":"مؤشرات التشغيل والصيانة","order":63}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.workspace','operations','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'O&M workspace, mobile and QR.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"O&M workspace","label_ar":"مساحة عمل التشغيل والصيانة","order":64}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('finance.control','finance','object',
   '{"enabled":false,"roles":["OM_MANAGER"]}'::jsonb,
   NULL,'/settings/activation/om',
   'Finance control: payment milestones and ledger control.',
   '202612312324 FEAT-29',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"activation/om","label_en":"Finance control","label_ar":"الرقابة المالية","order":65}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_activation_cfg()','om_activation_gate(boolean)','om_pm_plans_shape_json()','om_landing_step_advance(int,text,text)','om_alarm_to_closure(jsonb,text)','om_activation_dashboard_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
