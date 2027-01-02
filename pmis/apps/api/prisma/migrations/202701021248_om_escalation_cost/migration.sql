-- 202701021248_om_escalation_cost: AUTO-16 on carrier #4482.
-- Escalation ladder om.operations.escalation [{after_pct,to,channel}]
-- (empty default = off): om_ticket_escalation_tick() runs inside the
-- 12840 SLA sweep when both carriers land, and from the daily
-- om_escalation_cost job seeded here. escalation_events(ticket,level)
-- is unique; the current on-call shift is notified first, then the
-- ladder role/group audience.
-- Ticket close -> cost lines in om_cost_lines, deduped by
-- idempotency_key (ticket,source): issued spares from warehouse
-- movements tagged to the ticket/work order, labour hours x the
-- om.fac labour_rate_per_hour setting, contractor invoice linked by
-- ticket/work-order reference, vendor SLA breach as a deduction draft
-- line. Classification reads om.fac cost_class_rules. Lines need a
-- project and a custody holder; without them the capture reports the
-- skip instead of inventing either.
-- Byte order runs 12846 before 999737 and before the #4463 ticket
-- tables: guarded body, same final doors appended to 999737; ticket
-- and on-call reads are inner-guarded so the tick activates when
-- #4463 lands.
-- Mirror: db/sql/202701021248_om_escalation_cost.sql (byte-identical).
DO $b12846$ BEGIN
  IF to_regclass('public.om_cost_lines') IS NULL OR to_regclass('public.settings') IS NULL OR to_regclass('public.job_registry') IS NULL THEN RETURN; END IF;
  EXECUTE $b12846body$
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.escalation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL,
  level integer NOT NULL CHECK (level >= 1),
  after_pct numeric(8,2) NOT NULL DEFAULT 0,
  audience text NOT NULL DEFAULT '',
  channel text NOT NULL DEFAULT 'in_app',
  notified_user_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ticket_id, level)
);
ALTER TABLE public.escalation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escalation_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'escalation_events'
                  AND policyname = 'escalation_events_door') THEN
    CREATE POLICY escalation_events_door ON public.escalation_events
      TO sham_app, pmis_app
  USING (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '')
      WITH CHECK (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.escalation_events TO sham_definer;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'escalation_events'
                    AND policyname = 'escalation_events_door_sham') THEN
      CREATE POLICY escalation_events_door_sham ON public.escalation_events
        TO sham_definer USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;
REVOKE ALL ON public.escalation_events FROM PUBLIC;

INSERT INTO public.job_registry (code, name_en, name_ar, cadence, is_active, description, updated_at)
VALUES ('om_escalation_cost', 'O&M escalation and ticket cost capture',
        'تصعيد التشغيل والصيانة والتقاط تكلفة التذاكر', 'daily', true,
        'AUTO-16 (12846): escalation ladder tick + closed-ticket cost lines. The ladder itself is off until om.operations.escalation is configured.',
        now())
ON CONFLICT (code) DO NOTHING;

-- om.fac gains the labour rate (0 = labour lines stay unpriced drafts).
DO $$ DECLARE v jsonb;
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
       SET default_value = coalesce(default_value, '{}'::jsonb)
             || jsonb_build_object('labour_rate_per_hour', 0,
                                   'vendor_sla_deduction_pct', 0),
           updated_at = now()
     WHERE key = 'om.fac';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_escalation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ops jsonb; fac jsonb;
BEGIN
  SELECT value INTO ops FROM public.settings WHERE key = 'om.operations';
  SELECT value INTO fac FROM public.settings WHERE key = 'om.fac';
  RETURN jsonb_build_object(
    'operations_enabled', coalesce((ops -> 'enabled') = 'true'::jsonb, false),
    'escalation', CASE WHEN jsonb_typeof(ops -> 'escalation') = 'array'
                       THEN ops -> 'escalation' ELSE '[]'::jsonb END,
    'resolution_minutes', coalesce(ops -> 'resolution_minutes', '{}'::jsonb),
    'cost_class_rules', coalesce(fac -> 'cost_class_rules',
      '{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}'::jsonb),
    'labour_rate_per_hour', coalesce((fac ->> 'labour_rate_per_hour')::numeric, 0),
    'vendor_sla_deduction_pct', coalesce((fac ->> 'vendor_sla_deduction_pct')::numeric, 0),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ticket_escalation_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_escalation_cfg();
  ladder jsonb := cfg -> 'escalation';
  t record; lvl record; idx int; pct numeric; target_min numeric;
  ids uuid[]; ev uuid; escalated int := 0; notified int := 0;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.om_tickets') IS NULL THEN
    RETURN jsonb_build_object('escalated', 0, 'skipped', 'om_tickets_absent',
      'can_execute', false);
  END IF;
  IF NOT coalesce((cfg ->> 'operations_enabled')::boolean, false)
     OR jsonb_array_length(ladder) = 0 THEN
    RETURN jsonb_build_object('escalated', 0, 'skipped', 'ladder_off',
      'can_execute', false);
  END IF;
  FOR t IN EXECUTE
    'SELECT id, priority, region_id, site_id, project_id, opened_at, title, '
    || 'assignee_user_id FROM public.om_tickets '
    || 'WHERE status IN (''open'',''in_progress'',''paused'')'
  LOOP
    target_min := coalesce((cfg -> 'resolution_minutes' ->> t.priority)::numeric, 0);
    IF target_min <= 0 THEN CONTINUE; END IF;
    pct := round(extract(epoch FROM (now() - t.opened_at)) / 60.0
                 / target_min * 100, 2);
    idx := 0;
    FOR lvl IN SELECT value AS v FROM jsonb_array_elements(ladder) LOOP
      idx := idx + 1;
      IF pct < coalesce((lvl.v ->> 'after_pct')::numeric, 100) THEN CONTINUE; END IF;
      INSERT INTO public.escalation_events
        (ticket_id, level, after_pct, audience, channel)
      VALUES (t.id, idx, coalesce((lvl.v ->> 'after_pct')::numeric, 100),
              coalesce(lvl.v ->> 'to', ''),
              coalesce(nullif(lvl.v ->> 'channel', ''), 'in_app'))
      ON CONFLICT (ticket_id, level) DO NOTHING
      RETURNING id INTO ev;
      IF ev IS NULL THEN CONTINUE; END IF;
      escalated := escalated + 1;
      ids := ARRAY[]::uuid[];
      -- On-call first: the current shift for the ticket scope.
      IF to_regclass('public.om_oncall_shifts') IS NOT NULL THEN
        EXECUTE 'SELECT coalesce(array_agg(DISTINCT user_id), ARRAY[]::uuid[]) '
          || 'FROM public.om_oncall_shifts WHERE user_id IS NOT NULL '
          || 'AND starts_at <= now() AND ends_at > now() '
          || 'AND (region_id IS NULL OR region_id = $1) '
          || 'AND (site_id IS NULL OR site_id = $2) '
          || 'AND (project_id IS NULL OR project_id = $3)'
          INTO ids USING t.region_id, t.site_id, t.project_id;
      END IF;
      IF cardinality(ids) = 0
         AND to_regprocedure('public.automation_flow_recipients(jsonb,integer,uuid,uuid)') IS NOT NULL
         AND coalesce(lvl.v ->> 'to', '') <> '' THEN
        SELECT coalesce(array_agg(DISTINCT r.user_id), ARRAY[]::uuid[]) INTO ids
          FROM public.automation_flow_recipients(
            CASE WHEN lvl.v ->> 'to' LIKE 'group:%'
                 THEN jsonb_build_object('type', 'group',
                        'group', substr(lvl.v ->> 'to', 7))
                 ELSE jsonb_build_object('type', 'role', 'role', lvl.v ->> 'to') END,
            t.region_id, NULL, NULL) r;
      END IF;
      IF cardinality(ids) = 0 AND t.assignee_user_id IS NOT NULL THEN
        ids := ARRAY[t.assignee_user_id];
      END IF;
      IF cardinality(ids) > 0 THEN
        BEGIN
          PERFORM public.notify_emit(ids, 'alert_rule',
            'O&M ticket escalated (level ' || idx || ')',
            'Ticket "' || coalesce(t.title, t.id::text) || '" is at ' || pct
              || '% of its resolution target.',
            '/om/tickets', NULL, t.region_id, 'om', 'none', NULL);
          notified := notified + cardinality(ids);
        EXCEPTION WHEN OTHERS THEN RAISE WARNING '[p1] swallowed SQL error: %', SQLERRM;
        END;
        UPDATE public.escalation_events SET notified_user_ids = ids WHERE id = ev;
      END IF;
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('om-operations:ticket-escalated:' || t.id::text || ':' || idx,
              'om_operations', 'ticket_escalated',
              jsonb_build_object('ticket_id', t.id, 'level', idx, 'pct', pct,
                'audience', lvl.v ->> 'to', 'can_execute', false),
              public.automation_event_subject_key(
                jsonb_build_object('ticket_id', t.id::text),
                'om-operations:ticket-escalated:' || t.id::text || ':' || idx))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('escalated', escalated, 'notified', notified,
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
  IF to_regclass('public.wh_movements') IS NOT NULL THEN
    FOR r IN
      SELECT m.id AS movement_id, l.item_id, i.item_code,
             sum(l.qty) AS qty
        FROM public.wh_movements m
        JOIN public.register_records w ON w.id = m.entity_id
        JOIN public.wh_movement_lines l ON l.movement_id = m.id
        JOIN public.warehouse_items i ON i.id = l.item_id
       WHERE m.kind = 'issue' AND m.status = 'posted'
         AND (w.data ->> 'ticket_id' = p_ticket::text
              OR w.data ->> 'work_order_record_id'
                   = coalesce(t ->> 'work_order_record_id', '')
              OR w.data ->> 'corrective_work_order_id'
                   = coalesce(t ->> 'work_order_record_id', ''))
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

CREATE OR REPLACE FUNCTION public.om_escalation_cost_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE esc jsonb; captured int := 0; lines int := 0; r record; one jsonb;
BEGIN
  esc := public.om_ticket_escalation_tick();
  IF to_regclass('public.om_tickets') IS NOT NULL THEN
    FOR r IN EXECUTE
      'SELECT id FROM public.om_tickets WHERE status IN (''resolved'',''closed'') '
      || 'AND coalesce(closed_at, resolved_at, now()) >= now() - interval ''30 days'''
    LOOP
      one := public.om_ticket_cost_capture(r.id);
      IF coalesce((one ->> 'lines')::int, 0) > 0 THEN
        captured := captured + 1;
        lines := lines + (one ->> 'lines')::int;
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('escalation', esc, 'tickets_captured', captured,
    'cost_lines', lines, 'can_execute', false);
END $$;


-- om.fac reader/save gain the AUTO-16 rate keys (defaults 0).
CREATE OR REPLACE FUNCTION public.om_fac_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version":0,"enabled":false,"retention_release_pct":100,"require_dlp_end":true,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"},"material_variance_tolerance_qty":0,"labour_rate_per_hour":0,"vendor_sla_deduction_pct":0,"ai":{"can_execute":false}}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'om.fac'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.admin_save_om_fac(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om fac: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.fac' FOR UPDATE;
  cur := public.om_fac_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','retention_release_pct','require_dlp_end','require_zero_critical_snags','auto_route_dlp_fault_to_contractor','default_retention_pct','cost_class_rules','material_variance_tolerance_qty','labour_rate_per_hour','vendor_sla_deduction_pct','ai') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  IF coalesce((p_config ->> 'retention_release_pct')::numeric, (cur ->> 'retention_release_pct')::numeric, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/retention_release_pct', 'invalid', 'Between 0 and 100.');
  END IF;
  IF coalesce((p_config ->> 'labour_rate_per_hour')::numeric, 0) < 0
     OR coalesce((p_config ->> 'vendor_sla_deduction_pct')::numeric, 0) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/labour_rate_per_hour', 'invalid', 'Rate >= 0, deduction 0..100.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (cur || p_config || jsonb_build_object('version', v + 1, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.fac';
  PERFORM public.log_audit_write('om_fac_saved', 'setting', 'om.fac', cur, public.om_fac_cfg(), p_reason);
  RETURN public.om_fac_json();
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_escalation_cfg()','om_fac_cfg()','admin_save_om_fac(jsonb,text,integer)', 'om_ticket_escalation_tick()',
      'om_ticket_cost_capture(uuid)', 'om_escalation_cost_tick()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regclass('public.om_cost_lines') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.om_cost_lines TO sham_definer;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'om_cost_lines'
                    AND policyname = 'om_cost_lines_door_sham') THEN
      CREATE POLICY om_cost_lines_door_sham ON public.om_cost_lines
        TO sham_definer USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;

$b12846body$;
END $b12846$;
