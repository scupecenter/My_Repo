-- 8853: database roles sham_* and pmis_*.
--
-- What this migration establishes:
--   1. The five sham_* roles exist (sham_app, sham_definer, sham_migrator,
--      sham_reset_owner, sham_identity_owner). sham_app is the login role
--      with the application password; the other four are owner roles.
--      Each sham_* role keeps the OID of its pmis_* role, so every grant,
--      every object owner and every RLS policy that names the role keeps
--      working unchanged.
--   2. The five pmis_* roles exist as NOLOGIN roles. The membership
--      direction differs by role family (audit 1370 + audit 1375):
--      - pmis_app: grant pmis_app -> sham_app (GRANT pmis_app TO
--        sham_app), so privileges granted to pmis_app by later
--        migrations flow to the login role (later migrations keep granting
--        EXECUTE ... TO pmis_app, while app_grants.sql grants to sham_app
--        directly). The other direction would strand those later grants on
--        the NOLOGIN role (audit 1370).
--      - the four OWNER roles (definer, migrator, reset_owner,
--        identity_owner): grant sham_X -> pmis_X (GRANT sham_definer TO
--        pmis_definer, ...), so each pmis_* role inherits the privileges
--        app_grants.sql grants to the sham_* role. Later migrations do
--        ALTER FUNCTION ... OWNER TO pmis_definer and GRANT ... TO
--        pmis_definer (335 files on main), so the pmis_* role -- the owner
--        the SECURITY DEFINER admin-door functions run as -- must hold the
--        rights. The reversed direction would strand the sham_* role's
--        table privileges on sham_X while the pmis_* role could not see
--        the tables (audit 1375). Role attributes are NOT inherited
--        through membership, so pmis_definer and pmis_identity_owner are
--        given BYPASSRLS directly (sham_definer / sham_identity_owner
--        have BYPASSRLS since 0003_region_rls, mirror
--        002_region_rls.sql:40,49). Without it, the admin-door functions
--        owned by pmis_definer would hit RLS.
--   3. Redefine every function whose stored body (or argument default)
--      mentions a pmis_* role name. The body is taken from the live
--      definition (pg_get_functiondef), the five quoted role names are
--      replaced, and the definition is re-executed; nothing else in the
--      definition changes (owner, grants, attributes and search_path are
--      preserved by CREATE OR REPLACE). A final assertion fails the
--      migration if any function in public still mentions a pmis_*
--      role name. Ownership follows the rename separately (next two
--      blocks): functions the earlier migrations assigned to a pmis_*
--      owner move to the sham_* owner, and every privilege the pmis_*
--      owner holds in this database is copied to the sham_* owner, so
--      current_user under SECURITY DEFINER matches the rewritten
--      literal and the function still holds the rights the earlier
--      migrations granted to the old name. On the rename path the role
--      kept its OID and both moves find nothing; on the both-roles path
--      the pmis_* owner is a fresh NOLOGIN alias and the moves are what
--      keep the idm_* writes passing their own backstop (and the
--      definer-owned helpers reaching their tables).
--
-- What this migration does NOT do:
--   - the schema/table/column name changes (pmis_admin, pmis_context_keys,
--     pmis_value, mi_pmis_row) and the migration-level setting key: a later
--     migration.
--   - the installer change that resolves the tracking schema dynamically
--     (sham_admin if it exists, else pmis_admin): a separate installer
--     change. NOTE: until that installer change merges, an update run
--     that reaches the later schema migration fails loudly at that
--     migration (its transaction rolls back, no partial state) because
--     the installer records the migration in pmis_admin.migrations; do
--     not run an update between that migration's merge and the
--     installer change.
--   - the DATABASE_URL switch itself is installer-side and ships in this PR
--     (install-ubuntu.sh writes sham_app into pmis.env in the same
--     update run that applies this migration, then restarts the API).
--
-- R-3 (grants approval): the build of this stage is authorized by Ahmed's
-- order of 2026-12-07 15:18 EET ("build the roles/grants stage now"). MERGE
-- still needs CI green + auditor CLEAN on the exact head + final review.
--
-- Idempotency: every step tolerates a database where the sham_* roles
-- already exist (fresh install / CI, where the installer creates sham_app
-- before the migrations run) and one where only the pmis_* roles exist.
-- The grants themselves live in db/sql/app_grants.sql, rewritten to the
-- sham_* role names in the same PR and re-run by the installer after every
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
      RAISE NOTICE 'sham-roles: role % is now %', pair[1], pair[2];
    END IF;
  END LOOP;
END $$;

-- NOLOGIN role pmis_app (audit 1370): the name resolves, but nothing can
-- log in as it. The membership is granted pmis_app -> sham_app (GRANT
-- pmis_app TO sham_app), so rights granted to pmis_app flow to the login
-- role; the other direction would strand later grants on the NOLOGIN
-- role.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'CREATE ROLE pmis_app NOLOGIN';
    RAISE NOTICE 'sham-roles: created NOLOGIN role pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT pmis_app TO sham_app';
  END IF;
END $$;

-- NOLOGIN roles for the OWNER roles (audit 1375): the names resolve, but
-- nothing can log in as them. The membership is granted sham_X -> pmis_X
-- (GRANT sham_definer TO pmis_definer, ...), so each pmis_* role inherits
-- the privileges app_grants.sql grants to the sham_* role -- and so later
-- migrations that do ALTER FUNCTION ... OWNER TO pmis_definer / GRANT ...
-- TO pmis_definer leave the pmis_* role holding the rights the SECURITY
-- DEFINER admin-door functions run with. The reversed direction would
-- strand the sham_* role's table privileges on sham_X while the pmis_*
-- role (the function owner) could not see the tables.
-- Role attributes are NOT inherited through membership, so the two pmis_*
-- roles whose sham_* counterparts bypass RLS get the attribute directly:
-- pmis_definer and pmis_identity_owner are ALTERed BYPASSRLS
-- (sham_definer / sham_identity_owner have BYPASSRLS since
-- 0003_region_rls, mirror 002_region_rls.sql:40,49). Without it, the
-- admin-door functions owned by pmis_definer would hit RLS.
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
      RAISE NOTICE 'sham-roles: created NOLOGIN role %', pair[1];
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
      EXECUTE format('GRANT %I TO %I', pair[2], pair[1]);
    END IF;
  END LOOP;
  -- BYPASSRLS is a role attribute, not a privilege: membership does not
  -- carry it, so set it on the pmis_* roles directly (idempotent).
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
      RAISE NOTICE 'sham-roles: redefined function % (pmis_* names replaced)', r.name;
    END IF;
  END LOOP;
  RAISE NOTICE 'sham-roles: redefined % function(s)', n;
END $$;

-- Ownership follows the rename: a function whose body now names a sham_*
-- role must also be owned by that sham_* role, so current_user under
-- SECURITY DEFINER matches the rewritten literal. On the rename path the
-- role kept its OID, so ownership already followed and this moves
-- nothing; on the both-roles path (CI: the probe applied this migration
-- before the test setup re-applied it, so the pmis_* roles are fresh
-- NOLOGIN aliases with different OIDs) the functions the earlier
-- migrations assigned to a pmis_* owner still belong to the alias and
-- must move, or every idm_* write trips its own backstop.
DO $$
DECLARE
  pair text[];
  f record;
  n int := 0;
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ARRAY['pmis_definer', 'sham_definer'],
    ARRAY['pmis_migrator', 'sham_migrator'],
    ARRAY['pmis_reset_owner', 'sham_reset_owner'],
    ARRAY['pmis_identity_owner', 'sham_identity_owner']
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[1])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
      FOR f IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proowner = pair[1]::regrole
      LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f.sig, pair[2]);
        n := n + 1;
      END LOOP;
    END IF;
  END LOOP;
  RAISE NOTICE 'sham-roles: moved % function(s) to sham_* owners', n;
END $$;

-- Privileges follow the rename too: grants the earlier migrations issued
-- to a pmis_* owner role in this database name the alias OID on the
-- both-roles path, while the functions above now run as the sham_*
-- owner. Copy every privilege (and membership) the pmis_* role holds to
-- its sham_* counterpart, as 8856 does for the app role. On the rename
-- path the pmis_* role no longer exists, so this copies nothing. The
-- membership copy excludes the sham_* counterpart itself: 8853 grants
-- sham_X TO pmis_X, so the pmis_* role is already a member of it and
-- copying that would be a self-grant.
DO $$
DECLARE
  pair text[];
  r record;
  n int := 0;
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ARRAY['pmis_definer', 'sham_definer'],
    ARRAY['pmis_migrator', 'sham_migrator'],
    ARRAY['pmis_reset_owner', 'sham_reset_owner'],
    ARRAY['pmis_identity_owner', 'sham_identity_owner']
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[1])
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
      CONTINUE;
    END IF;
    -- tables / sequences / views / materialized views / foreign tables
    FOR r IN
      SELECT n.nspname, c.relname, c.relkind, a.privilege_type, a.is_grantable
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE a.grantee = pair[1]::regrole
        AND c.relkind IN ('r', 'S', 'v', 'm', 'f', 'p')
    LOOP
      IF r.relkind = 'S' THEN
        EXECUTE format('GRANT %s ON SEQUENCE %I.%I TO %I%s',
                       r.privilege_type, r.nspname, r.relname, pair[2],
                       CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
      ELSE
        EXECUTE format('GRANT %s ON TABLE %I.%I TO %I%s',
                       r.privilege_type, r.nspname, r.relname, pair[2],
                       CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
      END IF;
      n := n + 1;
    END LOOP;
    -- functions (EXECUTE)
    FOR r IN
      SELECT format('%I.%I(%s)', n.nspname, p.proname,
                    pg_get_function_identity_arguments(p.oid)) AS sig,
             a.privilege_type, a.is_grantable
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN LATERAL aclexplode(p.proacl) a
      WHERE a.grantee = pair[1]::regrole
    LOOP
      EXECUTE format('GRANT %s ON FUNCTION %s TO %I%s',
                     r.privilege_type, r.sig, pair[2],
                     CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
      n := n + 1;
    END LOOP;
    -- schemas (USAGE / CREATE)
    FOR r IN
      SELECT n.nspname, a.privilege_type, a.is_grantable
      FROM pg_namespace n
      CROSS JOIN LATERAL aclexplode(n.nspacl) a
      WHERE a.grantee = pair[1]::regrole
    LOOP
      EXECUTE format('GRANT %s ON SCHEMA %I TO %I%s',
                     r.privilege_type, r.nspname, pair[2],
                     CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
      n := n + 1;
    END LOOP;
    -- types (USAGE)
    FOR r IN
      SELECT n.nspname, t.typname, a.privilege_type, a.is_grantable
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      CROSS JOIN LATERAL aclexplode(t.typacl) a
      WHERE a.grantee = pair[1]::regrole
    LOOP
      EXECUTE format('GRANT %s ON TYPE %I.%I TO %I%s',
                     r.privilege_type, r.nspname, r.typname, pair[2],
                     CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
      n := n + 1;
    END LOOP;
    -- column privileges
    FOR r IN
      SELECT n.nspname, c.relname, a.attname, x.privilege_type, x.is_grantable
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(a.attacl) x
      WHERE x.grantee = pair[1]::regrole
        AND NOT a.attisdropped AND a.attnum > 0
    LOOP
      EXECUTE format('GRANT %s (%I) ON TABLE %I.%I TO %I%s',
                     r.privilege_type, r.attname, r.nspname, r.relname, pair[2],
                     CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
      n := n + 1;
    END LOOP;
    -- role memberships the pmis_* role holds, except the sham_*
    -- counterpart itself (see note above).
    FOR r IN
      SELECT m.roleid::regrole::text AS rolename, m.admin_option
      FROM pg_auth_members m
      WHERE m.member = pair[1]::regrole
        AND m.roleid <> pair[2]::regrole
    LOOP
      EXECUTE format('GRANT %I TO %I%s', r.rolename, pair[2],
                     CASE WHEN r.admin_option THEN ' WITH ADMIN OPTION' ELSE '' END);
      n := n + 1;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'sham-roles: copied % privilege(s) to sham_* owners', n;
END $$;

-- No function may still mention a pmis_* role name.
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
    RAISE EXCEPTION 'sham-roles: function(s) still mention a pmis_* role name: %', bad;
  END IF;
END $$;
