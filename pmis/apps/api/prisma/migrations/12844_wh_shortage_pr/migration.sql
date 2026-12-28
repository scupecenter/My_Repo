-- 12844_wh_shortage_pr: AUTO-14 on carrier #4526.
-- wh_shortage_to_pr(date): net shortage per item = site need
-- (wh_site_need_lines_batch, only with a signed-in actor -- the batch
-- door refuses a bare job) + reorder level - available on hand
-- (wh_stock_levels) - quantity already on open procurement drafts/orders
-- (data.order_lines). Lines group by preferred supplier + region; one
-- procurement entry draft per group (representative site = largest
-- shortage site of the group, every site need kept in order_lines),
-- dedupe key in data/custom, split at warehouse.auto_pr.max_value_per_draft
-- when prices are known. Settings warehouse.auto_pr ship OFF; the daily
-- material_replenishment job is seeded active and gated by the setting.
-- A posted receipt movement linked to a PO opens one invoice draft with
-- received lines and a match result; a quantity/price mismatch notifies
-- the configured finance role and emits warehouse.invoice_mismatch.
-- 12735 sorts before 12844, so no carrier-source append is needed.
-- Mirror: db/sql/12844_wh_shortage_pr.sql (byte-identical).
DO $b12844$ BEGIN
  IF to_regclass('public.warehouse_items') IS NULL OR to_regclass('public.settings') IS NULL OR to_regclass('public.job_registry') IS NULL OR to_regclass('public.register_records') IS NULL THEN RETURN; END IF;
  EXECUTE $b12844body$
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('warehouse.auto_pr',
  '{"enabled":false,"scope":"CW","max_value_per_draft":0,"finance_role":"FINANCE","unit_prices":{}}'::jsonb,
  'Warehouse shortage to purchase request (12844): OFF by default; scope is the procurement scope of generated drafts, max_value_per_draft caps one draft when prices are known, finance_role is notified on receipt mismatch.',
  now())
ON CONFLICT (key) DO NOTHING;
-- Fresh-install order: settings_registry is created by 9639, which sorts
-- AFTER 12844, so this registration is guarded here and re-asserted by
-- the carrier's late migration 99999982 (sorts after 9639). On an
-- existing database it registers here exactly as before.
DO $reg12844$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'settings_registry'
                    AND column_name = 'editor') THEN
    EXECUTE $ins12844$INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('warehouse.auto_pr', 'registers', 'object',
   '{"enabled":false,"scope":"CW","max_value_per_draft":0,"finance_role":"FINANCE","unit_prices":{}}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Warehouse shortage to purchase request (12844): enable switch, procurement scope, draft value cap, finance role, per-item unit prices by item_code.',
   'warehouse auto pr (12844)', now(), ARRAY['global'],
   '{"required_keys":["enabled","scope","max_value_per_draft","finance_role"]}'::jsonb,
   '{"control":"json","section":"registers/warehouse-auto-pr","label_en":"Warehouse auto PR","label_ar":"طلب شراء تلقائي من المستودع","order":844}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/warehouse","en":"Warehouse","ar":"المستودع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;$ins12844$;
  END IF;
END $reg12844$;
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('material_replenishment', 'Material replenishment (shortage to PR)', 'تجديد المواد (النقص إلى طلب شراء)', 'daily', true)
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.warehouse_auto_pr_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"enabled":false,"scope":"CW","max_value_per_draft":0,"finance_role":"FINANCE","unit_prices":{}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'warehouse.auto_pr';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

-- One procurement/invoice entry draft, deduped by custom marker.
CREATE OR REPLACE FUNCTION public.wh_auto_record_ensure(
  p_register text, p_site uuid, p_region int, p_data jsonb, p_dedupe text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid;
BEGIN
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = p_register AND is_active AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.entity_id INTO eid FROM public.register_records r
   WHERE r.register_key = p_register AND r.state <> 'voided'
     AND r.custom -> 'wh_auto' ->> 'dedupe' = p_dedupe
   ORDER BY r.version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN RETURN eid; END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global,
     is_current, state, levels_required, data, custom, created_by,
     level_opened_at, source)
  VALUES (eid, p_register,
     CASE WHEN p_register = 'procurement' THEN 'pr' END,
     p_site, p_region, p_site IS NULL, true, 'entry', d.approval_levels,
     coalesce(p_data, '{}'::jsonb),
     jsonb_build_object('wh_auto', jsonb_build_object(
       'dedupe', p_dedupe, 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  RETURN eid;
END $$;

CREATE OR REPLACE FUNCTION public.wh_shortage_to_pr(p_date date DEFAULT public.cal_today())
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.warehouse_auto_pr_cfg();
  max_value numeric := coalesce((cfg ->> 'max_value_per_draft')::numeric, 0);
  need_source text := 'reorder_only';
  grp record; line record; draft uuid; drafts int := 0; lines int := 0;
  chunk jsonb; chunk_value numeric; chunk_no int; dedupe text; price numeric;
BEGIN
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('drafts', 0, 'lines', 0,
      'skipped', 'warehouse_auto_pr_off', 'can_execute', false);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'warehouse auto PR requires a session or a job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('wh-shortage-to-pr:' || p_date::text));
  CREATE TEMP TABLE IF NOT EXISTS wh_auto_shortage (
    item_id uuid, item_code text, supplier_party_id uuid, region_id int,
    site_id uuid, net numeric, unit_price numeric) ON COMMIT DROP;
  DELETE FROM wh_auto_shortage;
  -- Site need component: the batch door needs a signed-in actor; a bare
  -- job run says so in need_source instead of pretending it read need.
  CREATE TEMP TABLE IF NOT EXISTS wh_auto_need (
    item_id uuid, site_id uuid, region_id int, short numeric) ON COMMIT DROP;
  DELETE FROM wh_auto_need;
  IF public.app_actor() IS NOT NULL
     AND to_regprocedure('public.wh_site_need_lines_batch(uuid[])') IS NOT NULL THEN
    need_source := 'site_need_batch';
    INSERT INTO wh_auto_need (item_id, site_id, region_id, short)
    SELECT (e ->> 'item_id')::uuid, s.id, s.region_id,
           coalesce((e ->> 'short')::numeric, (e ->> 'need')::numeric, 0)
      FROM (SELECT array_agg(id ORDER BY id) AS ids FROM public.sites) a
      CROSS JOIN LATERAL public.wh_site_need_lines_batch(a.ids) l
      JOIN public.sites s ON s.id = a.ids[l.site_ord]
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(l.items) = 'array' THEN l.items ELSE '[]'::jsonb END) e
     WHERE coalesce(e ->> 'item_id', '') ~ '^[0-9a-f-]{36}$'
       AND coalesce((e ->> 'short')::numeric, (e ->> 'need')::numeric, 0) > 0;
  END IF;
  INSERT INTO wh_auto_shortage (item_id, item_code, supplier_party_id, region_id, site_id, net, unit_price)
  SELECT i.id, i.item_code, sup.supplier_party_id,
         coalesce(nd.region_id, rep.region_id), rep.site_id,
         greatest(0,
           coalesce(nd.short, 0)
           + coalesce(l.reorder_level, 0)
           - coalesce(st.available, 0)
           - coalesce(open_qty.qty, 0)),
         coalesce((cfg -> 'unit_prices' ->> i.item_code)::numeric, 0)
    FROM public.warehouse_items i
    LEFT JOIN public.warehouse_reorder_limits l ON l.item_id = i.id
    LEFT JOIN public.wh_stock_levels(NULL::uuid, NULL::uuid) st ON st.item_id = i.id
    LEFT JOIN (SELECT item_id, sum(short) AS short, min(region_id) AS region_id
                 FROM wh_auto_need GROUP BY item_id) nd ON nd.item_id = i.id
    LEFT JOIN LATERAL (SELECT site_id, region_id FROM wh_auto_need n
                        WHERE n.item_id = i.id ORDER BY short DESC LIMIT 1) rep ON true
    LEFT JOIN public.warehouse_item_suppliers sup
      ON sup.item_id = i.id AND sup.is_preferred
    LEFT JOIN LATERAL (
      SELECT coalesce(sum((e ->> 'qty')::numeric), 0) AS qty
        FROM public.register_records r
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(r.data -> 'order_lines') = 'array'
               THEN r.data -> 'order_lines' ELSE '[]'::jsonb END) e
       WHERE r.register_key = 'procurement' AND r.is_current AND r.state <> 'voided'
         AND lower(coalesce(r.data ->> 'order_status', '')) NOT IN
             ('closed', 'cancelled', 'received', 'completed')
         AND e ->> 'item_id' = i.id::text) open_qty ON true
   WHERE i.is_active
     AND (l.item_id IS NOT NULL OR nd.item_id IS NOT NULL);
  DELETE FROM wh_auto_shortage WHERE net <= 0;
  FOR grp IN SELECT supplier_party_id, region_id,
                    (array_agg(site_id ORDER BY net DESC))[1] AS site_id,
                    count(*) AS n, sum(net * unit_price) AS value
               FROM wh_auto_shortage GROUP BY supplier_party_id, region_id
              ORDER BY supplier_party_id NULLS LAST, region_id NULLS LAST LOOP
    chunk := '[]'::jsonb; chunk_value := 0; chunk_no := 0;
    FOR line IN SELECT * FROM wh_auto_shortage
                 WHERE supplier_party_id IS NOT DISTINCT FROM grp.supplier_party_id
                   AND region_id IS NOT DISTINCT FROM grp.region_id
                 ORDER BY item_code LOOP
      price := line.unit_price;
      IF max_value > 0 AND chunk <> '[]'::jsonb
         AND chunk_value + line.net * price > max_value THEN
        chunk_no := chunk_no + 1;
        dedupe := 'auto-pr:' || p_date::text || ':'
          || coalesce(grp.supplier_party_id::text, 'none') || ':'
          || coalesce(grp.region_id::text, 'none') || ':' || chunk_no::text
          || ':' || md5(chunk::text);
        draft := public.wh_auto_record_ensure('procurement', grp.site_id, grp.region_id,
          jsonb_build_object('scope', coalesce(nullif(cfg ->> 'scope', ''), 'CW'),
            'pr_date', p_date::text, 'order_status', 'Draft',
            'supplier_party_id', grp.supplier_party_id::text,
            'auto_pr_key', dedupe, 'order_lines', chunk,
            'remark', 'Auto PR from warehouse shortage (12844).'), dedupe);
        IF draft IS NOT NULL THEN drafts := drafts + 1; END IF;
        chunk := '[]'::jsonb; chunk_value := 0;
      END IF;
      chunk := chunk || jsonb_build_object('item_id', line.item_id,
        'item_code', line.item_code, 'qty', line.net,
        'unit_price', price, 'site_id', line.site_id);
      chunk_value := chunk_value + line.net * price;
      lines := lines + 1;
    END LOOP;
    IF chunk <> '[]'::jsonb THEN
      chunk_no := chunk_no + 1;
      dedupe := 'auto-pr:' || p_date::text || ':'
        || coalesce(grp.supplier_party_id::text, 'none') || ':'
        || coalesce(grp.region_id::text, 'none') || ':' || chunk_no::text
        || ':' || md5(chunk::text);
      draft := public.wh_auto_record_ensure('procurement', grp.site_id, grp.region_id,
        jsonb_build_object('scope', coalesce(nullif(cfg ->> 'scope', ''), 'CW'),
          'pr_date', p_date::text, 'order_status', 'Draft',
          'supplier_party_id', grp.supplier_party_id::text,
          'auto_pr_key', dedupe, 'order_lines', chunk,
          'remark', 'Auto PR from warehouse shortage (12844).'), dedupe);
      IF draft IS NOT NULL THEN drafts := drafts + 1; END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('drafts', drafts, 'lines', lines,
    'need_source', need_source, 'date', p_date, 'can_execute', false);
END $$;

-- Posted receipt with a PO -> one invoice draft + match result.
CREATE OR REPLACE FUNCTION public.wh_receipt_invoice_apply(p_movement uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.warehouse_auto_pr_cfg();
  m public.wh_movements%ROWTYPE;
  wh_rec public.register_records%ROWTYPE;
  po public.register_records%ROWTYPE;
  received jsonb; amount numeric := 0; mismatch boolean := false;
  dedupe text; inv uuid; subj jsonb; u record; notified int := 0;
BEGIN
  SELECT * INTO m FROM public.wh_movements WHERE id = p_movement;
  IF NOT FOUND OR m.kind <> 'receipt' OR m.status <> 'posted' THEN
    RETURN jsonb_build_object('invoice', false, 'skipped', 'not_posted_receipt',
      'can_execute', false);
  END IF;
  SELECT * INTO wh_rec FROM public.register_records
   WHERE entity_id = m.entity_id AND state <> 'voided'
   ORDER BY version_no DESC LIMIT 1;
  IF wh_rec.id IS NOT NULL AND coalesce(wh_rec.data ->> 'procurement_record_id', '') <> '' THEN
    SELECT * INTO po FROM public.register_records
     WHERE entity_id::text = wh_rec.data ->> 'procurement_record_id'
       AND register_key = 'procurement' AND state <> 'voided'
     ORDER BY version_no DESC LIMIT 1;
  END IF;
  IF po.id IS NULL AND wh_rec.id IS NOT NULL
     AND coalesce(wh_rec.data ->> 'po_wo_no', '') <> '' THEN
    SELECT * INTO po FROM public.register_records
     WHERE register_key = 'procurement' AND state <> 'voided'
       AND data ->> 'po_wo_no' = wh_rec.data ->> 'po_wo_no'
     ORDER BY version_no DESC LIMIT 1;
  END IF;
  IF po.id IS NULL THEN
    RETURN jsonb_build_object('invoice', false, 'skipped', 'no_po_link',
      'can_execute', false);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'item_id', l.item_id, 'item_code', i.item_code, 'qty', l.qty,
           'unit_price', coalesce(ol.unit_price, 0),
           'ordered_qty', ol.qty) ORDER BY i.item_code), '[]'::jsonb),
         coalesce(sum(l.qty * coalesce(ol.unit_price, 0)), 0),
         coalesce(bool_or(ol.qty IS NULL OR l.qty <> ol.qty
                          OR coalesce(ol.unit_price, 0) = 0), false)
    INTO received, amount, mismatch
    FROM public.wh_movement_lines l
    JOIN public.warehouse_items i ON i.id = l.item_id
    LEFT JOIN LATERAL (
      SELECT (e ->> 'qty')::numeric AS qty,
             (e ->> 'unit_price')::numeric AS unit_price
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(po.data -> 'order_lines') = 'array'
               THEN po.data -> 'order_lines' ELSE '[]'::jsonb END) e
       WHERE e ->> 'item_id' = l.item_id::text LIMIT 1) ol ON true
   WHERE l.movement_id = m.id;
  dedupe := 'auto-invoice:' || m.id::text;
  inv := public.wh_auto_record_ensure('invoices',
    coalesce(m.site_id, po.site_id), coalesce(m.region_id, po.region_id),
    jsonb_build_object(
      'invoice_no', 'AUTO-' || upper(substr(m.id::text, 1, 8)),
      'invoice_kind', 'Supplier',
      'supplier', coalesce(po.data ->> 'supplier_party_id', ''),
      'procurement_record_id', po.entity_id::text,
      'invoice_date', coalesce(m.posted_at::date, public.cal_today())::text,
      'received_date', coalesce(m.posted_at::date, public.cal_today())::text,
      'amount', amount, 'invoice_state', 'Received',
      'received_lines', received,
      'match_result', CASE WHEN mismatch THEN 'mismatch' ELSE 'matched' END,
      'remark', 'Auto invoice draft from posted receipt (12844).'), dedupe);
  IF mismatch AND inv IS NOT NULL THEN
    dedupe := 'warehouse:invoice-mismatch:' || m.id::text;
    subj := jsonb_build_object('movement_id', m.id,
      'procurement_record_id', po.entity_id, 'invoice_record_id', inv,
      'amount', amount, 'received_lines', received,
      'occurrence_key', dedupe, 'can_execute', false);
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES (dedupe, 'warehouse', 'invoice_mismatch', subj,
            public.automation_event_subject_key(subj, dedupe))
    ON CONFLICT (dedupe_key) DO NOTHING;
    IF to_regprocedure('public.automation_flow_recipients(jsonb,integer,uuid,jsonb)') IS NOT NULL
       AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_emit') THEN
      FOR u IN SELECT * FROM public.automation_flow_recipients(
                 jsonb_build_object('type', 'role',
                   'role', coalesce(nullif(cfg ->> 'finance_role', ''), 'FINANCE')),
                 coalesce(m.region_id, po.region_id), NULL, subj) LOOP
        PERFORM public.notify_emit(ARRAY[u.user_id], 'warehouse_invoice_mismatch',
          'Receipt does not match its purchase order',
          'A posted receipt opened an invoice draft with a quantity or price mismatch.',
          '/registers/invoices', NULL, coalesce(m.region_id, po.region_id),
          'invoices', 'none', NULL);
        notified := notified + 1;
      END LOOP;
    END IF;
  END IF;
  RETURN jsonb_build_object('invoice', inv IS NOT NULL, 'invoice_record_id', inv,
    'amount', amount, 'match_result', CASE WHEN mismatch THEN 'mismatch' ELSE 'matched' END,
    'finance_notified', notified, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.wh_receipt_invoice_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.kind = 'receipt' AND NEW.status = 'posted'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'posted') THEN
    PERFORM public.wh_receipt_invoice_apply(NEW.id);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.wh_movements') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'wh_receipt_invoice_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER wh_receipt_invoice_trg
      AFTER INSERT OR UPDATE OF status ON public.wh_movements
      FOR EACH ROW EXECUTE FUNCTION public.wh_receipt_invoice_trg();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warehouse_auto_pr_cfg()',
      'wh_shortage_to_pr(date)', 'wh_receipt_invoice_apply(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['wh_auto_record_ensure(text,uuid,integer,jsonb,text)',
      'wh_receipt_invoice_trg()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

$b12844body$;
END $b12844$;
