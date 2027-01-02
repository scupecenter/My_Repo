-- 9999997_attachment_records_unified (PR11 #4531, item 339; audit 2026-12-28).
-- Mirror: db/sql/9999997_attachment_records_unified.sql (byte-identical).
-- One attachment engine store: attachment_records holds every pattern's
-- attachment row (the 9 owner patterns of 9999995), backfilled from the
-- owner tables and kept in sync by one trigger function, with one view
-- per pattern as the read surface. The owner tables stay as domain
-- records (they carry domain foreign keys and lifecycle columns the
-- engine does not own); bytes, scan policy (ClamAV fail-closed in
-- StorageService), retention and delete events are the engine's alone.
-- Connect message attachments are pattern 'connect_message' on this
-- same store, reusing the Connect storage/scan path, no parallel copy.
-- No row is deleted; backfill is insert-or-update by (pattern, source).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.attachment_records (
  pattern text NOT NULL REFERENCES public.attachment_owner_registry (pattern),
  source_table text NOT NULL,
  source_id text NOT NULL,
  storage_key text,
  original_name text,
  mime_type text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  sha256 text,
  source_created_at timestamptz,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pattern, source_id)
);
CREATE INDEX IF NOT EXISTS attachment_records_storage_key_idx
  ON public.attachment_records (storage_key) WHERE storage_key IS NOT NULL;
ALTER TABLE public.attachment_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachment_records FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'attachment_records' AND policyname = 'rls_seed_write') THEN
    -- Reads need a signed session; writes are the sync trigger and
    -- register door only (SECURITY DEFINER, BYPASSRLS owner), so the
    -- app role can never forge an engine record directly.
    CREATE POLICY rls_seed_write ON public.attachment_records FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding() OR public.app_has_session());
    CREATE POLICY rls_seed_insert ON public.attachment_records FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (public.app_is_seeding());
    CREATE POLICY rls_seed_update ON public.attachment_records FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding())
      WITH CHECK (public.app_is_seeding());
    CREATE POLICY rls_seed_delete ON public.attachment_records FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.attachment_records FROM PUBLIC;

-- One sync function for every owner table. TG_ARGV[0] = pattern.
-- Column names differ per owner; the row is read as jsonb and the
-- engine fields are picked by their known aliases.
CREATE OR REPLACE FUNCTION public.attachment_record_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE j jsonb; sid text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    j := to_jsonb(OLD);
    sid := coalesce(j ->> 'id', j ->> 'file_id', j ->> 'request_id');
    DELETE FROM public.attachment_records
     WHERE pattern = TG_ARGV[0] AND source_id = sid;
    RETURN OLD;
  END IF;
  j := to_jsonb(NEW);
  sid := coalesce(j ->> 'id', j ->> 'file_id', j ->> 'request_id');
  IF sid IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.attachment_records
    (pattern, source_table, source_id, storage_key, original_name,
     mime_type, size_bytes, sha256, source_created_at, payload, synced_at)
  VALUES (
    TG_ARGV[0], TG_TABLE_NAME, sid,
    j ->> 'storage_key',
    coalesce(j ->> 'original_name', j ->> 'filename', j ->> 'file_name', j ->> 'name'),
    j ->> 'mime_type',
    CASE WHEN j ->> 'size_bytes' ~ '^[0-9]+$' THEN (j ->> 'size_bytes')::bigint END,
    coalesce(j ->> 'sha256', j ->> 'file_sha256'),
    nullif(coalesce(j ->> 'created_at', j ->> 'uploaded_at', j ->> 'added_at'), '')::timestamptz,
    j, now())
  ON CONFLICT (pattern, source_id) DO UPDATE SET
    source_table = EXCLUDED.source_table,
    storage_key = EXCLUDED.storage_key,
    original_name = EXCLUDED.original_name,
    mime_type = EXCLUDED.mime_type,
    size_bytes = EXCLUDED.size_bytes,
    sha256 = EXCLUDED.sha256,
    source_created_at = EXCLUDED.source_created_at,
    payload = EXCLUDED.payload,
    synced_at = now();
  RETURN NEW;
END $$;

-- Backfill + trigger + view per registered pattern, from the registry
-- itself so a new pattern joins the engine by one registry row.
DO $$
DECLARE r record; n bigint;
BEGIN
  FOR r IN SELECT pattern, owner_table FROM public.attachment_owner_registry ORDER BY pattern LOOP
    CONTINUE WHEN to_regclass('public.' || r.owner_table) IS NULL;
    EXECUTE format(
      'INSERT INTO public.attachment_records '
      '(pattern, source_table, source_id, storage_key, original_name, mime_type, '
      ' size_bytes, sha256, source_created_at, payload, synced_at) '
      'SELECT %L, %L, coalesce(j ->> ''id'', j ->> ''file_id'', j ->> ''request_id''), '
      ' j ->> ''storage_key'', '
      ' coalesce(j ->> ''original_name'', j ->> ''filename'', j ->> ''file_name'', j ->> ''name''), '
      ' j ->> ''mime_type'', CASE WHEN j ->> ''size_bytes'' ~ ''^[0-9]+$'' THEN (j ->> ''size_bytes'')::bigint END, '
      ' coalesce(j ->> ''sha256'', j ->> ''file_sha256''), '
      ' nullif(coalesce(j ->> ''created_at'', j ->> ''uploaded_at'', j ->> ''added_at''), '''')::timestamptz, '
      ' j, now() '
      'FROM (SELECT to_jsonb(t) AS j FROM public.%I t) s '
      'WHERE coalesce(j ->> ''id'', j ->> ''file_id'', j ->> ''request_id'') IS NOT NULL '
      'ON CONFLICT (pattern, source_id) DO UPDATE SET '
      ' storage_key = EXCLUDED.storage_key, original_name = EXCLUDED.original_name, '
      ' mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, '
      ' sha256 = EXCLUDED.sha256, source_created_at = EXCLUDED.source_created_at, '
      ' payload = EXCLUDED.payload, synced_at = now()',
      r.pattern, r.owner_table, r.owner_table);
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE NOTICE 'attachment backfill % (%): % rows', r.pattern, r.owner_table, n;
    EXECUTE format('DROP TRIGGER IF EXISTS z_record_links_sync ON public.%I', r.owner_table);
    EXECUTE format(
      'CREATE TRIGGER z_record_links_sync AFTER INSERT OR UPDATE OR DELETE '
      'ON public.%I FOR EACH ROW EXECUTE FUNCTION public.attachment_record_sync(%L)',
      r.owner_table, r.pattern);
    EXECUTE format(
      'CREATE OR REPLACE VIEW public.attachment_pattern_%I AS '
      'SELECT * FROM public.attachment_records WHERE pattern = %L',
      r.pattern, r.pattern);
  END LOOP;
END $$;

-- The one register door: a caller that stored bytes through
-- StorageService records the attachment on the engine store and emits
-- the lifecycle event on the one outbox in the same transaction.
CREATE OR REPLACE FUNCTION public.attachment_engine_register(
  p_pattern text, p_source_id text, p_storage_key text,
  p_original_name text DEFAULT NULL, p_mime_type text DEFAULT NULL,
  p_size_bytes bigint DEFAULT NULL, p_sha256 text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE owner text;
BEGIN
  SELECT owner_table INTO owner FROM public.attachment_owner_registry
   WHERE pattern = p_pattern;
  IF owner IS NULL THEN
    RAISE EXCEPTION 'attachment_engine_register: unknown pattern %', p_pattern
      USING ERRCODE = 'raise_exception';
  END IF;
  INSERT INTO public.attachment_records
    (pattern, source_table, source_id, storage_key, original_name,
     mime_type, size_bytes, sha256, source_created_at, synced_at)
  VALUES (p_pattern, owner, p_source_id, p_storage_key, p_original_name,
          p_mime_type, p_size_bytes, p_sha256, now(), now())
  ON CONFLICT (pattern, source_id) DO UPDATE SET
    storage_key = EXCLUDED.storage_key,
    original_name = EXCLUDED.original_name,
    mime_type = EXCLUDED.mime_type,
    size_bytes = EXCLUDED.size_bytes,
    sha256 = EXCLUDED.sha256,
    synced_at = now();
  RETURN public.attachment_enqueue(p_pattern, 'attachment.registered',
    jsonb_build_object('source_id', p_source_id, 'storage_key', p_storage_key),
    'attachment:' || p_pattern || ':' || p_source_id);
END $$;

-- Retention sweep over the one store: patterns with retention_days,
-- legal hold wins (entity_under_legal_hold, 9999993), events on the
-- one outbox. Deletes nothing itself; the purge job consumes events.
CREATE OR REPLACE FUNCTION public.attachment_retention_sweep()
RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT a.pattern, a.source_id, a.storage_key
      FROM public.attachment_records a
      JOIN public.attachment_owner_registry g ON g.pattern = a.pattern
     WHERE g.retention_days IS NOT NULL
       AND a.source_created_at IS NOT NULL
       AND a.source_created_at < now() - make_interval(days => g.retention_days)
       AND NOT public.entity_under_legal_hold('file', a.source_id)
  LOOP
    PERFORM public.attachment_enqueue(r.pattern, 'attachment.retention_due',
      jsonb_build_object('source_id', r.source_id, 'storage_key', r.storage_key),
      'attachment-retention:' || r.pattern || ':' || r.source_id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- The sync trigger / register door / retention sweep run as
-- sham_definer (BYPASSRLS, but table grants are still required);
-- attachment_enqueue (9999995) reads the owner registry the same way.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.attachment_records
      TO sham_definer;
    GRANT SELECT ON public.attachment_owner_registry TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.attachment_records
      TO pmis_definer;
    GRANT SELECT ON public.attachment_owner_registry TO pmis_definer;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'attachment_record_sync()',
    'attachment_engine_register(text,text,text,text,text,bigint,text)',
    'attachment_retention_sweep()'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data-reset classification (docs/ops/data-reset.md): the unified attachment store mirrors its owner tables (sync trigger); rows follow their owners, so a reset keeps the store and deleted owners remove their rows through the trigger.
-- KEEP, added to the keep list of data_reset_plan() in place
-- (tolerant idempotent patch, the 99999981 pattern). Without this the
-- reset refuses: tables without a decision (legal-hold test, shard 3).
DO $$ DECLARE def text; t text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  FOREACH t IN ARRAY ARRAY['attachment_records'] LOOP
    IF position('''' || t || '''' IN def) = 0
       AND position('''data_reset_marker''' IN def) > 0 THEN
      def := replace(def, '''data_reset_marker''',
                     '''data_reset_marker'', ''' || t || '''');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

-- The reset role needs its right on the classified tables (shard 3:
-- 'the reset role has no right on ... grant it in the migration that
-- classified them'); SELECT, UPDATE like the 99999983 registries.
DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['attachment_records'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL
         AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
