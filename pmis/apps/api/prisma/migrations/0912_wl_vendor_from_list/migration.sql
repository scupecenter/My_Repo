-- 0912: the WL vendor of a region and of a need rule comes from the WLVendor list (Settings > Registers > Lists) instead of the
-- fixed pair Cambium / Intracom (audit B1). Existing values keep their meaning (both stay in the list). The table CHECK on
-- warehouse_region_vendors.wl_vendor is dropped; admin_save_region_vendor and wh_need_rule_errors read the active list values.
-- wh_need_rule_errors becomes STABLE (it reads list_values). No data change, additive.
DO $m$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.warehouse_region_vendors'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%wl_vendor%' LOOP
    EXECUTE format('ALTER TABLE public.warehouse_region_vendors DROP CONSTRAINT %I', c);
  END LOOP;
END $m$;

CREATE OR REPLACE FUNCTION admin_save_region_vendor(p_region integer, p_vendor text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.warehouse_region_vendors%ROWTYPE; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id = p_region) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown region.')); END IF;
  IF p_vendor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'WLVendor' AND lv.is_active AND lv.code = p_vendor) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/wl_vendor', 'not_in_list', 'An active value of the WLVendor list.')));
  END IF;
  SELECT * INTO v FROM public.warehouse_region_vendors WHERE region_id = p_region FOR UPDATE;
  IF FOUND THEN
    IF p_version IS NOT NULL AND p_version <> v.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := jsonb_build_object('region_id', v.region_id, 'wl_vendor', v.wl_vendor, 'version', v.version);
  END IF;
  IF p_vendor IS NULL THEN
    DELETE FROM public.warehouse_region_vendors WHERE region_id = p_region;
    after := jsonb_build_object('region_id', p_region, 'wl_vendor', NULL, 'version', coalesce(v.version, 0) + 1);
  ELSE
    INSERT INTO public.warehouse_region_vendors (region_id, wl_vendor, updated_by) VALUES (p_region, p_vendor, public.app_actor())
    ON CONFLICT (region_id) DO UPDATE SET wl_vendor = EXCLUDED.wl_vendor, version = public.warehouse_region_vendors.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
    RETURNING * INTO v;
    after := jsonb_build_object('region_id', v.region_id, 'wl_vendor', v.wl_vendor, 'version', v.version);
  END IF;
  PERFORM public.log_audit_write('warehouse_region_vendor_save', 'warehouse_region_vendor', p_region::text, before, after, p_reason);
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION wh_need_rule_errors(p_rule jsonb, p text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; qr jsonb := p_rule -> 'quantity_rule'; aw jsonb := p_rule -> 'applies_when'; v text;
BEGIN
  IF jsonb_typeof(p_rule) <> 'object' THEN RETURN jsonb_build_array(jsonb_build_object('path', p, 'code', 'invalid', 'message', 'A need rule is an object.')); END IF;
  IF btrim(coalesce(p_rule ->> 'need_unit', '')) = '' THEN errs := errs || jsonb_build_object('path', p || '/need_unit', 'code', 'required', 'message', 'The need unit is required.'); END IF;
  IF p_rule ? 'quantity' AND jsonb_typeof(p_rule -> 'quantity') NOT IN ('number', 'null') THEN errs := errs || jsonb_build_object('path', p || '/quantity', 'code', 'invalid', 'message', 'A number or null.');
  ELSIF jsonb_typeof(p_rule -> 'quantity') = 'number' AND (p_rule ->> 'quantity')::numeric < 0 THEN errs := errs || jsonb_build_object('path', p || '/quantity', 'code', 'invalid', 'message', 'Not below zero.'); END IF;
  IF p_rule ? 'status' AND coalesce(p_rule ->> 'status', '') NOT IN ('confirmed', 'pending_configuration') THEN errs := errs || jsonb_build_object('path', p || '/status', 'code', 'not_in_list', 'message', 'confirmed or pending_configuration.'); END IF;
  IF p_rule ->> 'status' = 'confirmed' AND jsonb_typeof(p_rule -> 'quantity') IS DISTINCT FROM 'number' THEN
    errs := errs || jsonb_build_object('path', p || '/quantity', 'code', 'required', 'message', 'A confirmed need has a quantity.');
  END IF;
  IF qr IS NOT NULL AND jsonb_typeof(qr) <> 'null' THEN
    IF jsonb_typeof(qr) <> 'object' THEN errs := errs || jsonb_build_object('path', p || '/quantity_rule', 'code', 'invalid', 'message', 'An object or null.');
    ELSE
      FOR k IN SELECT jsonb_object_keys(qr) LOOP
        IF NOT (k = ANY (ARRAY['per', 'wl_vendor', 'group'])) THEN errs := errs || jsonb_build_object('path', p || '/quantity_rule/' || k, 'code', 'unknown_field', 'message', 'per, wl_vendor or group.'); END IF;
      END LOOP;
      IF qr ? 'per' AND coalesce(qr ->> 'per', '') NOT IN ('te_site', 'rf_sector', 'mw_half_link') THEN errs := errs || jsonb_build_object('path', p || '/quantity_rule/per', 'code', 'not_in_list', 'message', 'te_site, rf_sector or mw_half_link.'); END IF;
      IF qr ? 'wl_vendor' AND NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'WLVendor' AND lv.is_active AND lv.code = coalesce(qr ->> 'wl_vendor', '')) THEN errs := errs || jsonb_build_object('path', p || '/quantity_rule/wl_vendor', 'code', 'not_in_list', 'message', 'An active value of the WLVendor list.'); END IF;
      IF qr ? 'group' AND coalesce(qr ->> 'group', '') !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$' THEN errs := errs || jsonb_build_object('path', p || '/quantity_rule/group', 'code', 'invalid', 'message', 'Upper-case letters, digits, - and _.'); END IF;
    END IF;
  END IF;
  IF aw IS NOT NULL AND jsonb_typeof(aw) <> 'null' THEN
    IF jsonb_typeof(aw) <> 'object' THEN errs := errs || jsonb_build_object('path', p || '/applies_when', 'code', 'invalid', 'message', 'An object or null.');
    ELSE
      FOR k IN SELECT jsonb_object_keys(aw) LOOP
        IF NOT (k = ANY (ARRAY['scope', 'delivery_scenario', 'region_ids'])) THEN errs := errs || jsonb_build_object('path', p || '/applies_when/' || k, 'code', 'unknown_field', 'message', 'scope, delivery_scenario or region_ids.');
        ELSIF jsonb_typeof(aw -> k) <> 'array' THEN errs := errs || jsonb_build_object('path', p || '/applies_when/' || k, 'code', 'invalid', 'message', 'A list.');
        ELSE
          FOR v IN SELECT jsonb_array_elements_text(aw -> k) LOOP
            IF (k = 'scope' AND v NOT IN ('te_full', 'router_only'))
               OR (k = 'delivery_scenario' AND v NOT IN ('new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'))
               OR (k = 'region_ids' AND v !~ '^[1-9][0-9]{0,3}$') THEN
              errs := errs || jsonb_build_object('path', p || '/applies_when/' || k, 'code', 'not_in_list', 'message', 'Unknown value: ' || v);
            END IF;
          END LOOP;
        END IF;
      END LOOP;
    END IF;
  END IF;
  RETURN errs;
END $$;
