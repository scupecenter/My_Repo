-- 202701021506_esign_adobe_delivery: Adobe Acrobat Sign native provider (package 48)
-- on the one e-signature connector (package 24, migration 12314), plus the
-- delivery audit log every provider operation writes: dead-letter state and
-- dedupe by idempotency key (retry/backoff scheduling itself lives only on
-- the one automation_event_outbox, never on a parallel queue), and the
-- cursor sync state for
-- paginated inbound pulls. Mirror: db/sql/202701021506_esign_adobe_delivery.sql
-- (kept identical). Sorts after 202701021505_esign_late_binding so the lifecycle
-- doors it restores are final before these additions. Off by default: no
-- setting row is created and nothing is enabled here.

-- Adobe Sign joins the provider vocabulary everywhere a check enumerates it.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname, rel.relname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    WHERE ns.nspname = 'public'
      AND rel.relname IN ('esign_test_runs', 'esign_provider_adapters')
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%provider%'
      AND pg_get_constraintdef(con.oid) LIKE '%docusign%'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', c.relname, c.conname);
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (provider IN (''docusign'', ''dropbox_sign'', ''adobe_sign'', ''generic''))',
      c.relname, c.conname);
  END LOOP;
END $$;

-- Envelope sync/conflict/field-mapping state: provider fields as last applied
-- (standard + custom, after the configured mapping), the conflict hold, and
-- the provider timestamps the conflict policy compares.
ALTER TABLE public.esign_envelopes
  ADD COLUMN IF NOT EXISTS provider_fields jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(provider_fields) = 'object'),
  ADD COLUMN IF NOT EXISTS conflict_state text
    CHECK (conflict_state IS NULL OR conflict_state IN ('held_manual', 'resolved')),
  ADD COLUMN IF NOT EXISTS conflict_detail text
    CHECK (conflict_detail IS NULL OR char_length(conflict_detail) <= 500),
  ADD COLUMN IF NOT EXISTS provider_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;

-- One delivery AUDIT log for every outbound provider operation (send, void,
-- reminder, download, test, sync pull, webhook registration): attempt count,
-- dead-letter terminal state, dedupe by the operation idempotency key. It
-- holds no queue state: a retryable failure is scheduled on the one
-- automation_event_outbox (event esign.delivery.retry, available_at is the
-- backoff due time) and claimed from there by the sweep executor. Payloads
-- are stored only as a hash; no secret, token or document byte lands here.
CREATE TABLE IF NOT EXISTS public.esign_delivery_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  envelope_id     uuid REFERENCES public.esign_envelopes (id),
  provider        text NOT NULL CHECK (provider IN ('docusign', 'dropbox_sign', 'adobe_sign', 'generic')),
  operation       text NOT NULL CHECK (operation IN
                    ('send', 'void', 'reminder', 'download', 'test', 'sync_pull',
                     'webhook_register', 'form_fields', 'signing_urls')),
  idempotency_key text NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 512),
  attempt         integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  status          text NOT NULL DEFAULT 'failed'
                    CHECK (status IN ('succeeded', 'failed', 'dead_letter')),
  http_status     integer CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  error_class     text CHECK (error_class IS NULL OR char_length(error_class) <= 500),
  payload_hash    text CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, operation, idempotency_key)
);
CREATE INDEX IF NOT EXISTS esign_delivery_log_envelope_idx
  ON public.esign_delivery_log (envelope_id, created_at DESC);
-- Upgrade from any pre-merge shape: the audit log carries no queue column.
ALTER TABLE public.esign_delivery_log DROP COLUMN IF EXISTS next_retry_at;
ALTER TABLE public.esign_delivery_log ALTER COLUMN status SET DEFAULT 'failed';
UPDATE public.esign_delivery_log SET status = 'failed' WHERE status = 'pending';

-- Cursor state for paginated inbound pulls, one row per provider.
CREATE TABLE IF NOT EXISTS public.esign_sync_state (
  provider       text PRIMARY KEY CHECK (provider IN ('docusign', 'dropbox_sign', 'adobe_sign', 'generic')),
  cursor         text CHECK (cursor IS NULL OR char_length(cursor) <= 2000),
  last_sync_at   timestamptz,
  last_counts    jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(last_counts) = 'object'),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Guarded trigger + FORCE RLS, definer-only, same as every esign table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_delivery_log', 'esign_sync_state'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_guarded', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t || '_guarded', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY rls_definer ON public.%I TO sham_definer, pmis_identity_owner, '
      'pmis_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
      CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
           THEN 'sham_app, sham_app' ELSE 'sham_app' END);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.esign_delivery_json(p public.esign_delivery_log)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_next timestamptz;
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    SELECT available_at INTO v_next FROM public.automation_event_outbox
    WHERE source = 'esign' AND event = 'esign.delivery.retry'
      AND status = 'pending' AND subject->>'delivery_id' = p.id::text
    ORDER BY available_at LIMIT 1;
  END IF;
  RETURN jsonb_build_object('id', p.id, 'envelope_id', p.envelope_id,
    'provider', p.provider, 'operation', p.operation,
    'idempotency_key', p.idempotency_key, 'attempt', p.attempt,
    'status', p.status, 'http_status', p.http_status,
    'error_class', p.error_class, 'next_retry_at', v_next,
    'created_at', p.created_at, 'updated_at', p.updated_at);
END $$;

-- Record one operation outcome in the audit log. Same provider+operation+key
-- dedupes onto the one row: a succeeded row never reopens, a failed row
-- advances its attempt and schedules its retry on the one
-- automation_event_outbox (available_at = caller-computed backoff), and the
-- caller-computed dead-letter decision is terminal until an admin requeues
-- it onto that same outbox. Runs for a signed-in writer or the esign jobs.
CREATE OR REPLACE FUNCTION public.esign_delivery_record(p_json jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_delivery_log%ROWTYPE; v_job text := public.app_ctx_get('job_name');
BEGIN
  IF v_job IS NULL OR v_job NOT IN ('esign_callback', 'esign_sweep') THEN
    PERFORM public.ext_require_write();
  END IF;
  INSERT INTO public.esign_delivery_log
    (envelope_id, provider, operation, idempotency_key, attempt, status,
     http_status, error_class, payload_hash)
  VALUES (
    NULLIF(p_json->>'envelope_id', '')::uuid,
    p_json->>'provider', p_json->>'operation', p_json->>'idempotency_key',
    GREATEST(1, COALESCE((p_json->>'attempt')::integer, 1)),
    p_json->>'status',
    NULLIF(p_json->>'http_status', '')::integer,
    NULLIF(left(btrim(COALESCE(p_json->>'error_class', '')), 500), ''),
    NULLIF(p_json->>'payload_hash', ''))
  ON CONFLICT (provider, operation, idempotency_key) DO UPDATE SET
    attempt = CASE WHEN public.esign_delivery_log.status = 'succeeded'
                   THEN public.esign_delivery_log.attempt
                   ELSE GREATEST(public.esign_delivery_log.attempt, EXCLUDED.attempt) END,
    status = CASE WHEN public.esign_delivery_log.status = 'succeeded'
                  THEN 'succeeded'
                  WHEN public.esign_delivery_log.status = 'dead_letter'
                       AND EXCLUDED.attempt <= public.esign_delivery_log.attempt
                  THEN 'dead_letter' ELSE EXCLUDED.status END,
    http_status = EXCLUDED.http_status,
    error_class = EXCLUDED.error_class,
    payload_hash = COALESCE(EXCLUDED.payload_hash, public.esign_delivery_log.payload_hash),
    updated_at = now()
  RETURNING * INTO row;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL
     AND to_regprocedure('public.automation_event_subject_key(jsonb,text)') IS NOT NULL THEN
    IF row.status = 'failed'
       AND NULLIF(p_json->>'next_retry_at', '') IS NOT NULL THEN
      INSERT INTO public.automation_event_outbox
        (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
      VALUES ('esign', 'esign.delivery.retry',
        jsonb_build_object('delivery_id', row.id, 'envelope_id', row.envelope_id,
          'provider', row.provider, 'operation', row.operation,
          'idempotency_key', row.idempotency_key, 'attempt', row.attempt),
        public.automation_event_subject_key(
          jsonb_build_object('delivery_id', row.id),
          'esign-delivery:' || row.id::text),
        'esign-delivery-retry:' || row.idempotency_key || ':' || row.attempt::text,
        'pending', row.attempt,
        NULLIF(p_json->>'next_retry_at', '')::timestamptz)
      ON CONFLICT (dedupe_key) DO UPDATE SET
        status = 'pending', attempts = EXCLUDED.attempts,
        subject = EXCLUDED.subject, available_at = EXCLUDED.available_at;
    ELSE
      DELETE FROM public.automation_event_outbox
      WHERE source = 'esign' AND event = 'esign.delivery.retry'
        AND status = 'pending' AND subject->>'delivery_id' = row.id::text;
    END IF;
  END IF;
  RETURN public.esign_delivery_json(row);
END $$;

-- Paged delivery audit log: limit/offset walk the whole log, no fixed
-- row ceiling; total proves nothing is hidden.
DROP FUNCTION IF EXISTS public.esign_delivery_list(integer);
CREATE OR REPLACE FUNCTION public.esign_delivery_list(p_limit integer DEFAULT 1000,
  p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_delivery_json(d) ORDER BY d.created_at DESC)
    FROM (SELECT * FROM public.esign_delivery_log
          ORDER BY created_at DESC LIMIT v_limit OFFSET v_offset) d
  ), '[]'::jsonb),
    'total', (SELECT count(*) FROM public.esign_delivery_log),
    'limit', v_limit, 'offset', v_offset);
END $$;

-- Admin requeue of a dead-lettered (or failed) operation: attempt reset in
-- the audit log and one due retry row on the one automation_event_outbox,
-- audited with reason. The next sweep claims it from the outbox.
CREATE OR REPLACE FUNCTION public.esign_delivery_requeue(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_delivery_log%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();
  UPDATE public.esign_delivery_log
  SET status = 'failed', attempt = 1, error_class = NULL, updated_at = now()
  WHERE id = p_id AND status IN ('dead_letter', 'failed')
  RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL
     AND to_regprocedure('public.automation_event_subject_key(jsonb,text)') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
    VALUES ('esign', 'esign.delivery.retry',
      jsonb_build_object('delivery_id', row.id, 'envelope_id', row.envelope_id,
        'provider', row.provider, 'operation', row.operation,
        'idempotency_key', row.idempotency_key, 'attempt', row.attempt),
      public.automation_event_subject_key(
        jsonb_build_object('delivery_id', row.id),
        'esign-delivery:' || row.id::text),
      'esign-delivery-retry:' || row.idempotency_key || ':requeue',
      'pending', row.attempt, now())
    ON CONFLICT (dedupe_key) DO UPDATE SET
      status = 'pending', attempts = EXCLUDED.attempts,
      subject = EXCLUDED.subject, available_at = now();
  END IF;
  PERFORM public.ext_audit('esign_delivery_requeue', 'esign_delivery', row.id::text,
    NULL, public.esign_delivery_json(row), p_reason);
  RETURN public.esign_delivery_json(row);
END $$;

-- Apply one inbound provider state to the local envelope under the conflict
-- policy the caller resolved from Settings. Forward moves apply; a backward
-- move is held (manual), applied (external_wins) or dropped (local_wins) and
-- the decision is recorded on the envelope. Terminal local states never move.
-- Provider fields (after mapping, custom included) merge onto the envelope.
CREATE OR REPLACE FUNCTION public.esign_apply_inbound(p_json jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row public.esign_envelopes%ROWTYPE;
  v_status text := lower(btrim(COALESCE(p_json->>'status', '')));
  v_policy text := COALESCE(NULLIF(btrim(p_json->>'conflict_policy'), ''), 'manual');
  -- The signed callback door owns signer-level transitions and quorum, so it
  -- passes apply_status=false: this function then decides the conflict and
  -- merges the mapped provider fields only, never the envelope status. The
  -- paginated sync pull passes no flag and the status is applied locally.
  v_apply_status boolean := COALESCE((p_json->>'apply_status')::boolean, true);
  v_rank jsonb := '{"draft":0,"sent":1,"delivered":2,"partially_signed":3,
                    "completed":4,"declined":4,"voided":4,"expired":4,"superseded":4}'::jsonb;
  v_decision text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_callback'
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    PERFORM public.ext_require_write();
  END IF;
  -- Signer-level provider events rank as the envelope state they move toward;
  -- anything outside the one envelope vocabulary is refused, never applied.
  IF v_status = 'signer_signed' THEN v_status := 'partially_signed';
  ELSIF v_status = 'signer_declined' THEN v_status := 'declined';
  ELSIF v_status = 'signed' THEN v_status := 'completed';
  END IF;
  IF v_status NOT IN ('draft', 'sent', 'delivered', 'partially_signed',
                      'completed', 'declined', 'voided', 'expired', 'superseded') THEN
    RETURN jsonb_build_object('applied', false, 'outcome', 'unknown_status');
  END IF;
  SELECT * INTO row FROM public.esign_envelopes
  WHERE external_id = btrim(p_json->>'external_id') FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('applied', false, 'outcome', 'unknown_external_id');
  END IF;
  IF row.status IN ('completed', 'declined', 'voided', 'expired', 'superseded')
     AND v_status IS DISTINCT FROM row.status THEN
    RETURN jsonb_build_object('applied', false, 'outcome', 'terminal_local',
      'envelope_id', row.id, 'status', row.status);
  END IF;
  IF COALESCE((v_rank->>v_status)::integer, 0) >= COALESCE((v_rank->>row.status)::integer, 0) THEN
    v_decision := 'apply';
  ELSIF v_policy = 'external_wins' THEN v_decision := 'apply';
  ELSIF v_policy = 'local_wins' THEN v_decision := 'drop_local_wins';
  ELSE v_decision := 'hold_manual';
  END IF;
  IF v_decision = 'hold_manual' THEN
    UPDATE public.esign_envelopes SET
      conflict_state = 'held_manual',
      conflict_detail = left('provider status ' || v_status
        || ' conflicts with local ' || row.status, 500),
      last_synced_at = now(), updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    RETURN jsonb_build_object('applied', false, 'outcome', 'held_manual',
      'envelope_id', row.id, 'status', row.status);
  END IF;
  IF v_decision = 'drop_local_wins' THEN
    UPDATE public.esign_envelopes SET last_synced_at = now(), updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    RETURN jsonb_build_object('applied', false, 'outcome', 'drop_local_wins',
      'envelope_id', row.id, 'status', row.status);
  END IF;
  UPDATE public.esign_envelopes SET
    status = CASE WHEN v_apply_status THEN v_status ELSE status END,
    provider_fields = provider_fields || COALESCE(p_json->'provider_fields', '{}'::jsonb),
    conflict_state = CASE WHEN conflict_state = 'held_manual' THEN 'resolved'
                          ELSE conflict_state END,
    provider_updated_at = COALESCE(NULLIF(p_json->>'provider_updated_at', '')::timestamptz,
                                   provider_updated_at),
    last_synced_at = now(), version = version + 1, updated_at = now()
  WHERE id = row.id RETURNING * INTO row;
  RETURN jsonb_build_object('applied', true, 'outcome', 'applied',
    'envelope_id', row.id, 'status', row.status);
END $$;

-- Due retry rows for the sweep executor, claimed from the one
-- automation_event_outbox (delete-claim, SKIP LOCKED): backoff elapsed and
-- requeued rows alike. The audit log itself is never a queue; a claimed
-- row's outcome is recorded back through esign_delivery_record, which
-- schedules the next attempt on the outbox or dead-letters terminally.
CREATE OR REPLACE FUNCTION public.esign_delivery_due(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    PERFORM public.ext_require_write();
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb);
  END IF;
  RETURN (
    WITH claimed AS (
      DELETE FROM public.automation_event_outbox
       WHERE seq IN (
         SELECT seq FROM public.automation_event_outbox
          WHERE source = 'esign' AND event = 'esign.delivery.retry'
            AND status = 'pending' AND available_at <= now()
          ORDER BY available_at, seq
          LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)
          FOR UPDATE SKIP LOCKED)
      RETURNING subject, available_at)
    SELECT jsonb_build_object('items', COALESCE(jsonb_agg(jsonb_build_object(
      'id', c.subject->>'delivery_id',
      'envelope_id', c.subject->'envelope_id',
      'provider', c.subject->>'provider',
      'operation', c.subject->>'operation',
      'idempotency_key', c.subject->>'idempotency_key',
      'attempt', COALESCE((c.subject->>'attempt')::integer, 1),
      'status', 'failed', 'next_retry_at', c.available_at)
      ORDER BY c.available_at), '[]'::jsonb))
      FROM claimed c);
END $$;

CREATE OR REPLACE FUNCTION public.esign_sync_state_save(p_json jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_sync_state%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    PERFORM public.ext_require_write();
  END IF;
  INSERT INTO public.esign_sync_state (provider, cursor, last_sync_at, last_counts)
  VALUES (p_json->>'provider', NULLIF(p_json->>'cursor', ''), now(),
          COALESCE(p_json->'counts', '{}'::jsonb))
  ON CONFLICT (provider) DO UPDATE SET
    cursor = EXCLUDED.cursor, last_sync_at = now(),
    last_counts = EXCLUDED.last_counts, updated_at = now()
  RETURNING * INTO row;
  RETURN jsonb_build_object('provider', row.provider, 'cursor', row.cursor,
    'last_sync_at', row.last_sync_at, 'counts', row.last_counts);
END $$;

-- Read back the stored sync cursor so a bounded sync run resumes where
-- the previous one stopped instead of restarting at the first page:
-- together with limit/offset paging there is no total-items ceiling.
CREATE OR REPLACE FUNCTION public.esign_sync_state_json(p_provider text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_sync_state%ROWTYPE;
BEGIN
  PERFORM public.ext_require_read();
  SELECT * INTO row FROM public.esign_sync_state WHERE provider = p_provider;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('provider', p_provider, 'cursor', NULL,
      'last_sync_at', NULL, 'counts', '{}'::jsonb);
  END IF;
  RETURN jsonb_build_object('provider', row.provider, 'cursor', row.cursor,
    'last_sync_at', row.last_sync_at, 'counts', row.last_counts);
END $$;

-- Envelope status changes emit onto the ONE automation outbox (dedupe key per
-- envelope+status+version); no parallel queue. Guarded so a database without
-- the automation bus yet still applies cleanly.
CREATE OR REPLACE FUNCTION public.esign_envelope_outbox_emit()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL
     AND to_regprocedure('public.automation_event_subject_key(jsonb,text)') IS NOT NULL
     AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
    VALUES ('esign', 'esign.envelope.' || NEW.status,
      jsonb_build_object('envelope_id', NEW.id, 'provider', NEW.provider,
        'external_id', NEW.external_id, 'status', NEW.status,
        'record_register', NEW.record_register, 'record_id', NEW.record_id),
      public.automation_event_subject_key(
        jsonb_build_object('envelope_id', NEW.id),
        'esign:' || NEW.id::text || ':' || NEW.status || ':' || NEW.version::text),
      'esign:' || NEW.id::text || ':' || NEW.status || ':' || NEW.version::text,
      'pending', 0, now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS esign_envelopes_outbox_emit ON public.esign_envelopes;
CREATE TRIGGER esign_envelopes_outbox_emit
  AFTER UPDATE OF status ON public.esign_envelopes
  FOR EACH ROW EXECUTE FUNCTION public.esign_envelope_outbox_emit();

-- No delivery-clear door: complete delete is the one esign_connection_delete
-- below, which wipes the audit log, sync state and outbox retry rows together.
DROP FUNCTION IF EXISTS public.esign_delivery_clear(text);


-- The source document bytes locator for a native provider upload: the frozen
-- source file, else the slot's current file. Storage key only; the API reads
-- the bytes through the one storage service.
CREATE OR REPLACE FUNCTION public.esign_source_file(p_envelope uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; f record;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    PERFORM public.ext_require_read();
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_envelope;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT storage_key, original_name, mime_type, sha256 INTO f
  FROM public.document_files
  WHERE (row.source_file_id IS NOT NULL AND id = row.source_file_id)
     OR (row.source_file_id IS NULL AND row.document_ref ~ '^slot:[0-9a-f-]{36}$'
         AND slot_id = substring(row.document_ref FROM 6)::uuid AND is_current)
  ORDER BY is_current DESC, version DESC LIMIT 1;
  IF f.storage_key IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  RETURN jsonb_build_object('found', true, 'storage_key', f.storage_key,
    'original_name', f.original_name, 'mime_type', f.mime_type, 'sha256', f.sha256);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'esign_source_file(uuid)', 'esign_delivery_json(esign_delivery_log)', 'esign_delivery_record(jsonb)',
      'esign_delivery_list(integer,integer)', 'esign_delivery_requeue(uuid,text)',
      'esign_delivery_due(integer)',
      'esign_apply_inbound(jsonb)', 'esign_sync_state_save(jsonb)', 'esign_sync_state_json(text)',
      'esign_envelope_outbox_emit()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.esign_source_file(uuid),
      public.esign_delivery_record(jsonb),
      public.esign_delivery_list(integer, integer),
      public.esign_delivery_requeue(uuid, text),
      public.esign_delivery_due(integer),
      public.esign_apply_inbound(jsonb), public.esign_sync_state_save(jsonb),
      public.esign_sync_state_json(text)
      TO sham_app;
  END IF;
END $$;

-- Data reset: KEEP (delivery/sync evidence next to the envelope evidence).
DO $$
DECLARE def text; marker text := '''esign_webhook_events'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('esign_delivery_log' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan() has no esign_webhook_events row to patch';
    END IF;
    EXECUTE replace(def, marker,
      marker || '''esign_delivery_log'', ''esign_sync_state'', ');
  END IF;
EXCEPTION WHEN undefined_function THEN
  NULL; -- fresh install: data_reset_plan arrives later and lists its own tables
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('esign_adobe_delivery_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'esign_adobe_delivery',
          'tables', jsonb_build_array('esign_delivery_log', 'esign_sync_state')),
        'Adobe Acrobat Sign native provider + e-sign delivery log, dead-letter, cursor sync and conflict policy (migration 999948).');

-- Central catalogue registration (Settings -> Integrations & Connectors, tab 5):
-- e-signature (DocuSign/Dropbox Sign, package 24) and Adobe Acrobat Sign
-- (package 48) are declared in settings_registry, OFF by default, Arabic and
-- English labels, no secret in the declaration. The sealed secret lives only
-- in ext_integration_settings / intfw_connections only.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'settings_registry'
                 AND column_name = 'editor') THEN
      INSERT INTO public.settings_registry
        (key, group_name, kind, default_value, owner_door, screen, description,
         source, updated_at, scopes, validation, editor, consumers)
      VALUES
        ('integrations.esign', 'integrations', 'object',
         '{"enabled":false,"tab":5,"providers":["docusign","dropbox_sign","adobe_sign","generic"],"esign_conflict_policy":"manual","esign_page_size":50}'::jsonb,
         'ext_setting_save', '/settings/external-integrations',
         'E-signature connector (DocuSign, Dropbox Sign, Adobe Acrobat Sign): off by default, sealed secret, fresh-test fingerprint gate, full delete.',
         'esign connector (999948): central catalogue tab 5', now(),
         ARRAY['global'], '{}'::jsonb,
         '{"control":"json","section":"integrations/esign","label_en":"E-signature","label_ar":"التوقيع الإلكتروني","order":50}'::jsonb,
         '[{"surface":"web","route":"/admin/settings/external-integrations","en":"E-signature","ar":"التوقيع الإلكتروني"}]'::jsonb),
        ('integrations.adobe_sign', 'integrations', 'object',
         '{"enabled":false,"tab":5,"provider":"adobe_sign","base_url":"https://api.na1.adobesign.com/api/rest/v6","esign_conflict_policy":"manual","esign_page_size":50}'::jsonb,
         'ext_setting_save', '/settings/external-integrations',
         'Adobe Acrobat Sign on the one e-signature connector: off by default, sealed secret, fresh-test fingerprint gate, full delete.',
         'esign connector (999948): central catalogue tab 5', now(),
         ARRAY['global'], '{}'::jsonb,
         '{"control":"json","section":"integrations/esign","label_en":"Adobe Acrobat Sign","label_ar":"Adobe Acrobat Sign","order":51}'::jsonb,
         '[{"surface":"web","route":"/admin/settings/external-integrations","en":"Adobe Acrobat Sign","ar":"Adobe Acrobat Sign"}]'::jsonb)
      ON CONFLICT (key) DO UPDATE SET
        group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
        default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
        screen = EXCLUDED.screen, description = EXCLUDED.description,
        source = EXCLUDED.source, updated_at = now(),
        scopes = EXCLUDED.scopes, validation = EXCLUDED.validation,
        editor = EXCLUDED.editor, consumers = EXCLUDED.consumers;
    ELSE
      INSERT INTO public.settings_registry
        (key, group_name, kind, default_value, owner_door, screen, description,
         source, updated_at)
      VALUES
        ('integrations.esign', 'integrations', 'object',
         '{"enabled":false,"tab":5,"providers":["docusign","dropbox_sign","adobe_sign","generic"]}'::jsonb,
         'ext_setting_save', '/settings/external-integrations',
         'E-signature connector: off by default, sealed secret, full delete.',
         'esign connector (999948): central catalogue tab 5', now()),
        ('integrations.adobe_sign', 'integrations', 'object',
         '{"enabled":false,"tab":5,"provider":"adobe_sign"}'::jsonb,
         'ext_setting_save', '/settings/external-integrations',
         'Adobe Acrobat Sign: off by default, sealed secret, full delete.',
         'esign connector (999948): central catalogue tab 5', now())
      ON CONFLICT (key) DO NOTHING;
    END IF;
  END IF;
END $$;

-- Complete delete of the whole e-signature connector (packages 24 + 48), one
-- audited door: delivery log, sync state, webhook events, signers, envelopes,
-- test runs, per-scope adapters (config + sealed secrets), policy rules,
-- framework webhook subscriptions, framework connections (config, sealed
-- secret, OAuth tokens) and the ext setting rows themselves. Nothing is left
-- to revive the connection; the settings_registry catalogue declaration stays
-- as the OFF-by-default registration. Counts are returned and audited.
CREATE OR REPLACE FUNCTION public.esign_connection_delete(p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
  t text;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  FOREACH t IN ARRAY ARRAY[
      'esign_delivery_log', 'esign_sync_state', 'esign_webhook_events',
      'esign_signers', 'esign_envelopes', 'esign_test_runs',
      'esign_provider_adapters', 'esign_policy_rules'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I', t);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_counts := v_counts || jsonb_build_object(t, v_n);
    END IF;
  END LOOP;
  IF to_regclass('public.intfw_webhook_subscriptions') IS NOT NULL THEN
    DELETE FROM public.intfw_webhook_subscriptions
     WHERE connection_key IN ('esign', 'adobe_sign');
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('intfw_webhook_subscriptions', v_n);
  END IF;
  IF to_regclass('public.inbound_sources') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'inbound_sources'
                   AND column_name = 'connection_key') THEN
    EXECUTE 'DELETE FROM public.inbound_sources WHERE connection_key IN (''esign'', ''adobe_sign'')';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('inbound_sources', v_n);
  END IF;
  IF to_regclass('public.intfw_connections') IS NOT NULL THEN
    DELETE FROM public.intfw_connections WHERE key IN ('esign', 'adobe_sign');
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('intfw_connections', v_n);
  END IF;
  IF to_regclass('public.ext_integration_settings') IS NOT NULL THEN
    DELETE FROM public.ext_integration_settings WHERE kind IN ('esign', 'adobe_sign');
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('ext_integration_settings', v_n);
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox
    WHERE source = 'esign' AND event = 'esign.delivery.retry';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('automation_event_outbox_retry', v_n);
  END IF;
  PERFORM public.ext_audit('esign_connection_deleted', 'esign', 'esign',
    NULL, jsonb_build_object('deleted', true, 'counts', v_counts), p_reason);
  RETURN jsonb_build_object('deleted', true, 'counts', v_counts);
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.esign_connection_delete(text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.esign_connection_delete(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.esign_connection_delete(text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.esign_connection_delete(text) TO sham_app;
  END IF;
END $$;

-- The complete-delete door runs as sham_definer; it needs DELETE on the
-- framework/outbox rows it wipes (RLS policies already admit the definer).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['intfw_webhook_subscriptions', 'inbound_sources',
      'intfw_connections', 'automation_event_outbox'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO sham_definer', t);
    END IF;
  END LOOP;
END $$;

-- Trust-only e-sign activation (no provider base_url, trust data entered)
-- needs no sealed provider secret: the API gate already exempts it, but
-- ext_setting_save (4296) refused every enabled kind without a secret, so
-- activation answered 422 after a green trust test. Patch that one
-- condition in place, preserving the current definition otherwise.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef(
    'public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('trust_require_chain' IN def) > 0 THEN
    RETURN;
  END IF;
  IF position('IF p_enabled AND p_kind <> ''release''' IN def) = 0 THEN
    RAISE EXCEPTION 'ext_setting_save: secret-required anchor not found';
  END IF;
  def := replace(def,
    'IF p_enabled AND p_kind <> ''release''',
    'IF p_enabled AND p_kind <> ''release'' AND NOT (p_kind = ''esign'''
    || ' AND coalesce(p_config ->> ''base_url'', '''') = '''''
    || ' AND ((p_config ->> ''trust_require_chain'') = ''true'''
    || ' OR (p_config ->> ''trust_require_timestamp'') = ''true'''
    || ' OR (p_config ->> ''trust_require_ocsp'') = ''true'''
    || ' OR (p_config ->> ''trust_require_crl'') = ''true'''
    || ' OR (p_config ->> ''trust_pades_enabled'') = ''true'''
    || ' OR (p_config ->> ''trust_cades_enabled'') = ''true'''
    || ' OR nullif(btrim(coalesce(p_config ->> ''trust_ca_pem'', '''')), '''') IS NOT NULL'
    || ' OR nullif(btrim(coalesce(p_config ->> ''trust_intermediate_pem'', '''')), '''') IS NOT NULL'
    || ' OR nullif(btrim(coalesce(p_config ->> ''trust_tsa_url'', '''')), '''') IS NOT NULL'
    || ' OR nullif(btrim(coalesce(p_config ->> ''trust_ocsp_url'', '''')), '''') IS NOT NULL'
    || ' OR nullif(btrim(coalesce(p_config ->> ''trust_crl_url'', '''')), '''') IS NOT NULL))');
  EXECUTE def;
END $$;
