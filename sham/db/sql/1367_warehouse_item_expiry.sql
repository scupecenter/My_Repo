-- 1367_warehouse_item_expiry (FINAL-T4, decision 4 item 4): a nullable expiry date on the warehouse item and its entry in the expiry radar (0360).
-- Mirror: db/sql/1367_warehouse_item_expiry.sql (kept identical to prisma/migrations/1367_warehouse_item_expiry/migration.sql).
--
--   1. warehouse_items.expiry_date date NULL: the date after which the stock of the item should not be used. Optional; the item master writer
--      (admin_save_warehouse_item, 0053 text plus the field) and wh_item_json (0159 text plus the field) carry it, so it is audited and history-restorable like the other item fields.
--   2. expiry_radar_notify (0360 text plus a branch): the setting entry `warehouse` {"field": "expiry_date", "lead_days": [30, 14, 7]} is added when absent. For that entry the radar reads
--      the active items whose expiry_date is within the largest lead time, one in-app notice per item, date and lead step (same title form, same dedupe), to the holders of the
--      Matrix row of the `warehouse` register in each region. Notices only: no stock, item or date is changed. E-mail only if an admin adds the kind to mail.notification_kinds, as before.
--
-- No new table, endpoint, grant or permission: the definer already reads warehouse_items, regions and the Matrix tables. No data-reset change (a column of an existing table).
-- Idempotent: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE, and the setting entry only when absent.

ALTER TABLE warehouse_items ADD COLUMN IF NOT EXISTS expiry_date date;
COMMENT ON COLUMN warehouse_items.expiry_date IS '1367: optional expiry date of the item; the expiry radar (setting expiry.radar, entry warehouse) notices the Warehouse Matrix holders before it.';

CREATE OR REPLACE FUNCTION admin_save_warehouse_item(p_id uuid, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.warehouse_items%ROWTYPE; old_i public.warehouse_items%ROWTYPE; iid uuid; before jsonb; used boolean; pend boolean; rule jsonb; n int := 0; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch ? 'code_source' AND coalesce(p_patch ->> 'code_source', '') NOT IN ('master', 'internal_provisional') THEN
    errs := errs || public.reg_err_item('/code_source', 'not_in_list', 'master or internal_provisional.');
  END IF;
  IF p_patch ? 'need_rules' THEN
    IF jsonb_typeof(p_patch -> 'need_rules') <> 'array' THEN errs := errs || public.reg_err_item('/need_rules', 'invalid', 'A list.');
    ELSE
      FOR rule IN SELECT * FROM jsonb_array_elements(p_patch -> 'need_rules') LOOP
        errs := errs || public.wh_need_rule_errors(rule, '/need_rules/' || n);
        n := n + 1;
      END LOOP;
      n := 0;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.warehouse_items x WHERE x.item_code = p_patch ->> 'code') THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'An item with this code exists already.'));
    END IF;
    INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date)
    VALUES (p_patch ->> 'code', coalesce(p_patch ->> 'category', 'General'), p_patch ->> 'name_en', p_patch ->> 'name_ar', p_patch ->> 'uom', coalesce((p_patch ->> 'serial_tracked')::boolean, false),
            p_patch ->> 'manufacturer', (p_patch ->> 'contract_qty')::numeric, (p_patch ->> 'planned_delivery_date')::date, p_patch ->> 'progress_item_code', coalesce((p_patch ->> 'is_active')::boolean, true),
            coalesce(p_patch ->> 'code_source', 'internal_provisional'), (p_patch ->> 'expiry_date')::date)
    RETURNING * INTO i;
    iid := i.id;
    before := NULL;
  ELSE
    SELECT * INTO old_i FROM public.warehouse_items WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> old_i.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.wh_item_json(old_i);
    used := EXISTS (SELECT 1 FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id WHERE li.item_id = p_id AND m.status <> 'cancelled')
            OR EXISTS (SELECT 1 FROM public.warehouse_serials s WHERE s.item_id = p_id);
    pend := EXISTS (SELECT 1 FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id WHERE li.item_id = p_id AND m.status = 'pending');
    IF used AND ((p_patch ? 'uom' AND p_patch ->> 'uom' IS DISTINCT FROM old_i.unit) OR (p_patch ? 'serial_tracked' AND (p_patch ->> 'serial_tracked')::boolean IS DISTINCT FROM old_i.serialised)) THEN
      PERFORM public.wf_err('item_in_use', jsonb_build_object('detail', 'This item has movements: its unit and serial tracking can no longer change.',
        'errors', public.reg_err_item('/uom', 'item_in_use', 'The unit and the serial tracking of an item with movements are fixed.')));
    END IF;
    IF pend AND p_patch ? 'is_active' AND (p_patch ->> 'is_active')::boolean = false THEN
      PERFORM public.wf_err('item_in_use', jsonb_build_object('detail', 'This item has pending movements: it cannot be deactivated yet.',
        'errors', public.reg_err_item('/is_active', 'item_in_use', 'Finish or cancel the pending movements first.')));
    END IF;
    UPDATE public.warehouse_items SET
      name = coalesce(p_patch ->> 'name_en', name),
      name_ar = CASE WHEN p_patch ? 'name_ar' THEN p_patch ->> 'name_ar' ELSE name_ar END,
      unit = coalesce(p_patch ->> 'uom', unit),
      item_group = coalesce(p_patch ->> 'category', item_group),
      serialised = coalesce((p_patch ->> 'serial_tracked')::boolean, serialised),
      manufacturer = CASE WHEN p_patch ? 'manufacturer' THEN p_patch ->> 'manufacturer' ELSE manufacturer END,
      contract_qty = CASE WHEN p_patch ? 'contract_qty' THEN (p_patch ->> 'contract_qty')::numeric ELSE contract_qty END,
      planned_delivery_date = CASE WHEN p_patch ? 'planned_delivery_date' THEN (p_patch ->> 'planned_delivery_date')::date ELSE planned_delivery_date END,
      progress_item_code = CASE WHEN p_patch ? 'progress_item_code' THEN p_patch ->> 'progress_item_code' ELSE progress_item_code END,
      expiry_date = CASE WHEN p_patch ? 'expiry_date' THEN (p_patch ->> 'expiry_date')::date ELSE expiry_date END,
      code_source = coalesce(p_patch ->> 'code_source', code_source),
      is_active = coalesce((p_patch ->> 'is_active')::boolean, is_active),
      version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO i;
    iid := p_id;
  END IF;
  IF p_patch ? 'need_rules' THEN
    DELETE FROM public.warehouse_item_need_rules WHERE item_id = iid;
    FOR rule IN SELECT * FROM jsonb_array_elements(p_patch -> 'need_rules') LOOP
      n := n + 1;
      INSERT INTO public.warehouse_item_need_rules (item_id, need_unit, quantity, quantity_rule, applies_when, sort_order, status)
      VALUES (iid, btrim(rule ->> 'need_unit'), (rule ->> 'quantity')::numeric, nullif(rule -> 'quantity_rule', 'null'::jsonb), nullif(rule -> 'applies_when', 'null'::jsonb), n,
              coalesce(rule ->> 'status', 'pending_configuration'));
    END LOOP;
    SELECT * INTO i FROM public.warehouse_items WHERE id = iid;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'warehouse_item_create' WHEN (p_patch ->> 'is_active') = 'false' THEN 'warehouse_item_deactivate' ELSE 'warehouse_item_update' END,
    'warehouse_item', iid::text, before, public.wh_item_json(i), p_reason);
  RETURN jsonb_build_object('id', iid, 'version', i.version);
END $$;

CREATE OR REPLACE FUNCTION wh_item_json(i public.warehouse_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', i.item_code, 'name_en', i.name, 'name_ar', i.name_ar, 'uom', i.unit, 'category', i.item_group, 'serial_tracked', i.serialised,
    'manufacturer', i.manufacturer, 'contract_qty', i.contract_qty, 'planned_delivery_date', i.planned_delivery_date, 'expiry_date', i.expiry_date, 'progress_item_code', i.progress_item_code,
    'code_source', i.code_source, 'is_active', i.is_active, 'version', i.version, 'custom', coalesce(i.custom, '{}'::jsonb),
    'need_rules', coalesce((SELECT jsonb_agg(jsonb_build_object('need_unit', n.need_unit, 'quantity', n.quantity, 'status', n.status, 'quantity_rule', n.quantity_rule, 'applies_when', n.applies_when) ORDER BY n.sort_order, n.id)
                            FROM public.warehouse_item_need_rules n WHERE n.item_id = i.id), '[]'::jsonb))
$$;

UPDATE settings SET value = jsonb_set(value, '{registers,warehouse}', '{"field": "expiry_date", "lead_days": [30, 14, 7]}'::jsonb, true), updated_at = now()
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'warehouse');

CREATE OR REPLACE FUNCTION expiry_radar_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; reg record; rec record; lead integer; leads integer[]; tier integer; days_left integer;
  v_title text; n integer := 0; u record; cell uuid; lvl text; rows_n integer; wrec record; rg record;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE OR jsonb_typeof(cfg -> 'registers') <> 'object' THEN RETURN 0; END IF;
  FOR reg IN SELECT e.key AS register_key, e.value AS v FROM jsonb_each(cfg -> 'registers') e LOOP
    IF jsonb_typeof(reg.v) <> 'object' OR jsonb_typeof(reg.v -> 'lead_days') <> 'array' OR coalesce(reg.v ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN CONTINUE; END IF;
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads
      FROM jsonb_array_elements_text(reg.v -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) = 0 THEN CONTINUE; END IF;
    -- 1367: warehouse items. The entry `warehouse` reads warehouse_items.expiry_date (central stock, no region); the holders are those of the Matrix row of the
    -- `warehouse` register in each region. Active items only. Same one-notice-per-step rule and the same title form as the register branch.
    IF reg.register_key = 'warehouse' THEN
      IF reg.v ->> 'field' IS DISTINCT FROM 'expiry_date' THEN CONTINUE; END IF;
      FOR wrec IN
        SELECT i.id, i.item_code, i.expiry_date AS dt FROM public.warehouse_items i
        WHERE i.is_active AND i.expiry_date BETWEEN d AND d + leads[array_length(leads, 1)]
      LOOP
        days_left := wrec.dt - d;
        tier := NULL;
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        v_title := 'Expiry in ' || tier::text || ' days or less: Warehouse item ' || wrec.item_code || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
        FOR rg IN SELECT x.id FROM public.regions x ORDER BY x.id LOOP
          FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
            cell := public.reg_cell_row('warehouse', rg.id, lvl);
            IF cell IS NULL THEN CONTINUE; END IF;
            FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rg.id, public.reg_module('warehouse'), 'entry') e LOOP
              INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
              SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                     days_left::text || ' day(s) left (expiry_date ' || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the item to check the stock or update the date.',
                     '/warehouse'
              WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
              GET DIAGNOSTICS rows_n = ROW_COUNT;
              n := n + rows_n;
            END LOOP;
          END LOOP;
        END LOOP;
      END LOOP;
      CONTINUE;
    END IF;
    FOR rec IN
      SELECT r.id, r.register_key, r.region_id, (r.data ->> (reg.v ->> 'field'))::date AS dt, public.reg_label(r.id) AS label
      FROM public.register_records r
      WHERE r.register_key = reg.register_key AND r.is_current AND r.state = 'approved'
        AND (r.data ->> (reg.v ->> 'field')) ~ '^\d{4}-\d{2}-\d{2}$'
        AND (r.data ->> (reg.v ->> 'field'))::date BETWEEN d AND d + leads[array_length(leads, 1)]
    LOOP
      days_left := rec.dt - d;
      tier := NULL;
      FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
      IF tier IS NULL THEN CONTINUE; END IF;
      v_title := 'Expiry in ' || tier::text || ' days or less: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
      FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
        cell := public.reg_cell_row(rec.register_key, rec.region_id, lvl);
        IF cell IS NULL THEN CONTINUE; END IF;
        FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rec.region_id, public.reg_module(rec.register_key), 'entry') e LOOP
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                 days_left::text || ' day(s) left (' || (reg.v ->> 'field') || ' ' || to_char(rec.dt, 'YYYY-MM-DD') || '). Open the record to renew or update it.',
                 '/registers/' || rec.register_key || '/records/' || rec.id::text
          WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
          GET DIAGNOSTICS rows_n = ROW_COUNT;
          n := n + rows_n;
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_save_warehouse_item(uuid, jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION wh_item_json(public.warehouse_items) OWNER TO pmis_definer;
  ALTER FUNCTION expiry_radar_notify(date) OWNER TO pmis_definer;
END $$;
