-- 202701021535_erp_mirror_snapshot_uncapped (#3336 audit): the mirror snapshot the outbound
-- push sends is the WHOLE mirror. The p_limit/max_items_per_run cap silently truncated
-- pushes (and the SAP/Oracle native read) at 100-500 rows; pagination already bounds
-- each read page, so no per-run cap remains anywhere in the ERP sync.
-- Mirror: db/sql/202701021535_erp_mirror_snapshot_uncapped.sql (identical).

/** The sync job apply: the fetched items under the saved conflict policy. Returns the counts and the
 * whole mirror snapshot (no per-run cap) the outbound push sends, so a push never carries a raw fetch that the
 * policy refused. An empty item list writes nothing and only reads the snapshot (outbound-only). */
CREATE OR REPLACE FUNCTION public.erp_mirror_apply(p_items jsonb, p_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; cur public.erp_items%ROWTYPE; v_stored int := 0; v_skipped int := 0; v_conflicts int := 0; v_snapshot jsonb;
BEGIN
  -- grant-gate: called only by the ERP sync job with the item rows it just read; the tables are read-only to the app role and the sync is off by default
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job writes the item mirror.')); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO cur FROM public.erp_items WHERE item_code = e ->> 'item_code' FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.erp_items (item_code, name, unit, quantity_on_hand, erp_updated_at)
      VALUES (e ->> 'item_code', e ->> 'name', e ->> 'unit', (e ->> 'quantity_on_hand')::numeric, (e ->> 'erp_updated_at')::timestamptz);
      v_stored := v_stored + 1;
    ELSIF cur.name IS NOT DISTINCT FROM (e ->> 'name')
      AND cur.unit IS NOT DISTINCT FROM (e ->> 'unit')
      AND cur.quantity_on_hand IS NOT DISTINCT FROM (e ->> 'quantity_on_hand')::numeric
      AND cur.erp_updated_at IS NOT DISTINCT FROM (e ->> 'erp_updated_at')::timestamptz THEN
      UPDATE public.erp_items SET synced_at = clock_timestamp() WHERE item_code = cur.item_code;
      v_stored := v_stored + 1;
    ELSIF p_policy = 'external_wins' THEN
      UPDATE public.erp_items SET name = e ->> 'name', unit = e ->> 'unit',
        quantity_on_hand = (e ->> 'quantity_on_hand')::numeric,
        erp_updated_at = (e ->> 'erp_updated_at')::timestamptz, synced_at = clock_timestamp()
      WHERE item_code = cur.item_code;
      v_stored := v_stored + 1;
    ELSIF p_policy = 'local_wins' THEN
      v_skipped := v_skipped + 1;
    ELSE
      -- manual: the difference is parked, never silently applied; the run counts it and the admin
      -- resolves it by choosing external_wins or local_wins in Settings and running again.
      v_conflicts := v_conflicts + 1;
    END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'item_code', i.item_code, 'name', i.name, 'unit', i.unit,
      'quantity_on_hand', i.quantity_on_hand, 'erp_updated_at', i.erp_updated_at
    ) ORDER BY i.item_code), '[]'::jsonb) INTO v_snapshot
  FROM public.erp_items i;
  RETURN jsonb_build_object('stored', v_stored, 'skipped', v_skipped, 'conflicts', v_conflicts, 'items', v_snapshot);
END
$$;

/** The sync job apply for one entity under the saved conflict policy. Returns counts and the
 * whole mirror snapshot (no per-run cap) the outbound EDI push sends, so a push never carries a raw fetch
 * that the policy refused. An empty record list writes nothing and only reads the snapshot. */
CREATE OR REPLACE FUNCTION public.erp_entity_mirror_apply(p_entity text, p_records jsonb, p_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; cur public.erp_entity_records%ROWTYPE;
  v_stored int := 0; v_skipped int := 0; v_conflicts int := 0; v_snapshot jsonb;
BEGIN
  -- grant-gate: called only by the ERP sync job with the records it just read; the table is
  -- read-only to the app role and every entity is off by default
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job writes the entity mirror.'));
  END IF;
  IF p_entity NOT IN ('items','vendors','customers','purchase_requisitions','purchase_orders',
    'goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF p_records IS NULL OR jsonb_typeof(p_records) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_records) LOOP
    IF coalesce(btrim(e ->> 'external_id'), '') = '' THEN CONTINUE; END IF;
    SELECT * INTO cur FROM public.erp_entity_records
     WHERE entity = p_entity AND external_id = e ->> 'external_id' FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.erp_entity_records (entity, external_id, name, status, amount, currency,
        quantity, unit, reference, document_date, due_date, erp_updated_at, company_code, custom_fields)
      VALUES (p_entity, e ->> 'external_id', coalesce(nullif(e ->> 'name', ''), e ->> 'external_id'),
        e ->> 'status', (e ->> 'amount')::numeric, e ->> 'currency', (e ->> 'quantity')::numeric,
        e ->> 'unit', e ->> 'reference', (e ->> 'document_date')::timestamptz,
        (e ->> 'due_date')::timestamptz, (e ->> 'erp_updated_at')::timestamptz,
        e ->> 'company_code', coalesce(e -> 'custom_fields', '{}'::jsonb));
      v_stored := v_stored + 1;
    ELSIF cur.name IS NOT DISTINCT FROM coalesce(nullif(e ->> 'name', ''), e ->> 'external_id')
      AND cur.status IS NOT DISTINCT FROM (e ->> 'status')
      AND cur.amount IS NOT DISTINCT FROM (e ->> 'amount')::numeric
      AND cur.currency IS NOT DISTINCT FROM (e ->> 'currency')
      AND cur.quantity IS NOT DISTINCT FROM (e ->> 'quantity')::numeric
      AND cur.unit IS NOT DISTINCT FROM (e ->> 'unit')
      AND cur.reference IS NOT DISTINCT FROM (e ->> 'reference')
      AND cur.document_date IS NOT DISTINCT FROM (e ->> 'document_date')::timestamptz
      AND cur.due_date IS NOT DISTINCT FROM (e ->> 'due_date')::timestamptz
      AND cur.company_code IS NOT DISTINCT FROM (e ->> 'company_code')
      AND cur.erp_updated_at IS NOT DISTINCT FROM (e ->> 'erp_updated_at')::timestamptz
      AND cur.custom_fields IS NOT DISTINCT FROM coalesce(e -> 'custom_fields', '{}'::jsonb) THEN
      UPDATE public.erp_entity_records SET synced_at = clock_timestamp()
       WHERE entity = p_entity AND external_id = cur.external_id;
      v_stored := v_stored + 1;
    ELSIF p_policy = 'external_wins' THEN
      UPDATE public.erp_entity_records SET
        name = coalesce(nullif(e ->> 'name', ''), e ->> 'external_id'), status = e ->> 'status',
        amount = (e ->> 'amount')::numeric, currency = e ->> 'currency',
        quantity = (e ->> 'quantity')::numeric, unit = e ->> 'unit', reference = e ->> 'reference',
        document_date = (e ->> 'document_date')::timestamptz, due_date = (e ->> 'due_date')::timestamptz,
        erp_updated_at = (e ->> 'erp_updated_at')::timestamptz, company_code = e ->> 'company_code',
        custom_fields = coalesce(e -> 'custom_fields', '{}'::jsonb), synced_at = clock_timestamp()
       WHERE entity = p_entity AND external_id = cur.external_id;
      v_stored := v_stored + 1;
    ELSIF p_policy = 'local_wins' THEN
      v_skipped := v_skipped + 1;
    ELSE
      v_conflicts := v_conflicts + 1;
    END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(to_jsonb(r) - 'synced_at' ORDER BY r.external_id), '[]'::jsonb) INTO v_snapshot
  FROM public.erp_entity_records r WHERE r.entity = p_entity;
  RETURN jsonb_build_object('entity', p_entity, 'stored', v_stored, 'skipped', v_skipped,
    'conflicts', v_conflicts, 'records', v_snapshot);
END
$$;

-- The capped signatures are gone: one apply door per mirror, no limit parameter.
DROP FUNCTION IF EXISTS public.erp_mirror_apply(jsonb, text, int);
DROP FUNCTION IF EXISTS public.erp_entity_mirror_apply(text, jsonb, text, int);

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['erp_mirror_apply(jsonb, text)',
    'erp_entity_mirror_apply(text, jsonb, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
