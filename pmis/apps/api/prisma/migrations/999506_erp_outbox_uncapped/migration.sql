-- 999506_erp_outbox_uncapped (#3336 audit wave): one outbox, no list caps.
-- Mirror: db/sql/999506_erp_outbox_uncapped.sql (identical).
-- ERP writes already land only in automation_event_outbox (999504); the
-- outbox_pending counters and the connection delete now read/delete that
-- same queue instead of the parallel integration_outbox, and any ERP rows
-- left there are moved over and removed. The central integration_outbox
-- table itself stays for the non-ERP registers that still use it; no ERP
-- code reads or writes it after this migration. Records/relations/DLQ
-- lists take NULL = all rows: the 500/200 door caps are gone.
-- Adds no table, no trigger, no role, no permission key.

-- Move any remaining ERP rows out of the parallel queue, then remove them.
DO $$
BEGIN
  IF to_regclass('public.integration_outbox') IS NOT NULL
     AND to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts, last_error, created_at, updated_at)
    SELECT left('erp:outbox:' || o.id::text, 240), 'erp', o.op,
      jsonb_build_object('register', o.register_key, 'record_id', o.record_id, 'payload', o.payload),
      public.automation_event_subject_key('erp', o.op,
        jsonb_build_object('register', o.register_key, 'record_id', o.record_id)),
      'pending', 0, NULL, o.created_at, o.created_at
    FROM public.integration_outbox o WHERE o.register_key LIKE 'erp:%'
    ON CONFLICT (dedupe_key) DO NOTHING;
    DELETE FROM public.integration_outbox WHERE register_key LIKE 'erp:%';
  END IF;
END $$;

/** The central registration + live outbox/DLQ/mirror counts (admin.settings view). */
CREATE OR REPLACE FUNCTION public.erp_framework_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_link jsonb; v_connector jsonb; v_outbox int := 0; v_dlq int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF to_regclass('public.integration_links') IS NOT NULL THEN
    SELECT jsonb_build_object('id', id, 'code', code, 'mode', mode, 'enabled', enabled,
             'registers', registers)
      INTO v_link FROM public.integration_links WHERE code = 'erp-sync' AND archived_at IS NULL;
  END IF;
  IF to_regclass('public.integration_connectors') IS NOT NULL THEN
    SELECT jsonb_build_object('kind', kind, 'capabilities', capabilities,
             'owner_engine', owner_engine, 'enabled', enabled)
      INTO v_connector FROM public.integration_connectors WHERE kind = 'erp';
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    SELECT count(*) INTO v_outbox FROM public.automation_event_outbox
     WHERE source = 'erp' AND status = 'pending';
  END IF;
  SELECT count(*) INTO v_dlq FROM public.sync_events
   WHERE system = 'erp' AND event_type = 'erp_delivery' AND status = 'failed';
  RETURN jsonb_build_object('link', v_link, 'connector', v_connector,
    'outbox_pending', v_outbox, 'dead_letters', v_dlq);
END $$;

CREATE OR REPLACE FUNCTION public.erp_mobile_summary_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_entities jsonb; v_items int := 0; v_dlq int := 0; v_outbox int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT count(*) INTO v_items FROM public.erp_items;
  SELECT coalesce(jsonb_agg(jsonb_build_object('entity', entity, 'count', n) ORDER BY entity),
           '[]'::jsonb) INTO v_entities
    FROM (SELECT entity, count(*) AS n FROM public.erp_entity_records GROUP BY entity) s;
  SELECT count(*) INTO v_dlq FROM public.sync_events
   WHERE system = 'erp' AND event_type = 'erp_delivery' AND status = 'failed';
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    SELECT count(*) INTO v_outbox FROM public.automation_event_outbox
     WHERE source = 'erp' AND status = 'pending';
  END IF;
  RETURN jsonb_build_object('items', v_items, 'entities', v_entities,
    'dead_letters', v_dlq, 'outbox_pending', v_outbox);
END $$;

CREATE OR REPLACE FUNCTION public.erp_relations_json(p_limit int DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'link_id', id, 'entity', payload ->> 'erp_entity', 'register', payload ->> 'register',
      'local_id', local_id, 'external_id', external_key, 'status', status,
      'last_synced_at', last_synced_at) ORDER BY updated_at DESC), '[]'::jsonb) INTO rows
  FROM (SELECT * FROM public.sync_links WHERE system = 'erp'
        ORDER BY updated_at DESC
        LIMIT CASE WHEN p_limit IS NULL THEN NULL ELSE greatest(1, p_limit) END) s;
  RETURN jsonb_build_object('relations', rows, 'count', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.erp_dlq_json(p_limit int DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'event_id', id, 'entity', external_id, 'dedup_key', dedup_key, 'status', status,
      'payload', payload, 'note', note, 'received_at', received_at, 'processed_at', processed_at,
      'resends', CASE WHEN payload ->> 'resends' ~ '^[0-9]+$' THEN (payload ->> 'resends')::int ELSE 0 END)
    ORDER BY received_at DESC), '[]'::jsonb) INTO rows
  FROM (SELECT * FROM public.sync_events
        WHERE system = 'erp' AND event_type = 'erp_delivery' AND status IN ('failed', 'queued')
        ORDER BY received_at DESC
        LIMIT CASE WHEN p_limit IS NULL THEN NULL ELSE greatest(1, p_limit) END) s;
  RETURN jsonb_build_object('dead_letters', rows, 'count', jsonb_array_length(rows));
END $$;

/** Reads: mirrored records of one entity (or all), NULL limit = all rows (admin.settings view). */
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
        LIMIT CASE WHEN p_limit IS NULL THEN NULL ELSE greatest(1, p_limit) END) r;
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
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.erp_connection_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; v_deleted boolean; v_link uuid;
  n_items int; n_records int; n_events int; n_links int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.ext_integration_settings WHERE kind = 'erp' FOR UPDATE;
  v_deleted := cur.kind IS NOT NULL;
  IF to_regclass('public.integration_links') IS NOT NULL THEN
    SELECT id INTO v_link FROM public.integration_links WHERE code = 'erp-sync';
    IF v_link IS NOT NULL AND to_regclass('public.integration_conflicts') IS NOT NULL THEN
      DELETE FROM public.integration_conflicts WHERE link_id = v_link;
    END IF;
    DELETE FROM public.integration_links WHERE code = 'erp-sync';
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox WHERE source = 'erp';
  END IF;
  IF to_regclass('public.integration_connectors') IS NOT NULL THEN
    DELETE FROM public.integration_connectors WHERE kind = 'erp';
  END IF;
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
      'entity_records_deleted', n_records, 'events_deleted', n_events, 'links_deleted', n_links,
      'central_registration_deleted', true),
    btrim(p_reason));
  RETURN jsonb_build_object('kind', 'erp', 'deleted', v_deleted, 'enabled', false,
    'config', '{}'::jsonb, 'has_secret', false, 'items_deleted', n_items,
    'entity_records_deleted', n_records, 'events_deleted', n_events, 'links_deleted', n_links);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['erp_framework_json()', 'erp_mobile_summary_json()',
    'erp_relations_json(int)', 'erp_dlq_json(int)',
    'erp_entity_records_json(text, int)', 'erp_connection_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
