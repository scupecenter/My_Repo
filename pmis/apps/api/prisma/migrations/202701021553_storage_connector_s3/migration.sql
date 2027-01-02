-- 202701021553_storage_connector_s3: package 27 (S3 / MinIO) under the central
-- connector framework (9991/99979). The connection itself lives in
-- intfw_connections (template s3_storage, sealed vault secret, smoke gate
-- with configuration fingerprint); this migration adds only the inbound
-- mirror of bucket objects and the audited doors around it. No parallel
-- table, engine or queue: delivery events ride intfw_events and
-- automation_event_outbox alone. Additive. SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202701021553_storage_connector_s3/migration.sql (kept identical).

CREATE TABLE IF NOT EXISTS public.storage_connector_objects (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.intfw_connections (id) ON DELETE CASCADE,
  object_key    text NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 1024
                  AND object_key !~ '(^/|//|/\./|/\.\./|^(\.|\.\.)$)'),
  etag          text,
  size_bytes    bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  content_type  text,
  last_modified timestamptz,
  -- Field-mapped values (native + custom x-amz-meta-* sources alike).
  mapped        jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(mapped) = 'object'),
  -- Raw provider metadata as received (never secret material).
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  sync_state    text NOT NULL DEFAULT 'synced'
                  CHECK (sync_state IN ('synced', 'conflict', 'skipped', 'deleted')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, object_key)
);
CREATE INDEX IF NOT EXISTS storage_connector_objects_connection_idx
  ON public.storage_connector_objects (connection_id, object_key);

-- Guard + closed grants + forced RLS (9991 pattern, no trigger dropped:
-- creation is guarded by existence so the migration stays repeatable).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'b_storage_connector_objects_guarded'
                    AND tgrelid = 'public.storage_connector_objects'::regclass) THEN
    CREATE TRIGGER b_storage_connector_objects_guarded
      BEFORE INSERT OR UPDATE OR DELETE ON public.storage_connector_objects
      FOR EACH ROW EXECUTE FUNCTION public.ext_guarded();
  END IF;
END $$;
REVOKE ALL ON public.storage_connector_objects FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storage_connector_objects TO sham_definer;
GRANT SELECT, UPDATE ON public.storage_connector_objects TO pmis_reset_owner;
ALTER TABLE public.storage_connector_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_connector_objects FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'public' AND tablename = 'storage_connector_objects'
                    AND policyname = 'rls_definer') THEN
    CREATE POLICY rls_definer ON public.storage_connector_objects
      TO sham_definer, pmis_identity_owner, pmis_reset_owner
      USING (true) WITH CHECK (true);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
    EXECUTE format('REVOKE ALL ON public.storage_connector_objects FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
        WHERE rolname IN ('sham_app', 'sham_app')));
  END IF;
END $$;

-- Inbound apply trigger: every mirror change emits exactly one
-- automation_event_outbox row (dedupe by connection + key + etag + state),
-- so downstream automation sees storage changes through the one outbox.
CREATE OR REPLACE FUNCTION public.storage_connector_object_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_key text; v_dedupe text; v_subj jsonb;
BEGIN
  SELECT c.key INTO v_key FROM public.intfw_connections c WHERE c.id = NEW.connection_id;
  v_dedupe := 'storage-object:' || coalesce(v_key, NEW.connection_id::text) || ':'
    || NEW.object_key || ':' || coalesce(NEW.etag, 'none') || ':' || NEW.sync_state;
  v_subj := jsonb_build_object(
    'connection_key', v_key, 'object_key', NEW.object_key, 'etag', NEW.etag,
    'size_bytes', NEW.size_bytes, 'sync_state', NEW.sync_state,
    'occurrence_key', v_dedupe);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (v_dedupe, 'storage_connector', 'storage_object_' || NEW.sync_state, v_subj,
          public.automation_event_subject_key(v_subj, v_dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'zz_storage_connector_object_emit'
                    AND tgrelid = 'public.storage_connector_objects'::regclass) THEN
    CREATE TRIGGER zz_storage_connector_object_emit
      AFTER INSERT OR UPDATE OF etag, sync_state ON public.storage_connector_objects
      FOR EACH ROW EXECUTE FUNCTION public.storage_connector_object_emit();
  END IF;
END $$;

-- Admin read of the inbound mirror, cursor-paginated (no fixed cap).
CREATE OR REPLACE FUNCTION public.storage_connector_objects_json(
  p_key text, p_after text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conn public.intfw_connections%ROWTYPE; v_limit integer;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  SELECT * INTO v_conn FROM public.intfw_connections WHERE key = p_key;
  IF v_conn.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  v_limit := LEAST(GREATEST(coalesce(p_limit, 100), 1), 1000);
  RETURN jsonb_build_object(
    'key', p_key,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'object_key', o.object_key, 'etag', o.etag, 'size_bytes', o.size_bytes,
        'content_type', o.content_type, 'last_modified', o.last_modified,
        'mapped', o.mapped, 'metadata', o.metadata, 'sync_state', o.sync_state,
        'first_seen_at', o.first_seen_at, 'last_seen_at', o.last_seen_at)
        ORDER BY o.object_key)
      FROM (SELECT * FROM public.storage_connector_objects
             WHERE connection_id = v_conn.id
               AND (p_after IS NULL OR object_key > p_after)
             ORDER BY object_key LIMIT v_limit) o), '[]'::jsonb),
    'next_after', (
      SELECT max(object_key) FROM (
        SELECT object_key FROM public.storage_connector_objects
         WHERE connection_id = v_conn.id
           AND (p_after IS NULL OR object_key > p_after)
         ORDER BY object_key LIMIT v_limit) s));
END $$;

-- Inbound upsert door: the API lists the bucket, maps fields and computes
-- the conflict verdict; this door applies it atomically, records the
-- delivery in intfw_events and audits. A conflict never overwrites the
-- mirror values; it only stamps the state for the admin.
CREATE OR REPLACE FUNCTION public.storage_connector_object_upsert(
  p_key text, p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conn public.intfw_connections%ROWTYPE;
  v_object_key text := p_json ->> 'object_key';
  v_verdict text := p_json ->> 'verdict';
  v_row public.storage_connector_objects%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_conn FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  IF v_conn.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_object_key IS NULL OR char_length(v_object_key) NOT BETWEEN 1 AND 1024
     OR v_verdict NOT IN ('create', 'update', 'unchanged', 'conflict', 'skip', 'deleted')
     OR (p_json ->> 'size_bytes' IS NOT NULL
         AND p_json ->> 'size_bytes' !~ '^[0-9]{1,18}$')
     OR (p_json ->> 'last_modified' IS NOT NULL
         AND p_json ->> 'last_modified' !~
           '^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:?[0-9]{2})?)?$') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.storage_connector_objects AS o
    (connection_id, object_key, etag, size_bytes, content_type, last_modified,
     mapped, metadata, sync_state)
  VALUES (v_conn.id, v_object_key, p_json ->> 'etag',
          coalesce((p_json ->> 'size_bytes')::bigint, 0), p_json ->> 'content_type',
          (p_json ->> 'last_modified')::timestamptz,
          coalesce(p_json -> 'mapped', '{}'::jsonb),
          coalesce(p_json -> 'metadata', '{}'::jsonb),
          CASE v_verdict WHEN 'conflict' THEN 'conflict'
                         WHEN 'skip' THEN 'skipped'
                         WHEN 'deleted' THEN 'deleted' ELSE 'synced' END)
  ON CONFLICT (connection_id, object_key) DO UPDATE SET
    etag = CASE WHEN v_verdict IN ('conflict', 'skip') THEN o.etag ELSE EXCLUDED.etag END,
    size_bytes = CASE WHEN v_verdict IN ('conflict', 'skip') THEN o.size_bytes ELSE EXCLUDED.size_bytes END,
    content_type = CASE WHEN v_verdict IN ('conflict', 'skip') THEN o.content_type ELSE EXCLUDED.content_type END,
    last_modified = CASE WHEN v_verdict IN ('conflict', 'skip') THEN o.last_modified ELSE EXCLUDED.last_modified END,
    mapped = CASE WHEN v_verdict IN ('conflict', 'skip') THEN o.mapped ELSE EXCLUDED.mapped END,
    metadata = CASE WHEN v_verdict IN ('conflict', 'skip') THEN o.metadata ELSE EXCLUDED.metadata END,
    sync_state = EXCLUDED.sync_state,
    last_seen_at = now()
  RETURNING * INTO v_row;
  INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
  VALUES (v_conn.id, 'storage_inbound_' || v_verdict,
          CASE WHEN v_verdict = 'conflict' THEN 'failed' ELSE 'ok' END,
          jsonb_build_object('key', p_key, 'object_key', v_object_key,
                             'etag', v_row.etag, 'sync_state', v_row.sync_state));
  PERFORM public.ext_audit('storage_connector_inbound', 'intfw_connection', p_key, NULL,
    jsonb_build_object('object_key', v_object_key, 'verdict', v_verdict), btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'object_key', v_object_key,
    'verdict', v_verdict, 'sync_state', v_row.sync_state, 'etag', v_row.etag);
END $$;

-- Delivery log door: one row per connector operation in intfw_events plus
-- one deduped automation_event_outbox row. Detail never carries secrets.
CREATE OR REPLACE FUNCTION public.storage_connector_event(
  p_key text, p_event text, p_status text, p_detail jsonb,
  p_dedupe text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conn public.intfw_connections%ROWTYPE; v_subj jsonb;
BEGIN
  -- Delivery-log writes are admin operations, like the mirror doors:
  -- a non-admin actor can neither forge nor suppress an operation record.
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_conn FROM public.intfw_connections WHERE key = p_key;
  IF v_conn.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_status NOT IN ('recorded', 'ok', 'failed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
  VALUES (v_conn.id, left(p_event, 80), p_status, coalesce(p_detail, '{}'::jsonb));
  v_subj := jsonb_build_object('connection_key', p_key, 'event', p_event,
    'status', p_status, 'occurrence_key', p_dedupe);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (p_dedupe, 'storage_connector', left(p_event, 80), v_subj,
          public.automation_event_subject_key(v_subj, p_dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('key', p_key, 'event', p_event, 'status', p_status);
END $$;

-- Document-store resolution door: the enabled s3_storage connection whose
-- smoke gate passed, for the document store and data-reset. The API still
-- re-checks the configuration fingerprint and freshness before every use;
-- the sealed secret leaves the database only as its vault envelope.
CREATE OR REPLACE FUNCTION public.storage_connector_document_store_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: storage connection is read only by an actor or a signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_build_object(
      'found', true, 'key', c.key, 'provider', c.provider, 'enabled', c.enabled,
      'config', c.config, 'secret_enc', c.secret_enc,
      'smoke_status', coalesce(c.smoke_status, 'never'), 'smoke_at', c.smoke_at,
      'smoke_config_hash', c.smoke_config_hash,
      'last_test_status', c.last_test_status, 'last_test_at', c.last_test_at)
    FROM public.intfw_connections c
    WHERE c.enabled AND coalesce(c.smoke_status, 'never') = 'passed'
      AND c.config ->> 'template_key' = 's3_storage'
      AND CASE WHEN c.config ->> 'document_store' IN ('true', 'false')
               THEN (c.config ->> 'document_store')::boolean ELSE true END
    ORDER BY c.updated_at DESC LIMIT 1),
    jsonb_build_object('found', false));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'storage_connector_object_emit()',
      'storage_connector_objects_json(text,text,integer)',
      'storage_connector_object_upsert(text,jsonb,text)',
      'storage_connector_event(text,text,text,jsonb,text,text)',
      'storage_connector_document_store_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('storage_connector_s3_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12732, 'package', 27,
          'note', 'S3/MinIO storage connector under the central framework; inbound mirror + outbox doors.'),
        'Package 27: S3/MinIO connector (migration 12732).');
