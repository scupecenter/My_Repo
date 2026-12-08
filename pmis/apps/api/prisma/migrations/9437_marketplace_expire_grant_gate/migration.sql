-- 9437_marketplace_expire_grant_gate (follow-up of 9402, FT-32 PART 2): the expire step of the marketplace request doors is an internal door.
-- Mirror: apps/api/prisma/migrations/9437_marketplace_expire_grant_gate/migration.sql (kept byte-identical).
--
-- marketplace_requests_expire() is SECURITY DEFINER and writes marketplace_requests, with no caller check in its body (check-db-grants flagged it).
-- It is safe today because 9402 revokes EXECUTE from PUBLIC and grants it to pmis_definer only: no app role can call it, and it runs only
-- at the top of the other doors, which are owned by pmis_definer. A caller check in the body (a job context, an actor) would break those doors,
-- because they run for signed-in people and it is an internal step, so this migration does not add one.
-- What this does (tighten only, no grant change):
--   * the body is the one of 9402, with a reviewed "grant-gate" reason in it, so check-db-grants records why no caller check is wanted;
--   * the owner, the REVOKE from PUBLIC and the pmis_definer-only EXECUTE are asserted again, and the migration fails loudly if any app role
--     or PUBLIC could execute it (so a later grant cannot widen it without this failing).
-- No table, key, policy or grant changes.

CREATE OR REPLACE FUNCTION public.marketplace_requests_expire() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal step of the marketplace request doors; EXECUTE is held by pmis_definer only (no PUBLIC, no app role), so it cannot be called from outside them
  UPDATE public.marketplace_requests SET status = 'expired', decided_at = now(), row_version = row_version + 1
  WHERE status = 'open' AND expires_at < now()
$$;

DO $$
BEGIN
  ALTER FUNCTION public.marketplace_requests_expire() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.marketplace_requests_expire() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.marketplace_requests_expire() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') AND has_function_privilege('pmis_app', 'public.marketplace_requests_expire()', 'EXECUTE') THEN
    RAISE EXCEPTION 'marketplace_requests_expire() must stay internal: pmis_app can execute it';
  END IF;
END $$;
