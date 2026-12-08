-- 9301_file_sources_link_types_hardening (review points P-H3 and P-L34, PR #886): the catalogues of 0922 and 0923 were writable by the application role and files_of() turned a stored expression into SQL.
-- Mirror: db/sql/9301_file_sources_link_types_hardening.sql (kept byte-identical to prisma/migrations/9301_file_sources_link_types_hardening/migration.sql).
-- Depends on 0922 (link_types), 0923 (file_sources, files_of) and app_is_seeding(). Applied migrations are not edited: this one replaces files_of() and adds to the two tables.
--   1. file_sources and link_types: row-level security ENABLED and FORCED, everyone reads, only the seeding session (pmis_migrator) writes; INSERT, UPDATE, DELETE and TRUNCATE are revoked from pmis_app
--      (repeated in app_grants.sql, which re-runs the blanket grant on every deploy). SELECT stays: files_of() and record_links_of() run as the caller and read both. The Settings writes go through
--      admin_save_file_source() and admin_save_link_type() (SECURITY DEFINER, owner pmis_definer, which bypasses row security): nothing changes for them.
--   2. files_of(): every identifier is built with %I and every constant with %L; the raw-expression branch is gone. What the three seeded sources needed an expression for (a name from two columns, a
--      fallback column, a default mime type, size and hash, the "still live" condition) is now data: name_columns / name_format / name_default, mime_default, size_default, sha_default and the three
--      live_*_columns lists. The old name/mime/size/sha/live_where text columns hold plain column names only (CHECK), live_where is empty for good.
-- No grant is widened, no table is added, no permission key changes. Idempotent: a second run changes nothing.

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS name_columns text[];
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS name_format text NOT NULL DEFAULT 'first';
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS name_default text;
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS mime_default text;
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS size_default bigint;
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS sha_default text;
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS live_null_columns text[] NOT NULL DEFAULT '{}';
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS live_true_columns text[] NOT NULL DEFAULT '{}';
ALTER TABLE file_sources ADD COLUMN IF NOT EXISTS live_notnull_columns text[] NOT NULL DEFAULT '{}';

-- The three seeded sources, expressed as data (only while they still hold the old expressions; a row the later steps already converted is left alone).
UPDATE file_sources SET name_columns = ARRAY['original_name'], name_format = 'first', name_column = 'original_name', mime_column = 'mime_type', size_column = 'size_bytes', sha_column = 'sha256',
       live_null_columns = ARRAY['withdrawn_at'], live_true_columns = ARRAY['is_current'], live_notnull_columns = '{}', live_where = NULL
 WHERE source = 'document_file' AND name_columns IS NULL;
UPDATE file_sources SET name_columns = ARRAY['shot_type', 'ext'], name_format = 'type_ext', name_default = 'photo', name_column = 'shot_type', mime_column = 'mime_type', size_column = 'size_bytes', sha_column = 'sha256',
       live_null_columns = ARRAY['withdrawn_at', 'rejected_at'], live_true_columns = '{}', live_notnull_columns = '{}', live_where = NULL
 WHERE source = 'snag_photo' AND name_columns IS NULL;
UPDATE file_sources SET name_columns = ARRAY['original_name', 'title', 'type_code'], name_format = 'first', name_column = 'original_name', mime_column = 'mime_type', mime_default = 'application/octet-stream',
       size_column = 'size_bytes', size_default = 0, sha_column = 'sha256', sha_default = '',
       live_null_columns = '{}', live_true_columns = ARRAY['is_active'], live_notnull_columns = ARRAY['storage_key'], live_where = NULL
 WHERE source = 'company_document' AND name_columns IS NULL;
-- Any other row (none is seeded) falls back to its single name column.
UPDATE file_sources SET name_columns = ARRAY[name_column] WHERE name_columns IS NULL AND name_column ~ '^[a-z_][a-z0-9_]*$';
ALTER TABLE file_sources ALTER COLUMN name_columns SET NOT NULL;

ALTER TABLE file_sources DROP CONSTRAINT IF EXISTS file_sources_identifiers_ck;
ALTER TABLE file_sources ADD CONSTRAINT file_sources_identifiers_ck CHECK (
  source_table ~ '^[a-z_][a-z0-9_]*$' AND id_column ~ '^[a-z_][a-z0-9_]*$' AND owner_column ~ '^[a-z_][a-z0-9_]*$' AND key_column ~ '^[a-z_][a-z0-9_]*$'
  AND name_column ~ '^[a-z_][a-z0-9_]*$' AND mime_column ~ '^[a-z_][a-z0-9_]*$' AND size_column ~ '^[a-z_][a-z0-9_]*$' AND sha_column ~ '^[a-z_][a-z0-9_]*$' AND at_column ~ '^[a-z_][a-z0-9_]*$'
  AND name_format IN ('first', 'type_ext')
  AND cardinality(name_columns) BETWEEN 1 AND 4 AND array_to_string(name_columns, ',') ~ '^[a-z_][a-z0-9_]*(,[a-z_][a-z0-9_]*)*$'
  AND (name_format <> 'type_ext' OR cardinality(name_columns) = 2)
  AND (live_null_columns = '{}' OR array_to_string(live_null_columns, ',') ~ '^[a-z_][a-z0-9_]*(,[a-z_][a-z0-9_]*)*$')
  AND (live_true_columns = '{}' OR array_to_string(live_true_columns, ',') ~ '^[a-z_][a-z0-9_]*(,[a-z_][a-z0-9_]*)*$')
  AND (live_notnull_columns = '{}' OR array_to_string(live_notnull_columns, ',') ~ '^[a-z_][a-z0-9_]*(,[a-z_][a-z0-9_]*)*$')
  AND live_where IS NULL);
COMMENT ON COLUMN file_sources.live_where IS '9301: no longer read and always empty; the live condition is live_null_columns, live_true_columns and live_notnull_columns.';

-- 2. The reader. Same result shape as 0923; identifiers only through %I, constants only through %L.
CREATE OR REPLACE FUNCTION files_of(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE s public.file_sources%ROWTYPE; sql text := ''; q text; r jsonb; n_x text; m_x text; z_x text; h_x text; w_x text;
BEGIN
  FOR s IN SELECT * FROM public.file_sources x WHERE x.owner_kind = p_kind AND x.is_active ORDER BY x.sort_order, x.source LOOP
    IF s.name_format = 'type_ext' THEN
      n_x := format('coalesce(t.%I, %L) || %L || coalesce(t.%I, %L)', s.name_columns[1], coalesce(s.name_default, ''), '.', s.name_columns[2], '');
    ELSE
      SELECT 'coalesce(' || string_agg(format('t.%I', c), ', ' ORDER BY o) || CASE WHEN s.name_default IS NULL THEN '' ELSE ', ' || format('%L', s.name_default) END || ')'
        INTO n_x FROM unnest(s.name_columns) WITH ORDINALITY AS u(c, o);
    END IF;
    m_x := CASE WHEN s.mime_default IS NULL THEN format('t.%I', s.mime_column) ELSE format('coalesce(t.%I, %L)', s.mime_column, s.mime_default) END;
    z_x := CASE WHEN s.size_default IS NULL THEN format('t.%I', s.size_column) ELSE format('coalesce(t.%I, %L::bigint)', s.size_column, s.size_default::text) END;
    h_x := CASE WHEN s.sha_default IS NULL THEN format('t.%I', s.sha_column) ELSE format('coalesce(t.%I, %L)', s.sha_column, s.sha_default) END;
    SELECT coalesce(string_agg(' AND ' || w, ''), '') INTO w_x FROM (
      SELECT format('t.%I IS NULL', c) AS w FROM unnest(s.live_null_columns) AS c
      UNION ALL SELECT format('t.%I', c) FROM unnest(s.live_true_columns) AS c
      UNION ALL SELECT format('t.%I IS NOT NULL', c) FROM unnest(s.live_notnull_columns) AS c) l;
    q := format('SELECT %L::text AS source, t.%I AS id, (%s)::text AS name, (%s)::text AS mime_type, (%s)::bigint AS size_bytes, (%s)::text AS sha256, t.%I AS at, t.%I AS skey, %L::text AS module_key FROM public.%I t WHERE t.%I = $1%s',
      s.source, s.id_column, n_x, m_x, z_x, h_x, s.at_column, s.key_column, s.module_key, s.source_table, s.owner_column, w_x);
    sql := sql || CASE WHEN sql = '' THEN '' ELSE ' UNION ALL ' END || q;
  END LOOP;
  IF sql = '' THEN RETURN '[]'::jsonb; END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(jsonb_build_object(''source'', f.source, ''id'', f.id, ''name'', f.name, ''mime_type'', f.mime_type, ''size_bytes'', f.size_bytes, ''sha256'', f.sha256,
      ''uploaded_at'', f.at, ''scan_status'', coalesce(st.scan_status, ''legacy''), ''module_key'', f.module_key) ORDER BY f.at DESC, f.id), ''[]''::jsonb)
    FROM (SELECT * FROM (%s) u ORDER BY u.at DESC LIMIT 500) f LEFT JOIN public.storage_scan_states(ARRAY(SELECT u2.skey FROM (%s) u2 LIMIT 500)) st ON st.storage_key = f.skey', sql, sql) INTO r USING p_id;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION files_of(text, uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION public.files_of(text, uuid) TO pmis_app; END IF;
END $$;

-- 1. Row security (forced) and no direct write for the application role, on both catalogues.
ALTER TABLE file_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_sources FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON file_sources;
CREATE POLICY rls_select ON file_sources FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON file_sources;
CREATE POLICY rls_seed_write ON file_sources FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE link_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE link_types FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON link_types;
CREATE POLICY rls_select ON link_types FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON link_types;
CREATE POLICY rls_seed_write ON link_types FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.file_sources, public.link_types FROM pmis_app;
  END IF;
END $$;
