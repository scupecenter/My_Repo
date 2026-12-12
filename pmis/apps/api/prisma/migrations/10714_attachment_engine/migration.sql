-- 10714_attachment_engine (engine package H, attachments, 2026-12-12): one attachment record.
-- Mirror: db/sql/10714_attachment_engine.sql (kept byte-identical).
--
-- WHAT. Byte storage stays the existing single door (documents/storage.service.ts, cleared by
-- the audit and not rebuilt); this migration adds the one attachment record over it: owner
-- entity, profile (mime/extension allow-lists, size limit, virus-scan and EXIF policy,
-- retention, download audit), status machine (quarantined -> ready/rejected, ready ->
-- legal_hold/expired), and the download register. Documents, media, QC evidence, messages,
-- Connect and mobile capture register a profile and attach through this door; permission
-- semantics stay the profile module's regions. Settings group attachment_engine. Spec:
-- docs/specs/engine-package-h-search-scoring-validation-labels-attachments.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.attachment_profiles (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 160),
  label_ar text NOT NULL CHECK (char_length(btrim(label_ar)) BETWEEN 1 AND 160),
  module text NOT NULL CHECK (module ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  owner_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  mime_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  extensions text[] NOT NULL DEFAULT ARRAY[]::text[],
  max_bytes bigint NOT NULL DEFAULT 26214400 CHECK (max_bytes > 0),
  require_virus_scan boolean NOT NULL DEFAULT false,
  strip_exif boolean NOT NULL DEFAULT true,
  retention_days int NOT NULL DEFAULT 0 CHECK (retention_days >= 0),
  download_audit boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.attachment_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachment_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.attachment_profiles FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.attachment_profiles FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE TABLE public.attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_key text NOT NULL REFERENCES public.attachment_profiles (key),
  owner_type text NOT NULL CHECK (owner_type ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  owner_id text NOT NULL CHECK (char_length(owner_id) BETWEEN 1 AND 200),
  region_id int,
  storage_key text NOT NULL UNIQUE CHECK (char_length(storage_key) BETWEEN 1 AND 500),
  original_name text NOT NULL CHECK (char_length(btrim(original_name)) BETWEEN 1 AND 500),
  mime_type text NOT NULL CHECK (char_length(mime_type) BETWEEN 3 AND 200),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('quarantined', 'ready', 'rejected', 'expired', 'legal_hold')),
  scan_status text NOT NULL DEFAULT 'skipped' CHECK (scan_status IN ('pending', 'clean', 'infected', 'skipped')),
  exif_stripped boolean NOT NULL DEFAULT false,
  retention_until timestamptz,
  download_count int NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  last_downloaded_at timestamptz,
  last_downloaded_by uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.attachments FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.attachments FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE INDEX attachments_owner_idx ON public.attachments (owner_type, owner_id, created_at DESC);
CREATE INDEX attachments_retention_idx ON public.attachments (retention_until) WHERE status = 'ready';

CREATE TABLE public.attachment_downloads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL REFERENCES public.attachments (id),
  downloaded_by uuid,
  purpose text CHECK (purpose IS NULL OR char_length(purpose) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.attachment_downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachment_downloads FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.attachment_downloads FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.attachment_downloads FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.attachment_profiles (key, label_en, label_ar, module, owner_types, mime_types, extensions, max_bytes, require_virus_scan, strip_exif, retention_days) VALUES
  ('documents', 'Documents', 'الوثائق', 'documents', ARRAY['document','register_record','site'], ARRAY['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ARRAY['pdf','jpg','jpeg','png','xlsx','docx'], 52428800, true, true, 0),
  ('media', 'Media', 'الوسائط', 'documents', ARRAY['site','task','snag'], ARRAY['image/jpeg','image/png','video/mp4'], ARRAY['jpg','jpeg','png','mp4'], 104857600, false, true, 0),
  ('qc_evidence', 'QC evidence', 'أدلة الجودة', 'qc', ARRAY['snag','inspection'], ARRAY['image/jpeg','image/png','application/pdf'], ARRAY['jpg','jpeg','png','pdf'], 26214400, false, true, 0),
  ('message', 'Message attachment', 'مرفق رسالة', 'connect', ARRAY['message','channel'], ARRAY['image/jpeg','image/png','application/pdf','audio/ogg','video/mp4'], ARRAY['jpg','jpeg','png','pdf','ogg','mp4'], 26214400, true, true, 0),
  ('signature', 'Signature', 'التوقيع', 'documents', ARRAY['form','document'], ARRAY['image/png'], ARRAY['png'], 2097152, false, true, 0),
  ('mobile_capture', 'Mobile capture', 'التقاط الموبايل', 'documents', ARRAY['site','task','snag','form'], ARRAY['image/jpeg','image/png','application/pdf'], ARRAY['jpg','jpeg','png','pdf'], 26214400, false, true, 0)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.attachment_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'attachment_engine.enabled'), true),
    'quarantine_until_scan', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'attachment_engine.quarantine_until_scan'), false),
    'default_retention_days', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'attachment_engine.default_retention_days'), 0))
$$;

CREATE OR REPLACE FUNCTION public.attachment_profiles_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('settings', public.attachment_engine_cfg(),
    'can_write', public.app_user_is_system_admin(public.app_actor()),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.key) FROM public.attachment_profiles p), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.attachment_profile_save(p_profile jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); k text := lower(btrim(coalesce(p_profile ->> 'key', '')));
  row public.attachment_profiles%ROWTYPE;
BEGIN
  IF k !~ '^[a-z][a-z0-9_.-]{1,79}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/key', 'code', 'invalid', 'message', 'A profile key of letters, digits, dots, dashes or underscores.'))));
  END IF;
  INSERT INTO public.attachment_profiles (key, label_en, label_ar, module, owner_types, mime_types, extensions,
      max_bytes, require_virus_scan, strip_exif, retention_days, download_audit, enabled, created_by)
  VALUES (k, btrim(p_profile ->> 'label_en'), btrim(p_profile ->> 'label_ar'), lower(btrim(p_profile ->> 'module')),
    coalesce(ARRAY(SELECT jsonb_array_elements_text(p_profile -> 'owner_types')), ARRAY[]::text[]),
    coalesce(ARRAY(SELECT jsonb_array_elements_text(p_profile -> 'mime_types')), ARRAY[]::text[]),
    coalesce(ARRAY(SELECT lower(jsonb_array_elements_text(p_profile -> 'extensions'))), ARRAY[]::text[]),
    coalesce((p_profile ->> 'max_bytes')::bigint, 26214400),
    coalesce((p_profile ->> 'require_virus_scan')::boolean, false),
    coalesce((p_profile ->> 'strip_exif')::boolean, true),
    coalesce((p_profile ->> 'retention_days')::int, 0),
    coalesce((p_profile ->> 'download_audit')::boolean, true),
    coalesce((p_profile ->> 'enabled')::boolean, true), actor)
  ON CONFLICT (key) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, module = EXCLUDED.module,
    owner_types = EXCLUDED.owner_types, mime_types = EXCLUDED.mime_types, extensions = EXCLUDED.extensions,
    max_bytes = EXCLUDED.max_bytes, require_virus_scan = EXCLUDED.require_virus_scan, strip_exif = EXCLUDED.strip_exif,
    retention_days = EXCLUDED.retention_days, download_audit = EXCLUDED.download_audit, enabled = EXCLUDED.enabled,
    updated_at = now()
  RETURNING * INTO row;
  PERFORM public.log_audit_write('attachment_profile_save', 'attachment_profile', k, NULL,
    jsonb_build_object('module', row.module), btrim(p_reason), NULL, NULL);
  RETURN to_jsonb(row);
END $$;

-- Register one attachment over bytes already stored through the storage door. The profile
-- decides mime/extension/size, scan quarantine and retention; nothing is stored twice.
CREATE OR REPLACE FUNCTION public.attachment_register(p_profile_key text, p_owner_type text, p_owner_id text,
  p_region_id int, p_storage_key text, p_original_name text, p_mime_type text, p_size_bytes bigint, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_actor(); cfg jsonb := public.attachment_engine_cfg();
  prof public.attachment_profiles%ROWTYPE; ext text; regs int[]; row public.attachments%ROWTYPE; ret int;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The attachment engine is switched off in Settings.'));
  END IF;
  SELECT * INTO prof FROM public.attachment_profiles WHERE key = p_profile_key AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No enabled attachment profile with that key.')); END IF;
  regs := public.wf_actor_regions(prof.module, 'view');
  IF regs IS NOT NULL AND (cardinality(regs) = 0 OR (p_region_id IS NOT NULL AND NOT (p_region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  ext := lower(coalesce(substring(p_original_name FROM '\.([A-Za-z0-9]+)$'), ''));
  IF cardinality(prof.owner_types) > 0 AND NOT (lower(btrim(p_owner_type)) = ANY (prof.owner_types)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/owner_type', 'code', 'invalid', 'message', 'This profile does not accept that owner type.'))));
  END IF;
  IF cardinality(prof.mime_types) > 0 AND NOT (lower(btrim(p_mime_type)) = ANY (prof.mime_types)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/mime_type', 'code', 'invalid', 'message', 'This profile does not accept that file type.'))));
  END IF;
  IF cardinality(prof.extensions) > 0 AND NOT (ext = ANY (prof.extensions)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/original_name', 'code', 'invalid', 'message', 'This profile does not accept that file extension.'))));
  END IF;
  IF p_size_bytes IS NULL OR p_size_bytes < 0 OR p_size_bytes > prof.max_bytes THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/size_bytes', 'code', 'too_big', 'message', 'The file is larger than this profile allows.'))));
  END IF;
  ret := CASE WHEN prof.retention_days > 0 THEN prof.retention_days ELSE (cfg ->> 'default_retention_days')::int END;
  INSERT INTO public.attachments (profile_key, owner_type, owner_id, region_id, storage_key, original_name,
      mime_type, size_bytes, sha256, status, scan_status, exif_stripped, retention_until, created_by)
  VALUES (prof.key, lower(btrim(p_owner_type)), p_owner_id, p_region_id, p_storage_key, btrim(p_original_name),
    lower(btrim(p_mime_type)), p_size_bytes, nullif(lower(btrim(coalesce(p_sha256, ''))), ''),
    CASE WHEN prof.require_virus_scan AND (cfg ->> 'quarantine_until_scan')::boolean THEN 'quarantined' ELSE 'ready' END,
    CASE WHEN prof.require_virus_scan THEN 'pending' ELSE 'skipped' END,
    prof.strip_exif,
    CASE WHEN ret > 0 THEN now() + make_interval(days => ret) ELSE NULL END, actor)
  RETURNING * INTO row;
  PERFORM public.log_audit_write('attachment_register', 'attachment', row.id::text, NULL,
    jsonb_build_object('profile_key', prof.key, 'owner_type', row.owner_type, 'owner_id', row.owner_id,
      'status', row.status, 'size_bytes', row.size_bytes), NULL, NULL, NULL);
  RETURN to_jsonb(row);
END $$;

CREATE OR REPLACE FUNCTION public.attachment_list_json(p_owner_type text, p_owner_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC)
    FROM public.attachments a
    WHERE a.owner_type = lower(btrim(p_owner_type)) AND a.owner_id = p_owner_id
      AND (public.wf_actor_regions((SELECT module FROM public.attachment_profiles WHERE key = a.profile_key), 'view') IS NULL
           OR a.region_id IS NULL
           OR a.region_id = ANY (public.wf_actor_regions((SELECT module FROM public.attachment_profiles WHERE key = a.profile_key), 'view')))), '[]'::jsonb));
END $$;

-- The download register: a download of a ready attachment is recorded before bytes are served.
CREATE OR REPLACE FUNCTION public.attachment_download_audit(p_id uuid, p_purpose text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_actor(); row public.attachments%ROWTYPE; prof public.attachment_profiles%ROWTYPE; regs int[];
BEGIN
  SELECT * INTO row FROM public.attachments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO prof FROM public.attachment_profiles WHERE key = row.profile_key;
  regs := public.wf_actor_regions(prof.module, 'view');
  IF regs IS NOT NULL AND (cardinality(regs) = 0 OR (row.region_id IS NOT NULL AND NOT (row.region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF row.status NOT IN ('ready', 'legal_hold') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only a ready attachment can be downloaded.'));
  END IF;
  IF prof.download_audit THEN
    INSERT INTO public.attachment_downloads (attachment_id, downloaded_by, purpose)
    VALUES (row.id, actor, nullif(btrim(coalesce(p_purpose, '')), ''));
  END IF;
  UPDATE public.attachments SET download_count = download_count + 1, last_downloaded_at = now(),
    last_downloaded_by = actor, updated_at = now() WHERE id = row.id RETURNING * INTO row;
  PERFORM public.log_audit_write('attachment_download', 'attachment', row.id::text, NULL,
    jsonb_build_object('download_count', row.download_count), nullif(btrim(coalesce(p_purpose, '')), ''), NULL, NULL);
  RETURN to_jsonb(row);
END $$;

CREATE OR REPLACE FUNCTION public.attachment_set_status(p_id uuid, p_status text, p_scan_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); row public.attachments%ROWTYPE;
BEGIN
  SELECT * INTO row FROM public.attachments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT ((row.status = 'quarantined' AND p_status IN ('ready', 'rejected'))
       OR (row.status = 'ready' AND p_status IN ('legal_hold', 'expired', 'rejected'))
       OR (row.status = 'legal_hold' AND p_status IN ('ready', 'expired'))) THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'That attachment status change is not allowed.'));
  END IF;
  UPDATE public.attachments SET status = p_status,
    scan_status = coalesce(nullif(btrim(coalesce(p_scan_status, '')), ''), scan_status), updated_at = now()
   WHERE id = row.id RETURNING * INTO row;
  PERFORM public.log_audit_write('attachment_status', 'attachment', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'scan_status', row.scan_status), btrim(p_reason), NULL, NULL);
  RETURN to_jsonb(row);
END $$;

-- Retention sweep, called by the scheduler engine (registration is a handoff to Time); legal
-- hold and quarantined rows never expire here.
CREATE OR REPLACE FUNCTION public.attachment_expire_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  PERFORM public.engine_require_admin('retention sweep');
  UPDATE public.attachments SET status = 'expired', updated_at = now()
   WHERE status = 'ready' AND retention_until IS NOT NULL AND retention_until <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('expired', n);
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "attachment_engine.enabled"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "attachment_engine", "key": "attachment_engine.enabled", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "attachment_engine.quarantine_until_scan"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "attachment_engine", "key": "attachment_engine.quarantine_until_scan", "kind": "bool", "default": false}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "attachment_engine.default_retention_days"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "attachment_engine", "key": "attachment_engine.default_retention_days", "kind": "int", "min": 0, "max": 36500, "default": 0}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.attachment_profiles TO pmis_definer;
GRANT SELECT, UPDATE ON public.attachment_profiles TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attachments TO pmis_definer;
GRANT SELECT, UPDATE ON public.attachments TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attachment_downloads TO pmis_definer;
GRANT SELECT, UPDATE ON public.attachment_downloads TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['attachment_engine_cfg()', 'attachment_profiles_json()', 'attachment_profile_save(jsonb,text)', 'attachment_register(text,text,text,int,text,text,text,bigint,text)', 'attachment_list_json(text,text)', 'attachment_download_audit(uuid,text)', 'attachment_set_status(uuid,text,text,text)', 'attachment_expire_due()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.attachment_engine_cfg(), public.attachment_profiles_json(), public.attachment_profile_save(jsonb,text), public.attachment_register(text,text,text,int,text,text,text,bigint,text), public.attachment_list_json(text,text), public.attachment_download_audit(uuid,text), public.attachment_set_status(uuid,text,text,text), public.attachment_expire_due() TO pmis_app;
    GRANT SELECT ON public.attachment_profiles TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attachment_profiles FROM pmis_app;
    GRANT SELECT ON public.attachments TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attachments FROM pmis_app;
    GRANT SELECT ON public.attachment_downloads TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attachment_downloads FROM pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''settings'', ''nav_item_catalogue'', ''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''attachment_profiles''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ' ''attachment_profiles'',');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''attachments''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''attachments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''attachment_downloads'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('attachments' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''attachment_downloads'', ''attachments'', ' || marker);
    END IF;
  END LOOP;
END $$;
