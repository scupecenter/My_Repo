-- 8853: rename the database roles pmis_* -> sham_* (REN-S6-DB-ROLES, stage 6a).
--
-- What this migration does, in order:
--   1. ALTER ROLE pmis_* RENAME TO sham_* for the five live roles (pmis_app,
--      pmis_definer, pmis_migrator, pmis_reset_owner, pmis_identity_owner).
--      A rename keeps the role's OID, so every grant, every object owner and
--      every RLS policy that names the role keeps working unchanged, and the
--      login password of pmis_app is carried over to sham_app.
--   2. Re-create the five old names as NOLOGIN roles. The membership
--      direction differs by role family, because the two families use the
--      old name in opposite ways (audit 1370 + audit 1375):
--      - pmis_app (the login role): grant old -> new (GRANT pmis_app TO
--        sham_app), so privileges granted to the old name by later
--        migrations flow to the login role (later migrations keep granting
--        EXECUTE ... TO pmis_app, while app_grants.sql grants to sham_app
--        directly). The other direction would strand those later grants on
--        the NOLOGIN alias (audit 1370).
--      - the four OWNER roles (definer, migrator, reset_owner,
--        identity_owner): grant new -> old (GRANT sham_definer TO
--        pmis_definer, ...), so the alias inherits the privileges
--        app_grants.sql grants to the new role. Later migrations do
--        ALTER FUNCTION ... OWNER TO pmis_definer and GRANT ... TO
--        pmis_definer (335 files on main), so the alias -- the owner the
--        SECURITY DEFINER admin-door functions run as -- must hold the
--        rights. The reversed direction would strand the new role's table
--        privileges on sham_X while the alias could not see the tables
--        (audit 1375). Role attributes are NOT inherited through
--        membership, so the two aliases whose originals bypass RLS are
--        given the attribute directly: ALTER ROLE pmis_definer BYPASSRLS
--        and ALTER ROLE pmis_identity_owner BYPASSRLS (their originals,
--        now sham_definer / sham_identity_owner, have BYPASSRLS since
--        0003_region_rls, mirror 002_region_rls.sql:40,49). Without
--        it, the admin-door functions owned by the alias would hit RLS.
--      The aliases are dropped in a later release, after the deprecation
--      window.
--   3. Redefine every function whose stored body (or argument default) still
--      mentions an old role name. The body is taken from the live definition
--      (pg_get_functiondef), the five quoted role names are replaced, and the
--      definition is re-executed; nothing else in the definition changes
--      (owner, grants, attributes and search_path are preserved by
--      CREATE OR REPLACE). A final assertion fails the migration if any
--      function in public still mentions an old role name.
--
-- What this migration does NOT do (later PRs in the same program):
--   - the schema/table/column/function renames (pmis_admin, pmis_context_keys,
--     pmis_value, mi_pmis_row) and gsdn.migration_level: PR 6c.
--   - the installer change that resolves the tracking schema dynamically
--     (sham_admin if it exists, else pmis_admin): Stage 7. NOTE: until
--     Stage 7 merges, an update run that reaches PR 6c fails loudly at the
--     6c migration (its transaction rolls back, no partial state) because
--     the installer records the migration in pmis_admin.migrations; do not
--     run an update between the 6c merge and the Stage 7 merge.
--   - the DATABASE_URL switch itself is installer-side and ships in this PR
--     (6a, install-ubuntu.sh writes sham_app into pmis.env in the same
--     update run that applies this migration, then restarts the API).
--
-- R-3 (grants approval): the build of this stage is authorized by Ahmed's
-- order of 2026-12-07 15:18 EET ("build the roles/grants stage now"). MERGE
-- still needs CI green + auditor CLEAN on the exact head + final review.
--
-- Idempotency: every step tolerates a database where the new roles already
-- exist (fresh install / CI, where the installer creates sham_app before the
-- migrations run) and one where only the old roles exist (live update).
-- The grants themselves live in db/sql/app_grants.sql, rewritten to the new
-- role names in the same PR and re-run by the installer after every
-- migration run; this migration issues no grants of its own.

DO $$
DECLARE
  pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ARRAY['pmis_app', 'sham_app'],
    ARRAY['pmis_definer', 'sham_definer'],
    ARRAY['pmis_migrator', 'sham_migrator'],
    ARRAY['pmis_reset_owner', 'sham_reset_owner'],
    ARRAY['pmis_identity_owner', 'sham_identity_owner']
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[1])
       AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
      EXECUTE format('ALTER ROLE %I RENAME TO %I', pair[1], pair[2]);
      RAISE NOTICE 'ren-sham-roles: renamed role % to %', pair[1], pair[2];
    END IF;
  END LOOP;
END $$;

-- Backward-compatible alias for the login role (plan section 5.3, audit
-- 1370): the old name resolves, but nothing can log in as it. The
-- membership is granted old -> new (GRANT pmis_app TO sham_app), so rights
-- granted to the old name flow to the login role; the other direction
-- would strand later grants on the NOLOGIN alias.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'CREATE ROLE pmis_app NOLOGIN';
    RAISE NOTICE 'ren-sham-roles: created NOLOGIN alias role pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT pmis_app TO sham_app';
  END IF;
END $$;

-- Backward-compatible aliases for the OWNER roles (audit 1375): the old
-- names resolve, but nothing can log in as them. The membership is granted
-- new -> old (GRANT sham_definer TO pmis_definer, ...), so the alias
-- inherits the privileges app_grants.sql grants to the new role -- and so
-- later migrations that do ALTER FUNCTION ... OWNER TO pmis_definer /
-- GRANT ... TO pmis_definer leave the alias holding the rights the
-- SECURITY DEFINER admin-door functions run with. The reversed direction
-- would strand the new role's table privileges on sham_X while the alias
-- (the function owner) could not see the tables.
-- Role attributes are NOT inherited through membership, so the two aliases
-- whose originals bypass RLS get the attribute directly: pmis_definer and
-- pmis_identity_owner are ALTERed BYPASSRLS (their originals, now
-- sham_definer / sham_identity_owner, have BYPASSRLS since
-- 0003_region_rls, mirror 002_region_rls.sql:40,49). Without it, the
-- admin-door functions owned by the alias would hit RLS.
DO $$
DECLARE
  pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ARRAY['pmis_definer', 'sham_definer'],
    ARRAY['pmis_migrator', 'sham_migrator'],
    ARRAY['pmis_reset_owner', 'sham_reset_owner'],
    ARRAY['pmis_identity_owner', 'sham_identity_owner']
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[1]) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', pair[1]);
      RAISE NOTICE 'ren-sham-roles: created NOLOGIN alias role %', pair[1];
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
      EXECUTE format('GRANT %I TO %I', pair[2], pair[1]);
    END IF;
  END LOOP;
  -- BYPASSRLS is a role attribute, not a privilege: membership does not
  -- carry it, so set it on the aliases directly (idempotent).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'ALTER ROLE pmis_definer BYPASSRLS';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    EXECUTE 'ALTER ROLE pmis_identity_owner BYPASSRLS';
  END IF;
END $$;

-- Function bodies that hard-code a role name (guard triggers, the admin-path
-- predicates, the data-reset privilege checks, the installer two-factor
-- reset, the backup log-source check, the idm_revoke_app_writes default).
-- The live definition is the source of truth, so overloads and later
-- redefinitions are handled exactly as they stand in the database.
DO $$
DECLARE
  r record;
  olddef text;
  newdef text;
  n int := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname::text AS name
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.prosrc LIKE '%pmis_app%'
        OR p.prosrc LIKE '%pmis_definer%'
        OR p.prosrc LIKE '%pmis_migrator%'
        OR p.prosrc LIKE '%pmis_reset_owner%'
        OR p.prosrc LIKE '%pmis_identity_owner%'
        OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_app%'
        OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_definer%'
        OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_migrator%'
        OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_reset_owner%'
        OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_identity_owner%')
  LOOP
    olddef := pg_get_functiondef(r.oid);
    newdef := olddef;
    -- Word-boundary replacement: the names appear as quoted literals
    -- ('pmis_app') and as bare words in body comments ("a pmis_app
    -- session"), so replace the word, not just the quoted literal.
    -- (log_system_write failed the 8853 assertion on its comments.)
    newdef := regexp_replace(newdef, '\ypmis_definer\y', 'sham_definer', 'g');
    newdef := regexp_replace(newdef, '\ypmis_identity_owner\y', 'sham_identity_owner', 'g');
    newdef := regexp_replace(newdef, '\ypmis_migrator\y', 'sham_migrator', 'g');
    newdef := regexp_replace(newdef, '\ypmis_reset_owner\y', 'sham_reset_owner', 'g');
    newdef := regexp_replace(newdef, '\ypmis_app\y', 'sham_app', 'g');
    IF newdef <> olddef THEN
      EXECUTE newdef;
      n := n + 1;
      RAISE NOTICE 'ren-sham-roles: redefined function % (old role names replaced)', r.name;
    END IF;
  END LOOP;
  RAISE NOTICE 'ren-sham-roles: redefined % function(s)', n;
END $$;

-- The rename is not complete while any function still mentions an old role.
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(p.proname::text, ', ' ORDER BY p.proname) INTO bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND (p.prosrc LIKE '%pmis_app%'
      OR p.prosrc LIKE '%pmis_definer%'
      OR p.prosrc LIKE '%pmis_migrator%'
      OR p.prosrc LIKE '%pmis_reset_owner%'
      OR p.prosrc LIKE '%pmis_identity_owner%'
      OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_app%'
      OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_definer%'
      OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_migrator%'
      OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_reset_owner%'
      OR coalesce(p.proargdefaults::text, '') LIKE '%pmis_identity_owner%');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'ren-sham-roles: function(s) still mention an old pmis_* role name: %', bad;
  END IF;
END $$;
