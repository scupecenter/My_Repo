-- 999696_portal_finance_event_coverage: items 256-259 (Master decision 679),
-- from the domain-1 core-execution audit on main 6ee71fd69f71.
--
-- 256 Contractors portal IPC/RFI/submittal were switches with no execution:
--     portal.service returned ipc available:false forever although IPC is
--     implemented in the Invoices register (invoice_kind IPC, 999997).
--     IPC is now read from that register with company isolation
--     (external_party_id = the member's party) and the visible scope
--     (live assignment + work actually started, portal_visible_scope).
--     RFI and submittal are created as registers of the EXISTING register
--     engine (register_definitions/register_fields/register_records, the
--     contractors module, 2 approval levels, template + nav + data-reset
--     part) -- no parallel register, table or engine. Portal submission
--     writes through portal_register_submit into register_records with the
--     caller's company as external party. Every switch stays OFF by
--     default (contractors_portal ipc_enabled/rfi_enabled/
--     submittal_enabled); activation is Settings only, no code after.
-- 257 Finance Hub currency was hard-coded LYD in the summary, controls and
--     IPC payment-milestone totals although pmo.finance.base_currency
--     exists. The API now reads that setting; here the two definer sums
--     (finance_hub_advances, finance_hub_outstanding) are patched in place
--     so an advance naming another currency never enters a base-currency
--     total (records naming no currency are base-currency records).
-- 258 finance_hub.block_payment was checked only in the API on single
--     create/update; bulk import was not covered (OpenAPI 0.15.1065).
--     The check now also lives at the database door: a BEFORE trigger on
--     register_records refuses an invoice saved as Paid while the switch
--     is on and the 3-way match flags its order, with the same
--     payment_blocked validation error, so every write door (single,
--     bulk import, template, direct door) is covered and the write rolls
--     back with its transaction. The API check stays as defence in depth.
-- 259 The event-coverage registry declared "every core unit" with 12
--     units, missing sites/warehouse/snags/contractors-portal/WBS/
--     field-forms/assignments. Those 7 units are seeded here and emit
--     from the same automation_event_coverage_emit trigger on their own
--     core table through the same automation_emit_event intake into the
--     one Outbox; the TypeScript registry mirror and its test are updated
--     to the same 19 units. Orchestration stays OFF by default.
-- Sorts after 99965 (event coverage), 999691-999695 and 12730 (portal),
-- before the 9997 RLS sweep and the 9998 definer patch. 999696 verified
-- free on main 6ee71fd69f71, in the reservations registry and among the
-- recent open carriers. Mirror: db/sql/999696_portal_finance_event_coverage.sql
-- (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ------------------------------------------------------------ 256 registers
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('RfiState', 'RFI state', 'حالة طلب المعلومات', false, 'pending', false, 'Where a request for information stands (item 256).'),
  ('SubmittalState', 'Submittal state', 'حالة التقديم', false, 'pending', false, 'Where a submittal stands (item 256).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('RfiState', 'Open', 'Open', 'مفتوح', 10),
  ('RfiState', 'Answered', 'Answered', 'تم الرد', 20),
  ('RfiState', 'Closed', 'Closed', 'مغلق', 30),
  ('RfiState', 'Cancelled', 'Cancelled', 'ملغى', 40),
  ('SubmittalState', 'Submitted', 'Submitted', 'مقدَّم', 10),
  ('SubmittalState', 'UnderReview', 'Under review', 'قيد المراجعة', 20),
  ('SubmittalState', 'Approved', 'Approved', 'معتمد', 30),
  ('SubmittalState', 'Rejected', 'Rejected', 'مرفوض', 40),
  ('SubmittalState', 'Cancelled', 'Cancelled', 'ملغى', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('rfi', 'Requests for Information (RFI)', 'طلبات المعلومات (RFI)', 'contractors', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 231),
  ('submittal', 'Submittals', 'التقديمات (Submittals)', 'contractors', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 232)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('rfi', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'RFI', 10, NULL),
  ('rfi', 'question', 'Question', 'السؤال', 'text', true, false, false, NULL, false, 'RFI', 20, NULL),
  ('rfi', 'discipline', 'Discipline', 'التخصص', 'text', false, false, false, NULL, true, 'RFI', 30, NULL),
  ('rfi', 'answer', 'Answer', 'الرد', 'text', false, true, false, NULL, false, 'Answer', 40, NULL),
  ('rfi', 'procurement_record_id', 'Order (Procurement record)', 'الطلب (سجل المشتريات)', 'text', false, false, false, NULL, false, 'Links', 50, NULL),
  ('rfi', 'task_id', 'Task (id)', 'المهمة (المعرف)', 'text', false, false, false, NULL, false, 'Links', 60, NULL),
  ('rfi', 'due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', false, false, false, NULL, true, 'RFI', 70, NULL),
  ('rfi', 'rfi_state', 'RFI state', 'حالة طلب المعلومات', 'list_code', false, false, false, NULL, true, 'RFI', 80, 'RfiState'),
  ('submittal', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Submittal', 10, NULL),
  ('submittal', 'description', 'Description', 'الوصف', 'text', true, false, false, NULL, false, 'Submittal', 20, NULL),
  ('submittal', 'spec_ref', 'Specification reference', 'مرجع المواصفة', 'text', false, false, false, NULL, true, 'Submittal', 30, NULL),
  ('submittal', 'revision', 'Revision', 'الإصدار', 'text', false, false, false, NULL, true, 'Submittal', 40, NULL),
  ('submittal', 'procurement_record_id', 'Order (Procurement record)', 'الطلب (سجل المشتريات)', 'text', false, false, false, NULL, false, 'Links', 50, NULL),
  ('submittal', 'task_id', 'Task (id)', 'المهمة (المعرف)', 'text', false, false, false, NULL, false, 'Links', 60, NULL),
  ('submittal', 'due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', false, false, false, NULL, true, 'Submittal', 70, NULL),
  ('submittal', 'submittal_state', 'Submittal state', 'حالة التقديم', 'list_code', false, false, false, NULL, true, 'Submittal', 80, 'SubmittalState')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('rfi', 'registers', 42, '999696'),
  ('submittal', 'registers', 43, '999696')
ON CONFLICT (key) DO NOTHING;

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-' || upper(r.register_key), r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["title"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key IN ('rfi', 'submittal')
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

-- Data reset parts for the two registers, patched in place (8260 pattern).
DO $$
DECLARE def text;
  add text := E'\n    (''rfi'', ''registers'', ''project'', 298, ''Requests for Information (RFI)'', ''طلبات المعلومات (RFI)'', ''{sites}''::text[]),\n    (''submittal'', ''registers'', ''project'', 299, ''Submittals'', ''التقديمات (Submittals)'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''rfi''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''rfi''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''rfi'', ''submittal''');
  END IF;
END $$;

-- ------------------------------------------------------------ 256 portal doors
-- IPC/RFI/submittal rows of the caller's company only. The member gate
-- (portal_require_member: portal on, active member, active unsuspended
-- company) plus the feature switch plus the visible scope (live
-- assignment + work actually started) all apply; company membership
-- alone shows nothing, exactly as the related-records read.
CREATE OR REPLACE FUNCTION public.portal_register_items(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  m public.external_portal_members := public.portal_require_member();
  cfg jsonb := public.contractors_portal_cfg();
  scope jsonb;
  orders text[];
  tasks text[];
BEGIN
  -- grant-gate: an active portal member reads only their own company's
  -- IPC/RFI/submittal rows inside their visible scope.
  IF p_kind NOT IN ('ipc', 'rfi', 'submittal') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'Unknown portal register.'))));
  END IF;
  IF NOT coalesce((cfg ->> (p_kind || '_enabled'))::boolean, false) THEN
    RETURN '[]'::jsonb;
  END IF;
  scope := public.portal_visible_scope();
  SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO orders
    FROM jsonb_array_elements_text(scope -> 'order_ids') x;
  SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO tasks
    FROM jsonb_array_elements_text(scope -> 'task_ids') x;
  IF cardinality(orders) = 0 AND cardinality(tasks) = 0 THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(item ORDER BY item ->> 'created_at' DESC)
    FROM (
      SELECT jsonb_build_object(
        'id', r.id, 'entity_id', r.entity_id, 'register_key', r.register_key,
        'title', coalesce(nullif(r.data ->> 'title', ''), nullif(r.data ->> 'ipc_no', ''),
                           nullif(r.data ->> 'invoice_no', ''), r.entity_id::text),
        'state', r.state,
        'record_state', coalesce(r.data ->> 'invoice_state', r.data ->> 'rfi_state',
                                  r.data ->> 'submittal_state'),
        'ipc_no', r.data ->> 'ipc_no',
        'amount', CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+([.][0-9]+)?$'
                       THEN (r.data ->> 'amount')::numeric END,
        'currency', coalesce(nullif(upper(btrim(r.data ->> 'currency')), ''),
                              public.pmo07_finance_settings_json() ->> 'base_currency', 'LYD'),
        'due_date', r.data ->> 'due_date',
        'procurement_record_id', r.data ->> 'procurement_record_id',
        'created_at', r.created_at) AS item
      FROM public.register_records r
      WHERE r.external_party_id = m.party_id
        AND r.state <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM public.register_records n
                         WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
        AND CASE p_kind
              WHEN 'ipc' THEN r.register_key = 'invoices'
                              AND r.data ->> 'invoice_kind' = 'IPC'
                              AND r.data ->> 'procurement_record_id' = ANY (orders)
              ELSE r.register_key = p_kind
                   AND (coalesce(r.data ->> 'procurement_record_id', '') = ANY (orders)
                        OR coalesce(r.data ->> 'task_id', '') = ANY (tasks)
                        OR r.created_by = m.user_id)
            END
      ORDER BY r.created_at DESC
      LIMIT 200
    ) s), '[]'::jsonb);
END $$;

-- Submit an RFI/submittal into the existing register engine. The record
-- is an ordinary register_records entry (2 approval levels, the caller's
-- company as external party), so internal review uses the register
-- screen and its Matrix holders; nothing parallel is created.
CREATE OR REPLACE FUNCTION public.portal_register_submit(p_kind text, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  m public.external_portal_members := public.portal_require_member();
  cfg jsonb := public.contractors_portal_cfg();
  scope jsonb;
  orders text[];
  tasks text[];
  v_site uuid;
  v_region integer;
  v_entity uuid := gen_random_uuid();
  v_id uuid;
  v_data jsonb;
BEGIN
  -- grant-gate: an active portal member submits only for their own
  -- company, inside their visible scope, while the feature switch is on.
  IF p_kind NOT IN ('rfi', 'submittal') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'Unknown portal register.'))));
  END IF;
  IF NOT coalesce((cfg ->> (p_kind || '_enabled'))::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'This portal feature is switched off (Settings > Contractors > Portal).'));
  END IF;
  scope := public.portal_visible_scope();
  SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO orders
    FROM jsonb_array_elements_text(scope -> 'order_ids') x;
  SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO tasks
    FROM jsonb_array_elements_text(scope -> 'task_ids') x;
  IF cardinality(orders) = 0 AND cardinality(tasks) = 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'No live assignment with work actually started covers this submission.'));
  END IF;
  IF coalesce(p_body ->> 'procurement_record_id', '') <> ''
     AND NOT (p_body ->> 'procurement_record_id' = ANY (orders)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF coalesce(p_body ->> 'task_id', '') <> ''
     AND NOT (p_body ->> 'task_id' = ANY (tasks)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF coalesce(p_body ->> 'site_id', '') <> '' THEN
    SELECT s.id, s.region_id INTO v_site, v_region
      FROM public.sites s
     WHERE s.id::text = p_body ->> 'site_id'
       AND EXISTS (SELECT 1 FROM public.task_instances t
                    WHERE t.id::text = ANY (tasks) AND t.site_id = s.id);
    IF v_site IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  v_data := jsonb_strip_nulls(jsonb_build_object(
    'title', nullif(btrim(p_body ->> 'title'), ''),
    'question', CASE WHEN p_kind = 'rfi' THEN nullif(btrim(p_body ->> 'question'), '') END,
    'discipline', CASE WHEN p_kind = 'rfi' THEN nullif(btrim(p_body ->> 'discipline'), '') END,
    'description', CASE WHEN p_kind = 'submittal' THEN nullif(btrim(p_body ->> 'description'), '') END,
    'spec_ref', CASE WHEN p_kind = 'submittal' THEN nullif(btrim(p_body ->> 'spec_ref'), '') END,
    'revision', CASE WHEN p_kind = 'submittal' THEN nullif(btrim(p_body ->> 'revision'), '') END,
    'procurement_record_id', nullif(p_body ->> 'procurement_record_id', ''),
    'task_id', nullif(p_body ->> 'task_id', ''),
    'due_date', nullif(p_body ->> 'due_date', ''),
    'rfi_state', CASE WHEN p_kind = 'rfi' THEN 'Open' END,
    'submittal_state', CASE WHEN p_kind = 'submittal' THEN 'Submitted' END));
  IF v_data ->> 'title' IS NULL
     OR (p_kind = 'rfi' AND v_data ->> 'question' IS NULL)
     OR (p_kind = 'submittal' AND v_data ->> 'description' IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required',
        'message', 'A title and the question/description are required.'))));
  END IF;
  INSERT INTO public.register_records
    (entity_id, version_no, is_current, register_key, record_type, site_id, region_id,
     is_global, state, current_level, levels_required, data, external_party_id,
     source, created_by)
  VALUES
    (v_entity, 1, false, p_kind, NULL, v_site, v_region,
     v_site IS NULL, 'entry', 1, 2, v_data, m.party_id, 'manual', m.user_id)
  RETURNING id INTO v_id;
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (m.party_id, m.user_id, 'portal_' || p_kind || '_submit',
          jsonb_build_object('record_id', v_id, 'entity_id', v_entity));
  RETURN jsonb_build_object('id', v_id, 'entity_id', v_entity, 'register_key', p_kind,
                            'title', v_data ->> 'title', 'state', 'entry',
                            'record_state', coalesce(v_data ->> 'rfi_state',
                                                      v_data ->> 'submittal_state'));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['portal_register_items(text)', 'portal_register_submit(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------ 257 currency sums
-- Patch the two definer sums in place: an advance naming a currency other
-- than the PMO finance base currency never enters the base total.
DO $$
DECLARE f text; def text; pred text :=
  ' AND coalesce(nullif(upper(btrim(r.data ->> ''currency'')), ''''), '
  || 'coalesce(public.pmo07_finance_settings_json() ->> ''base_currency'', ''LYD'')) '
  || '= coalesce(public.pmo07_finance_settings_json() ->> ''base_currency'', ''LYD'')';
BEGIN
  FOREACH f IN ARRAY ARRAY['finance_hub_advances(integer)', 'finance_hub_outstanding()'] LOOP
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('pmo07_finance_settings_json' IN def) = 0 THEN
      IF position('AND NOT EXISTS (SELECT 1 FROM public.register_records n' IN def) = 0 THEN
        RAISE EXCEPTION '% has no register_records latest-version anchor to patch', f;
      END IF;
      def := replace(def, 'AND NOT EXISTS (SELECT 1 FROM public.register_records n',
                     pred || ' AND NOT EXISTS (SELECT 1 FROM public.register_records n');
      EXECUTE def;
    END IF;
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------ 258 payment guard at the DB door
-- The 3-way match flags of one order, the same computation the API runs
-- (FinanceControlsService.match): over-received quantity per item,
-- invoiced (base currency only, item 257) over received value, invoiced
-- over ordered value, beyond the finance_hub tolerance. The invoice
-- being written is counted through p_self_amount/p_self_entity so a
-- BEFORE trigger sees the same total the API saw after its save.
CREATE OR REPLACE FUNCTION public.finance_payment_block_flags(
  p_order text, p_self_entity uuid, p_self_amount numeric) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb;
  tol numeric;
  k numeric;
  base text;
  ordered_value numeric := 0;
  received_value numeric := 0;
  invoiced numeric := 0;
  over boolean := false;
  flags text[] := ARRAY[]::text[];
BEGIN
  -- grant-gate: internal helper of the payment-block trigger; it answers
  -- match flags for one order and is never granted to the app role.
  s := public.ui_features_json() -> 'sections' -> 'finance_hub';
  IF coalesce((s ->> 'block_payment')::boolean, false) IS NOT TRUE THEN
    RETURN flags;
  END IF;
  tol := CASE WHEN (s ->> 'match_tolerance_pct') ~ '^[0-9]+([.][0-9]+)?$'
              THEN (s ->> 'match_tolerance_pct')::numeric ELSE 5 END;
  k := 1 + tol / 100;
  base := coalesce(public.pmo07_finance_settings_json() ->> 'base_currency', 'LYD');
  SELECT coalesce(sum(coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0)
                      * coalesce(nullif(r.data ->> 'unit_price', '')::numeric, 0)), 0)
    INTO ordered_value
    FROM public.register_records r
   WHERE r.register_key = 'contract_boq'
     AND r.data ->> 'procurement_record_id' = p_order
     AND NOT EXISTS (SELECT 1 FROM public.register_records n
                      WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
  SELECT coalesce(sum(g.qty * l.price), 0),
         coalesce(bool_or(g.qty > l.qty * k), false)
    INTO received_value, over
    FROM (
      SELECT nullif(r.data ->> 'warehouse_item_id', '') AS item,
             sum(coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0)) AS qty,
             max(coalesce(nullif(r.data ->> 'unit_price', '')::numeric, 0)) AS price
        FROM public.register_records r
       WHERE r.register_key = 'contract_boq'
         AND r.data ->> 'procurement_record_id' = p_order
         AND nullif(r.data ->> 'warehouse_item_id', '') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.register_records n
                          WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
       GROUP BY 1
    ) l
    LEFT JOIN (
      SELECT wl.item_id::text AS item, sum(wl.qty) AS qty
        FROM public.register_records r
        JOIN public.wh_movements mv ON mv.entity_id = r.entity_id
                                   AND mv.status = 'posted' AND mv.kind = 'receipt'
        JOIN public.wh_movement_lines wl ON wl.movement_id = mv.id
       WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided'
         AND r.record_type IN ('pl', 'open')
         AND r.data ->> 'procurement_order_id' = p_order
       GROUP BY 1
    ) g ON g.item = l.item;
  SELECT coalesce(sum(coalesce(nullif(r.data ->> 'amount', '')::numeric, 0)), 0)
         + coalesce(p_self_amount, 0)
    INTO invoiced
    FROM public.register_records r
   WHERE r.register_key = 'invoices'
     AND r.data ->> 'procurement_record_id' = p_order
     AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
     AND coalesce(nullif(upper(btrim(r.data ->> 'currency')), ''), base) = base
     AND (p_self_entity IS NULL OR r.entity_id <> p_self_entity)
     AND NOT EXISTS (SELECT 1 FROM public.register_records n
                      WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
  IF over THEN flags := flags || 'over_received'; END IF;
  IF invoiced > received_value * k AND invoiced > 0 THEN
    flags := flags || 'invoiced_over_received';
  END IF;
  IF invoiced > ordered_value * k AND invoiced > 0 THEN
    flags := flags || 'invoiced_over_ordered';
  END IF;
  RETURN flags;
END $$;

CREATE OR REPLACE FUNCTION public.finance_payment_block_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  flags text[];
  amount numeric;
BEGIN
  -- grant-gate: trigger function only; never granted to the app role.
  IF NEW.data ->> 'invoice_state' <> 'Paid'
     OR coalesce(NEW.data ->> 'procurement_record_id', '') = '' THEN
    RETURN NEW;
  END IF;
  amount := CASE WHEN NEW.data ->> 'amount' ~ '^-?[0-9]+([.][0-9]+)?$'
                 THEN (NEW.data ->> 'amount')::numeric ELSE 0 END;
  BEGIN
    flags := public.finance_payment_block_flags(
      NEW.data ->> 'procurement_record_id', NEW.entity_id, amount);
  EXCEPTION WHEN OTHERS THEN
    -- The match/settings are not readable in this context (the API guard
    -- likewise refuses nothing then); never break an unrelated write.
    RETURN NEW;
  END;
  IF cardinality(flags) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object(
        'path', '/data/invoice_state', 'code', 'payment_blocked',
        'message', 'The 3-way match flags this order (' || array_to_string(flags, ', ')
          || '). Fix the quantities or amounts, or ask an admin to switch the payment block off.'))));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_finance_payment_block_guard ON public.register_records;
CREATE TRIGGER b_finance_payment_block_guard
  BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'invoices')
  EXECUTE FUNCTION public.finance_payment_block_guard();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['finance_payment_block_flags(text,uuid,numeric)',
                           'finance_payment_block_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

-- ------------------------------------------------------------ 259 event coverage
INSERT INTO public.automation_event_coverage_registry
  (unit, source, events, emitter_kind, emitter_ref, table_name, sort_order) VALUES
  ('sites', 'sites', ARRAY['site_changed'], 'coverage_trigger', 'trigger on sites', 'sites', 130),
  ('warehouse', 'warehouse', ARRAY['warehouse_changed'], 'coverage_trigger', 'trigger on wh_movements', 'wh_movements', 140),
  ('snags', 'snags', ARRAY['snag_changed'], 'coverage_trigger', 'trigger on snags', 'snags', 150),
  ('contractors_portal', 'contractors_portal', ARRAY['contractors_portal_changed'], 'coverage_trigger', 'trigger on external_portal_members', 'external_portal_members', 160),
  ('wbs', 'wbs', ARRAY['wbs_changed'], 'coverage_trigger', 'trigger on pmo_wbs_nodes', 'pmo_wbs_nodes', 170),
  ('field_forms', 'field_forms', ARRAY['field_form_changed'], 'coverage_trigger', 'trigger on field_form_submissions', 'field_form_submissions', 180),
  ('assignments', 'assignments', ARRAY['assignment_changed'], 'coverage_trigger', 'trigger on user_role_assignments', 'user_role_assignments', 190)
ON CONFLICT (unit) DO UPDATE SET source = EXCLUDED.source, events = EXCLUDED.events,
  emitter_kind = EXCLUDED.emitter_kind, emitter_ref = EXCLUDED.emitter_ref,
  table_name = EXCLUDED.table_name, sort_order = EXCLUDED.sort_order, updated_at = now();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sites', 'wh_movements', 'snags', 'external_portal_members',
      'pmo_wbs_nodes', 'field_form_submissions', 'user_role_assignments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS automation_event_coverage_emit ON public.%I', t);
    EXECUTE format('CREATE TRIGGER automation_event_coverage_emit AFTER INSERT OR UPDATE ON public.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION public.automation_event_coverage_emit()', t);
  END LOOP;
END $$;
