-- 4813_holders_batch (contract 0.15.4813, U-20 rest): the same answer as holder_of for a list of things, so a list screen, the inbox, a reminder or an escalation
-- asks once. Mirror: apps/api/prisma/migrations/4813_holders_batch/migration.sql (kept identical).
-- Additive, read only, no table, no policy, no permission key. Every ref goes through holder_of, so region rules and cover are exactly the single answer;
-- a ref outside the caller's visibility or unknown returns no row. At most 200 refs per call.
CREATE OR REPLACE FUNCTION holders_of(p_kind text, p_refs uuid[]) RETURNS TABLE (
  kind text, ref uuid, holder_id uuid, holder_name text, state text, available boolean, why text, cover_id uuid, cover_name text, cover_why text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_refs IS NULL OR cardinality(p_refs) = 0 THEN RETURN; END IF;
  IF cardinality(p_refs) > 200 THEN RAISE EXCEPTION 'holders_of: at most 200 refs' USING ERRCODE = 'check_violation'; END IF;
  RETURN QUERY SELECT h.* FROM unnest(p_refs) AS r(ref), LATERAL public.holder_of(p_kind, r.ref) h;
END $$;

DO $$
BEGIN
  ALTER FUNCTION holders_of(text, uuid[]) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION holders_of(text, uuid[]) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION holders_of(text, uuid[]) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION holders_of(text, uuid[]) TO pmis_app;
  END IF;
END $$;
