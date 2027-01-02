-- 9999995_attachments_engine (PR11, item 339 attachments part).
-- Mirror: db/sql/9999995_attachments_engine.sql (byte-identical).
-- one Attachment Engine registry +
-- backup/Drive enqueue on the one outbox (depends on PR1 queue_enqueue).
-- The 9 owner patterns keep their domain tables; policy (ClamAV
-- fail-closed in StorageService, S3/MinIO or local envelope storage,
-- retention/delete events) is unified here and in attachment-engine.ts.
-- Connect message attachments are pattern 'connect_message' on the same
-- engine (chat prefix), reusing the Connect storage/scan path.

CREATE TABLE IF NOT EXISTS public.attachment_owner_registry (
  pattern text PRIMARY KEY CHECK (pattern ~ '^[a-z][a-z0-9_]{1,60}$'),
  owner_table text NOT NULL,
  storage_prefix text NOT NULL CHECK (storage_prefix IN ('docs','forms','exports','imports','chat')),
  retention_days integer CHECK (retention_days IS NULL OR retention_days > 0),
  scan_required boolean NOT NULL DEFAULT true CHECK (scan_required)
);
INSERT INTO public.attachment_owner_registry
  (pattern, owner_table, storage_prefix, retention_days) VALUES
  ('document','company_documents','docs',NULL),
  ('blank_form','document_blank_forms','forms',NULL),
  ('connect_message','message_attachments','chat',NULL),
  ('mail_message','mail_message_attachments','docs',365),
  ('kb_article','kb_article_files','docs',NULL),
  ('field_photo','field_form_photos','docs',NULL),
  ('import_upload','import_uploads','imports',90),
  ('inbound_file','inbound_files','imports',90),
  ('data_reset_file','data_reset_request_files','exports',30)
ON CONFLICT (pattern) DO UPDATE SET owner_table = EXCLUDED.owner_table,
  storage_prefix = EXCLUDED.storage_prefix,
  retention_days = EXCLUDED.retention_days, scan_required = true;
ALTER TABLE public.attachment_owner_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachment_owner_registry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'attachment_owner_registry' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.attachment_owner_registry FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.attachment_owner_registry FROM PUBLIC;

-- Attachment lifecycle events on the one outbox.
CREATE OR REPLACE FUNCTION public.attachment_enqueue(
  p_pattern text, p_event text, p_subject jsonb, p_occurrence text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.attachment_owner_registry WHERE pattern = p_pattern) THEN
    RAISE EXCEPTION 'attachment_enqueue: unknown pattern %', p_pattern
      USING ERRCODE = 'raise_exception';
  END IF;
  RETURN public.queue_enqueue('attachment', p_event,
    coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('pattern', p_pattern),
    p_occurrence);
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.attachment_enqueue(text,text,jsonb,text) OWNER TO sham_definer;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.attachment_enqueue(text,text,jsonb,text) OWNER TO pmis_definer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.attachment_enqueue(text,text,jsonb,text) FROM PUBLIC;
DO $$
BEGIN
  -- sham_app is the real API role since the 8853 rename; pmis_app is the
  -- kept alias. Grant both where they exist (see 9999993).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.attachment_enqueue(text,text,jsonb,text) TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION public.attachment_enqueue(text,text,jsonb,text) TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.attachment_enqueue(text,text,jsonb,text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.attachment_enqueue(text,text,jsonb,text) TO pmis_app;
  END IF;
END $$;

-- Data-reset classification (docs/ops/data-reset.md): the attachment owner registry is configuration, kept like attachment_profiles.
-- KEEP, added to the keep list of data_reset_plan() in place
-- (tolerant idempotent patch, the 99999981 pattern). Without this the
-- reset refuses: tables without a decision (legal-hold test, shard 3).
DO $$ DECLARE def text; t text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  FOREACH t IN ARRAY ARRAY['attachment_owner_registry'] LOOP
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
  FOREACH t IN ARRAY ARRAY['attachment_owner_registry'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL
         AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
