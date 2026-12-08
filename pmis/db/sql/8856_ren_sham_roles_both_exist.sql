-- 8856: repair the state where both pmis_app and sham_app exist.
--
-- The installer sets up sham_app BEFORE the migrations run, so on a
-- normal update both roles never exist at this point and this migration
-- is a no-op. It only fires on a database where BOTH roles already
-- exist: pmis_app still holding the live grants and sham_app empty
-- (created by an earlier installer run, or by hand).
--
-- Why the repair COPIES pmis_app's rights instead of just dropping them:
-- pmis_app's rights do not all come from db/sql/app_grants.sql. Migrations
-- also grant rights to pmis_app directly (e.g. migration 0069 grants
-- EXECUTE on the app_ctx_* session-context functions). A bare DROP OWNED
-- BY pmis_app would revoke those and the installer's re-issue of
-- app_grants.sql would not restore them, leaving sham_app unable to work
-- (verified in dry run (c): SELECT FROM sites then fails with "permission
-- denied for function app_ctx_rset"). So this migration, in order:
--   1. Copies every privilege pmis_app holds to sham_app: tables /
--      sequences / views, functions, schemas, types and column privileges
--      (read from the ACLs with aclexplode, re-issued with GRANT, WITH
--      GRANT OPTION where pmis_app had it), plus pmis_app's role
--      memberships (except sham_app itself, which would be a self-grant).
--   2. REASSIGN OWNED BY pmis_app TO sham_app moves every object pmis_app
--      owns to sham_app (ownership follows the role, as in 8853 step 1).
--   3. DROP OWNED BY pmis_app revokes every grant pmis_app still holds.
--      sham_app keeps its copies from step 1, and the installer re-runs
--      db/sql/app_grants.sql after the migrations, which grants everything
--      to sham_app again.
--   4. ALTER ROLE pmis_app NOLOGIN leaves pmis_app as the NOLOGIN role
--      that 8853 creates on the normal path.
--   4. ALTER ROLE pmis_app NOLOGIN PASSWORD NULL leaves pmis_app as the
--      NOLOGIN role that 8853 creates on the normal path, and removes the
--      stored password (a NOLOGIN role must not keep a usable credential).
--   5. GRANT pmis_app TO sham_app keeps the app direction of 8853
--      (pmis_app -> sham_app, so later grants to pmis_app flow to the
--      login role sham_app; audit 1370). The OWNER roles keep the
--      opposite direction in 8853 (sham_X -> pmis_X; audit 1375); the
--      app-role part of this migration repairs the app role, step 7 the
--      owner roles.
--   6. ALTER ROLE pmis_definer / pmis_identity_owner BYPASSRLS: the
--      OWNER-role pmis_* roles need the BYPASSRLS attribute of their
--      sham_* counterparts (audit 1375; role attributes are not
--      inherited through membership). 8853 sets this on the normal
--      path; repeat it here so the both-roles repair state also ends
--      with the attribute set (idempotent).
--
--   7. REASSIGN OWNED for the four OWNER-role pairs (definer, migrator,
--      reset_owner, identity_owner): on the both-roles path the alias
--      owns the tables, sequences and views its migrations created while
--      8853 moved only the functions, so the definer doors tripped 42501
--      on their own sequences (the alert_rule_runs CI failure). Ownership
--      follows the role, as in 8853 step 1.
--
--   7. REASSIGN OWNED for the four OWNER-role pairs (definer, migrator,
--      reset_owner, identity_owner): on the both-roles path the alias
--      owns the tables, sequences and views its migrations created while
--      8853 moved only the functions, so the definer doors tripped 42501
--      on their own sequences (the alert_rule_runs CI failure). Ownership
--      follows the role, as in 8853 step 1.
--
-- One RLS policy names pmis_app (1119 rls_token_read on dashboard_share_links): step 1g re-points every such policy to
-- sham_app before DROP OWNED, which would otherwise drop it. No ALTER DEFAULT PRIVILEGES
-- names pmis_app, so no policy or default-privilege reference needs
-- moving. The assertions below fail the migration if pmis_app still owns
-- anything, can still log in, or still appears in any ACL. On a fresh
-- install / CI only sham_app exists: no-op. Idempotent: a second run
-- finds pmis_app already NOLOGIN with nothing owned or granted, and the
-- GRANTs in step 1 find nothing to copy.

DO $$
DECLARE
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    RETURN;
  END IF;

  -- 1a. tables / sequences / views / materialized views / foreign tables
  FOR r IN
    SELECT n.nspname, c.relname, c.relkind, a.privilege_type, a.is_grantable
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE a.grantee = 'pmis_app'::regrole
      AND c.relkind IN ('r', 'S', 'v', 'm', 'f', 'p')
  LOOP
    IF r.relkind = 'S' THEN
      EXECUTE format('GRANT %s ON SEQUENCE %I.%I TO sham_app%s',
                     r.privilege_type, r.nspname, r.relname,
                     CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    ELSE
      EXECUTE format('GRANT %s ON TABLE %I.%I TO sham_app%s',
                     r.privilege_type, r.nspname, r.relname,
                     CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    END IF;
  END LOOP;

  -- 1b. functions (EXECUTE)
  FOR r IN
    SELECT format('%I.%I(%s)', n.nspname, p.proname,
                  pg_get_function_identity_arguments(p.oid)) AS sig,
           a.privilege_type, a.is_grantable
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE a.grantee = 'pmis_app'::regrole
  LOOP
    EXECUTE format('GRANT %s ON FUNCTION %s TO sham_app%s',
                   r.privilege_type, r.sig,
                   CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;

  -- 1c. schemas (USAGE / CREATE)
  FOR r IN
    SELECT n.nspname, a.privilege_type, a.is_grantable
    FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(n.nspacl) a
    WHERE a.grantee = 'pmis_app'::regrole
  LOOP
    EXECUTE format('GRANT %s ON SCHEMA %I TO sham_app%s',
                   r.privilege_type, r.nspname,
                   CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;

  -- 1d. types (USAGE)
  FOR r IN
    SELECT n.nspname, t.typname, a.privilege_type, a.is_grantable
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    CROSS JOIN LATERAL aclexplode(t.typacl) a
    WHERE a.grantee = 'pmis_app'::regrole
  LOOP
    EXECUTE format('GRANT %s ON TYPE %I.%I TO sham_app%s',
                   r.privilege_type, r.nspname, r.typname,
                   CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;

  -- 1e. column privileges (e.g. the column UPDATE grant on sites)
  FOR r IN
    SELECT n.nspname, c.relname, a.attname, x.privilege_type, x.is_grantable
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(a.attacl) x
    WHERE x.grantee = 'pmis_app'::regrole
      AND NOT a.attisdropped AND a.attnum > 0
  LOOP
    EXECUTE format('GRANT %s (%I) ON TABLE %I.%I TO sham_app%s',
                   r.privilege_type, r.attname, r.nspname, r.relname,
                   CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;

  -- 1f. role memberships pmis_app holds, except sham_app itself (8853
  -- grants pmis_app TO sham_app, so pmis_app is not a member of sham_app;
  -- the exclusion only guards against a self-grant if it ever were).
  FOR r IN
    SELECT m.roleid::regrole::text AS rolename, m.admin_option
    FROM pg_auth_members m
    WHERE m.member = 'pmis_app'::regrole
      AND m.roleid <> 'sham_app'::regrole
  LOOP
    EXECUTE format('GRANT %I TO sham_app%s', r.rolename,
                   CASE WHEN r.admin_option THEN ' WITH ADMIN OPTION' ELSE '' END);
  END LOOP;

  -- 1g. RLS policies that name pmis_app (1119 rls_token_read is one): DROP OWNED BY below removes pmis_app from a
  -- policy's role list and drops a policy left with no role, so the policy would vanish and the table would read as
  -- empty. Re-point each one to sham_app (plus its other roles) first.
  FOR r IN
    SELECT p.polname, c.relname, n.nspname,
           (SELECT string_agg(CASE WHEN x = 0 THEN 'PUBLIC' ELSE x::regrole::text END, ', ')
              FROM (SELECT DISTINCT CASE WHEN o = 'pmis_app'::regrole::oid THEN 'sham_app'::regrole::oid ELSE o END AS x
                      FROM unnest(p.polroles) AS o) q) AS roles
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE 'pmis_app'::regrole::oid = ANY (p.polroles)
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO %s', r.polname, r.nspname, r.relname, r.roles);
  END LOOP;

  -- 2. ownership follows the role.
  EXECUTE 'REASSIGN OWNED BY pmis_app TO sham_app';
  -- 3. revoke what pmis_app itself still holds (sham_app keeps its copies).
  EXECUTE 'DROP OWNED BY pmis_app';
  -- 4. pmis_app stays only as a NOLOGIN role.
  EXECUTE 'ALTER ROLE pmis_app NOLOGIN';
  EXECUTE 'ALTER ROLE pmis_app NOLOGIN PASSWORD NULL';
  -- 5. membership direction matches 8853's app direction (pmis_app ->
  -- sham_app, so later grants to pmis_app flow to the login role).
  -- DROP OWNED BY pmis_app above revokes grants TO pmis_app only, so
  -- this membership (a grant TO sham_app) survives it; the re-grant is
  -- a safety net.
  IF NOT EXISTS (SELECT 1 FROM pg_auth_members
                 WHERE roleid = 'pmis_app'::regrole
                   AND member = 'sham_app'::regrole) THEN
    EXECUTE 'GRANT pmis_app TO sham_app';
  END IF;
  RAISE NOTICE 'sham-roles-both-exist: copied pmis_app privileges to sham_app';
END $$;

-- The OWNER-role pmis_* roles need the BYPASSRLS attribute of their
-- sham_* counterparts (audit 1375; role attributes are not inherited
-- through membership).
-- 8853 sets this on the normal path; repeat it here so the both-roles
-- repair state also ends with the attribute set (idempotent). This block
-- runs even when the app repair above early-returns.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'ALTER ROLE pmis_definer BYPASSRLS';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    EXECUTE 'ALTER ROLE pmis_identity_owner BYPASSRLS';
  END IF;
END $$;

-- 7. Ownership follows the rename for the OWNER roles too (the
--    alert_rule_runs 42501 in CI). On the both-roles path the pmis_* owner
--    is a fresh NOLOGIN alias with a different OID; migrations that run
--    after the alias exists (every per-suite database) assign their
--    tables, sequences and views to the alias, while 8853 moved only the
--    functions to the sham_* owner. A SECURITY DEFINER door then runs as
--    the sham_* owner against an alias-owned table or sequence and gets
--    42501 (alert_rules_runs_record -> alert_rule_runs_id_seq, reproduced
--    on PostgreSQL 16). Move every object the alias owns to the sham_*
--    counterpart, matching the rename path where the OID and its
--    ownership carry over. REASSIGN OWNED moves tables (with their
--    indexes and owned sequences), standalone sequences, views,
--    functions, types and large objects; grants are untouched. On the
--    normal update path the alias owns nothing (8853 renamed the role,
--    keeping its OID), so this is a no-op there. Idempotent: a second
--    run finds nothing to move. Runs even when the app repair above
--    early-returns.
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[1])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
      EXECUTE format('REASSIGN OWNED BY %I TO %I', pair[1], pair[2]);
      RAISE NOTICE 'sham-roles-both-exist: reassigned the objects of % to %', pair[1], pair[2];
    END IF;
  END LOOP;
END $$;

-- pmis_app must never be a login role again, must own nothing, and
-- must appear in no ACL (every right it held now lives on sham_app).
DO $$
DECLARE
  bad text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app' AND rolcanlogin) THEN
      RAISE EXCEPTION 'sham-roles-both-exist: pmis_app is still a LOGIN role';
    END IF;
    SELECT string_agg(kind || ' ' || name, ', ' ORDER BY kind, name) INTO bad FROM (
      SELECT 'table' AS kind, relname::text AS name FROM pg_class WHERE relowner = 'pmis_app'::regrole
      UNION ALL
      SELECT 'function', proname::text FROM pg_proc WHERE proowner = 'pmis_app'::regrole
      UNION ALL
      SELECT 'type', typname::text FROM pg_type WHERE typowner = 'pmis_app'::regrole
    ) s;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'sham-roles-both-exist: pmis_app still owns %', bad;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_class WHERE relacl::text LIKE '%pmis_app=%'
      UNION ALL
      SELECT 1 FROM pg_proc WHERE proacl::text LIKE '%pmis_app=%'
      UNION ALL
      SELECT 1 FROM pg_namespace WHERE nspacl::text LIKE '%pmis_app=%'
      UNION ALL
      SELECT 1 FROM pg_type WHERE typacl::text LIKE '%pmis_app=%'
      UNION ALL
      SELECT 1 FROM pg_attribute WHERE attacl::text LIKE '%pmis_app=%'
    ) THEN
      RAISE EXCEPTION 'sham-roles-both-exist: pmis_app still appears in an ACL';
    END IF;
  END IF;
END $$;
