-- 999812_warehouse_spare_parts: spare parts and material reconciliation inside the
-- existing Warehouse (O&M spares). No parallel table, register or engine.
-- Mirror: db/sql/999812_warehouse_spare_parts.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * warehouse_items gains is_spare (boolean, default false),
--     contract_allocation_qty (numeric, the quantity of this spare allocated under
--     its contract) and contract_ref (the contract the allocation belongs to).
--     CHECKs refuse a contract allocation on a non-spare item, a negative
--     allocation, and an allocation without a contract reference, so the rule
--     holds for every writer, not only the API.
--   * admin_save_warehouse_item / wh_item_json are patched in place
--     (pg_get_functiondef, 564 pattern, idempotent) so the three fields are
--     saved, audited and history-restorable like the other item fields. The
--     writer also refuses (validation_failed) an allocation patch that would
--     leave a non-spare item allocated or an allocation without a contract.
--   * Reorder stays the existing warehouse_reorder_limits (0413) and its
--     stock_below_reorder alert (0475); the spare-parts reconciliation read
--     (GET /warehouse/spare-parts/reconciliation) joins those limits instead of
--     duplicating them. Reconciliation is derived from the existing posted
--     movements and installed quantities: remaining = issued - installed -
--     returned. Nothing is stored twice.
--   * Handover: readiness_handover gains the SPARE_PART handover fields
--     (spare_part_handover list_code over the HandoverSparePart catalogue with
--     values SPARE_PART / SPARE_PART_PENDING / SPARE_PART_NA,
--     spare_part_handover_date, spare_part_receiver) in the HOTO package
--     section, so spare parts are handed over explicitly in the one handover
--     register. The list is editable in Settings > Dropdown lists.
--
-- No new table, grant, permission or setting: the columns belong to
-- warehouse_items (existing RLS/grants), the fields to the existing register
-- engine. Additive and safe to repeat. 999812 verified free on main
-- ab8e521fad8e (tree + migration-reservations registry) and not in the open
-- O&M carriers (999720/999741 titles) at authoring time. It sorts after the
-- 9997 policy sweep and 9998 definer patch in lexicographic order; it creates
-- no policy and patches only the two item functions above, preserving their
-- current bodies (including the 564 entity-lock check).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.warehouse_items ADD COLUMN IF NOT EXISTS is_spare boolean NOT NULL DEFAULT false;
ALTER TABLE public.warehouse_items ADD COLUMN IF NOT EXISTS contract_allocation_qty numeric(14,3);
ALTER TABLE public.warehouse_items ADD COLUMN IF NOT EXISTS contract_ref text;
COMMENT ON COLUMN public.warehouse_items.is_spare IS '999812: the item is a spare part; only spare items carry a contract allocation and appear in the spare-parts reconciliation.';
COMMENT ON COLUMN public.warehouse_items.contract_allocation_qty IS '999812: quantity of this spare part allocated under contract_ref; NULL = no contract allocation. Refused on non-spare items.';
COMMENT ON COLUMN public.warehouse_items.contract_ref IS '999812: contract reference of the spare-parts allocation; required when contract_allocation_qty is set.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_allocation_check' AND conrelid = 'public.warehouse_items'::regclass) THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_allocation_check
      CHECK ((contract_allocation_qty IS NULL OR contract_allocation_qty >= 0)
             AND (is_spare OR (contract_allocation_qty IS NULL AND contract_ref IS NULL))
             AND (contract_allocation_qty IS NULL OR nullif(btrim(contract_ref), '') IS NOT NULL)
             AND (contract_ref IS NULL OR char_length(contract_ref) <= 120));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS warehouse_items_spare_idx ON public.warehouse_items (item_code) WHERE is_spare AND is_active;

-- Patch the item writer and its JSON in place; each replace is guarded so a
-- repeat run changes nothing, and a missing anchor fails loudly instead of
-- silently shipping a writer that drops the spare fields.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_warehouse_item(uuid,jsonb,text,integer)'::regprocedure);
  IF position('is_spare' IN def) = 0 THEN
    IF position('INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date)' IN def) = 0
       OR position('coalesce(p_patch ->> ''code_source'', ''internal_provisional''), (p_patch ->> ''expiry_date'')::date)' IN def) = 0
       OR position('expiry_date = CASE WHEN p_patch ? ''expiry_date'' THEN (p_patch ->> ''expiry_date'')::date ELSE expiry_date END,' IN def) = 0 THEN
      RAISE EXCEPTION '999812: admin_save_warehouse_item anchors not found; refusing to patch blind';
    END IF;
    def := replace(def,
      'INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date)',
      'INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date, is_spare, contract_allocation_qty, contract_ref)');
    def := replace(def,
      'coalesce(p_patch ->> ''code_source'', ''internal_provisional''), (p_patch ->> ''expiry_date'')::date)',
      'coalesce(p_patch ->> ''code_source'', ''internal_provisional''), (p_patch ->> ''expiry_date'')::date, coalesce((p_patch ->> ''is_spare'')::boolean, false), (p_patch ->> ''contract_allocation_qty'')::numeric, nullif(btrim(p_patch ->> ''contract_ref''), ''''))');
    def := replace(def,
      'expiry_date = CASE WHEN p_patch ? ''expiry_date'' THEN (p_patch ->> ''expiry_date'')::date ELSE expiry_date END,',
      'expiry_date = CASE WHEN p_patch ? ''expiry_date'' THEN (p_patch ->> ''expiry_date'')::date ELSE expiry_date END, is_spare = coalesce((p_patch ->> ''is_spare'')::boolean, is_spare), contract_allocation_qty = CASE WHEN p_patch ? ''contract_allocation_qty'' THEN (p_patch ->> ''contract_allocation_qty'')::numeric ELSE contract_allocation_qty END, contract_ref = CASE WHEN p_patch ? ''contract_ref'' THEN nullif(btrim(p_patch ->> ''contract_ref''), '''') ELSE contract_ref END,');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.wh_item_json(public.warehouse_items)'::regprocedure);
  IF position('is_spare' IN def) = 0 THEN
    IF position('''code_source'', i.code_source,' IN def) = 0 THEN
      RAISE EXCEPTION '999812: wh_item_json anchor not found; refusing to patch blind';
    END IF;
    def := replace(def, '''code_source'', i.code_source,',
      '''code_source'', i.code_source, ''is_spare'', i.is_spare, ''contract_allocation_qty'', i.contract_allocation_qty, ''contract_ref'', i.contract_ref,');
    EXECUTE def;
  END IF;
END $$;

-- SPARE_PART in the one handover register (readiness_handover, HOTO package).
INSERT INTO public.list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('HandoverSparePart', 'Spare parts handover', 'تسليم قطع الغيار', false, 'pending', false, 'SPARE_PART handover state on readiness_handover (999812; Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('HandoverSparePart', 'SPARE_PART', 'Spare parts handed over', 'سُلّمت قطع الغيار', 10),
  ('HandoverSparePart', 'SPARE_PART_PENDING', 'Spare parts handover pending', 'تسليم قطع الغيار معلّق', 20),
  ('HandoverSparePart', 'SPARE_PART_NA', 'No spare parts for this site', 'لا قطع غيار لهذا الموقع', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, false, v.is_actual, false, NULL::jsonb, true, 'HOTO package',
       coalesce((SELECT max(f.sort_order) FROM public.register_fields f WHERE f.register_key = v.register_key), 0) + v.ord,
       v.list_catalogue
  FROM (VALUES
  ('readiness_handover', 'spare_part_handover', 'Spare Parts Handover (SPARE_PART)', 'تسليم قطع الغيار', 'list_code', false, 10, 'HandoverSparePart'),
  ('readiness_handover', 'spare_part_handover_date', 'Spare Parts Handover Date', 'تاريخ تسليم قطع الغيار', 'date', true, 20, NULL),
  ('readiness_handover', 'spare_part_receiver', 'Spare Parts Receiver', 'مستلم قطع الغيار', 'text', false, 30, NULL)
) v(register_key, code, label_en, label_ar, field_type, is_actual, ord, list_catalogue)
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT public.tpl_sync_all();
