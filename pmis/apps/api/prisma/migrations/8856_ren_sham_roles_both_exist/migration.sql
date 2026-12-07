-- 8856: repair the "both roles exist" state (REN-S6-DB-ROLES, stage 6a).
--
-- The fixed installer brings the login role to sham_app BEFORE the
-- migrations run, so on a normal live update both roles never exist at
-- this point and this migration is a no-op. It only fires on a database
-- where BOTH the earlier login role and sham_app already exist: the
-- earlier role still holding the live grants and sham_app empty (created
-- by an earlier installer run, or by hand).
--
-- Why the repair COPIES the earlier role's rights instead of just
-- dropping them: they do not all come from db/sql/app_grants.sql.
-- Migrations also grant rights to the login role directly (e.g.
-- migration 0069 grants EXECUTE on the app_ctx_* session-context
-- functions). A bare DROP OWNED would revoke those and the installer's
-- re-issue of app_grants.sql would not restore them, leaving sham_app
-- unable to work (verified in dry run (c): SELECT FROM sites then fails
-- with "permission denied for function app_ctx_rset"). So this
-- migration, in order:
--   1. Copies every privilege the earlier login role holds to sham_app:
--      tables / sequences / views, functions, schemas, types and column
--      privileges (read from the ACLs with aclexplode, re-issued with
--      GRANT, WITH GRANT OPTION where the earlier role had it), plus its
--      role memberships (except sham_app itself, which would be a
--      self-grant).
--   2. REASSIGN OWNED moves every object the earlier role owns to
--      sham_app (ownership follows the role, as in 8853 step 1).
--   3. DROP OWNED revokes every grant the earlier role still holds.
--      sham_app keeps its copies from step 1, and the installer re-runs
--      db/sql/app_grants.sql after the migrations, which grants
--      everything to sham_app again.
--   4. The earlier name is left NOLOGIN as the backward-compatible alias
--      that 8853 creates on the normal path.
--   5. The app direction of 8853 is kept (the earlier name granted TO
--      sham_app, so later grants to the earlier name flow to the login
--      role; audit 1370). The OWNER roles keep the opposite direction in
--      8853 (audit 1375); this migration only repairs the app role.
--   6. The definer and identity-owner aliases get BYPASSRLS: the
--      OWNER-role aliases need the attribute of their sham counterparts
--      (audit 1375; role attributes are not inherited through
--      membership). 8853 sets this on the normal path; repeat it here so
--      the both-roles repair state also ends with the attribute set
--      (idempotent).

-- No RLS policy in this database names a role (policies are generated with
-- USING expressions only, no TO role), and no ALTER DEFAULT PRIVILEGES
-- names the login role, so no policy or default-privilege reference needs
-- moving. The assertions below fail the migration if the earlier login
-- name still owns anything, can still log in, or still appears in any
-- ACL. On a fresh install / CI only sham_app exists: no-op. Idempotent: a
-- second run finds the earlier name already NOLOGIN with nothing owned or
-- granted, and the GRANTs in step 1 find nothing to copy.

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

  -- 2. ownership moves to sham_app.
  EXECUTE 'REASSIGN OWNED BY pmis_app TO sham_app';
  -- 3. revoke what pmis_app itself still holds (sham_app keeps its copies).
  EXECUTE 'DROP OWNED BY pmis_app';
  -- 4. the earlier name stays only as a NOLOGIN alias.
  EXECUTE 'ALTER ROLE pmis_app NOLOGIN';
  -- 5. membership direction matches 8853's app direction (old -> new,
  -- so later grants to pmis_app flow to the login role sham_app).
  -- DROP OWNED BY pmis_app above revokes grants TO pmis_app only, so
  -- this membership (a grant TO sham_app) survives it; the re-grant is
  -- a safety net.
  IF NOT EXISTS (SELECT 1 FROM pg_auth_members
                 WHERE roleid = 'pmis_app'::regrole
                   AND member = 'sham_app'::regrole) THEN
    EXECUTE 'GRANT pmis_app TO sham_app';
  END IF;
  RAISE NOTICE 'ren-sham-roles-both-exist: sham_app privileges complete';
END $$;

-- The OWNER-role aliases need the BYPASSRLS attribute of their sham
-- counterparts (audit 1375; role attributes are not inherited through
-- membership).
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

-- The earlier name must never be a login role again, must own nothing,
-- and must appear in no ACL (every right it held now lives on sham_app).
DO $$
DECLARE
  bad text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app' AND rolcanlogin) THEN
      RAISE EXCEPTION 'ren-sham-roles-both-exist: pmis_app is still a LOGIN role';
    END IF;
    SELECT string_agg(kind || ' ' || name, ', ' ORDER BY kind, name) INTO bad FROM (
      SELECT 'table' AS kind, relname::text AS name FROM pg_class WHERE relowner = 'pmis_app'::regrole
      UNION ALL
      SELECT 'function', proname::text FROM pg_proc WHERE proowner = 'pmis_app'::regrole
      UNION ALL
      SELECT 'type', typname::text FROM pg_type WHERE typowner = 'pmis_app'::regrole
    ) s;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'ren-sham-roles-both-exist: pmis_app still owns %', bad;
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
      RAISE EXCEPTION 'ren-sham-roles-both-exist: pmis_app still appears in an ACL';
    END IF;
  END IF;
END $$;
