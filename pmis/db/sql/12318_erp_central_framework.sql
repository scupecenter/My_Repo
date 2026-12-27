-- 12318_erp_central_framework (contract 0.15.12318, #3336 packages 19/20/21/22/31/47):
-- the ERP sync joins the central integration framework instead of standing beside it.
-- Mirror: apps/api/prisma/migrations/12318_erp_central_framework/migration.sql (kept identical).
--   1. Central frame: the `erp` connector capabilities and the `erp-sync` integration
--      link (test mode, disabled) are registered in the one engine (9580/9569);
--      erp_framework_json() answers the live registration + outbox/DLQ counts.
--   2. Outbox: every inbound apply writes one integration_outbox row
--      (register_key 'erp:<entity>') through erp_outbox_enqueue(), job-gated, so the
--      central drain/feed/recon see ERP changes in order. The global outbox switch
--      (integrations.global) still governs: off answers enqueued=false, nothing hidden.
--   3. DLQ resend: failed erp_delivery rows are the dead letters; erp_dlq_json lists
--      them and erp_dlq_claim_resend() (admin.settings edit, reason, audited, capped)
--      claims one for resend under its original idempotency key.
--   4. Inbound local entities: erp_local_apply() lands admin-mapped entity records
--      in the local register as drafts (its own approval chain) or queues central
--      integration conflicts for existing differing records; sync_links stamps the
--      relation (entity_type 'record', external_id '<entity>:<external_id>').
--   5. Mobile/Report/relations: erp_mobile_summary_json() (counts only),
--      erp_report_json() (Report Center source erp_sync_overview) and
--      erp_relations_json() (live sync links), all admin.settings view.
-- Adds no table, no trigger, no role, no permission key. OAuth2/native protocols
-- are API-side (erp-sync.framework.ts) over the same sealed secret.

-- 1. Central registration (guarded: lexicographic order may run this before 9569/9580
--    on a fresh database; the doors below re-check presence at call time).
DO $$
BEGIN
  IF to_regclass('public.integration_connectors') IS NOT NULL THEN
    INSERT INTO public.integration_connectors
      (kind, label_en, label_ar, category, capabilities, settings_key, owner_engine, sort_order)
    VALUES ('erp', 'ERP', 'نظام تخطيط الموارد', 'erp',
      '["sync","outbox","ingest","recon","edi","oauth2","dlq_resend","local_apply"]'::jsonb,
      'integrations.global', 'erp-sync', 10)
    ON CONFLICT (kind) DO UPDATE SET
      capabilities = EXCLUDED.capabilities, owner_engine = EXCLUDED.owner_engine;
  END IF;
  IF to_regclass('public.integration_links') IS NOT NULL THEN
    INSERT INTO public.integration_links (code, label, channel, registers, mode, enabled)
    VALUES ('erp-sync', 'ERP sync', 'rest',
      '["erp:items","erp:vendors","erp:customers","erp:purchase_requisitions","erp:purchase_orders","erp:goods_receipts","erp:invoices","erp:payments","erp:contracts","erp:assets","erp:warehouses","erp:cost_centers"]'::jsonb,
      'test', false)
    ON CONFLICT (code) DO NOTHING;
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'integration_links'
                 AND column_name = 'connector_kind') THEN
      UPDATE public.integration_links SET connector_kind = 'erp'
       WHERE code = 'erp-sync' AND connector_kind IS NULL;
    END IF;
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
  IF to_regclass('public.integration_outbox') IS NOT NULL THEN
    SELECT count(*) INTO v_outbox FROM public.integration_outbox
     WHERE register_key LIKE 'erp:%' AND processed_at IS NULL;
  END IF;
  SELECT count(*) INTO v_dlq FROM public.sync_events
   WHERE system = 'erp' AND event_type = 'erp_delivery' AND status = 'failed';
  RETURN jsonb_build_object('link', v_link, 'connector', v_connector,
    'outbox_pending', v_outbox, 'dead_letters', v_dlq);
END $$;

-- 2. Outbox enqueue (the erp_sync job only; the global switch still governs).
CREATE OR REPLACE FUNCTION public.erp_outbox_enqueue(p_entity text, p_op text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id bigint;
BEGIN
  -- grant-gate: called only by the ERP sync job after an inbound apply
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job enqueues ERP outbox rows.'));
  END IF;
  IF p_entity NOT IN ('items','vendors','customers','purchase_requisitions','purchase_orders',
    'goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers')
     OR p_op NOT IN ('upsert', 'delete', 'link_changed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF to_regclass('public.integration_outbox') IS NULL THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'outbox_absent');
  END IF;
  IF NOT public.integration_outbox_enabled() THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'outbox_off');
  END IF;
  INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
  VALUES ('erp:' || p_entity, NULL, p_op, coalesce(p_payload, '{}'::jsonb))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('enqueued', true, 'outbox_id', v_id, 'register_key', 'erp:' || p_entity);
END $$;

-- 3. Dead letters: list + claim one for resend (capped, audited, original key kept).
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
        LIMIT greatest(1, least(coalesce(p_limit, 200), 1000))) s;
  RETURN jsonb_build_object('dead_letters', rows, 'count', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.erp_dlq_claim_resend(p_event uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE; v_resends int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO ev FROM public.sync_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR ev.system <> 'erp' OR ev.event_type <> 'erp_delivery' THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF ev.status <> 'failed' THEN PERFORM public.wf_err('conflict'); END IF;
  v_resends := CASE WHEN ev.payload ->> 'resends' ~ '^[0-9]+$' THEN (ev.payload ->> 'resends')::int ELSE 0 END;
  IF v_resends >= 10 THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.sync_events
     SET status = 'queued',
         payload = payload || jsonb_build_object('resends', v_resends + 1),
         note = 'resend claimed: ' || btrim(p_reason)
   WHERE id = ev.id;
  PERFORM public.ext_audit('erp_dlq_resend', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('entity', ev.external_id, 'resends', v_resends + 1), btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'entity', ev.external_id,
    'dedup_key', ev.dedup_key, 'resends', v_resends + 1, 'status', 'queued');
END $$;

-- 4. Inbound to the local entity (register). Drafts enter the register approval
--    chain; an existing differing record queues central conflicts, never a
--    direct approved write. Config is the admin's saved local mapping.
CREATE OR REPLACE FUNCTION public.erp_local_apply(p_entity text, p_records jsonb, p_config jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e jsonb; v_mode text := coalesce(p_config ->> 'mode', 'off');
  v_register text := p_config ->> 'register';
  v_type text := nullif(p_config ->> 'recordType', '');
  v_match text := coalesce(nullif(p_config ->> 'matchField', ''), 'external_id');
  v_site uuid := nullif(p_config ->> 'siteId', '')::uuid;
  v_map jsonb := coalesce(p_config -> 'fieldMap', '{}'::jsonb);
  v_created int := 0; v_conflicts int := 0; v_skipped int := 0;
  v_mapped jsonb; v_existing uuid; v_existing_data jsonb; v_draft uuid; v_region int;
  v_link uuid; f text; v_src text; v_val jsonb;
BEGIN
  -- grant-gate: called only by the ERP sync job with the records it just read
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job applies ERP records locally.'));
  END IF;
  IF p_entity NOT IN ('items','vendors','customers','purchase_requisitions','purchase_orders',
    'goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers')
     OR v_mode NOT IN ('draft', 'conflict')
     OR v_register IS NULL OR v_register !~ '^[a-z][a-z0-9_]{1,60}$'
     OR p_records IS NULL OR jsonb_typeof(p_records) <> 'array' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF p_config ->> 'siteId' IS NOT NULL
     AND p_config ->> 'siteId' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions
                  WHERE register_key = v_register AND kind = 'register') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF to_regclass('public.integration_links') IS NOT NULL THEN
    SELECT id INTO v_link FROM public.integration_links WHERE code = 'erp-sync' AND archived_at IS NULL;
  END IF;
  SELECT region_id INTO v_region FROM public.sites WHERE id = v_site;
  FOR e IN SELECT * FROM jsonb_array_elements(p_records) LOOP
    IF coalesce(btrim(e ->> 'external_id'), '') = '' THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
    v_mapped := jsonb_build_object(v_match, e ->> 'external_id', 'name', e ->> 'name');
    FOR f, v_src IN SELECT key, value FROM jsonb_each_text(v_map) LOOP
      IF v_src LIKE 'custom:%' THEN
        v_val := e -> 'custom_fields' -> substring(v_src FROM 8);
      ELSE
        v_val := e -> v_src;
      END IF;
      IF v_val IS NOT NULL AND v_val <> 'null'::jsonb THEN
        v_mapped := v_mapped || jsonb_build_object(f, v_val);
      END IF;
    END LOOP;
    SELECT x.id, x.data INTO v_existing, v_existing_data
      FROM public.register_records x
     WHERE x.register_key = v_register AND x.data ->> v_match = e ->> 'external_id'
       AND x.state <> 'voided'
       AND NOT EXISTS (SELECT 1 FROM public.register_records y
                        WHERE y.entity_id = x.entity_id AND y.version_no > x.version_no)
     ORDER BY x.is_current DESC, x.version_no DESC LIMIT 1;
    IF v_existing IS NULL THEN
      IF v_mode = 'conflict' THEN
        v_skipped := v_skipped + 1; CONTINUE;
      END IF;
      v_draft := public.fa_new_draft(v_register, v_type, v_site, v_region, v_mapped);
      INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key, payload, status)
      VALUES ('erp', 'record', v_draft::text, p_entity || ':' || (e ->> 'external_id'),
              e ->> 'external_id',
              jsonb_build_object('erp_entity', p_entity, 'register', v_register), 'synced')
      ON CONFLICT (system, entity_type, local_id) DO UPDATE
        SET external_id = EXCLUDED.external_id, payload = EXCLUDED.payload,
            status = 'synced', last_synced_at = now(), updated_at = now();
      v_created := v_created + 1;
    ELSE
      DECLARE v_diff boolean := false;
      BEGIN
        FOR f IN SELECT jsonb_object_keys(v_mapped) LOOP
          IF v_existing_data -> f IS DISTINCT FROM v_mapped -> f THEN
            v_diff := true;
            IF v_link IS NOT NULL AND to_regclass('public.integration_conflicts') IS NOT NULL THEN
              IF NOT EXISTS (SELECT 1 FROM public.integration_conflicts c
                              WHERE c.link_id = v_link AND c.record_id = v_existing
                                AND c.field_code = f AND c.state = 'open'
                                AND c.incoming IS NOT DISTINCT FROM v_mapped -> f) THEN
                PERFORM public.integration_conflict_add(v_link, v_register, v_existing, f,
                  v_mapped -> f, v_existing_data -> f, 'inbound', NULL);
              END IF;
            END IF;
          END IF;
        END LOOP;
        IF v_diff THEN v_conflicts := v_conflicts + 1; ELSE v_skipped := v_skipped + 1; END IF;
      END;
      INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key, payload, status)
      VALUES ('erp', 'record', v_existing::text, p_entity || ':' || (e ->> 'external_id'),
              e ->> 'external_id',
              jsonb_build_object('erp_entity', p_entity, 'register', v_register),
              CASE WHEN v_diff THEN 'conflict' ELSE 'synced' END)
      ON CONFLICT (system, entity_type, local_id) DO UPDATE
        SET external_id = EXCLUDED.external_id, payload = EXCLUDED.payload,
            status = EXCLUDED.status, last_synced_at = now(), updated_at = now();
    END IF;
  END LOOP;
  RETURN jsonb_build_object('entity', p_entity, 'register', v_register,
    'created', v_created, 'conflicts', v_conflicts, 'skipped', v_skipped);
END $$;

-- 5. Mobile / Report / relations reads (admin.settings view, counts and links only).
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
  IF to_regclass('public.integration_outbox') IS NOT NULL THEN
    SELECT count(*) INTO v_outbox FROM public.integration_outbox
     WHERE register_key LIKE 'erp:%' AND processed_at IS NULL;
  END IF;
  RETURN jsonb_build_object('items', v_items, 'entities', v_entities,
    'dead_letters', v_dlq, 'outbox_pending', v_outbox);
END $$;

CREATE OR REPLACE FUNCTION public.erp_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_entities jsonb; v_deliveries jsonb; v_links int := 0; v_conflicts int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'entity', entity, 'count', n, 'amount_total', amt, 'last_synced_at', last_at)
    ORDER BY entity), '[]'::jsonb) INTO v_entities
    FROM (SELECT entity, count(*) AS n, sum(amount) AS amt, max(synced_at) AS last_at
            FROM public.erp_entity_records GROUP BY entity) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object('status', status, 'count', n) ORDER BY status),
           '[]'::jsonb) INTO v_deliveries
    FROM (SELECT status, count(*) AS n FROM public.sync_events
           WHERE system = 'erp' AND event_type = 'erp_delivery' GROUP BY status) s;
  SELECT count(*) INTO v_links FROM public.sync_links WHERE system = 'erp';
  IF to_regclass('public.integration_conflicts') IS NOT NULL THEN
    SELECT count(*) INTO v_conflicts FROM public.integration_conflicts c
      JOIN public.integration_links l ON l.id = c.link_id
     WHERE l.code = 'erp-sync' AND c.state = 'open';
  END IF;
  RETURN jsonb_build_object('report_key', 'erp_sync_overview', 'entities', v_entities,
    'deliveries', v_deliveries, 'sync_links', v_links, 'open_conflicts', v_conflicts,
    'generated_at', clock_timestamp());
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
        LIMIT greatest(1, least(coalesce(p_limit, 500), 5000))) s;
  RETURN jsonb_build_object('relations', rows, 'count', jsonb_array_length(rows));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['erp_framework_json()', 'erp_outbox_enqueue(text, text, jsonb)',
    'erp_dlq_json(int)', 'erp_dlq_claim_resend(uuid, text)',
    'erp_local_apply(text, jsonb, jsonb)', 'erp_mobile_summary_json()',
    'erp_report_json()', 'erp_relations_json(int)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;


-- Delete connection removes the central registration too (12317 removes config,
-- secret, mirrors, sync links and events): no orphan link, connector, outbox
-- row or open conflict survives a deleted ERP connection. Same return shape.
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
  IF to_regclass('public.integration_outbox') IS NOT NULL THEN
    DELETE FROM public.integration_outbox WHERE register_key LIKE 'erp:%';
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
