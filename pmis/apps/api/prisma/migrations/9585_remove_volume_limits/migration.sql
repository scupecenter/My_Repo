-- 9585_remove_volume_limits: no limit on the volume of data anywhere in the system (owner rule of 2026-12-09).
-- Mirror: db/sql/9585_remove_volume_limits.sql (kept identical to prisma/migrations/9585_remove_volume_limits/migration.sql).
-- Depends on 0402_ops_limits (ops_limits_catalogue()), 0592 (admin_register_create / admin_register_update and the key registers.custom_max)
-- and 0913 (the tail of the catalogue).
--
-- WHAT THIS CHANGES.
--   1. ops_limits_catalogue() loses every volume key: assignments.max_rows, import.max_rows, master_import.max_rows, register_import.max_rows,
--      prefill.max_rows, prefill.max_sites, export.max_rows and registers.custom_max. The safety keys (sessions, step-up, sign-in, rate limits,
--      thumbnails per minute, idempotency) stay. A value an admin stored earlier for a removed key is ignored by ops_limits_effective() (it reads
--      the catalogue), so no data is rewritten.
--   2. admin_register_create and admin_register_update no longer refuse a custom register because of a count.
--   3. log_audit_read and sec_log_read lose their 100001-row ceiling.
--   4. Indexes for the sites list and the screens that read every site: a partial index on the active sites by region and code, and one on
--      workflow_version_id (the join the list does for every row).
-- The function is patched in place from pg_get_functiondef(), never rebuilt from an old copy; each patch raises when it did not apply.
-- Idempotent: a second run finds nothing to remove. No table is changed, no permission is widened, no grant changes (CREATE OR REPLACE keeps them).

DO $$
DECLARE
  d text;
  k text;
  rx text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  FOREACH k IN ARRAY ARRAY['assignments.max_rows', 'import.max_rows', 'master_import.max_rows', 'register_import.max_rows', 'prefill.max_rows', 'prefill.max_sites',
                           'export.max_rows', 'registers.custom_max'] LOOP
    IF position('''' || k || '''' IN d) = 0 THEN CONTINUE; END IF;
    rx := 'jsonb_build_object\(''key'', ''' || replace(k, '.', '\.') || '''[^\n]*\)';
    -- the entry sits on its own line, with a trailing comma, or is the last one of the list
    d := regexp_replace(d, '[ \t]*' || rx || E',[ \t]*\n', '');
    IF position('''' || k || '''' IN d) > 0 THEN
      d := regexp_replace(d, E',\\s*\n[ \\t]*' || rx, '');
    END IF;
    IF position('''' || k || '''' IN d) > 0 THEN
      RAISE EXCEPTION 'ops_limits_catalogue(): the entry % was not removed', k;
    END IF;
  END LOOP;
  EXECUTE d;
END $$;

DO $$
DECLARE
  d text;
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.admin_register_create(text,text,boolean,boolean,text)', 'public.admin_register_update(text,jsonb,text,integer)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position('registers.custom_max' IN d) = 0 THEN CONTINUE; END IF;
    -- the count check: lim := ...; SELECT count(*) ...; IF cnt >= lim THEN ... END IF;
    d := regexp_replace(d, E'[ \\t]*lim := public\\.ops_limit\\(''registers\\.custom_max''\\);\\n[ \\t]*SELECT count\\(\\*\\) INTO cnt FROM public\\.register_definitions WHERE is_custom AND is_active;\\n[ \\t]*IF cnt >= lim THEN[^\\n]*(\\n[^\\n]*\\n[ \\t]*END IF;)?\\n', '');
    IF position('registers.custom_max' IN d) > 0 THEN
      RAISE EXCEPTION '%: the custom register count check was not removed', f;
    END IF;
    EXECUTE d;
  END LOOP;
END $$;

-- The two log read functions stop at 100001 rows whatever the caller asks: that ceiling goes (a log export has no row limit).
DO $$
DECLARE
  d text;
  f text;
  old text := 'least(greatest(coalesce(p_limit, 50), 1), 100001)';
BEGIN
  FOREACH f IN ARRAY ARRAY['public.log_audit_read(jsonb,integer)', 'public.sec_log_read(jsonb,integer)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position(old IN d) = 0 THEN CONTINUE; END IF;
    d := replace(d, old, 'greatest(coalesce(p_limit, 50), 1)');
    IF position('100001' IN d) > 0 THEN RAISE EXCEPTION '%: the 100001 ceiling was not removed', f; END IF;
    EXECUTE d;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS sites_active_region_code_idx ON public.sites (region_id, site_code) WHERE is_active;
CREATE INDEX IF NOT EXISTS sites_workflow_version_id_idx ON public.sites (workflow_version_id);

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('volume_limits_removed', 'workflow', NULL,
        jsonb_build_object('removed_keys', jsonb_build_array('assignments.max_rows', 'import.max_rows', 'master_import.max_rows', 'register_import.max_rows', 'prefill.max_rows',
                                                              'prefill.max_sites', 'export.max_rows', 'registers.custom_max'), 'setting', 'ops.limits'),
        'No limit on the volume of data: the row, site, export and custom-register count limits leave Settings > Security > Limits (migration 9585).');
