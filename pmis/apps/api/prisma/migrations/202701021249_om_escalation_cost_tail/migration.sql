-- 202701021249_om_escalation_cost_tail: AUTO-16/REL-11/12 tail closure on carrier #4482.
-- Byte order runs 12894 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/202701021249_om_escalation_cost_tail.sql (byte-identical).
DO $t12894$ BEGIN
  IF to_regclass('public.om_cost_lines') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12894body$
SELECT set_config('app.region_ids', '*', true);

-- AUTO-16 idempotency defect: om_cost_line_create listed
-- idempotency_key among the INSERT columns but supplied no value for
-- it, so every manual cost line failed; a concurrent replay also
-- returned no row. Both are fixed in the one door.
CREATE OR REPLACE FUNCTION public.om_cost_line_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.om_cost_lines%ROWTYPE; fault_ok boolean := false;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF proj IS NULL OR custody IS NULL OR coalesce(p_input ->> 'cost_class', '') NOT IN ('CAPEX','OPEX') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, custody holder and CAPEX/OPEX class are required.'));
  END IF;
  IF NOT public.om_scope_check('audit', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF nullif(p_input ->> 'fault_id', '') IS NOT NULL THEN
    IF to_regclass('public.om_faults') IS NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M faults are not installed in this deployment.'));
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.om_faults WHERE id = $1 AND project_id = $2)'
      INTO fault_ok USING (p_input ->> 'fault_id')::uuid, proj;
    IF NOT fault_ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'fault_id does not belong to project_id.'));
    END IF;
  END IF;
  IF nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO c FROM public.om_cost_lines
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    IF FOUND THEN
      IF c.project_id <> proj OR c.cost_class <> (p_input ->> 'cost_class') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'idempotency_key already used for another cost line.'));
      END IF;
      RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
    END IF;
  END IF;
  INSERT INTO public.om_cost_lines
    (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class, description,
     amount, currency, material_ref, qty_issued, qty_returned, qty_consumed, unit_cost, created_by, idempotency_key)
  VALUES (proj, nullif(p_input ->> 'fault_id', '')::uuid, contractor, custody,
     p_input ->> 'cost_class', btrim(p_input ->> 'description'),
     coalesce((p_input ->> 'amount')::numeric, 0), coalesce(nullif(p_input ->> 'currency', ''), 'LYD'),
     nullif(p_input ->> 'material_ref', ''),
     coalesce((p_input ->> 'qty_issued')::numeric, 0), coalesce((p_input ->> 'qty_returned')::numeric, 0),
     coalesce((p_input ->> 'qty_consumed')::numeric, 0), coalesce((p_input ->> 'unit_cost')::numeric, 0),
     public.app_actor(), nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), ''))
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING * INTO c;
  IF c.id IS NULL THEN
    SELECT * INTO c FROM public.om_cost_lines
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false,
      'idempotent_replay', true);
  END IF;
  PERFORM public.log_audit_write('om_cost_line_created', 'om_cost_line', c.id::text, NULL,
    jsonb_build_object('project_id', proj, 'cost_class', c.cost_class, 'variance_value', c.variance_value), NULL);
  RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false);
END $$;

-- AUTO-16 source key + REL-12 one SLA source.
CREATE OR REPLACE FUNCTION public.om_escalation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ops jsonb; fac jsonb; sla jsonb;
BEGIN
  SELECT value INTO ops FROM public.settings WHERE key = 'om.operations';
  SELECT value INTO fac FROM public.settings WHERE key = 'om.fac';
  SELECT value INTO sla FROM public.settings WHERE key = 'om.sla_policies';
  RETURN jsonb_build_object(
    'operations_enabled', coalesce((ops -> 'enabled') = 'true'::jsonb, false),
    'escalation', CASE WHEN jsonb_typeof(ops -> 'escalation') = 'array'
                       THEN ops -> 'escalation' ELSE '[]'::jsonb END,
    -- REL-12: om.sla_policies is the one SLA source; the deprecated
    -- om.operations copy is only the pre-merge fallback.
    'resolution_minutes', coalesce(
      (SELECT jsonb_object_agg(k, sla -> k -> 'resolution_minutes')
         FROM jsonb_object_keys(coalesce(sla, '{}'::jsonb)) k
        WHERE jsonb_typeof(sla -> k) = 'object'
          AND (sla -> k ->> 'resolution_minutes') IS NOT NULL),
      ops -> 'resolution_minutes', '{}'::jsonb),
    'cost_class_rules', coalesce(fac -> 'cost_class_rules',
      '{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}'::jsonb),
    'labour_rate_per_hour', coalesce((fac ->> 'labour_rate_per_hour')::numeric, 0),
    'vendor_sla_deduction_pct', coalesce((fac ->> 'vendor_sla_deduction_pct')::numeric, 0),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ticket_cost_capture(p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_escalation_cfg();
  t jsonb; cwo jsonb; proj uuid; custody uuid; cls text; rule_key text;
  lines int := 0; skipped text[] := ARRAY[]::text[];
  r record; amt numeric; hours numeric; key text; breach boolean;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.om_tickets') IS NULL
     OR to_regclass('public.om_cost_lines') IS NULL THEN
    RETURN jsonb_build_object('lines', 0, 'skipped', 'tables_absent',
      'can_execute', false);
  END IF;
  EXECUTE 'SELECT to_jsonb(x) FROM public.om_tickets x WHERE id = $1'
    INTO t USING p_ticket;
  IF t IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(t ->> 'status', '') NOT IN ('resolved', 'closed') THEN
    RETURN jsonb_build_object('lines', 0, 'skipped', 'ticket_open',
      'can_execute', false);
  END IF;
  proj := nullif(t ->> 'project_id', '')::uuid;
  IF proj IS NULL AND nullif(t ->> 'site_id', '') IS NOT NULL THEN
    SELECT s.project_id INTO proj FROM public.sites s
     WHERE s.id = (t ->> 'site_id')::uuid;
  END IF;
  custody := nullif(t ->> 'assignee_user_id', '')::uuid;
  IF custody IS NULL THEN custody := public.app_actor(); END IF;
  IF proj IS NULL OR custody IS NULL THEN
    RETURN jsonb_build_object('lines', 0,
      'skipped', CASE WHEN proj IS NULL THEN 'project_missing'
                      ELSE 'custody_holder_missing' END,
      'can_execute', false);
  END IF;
  SELECT to_jsonb(x) INTO cwo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.is_current
     AND x.entity_id::text = coalesce(t ->> 'work_order_record_id', '')
   ORDER BY x.version_no DESC LIMIT 1;
  rule_key := CASE WHEN coalesce(cwo -> 'data' ->> 'warranty_claim', '') = 'true'
                     OR coalesce(t ->> 'work_type', '') = 'CM' THEN 'warranty'
                   ELSE 'post_warranty' END;
  cls := CASE WHEN coalesce(cfg -> 'cost_class_rules' ->> rule_key, 'OPEX')
                   IN ('CAPEX', 'OPEX')
              THEN cfg -> 'cost_class_rules' ->> rule_key ELSE 'OPEX' END;

  -- Issued spares: warehouse movements tagged to ticket or work order.
  IF to_regclass('public.wh_movements') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns c
                  JOIN pg_class pc ON pc.relname = c.table_name
                  JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
                 WHERE c.table_schema = 'public' AND c.table_name = 'wh_movement_lines'
                   AND c.column_name = 'work_order_entity_id' AND pc.relkind IN ('r','p')) THEN
    FOR r IN
      -- AUTO-16 source key: issued spares are tagged on the movement
      -- line itself (wh_movement_lines.work_order_entity_id, 999729),
      -- not in register data keys that no writer produces.
      SELECT m.id AS movement_id, l.item_id, i.item_code,
             sum(abs(l.qty)) AS qty
        FROM public.wh_movements m
        JOIN public.wh_movement_lines l ON l.movement_id = m.id
        JOIN public.warehouse_items i ON i.id = l.item_id
       WHERE m.kind = 'issue' AND m.status = 'posted'
         AND l.work_order_entity_id IS NOT NULL
         AND l.work_order_entity_id::text IN (
               coalesce(t ->> 'work_order_record_id', ''),
               coalesce((SELECT x.entity_id::text FROM public.register_records x
                          WHERE x.id::text = coalesce(t ->> 'work_order_record_id', '')
                          LIMIT 1), ''))
       GROUP BY m.id, l.item_id, i.item_code
    LOOP
      key := 'om-ticket-cost:' || p_ticket::text || ':spare:' || r.movement_id::text
             || ':' || r.item_id::text;
      INSERT INTO public.om_cost_lines
        (project_id, fault_id, custody_holder_id, cost_class, description,
         amount, material_ref, qty_issued, qty_consumed, unit_cost,
         created_by, idempotency_key)
      VALUES (proj, p_ticket, custody, cls,
        left('Issued spare ' || r.item_code || ' for ticket '
             || coalesce(t ->> 'title', p_ticket::text), 400),
        0, r.item_code, r.qty, r.qty, 0, public.app_actor(), key)
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      IF FOUND THEN lines := lines + 1; END IF;
    END LOOP;
  END IF;

  -- Labour: hours on the work order x the configured rate.
  hours := coalesce((cwo -> 'data' ->> 'labour_hours')::numeric,
                    (cwo -> 'data' ->> 'actual_hours')::numeric,
                    (t ->> 'labour_hours')::numeric, 0);
  IF hours > 0 THEN
    key := 'om-ticket-cost:' || p_ticket::text || ':labour';
    INSERT INTO public.om_cost_lines
      (project_id, fault_id, custody_holder_id, cost_class, description,
       amount, qty_issued, qty_consumed, unit_cost, created_by, idempotency_key)
    VALUES (proj, p_ticket, custody, cls,
      left('Labour ' || hours || ' h for ticket '
           || coalesce(t ->> 'title', p_ticket::text), 400),
      round(hours * coalesce((cfg ->> 'labour_rate_per_hour')::numeric, 0), 2),
      hours, hours, coalesce((cfg ->> 'labour_rate_per_hour')::numeric, 0),
      public.app_actor(), key)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    IF FOUND THEN lines := lines + 1; END IF;
  ELSE
    skipped := skipped || 'labour_hours_missing';
  END IF;

  -- Contractor invoice linked by ticket / work-order reference.
  FOR r IN
    SELECT x.entity_id, coalesce((x.data ->> 'amount')::numeric, 0) AS amount,
           x.data ->> 'invoice_no' AS invoice_no
      FROM public.register_records x
     WHERE x.register_key = 'invoices' AND x.is_current AND x.state <> 'voided'
       AND (x.data ->> 'ticket_id' = p_ticket::text
            OR x.data ->> 'corrective_work_order_id'
                 = coalesce(t ->> 'work_order_record_id', ''))
  LOOP
    key := 'om-ticket-cost:' || p_ticket::text || ':invoice:' || r.entity_id::text;
    INSERT INTO public.om_cost_lines
      (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class,
       description, amount, created_by, idempotency_key)
    VALUES (proj, p_ticket, r.entity_id, custody, cls,
      left('Contractor invoice ' || coalesce(r.invoice_no, r.entity_id::text)
           || ' for ticket ' || coalesce(t ->> 'title', p_ticket::text), 400),
      r.amount, public.app_actor(), key)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    IF FOUND THEN lines := lines + 1; END IF;

    -- Vendor SLA breach -> deduction draft line (never auto-applied).
    breach := coalesce(t ->> 'sla_state', '') = 'BREACHED'
              OR nullif(t ->> 'breached_at', '') IS NOT NULL;
    IF breach AND coalesce((cfg ->> 'vendor_sla_deduction_pct')::numeric, 0) > 0 THEN
      key := 'om-ticket-cost:' || p_ticket::text || ':vendor-deduction:'
             || r.entity_id::text;
      INSERT INTO public.om_cost_lines
        (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class,
         description, amount, status, created_by, idempotency_key)
      VALUES (proj, p_ticket, r.entity_id, custody, cls,
        left('DRAFT vendor SLA deduction ' || (cfg ->> 'vendor_sla_deduction_pct')
             || '% on invoice ' || coalesce(r.invoice_no, r.entity_id::text)
             || ' (breached ticket; human approval required)', 400),
        round(r.amount * (cfg ->> 'vendor_sla_deduction_pct')::numeric / 100, 2),
        'open', public.app_actor(), key)
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      IF FOUND THEN lines := lines + 1; END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('lines', lines, 'cost_class', cls,
    'skipped', to_jsonb(skipped), 'can_execute', false);
END $$;

-- REL-11/12: om.fac gets its O&M tab screen and typed properties on
-- its own carrier (12890 asserts the same from #4463).
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry
     SET screen = '/admin/settings/om/handover-dlp', group_name = 'om',
         editor = coalesce(editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/handover-dlp'),
         validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'properties', jsonb_build_object(
             'enabled', jsonb_build_object('type','boolean','label_en','Enabled','label_ar','مفعّل'),
             'labour_rate_per_hour', jsonb_build_object('type','number','min',0,'label_en','Labour rate per hour','label_ar','أجرة ساعة العمل'),
             'vendor_sla_deduction_pct', jsonb_build_object('type','number','min',0,'max',100,'label_en','Vendor SLA deduction %','label_ar','نسبة خصم اتفاقية خدمة المورّد'))),
         updated_at = now()
   WHERE key = 'om.fac';
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_cost_line_create(jsonb)',
      'om_escalation_cfg()', 'om_ticket_cost_capture(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

$t12894body$;
END $t12894$;
