-- 9516_site_master_name_doors (tighten only): the door rule on site_master_party_name and site_master_team_name (the party and team names read by the view site_master_values; created as site360_* in 0107 and renamed by 0158). Door: a signed-in person, the signed job or a migration; every reader of the view is a signed-in API call.
-- Same signatures, owners and results; the two bodies move from LANGUAGE sql to plpgsql so they can raise.
-- EXECUTE is explicit in app_grants.sql (REVOKE FROM PUBLIC, GRANT to sham_app).
-- Mirror: db/sql/9516_site_master_name_doors.sql (byte-identical to prisma/migrations/9516_site_master_name_doors/migration.sql).

CREATE OR REPLACE FUNCTION site_master_party_name(p_party uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9516, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'site_master_party_name: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT ep.name FROM public.external_parties ep WHERE ep.id = p_party
  );
END
$$;

CREATE OR REPLACE FUNCTION site_master_team_name(p_team uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9516, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'site_master_team_name: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT et.name FROM public.external_teams et WHERE et.id = p_team
  );
END
$$;
