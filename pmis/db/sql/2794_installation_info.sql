-- 2794_installation_info (contract 0.15.2794, SET-PROP-6): the read only Installation panel of Settings > Data (builds on 2785 and later).
-- Mirror: apps/api/prisma/migrations/2794_installation_info/migration.sql (kept identical).
--
-- One STABLE function: installation_info() returns what the installation is made of: the database server version, the time zone of the database, how many
-- migrations are applied and the last one, and the date of the oldest and the latest applied migration. It reads the migration history table only when the
-- definer may read it (otherwise those fields are null) and never returns a setting value, a connection detail, a path or a secret.
-- Function body only: no table, no RLS change, no role, no permission key. Owner pmis_definer, REVOKE FROM PUBLIC, EXECUTE to pmis_app.

CREATE OR REPLACE FUNCTION installation_info() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  n int; last_name text; first_at timestamptz; last_at timestamptz;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'installation_info: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  BEGIN
    SELECT count(*)::int, max(migration_name) FILTER (WHERE finished_at IS NOT NULL), min(finished_at), max(finished_at)
      INTO n, last_name, first_at, last_at
      FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
  EXCEPTION WHEN OTHERS THEN
    n := NULL; last_name := NULL; first_at := NULL; last_at := NULL;
  END;
  RETURN jsonb_build_object(
    'database_version', regexp_replace(current_setting('server_version'), '[^0-9.].*$', ''),
    'database_timezone', current_setting('TimeZone'),
    'migrations_applied', n,
    'last_migration', last_name,
    'first_migration_at', first_at,
    'last_migration_at', last_at
  );
END
$$;
ALTER FUNCTION installation_info() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION installation_info() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION installation_info() TO pmis_app;
COMMENT ON FUNCTION installation_info() IS '2794: read only description of the installation for the Settings Installation panel. No secret, no setting value.';
