-- 999737_om_fac_retention_warranty: O&M pack 7/8. FAC recommendation by
-- O&M, financial approval by Delivery, retention eligibility/release, and
-- warranty-fault routing with CAPEX/OPEX classification.
-- Built only over pmo_contracts, warranty_dlp, quality, settings_registry,
-- audit_log and automation_emit_event. No parallel contract, warranty,
-- finance or O&M table/engine. project_id and Site Hub rows never move.
-- Settings om.fac_retention is OFF by default (activation only).
-- Mirror: db/sql/999737_om_fac_retention_warranty.sql (byte-identical).
-- Folded into #4475 with #4471/#4473: contract_role uses the 999727
-- vocabulary ('delivery'|'om'|'supply'|'other', created by 999727 first)
-- and retention_pct is coalesced (999727 leaves it nullable).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.fac_retention',
  '{"enabled":false,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}}'::jsonb,
  'O&M FAC/retention/warranty routing (999737, pack 7/8). Off by default. FAC needs O&M technical recommendation then Delivery financial approval; retention release is a separate finance act. Warranty faults route to the executing contractor inside DLP and to O&M after DLP.',
  now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.fac_retention', 'operations', 'object',
   '{"enabled":false,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}}'::jsonb,
   'admin_save_setting', '/admin/settings/operations',
   'O&M FAC recommendation, Delivery financial approval, retention release and warranty-fault CAPEX/OPEX routing over pmo_contracts and warranty_dlp.',
   'om fac retention warranty (999737)', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_zero_critical_snags","auto_route_dlp_fault_to_contractor","default_retention_pct","cost_class_rules"]}'::jsonb,
   '{"control":"json","section":"operations/fac-retention","label_en":"FAC, retention and warranty routing","label_ar":"FAC والاحتجاز وتوجيه الضمان","order":737}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"/finance-hub/fac-retention","en":"Finance Hub FAC retention door","ar":"باب FAC والاحتجاز في المركز المالي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS contract_role text NOT NULL DEFAULT 'delivery'
    CHECK (contract_role IN ('delivery','om','supply','other')),
  ADD COLUMN IF NOT EXISTS retention_pct numeric(5,2) NOT NULL DEFAULT 0
    CHECK (retention_pct >= 0 AND retention_pct <= 100),
  ADD COLUMN IF NOT EXISTS retention_state text NOT NULL DEFAULT 'locked'
    CHECK (retention_state IN ('locked','eligible','released')),
  ADD COLUMN IF NOT EXISTS fac_recommended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fac_recommended_at timestamptz,
  ADD COLUMN IF NOT EXISTS fac_approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fac_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS fac_exception_ref text,
  ADD COLUMN IF NOT EXISTS retention_released_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retention_released_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_fac_retention_guard') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_fac_retention_guard CHECK (
      (retention_state = 'locked')
      OR (retention_state = 'eligible'
          AND fac_recommended_by IS NOT NULL AND fac_recommended_at IS NOT NULL
          AND fac_approved_by IS NOT NULL AND fac_approved_at IS NOT NULL
          AND fac_approved_by <> fac_recommended_by)
      OR (retention_state = 'released'
          AND fac_recommended_by IS NOT NULL AND fac_recommended_at IS NOT NULL
          AND fac_approved_by IS NOT NULL AND fac_approved_at IS NOT NULL
          AND fac_approved_by <> fac_recommended_by
          AND retention_released_by IS NOT NULL AND retention_released_at IS NOT NULL
          AND retention_released_by <> fac_recommended_by)
    );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS pmo_contracts_fac_retention_idx
  ON public.pmo_contracts (retention_state, site_id)
  WHERE contract_role IN ('delivery','supply');

-- Link fields on the existing warranty register; no second warranty register.
INSERT INTO public.register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warranty_dlp','contract_id','Contract (id)','العقد (المعرف)','text',false,false,false,NULL,true,'Links',135,NULL),
  ('warranty_dlp','discipline','Discipline','التخصص','text',false,false,false,NULL,true,'Period',65,NULL),
  ('warranty_dlp','owning_unit','Owning unit','الوحدة المالكة','text',false,false,false,NULL,true,'Claim',105,NULL),
  ('warranty_dlp','cost_class','Cost class','تصنيف التكلفة','text',false,false,false,NULL,true,'Claim',106,NULL)
ON CONFLICT (register_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.om_fac_retention_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled":false,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}}'::jsonb;
  v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.fac_retention';
  RETURN d || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_contract_guard(p_contract uuid)
RETURNS public.pmo_contracts
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE;
  actor uuid := public.app_actor();
  proj uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','contract_not_found'));
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = c.site_id;
  IF NOT public.app_actor_is_system_admin()
     AND (proj IS NULL OR NOT public.app_project_visible(proj, 'warranty_dlp', 'view'::"PermissionAction")) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','contract_not_found'));
  END IF;
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_critical_snags(p_contract uuid) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE;
  n int;
BEGIN
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF NOT FOUND OR c.site_id IS NULL THEN RETURN 0; END IF;
  SELECT count(*)::int INTO n
    FROM public.register_records r
   WHERE r.register_key = 'quality'
     AND r.site_id = c.site_id
     AND r.is_current
     AND r.state NOT IN ('approved','voided')
     AND lower(coalesce(r.data ->> 'severity','')) IN ('critical','crit')
     AND lower(coalesce(r.data ->> 'status','')) NOT IN ('closed','resolved','accepted');
  RETURN coalesce(n,0);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_retention_status(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  critical int := public.om_fac_critical_snags(p_contract);
  open_claims int;
  missing text[] := ARRAY[]::text[];
BEGIN
  SELECT count(*)::int INTO open_claims
    FROM public.register_records r
   WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.state <> 'voided'
     AND (r.data ->> 'contract_id' = c.id::text OR (c.site_id IS NOT NULL AND r.site_id = c.site_id))
     AND coalesce(r.data ->> 'claim_status','None') IN ('Raised','Accepted')
     AND nullif(r.data ->> 'fac_date','') IS NULL;
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN missing := missing || 'disabled'::text; END IF;
  IF c.fac_recommended_by IS NULL THEN missing := missing || 'om_recommendation'::text; END IF;
  IF c.fac_approved_by IS NULL THEN missing := missing || 'delivery_approval'::text; END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean,true)
     AND critical > 0 AND nullif(btrim(coalesce(c.fac_exception_ref,'')),'') IS NULL THEN
    missing := missing || 'zero_critical_snags'::text;
  END IF;
  RETURN jsonb_build_object(
    'contract_id', c.id, 'contract_ref', c.contract_ref, 'contract_role', c.contract_role,
    'site_id', c.site_id, 'state', c.state, 'currency', c.currency,
    'contract_value', c.contract_value, 'retention_pct', c.retention_pct,
    'retention_amount', round(c.contract_value * coalesce(c.retention_pct, 0) / 100, 2),
    'retention_state', c.retention_state,
    'fac_recommended_by', c.fac_recommended_by, 'fac_recommended_at', c.fac_recommended_at,
    'fac_approved_by', c.fac_approved_by, 'fac_approved_at', c.fac_approved_at,
    'fac_exception_ref', c.fac_exception_ref,
    'retention_released_by', c.retention_released_by,
    'retention_released_at', c.retention_released_at,
    'critical_snags_open', critical, 'open_warranty_claims', coalesce(open_claims,0),
    'missing', to_jsonb(missing), 'enabled', coalesce((cfg ->> 'enabled')::boolean,false),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_emit(
  p_contract uuid, p_event text, p_actor uuid, p_reason text, p_payload jsonb
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('om_' || p_event, 'pmo_contract', p_contract::text, p_actor,
          coalesce(p_payload,'{}'::jsonb) || jsonb_build_object('can_execute', false),
          btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('om', p_event,
      coalesce(p_payload,'{}'::jsonb) || jsonb_build_object(
        'contract_id', p_contract, 'actor_id', p_actor, 'can_execute', false),
      'om:' || p_event || ':' || p_contract::text || ':' ||
        md5(coalesce(p_payload,'{}'::jsonb)::text));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_recommend(
  p_contract uuid, p_reason text, p_exception_ref text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_fac_retention_disabled'));
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','reason_required'));
  END IF;
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(actor, 'warranty_dlp', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.state NOT IN ('awarded','active','suspended','expired','renewal_pending') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','contract_state_not_fac_ready','state',c.state));
  END IF;
  IF c.retention_state <> 'locked' OR c.fac_recommended_by IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','fac_already_recommended'));
  END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean,true)
     AND public.om_fac_critical_snags(p_contract) > 0
     AND nullif(btrim(coalesce(p_exception_ref,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','critical_snags_open'));
  END IF;
  UPDATE public.pmo_contracts
     SET fac_recommended_by = actor, fac_recommended_at = now(),
         fac_exception_ref = nullif(btrim(coalesce(p_exception_ref,'')),''),
         updated_by = actor
   WHERE id = p_contract;
  PERFORM public.om_fac_emit(p_contract, 'fac_recommended', actor, p_reason,
    jsonb_build_object('exception_ref', nullif(btrim(coalesce(p_exception_ref,'')),'')));
  RETURN public.om_fac_retention_status(p_contract);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_approve(p_contract uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_fac_retention_disabled'));
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','reason_required'));
  END IF;
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(actor, 'invoices', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.fac_recommended_by IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_recommendation_required'));
  END IF;
  IF actor = c.fac_recommended_by THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','recommender_cannot_approve_fac'));
  END IF;
  IF c.retention_state <> 'locked' OR c.fac_approved_by IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','fac_already_approved'));
  END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean,true)
     AND public.om_fac_critical_snags(p_contract) > 0
     AND nullif(btrim(coalesce(c.fac_exception_ref,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','critical_snags_open'));
  END IF;
  UPDATE public.pmo_contracts
     SET fac_approved_by = actor, fac_approved_at = now(),
         retention_state = 'eligible', updated_by = actor
   WHERE id = p_contract;
  PERFORM public.om_fac_emit(p_contract, 'fac_approved', actor, p_reason,
    jsonb_build_object('retention_state','eligible'));
  RETURN public.om_fac_retention_status(p_contract);
END $$;

CREATE OR REPLACE FUNCTION public.om_retention_release(p_contract uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_fac_retention_disabled'));
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','reason_required'));
  END IF;
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(actor, 'invoices', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.retention_state <> 'eligible' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','retention_not_eligible'));
  END IF;
  IF actor = c.fac_recommended_by THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_recommender_cannot_release_retention'));
  END IF;
  UPDATE public.pmo_contracts
     SET retention_state = 'released', retention_released_by = actor,
         retention_released_at = now(), updated_by = actor
   WHERE id = p_contract;
  PERFORM public.om_fac_emit(p_contract, 'retention_released', actor, p_reason,
    jsonb_build_object('retention_amount', round(c.contract_value * coalesce(c.retention_pct, 0) / 100, 2),
                       'currency', c.currency));
  RETURN public.om_fac_retention_status(p_contract);
END $$;

CREATE OR REPLACE FUNCTION public.om_warranty_fault_route(
  p_warranty_entity uuid, p_fault_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE;
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
  start_d date;
  end_d date;
  inside boolean;
  capital boolean;
  route text;
  cost_class text;
  result jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.register_records
   WHERE register_key = 'warranty_dlp' AND entity_id = p_warranty_entity AND is_current
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','warranty_record_not_found'));
  END IF;
  start_d := nullif(r.data ->> 'start_date','')::date;
  end_d := coalesce(nullif(r.data ->> 'end_date','')::date,
    CASE WHEN start_d IS NOT NULL AND coalesce(nullif(r.data ->> 'months','')::numeric,0) > 0
         THEN (start_d + (nullif(r.data ->> 'months','')::int || ' months')::interval)::date END);
  inside := end_d IS NOT NULL AND p_fault_date <= end_d
            AND nullif(r.data ->> 'fac_date','') IS NULL;
  capital := lower(coalesce(r.data ->> 'capital_replacement','false')) IN ('true','1','yes');
  route := CASE WHEN inside THEN 'EXECUTING_CONTRACTOR' ELSE 'OM' END;
  cost_class := CASE
    WHEN capital THEN coalesce(cfg #>> '{cost_class_rules,capital_replacement}','CAPEX')
    WHEN inside THEN coalesce(cfg #>> '{cost_class_rules,warranty}','OPEX')
    ELSE coalesce(cfg #>> '{cost_class_rules,post_warranty}','OPEX') END;
  result := jsonb_build_object(
    'warranty_entity_id', r.entity_id, 'site_id', r.site_id,
    'contract_id', nullif(r.data ->> 'contract_id',''),
    'contractor_record_id', nullif(r.data ->> 'contractor_record_id',''),
    'discipline', nullif(r.data ->> 'discipline',''),
    'fault_date', p_fault_date, 'dlp_start_date', start_d, 'dlp_end_date', end_d,
    'inside_dlp', inside, 'route_to', route, 'owning_unit', CASE WHEN inside THEN 'DELIVERY' ELSE 'OM' END,
    'cost_class', cost_class, 'can_execute', false);
  IF coalesce((cfg ->> 'enabled')::boolean,false)
     AND coalesce((cfg ->> 'auto_route_dlp_fault_to_contractor')::boolean,true)
     AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('om', 'warranty_fault_routed', result,
      'om:warranty-fault:' || r.entity_id::text || ':' || p_fault_date::text);
  END IF;
  RETURN result;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_fac_retention_settings()',
    'om_fac_contract_guard(uuid)',
    'om_fac_critical_snags(uuid)',
    'om_fac_retention_status(uuid)',
    'om_fac_emit(uuid,text,uuid,text,jsonb)',
    'om_fac_recommend(uuid,text,text)',
    'om_fac_approve(uuid,text)',
    'om_retention_release(uuid,text)',
    'om_warranty_fault_route(uuid,date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_fac_retention_warranty_applied', 'setting', 'om.fac_retention',
       jsonb_build_object('migration', 999737, 'pack', 'om 7/8', 'default_off', true,
                          'new_table', false, 'can_execute', false),
       'Migration 999737: O&M FAC recommendation, Delivery approval, retention release and warranty routing over existing contracts/registers.'
WHERE NOT EXISTS (
  SELECT 1 FROM public.audit_log WHERE action = 'om_fac_retention_warranty_applied');
