-- 202701021348_om_operations_warehouse (O&M 5/8): O&M fault operations PM/CM/EM with dispatch
-- and response/restore SLA over the existing corrective_work_orders register, and spare
-- parts INSIDE the existing Warehouse. There is deliberately NO om_spare_parts table:
-- a spare part is a warehouse_items row flagged is_spare (the single Warehouse spare definition, 999730 names; with min/max stock), issue and
-- return are ordinary warehouse movements (te_dn/te_rn through wh_create_movement and
-- Warehouse approval) whose wh_movement_lines are tagged contract / site (movement) /
-- qty / serials / lots / work order / disposition, and material reconciliation
-- (contractual / received / installed / consumed / remaining / surplus / damaged) is
-- derived from those posted movements. BOMs live in wh_boms / wh_bom_lines next to the
-- item master; reorder reuses warehouse_reorder_limits and admin_save_reorder_limit.
-- Mirror: db/sql/202701021348_om_operations_warehouse.sql (kept byte-identical).
-- Additive and safe to repeat. 999729 verified free on main ea7bfb3e611b, in
-- docs/reference/migration-reservations.md and among open carriers at claim time; it
-- sorts after 8102 (corrective work orders), 3822 (warehouse lots) and 9639 (settings
-- registry), and before the 9997 policy sweep and the 9998 definer patch.
--
-- GRANTS (complete and disclosed; nothing else is granted by this migration)
--   * sham_definer: SELECT, INSERT, UPDATE, DELETE on wh_boms / wh_bom_lines, plus the
--     narrow reads/writes its doors need on existing tables (below).
--     EXECUTE on every om_* function below (owner sham_definer).
--   * sham_reset_owner: SELECT, DELETE on wh_boms / wh_bom_lines (project data).
--   * sham_app and sham_app (when present): EXECUTE on the four doors only
--     (om_tag_movement_lines, om_set_spare_part, om_save_bom, om_boms_json). No table
--     grant: both BOM tables are REVOKE ALL from PUBLIC, sham_app and sham_app with
--     ENABLE + FORCE row-level security and one definer-only policy.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- spare parts in Warehouse
ALTER TABLE public.warehouse_items
  ADD COLUMN IF NOT EXISTS is_spare boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS criticality text,
  ADD COLUMN IF NOT EXISTS min_stock numeric(14,3),
  ADD COLUMN IF NOT EXISTS max_stock numeric(14,3);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_min_max') THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_min_max
      CHECK ((min_stock IS NULL OR min_stock >= 0) AND (max_stock IS NULL OR max_stock >= 0)
             AND (min_stock IS NULL OR max_stock IS NULL OR min_stock <= max_stock));
  END IF;
END $$;
-- No spare index here: warehouse_items_spare_idx is owned by the single
-- Warehouse spare definition (999730, #4481); one definition, one index.

-- ---------------------------------------------------------------- BOM inside Warehouse
CREATE TABLE IF NOT EXISTS public.wh_boms (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,40}$'),
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 200),
  name_ar      text,
  asset_ref    text,
  site_id      uuid,
  region_id    integer,
  contract_ref text,
  om_kind      text CHECK (om_kind IS NULL OR om_kind IN ('PM', 'CM', 'EM')),
  is_active    boolean NOT NULL DEFAULT true,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_boms_site_fkey FOREIGN KEY (site_id, region_id)
    REFERENCES public.sites (id, region_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT wh_boms_site_region_pair CHECK ((site_id IS NULL) = (region_id IS NULL))
);
COMMENT ON TABLE public.wh_boms IS '999729: O&M bill of materials inside Warehouse (asset/site/contract scoped); written only by om_save_bom.';
CREATE INDEX IF NOT EXISTS wh_boms_site_idx ON public.wh_boms (site_id) WHERE site_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wh_bom_lines (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id     uuid NOT NULL REFERENCES public.wh_boms (id) ON DELETE CASCADE,
  item_id    uuid NOT NULL REFERENCES public.warehouse_items (id) ON DELETE RESTRICT,
  qty_per    numeric(14,3) NOT NULL CHECK (qty_per > 0),
  scrap_pct  numeric(6,3) NOT NULL DEFAULT 0 CHECK (scrap_pct >= 0 AND scrap_pct <= 100),
  mandatory  boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  UNIQUE (bom_id, item_id)
);
COMMENT ON TABLE public.wh_bom_lines IS '999729: BOM lines over warehouse_items (spare parts); qty_per plus scrap_pct is the requirement.';
CREATE INDEX IF NOT EXISTS wh_bom_lines_item_idx ON public.wh_bom_lines (item_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wh_boms', 'wh_bom_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, sham_app', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wh_boms, public.wh_bom_lines TO sham_definer;
GRANT SELECT, UPDATE ON public.warehouse_items TO sham_definer;
GRANT SELECT ON public.wh_movements, public.sites, public.register_records TO sham_definer;
GRANT SELECT, UPDATE ON public.wh_movement_lines TO sham_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.wh_boms, public.wh_bom_lines TO sham_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- movement-line tags
ALTER TABLE public.wh_movement_lines
  ADD COLUMN IF NOT EXISTS contract_ref text,
  ADD COLUMN IF NOT EXISTS work_order_entity_id uuid,
  ADD COLUMN IF NOT EXISTS om_kind text,
  ADD COLUMN IF NOT EXISTS disposition text,
  ADD COLUMN IF NOT EXISTS bom_line_id uuid REFERENCES public.wh_bom_lines (id) ON DELETE SET NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wh_movement_lines_om_kind') THEN
    ALTER TABLE public.wh_movement_lines ADD CONSTRAINT wh_movement_lines_om_kind
      CHECK (om_kind IS NULL OR om_kind IN ('PM', 'CM', 'EM'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wh_movement_lines_disposition') THEN
    ALTER TABLE public.wh_movement_lines ADD CONSTRAINT wh_movement_lines_disposition
      CHECK (disposition IS NULL OR disposition IN ('issued', 'installed', 'consumed', 'damaged', 'returned', 'surplus'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS wh_movement_lines_work_order_idx
  ON public.wh_movement_lines (work_order_entity_id) WHERE work_order_entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS wh_movement_lines_contract_idx
  ON public.wh_movement_lines (contract_ref) WHERE contract_ref IS NOT NULL;

-- ---------------------------------------------------------------- O&M fields on the work-order register
INSERT INTO public.list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('OmKind', 'O&M kind', 'نوع التشغيل والصيانة', false, 'pending', false, 'PM preventive, CM corrective, EM emergency (999729).'),
  ('OmFaultCategory', 'Fault category', 'تصنيف العطل', false, 'pending', true, 'O&M fault category (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('OmKind', 'PM', 'PM - Preventive', 'PM - وقائية', 10),
  ('OmKind', 'CM', 'CM - Corrective', 'CM - تصحيحية', 20),
  ('OmKind', 'EM', 'EM - Emergency', 'EM - طارئة', 30),
  ('OmFaultCategory', 'Power', 'Power', 'طاقة', 10),
  ('OmFaultCategory', 'Transmission', 'Transmission', 'نقل', 20),
  ('OmFaultCategory', 'RAN', 'RAN', 'شبكة نفاذ', 30),
  ('OmFaultCategory', 'Civil', 'Civil', 'مدني', 40),
  ('OmFaultCategory', 'Cooling', 'Cooling', 'تبريد', 50),
  ('OmFaultCategory', 'Other', 'Other', 'أخرى', 90)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('corrective_work_orders', 'om_kind', 'O&M Kind (PM/CM/EM)', 'نوع O&M', 'list_code', false, false, false, NULL, true, 'O&M Dispatch', 300, 'OmKind'),
  ('corrective_work_orders', 'fault_category', 'Fault Category', 'تصنيف العطل', 'list_code', false, false, false, NULL, true, 'O&M Dispatch', 302, 'OmFaultCategory'),
  ('corrective_work_orders', 'fault_code', 'Fault / Alarm Code', 'رمز العطل / الإنذار', 'text', false, false, false, NULL, true, 'O&M Dispatch', 304, NULL),
  ('corrective_work_orders', 'reported_at', 'Reported At', 'وقت البلاغ', 'text', false, true, false, NULL, true, 'O&M Dispatch', 306, NULL),
  ('corrective_work_orders', 'dispatch_team_ref', 'Dispatch Team', 'فريق الإرسال', 'text', false, false, false, NULL, true, 'O&M Dispatch', 308, NULL),
  ('corrective_work_orders', 'dispatched_at', 'Dispatched At', 'وقت الإرسال', 'text', false, true, false, NULL, true, 'O&M Dispatch', 310, NULL),
  ('corrective_work_orders', 'responded_at', 'Responded At', 'وقت الاستجابة', 'text', false, true, false, NULL, true, 'O&M Dispatch', 312, NULL),
  ('corrective_work_orders', 'restored_at', 'Restored At', 'وقت الاستعادة', 'text', false, true, false, NULL, true, 'O&M Dispatch', 314, NULL),
  ('corrective_work_orders', 'bom_code', 'BOM Code', 'رمز قائمة المواد', 'text', false, false, false, NULL, true, 'Materials', 316, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
INSERT INTO public.register_sections (register_key, name_en, name_ar, sort_order)
SELECT 'corrective_work_orders', 'O&M Dispatch', 'إرسال O&M', 32
 WHERE NOT EXISTS (SELECT 1 FROM public.register_sections s
                    WHERE s.register_key = 'corrective_work_orders' AND s.name_en = 'O&M Dispatch');

-- O&M policy beside the existing work-order policy (Settings > Register rules).
UPDATE public.register_definitions
   SET rules = jsonb_set(
     CASE WHEN jsonb_typeof(rules -> 'work_orders') = 'object' THEN rules
          ELSE jsonb_set(coalesce(rules, '{}'::jsonb), '{work_orders}', '{}'::jsonb, true) END,
     '{work_orders,om}',
     '{"enabled":true,"sla":{"PM":{"response_hours":72,"restore_hours":168},"CM":{"response_hours":24,"restore_hours":72},"EM":{"response_hours":1,"restore_hours":4}},"require_fault_category":true,"require_dispatch_team":true,"require_contract_tag":true,"block_return_over_issued":true}'::jsonb,
     true)
 WHERE register_key = 'corrective_work_orders'
   AND NOT (coalesce(rules -> 'work_orders', '{}'::jsonb) ? 'om');

-- ---------------------------------------------------------------- doors
CREATE OR REPLACE FUNCTION public.om_actor_can(p_module text, p_action text, p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  regs := public.wf_actor_regions(p_module, p_action::"PermissionAction");
  IF regs IS NULL THEN RETURN true; END IF;
  IF p_region IS NOT NULL THEN RETURN p_region = ANY (regs); END IF;
  RETURN cardinality(regs) > 0;
END $$;

-- Tag the lines of one warehouse movement with contract / work order / O&M kind /
-- disposition / BOM line. Site and qty already live on the movement and its lines;
-- serials and lots keep their existing homes (line serials, wh_movement_lots).
CREATE OR REPLACE FUNCTION public.om_tag_movement_lines(p_movement uuid, p_tags jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.wh_movements%ROWTYPE; tag jsonb; n integer := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.wh_movements WHERE id = p_movement;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF m.created_by IS DISTINCT FROM public.app_actor()
     AND NOT public.om_actor_can('warehouse', 'edit', m.region_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not tag this warehouse movement.'));
  END IF;
  IF jsonb_typeof(p_tags) <> 'array' OR jsonb_array_length(p_tags) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/tags', 'required', 'At least one tagged line.')));
  END IF;
  FOR tag IN SELECT value FROM jsonb_array_elements(p_tags) LOOP
    IF nullif(btrim(coalesce(tag ->> 'contract_ref', '')), '') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contract_ref', 'required', 'Every O&M material line carries its contract.')));
    END IF;
    IF tag ->> 'om_kind' IS NOT NULL AND tag ->> 'om_kind' NOT IN ('PM', 'CM', 'EM') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/om_kind', 'not_in_list', 'PM, CM or EM.')));
    END IF;
    IF tag ->> 'disposition' IS NOT NULL
       AND tag ->> 'disposition' NOT IN ('issued', 'installed', 'consumed', 'damaged', 'returned', 'surplus') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/disposition', 'not_in_list', 'Unknown disposition.')));
    END IF;
    IF nullif(tag ->> 'work_order_entity_id', '') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.register_records r
       WHERE r.register_key = 'corrective_work_orders' AND r.entity_id = (tag ->> 'work_order_entity_id')::uuid) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/work_order_entity_id', 'not_found', 'Unknown work order.')));
    END IF;
    UPDATE public.wh_movement_lines l SET
      contract_ref = btrim(tag ->> 'contract_ref'),
      work_order_entity_id = nullif(tag ->> 'work_order_entity_id', '')::uuid,
      om_kind = nullif(tag ->> 'om_kind', ''),
      disposition = nullif(tag ->> 'disposition', ''),
      bom_line_id = nullif(tag ->> 'bom_line_id', '')::uuid
     WHERE l.movement_id = p_movement AND l.item_id = (tag ->> 'item_id')::uuid;
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/item_id', 'not_found', 'The movement has no line for this item.')));
    END IF;
    n := n + 1;
  END LOOP;
  PERFORM public.log_audit_write('om_movement_tagged', 'wh_movement', p_movement::text, NULL,
    jsonb_build_object('lines', n), 'O&M material tags (999729)');
  RETURN jsonb_build_object('movement_id', p_movement, 'tagged_lines', n);
END $$;

-- Flag/unflag a warehouse item as a spare part and set min/max; reorder level/qty go
-- through the existing admin_save_reorder_limit door when named.
CREATE OR REPLACE FUNCTION public.om_set_spare_part(p_item uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE it public.warehouse_items%ROWTYPE; before jsonb; after jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.om_actor_can('warehouse_items', 'edit', NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a warehouse-items editor changes spare-part policy.'));
  END IF;
  PERFORM public.calc_require_reason(p ->> 'reason');
  SELECT * INTO it FROM public.warehouse_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF (p ? 'min_qty' AND nullif(p ->> 'min_qty', '') IS NOT NULL AND (p ->> 'min_qty')::numeric < 0)
     OR (p ? 'max_qty' AND nullif(p ->> 'max_qty', '') IS NOT NULL AND (p ->> 'max_qty')::numeric < 0)
     OR (nullif(p ->> 'min_qty', '') IS NOT NULL AND nullif(p ->> 'max_qty', '') IS NOT NULL
         AND (p ->> 'min_qty')::numeric > (p ->> 'max_qty')::numeric) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/min_qty', 'invalid', 'min_qty must not exceed max_qty.')));
  END IF;
  before := jsonb_build_object('is_spare_part', it.is_spare, 'spare_category', it.criticality,
                               'min_qty', it.min_stock, 'max_qty', it.max_stock);
  UPDATE public.warehouse_items SET
    is_spare = coalesce((p ->> 'is_spare_part')::boolean, it.is_spare),
    criticality = CASE WHEN p ? 'spare_category' THEN nullif(btrim(coalesce(p ->> 'spare_category', '')), '') ELSE it.criticality END,
    min_stock = CASE WHEN p ? 'min_qty' THEN nullif(p ->> 'min_qty', '')::numeric ELSE it.min_stock END,
    max_stock = CASE WHEN p ? 'max_qty' THEN nullif(p ->> 'max_qty', '')::numeric ELSE it.max_stock END,
    version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_item RETURNING * INTO it;
  IF (p ? 'reorder_level' OR p ? 'reorder_qty')
     AND to_regprocedure('public.admin_save_reorder_limit(uuid,numeric,numeric,text,integer)') IS NOT NULL THEN
    PERFORM public.admin_save_reorder_limit(p_item,
      nullif(p ->> 'reorder_level', '')::numeric, nullif(p ->> 'reorder_qty', '')::numeric,
      btrim(p ->> 'reason'), NULL);
  END IF;
  after := jsonb_build_object('item_id', it.id, 'item_code', it.item_code, 'is_spare_part', it.is_spare,
                              'spare_category', it.criticality, 'min_qty', it.min_stock, 'max_qty', it.max_stock,
                              'version', it.version);
  PERFORM public.log_audit_write('om_spare_part_update', 'warehouse_item', p_item::text, before, after, btrim(p ->> 'reason'));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.om_bom_json(p_bom public.wh_boms) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p_bom.id, 'code', p_bom.code, 'name_en', p_bom.name_en, 'name_ar', p_bom.name_ar,
    'asset_ref', p_bom.asset_ref, 'site_id', p_bom.site_id, 'region_id', p_bom.region_id,
    'contract_ref', p_bom.contract_ref, 'om_kind', p_bom.om_kind, 'is_active', p_bom.is_active,
    'version', p_bom.version, 'created_at', p_bom.created_at, 'updated_at', p_bom.updated_at,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'item_id', l.item_id, 'item_code', i.item_code, 'item_name', i.name,
        'uom', i.unit, 'serial_tracked', i.serialised, 'is_spare_part', i.is_spare,
        'qty_per', l.qty_per, 'scrap_pct', l.scrap_pct, 'mandatory', l.mandatory)
        ORDER BY l.sort_order, i.item_code)
      FROM public.wh_bom_lines l JOIN public.warehouse_items i ON i.id = l.item_id
     WHERE l.bom_id = p_bom.id), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.om_boms_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.om_actor_can('warehouse', 'view', NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the Warehouse view.'));
  END IF;
  regs := CASE WHEN public.app_actor_is_system_admin() THEN NULL
               ELSE public.wf_actor_regions('warehouse', 'view'::"PermissionAction") END;
  RETURN coalesce((SELECT jsonb_agg(public.om_bom_json(b) ORDER BY b.code)
                     FROM public.wh_boms b
                    WHERE regs IS NULL OR b.region_id IS NULL OR b.region_id = ANY (regs)), '[]'::jsonb);
END $$;

-- Create or replace one BOM (header + lines in one audited, version-checked save).
CREATE OR REPLACE FUNCTION public.om_save_bom(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.wh_boms%ROWTYPE; line jsonb; i integer := 0; site_region integer; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.om_actor_can('warehouse_items', 'edit', NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a warehouse-items editor changes a BOM.'));
  END IF;
  PERFORM public.calc_require_reason(p ->> 'reason');
  IF jsonb_typeof(p -> 'lines') <> 'array' OR jsonb_array_length(p -> 'lines') = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines', 'required', 'A BOM needs at least one line.')));
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p -> 'lines') LOOP
    IF (line ->> 'item_id')::uuid = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines', 'duplicate', 'One line per item in a BOM.')));
    END IF;
    seen := seen || (line ->> 'item_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.warehouse_items w WHERE w.id = (line ->> 'item_id')::uuid AND w.is_active) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/item_id', 'not_found', 'Unknown warehouse item.')));
    END IF;
    IF coalesce((line ->> 'qty_per')::numeric, 0) <= 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/qty_per', 'invalid', 'qty_per is above zero.')));
    END IF;
    IF coalesce((line ->> 'scrap_pct')::numeric, 0) < 0 OR coalesce((line ->> 'scrap_pct')::numeric, 0) > 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/scrap_pct', 'invalid', 'scrap_pct is 0 to 100.')));
    END IF;
  END LOOP;
  IF nullif(p ->> 'site_id', '') IS NOT NULL THEN
    SELECT region_id INTO site_region FROM public.sites WHERE id = (p ->> 'site_id')::uuid;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'not_found', 'Unknown site.'))); END IF;
  END IF;
  IF nullif(p ->> 'id', '') IS NOT NULL THEN
    SELECT * INTO b FROM public.wh_boms WHERE id = (p ->> 'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF nullif(p ->> 'version', '') IS NOT NULL AND (p ->> 'version')::integer <> b.version THEN
      PERFORM public.wf_err('precondition_failed');
    END IF;
  ELSE
    SELECT * INTO b FROM public.wh_boms WHERE code = p ->> 'code' FOR UPDATE;
  END IF;
  IF b.id IS NULL THEN
    INSERT INTO public.wh_boms (code, name_en, name_ar, asset_ref, site_id, region_id, contract_ref, om_kind, is_active, created_by)
    VALUES (p ->> 'code', btrim(p ->> 'name_en'), nullif(btrim(coalesce(p ->> 'name_ar', '')), ''),
            nullif(btrim(coalesce(p ->> 'asset_ref', '')), ''), nullif(p ->> 'site_id', '')::uuid, site_region,
            nullif(btrim(coalesce(p ->> 'contract_ref', '')), ''), nullif(p ->> 'om_kind', ''),
            coalesce((p ->> 'is_active')::boolean, true), public.app_actor())
    RETURNING * INTO b;
  ELSE
    UPDATE public.wh_boms SET code = p ->> 'code', name_en = btrim(p ->> 'name_en'),
      name_ar = nullif(btrim(coalesce(p ->> 'name_ar', '')), ''),
      asset_ref = nullif(btrim(coalesce(p ->> 'asset_ref', '')), ''),
      site_id = nullif(p ->> 'site_id', '')::uuid, region_id = site_region,
      contract_ref = nullif(btrim(coalesce(p ->> 'contract_ref', '')), ''),
      om_kind = nullif(p ->> 'om_kind', ''), is_active = coalesce((p ->> 'is_active')::boolean, is_active),
      version = version + 1, updated_at = clock_timestamp()
     WHERE id = b.id RETURNING * INTO b;
    DELETE FROM public.wh_bom_lines WHERE bom_id = b.id;
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p -> 'lines') LOOP
    i := i + 1;
    INSERT INTO public.wh_bom_lines (bom_id, item_id, qty_per, scrap_pct, mandatory, sort_order)
    VALUES (b.id, (line ->> 'item_id')::uuid, (line ->> 'qty_per')::numeric,
            coalesce((line ->> 'scrap_pct')::numeric, 0), coalesce((line ->> 'mandatory')::boolean, true), i * 10);
  END LOOP;
  PERFORM public.log_audit_write('om_bom_save', 'wh_bom', b.id::text, NULL,
    jsonb_build_object('code', b.code, 'version', b.version, 'lines', i), btrim(p ->> 'reason'));
  RETURN public.om_bom_json(b);
END $$;


-- Entity deletion (full CRUD): delete one BOM (lines cascade, movement-line
-- tags null out) or remove one item's spare-part policy (the warehouse item
-- itself stays). Warehouse-items delete grant + a reason, audited.
CREATE OR REPLACE FUNCTION public.om_delete_bom(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.wh_boms%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.om_actor_can('warehouse_items', 'delete', NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a warehouse-items deleter deletes a BOM.'));
  END IF;
  PERFORM public.calc_require_reason(p ->> 'reason');
  SELECT * INTO b FROM public.wh_boms WHERE id = nullif(p ->> 'id', '')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.wh_boms WHERE id = b.id;
  PERFORM public.log_audit_write('om_bom_delete', 'wh_bom', b.id::text, to_jsonb(b),
    jsonb_build_object('deleted', true), btrim(p ->> 'reason'));
  RETURN jsonb_build_object('ok', true, 'entity', 'bom', 'id', b.id, 'deleted', true);
END $$;

CREATE OR REPLACE FUNCTION public.om_delete_spare_part(p_item uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE it public.warehouse_items%ROWTYPE; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.om_actor_can('warehouse_items', 'delete', NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a warehouse-items deleter removes spare-part policy.'));
  END IF;
  PERFORM public.calc_require_reason(p ->> 'reason');
  SELECT * INTO it FROM public.warehouse_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  before := jsonb_build_object('is_spare_part', it.is_spare, 'spare_category', it.criticality,
                               'min_qty', it.min_stock, 'max_qty', it.max_stock);
  UPDATE public.warehouse_items SET
    is_spare = false, criticality = NULL, min_stock = NULL, max_stock = NULL,
    version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_item RETURNING * INTO it;
  IF to_regprocedure('public.admin_save_reorder_limit(uuid,numeric,numeric,text,integer)') IS NOT NULL THEN
    PERFORM public.admin_save_reorder_limit(p_item, NULL, NULL, btrim(p ->> 'reason'), NULL);
  END IF;
  PERFORM public.log_audit_write('om_spare_part_delete', 'warehouse_item', p_item::text, before,
    jsonb_build_object('deleted', true, 'is_spare_part', false), btrim(p ->> 'reason'));
  RETURN jsonb_build_object('ok', true, 'entity', 'spare_part', 'id', p_item, 'deleted', true);
END $$;

-- ---------------------------------------------------------------- function grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_actor_can(text,text,integer)', 'om_bom_json(public.wh_boms)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_tag_movement_lines(uuid,jsonb)', 'om_set_spare_part(uuid,jsonb)',
    'om_save_bom(jsonb)', 'om_boms_json()',
    'om_delete_bom(jsonb)', 'om_delete_spare_part(uuid,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Data-reset decisions: BOM tables are project data deleted with the warehouse part,
-- after wh_movement_lines (which points at wh_bom_lines). Patched in place, idempotent.
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021348_om_operations_warehouse).
SELECT public.cat_reset_table_upsert('wh_bom_lines', 'delete', 'warehouse', 'ARRAY[''warehouse'']', 0, NULL, 'ARC-03 catalogue row (202701021348_om_operations_warehouse)');
SELECT public.cat_reset_table_upsert('wh_boms', 'delete', 'warehouse', 'ARRAY[''warehouse'']', 0, NULL, 'ARC-03 catalogue row (202701021348_om_operations_warehouse)');
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'',';
  found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_boms''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_movement_lines'', ''wh_bom_lines'', ''wh_boms'', ''wh_movements'',');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_operations_applied', 'register', 'corrective_work_orders',
        jsonb_build_object('migration', 999729, 'om_kinds', jsonb_build_array('PM', 'CM', 'EM'),
                           'spare_parts', 'warehouse_items.is_spare'),
        'Migration 999729: O&M PM/CM/EM dispatch SLA and spare parts inside Warehouse (no parallel table).'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_operations_applied');

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('om_warehouse', 'registers', 97, '999729')
ON CONFLICT (key) DO NOTHING;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021348_om_operations_warehouse); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.wh_boms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wh_boms FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.wh_boms FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.wh_bom_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wh_bom_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.wh_bom_lines FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
