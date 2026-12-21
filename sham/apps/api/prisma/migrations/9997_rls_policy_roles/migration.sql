-- 9997_rls_policy_roles (Strix 2026-12-18): no row-level-security policy applies to PUBLIC.
--
-- WHY. A CREATE POLICY without a TO clause applies to PUBLIC: every present and future
-- database role is bound by (and can use) the policy, so one later blanket GRANT to any
-- role would make the predicate the only line of defence. The policies on main and in the
-- open carriers were written that way (rls_select / rls_seed_write and their kin, hundreds
-- of them); their predicates fail closed for a stranger, but the role list itself must name
-- only the roles that legitimately reach a table: the application role, the migration/seed
-- role, the data-reset owner and the two BYPASSRLS door owners (both spellings, sham_* and
-- the pmis_* aliases, so a database at any point of the 8853 rename is covered).
--
-- WHAT. public.rls_policy_roles_sweep() re-points every PUBLIC policy in the public and
-- admin schemas at that named list with ALTER POLICY; predicates, commands and grants are
-- untouched, so what the application, the seed and the reset can do does not change.
-- Numbered 9997 so it sorts after every migration open at triage time except 9998
-- (definer doors, no policy) and 9999 (catalogue only, no policy) in lexicographic order:
-- on a fresh database the sweep runs after every policy those carriers create.
-- db/sql/app_grants.sql calls the sweep on every deployment (like ren_sham_sweep, 9403),
-- so a policy a later carrier still writes without TO is re-pointed at deploy time, before
-- the blanket grants. tools/check-rls.mjs refuses a new CREATE POLICY without TO.
-- Idempotent: a policy that already names its roles is skipped. Mirror:
-- db/sql/9997_rls_policy_roles.sql (kept byte-identical to the prisma migration).

CREATE OR REPLACE FUNCTION public.rls_policy_roles_sweep() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  roles text;
  r record;
  n integer := 0;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL OR position('app' IN roles) = 0 THEN
    RAISE EXCEPTION '9997: no application role (sham_app/pmis_app) exists; refusing to re-point policies';
  END IF;
  FOR r IN
    SELECT p.polname, c.relname, ns.nspname
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE p.polroles = '{0}'
       AND ns.nspname IN ('public', 'sham_admin', 'pmis_admin')
     ORDER BY ns.nspname, c.relname, p.polname
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO %s', r.polname, r.nspname, r.relname, roles);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.rls_policy_roles_sweep() FROM PUBLIC;

SELECT public.rls_policy_roles_sweep();

DO $$
DECLARE left_public integer;
BEGIN
  SELECT count(*) INTO left_public
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE p.polroles = '{0}'
     AND ns.nspname IN ('public', 'sham_admin', 'pmis_admin');
  IF left_public <> 0 THEN
    RAISE EXCEPTION '9997: % polic(ies) still apply to PUBLIC after the sweep', left_public;
  END IF;
END $$;
