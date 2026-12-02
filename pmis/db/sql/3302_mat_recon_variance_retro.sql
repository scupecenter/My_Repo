-- 3302_mat_recon_variance_retro: the computed variance and the retro path of Material Reconciliation (B2; contract 0.15.3300).
-- Mirror: db/sql/3302_mat_recon_variance_retro.sql (kept identical to prisma/migrations/3302_mat_recon_variance_retro/migration.sql). Stacked on 3300.
--
-- Additive: two register fields, two patches of reg_validate_core in place (idempotent, anchored). No table, column, policy, role or permission key.
--   variance_computed (derived, never typed): the computed remaining of the record's site and item (mat_recon_computed, the
--     caller's own views) minus the typed physical count installed_qty. The API fills it on read; nothing is stored.
--   retro_entry (YesNo, shown in lists): a pre-system row. A retro row is never blocked by missing fields (V4 skips it) and
--     keeps its typed figures; bulk entry is the register template (TPL-MATERIAL-RECONCILIATION) and the historical-load maps.
--   reg_validate_core (the V4 core of reg_validate): the variance reason is needed only for the variance. At submit a non-retro row whose computed variance is
--     known and not zero needs variance_reason; a retro row needs it only when its typed variance_qty is not zero. A part the
--     caller cannot view leaves the variance unknown and never blocks.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('material_reconciliation', 'retro_entry',       'Retro entry',        'إدخال بأثر رجعي', 'list_code', false, false, false, NULL, true,  'Row',           35, 'YesNo'),
  ('material_reconciliation', 'variance_computed', 'Computed variance',  'الفرق المحسوب',   'number',    false, false, true,  NULL, true,  'Reconciliation', 75, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- V4 skips a retro row of Material Reconciliation (pre-system figures, never blocked by missing fields).
DO $$
DECLARE def text; anchor text := 'FOR f IN SELECT x.code, x.label_en FROM public.register_fields x WHERE x.register_key = r.register_key AND x.required AND x.is_active AND NOT x.derived LOOP';
BEGIN
  def := pg_get_functiondef('public.reg_validate_core(uuid)'::regprocedure);
  IF position('mat_recon_retro' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'reg_validate_core() has no V4 loop to patch'; END IF;
    EXECUTE replace(def, anchor,
      '-- mat_recon_retro (3302)' || E'\n' ||
      'FOR f IN SELECT x.code, x.label_en FROM public.register_fields x WHERE x.register_key = r.register_key AND x.required AND x.is_active AND NOT x.derived' || E'\n' ||
      '  AND NOT (r.register_key = ''material_reconciliation'' AND lower(coalesce(dd ->> ''retro_entry'', '''')) = ''yes'') LOOP');
  END IF;
END $$;

-- The variance reason is needed only for the variance (3302).
DO $$
DECLARE def text; anchor text := 'IF r.site_id IS NOT NULL AND NOT public.reg_scope_ok(r.register_key, r.site_id) THEN';
        blk text;
BEGIN
  def := pg_get_functiondef('public.reg_validate_core(uuid)'::regprocedure);
  IF position('variance_reason_required' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'reg_validate_core() has no scope check to extend'; END IF;
    blk := $b$
  IF r.register_key = 'material_reconciliation' AND coalesce(dd ->> 'variance_reason', '') = '' THEN
    DECLARE v_item uuid; v_rem numeric; fw int[]; fa int[];
    BEGIN
      IF lower(coalesce(dd ->> 'retro_entry', '')) = 'yes' THEN
        -- a retro row keeps its typed variance: the reason is needed only when the typed variance is not zero
        IF coalesce(dd ->> 'variance_qty', '') ~ '^-?[0-9]+([.][0-9]+)?$' AND (dd ->> 'variance_qty')::numeric <> 0 THEN
          errs := errs || public.reg_err_item('/data/variance_reason', 'variance_reason_required', 'The typed variance needs a reason.');
        END IF;
      ELSIF coalesce(dd ->> 'installed_qty', '') ~ '^-?[0-9]+([.][0-9]+)?$' AND r.site_id IS NOT NULL THEN
        fw := public.wf_actor_regions('warehouse', 'view');
        fa := public.wf_actor_regions('as_built', 'view');
        IF (fw IS NULL OR cardinality(fw) > 0) AND (fa IS NULL OR cardinality(fa) > 0) THEN
          IF coalesce(dd ->> 'boq_record_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            SELECT (b.data ->> 'warehouse_item_id')::uuid INTO v_item
            FROM public.fa_latest('contract_boq') b
            WHERE b.entity_id = (dd ->> 'boq_record_id')::uuid AND b.state = 'approved' AND b.data ->> 'warehouse_item_id' ~* '^[0-9a-f]{8}-';
          END IF;
          IF v_item IS NULL THEN
            SELECT i.id INTO v_item FROM public.warehouse_items i
            WHERE lower(btrim(i.item_code)) = lower(btrim(coalesce(dd ->> 'item_desc', ''))) AND i.is_active LIMIT 1;
          END IF;
          IF v_item IS NOT NULL THEN
            SELECT c.remaining INTO v_rem FROM public.mat_recon_computed(r.site_id) c WHERE c.item_id = v_item;
            IF v_rem IS NOT NULL AND v_rem <> (dd ->> 'installed_qty')::numeric THEN
              errs := errs || public.reg_err_item('/data/variance_reason', 'variance_reason_required', 'The computed variance needs a reason.');
            END IF;
          END IF;
        END IF;
      END IF;
    END;
  END IF;
$b$;
    EXECUTE replace(def, anchor, blk || '  ' || anchor);
  END IF;
END $$;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mat_recon_variance_retro_applied', 'material_reconciliation', NULL,
        jsonb_build_object('fields', jsonb_build_array('retro_entry', 'variance_computed'), 'validation', 'variance_reason_required'),
        'Material Reconciliation: computed variance and the retro path (migration 3302).');
