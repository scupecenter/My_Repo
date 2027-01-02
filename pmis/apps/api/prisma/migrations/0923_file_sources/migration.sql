-- 0923 (FR-4, F4 one stored-file model, step 1: the catalogue and the one reader). Additive only: no existing column, policy, grant or permission rule changes,
-- no upload or download path is touched, no stored object is moved.
-- Stored objects already share one protection layer (stored_object_meta: envelope key, SHA-256, size, scan state, 0047). What is still separate is WHICH record
-- owns a file: document_files (slot), snag_photos (snag), company_documents (company) each keep their own columns and each screen its own query.
--   1. file_sources: one row per owner table of stored files: the table and its columns (key, name, mime, size, sha, time), the owner kind (entity_kinds, 0921)
--      and owner id column, the extra condition that says a file is live (not withdrawn, not rejected), the module that governs reading, labels EN/AR,
--      active flag, order. Seeded by migration only (the application role cannot write it), so the expressions are code, not user input. A new owner table is
--      one row, not one more reader. Labels, active flag and order are edited in Settings > Registers > File sources (hide, never delete).
--   2. files_of(kind, id): the live files of one record from every active source of that kind, as the CALLER (security invoker: row-level security of the owner
--      table applies). Returns id, source, name, mime, size, sha, uploaded_at and the scan state (storage_scan_states, 0055); never the storage key.
--   3. Settings read and write (name, Arabic name, active flag, order only).
-- Reuses: entity_kinds (owners), stored_object_meta / storage_scan_states (scan state), the settings write pattern (If-Match, reason, audit), the data reset plan.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE file_sources (
  source        text PRIMARY KEY CHECK (source ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en       text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 100),
  name_ar       text,
  source_table  text NOT NULL,
  id_column     text NOT NULL DEFAULT 'id',
  owner_kind    text NOT NULL REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT,
  owner_column  text NOT NULL,
  key_column    text NOT NULL DEFAULT 'storage_key',
  name_column   text NOT NULL,
  mime_column   text NOT NULL,
  size_column   text NOT NULL,
  sha_column    text NOT NULL,
  at_column     text NOT NULL,
  live_where    text,
  module_key    text NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 0,
  version       integer NOT NULL DEFAULT 1,
  updated_at    timestamptz(6) NOT NULL DEFAULT now(),
  updated_by    uuid
);
COMMENT ON TABLE file_sources IS '0923 (FR-4): the owner tables of stored files. Seeded by migration; labels, active flag and order are edited in Settings > Registers > File sources through admin_save_file_source.';
-- Review audit batch 6: row-level security on, like every other table (tools/check-rls.mjs). file_sources is a global catalogue with no site data:
-- the app role reads it (files_of runs as the caller), nothing else changes. The owner pmis_definer is not subject to the policies and does the writes
-- (admin_save_file_source); the data reset (app_is_seeding()) may write it. No grant is added.
ALTER TABLE file_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON file_sources FOR SELECT USING (true);
CREATE POLICY rls_seed_write ON file_sources FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
-- (admin_save_file_source); the data reset (app_is_seeding()) may write it. SELECT is granted to the app roles below; writes stay revoked.
ALTER TABLE file_sources FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON file_sources;
    CREATE POLICY rls_definer ON file_sources FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

INSERT INTO file_sources (source, name_en, name_ar, source_table, id_column, owner_kind, owner_column, key_column, name_column, mime_column, size_column, sha_column, at_column, live_where, module_key, sort_order) VALUES
  ('document_file',    'Document file',    'ملف مستند',   'document_files',    'id', 'document', 'slot_id',  'storage_key', 'original_name', 'mime_type', 'size_bytes', 'sha256', 'uploaded_at', 't.withdrawn_at IS NULL AND t.is_current',        'sites',       10),
  ('snag_photo',       'Snag photo',       'صورة ملاحظة', 'snag_photos',       'id', 'snag',     'snag_id',  'storage_key', 'coalesce(t.shot_type, ''photo'') || ''.'' || coalesce(t.ext, '''')', 'mime_type', 'size_bytes', 'sha256', 'uploaded_at', 't.withdrawn_at IS NULL AND t.rejected_at IS NULL', 'quality',     20),
  ('company_document', 'Company document', 'مستند شركة',  'company_documents', 'id', 'company',  'party_id', 'storage_key', 'coalesce(t.original_name, t.title, t.type_code)', 'coalesce(t.mime_type, ''application/octet-stream'')', 'coalesce(t.size_bytes, 0)', 'coalesce(t.sha256, '''')', 'created_at', 't.is_active AND t.storage_key IS NOT NULL', 'contractors', 30);

-- 2. The reader: the live files of one record, as the caller.
CREATE OR REPLACE FUNCTION files_of(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE s public.file_sources%ROWTYPE; sql text := ''; q text; r jsonb;
BEGIN
  FOR s IN SELECT * FROM public.file_sources x WHERE x.owner_kind = p_kind AND x.is_active ORDER BY x.sort_order, x.source LOOP
    q := format('SELECT %L::text AS source, t.%I AS id, (%s)::text AS name, (%s)::text AS mime_type, (%s)::bigint AS size_bytes, (%s)::text AS sha256, t.%I AS at, t.%I AS skey, %L::text AS module_key FROM public.%I t WHERE t.%I = $1%s',
      s.source, s.id_column, CASE WHEN s.name_column ~ '^[a-z_]+$' THEN 't.' || s.name_column ELSE s.name_column END,
      CASE WHEN s.mime_column ~ '^[a-z_]+$' THEN 't.' || s.mime_column ELSE s.mime_column END,
      CASE WHEN s.size_column ~ '^[a-z_]+$' THEN 't.' || s.size_column ELSE s.size_column END,
      CASE WHEN s.sha_column ~ '^[a-z_]+$' THEN 't.' || s.sha_column ELSE s.sha_column END,
      s.at_column, s.key_column, s.module_key, s.source_table, s.owner_column, coalesce(' AND ' || s.live_where, ''));
    sql := sql || CASE WHEN sql = '' THEN '' ELSE ' UNION ALL ' END || q;
  END LOOP;
  IF sql = '' THEN RETURN '[]'::jsonb; END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(jsonb_build_object(''source'', f.source, ''id'', f.id, ''name'', f.name, ''mime_type'', f.mime_type, ''size_bytes'', f.size_bytes, ''sha256'', f.sha256,
      ''uploaded_at'', f.at, ''scan_status'', coalesce(st.scan_status, ''legacy''), ''module_key'', f.module_key) ORDER BY f.at DESC, f.id), ''[]''::jsonb)
    FROM (SELECT * FROM (%s) u ORDER BY u.at DESC LIMIT 500) f LEFT JOIN public.storage_scan_states(ARRAY(SELECT u2.skey FROM (%s) u2 LIMIT 500)) st ON st.storage_key = f.skey', sql, sql) INTO r USING p_id;
  RETURN r;
END $$;

-- 3. Settings read and write (name, Arabic name, active flag, order only).
CREATE OR REPLACE FUNCTION file_sources_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'name_en', s.name_en, 'name_ar', s.name_ar, 'owner_kind', s.owner_kind, 'module_key', s.module_key,
    'is_active', s.is_active, 'sort_order', s.sort_order, 'version', s.version) ORDER BY s.sort_order, s.source), '[]'::jsonb)
  FROM public.file_sources s);
END $$;

CREATE OR REPLACE FUNCTION admin_save_file_source(p_source text, p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.file_sources%ROWTYPE; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; n_en text; n_ar text; act boolean; srt int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.file_sources WHERE source = p_source FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown file source.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (ARRAY['name_en', 'name_ar', 'is_active', 'sort_order'])) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'name_en, name_ar, is_active or sort_order.'); END IF;
  END LOOP;
  n_en := coalesce(p_patch ->> 'name_en', cur.name_en);
  n_ar := CASE WHEN p_patch ? 'name_ar' THEN nullif(btrim(p_patch ->> 'name_ar'), '') ELSE cur.name_ar END;
  IF char_length(btrim(n_en)) NOT BETWEEN 2 AND 100 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', '2 to 100 characters.'); END IF;
  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order') !~ '^[0-9]{1,5}$') THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number 0 to 99999.'); END IF;
  IF errs <> '[]'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  act := coalesce((p_patch ->> 'is_active')::boolean, cur.is_active);
  srt := coalesce((p_patch ->> 'sort_order')::int, cur.sort_order);
  before := jsonb_build_object('source', cur.source, 'name_en', cur.name_en, 'name_ar', cur.name_ar, 'is_active', cur.is_active, 'sort_order', cur.sort_order, 'version', cur.version);
  UPDATE public.file_sources SET name_en = btrim(n_en), name_ar = n_ar, is_active = act, sort_order = srt, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE source = p_source;
  SELECT jsonb_build_object('source', s.source, 'name_en', s.name_en, 'name_ar', s.name_ar, 'is_active', s.is_active, 'sort_order', s.sort_order, 'version', s.version) INTO after FROM public.file_sources s WHERE s.source = p_source;
  PERFORM public.log_audit_write('file_source_update', 'file_source', p_source, before, after, btrim(p_reason));
  RETURN after || jsonb_build_object('owner_kind', cur.owner_kind, 'module_key', cur.module_key);
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE file_sources OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['file_sources_json()', 'admin_save_file_source(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON FUNCTION files_of(text, uuid) FROM PUBLIC;
  REVOKE ALL ON file_sources FROM PUBLIC;
  GRANT SELECT ON file_sources TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.file_sources FROM sham_app, pmis_app;
    GRANT SELECT ON public.file_sources TO sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.file_sources FROM sham_app;
    GRANT SELECT ON file_sources TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.file_sources TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.file_sources_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_save_file_source(text, jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.files_of(text, uuid) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.file_sources TO pmis_reset_owner; END IF;
END $$;

-- Data reset coverage: configuration, KEEP (data_reset_plan() is patched in place, never redefined).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''file_sources''' IN def) = 0 THEN
    IF position('''list_catalogues'', ''list_values''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the list_catalogues entry was not found'; END IF;
    def := replace(def, '''list_catalogues'', ''list_values''', '''list_catalogues'', ''list_values'', ''file_sources''');
  END IF;
  EXECUTE def;
END $$;
