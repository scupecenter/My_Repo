-- 202701021532_erp_entities_edi (contract 0.15.999502, #3336): complete ERP entities + EDI + custom
-- field mapping, beside the 999501 item mirror. Mirror:
-- apps/api/prisma/migrations/202701021532_erp_entities_edi/migration.sql (kept identical).
-- One generic mirror for every ERP entity (items, vendors, customers, purchase requisitions,
-- purchase orders, goods receipts, invoices, payments, contracts, assets, warehouses, cost
-- centers). Each entity is activation-only: disabled until a System Admin enables it and maps
-- its paths, EDI format (JSON/CSV/XML/EDIFACT/X12) and field names (including custom fields)
-- in Settings > External integrations. No entity, format or mapping is hardcoded at the
-- customer; the provider presets are defaults the admin mapping overrides.
-- erp_entity_records is a copy of external data: FORCE RLS, no grant; reads through
-- erp_entity_records_json()/erp_entities_info_json() (admin.settings view), writes through
-- erp_entity_mirror_apply() (the erp_sync job only) under the saved conflict policy.
-- Adds no trigger, no role, no permission key.

CREATE TABLE IF NOT EXISTS public.erp_entity_records (
  entity text NOT NULL CHECK (entity IN ('items','vendors','customers','purchase_requisitions',
    'purchase_orders','goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers')),
  external_id text NOT NULL,
  name text NOT NULL,
  status text,
  amount numeric,
  currency text,
  quantity numeric,
  unit text,
  reference text,
  document_date timestamptz,
  due_date timestamptz,
  erp_updated_at timestamptz NOT NULL,
  company_code text,
  custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (entity, external_id)
);

ALTER TABLE public.erp_entity_records OWNER TO sham_definer;
REVOKE ALL ON public.erp_entity_records FROM PUBLIC;
ALTER TABLE public.erp_entity_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_entity_records FORCE ROW LEVEL SECURITY;

/** Reads: mirrored records of one entity (or all), capped (admin.settings view). */
CREATE OR REPLACE FUNCTION public.erp_entity_records_json(p_entity text DEFAULT NULL, p_limit int DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE recs jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_entity IS NOT NULL AND p_entity NOT IN ('items','vendors','customers','purchase_requisitions',
    'purchase_orders','goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(r) - 'synced_at' || jsonb_build_object('synced_at', r.synced_at)
    ORDER BY r.entity, r.external_id), '[]'::jsonb) INTO recs
  FROM (SELECT * FROM public.erp_entity_records
        WHERE p_entity IS NULL OR entity = p_entity
        ORDER BY entity, external_id
        LIMIT greatest(1, least(coalesce(p_limit, 500), 5000))) r;
  RETURN jsonb_build_object('records', recs, 'count', jsonb_array_length(recs));
END
$$;

/** The status door: per-entity mirror counts and last sync (admin.settings view). */
CREATE OR REPLACE FUNCTION public.erp_entities_info_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE info jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object('entity', entity, 'count', n, 'last_synced_at', last_at)
    ORDER BY entity), '[]'::jsonb) INTO info
  FROM (SELECT entity, count(*) AS n, max(synced_at) AS last_at
        FROM public.erp_entity_records GROUP BY entity) s;
  RETURN jsonb_build_object('entities', info);
END
$$;

/** The sync job apply for one entity under the saved conflict policy. Returns counts and the
 * mirror snapshot (capped) the outbound EDI push sends, so a push never carries a raw fetch
 * that the policy refused. An empty record list writes nothing and only reads the snapshot. */
CREATE OR REPLACE FUNCTION public.erp_entity_mirror_apply(p_entity text, p_records jsonb, p_policy text, p_limit int) RETURNS jsonb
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
  FROM (SELECT * FROM public.erp_entity_records WHERE entity = p_entity
        ORDER BY external_id LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) r;
  RETURN jsonb_build_object('entity', p_entity, 'stored', v_stored, 'skipped', v_skipped,
    'conflicts', v_conflicts, 'records', v_snapshot);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['erp_entity_records_json(text, int)', 'erp_entities_info_json()',
    'erp_entity_mirror_apply(text, jsonb, text, int)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- EDI format templates as data in the existing integration engine (9578), when that table is
-- present; 999502 sorts after 9578, so the table is present on a fresh database;
-- the seed stays guarded and the templates also ship as the entity format setting itself.
DO $$
BEGIN
  IF to_regclass('public.integration_edi_templates') IS NOT NULL THEN
    INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
    SELECT v.code, v.label, 'both', v.format,
      jsonb_build_object('entities', jsonb_build_array('items','vendors','customers','purchase_requisitions',
        'purchase_orders','goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers'),
        'field_mapping', 'custom', 'owner', 'erp_sync', 'edi_format', v.code)
    FROM (VALUES ('erp_json', 'ERP JSON (custom field mapping)', 'json'),
                 ('erp_csv', 'ERP CSV (custom field mapping)', 'csv'),
                 ('erp_xml', 'ERP XML (custom field mapping)', 'xml'),
                 ('erp_edifact', 'ERP EDIFACT (custom field mapping)', 'edifact'),
                 ('erp_x12', 'ERP X12 (custom field mapping)', 'edifact')) AS v(code, label, format)
    WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = v.code);
  END IF;
END $$;

-- Data reset: the entity mirror is a cache of external data and goes with the sites part,
-- the same decision as erp_items (999501). Patched in place and idempotently (0887 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''erp_entity_records''' IN def) = 0 THEN
    IF position('(''erp_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) > 0 THEN
      def := replace(def, '(''erp_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''erp_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''erp_entity_records'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    ELSIF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) > 0 THEN
      def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''erp_entity_records'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the site_weather/erp_items row was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''erp_entity_records''' IN def) = 0 THEN
    IF position('''erp_items'', ' IN def) > 0 THEN
      def := replace(def, '''erp_items'', ', '''erp_items'', ''erp_entity_records'', ');
    ELSIF position('''site_weather'', ' IN def) > 0 THEN
      def := replace(def, '''site_weather'', ', '''site_weather'', ''erp_entity_records'', ');
    ELSE
      RAISE EXCEPTION 'data_reset_core: the site_weather/erp_items anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.erp_entity_records TO pmis_reset_owner;

/** Test Connection record: binds the result to the configuration fingerprint the API computed
 *  (config + secret hash; the secret itself never reaches the database). A later config or
 *  secret edit changes the fingerprint and invalidates this record at save/run doors. */
CREATE OR REPLACE FUNCTION public.erp_test_record(p_fingerprint text, p_ok boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT * INTO cur FROM public.ext_integration_settings WHERE kind = 'erp' FOR UPDATE;
  IF cur.kind IS NULL THEN
    RETURN jsonb_build_object('recorded', false);
  END IF;
  UPDATE public.ext_integration_settings
     SET config = config || jsonb_build_object(
           'last_test_fingerprint', p_fingerprint,
           'last_test_at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'last_test_ok', coalesce(p_ok, false)),
         updated_at = now()
   WHERE kind = 'erp';
  PERFORM public.ext_audit('erp_test_record', 'ext_integration_setting', 'erp', NULL,
    jsonb_build_object('ok', coalesce(p_ok, false), 'fingerprint', p_fingerprint),
    'ERP Test Connection result recorded.');
  RETURN jsonb_build_object('recorded', true, 'ok', coalesce(p_ok, false));
END $$;

/** Delivery/dead-letter log for ERP outbound pushes: one sync_events row per idempotency key,
 *  status sent/failed (failed is the dead letter), payload carries entity/count only. */
CREATE OR REPLACE FUNCTION public.erp_delivery_record(p_key text, p_entity text, p_status text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  -- grant-gate: called only by the ERP sync job after an outbound push attempt
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job records ERP deliveries.'));
  END IF;
  IF p_status NOT IN ('sent', 'failed') OR coalesce(btrim(p_key), '') = '' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, dedup_key, status, payload, note, processed_at)
  VALUES ('erp', 'outbound', 'erp_delivery', NULLIF(btrim(coalesce(p_entity, '')), ''), btrim(p_key), p_status,
          coalesce(p_payload, '{}'::jsonb),
          CASE WHEN p_status = 'failed' THEN 'dead letter: ERP push failed after retries' ELSE 'ERP push delivered' END,
          clock_timestamp())
  ON CONFLICT (dedup_key) DO UPDATE SET status = EXCLUDED.status,
    payload = EXCLUDED.payload || jsonb_build_object('resends',
      CASE WHEN sync_events.payload ->> 'resends' ~ '^[0-9]+$'
           THEN (sync_events.payload ->> 'resends')::int ELSE 0 END),
    note = EXCLUDED.note, processed_at = clock_timestamp()
  RETURNING * INTO ev;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'dedup_key', ev.dedup_key);
END $$;

/** Complete delete (replaces the 999501 config-only delete): config, sealed secret, item and
 *  entity mirrors, sync links and sync/delivery events for system erp, in one audited write. */
CREATE OR REPLACE FUNCTION public.erp_connection_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; v_deleted boolean;
  n_items int; n_records int; n_events int; n_links int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.ext_integration_settings WHERE kind = 'erp' FOR UPDATE;
  v_deleted := cur.kind IS NOT NULL;
  DELETE FROM public.sync_events WHERE system = 'erp';
  GET DIAGNOSTICS n_events = ROW_COUNT;
  DELETE FROM public.sync_links WHERE system = 'erp';
  GET DIAGNOSTICS n_links = ROW_COUNT;
  DELETE FROM public.erp_entity_records;
  GET DIAGNOSTICS n_records = ROW_COUNT;
  DELETE FROM public.erp_items;
  GET DIAGNOSTICS n_items = ROW_COUNT;
  DELETE FROM public.ext_integration_settings WHERE kind = 'erp';
  PERFORM public.ext_audit('erp_connection_delete', 'ext_integration_setting', 'erp',
    CASE WHEN v_deleted THEN jsonb_build_object('enabled', cur.enabled,
      'has_secret', cur.secret_enc IS NOT NULL) ELSE NULL END,
    jsonb_build_object('deleted', v_deleted, 'items_deleted', n_items,
      'entity_records_deleted', n_records, 'events_deleted', n_events, 'links_deleted', n_links),
    btrim(p_reason));
  RETURN jsonb_build_object('kind', 'erp', 'deleted', v_deleted, 'enabled', false,
    'config', '{}'::jsonb, 'has_secret', false, 'items_deleted', n_items,
    'entity_records_deleted', n_records, 'events_deleted', n_events, 'links_deleted', n_links);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['erp_test_record(text, boolean)',
    'erp_delivery_record(text, text, text, jsonb)', 'erp_connection_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
